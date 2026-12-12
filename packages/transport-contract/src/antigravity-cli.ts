/**
 * Parser del flusso di Antigravity CLI (`agy`, #359): normalizza l'uscita di
 * `agy --input-format stream-json --output-format stream-json -p=` negli `AgentEvent` condivisi.
 *
 * Schema verificato DAL VIVO su agy 1.5.0 (05/11/2026, col finto server Gemini, senza account) e confermato
 * dalla pagina ufficiale «Headless mode» (antigravity.google/docs/cli/headless):
 *   {"event":"init","conversation_id":"<uuid>","init":{"cwd":…,"tools":[…],"permission_mode":…}}   ← id di AGY
 *   {"event":"step_update","step_update":{"step_index":1,"state":"ACTIVE","step_type":"agent_response",
 *    "text_delta":"Let me "}}                                          ← il testo arriva a pezzi
 *   {"event":"step_update","step_update":{…,"state":"DONE","step_type":"agent_response","text_delta":"\n",
 *    "usage":{"input_tokens","output_tokens","thinking_tokens","cache_read_tokens","total_tokens"}}}
 *   {"event":"step_update","step_update":{…,"step_type":"tool","state":"ACTIVE","tool_name":"run_command",
 *    "tool_info":{"name":…,"parameters":{…}}}}  → poi "DONE" con tool_info.output, o "ERROR" con
 *    tool_info.error.message
 *   {"event":"result","result":{"conversation_id":…,"status":"SUCCESS"|"ERROR","response":…,"error":…,
 *    "usage":{…},"finished_reason":"interrupted"|"error"|"print_timeout"}}
 * ⚠️ CANARINO: schema giovane (Google lo sta ancora allargando: `control_request` «is not supported yet»),
 * ri-verificare a ogni aggiornamento della CLI col finto server (`apps/desktop/e2e-tauri/finto-gemini.mjs`).
 *
 * Particolarità:
 *  - l'id della conversazione lo ASSEGNA agy (`init`): il parser lo cattura e da lì timbra gli eventi con quello
 *    (come Codex). Senza accesso il `result` ha `conversation_id` vuoto: niente da catturare;
 *  - `result.usage` è CUMULATIVO sulle conversazioni riprese: i token del turno sono la somma dei passi, e il
 *    riempimento del contesto è il totale dell'ultimo passo (l'ultima chiamata al modello);
 *  - il pensiero del modello non c'è nel flusso, solo i suoi token;
 *  - un passo `agent_response` è un blocco di testo: i pezzi si accodano, il `DONE` lo chiude.
 */
import type { AgentEvent } from './events';

interface AgyUsage {
	input_tokens?: number;
	output_tokens?: number;
	total_tokens?: number;
}

interface AgyStep {
	step_index?: number;
	state?: string;
	step_type?: string;
	text_delta?: string;
	tool_name?: string;
	tool_info?: {
		name?: string;
		parameters?: unknown;
		output?: unknown;
		error?: { message?: string } | string;
	};
	usage?: AgyUsage;
	message?: string;
	error?: { message?: string } | string;
}

interface AgyLine {
	event?: string;
	conversation_id?: string;
	step_update?: AgyStep;
	result?: {
		conversation_id?: string;
		status?: string;
		error?: string;
		finished_reason?: string;
	};
	error?: { message?: string } | string;
	message?: string;
}

/** I passi che non dicono niente alla persona: l'eco della sua domanda, i punti di salvataggio. */
const PASSI_MUTI = new Set(['user_input', 'checkpoint']);

export class AntigravityCliParser {
	private n = 0;
	private sessionId: string;
	private capturedId: string | null = null;
	private plainLines: string[] = [];
	private turnDone = false;
	/** Il blocco di testo aperto, per passo. */
	private textBlock: { step: number; blockId: string } | null = null;
	private inputTokens = 0;
	private outputTokens = 0;
	private lastStepTotal = 0;

	/** `prefix`: disambigua gli id fra TURNI diversi (ogni turno di agy è un processo, e un parser, nuovo). */
	constructor(
		provisionalSessionId: string,
		private readonly prefix = ''
	) {
		this.sessionId = provisionalSessionId;
	}

	/** L'id della conversazione di agy, appena noto (= l'id da salvare e da passare a `--conversation`). */
	threadId(): string | null {
		return this.capturedId;
	}

	/** Testo non-JSON accumulato (diagnostica in chiaro della CLI). */
	plainOutput(): string | undefined {
		const s = this.plainLines.join('\n').trim();
		return s.length > 0 ? s : undefined;
	}

	/** true se il turno ha già chiuso (`result`): l'uscita del processo dopo è fisiologica. */
	isTurnDone(): boolean {
		return this.turnDone;
	}

	push(raw: string): AgentEvent[] {
		const line = raw.trim();
		if (line === '') return [];
		if (!line.startsWith('{')) {
			this.plainLines.push(line);
			return [];
		}
		let v: AgyLine;
		try {
			v = JSON.parse(line) as AgyLine;
		} catch {
			this.plainLines.push(line);
			return [];
		}
		switch (v.event) {
			case 'init':
				this.capture(v.conversation_id);
				return [];
			case 'step_update':
				return v.step_update ? this.onStep(v.step_update) : [];
			case 'result':
				return this.onResult(v.result ?? {});
			case 'error':
				return [this.error(messaggio(v.error) ?? v.message ?? 'Errore di Antigravity.')];
			default:
				// Evento sconosciuto → status generico (resilienza, come gli altri parser).
				return [this.status(`antigravity: evento ${v.event ?? 'senza nome'}`)];
		}
	}

	private capture(id: string | undefined): void {
		if (id && this.capturedId === null) {
			this.capturedId = id;
			this.sessionId = id; // da qui in poi gli eventi portano l'id VERO
		}
	}

	private onStep(s: AgyStep): AgentEvent[] {
		const tipo = s.step_type ?? '';
		if (PASSI_MUTI.has(tipo)) return [];
		if (tipo === 'agent_response') return this.onResponse(s);
		if (tipo === 'tool') return this.onTool(s);
		if (tipo === 'error_message') {
			// Il fallimento vero lo dice il `result`; qui resta uno stato, che serve a riconoscere l'accesso perso.
			const testo = messaggio(s.error) ?? s.message ?? s.text_delta;
			return testo ? [this.status(testo)] : [];
		}
		return [this.status(`antigravity: passo ${tipo || 'senza tipo'}`)];
	}

	private onResponse(s: AgyStep): AgentEvent[] {
		const out: AgentEvent[] = [];
		const step = s.step_index ?? -1;
		if (this.textBlock !== null && this.textBlock.step !== step) out.push(...this.closeTextBlock());
		const delta = s.text_delta ?? '';
		if (delta !== '' && (this.textBlock !== null || delta.trim() !== '')) {
			if (this.textBlock === null) {
				this.textBlock = { step, blockId: `${this.sessionId}#${this.prefix}a${step}` };
			}
			out.push({
				type: 'text',
				id: this.id(),
				sessionId: this.sessionId,
				role: 'assistant',
				blockId: this.textBlock.blockId,
				text: delta,
				done: false
			});
		}
		if (s.state === 'DONE') {
			out.push(...this.closeTextBlock());
			const u = s.usage;
			if (u) {
				this.inputTokens += u.input_tokens ?? 0;
				this.outputTokens += u.output_tokens ?? 0;
				const total = u.total_tokens ?? (u.input_tokens ?? 0) + (u.output_tokens ?? 0);
				if (total > 0) this.lastStepTotal = total;
			}
		}
		return out;
	}

	private onTool(s: AgyStep): AgentEvent[] {
		const out = this.closeTextBlock();
		const toolUseId = `${this.prefix}s${s.step_index ?? '?'}`;
		const info = s.tool_info ?? {};
		if (s.state === 'ACTIVE') {
			out.push({
				type: 'tool_use',
				id: this.id(),
				sessionId: this.sessionId,
				toolUseId,
				toolName: s.tool_name ?? info.name ?? 'tool',
				input: info.parameters ?? null
			});
		} else if (s.state === 'DONE' || s.state === 'ERROR') {
			const isError = s.state === 'ERROR';
			out.push({
				type: 'tool_result',
				id: this.id(),
				sessionId: this.sessionId,
				toolUseId,
				output: isError
					? (messaggio(info.error) ?? 'Errore dello strumento.')
					: (info.output ?? ''),
				isError
			});
		}
		return out;
	}

	private onResult(r: NonNullable<AgyLine['result']>): AgentEvent[] {
		this.capture(r.conversation_id);
		const out = this.closeTextBlock();
		const interrotto = r.error === 'interrupted' || r.finished_reason === 'interrupted';
		const riuscito = r.status === 'SUCCESS';
		if (!riuscito && !interrotto) {
			out.push(this.error(r.error || 'Antigravity si è fermato (dettaglio non disponibile).'));
		}
		if (this.inputTokens + this.outputTokens > 0) {
			out.push({
				type: 'usage',
				id: this.id(),
				sessionId: this.sessionId,
				inputTokens: this.inputTokens,
				outputTokens: this.outputTokens,
				// L'ultima chiamata al modello porta tutta la conversazione: è il riempimento del contesto. La
				// finestra del modello agy non la dice → assente (il misuratore mostra i token, non la %).
				...(this.lastStepTotal > 0 ? { contextTokens: this.lastStepTotal } : {})
			});
		}
		this.turnDone = true;
		out.push({
			type: 'done',
			id: this.id(),
			sessionId: this.sessionId,
			status: riuscito ? 'ok' : interrotto ? 'cancelled' : 'error'
		});
		return out;
	}

	/** Chiude il blocco testo aperto (i pezzi successivi apriranno un blocco nuovo). */
	private closeTextBlock(): AgentEvent[] {
		if (this.textBlock === null) return [];
		const { blockId } = this.textBlock;
		this.textBlock = null;
		return [
			{
				type: 'text',
				id: this.id(),
				sessionId: this.sessionId,
				role: 'assistant',
				blockId,
				text: '',
				done: true
			}
		];
	}

	private id(): string {
		return `${this.sessionId}-${this.prefix}a${++this.n}`;
	}

	private status(message: string): AgentEvent {
		return { type: 'status', id: this.id(), sessionId: this.sessionId, message };
	}

	private error(message: string): AgentEvent {
		return { type: 'error', id: this.id(), sessionId: this.sessionId, message };
	}
}

/** Il messaggio di un errore di agy, nelle sue forme (testo, o `{ message }`). */
function messaggio(e: { message?: string } | string | undefined): string | undefined {
	if (typeof e === 'string') return e || undefined;
	return e?.message || undefined;
}
