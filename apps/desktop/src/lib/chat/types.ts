import type { RicordoRipristino } from '../file/ripristino.svelte';
import type { ToolAction } from '@reasonance/addon-contract';
import type { ImageAttachment } from '@reasonance/transport-contract';

/** Quanto spesso lo screen reader riceve gli annunci dello streaming. */
export type Verbosity = 'sentence' | 'response' | 'interval';

/** Blocco di testo in streaming: `sentences` è annunciato, `draft` è la coda aria-hidden. */
export interface TextUiBlock {
	kind: 'text';
	id: string;
	role: 'assistant' | 'user';
	sentences: string[];
	draft: string;
}

export interface ThinkingUiBlock {
	kind: 'thinking';
	id: string;
	sentences: string[];
	draft: string;
}

export interface ToolUseUiBlock {
	kind: 'tool_use';
	id: string;
	/** Il nome dello strumento come l'ha dato la CLI. */
	toolName: string;
	input: unknown;
	/** L'azione nel linguaggio comune (#374), tradotta all'arrivo con la tabella della ricetta. Assente nelle chat di
	 *  prima e per gli strumenti che la tabella non conosce. */
	action?: ToolAction;
	/** L'id dell'uso dello strumento: lega il risultato alla sua azione anche quando sono più d'una in parallelo. */
	toolUseId?: string;
	/** Quando è partita (ms epoch): con l'ora del risultato dice quanto ci ha messo. Assente nelle chat vecchie. */
	at?: number;
}

export interface ToolResultUiBlock {
	kind: 'tool_result';
	id: string;
	output: unknown;
	isError: boolean;
	toolUseId?: string;
	/** Quando è arrivato (ms epoch). */
	at?: number;
}

export interface ErrorUiBlock {
	kind: 'error';
	id: string;
	message: string;
	/** `access_lost`: la CLI ha perso l'accesso (#200), la chat offre «Collega». */
	code?: string;
	/** La riga del registro con l'errore vero (D23): «Vedi i dettagli» la apre. Solo in memoria. */
	registro?: number;
}

export interface DiffUiBlock {
	kind: 'diff';
	id: string;
	path: string;
	patch: string;
}

export interface PermissionUiBlock {
	kind: 'permission';
	id: string;
	toolName: string;
	input: unknown;
	requestId: string;
}

/**
 * L'AI ha fatto una domanda con lo strumento delle domande della sua CLI (#356): la ricetta dice quale strumento è
 * (azione `ask`), il turno lo ferma lì e la chat mostra la domanda. Si risponde scrivendo; le scelte sono parole, mai
 * pulsanti. Le domande che arrivano a parole non hanno un blocco: stanno nel testo (`domanda.ts`).
 */
export interface QuestionUiBlock {
	kind: 'question';
	id: string;
	/** Le domande, come le ha scritte l'AI. Vuoto se l'evento non le portava in una forma che la ricetta conosce. */
	domande: string[];
	/** Le scelte che l'AI ha offerto, a parole. */
	opzioni: string[];
	/** Il nome dello strumento come l'ha dato la CLI (nei dettagli). */
	strumento?: string;
}

/**
 * Come è finita una richiesta di chiave (#398): `aperta` aspetta la persona; `salvata` e `sostituita` hanno scritto il `.env`; `no` è «Non ora»;
 * `ferma` è chiusa senza risposta («Ferma», la CLI che se n'è andata, l'app riaperta); `scaduta` ha passato i minuti.
 */
export type StatoChiave = 'aperta' | 'salvata' | 'sostituita' | 'no' | 'ferma' | 'scaduta';

/**
 * L'AI ha chiesto una chiave con lo strumento di Reasonance (`ask_secret`, #398): la richiesta sta nel turno come una carta con un campo privato, e dopo
 * come una riga che dice dove sta la chiave. **Il valore non sta mai qui**: né nello stato, né nel file della chat, né nel registro. Il passo dello strumento
 * (`ask_secret` nel flusso di ogni CLI) non diventa un blocco: la carta è questo.
 */
export interface ChiaveUiBlock {
	kind: 'chiave';
	id: string;
	/** L'id della richiesta del lato Rust (`chiave-richiesta`): solo finché è aperta, serve a rispondere. */
	richiesta?: string;
	/** Il nome della variabile, come l'ha chiesto l'AI (`STRIPE_SECRET_KEY`). */
	nome: string;
	/** A che cosa serve, nelle parole dell'AI. */
	scopo: string;
	/** Dove si trova, se l'AI l'ha detto: un link `https://`. */
	dove?: string;
	/** Nel `.env` c'era già una variabile con questo nome: «Salva» la sostituisce. */
	esiste: boolean;
	/** `.env` è già in git: la carta lo dice prima di «Salva». */
	tracciato: boolean;
	/** Dopo quanti minuti senza risposta la richiesta si chiude da sé (la riga lo dice). */
	minuti: number;
	stato: StatoChiave;
	/** Solo `salvata`: Reasonance ha aggiunto `.env` al `.gitignore` con questo salvataggio. */
	ignorato?: true;
	/** Solo `salvata` e `sostituita`: il `.gitignore` non si è potuto aggiornare, la chiave è nel `.env` e git potrebbe vederla (la riga lo dice come per «`.env` già in Git»). */
	nonIgnorato?: true;
	/** Quando è arrivata la richiesta (ms epoch). */
	at: number;
}

/** Un'immagine già nell'archivio su disco (#308 P-03): al posto del base64, il riferimento al file
 *  (`<id chat>/<sha256>.<ext>`), che la UI legge solo quando la mostra. */
export interface ImmagineArchiviata {
	readonly mediaType: string;
	readonly ref: string;
}

/** Immagini allegate dall'utente a un messaggio (FR1.9 · #58). Appena allegate portano i byte in
 *  base64; ricaricate dall'archivio, il riferimento al file. */
export interface ImageUiBlock {
	kind: 'image';
	id: string;
	images: (ImageAttachment | ImmagineArchiviata)[];
}

/** File allegati non-immagine (PDF / testo · #58): mostrati come "chip" col nome e la
 *  dimensione. Il contenuto viaggia nel prompt (testo) o come blocco documento (PDF);
 *  qui teniamo solo i metadati per il rendering del messaggio utente. */
export interface FileUiBlock {
	kind: 'file';
	id: string;
	files: { name: string; mediaType: string; size: number }[];
}

/**
 * Un messaggio che la persona ha scritto mentre l'AI lavorava e che l'AI ha preso (#396). Sta nella risposta, nel punto in cui è entrato
 * (dopo ciò che l'AI aveva già fatto, prima di ciò che ha fatto dopo): nella chat si vede come una domanda sotto la domanda del turno
 * (il disegno, `.attesa--presa`), per la storia, il file della chat e l'AI di dopo è un messaggio dell'utente nel suo posto. Gli allegati
 * che portava sono blocchi `image` e `file` subito dopo (l'archivio sa già portare fuori le immagini).
 */
export interface PresoUiBlock {
	kind: 'preso';
	id: string;
	testo: string;
	/** Quando la persona lo ha scritto (ms epoch). */
	at: number;
	/** Le parti della pagina indicate, in parole (come sulla domanda). */
	parti?: string[];
	/** Codex lo ha letto subito, senza aspettare niente: la riga «letto subito» sta qui per pochi secondi (`--t-avviso`). */
	subito?: true;
	/** L'id del messaggio in attesa da cui nasce (#396): un messaggio è letto una volta sola, qualunque cosa arrivi dopo (un `started` e l'esito di un ritiro si incrociano). */
	daId?: string;
}

export type UiBlock =
	| TextUiBlock
	| ThinkingUiBlock
	| ToolUseUiBlock
	| ToolResultUiBlock
	| ErrorUiBlock
	| DiffUiBlock
	| PermissionUiBlock
	| QuestionUiBlock
	| ChiaveUiBlock
	| ImageUiBlock
	| FileUiBlock
	| PresoUiBlock;

/**
 * Ciò che la riga «Da qui risponde …» dice, salvato sulla domanda che porta la chat a un'altra AI o a un altro account (#345): così
 * riaprendo la chat la riga resta uguale. L'AI e il modello sono quelli della `scelta` della domanda.
 */
export interface PassaggioSalvato {
	/** Quando è stato fatto il passaggio (ms epoch): l'ora della riga. */
	at: number;
	/** L'AI era già stata usata in questa chat: la riga dice «di nuovo» e che ha ricevuto solo ciò che è successo intanto. */
	ritorno?: true;
	/**
	 * I nomi com'erano quando la riga è nata: l'AI, l'account (solo se l'AI ne aveva più d'uno) e il modello. Riaprendo la chat la riga resta
	 * identica anche prima che le AI dicano i loro modelli («gpt-6.3-astra» non diventa «GPT-6.3 Astra» a metà).
	 */
	chi?: string;
	account?: string;
	modello?: string;
	/** La chat intera sta in un file del progetto (`.reasonance/chat/<nome>.md`): la riga lo dice e lo offre. */
	file?: true;
}

/** Che cosa ha ricevuto l'AI nuova, come lo dice la riga: la chat intera dal file, solo ciò che è successo intanto, o le parti principali senza file. */
export type Ricevuto = 'tutto' | 'intanto' | 'senza-file';

export function ricevutoDi(p: {
	ritorno?: boolean | undefined;
	file?: boolean | undefined;
}): Ricevuto {
	return p.ritorno ? 'intanto' : p.file ? 'tutto' : 'senza-file';
}

export interface UiMessage {
	id: string;
	/** Solo sulle domande nate da un messaggio che aspettava (#396): l'id che quel messaggio aveva fra quelli in attesa. Un messaggio in attesa si riconosce dall'id, mai dal testo. */
	daId?: string;
	role: 'user' | 'assistant';
	blocks: UiBlock[];
	/** Timestamp (ms epoch) di creazione del messaggio; assente nelle trascrizioni pre-v0.0.4. */
	at?: number;
	/** Quanto è durato il turno dell'agente (ms), dalla domanda alla fine. Assente nelle chat vecchie. */
	durata?: number;
	/** Solo sulle risposte: il turno l'ha fermato la persona con «Ferma» (il turno dice «Fermato», non «Fatto»). Assente
	 *  nelle chat di prima del passo 2 del porting: lì la fermata non si salvava. */
	fermata?: boolean;
	/** Solo sulle risposte: la persona ha cambiato chat mentre l'AI lavorava, e il lavoro si è fermato lì (#382). Con
	 *  `fermata`: la risposta a metà si è salvata, e al ritorno dice «Fermato quando hai cambiato chat». */
	lasciata?: boolean;
	/** Le parti della pagina indicate con la domanda, in parole («il titolo «Benvenuto»»): si vedono nella domanda (D4). */
	parti?: string[];
	/** La scelta del modello con cui è partito il turno (`sub:sonnet`, `api:groq:llama…`), sulla domanda e sulla
	 *  risposta: il modello si cambia nella chat (#350), quindi ogni messaggio ricorda il suo. */
	scelta?: string;
	/** Solo sulle domande che portano la chat a un'altra AI o a un altro account (#345): ciò che la riga del cambio dice. */
	passaggio?: PassaggioSalvato;
	/** Solo sulle domande di una CLI: il livello di ragionamento con cui è partito il turno (`high`, `xhigh`…), se non era «Decide l'AI» (#417). */
	livello?: string;
	/** Solo sulle domande: il livello scelto non c'era nel modello e il turno è partito col livello di serie che la CLI dice per quel modello (`medium`): la riga
	 *  «Da qui risponde …» lo dice (#417, giudizio M3). Assente se il livello c'era, o se la CLI non dice quello di serie. */
	livelloDiSerie?: string;
	/** Solo sulle risposte con la chiave diretta, quando il fornitore dice quanto è costata (OpenRouter): i dollari della risposta (#354). Mai per un abbonamento. */
	costo?: number;
	/** Solo sulle risposte: il modello che ha risposto davvero, come lo dice la CLI (`claude-sonnet-5-5`). Con
	 *  «Automatico» è l'unico modo di saperlo. Assente se la CLI non lo dice. */
	modello?: string;
	/** Solo sulle risposte che hanno cambiato dei file: il punto di ripristino di prima del turno (#353). */
	ripristino?: RicordoRipristino;
	/** Solo sulle risposte partite senza il punto di ripristino perché la cartella era troppo grande: il motivo, come lo dice il lato
	 *  Rust («la cartella ha più di 100.000 file»). La prima risposta della chat che lo ha lo dice nel turno (CONTENUTI D15). */
	senzaPunto?: string;
}

/** Blocchi che accumulano testo in streaming. */
export type StreamingBlock = TextUiBlock | ThinkingUiBlock;

/** Un messaggio in attesa com'è nel file della chat e nel ritorno nel campo (#396): si riconosce dal suo id, e il testo può essere uguale a quello di un altro o di uno già nella chat. */
export interface AttesaSalvata {
	id: string;
	testo: string;
	/**
	 * Solo nel file della chat, mentre il testo passa alla bozza: il testo intero della bozza in cui è stato messo. Se all'apertura la bozza è ancora quella, il testo c'è già (l'app è
	 * morta fra le due scritture) e non si rimette; se no si rimette. Mai un confronto fra testi: due messaggi uguali sono due.
	 */
	nellaBozza?: string;
}
