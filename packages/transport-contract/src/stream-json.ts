/**
 * Parser RESILIENTE dello stream-json della CLI `claude` → `AgentEvent`.
 *
 * È il "seam" che isola il resto dell'app dal formato grezzo della CLI (vedi events.ts).
 * Gira lato TS (non Rust) per essere testabile sui dati reali catturati dalla CLI; il lato
 * Rust resta un tubo sottile (spawn + righe stdout + stdin + kill).
 *
 * Modalità supportate (entrambe testate su catture reali):
 *  - `--include-partial-messages` → testo in streaming via `stream_event`/`content_block_delta`
 *    (è ciò che usiamo: alimenta il draft `aria-hidden` + frasi finalizzate del design a11y).
 *  - blocco-livello (`assistant` con `message.content[]`) → usato come FALLBACK se per un
 *    messaggio non sono arrivati i delta (resilienza a versioni/flag diversi).
 *
 * Regole d'oro: una riga non-JSON o un evento sconosciuto NON devono mai far crashare —
 * vengono ignorati. `push()` non lancia mai.
 */
import type { AgentEvent, RateLimitWindow } from './events';
import {
	capacitaDiInit,
	codaDisponibile,
	eventoDelCiclo,
	messaggiDellaRichiesta
} from './claude-coda';

// — Forme minime dello stream-json a cui ci leghiamo (i campi extra sono ignorati). —
interface RawDelta {
	type?: string;
	text?: string;
	thinking?: string;
	partial_json?: string;
}
interface RawContentBlock {
	type?: string;
	text?: string;
	thinking?: string;
	id?: string;
	name?: string;
	input?: unknown;
	tool_use_id?: string;
	content?: unknown;
	is_error?: boolean;
}
interface RawMessage {
	id?: string;
	content?: RawContentBlock[];
	/** Usage della SINGOLA chiamata API (un turno agentico ne fa una per tool). Serve a misurare
	 *  l'OCCUPAZIONE del contesto: vedi `onResult`, dove il `usage` del `result` è invece la
	 *  SOMMA di tutte le chiamate del turno e non va usato per il contesto. */
	usage?: RawUsage;
}
interface RawStreamEvent {
	type?: string;
	index?: number;
	content_block?: RawContentBlock;
	delta?: RawDelta;
	message?: RawMessage;
}
interface RawUsage {
	input_tokens?: number;
	output_tokens?: number;
	cache_read_input_tokens?: number;
	cache_creation_input_tokens?: number;
}
/**
 * Il `rate_limit_event` di Claude Code (#354, verificato il 23/12/2026 sulla 2.1.355): arriva dopo la risposta e prima del
 * `result`, una volta per esecuzione, con le chiavi in camelCase. Le finestre sono una MAPPA (`unifiedWindows`): oggi con un
 * abbonamento c'è solo `seven_day`, `five_hour` può esserci o no. `utilization` è una frazione 0-1, `resetsAt` in secondi.
 */
interface RawRateLimitInfo {
	status?: string;
	resetsAt?: number;
	rateLimitType?: string;
	unifiedWindows?: Record<
		string,
		{ utilization?: number; resetsAt?: number; status?: string } | null
	>;
}
interface RawLine {
	type?: string;
	subtype?: string;
	event?: RawStreamEvent;
	message?: RawMessage;
	usage?: RawUsage;
	/** Consumo per-modello nel `result`: da qui la CLI ci dà GRATIS la finestra di contesto. */
	modelUsage?: Record<string, { contextWindow?: number }>;
	is_error?: boolean;
	result?: string;
	/** Dettaglio errore nel `result` di Qwen Code (claude usa `subtype`/`result`). #209 */
	error?: { message?: string };
	api_error_status?: number | null;
	rate_limit_info?: RawRateLimitInfo;
	attempt?: number;
	max_retries?: number;
	/** Il modello del turno, in `system/init` (#350). */
	model?: string;
	/** La coda dei messaggi (#396): vedi `claude-coda.ts`. */
	command_uuid?: unknown;
	state?: unknown;
	status?: unknown;
	user_message_uuids?: unknown;
	capabilities?: unknown;
	/** La risposta a una nostra richiesta di controllo (`control_response`): l'unica che conta è il
	 *  cambio di modello rifiutato (#350). */
	response?: { subtype?: string; request_id?: string; error?: string };
}

/** Il prefisso dei `request_id` del cambio di modello: lo scrive il lato Rust (`agent.rs`, `set_model_in`). */
export const RICHIESTA_MODELLO = 'req-model-';

/** La finestra di contesto più grande fra i modelli usati nel turno (di norma uno solo). */
function maxContextWindow(mu?: Record<string, { contextWindow?: number }>): number | undefined {
	if (!mu) return undefined;
	let max = 0;
	for (const v of Object.values(mu)) {
		if (typeof v?.contextWindow === 'number' && v.contextWindow > max) max = v.contextWindow;
	}
	return max > 0 ? max : undefined;
}

interface BlockState {
	kind: 'text' | 'thinking' | 'tool_use';
	blockId: string;
	toolUseId?: string | undefined;
	toolName?: string | undefined;
	jsonBuf: string;
}

const finito = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Le finestre del `rate_limit_event` di Claude, come `RateLimitWindow`: l'uso in percento, il rinnovo in secondi, lo stato. */
function finestreDiClaude(info: RawRateLimitInfo): RateLimitWindow[] {
	const out: RateLimitWindow[] = [];
	const mappa = info.unifiedWindows;
	if (mappa && typeof mappa === 'object') {
		for (const [kind, w] of Object.entries(mappa)) {
			if (!w || typeof w !== 'object') continue;
			const usata = finito(w.utilization)
				? Math.min(100, Math.max(0, w.utilization * 100))
				: undefined;
			const status = typeof w.status === 'string' ? w.status : undefined;
			// una finestra senza un'ora, un'uso e uno stato non dice niente
			if (usata === undefined && !finito(w.resetsAt) && !status) continue;
			out.push({
				kind,
				...(usata !== undefined ? { usedPercent: Math.round(usata * 1000) / 1000 } : {}),
				...(finito(w.resetsAt) ? { resetsAt: w.resetsAt } : {}),
				...(status ? { status } : {})
			});
		}
		return out;
	}
	// anche `allowed`: è ciò che toglie, nell'app, la finestra che prima era «vicina» o «finita» (una finestra `allowed` senza cifre non si mostra,
	// ma sostituisce quella di prima); senza, «resta poco» non si toglieva più finché non passava il rinnovo, e senza `resetsAt` mai
	if (
		typeof info.rateLimitType === 'string' &&
		(info.status === 'allowed' || info.status === 'allowed_warning' || info.status === 'rejected')
	)
		out.push({
			kind: info.rateLimitType,
			status: info.status,
			...(finito(info.resetsAt) ? { resetsAt: info.resetsAt } : {})
		});
	return out;
}

export class StreamJsonParser {
	private n = 0;
	private currentMessageId = '';
	private readonly blocks = new Map<number, BlockState>();
	private readonly streamedMessageIds = new Set<string>();
	/** Usage dell'ULTIMA chiamata API vista nel turno = occupazione reale del contesto. */
	private lastCallUsage: RawUsage | undefined;
	/** Le capacità che `system/init` ha dichiarato (#396): dicono se la coda dei messaggi della CLI c'è. */
	private readonly capacita = new Set<string>();
	/** I messaggi di cui si è già detto che la CLI li ha presi (da `command_lifecycle` o da `requesting`): una volta sola. */
	private readonly presi = new Set<string>();

	constructor(private readonly sessionId: string) {}

	private id(): string {
		return `${this.sessionId}-${++this.n}`;
	}

	/** Analizza UNA riga NDJSON. Non lancia mai; ritorna 0+ eventi. */
	push(line: string): AgentEvent[] {
		const s = line.trim();
		if (!s || s[0] !== '{') return [];
		let raw: RawLine;
		try {
			raw = JSON.parse(s) as RawLine;
		} catch {
			return [];
		}
		try {
			return this.handle(raw);
		} catch {
			return []; // resilienza totale: nessun evento mal formato può rompere lo stream
		}
	}

	private handle(raw: RawLine): AgentEvent[] {
		switch (raw.type) {
			case 'stream_event':
				return raw.event ? this.onStreamEvent(raw.event) : [];
			case 'assistant':
				return raw.message ? this.onAssistant(raw.message) : [];
			case 'user':
				return raw.message ? this.onUser(raw.message) : [];
			case 'result':
				return this.onResult(raw);
			case 'rate_limit_event':
				return this.onRateLimit(raw.rate_limit_info);
			case 'command_lifecycle':
				return this.onCiclo(raw);
			case 'system':
				return this.onSystem(raw);
			case 'control_response':
				return this.onControlResponse(raw);
			default:
				return [];
		}
	}

	// — stream_event (token-level, con --include-partial-messages) —
	private onStreamEvent(ev: RawStreamEvent): AgentEvent[] {
		switch (ev.type) {
			case 'message_start':
				this.currentMessageId = ev.message?.id ?? '';
				this.blocks.clear();
				return [];
			case 'content_block_start': {
				const idx = ev.index ?? 0;
				const cb = ev.content_block ?? {};
				this.markStreamed();
				const blockId = `${this.currentMessageId || 'm'}#${idx}`;
				if (cb.type === 'text' || cb.type === 'thinking') {
					this.blocks.set(idx, { kind: cb.type, blockId, jsonBuf: '' });
				} else if (cb.type === 'tool_use') {
					this.blocks.set(idx, {
						kind: 'tool_use',
						blockId,
						toolUseId: cb.id,
						toolName: cb.name,
						jsonBuf: ''
					});
				}
				return [];
			}
			case 'content_block_delta': {
				const b = this.blocks.get(ev.index ?? 0);
				const d = ev.delta ?? {};
				this.markStreamed();
				if (!b) return [];
				if (d.type === 'text_delta' && b.kind === 'text') {
					return [this.text(b.blockId, d.text ?? '', false)];
				}
				if (d.type === 'thinking_delta' && b.kind === 'thinking') {
					return [this.thinking(b.blockId, d.thinking ?? '', false)];
				}
				if (d.type === 'input_json_delta' && b.kind === 'tool_use') {
					b.jsonBuf += d.partial_json ?? '';
				}
				return [];
			}
			case 'content_block_stop': {
				const idx = ev.index ?? 0;
				const b = this.blocks.get(idx);
				if (!b) return [];
				this.blocks.delete(idx);
				if (b.kind === 'text') return [this.text(b.blockId, '', true)];
				if (b.kind === 'thinking') return [this.thinking(b.blockId, '', true)];
				return [this.toolUse(b.toolUseId, b.toolName, b.jsonBuf)];
			}
			default:
				return []; // message_delta / message_stop / altro → nessun evento UI
		}
	}

	// — assistant block-level (FALLBACK se non sono arrivati i delta per questo messaggio) —
	private onAssistant(message: RawMessage): AgentEvent[] {
		// Ogni messaggio `assistant` = UNA chiamata API del turno, con la SUA usage. Teniamo
		// l'ultima: è il prompt effettivamente inviato per ultimo, cioè quanto contesto è occupato.
		// (Va fatto PRIMA dell'early-return: se il messaggio è arrivato in streaming, i suoi
		//  contenuti li abbiamo già emessi, ma la usage arriva solo qui.)
		if (message.usage) this.lastCallUsage = message.usage;
		if (message.id && this.streamedMessageIds.has(message.id)) return [];
		const out: AgentEvent[] = [];
		for (const blk of message.content ?? []) {
			// blocchi completi e standalone → blockId univoco (niente concatenazione futura).
			if (blk.type === 'text') out.push(this.text(this.id(), blk.text ?? '', true));
			else if (blk.type === 'thinking')
				out.push(this.thinking(this.id(), blk.thinking ?? '', true));
			else if (blk.type === 'tool_use') {
				out.push({
					type: 'tool_use',
					id: this.id(),
					sessionId: this.sessionId,
					toolUseId: blk.id ?? this.id(),
					toolName: blk.name ?? 'tool',
					input: blk.input
				});
			}
		}
		return out;
	}

	// — tool_result (arriva come messaggio user) —
	private onUser(message: RawMessage): AgentEvent[] {
		const out: AgentEvent[] = [];
		for (const blk of message.content ?? []) {
			if (blk.type === 'tool_result') {
				out.push({
					type: 'tool_result',
					id: this.id(),
					sessionId: this.sessionId,
					toolUseId: blk.tool_use_id ?? '',
					output: blk.content,
					isError: blk.is_error ?? false
				});
			}
		}
		return out;
	}

	// — result: fine turno (+ consumo, + eventuale errore) —
	private onResult(raw: RawLine): AgentEvent[] {
		const out: AgentEvent[] = [];
		const u = raw.usage ?? {};
		// OCCUPAZIONE DEL CONTESTO ≠ CONSUMO DEL TURNO.
		// Il `usage` del `result` è la SOMMA su tutte le chiamate API del turno: in un turno
		// agentico (una chiamata per tool) sommarlo GONFIA il contesto di N volte, perché ogni
		// chiamata ri-conta la cache letta. Misurato dal vivo con la CLI (3 tool):
		//   per-step: 23351 / 23351 / 23595 / 24721   ← l'ultima è il contesto VERO
		//   result:   62113 cache_read + 9548 cache_creation = 71667  → gonfiato 2.9×
		// Il contesto occupato è il prompt dell'ULTIMA chiamata → usiamo la usage dell'ultimo
		// messaggio `assistant`. (Il vecchio calcolo tornava solo sui turni SENZA tool, dove
		// cumulativo == ultima chiamata: da lì il "verificato dal vivo" originale.)
		// NB non tutte le CLI riempiono la usage per-messaggio: Qwen la manda a ZERO e mette i
		// numeri solo nel `result` (catturato dal vivo). Quindi usiamo la per-chiamata solo se è
		// davvero valorizzata, altrimenti ricadiamo sul `result` (comportamento storico).
		const sum = (x: RawUsage) =>
			(x.input_tokens ?? 0) +
			(x.cache_read_input_tokens ?? 0) +
			(x.cache_creation_input_tokens ?? 0);
		const lastSum = this.lastCallUsage ? sum(this.lastCallUsage) : 0;
		const contextTokens = lastSum > 0 ? lastSum : sum(u);
		const contextWindow = maxContextWindow(raw.modelUsage);
		out.push({
			type: 'usage',
			id: this.id(),
			sessionId: this.sessionId,
			inputTokens: u.input_tokens ?? 0,
			outputTokens: u.output_tokens ?? 0,
			...(contextTokens > 0 ? { contextTokens } : {}),
			...(contextWindow ? { contextWindow } : {})
		});
		if (raw.is_error) {
			out.push({
				type: 'error',
				id: this.id(),
				sessionId: this.sessionId,
				// Qwen mette il testo utile in `error.message`; claude in `result`/`subtype`.
				message: String(raw.error?.message ?? raw.result ?? raw.subtype ?? 'errore sconosciuto'),
				// `code` solo se presente (exactOptionalPropertyTypes: niente `undefined` esplicito).
				...(raw.api_error_status != null ? { code: String(raw.api_error_status) } : {})
			});
			out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'error' });
		} else {
			out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'ok' });
		}
		this.blocks.clear();
		return out;
	}

	private onRateLimit(info?: RawRateLimitInfo): AgentEvent[] {
		if (!info) return [];
		const out: AgentEvent[] = [];
		// le finestre (#354): una per voce della mappa, ciascuna col suo stato; senza la mappa (una CLI più vecchia) la sola finestra
		// che il livello alto dice, quando almeno dice che il limite è vicino o raggiunto
		const windows = finestreDiClaude(info);
		if (windows.length)
			out.push({
				type: 'rate_limits',
				id: this.id(),
				sessionId: this.sessionId,
				windows,
				complete: false
			});
		if (info.status && info.status !== 'allowed')
			out.push({
				type: 'status',
				id: this.id(),
				sessionId: this.sessionId,
				message: `Limite di utilizzo: ${info.status}`
			});
		return out;
	}

	private onSystem(raw: RawLine): AgentEvent[] {
		if (raw.subtype === 'api_retry') {
			return [
				{
					type: 'status',
					id: this.id(),
					sessionId: this.sessionId,
					message: `Sto riprovando (tentativo ${raw.attempt ?? '?'}/${raw.max_retries ?? '?'})…`
				}
			];
		}
		if (raw.subtype === 'compact_boundary') {
			// La CLI ha compattato il contesto: il prossimo `usage` mostrerà un riempimento più basso.
			return [
				{
					type: 'status',
					id: this.id(),
					sessionId: this.sessionId,
					message: 'Contesto compattato.'
				}
			];
		}
		if (raw.subtype === 'init') {
			for (const c of capacitaDiInit(raw)) this.capacita.add(c);
			if (typeof raw.model === 'string' && raw.model)
				return [{ type: 'model', id: this.id(), sessionId: this.sessionId, model: raw.model }];
			return [];
		}
		if (raw.subtype === 'status') {
			// la richiesta al modello nomina i messaggi che contiene: dice che sono stati letti, anche se `command_lifecycle` non ci fosse
			return messaggiDellaRichiesta(raw)
				.filter((u) => !this.presi.has(u))
				.map((u) => {
					this.presi.add(u);
					return {
						type: 'message' as const,
						id: this.id(),
						sessionId: this.sessionId,
						messageId: u,
						state: 'started' as const
					};
				});
		}
		return []; // hook / thinking_tokens → silenzio
	}

	/** `command_lifecycle` (#396, `claude-coda.ts`). `started` si dice una volta sola per messaggio, da qui o da `requesting`. */
	private onCiclo(raw: RawLine): AgentEvent[] {
		const e = eventoDelCiclo(raw, this.sessionId, () => this.id());
		if (!e) return [];
		if (e.state === 'started') {
			if (this.presi.has(e.messageId)) return [];
			this.presi.add(e.messageId);
		}
		return [e];
	}

	/** Le capacità che la CLI ha dichiarato con `system/init` (vuote finché non è arrivato). */
	capabilities(): ReadonlySet<string> {
		return this.capacita;
	}

	/** La CLI tiene i messaggi in fila e li ritira, e lo ha dichiarato (`claude-coda.ts`). */
	haLaCoda(): boolean {
		return codaDisponibile(this.capacita);
	}

	/**
	 * Le risposte alle nostre richieste di controllo. L'interruzione riuscita non dice niente (il turno finisce da
	 * sé); il cambio di modello rifiutato sì (#350): la CLI resta sul modello di prima e la persona deve saperlo, se
	 * no crede di parlare con quello nuovo. Verificato su claude 2.1.318: `{"subtype":"error","error":"Model 'x'
	 * not found","error_code":"not_found"}`.
	 */
	private onControlResponse(raw: RawLine): AgentEvent[] {
		const r = raw.response;
		if (r?.subtype !== 'error' || !r.request_id?.startsWith(RICHIESTA_MODELLO)) return [];
		return [
			{
				type: 'error',
				id: this.id(),
				sessionId: this.sessionId,
				message: `Non sono riuscito a cambiare modello: risponde ancora quello di prima.${r.error ? ` (${r.error})` : ''}`
			}
		];
	}

	// — costruttori di eventi —
	private text(blockId: string, text: string, done: boolean): AgentEvent {
		return {
			type: 'text',
			id: this.id(),
			sessionId: this.sessionId,
			role: 'assistant',
			blockId,
			text,
			done
		};
	}

	private thinking(blockId: string, text: string, done: boolean): AgentEvent {
		return { type: 'thinking', id: this.id(), sessionId: this.sessionId, blockId, text, done };
	}

	private toolUse(
		toolUseId: string | undefined,
		toolName: string | undefined,
		jsonBuf: string
	): AgentEvent {
		let input: unknown = {};
		if (jsonBuf) {
			try {
				input = JSON.parse(jsonBuf);
			} catch {
				input = jsonBuf;
			}
		}
		return {
			type: 'tool_use',
			id: this.id(),
			sessionId: this.sessionId,
			toolUseId: toolUseId ?? this.id(),
			toolName: toolName ?? 'tool',
			input
		};
	}

	private markStreamed(): void {
		if (this.currentMessageId) this.streamedMessageIds.add(this.currentMessageId);
	}
}
