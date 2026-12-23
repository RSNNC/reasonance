/**
 * Parser RESILIENTE dello streaming Chat Completions "OpenAI-compatibile" →
 * `AgentEvent`. È il normalizer UNICO per tutti i provider compatibili
 * (Cerebras, Groq, OpenRouter, Kimi/Moonshot, Qwen/DashScope, GLM/Zhipu,
 * endpoint personalizzati…): stesso protocollo, base URL diversi.
 *
 * Forma del filo: chunk `chat.completion.chunk` con `choices[0].delta`
 * (`content`; il ragionamento arriva come `reasoning_content` — convenzione
 * DeepSeek adottata dai provider cinesi — o `reasoning` su OpenRouter),
 * `finish_reason` sull'ultimo chunk di contenuto, eventuale chunk usage e
 * terminatore letterale `[DONE]`. Gli errori possono arrivare come payload
 * `{"error":{…}}` nello stream; quelli di trasporto del nostro backend come
 * righe sintetiche in forma evento-`error` (uguale per tutti i provider).
 *
 * Regole d'oro: una riga non-JSON (eccetto `[DONE]`) o una forma sconosciuta
 * NON devono mai far crashare — vengono ignorate. `push()` non lancia mai.
 */
import type { AgentEvent } from './events';

interface RawToolCallDelta {
	index?: number;
	id?: string;
	function?: { name?: string; arguments?: string };
}
interface RawDelta {
	content?: string | null;
	reasoning_content?: string | null;
	reasoning?: string | null;
	tool_calls?: RawToolCallDelta[];
}
interface RawChoice {
	delta?: RawDelta;
	finish_reason?: string | null;
}
interface RawUsage {
	prompt_tokens?: number;
	completion_tokens?: number;
	/** Solo OpenRouter (#354): quanto è costata la richiesta, in dollari. Gli altri fornitori compatibili non lo dicono. */
	cost?: number;
}
interface RawChunk {
	type?: string; // presente solo nelle righe sintetiche del backend
	error?: { type?: string; code?: string | number; message?: string };
	choices?: RawChoice[];
	usage?: RawUsage | null;
}

export class ChatCompletionsSseParser {
	private n = 0;
	private turn = 0;
	private inputTokens = 0;
	private outputTokens = 0;
	/** il costo in dollari che il fornitore ha detto per la richiesta in corso; `undefined` = non lo dice */
	private costo: number | undefined;
	private finishReason: string | null = null;
	/** true fra il [DONE] di un turno e il primo chunk del successivo. */
	private finalized = true;
	/** tool_calls in costruzione del turno (per `index`): id/nome/arguments a frammenti. */
	private readonly toolCalls = new Map<number, { id: string; name: string; args: string }>();

	constructor(private readonly sessionId: string) {}

	private id(): string {
		return `${this.sessionId}-cc-${++this.n}`;
	}

	/** Analizza UNA riga (payload `data:`). Non lancia mai; ritorna 0+ eventi. */
	push(line: string): AgentEvent[] {
		const s = line.trim();
		if (s === '[DONE]') return this.finish();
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
		// Errore: riga sintetica del backend ({"type":"error"}) o payload nativo in stream.
		if (raw.type === 'error' || (raw.error && !raw.choices)) {
			const e = raw.error ?? {};
			this.finalized = true;
			return [
				{
					type: 'error',
					id: this.id(),
					sessionId: this.sessionId,
					message: e.message ?? 'errore sconosciuto dal provider',
					// `code` è il codice macchina specifico (es. invalid_api_key); `type` la classe.
					...(e.code != null || e.type != null ? { code: String(e.code ?? e.type) } : {})
				},
				{ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'error' }
			];
		}

		const out: AgentEvent[] = [];
		if (raw.usage) {
			this.inputTokens = raw.usage.prompt_tokens ?? this.inputTokens;
			this.outputTokens = raw.usage.completion_tokens ?? this.outputTokens;
			const c = raw.usage.cost;
			if (typeof c === 'number' && Number.isFinite(c) && c >= 0) this.costo = c;
		}

		const choice = raw.choices?.[0];
		if (!choice) return out;
		this.finalized = false; // c'è un turno in corso
		const d = choice.delta ?? {};
		const reasoning = d.reasoning_content ?? d.reasoning;
		if (typeof reasoning === 'string' && reasoning !== '') {
			out.push(this.thinking(reasoning, false));
		}
		if (typeof d.content === 'string' && d.content !== '') {
			out.push(this.text(d.content, false));
		}
		if (Array.isArray(d.tool_calls)) {
			for (const tc of d.tool_calls) {
				const idx = tc.index ?? 0;
				const acc = this.toolCalls.get(idx) ?? { id: '', name: '', args: '' };
				if (tc.id) acc.id = tc.id;
				if (tc.function?.name) acc.name = tc.function.name;
				if (tc.function?.arguments) acc.args += tc.function.arguments;
				this.toolCalls.set(idx, acc);
			}
		}
		if (choice.finish_reason) {
			this.finishReason = choice.finish_reason;
			if (choice.finish_reason === 'tool_calls') {
				// Turno con tool: emetti i tool_use (il done lo sopprime `finish`).
				out.push(...this.flushToolCalls());
			} else {
				out.push(this.text('', true)); // chiude il blocco testo del turno
			}
		}
		return out;
	}

	/** Emette un `tool_use` per ogni tool_call accumulata (in ordine di index). */
	private flushToolCalls(): AgentEvent[] {
		const calls = [...this.toolCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
		this.toolCalls.clear();
		return calls.map((c) => {
			let input: unknown = {};
			if (c.args) {
				try {
					input = JSON.parse(c.args);
				} catch {
					input = c.args;
				}
			}
			return {
				type: 'tool_use',
				id: this.id(),
				sessionId: this.sessionId,
				toolUseId: c.id || this.id(),
				toolName: c.name || 'tool',
				input
			};
		});
	}

	/** `[DONE]`: chiude il turno (usage + esito). Idempotente. */
	private finish(): AgentEvent[] {
		if (this.finalized) return [];
		this.finalized = true;
		const out: AgentEvent[] = [
			{
				type: 'usage',
				id: this.id(),
				sessionId: this.sessionId,
				inputTokens: this.inputTokens,
				outputTokens: this.outputTokens,
				// Per l'API il prompt inviato è già l'intero contesto → usato = input.
				...(this.inputTokens > 0 ? { contextTokens: this.inputTokens } : {}),
				...(this.costo !== undefined ? { costUsd: this.costo } : {})
			}
		];
		this.costo = undefined;
		// `tool_calls`: il turno chiama dei tool → NON è la fine. L'orchestratore (Rust)
		// li esegue e continua; il `done` arriva alla fine naturale (o come control-line).
		if (this.finishReason === 'tool_calls') {
			this.turn++;
			this.inputTokens = 0;
			this.outputTokens = 0;
			this.finishReason = null;
			return out;
		}
		if (this.finishReason === 'content_filter') {
			out.push({
				type: 'error',
				id: this.id(),
				sessionId: this.sessionId,
				message: 'La risposta è stata interrotta dai filtri del provider.',
				code: 'content_filter'
			});
			out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'error' });
		} else {
			if (this.finishReason === 'length') {
				out.push({
					type: 'status',
					id: this.id(),
					sessionId: this.sessionId,
					message: 'La risposta ha raggiunto il limite di lunghezza ed è stata troncata.'
				});
			}
			out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'ok' });
		}
		// Prossimo turno: blocco nuovo, contatori azzerati.
		this.turn++;
		this.inputTokens = 0;
		this.outputTokens = 0;
		this.finishReason = null;
		return out;
	}

	private text(text: string, done: boolean): AgentEvent {
		return {
			type: 'text',
			id: this.id(),
			sessionId: this.sessionId,
			role: 'assistant',
			blockId: `c${this.turn}#t`,
			text,
			done
		};
	}

	private thinking(text: string, done: boolean): AgentEvent {
		return {
			type: 'thinking',
			id: this.id(),
			sessionId: this.sessionId,
			blockId: `c${this.turn}#th`,
			text,
			done
		};
	}
}
