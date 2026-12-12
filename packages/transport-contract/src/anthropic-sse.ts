/**
 * Parser RESILIENTE dello streaming SSE dell'API Anthropic (`POST /v1/messages`,
 * `stream: true`) → `AgentEvent`. È il normalizer del trasporto API-diretta (FR1.1,
 * issue #102): il gemello di `StreamJsonParser` (che normalizza la CLI).
 *
 * Il lato Rust apre la richiesta HTTP (chiave dal keychain, MAI nel frontend) e inoltra
 * al frontend SOLO il payload JSON di ogni evento SSE, una riga per evento — stesso
 * pattern "Rust = tubo sottile, TS = parser" del trasporto CLI. Gli errori di trasporto
 * (rete giù, HTTP non-2xx) arrivano come righe sintetiche nello stesso formato
 * dell'evento `error` SSE, così il parser resta uno solo.
 *
 * Regole d'oro (come StreamJsonParser): una riga non-JSON o un evento sconosciuto NON
 * devono mai far crashare — vengono ignorati. `push()` non lancia mai.
 */
import type { AgentEvent } from './events';

// — Forme minime degli eventi SSE a cui ci leghiamo (i campi extra sono ignorati). —
interface RawDelta {
	type?: string;
	text?: string;
	thinking?: string;
	partial_json?: string;
	stop_reason?: string | null;
}
interface RawContentBlock {
	type?: string;
	id?: string;
	name?: string;
}
interface RawUsage {
	input_tokens?: number;
	output_tokens?: number;
	cache_read_input_tokens?: number;
	cache_creation_input_tokens?: number;
}
interface RawMessage {
	id?: string;
	usage?: RawUsage;
}
interface RawSseEvent {
	type?: string;
	index?: number;
	message?: RawMessage;
	content_block?: RawContentBlock;
	delta?: RawDelta;
	usage?: RawUsage;
	error?: { type?: string; message?: string };
}

interface BlockState {
	kind: 'text' | 'thinking' | 'tool_use';
	blockId: string;
	toolUseId?: string | undefined;
	toolName?: string | undefined;
	jsonBuf: string;
}

export class AnthropicSseParser {
	private n = 0;
	private currentMessageId = '';
	private inputTokens = 0;
	private contextTokens = 0;
	private outputTokens = 0;
	private stopReason: string | null = null;
	private readonly blocks = new Map<number, BlockState>();

	constructor(private readonly sessionId: string) {}

	private id(): string {
		return `${this.sessionId}-api-${++this.n}`;
	}

	/** Analizza UNA riga (payload `data:` di un evento SSE). Non lancia mai; ritorna 0+ eventi. */
	push(line: string): AgentEvent[] {
		const s = line.trim();
		if (!s || s[0] !== '{') return [];
		let raw: RawSseEvent;
		try {
			raw = JSON.parse(s) as RawSseEvent;
		} catch {
			return [];
		}
		try {
			return this.handle(raw);
		} catch {
			return []; // resilienza totale: nessun evento mal formato può rompere lo stream
		}
	}

	private handle(raw: RawSseEvent): AgentEvent[] {
		switch (raw.type) {
			case 'message_start': {
				this.currentMessageId = raw.message?.id ?? '';
				this.inputTokens = raw.message?.usage?.input_tokens ?? 0;
				// Contesto pieno = input non-cache + cache letta + cache creata (come la CLI).
				this.contextTokens =
					this.inputTokens +
					(raw.message?.usage?.cache_read_input_tokens ?? 0) +
					(raw.message?.usage?.cache_creation_input_tokens ?? 0);
				this.outputTokens = 0;
				this.stopReason = null;
				this.blocks.clear();
				return [];
			}
			case 'content_block_start': {
				const idx = raw.index ?? 0;
				const cb = raw.content_block ?? {};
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
				const b = this.blocks.get(raw.index ?? 0);
				const d = raw.delta ?? {};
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
				return []; // signature_delta / altro → il frontend non ne ha bisogno
			}
			case 'content_block_stop': {
				const idx = raw.index ?? 0;
				const b = this.blocks.get(idx);
				if (!b) return [];
				this.blocks.delete(idx);
				if (b.kind === 'text') return [this.text(b.blockId, '', true)];
				if (b.kind === 'thinking') return [this.thinking(b.blockId, '', true)];
				return [this.toolUse(b.toolUseId, b.toolName, b.jsonBuf)];
			}
			case 'message_delta': {
				this.outputTokens = raw.usage?.output_tokens ?? this.outputTokens;
				this.stopReason = raw.delta?.stop_reason ?? this.stopReason;
				return [];
			}
			case 'message_stop':
				return this.onMessageStop();
			case 'error': {
				const e = raw.error ?? {};
				return [
					{
						type: 'error',
						id: this.id(),
						sessionId: this.sessionId,
						message: e.message ?? 'errore sconosciuto dal provider',
						...(e.type != null ? { code: e.type } : {})
					},
					{ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'error' }
				];
			}
			default:
				return []; // ping / eventi futuri → silenzio
		}
	}

	// — fine messaggio: consumo + esito del turno (mappando lo stop_reason) —
	private onMessageStop(): AgentEvent[] {
		const out: AgentEvent[] = [
			{
				type: 'usage',
				id: this.id(),
				sessionId: this.sessionId,
				inputTokens: this.inputTokens,
				outputTokens: this.outputTokens,
				...(this.contextTokens > 0 ? { contextTokens: this.contextTokens } : {})
			}
		];
		// `tool_use`: il turno chiama dei tool → NON è la fine. L'orchestratore (Rust)
		// li esegue e continua; il `done` arriverà al termine naturale del giro (o come
		// riga di controllo se il loop si ferma prima). Emettiamo solo il consumo.
		if (this.stopReason === 'tool_use') {
			this.blocks.clear();
			return out;
		}
		if (this.stopReason === 'refusal') {
			out.push({
				type: 'error',
				id: this.id(),
				sessionId: this.sessionId,
				message:
					'Il modello ha rifiutato di rispondere a questa richiesta (limite di sicurezza del provider).',
				code: 'refusal'
			});
			out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'error' });
		} else {
			if (this.stopReason === 'max_tokens') {
				out.push({
					type: 'status',
					id: this.id(),
					sessionId: this.sessionId,
					message: 'La risposta ha raggiunto il limite di lunghezza ed è stata troncata.'
				});
			}
			out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'ok' });
		}
		this.blocks.clear();
		return out;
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
}
