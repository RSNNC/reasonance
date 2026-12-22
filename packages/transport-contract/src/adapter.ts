import type { AgentEvent } from './events';

/** Allegato immagine (base64). */
export interface ImageAttachment {
	readonly mediaType: string;
	readonly data: string;
}

/** Allegato documento inviato come BLOCCO nativo del provider (oggi: solo PDF · #58).
 *  `data` è base64 senza prefisso data-URL; `name` è il nome file mostrato al modello.
 *  I file di TESTO NON passano di qui: vengono piegati nel prompt come testo (universali,
 *  ogni provider/CLI), quindi `documents` porta solo i tipi che richiedono un blocco nativo. */
export interface DocumentAttachment {
	readonly mediaType: string;
	readonly data: string;
	readonly name: string;
}

/** Un turno della trascrizione, appiattito a solo testo, per re-iniettare il contesto
 *  di una chat ripresa (#195). Vedi `SendOptions.history`. */
export interface HistoryEntry {
	readonly role: 'user' | 'assistant';
	readonly text: string;
}

/** Opzioni di un turno. */
export interface SendOptions {
	readonly prompt: string;
	/** sessione da riprendere (omessa = nuova sessione) */
	readonly sessionId?: string;
	/** cartella di lavoro del progetto */
	readonly cwd?: string;
	readonly images?: readonly ImageAttachment[];
	/** documenti allegati inviati come blocco nativo del provider (oggi: PDF · #58),
	 *  gated ai canali che li supportano (Claude/Anthropic/Gemini/OpenAI). */
	readonly documents?: readonly DocumentAttachment[];
	/** modello scelto (alias CLI opus/sonnet/haiku… oppure id reale del provider API; `'default'` =
	 *  Automatico, decide la CLI). Vale per QUESTO turno (#350): se cambia rispetto al turno prima, il
	 *  trasporto passa al modello nuovo restando nella stessa sessione. Omesso = quello che c'era. */
	readonly model?: string;
	/** livello di ragionamento scelto per la chat (#417), uno di quelli che la CLI ha detto per il modello; `'default'`
	 *  o omesso = Automatico, decide la CLI. Come il modello vale per QUESTO turno: se cambia, il trasporto lo passa alla
	 *  stessa sessione (claude dal processo vivo, le altre al lancio del turno). */
	readonly effort?: string;
	/** il livello di serie del modello del turno, come lo dice la CLI (#421): il trasporto lo manda quando la persona è su
	 *  Automatico e la conversazione può ricordare un livello scelto prima (Codex tiene l'ultimo livello sul thread). */
	readonly effortDiSerie?: string;
	/** canale: `subscription` = CLI claude (nome storico), `api` = chiave API diretta,
	 *  `cli` = un'ALTRA CLI agentica locale (#209 multi-CLI; quale la dice `cli`). Determina
	 *  il trasporto per una sessione NUOVA (le sessioni avviate restano sul loro trasporto). */
	readonly channel?: 'subscription' | 'api' | 'cli';
	/** provider API (per `channel: 'api'`): anthropic/openai/google/groq/…/custom. */
	readonly provider?: string;
	/** id della CLI (per `channel: 'cli'`): una delle ricette (antigravity, qwen, codex, opencode, qoder). */
	readonly cli?: string;
	/** l'account della stessa AI con cui lavora la chat (#373): l'id di un account aggiunto da Reasonance (una cartella di
	 *  configurazione sua). Omesso = l'account che la CLI ha già sul computer. Una chat resta col suo account: la
	 *  conversazione vive nella sua cartella. Lo usano le CLI che dichiarano `profiles` nella ricetta (Claude, Codex). */
	readonly profile?: string;
	/** trascrizione precedente da re-iniettare alla RIPRESA di una chat (#195). Serve solo
	 *  al trasporto API (la sua cronologia in-process si perde al riavvio); la CLI la ignora
	 *  perché ricarica il contesto da sé con `--resume`. Vuota per una chat nuova. */
	readonly history?: readonly HistoryEntry[];
}

export type AgentEventListener = (event: AgentEvent) => void;
export type Unsubscribe = () => void;

/**
 * Confine fra UI e backend: la UI dipende SOLO da questa interfaccia.
 * Implementazioni: `MockAdapter` (dev/test, qui) e — in F1 — `TauriAdapter`
 * (wrappa la Claude CLI via IPC Tauri). Mantenere astratto per il futuro
 * multi-provider (REQUIREMENTS.md §8).
 */
export interface Adapter {
	/** Avvia un turno; risolve con il `sessionId` (nuovo o ripreso). */
	send(options: SendOptions): Promise<string>;
	/**
	 * Interrompe il TURNO in corso MANTENENDO viva la sessione: dopo l'interrupt
	 * l'utente può continuare a scrivere nella stessa conversazione. È il «Ferma»
	 * dell'UI, l'equivalente di Esc/Ctrl+C in Claude Code.
	 */
	interrupt(sessionId: string): Promise<void>;
	/**
	 * Teardown della sessione: ne termina il processo/turno e la dimentica (cambio
	 * chat, chiusura). Non è pensato per continuare la conversazione.
	 */
	stop(sessionId: string): Promise<void>;
	/** Sottoscrive gli eventi tipizzati; ritorna la funzione di annullamento. */
	onEvent(listener: AgentEventListener): Unsubscribe;
}
