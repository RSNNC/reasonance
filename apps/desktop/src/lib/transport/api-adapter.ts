import { invoke, Channel } from '@tauri-apps/api/core';
import {
	AnthropicSseParser,
	ChatCompletionsSseParser,
	GeminiSseParser,
	OpenAiSseParser,
	parseControlLine,
	type Adapter,
	type AgentEvent,
	type AgentEventListener,
	type HistoryEntry,
	type ImageAttachment,
	type DocumentAttachment,
	type SendOptions,
	type Unsubscribe
} from '@reasonance/transport-contract';
import type { AgentLine } from './tauri-adapter';
import type { ApiProviderId } from '../preferences.svelte';
import { conAzione } from './azioni';

/** Il contratto minimo di un normalizer per-provider. */
interface StreamParser {
	push(line: string): AgentEvent[];
}

function makeParser(provider: ApiProviderId, sessionId: string): StreamParser {
	switch (provider) {
		case 'anthropic':
			return new AnthropicSseParser(sessionId);
		case 'openai':
			return new OpenAiSseParser(sessionId);
		case 'google':
			return new GeminiSseParser(sessionId);
		default:
			// Tutti i compatibili (Cerebras/Groq/OpenRouter/Kimi/Qwen/GLM/custom):
			// un solo protocollo, un solo parser.
			return new ChatCompletionsSseParser(sessionId);
	}
}

/** Confine verso l'IPC del trasporto API-diretta: iniettabile per testare senza Tauri. */
export interface ApiBridge {
	start(
		args: {
			provider: ApiProviderId;
			sessionId: string;
			prompt: string;
			model?: string;
			cwd?: string;
			images?: readonly ImageAttachment[];
			/** documenti (PDF) inviati come blocco nativo del provider (#58) */
			documents?: readonly DocumentAttachment[];
			/** trascrizione da re-iniettare alla ripresa dopo un riavvio (#195) */
			history?: readonly HistoryEntry[];
		},
		onLine: (line: AgentLine) => void
	): Promise<void>;
	send(
		sessionId: string,
		text: string,
		images?: readonly ImageAttachment[],
		documents?: readonly DocumentAttachment[]
	): Promise<void>;
	stop(sessionId: string): Promise<void>;
}

/** Bridge reale: comandi Tauri del trasporto API (`api_transport` lato Rust). */
const apiBridge: ApiBridge = {
	async start(args, onLine) {
		const channel = new Channel<AgentLine>();
		channel.onmessage = onLine;
		await invoke('api_agent_start', {
			provider: args.provider,
			sessionId: args.sessionId,
			prompt: args.prompt,
			images: args.images ?? [],
			documents: args.documents ?? [],
			model: args.model ?? null,
			// Cartella di progetto della chat: base confinata dei tool agentici (Fetta B).
			cwd: args.cwd ?? null,
			// Ripresa dopo riavvio: la cronologia in-process è perduta → la re-iniettiamo (#195).
			history: args.history ?? [],
			onEvent: channel
		});
	},
	send: (sessionId, text, images, documents) =>
		invoke('api_agent_send', {
			sessionId,
			text,
			images: images ?? [],
			documents: documents ?? []
		}),
	stop: (sessionId) => invoke('api_agent_stop', { sessionId })
};

interface ApiAdapterOptions {
	readonly bridge?: ApiBridge;
	readonly newSessionId?: () => string;
}

interface SessionState {
	readonly parser: StreamParser;
	inFlight: boolean;
	/** Contatore per gli id degli eventi di controllo del loop agentico. */
	controlSeq: number;
	readonly provider: ApiProviderId;
	/** Il modello con cui gira la sessione (`undefined` = il predefinito del provider). */
	readonly model: string | undefined;
}

/**
 * Adapter del trasporto API-diretta multi-provider (FR1.1 / #102): la chiave vive
 * nel keychain lato Rust, qui arrivano SOLO i payload dello streaming già privati
 * d'ogni segreto, normalizzati dal parser del provider della sessione. Stessa
 * interfaccia `Adapter` della CLI: il resto dell'app non cambia.
 *
 * Differenza dalla CLI: la sessione non è un processo ma cronologia in-memory lato
 * Rust → `stop()` interrompe il turno in corso e la conversazione può continuare.
 */
export class ApiAdapter implements Adapter {
	private readonly listeners = new Set<AgentEventListener>();
	private readonly sessions = new Map<string, SessionState>();
	private readonly bridge: ApiBridge;
	private readonly newSessionId: () => string;

	constructor(options: ApiAdapterOptions = {}) {
		this.bridge = options.bridge ?? apiBridge;
		this.newSessionId = options.newSessionId ?? (() => crypto.randomUUID());
	}

	onEvent(listener: AgentEventListener): Unsubscribe {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	async send(options: SendOptions): Promise<string> {
		const sessionId = options.sessionId ?? this.newSessionId();
		const existing = this.sessions.get(sessionId);
		const cambiaModello =
			existing !== undefined && options.model !== undefined && options.model !== existing.model;
		if (existing && !cambiaModello) {
			existing.inFlight = true;
			await this.bridge.send(sessionId, options.prompt, options.images, options.documents);
			return sessionId;
		}
		// Sessione nuova: il provider arriva dalla selezione della chat (fissa) e resta suo per tutta la vita
		// della sessione. Col modello cambiato (#350) si riparte da qui, sullo stesso provider: il lato Rust rifà la
		// sessione e la semina dalla trascrizione (`history`), come dopo un riavvio, perché i pezzi firmati dal
		// modello di prima non passano a un altro.
		const provider: ApiProviderId =
			existing?.provider ?? (options.provider as ApiProviderId) ?? 'anthropic';
		const state: SessionState = {
			parser: makeParser(provider, sessionId),
			inFlight: true,
			controlSeq: 0,
			provider,
			model: options.model
		};
		this.sessions.set(sessionId, state);
		await this.bridge.start(
			{
				provider,
				sessionId,
				prompt: options.prompt,
				...(options.model !== undefined ? { model: options.model } : {}),
				...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
				...(options.images !== undefined ? { images: options.images } : {}),
				...(options.documents !== undefined ? { documents: options.documents } : {}),
				// Chat ripresa dopo riavvio: re-iniettiamo la trascrizione (#195). Su una sessione
				// già viva si passa dal ramo `existing` sopra → la cronologia Rust è già ricca.
				...(options.history !== undefined ? { history: options.history } : {})
			},
			(line) => this.onLine(sessionId, state, line)
		);
		return sessionId;
	}

	/**
	 * Per il trasporto API non c'è un processo da uccidere: interrompere il turno e il
	 * teardown coincidono (si aborta la richiesta in corso, la cronologia resta in Rust
	 * e la conversazione può continuare). Quindi `interrupt` riusa `stop`.
	 */
	async interrupt(sessionId: string): Promise<void> {
		await this.stop(sessionId);
	}

	async stop(sessionId: string): Promise<void> {
		await this.bridge.stop(sessionId);
		// La sessione resta (cronologia in Rust): si può continuare a scrivere.
		const state = this.sessions.get(sessionId);
		if (state) state.inFlight = false;
	}

	private onLine(sessionId: string, state: SessionState, line: AgentLine): void {
		// solo la sessione viva parla: una rifatta col modello nuovo tace
		if (this.sessions.get(sessionId) !== state || line.kind !== 'stdout') return;
		// Le righe di controllo del loop agentico (tool_result, stato, fine forzata)
		// NON passano dal parser del provider: le decodifichiamo qui. Se non è una
		// control-line, `parseControlLine` ritorna null → va al parser del provider.
		const events =
			parseControlLine(line.line, sessionId, () => `${sessionId}-ctrl-${++state.controlSeq}`) ??
			state.parser.push(line.line);
		for (const event of events) {
			if (event.type === 'done') state.inFlight = false;
			this.dispatch(event);
		}
	}

	private dispatch(event: AgentEvent): void {
		const conIlNome = conAzione('api', event);
		for (const listener of this.listeners) listener(conIlNome);
	}
}
