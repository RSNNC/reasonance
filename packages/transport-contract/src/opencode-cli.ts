/**
 * Parser del JSONL di `opencode run --format json` (#209, fetta 4): normalizza gli
 * eventi step/part di opencode negli `AgentEvent` condivisi.
 *
 * Schema osservato DAL VIVO su opencode 1.17.13 (probe col mock chat-completions
 * locale, scratchpad/opencode-probe — righe reali nei test):
 *   {"type":"step_start","sessionID":"ses_…","part":{…,"type":"step-start"}}
 *   {"type":"text","sessionID":…,"part":{"id":"prt_…","type":"text","text":"…"}}
 *   {"type":"step_finish","sessionID":…,"part":{"reason":"stop"|"tool-calls",
 *    "tokens":{"input":…,"output":…,"reasoning":…,"cache":{"read":…,"write":…}},"cost":…}}
 * ⚠️ CANARINO: gli eventi TOOL non sono stati catturati di prima mano (l'init di
 * opencode nel sandbox dipende dalla rete e si blocca a intermittenza): la forma
 * `{"type":"tool_use"|"tool","part":{"tool":…,"state":{status,input,output}}}` viene
 * dalla doc/cheatsheet — da CONFERMARE al collaudo reale, il parser è tollerante.
 *
 * Particolarità:
 *  - il session id (`ses_…`) lo ASSEGNA opencode: catturato dal primo evento
 *    (l'adapter risolve send() con quello; la ripresa è `run -s <ses_id>`);
 *  - il testo di un part può arrivare CUMULATIVO su più eventi con lo stesso part.id
 *    → si emette solo il SUFFISSO nuovo (stesso blockId), robusto anche se arriva
 *    una volta sola completo;
 *  - un turno = più step (reason "tool-calls" continua); fine turno = reason "stop".
 */
import type { AgentEvent } from './events';

interface OcPart {
	id?: string;
	type?: string;
	text?: string;
	reason?: string;
	tool?: string;
	name?: string;
	state?: { status?: string; input?: unknown; output?: unknown; error?: string };
	tokens?: { input?: number; output?: number; cache?: { read?: number; write?: number } };
	cost?: number;
	[k: string]: unknown;
}

interface OcLine {
	type?: string;
	sessionID?: string;
	part?: OcPart;
	error?: unknown;
	message?: string;
}

export class OpencodeCliParser {
	private n = 0;
	private sessionId: string;
	private captured: string | null = null;
	private plainLines: string[] = [];
	private turnDone = false;
	/** testo già emesso per part.id (i part text possono arrivare cumulativi). */
	private readonly textSeen = new Map<string, string>();
	private readonly toolStarted = new Set<string>();

	constructor(
		provisionalSessionId: string,
		private readonly prefix = ''
	) {
		this.sessionId = provisionalSessionId;
	}

	/** Il session id assegnato da opencode (`ses_…`), appena noto. */
	threadId(): string | null {
		return this.captured;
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
		if (!line.startsWith('{')) {
			this.plainLines.push(line);
			return [];
		}
		let v: OcLine;
		try {
			v = JSON.parse(line) as OcLine;
		} catch {
			this.plainLines.push(line);
			return [];
		}
		if (v.sessionID && this.captured === null) {
			this.captured = v.sessionID;
			this.sessionId = v.sessionID;
		}
		const part = v.part ?? {};
		switch (v.type) {
			case 'step_start':
				return [];
			case 'text':
				return this.onText(part);
			case 'reasoning':
				// il ragionamento, solo se opencode è lanciato con `--thinking` (#377; provato su 1.17.13)
				return this.onReasoning(part);
			case 'tool_use':
			case 'tool':
				return this.onTool(part);
			case 'step_finish':
				return this.onStepFinish(part);
			case 'error':
				return [
					this.error(typeof v.error === 'string' ? v.error : (v.message ?? 'errore di opencode'))
				];
			default:
				// Part di tipo tool veicolato con un type sconosciuto → prova comunque il tool.
				if (part.type === 'tool' || part.tool) return this.onTool(part);
				return [this.status(`opencode: evento ${v.type ?? 'senza tipo'}`)];
		}
	}

	private onText(part: OcPart): AgentEvent[] {
		const key = part.id ?? 'txt';
		const full = part.text ?? '';
		const prev = this.textSeen.get(key) ?? '';
		// Cumulativo → solo il suffisso; testo nuovo/riscritto → blocco intero.
		const delta = full.startsWith(prev) ? full.slice(prev.length) : full;
		this.textSeen.set(key, full);
		if (delta === '') return [];
		return [
			{
				type: 'text',
				id: this.id(),
				sessionId: this.sessionId,
				role: 'assistant',
				blockId: `${this.sessionId}#${this.prefix}o${key}`,
				text: delta,
				done: false
			}
		];
	}

	private onReasoning(part: OcPart): AgentEvent[] {
		const key = `r${part.id ?? 'pensiero'}`;
		const full = part.text ?? '';
		const prev = this.textSeen.get(key) ?? '';
		const delta = full.startsWith(prev) ? full.slice(prev.length) : full;
		this.textSeen.set(key, full);
		if (delta === '') return [];
		return [
			{
				type: 'thinking',
				id: this.id(),
				sessionId: this.sessionId,
				blockId: `${this.sessionId}#${this.prefix}${key}`,
				text: delta,
				done: false
			}
		];
	}

	private onTool(part: OcPart): AgentEvent[] {
		const key = `${this.prefix}${part.id ?? 'tool?'}`;
		const name = part.tool ?? part.name ?? 'tool';
		const status = part.state?.status ?? 'completed';
		const out: AgentEvent[] = [];
		if (!this.toolStarted.has(key)) {
			this.toolStarted.add(key);
			out.push({
				type: 'tool_use',
				id: this.id(),
				sessionId: this.sessionId,
				toolUseId: key,
				toolName: name,
				input: part.state?.input ?? null
			});
		}
		if (status === 'completed' || status === 'error') {
			out.push({
				type: 'tool_result',
				id: this.id(),
				sessionId: this.sessionId,
				toolUseId: key,
				output: part.state?.output ?? part.state?.error ?? null,
				isError: status === 'error'
			});
		}
		return out;
	}

	private onStepFinish(part: OcPart): AgentEvent[] {
		if (part.reason !== 'stop') return []; // "tool-calls" = il turno prosegue
		const t = part.tokens ?? {};
		const input = t.input ?? 0;
		const output = t.output ?? 0;
		const cache = (t.cache?.read ?? 0) + (t.cache?.write ?? 0);
		const out: AgentEvent[] = [];
		// Chiudi i blocchi testo aperti (i part text non hanno un proprio "done").
		for (const key of this.textSeen.keys()) {
			out.push({
				type: 'text',
				id: this.id(),
				sessionId: this.sessionId,
				role: 'assistant',
				blockId: `${this.sessionId}#${this.prefix}o${key}`,
				text: '',
				done: true
			});
		}
		this.textSeen.clear();
		if (input + output + cache > 0) {
			out.push({
				type: 'usage',
				id: this.id(),
				sessionId: this.sessionId,
				inputTokens: input,
				outputTokens: output,
				contextTokens: input + cache
			});
		}
		this.turnDone = true;
		out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'ok' });
		return out;
	}

	private id(): string {
		return `${this.sessionId}-${this.prefix}o${++this.n}`;
	}

	private status(message: string): AgentEvent {
		return { type: 'status', id: this.id(), sessionId: this.sessionId, message };
	}

	private error(message: string): AgentEvent {
		return { type: 'error', id: this.id(), sessionId: this.sessionId, message };
	}
}
