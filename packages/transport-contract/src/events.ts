/**
 * Eventi tipizzati dell'agente (Claude-only oggi, confine astratto per il futuro
 * multi-provider — vedi REQUIREMENTS.md §3/§8). Sono l'output del parser resiliente
 * che normalizza lo stream-json della CLI: il resto dell'app dipende SOLO da questi
 * tipi, non dal formato grezzo della CLI (così cambi di formato restano isolati).
 */

export type ChatRole = 'assistant' | 'user';

export interface BaseEvent {
	/** id univoco dell'evento nella sessione */
	readonly id: string;
	/** id della sessione Claude (`session_id` catturato/riusato) */
	readonly sessionId: string;
}

/** Testo in streaming (i `text` con lo stesso `blockId` vanno concatenati). */
export interface TextEvent extends BaseEvent {
	readonly type: 'text';
	readonly role: ChatRole;
	readonly blockId: string;
	readonly text: string;
	/** true quando il blocco di testo è completo */
	readonly done: boolean;
}

/** Ragionamento ("thinking") in streaming. */
export interface ThinkingEvent extends BaseEvent {
	readonly type: 'thinking';
	readonly blockId: string;
	readonly text: string;
	readonly done: boolean;
}

/** Uso di un tool da parte dell'agente. */
export interface ToolUseEvent extends BaseEvent {
	readonly type: 'tool_use';
	readonly toolUseId: string;
	/** Il nome dello strumento come l'ha dato la CLI (resta, per chi vuole i dettagli esatti). */
	readonly toolName: string;
	readonly input: unknown;
	/**
	 * L'azione nel linguaggio comune del nucleo (#374), aggiunta dall'host con la tabella della ricetta
	 * (`translateTool` di `@reasonance/addon-contract`). Assente se la tabella non conosce lo strumento.
	 */
	readonly action?: {
		readonly kind: string;
		readonly paths?: readonly string[];
		readonly command?: string;
		readonly pattern?: string;
		readonly url?: string;
		readonly query?: string;
		readonly description?: string;
		/** `ask` (#356): le domande che l'AI fa alla persona, e le scelte che offre. */
		readonly questions?: readonly string[];
		readonly options?: readonly string[];
		readonly tool?: string;
	};
}

/** Risultato di un tool. */
export interface ToolResultEvent extends BaseEvent {
	readonly type: 'tool_result';
	readonly toolUseId: string;
	readonly output: unknown;
	readonly isError: boolean;
}

/** Richiesta di permesso per eseguire un tool (l'utente approva/nega). */
export interface PermissionRequestEvent extends BaseEvent {
	readonly type: 'permission_request';
	readonly requestId: string;
	readonly toolName: string;
	readonly input: unknown;
}

/** Diff su un file (per la review accept/reject — FR1.10). */
export interface DiffEvent extends BaseEvent {
	readonly type: 'diff';
	readonly path: string;
	/** patch in formato unificato */
	readonly patch: string;
}

/** Errore. */
export interface ErrorEvent extends BaseEvent {
	readonly type: 'error';
	readonly message: string;
	readonly code?: string;
}

/** Consumo di token (per la visibilità del consumo Claude — FR1.12). */
export interface UsageEvent extends BaseEvent {
	readonly type: 'usage';
	readonly inputTokens: number;
	readonly outputTokens: number;
	/**
	 * Contesto totale in uso dopo questo turno (input NON in cache + cache letta + cache creata).
	 * È il riempimento reale della finestra: `inputTokens` da solo lo sotto-stima. Assente se ignoto.
	 */
	readonly contextTokens?: number;
	/** Finestra di contesto del modello (token). Assente se sconosciuta (dipende dal provider). */
	readonly contextWindow?: number;
}

/** I conti dei token di una CLI, come li dà lei (#421: Codex `TokenUsageBreakdown`). */
export interface TokenCounts {
	readonly totalTokens: number;
	readonly inputTokens: number;
	/** sottoinsieme di `inputTokens` (semantica OpenAI: non si sommano) */
	readonly cachedInputTokens: number;
	readonly outputTokens: number;
	readonly reasoningOutputTokens: number;
}

/**
 * Il consumo di token del thread (#421, Codex `thread/tokenUsage/updated`): il totale della conversazione, l'ultima richiesta
 * al modello e la finestra di contesto. Si raccoglie e basta (servirà a #354): nessuna interfaccia lo mostra.
 */
export interface TokenUsageEvent extends BaseEvent {
	readonly type: 'token_usage';
	readonly total: TokenCounts;
	readonly last: TokenCounts;
	/** la finestra di contesto del modello, se la CLI la dice */
	readonly contextWindow?: number;
}

/** Una finestra di un limite dell'abbonamento (Codex `RateLimitWindow`). */
export interface RateLimitWindow {
	/** quanto è già usato, in percento */
	readonly usedPercent: number;
	readonly windowMinutes?: number;
	/** quando si azzera, in secondi dall'epoca Unix */
	readonly resetsAt?: number;
}

/**
 * I limiti dell'abbonamento (#421, Codex `account/rateLimits/read|updated`): la finestra breve e quella lunga, il piano.
 * Si raccolgono e basta (servirà a #354): nessuna interfaccia li mostra.
 */
export interface RateLimitsEvent extends BaseEvent {
	readonly type: 'rate_limits';
	readonly limitId?: string;
	readonly primary?: RateLimitWindow;
	readonly secondary?: RateLimitWindow;
	readonly planType?: string;
	/** il limite è raggiunto, e quale (`RateLimitReachedType`), se la CLI lo dice */
	readonly reached?: string;
}

/** Stato/progresso generico (assorbe anche eventi non riconosciuti → resilienza). */
export interface StatusEvent extends BaseEvent {
	readonly type: 'status';
	readonly message: string;
}

/**
 * Il modello che risponde davvero (#350): lo dice la CLI all'inizio del turno (`system/init` di Claude e dei
 * suoi fork). Serve a ricordare con quale modello è stata scritta ogni risposta: con «Automatico» la scelta la
 * fa la CLI, e solo lei sa quale.
 */
export interface ModelEvent extends BaseEvent {
	readonly type: 'model';
	readonly model: string;
}

/** Fine turno. */
export interface DoneEvent extends BaseEvent {
	readonly type: 'done';
	readonly status: 'ok' | 'error' | 'cancelled';
}

export type AgentEvent =
	| TextEvent
	| ThinkingEvent
	| ToolUseEvent
	| ToolResultEvent
	| PermissionRequestEvent
	| DiffEvent
	| ErrorEvent
	| UsageEvent
	| StatusEvent
	| ModelEvent
	| TokenUsageEvent
	| RateLimitsEvent
	| DoneEvent;

export type AgentEventType = AgentEvent['type'];

/** Tutti i tipi di evento (utile per esaustività/validazione). */
export const AGENT_EVENT_TYPES = [
	'text',
	'thinking',
	'tool_use',
	'tool_result',
	'permission_request',
	'diff',
	'error',
	'usage',
	'status',
	'model',
	'token_usage',
	'rate_limits',
	'done'
] as const satisfies readonly AgentEventType[];
