import type { Adapter, AgentEventListener, SendOptions, Unsubscribe } from './adapter';
import type { AgentEvent } from './events';

export interface MockAdapterOptions {
	/** Ritardo fra un evento e il successivo (ms). */
	readonly chunkDelayMs?: number;
	/** Scheduler iniettabile (default setTimeout); nei test passare `(fn) => fn()`. */
	readonly schedule?: (fn: () => void, ms: number) => void;
}

/**
 * Adapter finto per sviluppo/test fuori da Tauri: emette una conversazione
 * scriptata in streaming (thinking → testo a chunk → tool → testo → done),
 * così la chat può essere costruita e testata senza la CLI reale.
 */
export class MockAdapter implements Adapter {
	private readonly listeners = new Set<AgentEventListener>();
	private sessionCounter = 0;
	private readonly chunkDelayMs: number;
	private readonly schedule: (fn: () => void, ms: number) => void;

	constructor(options: MockAdapterOptions = {}) {
		this.chunkDelayMs = options.chunkDelayMs ?? 40;
		this.schedule =
			options.schedule ??
			((fn, ms) => {
				setTimeout(fn, ms);
			});
	}

	onEvent(listener: AgentEventListener): Unsubscribe {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	interrupt(): Promise<void> {
		return Promise.resolve();
	}

	stop(): Promise<void> {
		return Promise.resolve();
	}

	send(options: SendOptions): Promise<string> {
		const sessionId = options.sessionId ?? `mock-${++this.sessionCounter}`;
		const script = buildScript(sessionId, options.prompt);
		script.forEach((event, i) => {
			this.schedule(() => this.dispatch(event), this.chunkDelayMs * (i + 1));
		});
		return Promise.resolve(sessionId);
	}

	private dispatch(event: AgentEvent): void {
		for (const listener of this.listeners) listener(event);
	}
}

function buildScript(sessionId: string, prompt: string): AgentEvent[] {
	let n = 0;
	const id = () => `${sessionId}-${++n}`;
	const events: AgentEvent[] = [];

	// Streamma `text` parola-per-parola su `blockId` (l'ultimo evento ha done=true).
	const stream = (kind: 'text' | 'thinking', blockId: string, text: string) => {
		const parts = text.match(/\S+\s*/g) ?? [text];
		parts.forEach((part, i) => {
			const done = i === parts.length - 1;
			if (kind === 'thinking') {
				events.push({ type: 'thinking', id: id(), sessionId, blockId, text: part, done });
			} else {
				events.push({
					type: 'text',
					id: id(),
					sessionId,
					role: 'assistant',
					blockId,
					text: part,
					done
				});
			}
		});
	};

	stream('thinking', 'think-1', 'Analizzo la richiesta e preparo i passi da seguire.');

	stream(
		'text',
		'text-1',
		`Certo. Hai chiesto: «${prompt.slice(0, 60)}». Procedo in piccoli passi e ti mostro il risultato.`
	);

	events.push({
		type: 'tool_use',
		id: id(),
		sessionId,
		toolUseId: 'tool-1',
		toolName: 'Read',
		input: { file_path: 'README.md' } // come il vero Claude (Read vuole file_path)
	});
	events.push({
		type: 'tool_result',
		id: id(),
		sessionId,
		toolUseId: 'tool-1',
		output: '# Progetto\n…',
		isError: false
	});

	stream('text', 'text-2', 'Ho letto il file. Ecco cosa farei come passo successivo.');

	events.push({
		type: 'usage',
		id: id(),
		sessionId,
		inputTokens: 1200,
		outputTokens: 350,
		contextTokens: 23087,
		contextWindow: 1_000_000
	});
	events.push({ type: 'done', id: id(), sessionId, status: 'ok' });

	return events;
}
