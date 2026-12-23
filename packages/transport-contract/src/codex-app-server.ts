/**
 * Lettore delle notifiche di `codex app-server` (#421): le traduce negli STESSI eventi che dà il JSONL di
 * `codex exec --json` (`codex-cli.ts`), così la chat, la storia, la linea e le domande non sanno quale dei due ha
 * lavorato. Lo usa `CodexCliParser` da sé, per le righe JSON-RPC: il dialetto della ricetta resta `codex-cli`.
 *
 * Le forme vengono dallo schema generato dal binario (`codex app-server generate-json-schema`, 0.179.0) e dalle
 * trascrizioni VERE in `tests/fixtures/codex-app-server/` (registrate col finto modello da
 * `apps/desktop/e2e-tauri/strumenti/registra-codex-app-server.mjs`):
 *   {"method":"turn/started","params":{"threadId":"…","turn":{"id":"…","status":"inProgress",…}}}
 *   {"method":"item/started","params":{"item":{"type":"commandExecution","id":"call_1","command":"/bin/bash -lc 'echo ciao'",…},…}}
 *   {"method":"item/agentMessage/delta","params":{"itemId":"msg_finto","delta":"ok",…}}
 *   {"method":"item/completed","params":{"item":{"type":"agentMessage","id":"msg_finto","text":"ok",…},…}}
 *   {"method":"thread/tokenUsage/updated","params":{"tokenUsage":{"total":{…},"last":{…},"modelContextWindow":…},…}}
 *   {"method":"error","params":{"error":{"message":"Reconnecting... 2/5","additionalDetails":"unexpected status 401…"},"willRetry":true,…}}
 *   {"method":"turn/completed","params":{"turn":{"status":"completed"|"interrupted"|"failed","error":{…}|null,…},…}}
 *
 * Ciò che cambia rispetto a `exec`, e perché la pagina non se ne accorge:
 *  - il testo arriva A PEZZI (`item/agentMessage/delta`), con `done: false`, e si chiude con l'item completo; `exec` lo dava
 *    intero alla fine. La chat concatena i pezzi dello stesso blocco come per Claude;
 *  - l'id della sessione è l'id del thread: lo dice `turn/started` (anche alla ripresa, dove `thread/started` non c'è);
 *  - gli strumenti hanno nomi in camelCase (`commandExecution`): diventano quelli di `exec` (`command_execution`), che la
 *    tabella della ricetta conosce (#374);
 *  - «Ferma» chiude il turno con `interrupted`: `done` cancellato, come quando si uccideva il processo;
 *  - `usage` a fine turno porta il TOTALE del thread, come `turn.completed` di `exec` (e il misuratore del contesto resta
 *    nascosto come prima); i dati nuovi (`token_usage`, `rate_limits`, #354) arrivano come eventi loro, solo raccolti.
 */
import type { AgentEvent, RateLimitCredits, RateLimitWindow, TokenCounts } from './events';

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** Gli strumenti dell'app-server col nome che hanno in `exec --json` (quello della tabella della ricetta, #374). */
const NOME_DI_EXEC: Record<string, string> = {
	commandExecution: 'command_execution',
	fileChange: 'file_change',
	mcpToolCall: 'mcp_tool_call',
	webSearch: 'web_search',
	plan: 'todo_list'
};

/** Gli item che non sono azioni: il testo, il ragionamento, la domanda della persona, i segni del thread. */
const NON_AZIONI = new Set([
	'userMessage',
	'hookPrompt',
	'agentMessage',
	'reasoning',
	'contextCompaction',
	'enteredReviewMode',
	'exitedReviewMode'
]);

/** Le notifiche che sono solo un avviso: diventano stato (la chat non le mostra, il registro sì). */
const AVVISI = new Set(['warning', 'configWarning', 'deprecationNotice', 'guardianWarning']);

function conti(v: unknown): TokenCounts | undefined {
	if (!isObj(v)) return undefined;
	return {
		totalTokens: num(v.totalTokens) ?? 0,
		inputTokens: num(v.inputTokens) ?? 0,
		cachedInputTokens: num(v.cachedInputTokens) ?? 0,
		outputTokens: num(v.outputTokens) ?? 0,
		reasoningOutputTokens: num(v.reasoningOutputTokens) ?? 0
	};
}

/** Una finestra di Codex (`RateLimitWindow`): `kind` è il suo posto (`primary`, `secondary`). Senza la percentuale usata non dice niente. */
function finestra(kind: string, v: unknown): RateLimitWindow | undefined {
	if (!isObj(v)) return undefined;
	const usedPercent = num(v.usedPercent);
	if (usedPercent === undefined) return undefined;
	const windowMinutes = num(v.windowDurationMins);
	const resetsAt = num(v.resetsAt);
	return {
		kind,
		usedPercent,
		...(windowMinutes !== undefined ? { windowMinutes } : {}),
		...(resetsAt !== undefined ? { resetsAt } : {})
	};
}

/** I crediti dopo il limite (`CreditsSnapshot`). `null` = la CLI non li dice adesso. */
function crediti(v: unknown): RateLimitCredits | undefined {
	if (!isObj(v) || typeof v.hasCredits !== 'boolean') return undefined;
	const saldo = typeof v.balance === 'number' ? String(v.balance) : str(v.balance);
	return {
		hasCredits: v.hasCredits,
		unlimited: v.unlimited === true,
		...(saldo !== undefined ? { balance: saldo } : {})
	};
}

/** Il messaggio di un errore di Codex (`TurnError`), con i dettagli: lì ci sono le parole dell'accesso perso. */
function testoErrore(e: unknown): string | undefined {
	if (!isObj(e)) return undefined;
	const m = str(e.message);
	const d = str(e.additionalDetails);
	if (m && d && !m.includes(d)) return `${m} (${d})`;
	return m ?? d;
}

export class CodexAppServerParser {
	private n = 0;
	private sessionId: string;
	private capturedThreadId: string | null = null;
	private plainLines: string[] = [];
	private turnDone = false;
	/** il testo già arrivato a pezzi, per item */
	private pezzi = new Map<string, string>();
	/** l'ultimo totale dei token del thread, per `usage` a fine turno */
	private totale: TokenCounts | undefined;

	constructor(
		provisionalSessionId: string,
		private readonly prefix = ''
	) {
		this.sessionId = provisionalSessionId;
	}

	threadId(): string | null {
		return this.capturedThreadId;
	}

	plainOutput(): string | undefined {
		const s = this.plainLines.join('\n').trim();
		return s.length > 0 ? s : undefined;
	}

	isTurnDone(): boolean {
		return this.turnDone;
	}

	push(raw: string): AgentEvent[] {
		const line = raw.trim();
		if (line === '') return [];
		let v: unknown;
		try {
			v = JSON.parse(line);
		} catch {
			this.plainLines.push(line);
			return [];
		}
		if (!isObj(v)) {
			this.plainLines.push(line);
			return [];
		}
		return this.pushJson(v);
	}

	/** Una riga già letta come JSON (la usa anche `CodexCliParser`). */
	pushJson(v: Json): AgentEvent[] {
		// la risposta a `account/rateLimits/read` che il nucleo chiede a inizio chat (#354)
		if (v.risposta === 'account/rateLimits/read' && isObj(v.result))
			return this.limiti(v.result.rateLimits, true);
		const method = str(v.method);
		if (!method) return [];
		const p = isObj(v.params) ? v.params : {};
		// una richiesta del server (i permessi): l'ha già risolta il nucleo
		if (v.id !== undefined && v.id !== null) return [];
		// un altro thread (una copia, `thread/fork`): non è di questa chat
		const del = str(p.threadId);
		if (del && this.capturedThreadId && del !== this.capturedThreadId) return [];
		// il processo serve una chat sola: il primo thread che si nomina è il suo (al primo turno un avviso può arrivare prima
		// di `turn/started`, e `thread/started` arriva prima del turno, quando la pagina non ascolta ancora)
		if (del && !this.capturedThreadId) this.cattura(del);
		switch (method) {
			case 'thread/started': {
				const id = isObj(p.thread) ? str(p.thread.id) : undefined;
				if (id && !this.capturedThreadId) this.cattura(id);
				return [];
			}
			case 'turn/started':
				return [];
			case 'item/started':
				return isObj(p.item) ? this.itemIniziato(p.item) : [];
			case 'item/completed':
				return isObj(p.item) ? this.itemFinito(p.item) : [];
			case 'item/agentMessage/delta':
				return this.pezzo('text', str(p.itemId), str(p.delta));
			case 'item/reasoning/summaryTextDelta':
				return this.pezzo('thinking', str(p.itemId), str(p.delta));
			case 'thread/tokenUsage/updated':
				return this.consumo(p.tokenUsage);
			case 'account/rateLimits/updated':
				return this.limiti(p.rateLimits, false);
			case 'turn/completed':
				return this.fine(isObj(p.turn) ? p.turn : {});
			case 'error': {
				// Codex riprova da sé («Reconnecting… 2/5»): uno stato, con i dettagli (lì ci sono le parole dell'accesso
				// perso); il fallimento vero arriva con `turn/completed` «failed»
				const t = testoErrore(p.error);
				return t ? [this.status(t)] : [];
			}
			default:
				if (AVVISI.has(method)) {
					const t = str(p.message) ?? str(p.summary);
					return t ? [this.status(t)] : [];
				}
				return [];
		}
	}

	private cattura(id: string): void {
		this.capturedThreadId = id;
		this.sessionId = id;
	}

	private chiave(itemId: string | undefined): string {
		return `${this.prefix}${itemId ?? 'item?'}`;
	}

	private blocco(kind: 'text' | 'thinking', itemId: string | undefined): string {
		return `${this.sessionId}#${this.prefix}${kind === 'text' ? 'c' : 'r'}:${itemId ?? '?'}`;
	}

	private pezzo(
		kind: 'text' | 'thinking',
		itemId: string | undefined,
		delta: string | undefined
	): AgentEvent[] {
		if (!delta) return [];
		const k = `${kind}:${itemId}`;
		this.pezzi.set(k, (this.pezzi.get(k) ?? '') + delta);
		return [this.testo(kind, itemId, delta, false)];
	}

	/** La fine di un blocco: ciò che manca ai pezzi arrivati (di solito niente), con `done`. */
	private chiudi(
		kind: 'text' | 'thinking',
		itemId: string | undefined,
		intero: string
	): AgentEvent[] {
		const k = `${kind}:${itemId}`;
		const arrivato = this.pezzi.get(k) ?? '';
		this.pezzi.delete(k);
		const resto = intero.startsWith(arrivato)
			? intero.slice(arrivato.length)
			: arrivato
				? ''
				: intero;
		return [this.testo(kind, itemId, resto, true)];
	}

	private testo(
		kind: 'text' | 'thinking',
		itemId: string | undefined,
		text: string,
		done: boolean
	): AgentEvent {
		return kind === 'text'
			? {
					type: 'text',
					id: this.id(),
					sessionId: this.sessionId,
					role: 'assistant',
					blockId: this.blocco('text', itemId),
					text,
					done
				}
			: {
					type: 'thinking',
					id: this.id(),
					sessionId: this.sessionId,
					blockId: this.blocco('thinking', itemId),
					text,
					done
				};
	}

	private itemIniziato(item: Json): AgentEvent[] {
		const tipo = str(item.type) ?? 'azione';
		if (NON_AZIONI.has(tipo)) return [];
		return [
			{
				type: 'tool_use',
				id: this.id(),
				sessionId: this.sessionId,
				toolUseId: this.chiave(str(item.id)),
				toolName: NOME_DI_EXEC[tipo] ?? tipo,
				// il comando com'è (come `exec`, dove la tabella della ricetta lo legge dall'input intero); gli altri item
				// portano già i campi che la tabella cerca (`changes.*.path`, `query`, `tool`/`arguments`)
				input: tipo === 'commandExecution' ? (str(item.command) ?? item) : item
			}
		];
	}

	private itemFinito(item: Json): AgentEvent[] {
		const tipo = str(item.type);
		const itemId = str(item.id);
		switch (tipo) {
			case 'agentMessage':
				return this.chiudi('text', itemId, str(item.text) ?? '');
			case 'reasoning': {
				const riassunto = Array.isArray(item.summary)
					? item.summary.filter((s): s is string => typeof s === 'string').join('\n\n')
					: '';
				return this.chiudi('thinking', itemId, riassunto);
			}
			default: {
				if (NON_AZIONI.has(tipo ?? '')) return [];
				const stato = str(item.status);
				const fallito = stato === 'failed' || stato === 'declined';
				let output: unknown = item;
				let isError = fallito;
				if (tipo === 'commandExecution') {
					output = str(item.aggregatedOutput) ?? '';
					const code = num(item.exitCode);
					isError = fallito || (code !== undefined && code !== 0);
				} else if (tipo === 'mcpToolCall') {
					const r = isObj(item.result) ? item.result : undefined;
					output = r?.content ?? item.error ?? item;
					isError = fallito || (item.error !== null && item.error !== undefined);
				}
				return [
					{
						type: 'tool_result',
						id: this.id(),
						sessionId: this.sessionId,
						toolUseId: this.chiave(itemId),
						output,
						isError
					}
				];
			}
		}
	}

	private consumo(u: unknown): AgentEvent[] {
		if (!isObj(u)) return [];
		const total = conti(u.total);
		const last = conti(u.last);
		if (!total || !last) return [];
		this.totale = total;
		const finestraContesto = num(u.modelContextWindow);
		return [
			{
				type: 'token_usage',
				id: this.id(),
				sessionId: this.sessionId,
				total,
				last,
				...(finestraContesto !== undefined ? { contextWindow: finestraContesto } : {})
			}
		];
	}

	/**
	 * I limiti (#354). La lettura (`account/rateLimits/read`) è la risposta intera: `complete`. La notizia
	 * (`account/rateLimits/updated`) porta `null` per ciò che non sa (anche tutto: è ciò che Codex scrive quando il suo
	 * server non dà i limiti), e non dice che quella finestra non c'è più: chi la riceve la unisce al valore di prima.
	 */
	private limiti(r: unknown, complete: boolean): AgentEvent[] {
		if (!isObj(r)) return [];
		const windows = [finestra('primary', r.primary), finestra('secondary', r.secondary)].filter(
			(w): w is RateLimitWindow => w !== undefined
		);
		const limitId = str(r.limitId);
		const planType = str(r.planType);
		const reached = str(r.rateLimitReachedType);
		const credits = crediti(r.credits);
		// una notizia senza niente dentro non è una notizia
		if (!complete && !windows.length && !credits && !reached) return [];
		return [
			{
				type: 'rate_limits',
				id: this.id(),
				sessionId: this.sessionId,
				windows,
				complete,
				...(limitId ? { limitId } : {}),
				...(credits ? { credits } : {}),
				...(planType ? { planType } : {}),
				...(reached ? { reached } : {})
			}
		];
	}

	private fine(turn: Json): AgentEvent[] {
		this.turnDone = true;
		const stato = str(turn.status);
		if (stato === 'interrupted')
			return [{ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'cancelled' }];
		if (stato === 'failed')
			return [
				this.errore(testoErrore(turn.error) ?? 'Turno fallito (dettaglio non disponibile).'),
				{ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'error' }
			];
		const out: AgentEvent[] = [];
		// il totale del thread, come `turn.completed` di `exec` (#272: non è il riempimento del contesto)
		const t = this.totale;
		if (t && t.inputTokens + t.outputTokens > 0)
			out.push({
				type: 'usage',
				id: this.id(),
				sessionId: this.sessionId,
				inputTokens: t.inputTokens,
				outputTokens: t.outputTokens
			});
		out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'ok' });
		return out;
	}

	private id(): string {
		return `${this.sessionId}-${this.prefix}x${++this.n}`;
	}

	private status(message: string): AgentEvent {
		return { type: 'status', id: this.id(), sessionId: this.sessionId, message };
	}

	private errore(message: string): AgentEvent {
		return { type: 'error', id: this.id(), sessionId: this.sessionId, message };
	}
}
