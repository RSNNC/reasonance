/**
 * Parser RESILIENTE dello streaming Gemini (`:streamGenerateContent?alt=sse`) →
 * `AgentEvent`. Normalizer del trasporto API-diretta multi-provider (FR1.1 §8):
 * fratello di `AnthropicSseParser` e `OpenAiSseParser`.
 *
 * Ogni payload `data:` è una GenerateContentResponse completa: i part di testo si
 * concatenano (blockId stabile per turno), i part con `thought: true` sono sommari
 * di ragionamento, la fine turno è il chunk con `finishReason` (niente [DONE]).
 * Gli errori di trasporto del backend arrivano come righe sintetiche in forma
 * evento-`error` (uguale per tutti i provider); per difesa capiamo anche
 * l'error-envelope nativo di Google.
 *
 * Regole d'oro: una riga non-JSON o una forma sconosciuta NON devono mai far
 * crashare — vengono ignorate. `push()` non lancia mai.
 */
import type { AgentEvent } from './events';

interface RawPart {
	text?: string;
	thought?: boolean;
	functionCall?: { name?: string; args?: unknown };
}
interface RawCandidate {
	content?: { parts?: RawPart[] };
	finishReason?: string;
}
interface RawUsage {
	promptTokenCount?: number;
	candidatesTokenCount?: number;
}
interface RawChunk {
	type?: string; // presente solo nelle righe sintetiche del backend
	error?: { type?: string; message?: string; status?: string; code?: number };
	candidates?: RawCandidate[];
	usageMetadata?: RawUsage;
	promptFeedback?: { blockReason?: string };
}

/** finishReason che indicano un blocco del contenuto (→ errore comprensibile). */
const BLOCK_REASONS = new Set(['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII']);

export class GeminiSseParser {
	private n = 0;
	private turn = 0;
	private inputTokens = 0;
	private outputTokens = 0;
	/** true se il turno ha prodotto un functionCall: il done va rimandato (loop). */
	private sawToolCall = false;

	constructor(private readonly sessionId: string) {}

	private id(): string {
		return `${this.sessionId}-gm-${++this.n}`;
	}

	/** Analizza UNA riga (payload `data:`). Non lancia mai; ritorna 0+ eventi. */
	push(line: string): AgentEvent[] {
		const s = line.trim();
		if (!s || s[0] !== '{') return [];
		let raw: RawChunk;
		try {
			raw = JSON.parse(s) as RawChunk;
		} catch {
			return [];
		}
		try {
			return this.handle(raw);
		} catch {
			return [];
		}
	}

	private handle(raw: RawChunk): AgentEvent[] {
		// Riga sintetica del backend ({"type":"error",…}) o envelope nativo ({"error":{…}}).
		if (raw.type === 'error' || (raw.error && !raw.candidates)) {
			const e = raw.error ?? {};
			return this.errorAndDone(e.message ?? 'errore sconosciuto dal provider', e.type ?? e.status);
		}
		// Prompt bloccato in partenza: nessun candidato arriverà.
		if (raw.promptFeedback?.blockReason && !raw.candidates?.length) {
			return this.errorAndDone(
				'La richiesta è stata bloccata dai filtri del provider.',
				raw.promptFeedback.blockReason
			);
		}

		const out: AgentEvent[] = [];
		if (raw.usageMetadata) {
			this.inputTokens = raw.usageMetadata.promptTokenCount ?? this.inputTokens;
			this.outputTokens = raw.usageMetadata.candidatesTokenCount ?? this.outputTokens;
		}

		const candidate = raw.candidates?.[0];
		if (!candidate) return out;
		for (const part of candidate.content?.parts ?? []) {
			if (part.functionCall) {
				// Chiamata tool → evento tool_use (l'orchestratore la esegue). Gemini non
				// ha un id: correliamo per nome.
				this.sawToolCall = true;
				out.push({
					type: 'tool_use',
					id: this.id(),
					sessionId: this.sessionId,
					toolUseId: part.functionCall.name ?? this.id(),
					toolName: part.functionCall.name ?? 'tool',
					input: part.functionCall.args ?? {}
				});
				continue;
			}
			if (typeof part.text !== 'string' || part.text === '') continue;
			if (part.thought === true) {
				out.push(this.thinking(part.text, false));
			} else {
				out.push(this.text(part.text, false));
			}
		}

		const reason = candidate.finishReason;
		if (reason) {
			out.push(this.text('', true)); // chiude il blocco testo del turno
			out.push({
				type: 'usage',
				id: this.id(),
				sessionId: this.sessionId,
				inputTokens: this.inputTokens,
				outputTokens: this.outputTokens,
				...(this.inputTokens > 0 ? { contextTokens: this.inputTokens } : {})
			});
			// Turno con tool (e non bloccato): NON è la fine, l'orchestratore continua.
			const hadTool = this.sawToolCall;
			this.sawToolCall = false;
			if (hadTool && !BLOCK_REASONS.has(reason)) {
				this.turn++;
				this.inputTokens = 0;
				this.outputTokens = 0;
				return out; // niente done: il loop prosegue
			}
			if (BLOCK_REASONS.has(reason)) {
				out.push({
					type: 'error',
					id: this.id(),
					sessionId: this.sessionId,
					message: 'La risposta è stata interrotta dai filtri del provider.',
					code: reason
				});
				out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'error' });
			} else {
				if (reason === 'MAX_TOKENS') {
					out.push({
						type: 'status',
						id: this.id(),
						sessionId: this.sessionId,
						message: 'La risposta ha raggiunto il limite di lunghezza ed è stata troncata.'
					});
				}
				out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'ok' });
			}
			// Prossimo turno: blocco nuovo, contatori usage azzerati.
			this.turn++;
			this.inputTokens = 0;
			this.outputTokens = 0;
		}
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

	private text(text: string, done: boolean): AgentEvent {
		return {
			type: 'text',
			id: this.id(),
			sessionId: this.sessionId,
			role: 'assistant',
			blockId: `g${this.turn}#t`,
			text,
			done
		};
	}

	private thinking(text: string, done: boolean): AgentEvent {
		return {
			type: 'thinking',
			id: this.id(),
			sessionId: this.sessionId,
			blockId: `g${this.turn}#th`,
			text,
			done
		};
	}
}
