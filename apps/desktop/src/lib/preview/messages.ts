/**
 * Protocollo dell'anteprima click-to-edit (FR3.9a). Due canali postMessage:
 *  - host → anteprima (`PREVIEW_CMD`): attiva/disattiva la selezione, pulisci.
 *  - anteprima → host (`PREVIEW_EVT`): "pronta" + elementi (de)selezionati col loro contesto.
 *
 * In B1 il trasporto è `postMessage` su un `<iframe>` (controfigura, stessa-origine nell'harness).
 * In B2 lo stesso contesto d'elemento viaggerà su una webview Tauri nativa via IPC: i tipi qui
 * restano gli stessi, cambia solo il trasporto.
 *
 * ⚠️ Le stringhe `PREVIEW_CMD`/`PREVIEW_EVT` sono duplicate come letterali dentro `edit-bridge.ts`
 * (lo script iniettato è auto-contenuto e non può importare): mantenerle allineate.
 */

export type PreviewMode = 'browse' | 'select';

/** Contesto di un elemento selezionato nell'anteprima (basta all'LLM per identificarlo). */
export interface ElementContext {
	/** Selettore CSS best-effort (`#id` o percorso breve). */
	selector: string;
	/** Tag in minuscolo (es. `button`). */
	tag: string;
	/** Testo visibile, normalizzato e troncato. */
	text: string;
	/** Riquadro nell'anteprima (px arrotondati). */
	rect: { x: number; y: number; width: number; height: number };
	/** Attributi salienti presenti (id, class, role, aria-label, …). */
	attributes: Record<string, string>;
	/** Commento/annotazione dell'utente per questo elemento (stile Word/PDF); assente = non annotato. */
	comment?: string;
	/** Screenshot della regione dell'elemento (PNG base64, senza prefisso data-URL) — arriva nello slice-1b. */
	screenshot?: string;
	/** Perché la foto della regione non c'è (il motore non c'è, la cattura è fallita): lo dice l'app, la domanda parte lo stesso (#280). */
	guaio?: string;
}

export const PREVIEW_CMD = 'reasonance-preview-cmd'; // host → anteprima
export const PREVIEW_EVT = 'reasonance-preview-evt'; // anteprima → host

/**
 * Evento Tauri: **finestra staccata → finestra principale**, una parte indicata o tolta (luogo 18, D5).
 *
 * Le due finestre sono la stessa origine (sono entrambe pagine dell'app), quindi possono parlarsi
 * sul bus di Tauri. Le parti indicate nella finestra staccata arrivano così nel campo della domanda
 * della chat da cui la pagina viene, come quelle indicate nel risultato (#26 del collaudo).
 */
export const PREVIEW_PART_EVENT = 'reasonance://preview-part';

/** Carico dell'evento: la parte e se è stata indicata (`true`) o tolta (`false`). */
export interface PreviewPartPayload {
	element: ElementContext;
	selected: boolean;
}

/**
 * Evento Tauri: **finestra principale → finestra staccata**, le parti che sono ancora nel campo, quelle mandate con la
 * domanda (la cornice, D14 e D18) e se l'AI lavora: la finestra staccata toglie i segni delle parti tolte dal campo.
 */
export const PREVIEW_PARTS_SYNC_EVENT = 'reasonance://preview-parts';

export interface PreviewPartsSyncPayload {
	selettori: string[];
	segnati: string[];
}

/**
 * Evento Tauri: **finestra staccata → finestra principale**, «Riportala nel risultato» (il comando nella testata, Esc, Ctrl W o
 * ⌘W: #428). La finestra staccata non ha altro potere che parlare sul bus (la sua capability concede solo gli eventi): è la finestra
 * principale che chiude quella staccata, riporta la pagina nel risultato, si porta davanti e dà il fuoco. Non porta niente.
 */
export const PREVIEW_RIPORTA_EVENT = 'reasonance://preview-riporta';

/**
 * Evento Tauri: **finestra principale → finestra staccata**, «Ricarica la pagina» del menu «…» (giudizio dell'app, B1): con la pagina
 * in una finestra sua il «…» resta nella testata, e la pagina da ricaricare sta nell'altra finestra. Non porta niente.
 */
export const PREVIEW_RICARICA_EVENT = 'reasonance://preview-ricarica';

/**
 * Evento Tauri: **finestra principale → finestra staccata**, ciò che la finestra staccata non può sapere da sé: se il sito è acceso o
 * spento (e, spento, ciò che serve alla pagina spenta: «Avvia il progetto», «Mostra il sito della cartella», «Apri un indirizzo»),
 * il sito nuovo quando riparte, e se l'AI lavora. Nel disegno la pagina spenta è dentro la pagina che si sposta nella finestra: con la
 * pagina staccata e il sito spento la finestra mostra «Il sito è spento» (`#finestra` + «Spegni il sito»). Si manda a ogni cambio e a
 * ogni `PREVIEW_PRONTA_EVENT`.
 */
export const PREVIEW_STATO_EVENT = 'reasonance://preview-stato';

export interface PreviewStatoPayload {
	/** Il sito che la finestra mostra, o `null` se il sito è spento: allora mostra la pagina spenta. */
	sorgente: { value: string; label: string } | null;
	/** Cresce quando lo stesso sito riparte (#286): la pagina in vista si ricarica anche se l'indirizzo è lo stesso. */
	giro: number;
	/** Il nome dell'AI della chat («Claude»), per «Puoi riaccenderlo tu, senza chiedere a Claude». */
	nomeAi: string;
	/** L'AI sta lavorando: la pagina spenta dice che la pagina arriva appena il sito è pronto. */
	lavora: boolean;
	/** La cartella del progetto della chat, per «Mostra il sito della cartella». */
	cartella: string;
	/** Il comando che avvia il progetto, se lo si è riconosciuto (`npm run dev`): senza, il sito spento è solo una cartella senza pagina. */
	comando: string;
	/** L'avvio è in corso, e l'errore dell'ultimo tentativo. */
	occupato: boolean;
	errore: string;
}

/**
 * Evento Tauri: **finestra staccata → finestra principale**, «ci sono, ascolto»: la finestra si è appena aperta e i suoi ascolti sono
 * attivi. La principale risponde con `PREVIEW_STATO_EVENT` e con le parti. Senza questo l'evento mandato mentre la finestra si apriva
 * andrebbe perso.
 */
export const PREVIEW_PRONTA_EVENT = 'reasonance://preview-pronta';

/**
 * Evento Tauri: **finestra staccata → finestra principale**, la pagina che la finestra mostra adesso (M8 del giudizio dell'app): la
 * persona ha seguito un link dentro il sito, e riportando la pagina nel risultato deve tornare **quella**, non la prima pagina del
 * sito. L'indirizzo lo dice il ponte nel sito (`preview:ready`, `preview:dove`), e chi lo riceve lo accetta solo se è dello stesso
 * sito (stessa origine) di quello che sta mostrando: l'indirizzo viene da una pagina non fidata.
 */
export const PREVIEW_DOVE_EVENT = 'reasonance://preview-dove';

export interface PreviewDovePayload {
	url: string;
}

/**
 * Evento Tauri: **finestra staccata → finestra principale**, un gesto della pagina spenta (nella finestra staccata c'è, quando il sito
 * è spento): le tre scelte sono della finestra principale, che ha il server e la cartella, e la finestra staccata le chiede.
 */
export const PREVIEW_AZIONE_EVENT = 'reasonance://preview-azione';

export type PreviewAzionePayload =
	| { tipo: 'avvia'; comando: string }
	| { tipo: 'cartella'; percorso?: string }
	| { tipo: 'indirizzo'; url: string };

export interface SetModeCmd {
	source: typeof PREVIEW_CMD;
	type: 'preview:setMode';
	mode: PreviewMode;
}
export interface ClearCmd {
	source: typeof PREVIEW_CMD;
	type: 'preview:clear';
}

/**
 * Token risolti dell'app, spediti alla pagina in anteprima.
 *
 * La cornice sulla parte vive **dentro il sito dell'utente** (iframe di altra origine): i nostri CSS e le nostre variabili lì
 * non arrivano. Perciò glieli passiamo: la cornice nasce con l'accento e le misure del design system (`.segnale`), chiaro o
 * scuro, invece di una scatola con colori propri.
 */
export interface PreviewTheme {
	accent: string;
	accentVelo: string;
	onAccent: string;
	font: string;
	chip: string;
	filetto: string;
	spazio1: string;
	spazio2: string;
	testoMinimo: string;
	pesoMedio: string;
	/** Il colore della barra di scorrimento della pagina (`--c-linea-forte`). */
	linea: string;
}
export interface ThemeCmd {
	source: typeof PREVIEW_CMD;
	type: 'preview:theme';
	theme: PreviewTheme;
}
/** Togli dalla pagina il segno di una parte (tolta dal campo dell'app). */
export interface DeselectCmd {
	source: typeof PREVIEW_CMD;
	type: 'preview:deselect';
	selector: string;
}
/** La cornice sulle parti indicate mentre l'AI ci lavora: i selettori (vuoto = nessuna). */
export interface MarkCmd {
	source: typeof PREVIEW_CMD;
	type: 'preview:mark';
	selectors: string[];
}
export type PreviewCommand = SetModeCmd | ClearCmd | ThemeCmd | DeselectCmd | MarkCmd;

/** Legge i token VERI dal documento dell'app (niente valori duplicati a mano: una sola verità). */
export function readPreviewTheme(root: Element = document.documentElement): PreviewTheme {
	const s = getComputedStyle(root);
	const v = (name: string, fallback: string): string => s.getPropertyValue(name).trim() || fallback;
	// i token del design system «La linea del lavoro» (aspetto/token.css): la cornice sulle parti indicate è `.segnale`
	// (componenti/segnale.css), nell'accento del disegno (D14)
	return {
		accent: v('--c-accento', '#005eb8'),
		accentVelo: v('--c-accento-velo', 'rgba(0,94,184,.14)'),
		onAccent: v('--c-accento-testo', '#ffffff'),
		font: v('--font', 'system-ui, sans-serif'),
		chip: v('--r-chip', '4px'),
		filetto: v('--filetto-forte', '2px'),
		spazio1: v('--s-1', '4px'),
		spazio2: v('--s-2', '8px'),
		testoMinimo: v('--testo-minimo', '12px'),
		pesoMedio: v('--peso-medio', '500'),
		linea: v('--c-linea-forte', 'rgba(0,0,0,.28)')
	};
}

export interface ReadyEvt {
	source: typeof PREVIEW_EVT;
	type: 'preview:ready';
	/** L'indirizzo della pagina che il ponte ha trovato (`location.href`): serve a sapere quale pagina del sito si sta guardando (M8). */
	href?: string;
}
/**
 * La pagina cambia indirizzo senza ricaricarsi (un sito a pagina sola che usa `history.pushState`, un `#ancora`, i tasti indietro e
 * avanti): il ponte lo dice, così chi la ospita sa sempre quale pagina è aperta. Un caricamento nuovo lo dice già `preview:ready`.
 */
export interface DoveEvt {
	source: typeof PREVIEW_EVT;
	type: 'preview:dove';
	href: string;
}
export interface SelectedEvt {
	source: typeof PREVIEW_EVT;
	type: 'preview:selected';
	/** true = aggiunto alla selezione, false = rimosso (toggle al clic). */
	selected: boolean;
	element: ElementContext;
}
/** Esc premuto dentro la pagina, mentre si indicano le parti. */
export interface EscEvt {
	source: typeof PREVIEW_EVT;
	type: 'preview:esc';
}
/**
 * Un tasto che la finestra staccata prende anche con il fuoco dentro la pagina del sito (#428): `esc` (fuori da «Indica una parte»,
 * dove Esc è `preview:esc`) e `chiudi` (Ctrl W, ⌘W). Il fuoco dentro una pagina di un'altra origine non arriva alla finestra che
 * la ospita: il ponte lo dice, e dice solo questo, mai altro della pagina. Chi non lo ascolta (il risultato della finestra principale)
 * non fa niente.
 */
export interface TastoEvt {
	source: typeof PREVIEW_EVT;
	type: 'preview:tasto';
	tasto: 'esc' | 'chiudi';
}
/** Un link verso un sito su internet, cliccato nella pagina: si apre nel browser della persona (RSNNC/reasonance#3). */
export interface ExternalEvt {
	source: typeof PREVIEW_EVT;
	type: 'preview:external';
	url: string;
}
export type PreviewEvent = ReadyEvt | DoveEvt | SelectedEvt | EscEvt | TastoEvt | ExternalEvt;

/** Type-guard: messaggio proveniente dall'anteprima (filtra il rumore di altri postMessage). */
export function isPreviewEvent(d: unknown): d is PreviewEvent {
	return !!d && typeof d === 'object' && (d as { source?: unknown }).source === PREVIEW_EVT;
}

// ── Pilotaggio dell'anteprima da parte dell'agente (#249, chiude #205) ───────────────────────────
//
// L'agente non muove il mouse: parla alla pagina attraverso il bridge che il proxy inietta in OGNI
// HTML servito. Stessa strada di Cypress e TestCafe, che i test li eseguono dentro la pagina.
//
// ⚠️ Anche questi letterali sono duplicati dentro `pilot.ts` (lo script iniettato non può importare).

export const PILOT_CMD = 'reasonance-pilot-cmd'; // host → pagina
export const PILOT_EVT = 'reasonance-pilot-evt'; // pagina → host

/**
 * Un elemento come lo VEDE l'agente: **ruolo + nome accessibile**, non un selettore CSS.
 *
 * È la scelta che regge tutto il resto. I selettori CSS si rompono al primo re-render di
 * React/Svelte; ruolo e nome no, perché sono ciò che descrive l'elemento *all'utente*. Costa anche
 * molto meno: l'albero di accessibilità è il 5-10% dei nodi del DOM (VisualWebArena, ScreenLLM),
 * cioè centinaia di token invece di migliaia.
 *
 * E c'è un ritorno che ci riguarda da vicino: **un'app accessibile è un'app che l'agente sa
 * pilotare**. La WCAG AAA smette di essere solo un dovere e diventa infrastruttura.
 */
export interface NodoAccessibile {
	/** Riferimento stabile per questo snapshot (es. `e12`): l'agente agisce su questo, mai su un CSS. */
	ref: string;
	/** Ruolo ARIA, esplicito o implicito dal tag (`button`, `link`, `textbox`, `heading`…). */
	ruolo: string;
	/** Nome accessibile: ciò che uno screen reader annuncerebbe. */
	nome: string;
	/** Valore corrente, per i campi compilabili. */
	valore?: string;
	/** Stati salienti, solo se veri (`disabled`, `checked`, `expanded`…). */
	stato?: string[];
}

export type PilotAzione =
	/** Fotografa la pagina come albero di accessibilità (gli occhi "strutturali" dell'agente). */
	| { tipo: 'guarda' }
	| { tipo: 'clicca'; ref: string }
	| { tipo: 'scrivi'; ref: string; testo: string }
	/** Carica un file in un `<input type=file>` (iniettato via DataTransfer). */
	| { tipo: 'carica'; ref: string; nome: string; contenuto: string; base64?: boolean }
	/** Testo visibile: dell'elemento indicato, o dell'intera pagina. */
	| { tipo: 'leggi'; ref?: string }
	/** Attende che compaia un elemento (per ruolo/nome) o un testo. Serve perché le pagine non sono
	 *  pronte quando finisce il click: è la `retry-ability` di Cypress, in piccolo. */
	| {
			tipo: 'aspetta';
			nome?: string;
			ruolo?: string;
			testo?: string;
			/** true = aspetta che la rete si quieti (nessuna richiesta in volo), invece di un elemento. */
			rete?: boolean;
			msMax?: number;
	  };

export interface PilotCmd {
	source: typeof PILOT_CMD;
	/** Correla comando e risposta: più azioni possono essere in volo insieme. */
	id: string;
	azione: PilotAzione;
}

export interface PilotEvt {
	source: typeof PILOT_EVT;
	id: string;
	ok: boolean;
	/** Esito in chiaro per il modello (albero, testo letto, conferma dell'azione). */
	dati?: string;
	/** Perché non si è potuto fare. L'agente DEVE poterlo riferire, non inventare un successo. */
	errore?: string;
}

export function isPilotEvt(d: unknown): d is PilotEvt {
	return !!d && typeof d === 'object' && (d as { source?: unknown }).source === PILOT_EVT;
}
