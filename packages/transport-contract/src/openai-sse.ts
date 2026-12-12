/**
 * Parser RESILIENTE dello streaming della OpenAI Responses API (`POST /v1/responses`,
 * `stream: true`) → `AgentEvent`. Normalizer del trasporto API-diretta multi-provider
 * (FR1.1 §8): fratello di `AnthropicSseParser` e `GeminiSseParser`.
 *
 * Gli eventi SSE della Responses API sono tipizzati e il campo `type` nel JSON
 * coincide col nome dell'evento: il lato Rust inoltra SOLO i payload `data:` e qui
 * si smista su `type`. Gli errori di trasporto del backend arrivano come righe
 * sintetiche in forma evento-`error` annidata (uguale per tutti i provider).
 *
 * Regole d'oro: una riga non-JSON o un evento sconosciuto NON devono mai far
 * crashare — vengono ignorati. `push()` non lancia mai.
 */
import type { AgentEvent } from './events';

interface RawUsage {
	input_tokens?: number;
	output_tokens?: number;
}
interface RawResponse {
	status?: string;
	usage?: RawUsage;
	incomplete_details?: { reason?: string };
	error?: { code?: string; message?: string };
}
interface RawItem {
	type?: string;
	id?: string;
	call_id?: string;
	name?: string;
	arguments?: string;
}
interface RawEvent {
	type?: string;
	item_id?: string;
	output_index?: number;
	summary_index?: number;
	delta?: string;
	item?: RawItem;
	response?: RawResponse;
	// evento `error` nativo (campi piatti) e riga sintetica del backend (annidata)
	code?: string;
	message?: string;
	error?: { type?: string; code?: string; message?: string };
}

export class OpenAiSseParser {
	private n = 0;
	/** true se il turno ha prodotto una function_call: il done va rimandato (loop). */
	private sawToolCall = false;

	constructor(private readonly sessionId: string) {}

	private id(): string {
		return `${this.sessionId}-oa-${++this.n}`;
	}

	/** Analizza UNA riga (payload `data:`). Non lancia mai; ritorna 0+ eventi. */
	push(line: string): AgentEvent[] {
		const s = line.trim();
		if (!s || s[0] !== '{') return [];
		let raw: RawEvent;
		try {
			raw = JSON.parse(s) as RawEvent;
		} catch {
			return [];
		}
		try {
			return this.handle(raw);
		} catch {
			return [];
		}
	}

	private handle(raw: RawEvent): AgentEvent[] {
		switch (raw.type) {
			case 'response.output_text.delta':
				return [this.text(this.textBlockId(raw), raw.delta ?? '', false)];
			case 'response.output_text.done':
				return [this.text(this.textBlockId(raw), '', true)];
			case 'response.reasoning_summary_text.delta':
				return [this.thinking(this.summaryBlockId(raw), raw.delta ?? '', false)];
			case 'response.reasoning_summary_text.done':
				return [this.thinking(this.summaryBlockId(raw), '', true)];
			case 'response.output_item.done': {
				// Una function_call completata → evento tool_use (l'orchestratore la esegue).
				const item = raw.item;
				if (item?.type === 'function_call') {
					this.sawToolCall = true;
					let input: unknown = {};
					if (item.arguments) {
						try {
							input = JSON.parse(item.arguments);
						} catch {
							input = item.arguments;
						}
					}
					return [
						{
							type: 'tool_use',
							id: this.id(),
							sessionId: this.sessionId,
							toolUseId: item.call_id ?? this.id(),
							toolName: item.name ?? 'tool',
							input
						}
					];
				}
				return [];
			}
			case 'response.completed':
				return this.finish(raw.response, false);
			case 'response.incomplete':
				return this.finish(raw.response, true);
			case 'response.failed': {
				const e = raw.response?.error ?? {};
				return this.errorAndDone(e.message ?? 'generazione fallita', e.code);
			}
			case 'error': {
				// Nativo (piatto) oppure sintetico del backend (annidato).
				const message = raw.error?.message ?? raw.message ?? 'errore sconosciuto dal provider';
				const code = raw.error?.type ?? raw.error?.code ?? raw.code;
				return this.errorAndDone(message, code);
			}
			default:
				return []; // created / in_progress / item.added / part.added / futuri → silenzio
		}
	}

	private finish(response: RawResponse | undefined, incomplete: boolean): AgentEvent[] {
		const out: AgentEvent[] = [
			{
				type: 'usage',
				id: this.id(),
				sessionId: this.sessionId,
				inputTokens: response?.usage?.input_tokens ?? 0,
				outputTokens: response?.usage?.output_tokens ?? 0,
				// Per l'API il prompt inviato è già l'intero contesto → usato = input.
				...(response?.usage?.input_tokens ? { contextTokens: response.usage.input_tokens } : {})
			}
		];
		// Turno con tool (e non troncato): NON è la fine, l'orchestratore esegue e
		// continua; il `done` arriva alla fine naturale o come control-line.
		if (this.sawToolCall && !incomplete) {
			this.sawToolCall = false;
			return out;
		}
		this.sawToolCall = false;
		if (incomplete) {
			out.push({
				type: 'status',
				id: this.id(),
				sessionId: this.sessionId,
				message: 'La risposta ha raggiunto il limite di lunghezza ed è stata troncata.'
			});
		}
		out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'ok' });
		return out;
	}

	private errorAndDone(message: string, code: string | undefined): AgentEvent[] {
		return [
			{
				type: 'error',
				id: this.id(),
				sessionId: this.sessionId,
				message,
				...(code != null ? { code } : {})
			},
			{ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'error' }
		];
	}

	private textBlockId(raw: RawEvent): string {
		return `${raw.item_id ?? 'm'}#${raw.output_index ?? 0}`;
	}

	private summaryBlockId(raw: RawEvent): string {
		return `${raw.item_id ?? 'r'}#s${raw.summary_index ?? 0}`;
	}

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
}
