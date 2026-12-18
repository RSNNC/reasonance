/**
 * Store dell'anteprima (FR3.9 + FR3.9a). Espone in rune la sorgente, la modalità (sfoglia/seleziona)
 * e gli elementi selezionati; costruisce il prompt pre-compilato. Niente dipendenze da Tauri/DOM →
 * testabile in isolamento; il trasporto verso l'anteprima (postMessage/IPC) vive in `PreviewPanel`.
 */
import type { ElementContext, PreviewMode } from './messages';
import { buildEditPrompt, buildEditRequest, type EditRequest } from './prompt';

/** Da dove arriva l'anteprima: un URL locale (B1) o una cartella servita dal server locale (B3). */
export interface PreviewSource {
	kind: 'url' | 'folder';
	/** URL caricato nell'anteprima (per `folder` è l'URL del server locale, es. http://127.0.0.1:PORT/). */
	value: string;
	label: string;
	/** Solo per `folder`: il path assoluto della cartella, così "Pubblica…" la deploya direttamente (FR3.1). */
	path?: string;
}

export class PreviewStore {
	source = $state<PreviewSource | null>(null);
	/** L'anteprima ha caricato e il bridge ha confermato di essere pronto. */
	ready = $state(false);
	mode = $state<PreviewMode>('browse');
	selected = $state<ElementContext[]>([]);
	/** Le parti indicate e mandate con la domanda: la cornice resta su di loro finché l'AI ci lavora (D14, D18). */
	segnati = $state<string[]>([]);
	/** Anteprima nativa staccata in una finestra separata (solo modalità nativa, B2). */
	detached = $state(false);
	/**
	 * Cresce quando la pagina in vista va ricaricata anche se l'indirizzo è lo stesso (il sito è ripartito, #286): chi la
	 * mostra la ricarica a ogni giro. Un indirizzo che cambia si ricarica da sé.
	 */
	giroRicarica = $state(0);
	/**
	 * La pagina del sito che si sta guardando, quando non è la prima (M8): la persona ha seguito un link dentro il sito. Il ponte nella
	 * pagina lo dice (`preview:ready`, `preview:dove`); chi mostra la pagina — la finestra principale, o la finestra staccata che lo
	 * ridice alla principale — la ricarica da qui, e chi sposta la pagina da una finestra all'altra la apre su questa, non sulla prima.
	 * `null` = la prima pagina del sito, quella della sorgente.
	 */
	aperta = $state<string | null>(null);

	/** L'indirizzo da caricare: la pagina aperta, se c'è, se no la prima pagina del sito. */
	get indirizzo(): string {
		return this.aperta ?? this.source?.value ?? '';
	}

	/**
	 * Il ponte dice quale pagina è aperta. Si accetta solo un indirizzo http(s) dello **stesso sito** della sorgente (stessa origine):
	 * viene da una pagina non fidata, e una pagina di un altro sito non è «la pagina del sito» (il sito che la finestra mostra non
	 * cambia perché una pagina lo dice). Dice se l'ha accettato.
	 */
	dove(url: string): boolean {
		const base = this.source?.value;
		if (!base || !url.trim()) return false;
		try {
			const radice = typeof location === 'undefined' ? undefined : location.href;
			// due URL letti e buttati (solo l'origine): non sono stato da rendere reattivo
			// eslint-disable-next-line svelte/prefer-svelte-reactivity
			const b = new URL(base, radice);
			// eslint-disable-next-line svelte/prefer-svelte-reactivity
			const u = new URL(url, b);
			if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.origin !== b.origin)
				return false;
			this.aperta = u.href === b.href ? null : u.href;
			return true;
		} catch {
			return false;
		}
	}

	/** Imposta (o azzera) la sorgente: ricomincia da capo (niente selezione residua). */
	setSource(src: PreviewSource | null): void {
		this.source = src;
		this.aperta = null;
		this.ready = false;
		this.mode = 'browse';
		this.selected = [];
		this.segnati = [];
		this.detached = false;
	}

	/**
	 * Lo stesso sito, ripartito (#286): l'indirizzo può essere nuovo o no, la pagina si ricarica, e ciò che la persona ha già
	 * fatto — le parti indicate, il modo «Indica» — resta (la pagina nuova le rimarca appena è pronta).
	 */
	riaggancia(src: PreviewSource): void {
		// la pagina aperta resta se il sito nuovo è dello stesso indirizzo (stessa origine): è la stessa pagina, di un server ripartito
		const era = this.aperta;
		this.source = src;
		this.aperta = null;
		if (era) this.dove(era);
		this.ready = false;
		this.giroRicarica++;
	}

	setReady(): void {
		this.ready = true;
	}

	/** Alterna selezione/sfoglia. Uscire da "seleziona" NON svuota la selezione già fatta. */
	toggleSelect(): void {
		this.mode = this.mode === 'select' ? 'browse' : 'select';
	}

	/** Applica un (de)select arrivato dall'anteprima. Dedup per selettore; se l'elemento è già
	 *  selezionato, lo AGGIORNA (es. il commento on-page è cambiato). */
	applySelection(el: ElementContext, isSelected: boolean): void {
		const i = this.selected.findIndex((c) => c.selector === el.selector);
		if (isSelected) {
			if (i === -1) this.selected.push(el);
			else this.selected[i] = el;
		} else if (i !== -1) {
			this.selected.splice(i, 1);
		}
	}

	removeAt(i: number): void {
		this.selected.splice(i, 1);
	}

	clear(): void {
		this.selected = [];
	}

	/** Pubblicabile solo se c'è davvero un progetto in anteprima (FR3.1). */
	get canPublish(): boolean {
		return this.source != null;
	}

	/** Prompt pre-compilato col contesto degli elementi selezionati (solo testo). */
	buildPrompt(): string {
		return buildEditPrompt(this.selected);
	}

	/** Testo referenziato + screenshot allineati (#222 slice-1b), pronti per il composer. */
	buildRequest(): EditRequest {
		return buildEditRequest(this.selected);
	}
}
