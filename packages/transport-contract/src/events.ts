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
	/**
	 * Quanto è costata questa richiesta, in dollari, **solo dove il fornitore lo dice** (#354: OpenRouter, `usage.cost`).
	 * Mai un prezzo calcolato da una tabella nostra, mai per un abbonamento. Assente = non si sa.
	 */
	readonly costUsd?: number;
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

/**
 * Una finestra di un limite dell'abbonamento (#354): quella di Claude (`unifiedWindows.<tipo>` del `rate_limit_event`) o di
 * Codex (`primary` e `secondary` di `account/rateLimits/*`). Dove una CLI non dice una cosa, il campo manca: mai un valore
 * inventato.
 */
export interface RateLimitWindow {
	/**
	 * Come la CLI chiama la finestra: Claude `five_hour`, `seven_day`, `seven_day_opus`…; Codex `primary` o `secondary`
	 * (che cosa sono lo dice `windowMinutes`: con un piano sono 5 ore e una settimana, con un altro solo la settimana).
	 */
	readonly kind: string;
	/** quanto è già usato, in percento (0-100). Manca quando la CLI dice solo che si è vicini al limite (Claude, `allowed_warning` senza `utilization`). */
	readonly usedPercent?: number;
	/** quanto dura la finestra, in minuti (Codex); Claude lo dice con il nome. */
	readonly windowMinutes?: number;
	/** quando si azzera, in secondi dall'epoca Unix */
	readonly resetsAt?: number;
	/** lo stato come lo dice Claude: `allowed`, `allowed_warning` (si è vicini al limite), `rejected` (il limite è raggiunto) */
	readonly status?: string;
}

/** I crediti dopo il limite (Codex `CreditsSnapshot`): ci sono, sono senza limite, il saldo come lo scrive la CLI. */
export interface RateLimitCredits {
	readonly hasCredits: boolean;
	readonly unlimited: boolean;
	/** il saldo, come testo («120»); manca se la CLI non lo dice */
	readonly balance?: string;
}

/**
 * I limiti dell'abbonamento (#354, #421): Claude li manda dopo ogni risposta (`rate_limit_event`), Codex a inizio chat
 * (`account/rateLimits/read`) e a ogni turno (`account/rateLimits/updated`). Una finestra per elemento di `windows`.
 *
 * `complete` dice come leggerlo: `true` = la lettura intera (Codex, `account/rateLimits/read`): ciò che non c'è non c'è, e
 * sostituisce tutto il valore di prima; `false` = una notizia (Claude a ogni risposta, Codex `account/rateLimits/updated`):
 * porta le finestre che sa, e ciò che manca **non** è sparito (Codex scrive `null` per «non disponibile»): si unisce al
 * valore di prima, finestra per finestra (`kind`).
 */
export interface RateLimitsEvent extends BaseEvent {
	readonly type: 'rate_limits';
	readonly limitId?: string;
	readonly windows: readonly RateLimitWindow[];
	readonly credits?: RateLimitCredits;
	readonly complete: boolean;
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

/**
 * Che cosa fa la CLI di un messaggio che la persona ha scritto mentre lavorava (#396). L'`messageId` è quello che l'app ha dato al
 * messaggio quando l'ha mandato (per Claude Code è l'`uuid` della riga scritta sullo stdin: senza, la CLI non dice niente). Solo le CLI
 * che tengono i messaggi in fila (`midTurn: "next-step"`) mandano questi eventi.
 *
 * - `queued`: la CLI lo ha e lo tiene in fila, non lo ha ancora letto;
 * - `started`: lo ha preso. Se il turno in corso non era finito è entrato in quel turno (alla prossima richiesta al modello); se era
 *   finito (`done` già arrivato) è un turno nuovo che la CLI ha cominciato da sola;
 * - `completed`: la CLI ha finito di lavorare con quel messaggio;
 * - `cancelled`: tolto dalla fila senza essere letto (ritirato, o fermato con «Ferma»).
 */
export interface MessageEvent extends BaseEvent {
	readonly type: 'message';
	readonly messageId: string;
	readonly state: 'queued' | 'started' | 'completed' | 'cancelled';
	/** `processo-chiuso`: non lo dice la CLI, lo dice l'adattatore perché il processo è finito e non leggerà mai un messaggio che aveva in fila (`cancelled`). */
	readonly motivo?: 'processo-chiuso';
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
	| MessageEvent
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
	'message',
	'done'
] as const satisfies readonly AgentEventType[];
