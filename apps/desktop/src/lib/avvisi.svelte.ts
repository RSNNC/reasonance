// Gli avvisi che la logica manda alla persona (un file aperto, un errore, un aggiornamento): la coda sta qui, fuori
// dall'interfaccia, così la logica non dipende da come gli avvisi si disegnano (src/lib/interfaccia/avvisi/ li mostra).
export interface Avviso {
	id: number;
	titolo: string;
	dettaglio?: string | undefined;
	/** Quanto resta, in ms, se nessuno ci passa sopra; senza, il tempo di serie del disegno (`--t-avviso`: lo legge chi disegna). */
	dura?: number | undefined;
	/**
	 * Che cosa si può fare, se c'è un'azione da fare («Mostra nella cartella»): un pulsante-testo sotto il dettaglio.
	 * Fatta, l'avviso si chiude, tranne con `resta` («Vedi i dettagli» di un avviso fermo).
	 */
	azione?: AzioneAvviso | undefined;
	/** Il secondo comando («Alla chiusura», «Più tardi»): fatto, l'avviso si chiude. */
	seconda?: AzioneAvviso | undefined;
	/** Il primo comando è il primario (l'aggiornamento pronto: «Riavvia adesso»). */
	primaria?: boolean | undefined;
	/**
	 * L'avviso fermo (design system, `.avviso[data-fermo]`, #aggiornamento, #archivio-avviso): resta finché la cosa non si
	 * risolve o la persona non sceglie; niente ×, Esc non lo chiude, non esce per far posto, è un `alert`.
	 */
	fermo?: boolean | undefined;
	/** Un errore (l'archivio che non salva): il filetto rosso al posto dell'accento. */
	errore?: boolean | undefined;
	/**
	 * L'avviso fermo che la persona può chiudere (#436, punto 3: «Le chat non si salvano sul disco»): ha la sua × e `alChiudere` dice alla
	 * logica che non deve tornare. Esc non lo chiude, come ogni avviso fermo.
	 */
	chiudibile?: boolean | undefined;
	/** L'avviso fermo corto (#436, B2): nella forma stretta si vede il titolo e il comando; la frase resta per il lettore di schermo. */
	corto?: boolean | undefined;
	/** La persona l'ha chiuso con la ×. */
	alChiudere?: (() => void) | undefined;
	/**
	 * Il controllo del gesto da cui è nato (la voce «Apri nel browser» di un menu, un comando di un altro avviso), se c'è: col Tab l'avviso viene
	 * subito dopo di lui, e chiudendosi il fuoco torna lì (#436, punti 4 e 7). Lo dice chi disegna (`avvisiDaDove`).
	 */
	gesto?: HTMLElement | null | undefined;
	/** Chi lo aggiorna senza ripeterlo (l'aggiornamento cambia titolo da una fase all'altra). */
	chiave?: string | undefined;
	/** Cresce quando l'avviso già in vista si aggiorna (lo stesso titolo): il suo tempo riparte. */
	volta: number;
	/**
	 * Nato mentre qualcosa sta uscendo dallo stesso posto (il menu del cui gesto nasce, un altro avviso che si chiude): sta in coda ma non si vede, né
	 * dura, finché quello non ha finito di uscire (`avvisa`). Chi disegna gli avvisi mostra solo quelli senza `attesa`.
	 */
	attesa?: boolean | undefined;
}

export interface AzioneAvviso {
	nome: string;
	fa: () => void;
	/** Fatta, l'avviso resta (solo per «Vedi i dettagli» di un avviso fermo). */
	resta?: boolean | undefined;
}

export interface OpzioniAvviso {
	dura?: number;
	azione?: AzioneAvviso | undefined;
	seconda?: AzioneAvviso | undefined;
	primaria?: boolean;
	fermo?: boolean;
	errore?: boolean;
	chiudibile?: boolean;
	corto?: boolean;
	alChiudere?: () => void;
	chiave?: string;
}

/** Quanti avvisi insieme, al massimo (design system, `percorso-v1.2`, #avvisi): al quarto il più vecchio esce. */
export const AVVISI_MAX = 3;

let prossimo = 1;
/** Gli avvisi in vista, dal più vecchio al più nuovo. */
export const avvisi = $state<Avviso[]>([]);

/**
 * Mostra un avviso. Ritorna la funzione per toglierlo prima. Lo stesso titolo non si ripete: l'avviso già in vista si
 * aggiorna e il suo tempo riparte. Al massimo tre insieme: al quarto il più vecchio se ne va.
 */
export function avvisa(
	titolo: string,
	dettaglio?: string,
	{
		dura,
		azione,
		seconda,
		primaria = false,
		fermo = false,
		errore = false,
		chiudibile = false,
		corto = false,
		alChiudere,
		chiave
	}: OpzioniAvviso = {}
): () => void {
	const gia = avvisi.find((a) => (chiave ? a.chiave === chiave : !a.chiave && a.titolo === titolo));
	if (gia) {
		Object.assign(gia, {
			titolo,
			dettaglio,
			azione,
			seconda,
			primaria,
			fermo,
			errore,
			chiudibile,
			corto,
			alChiudere,
			dura
		});
		gia.volta++;
		const id = gia.id;
		return () => togli(id);
	}
	const id = prossimo++;
	avvisi.push({
		id,
		titolo,
		dettaglio,
		dura,
		azione,
		seconda,
		primaria,
		fermo,
		errore,
		chiudibile,
		corto,
		alChiudere,
		gesto: gestoDa(),
		chiave,
		volta: 0,
		attesa: true
	});
	aspettaChiEsce(id);
	// al quarto esce il più vecchio che non è fermo
	while (avvisi.length > AVVISI_MAX) {
		const i = avvisi.findIndex((a) => !a.fermo && a.id !== id);
		if (i < 0) break;
		avvisi.splice(i, 1);
	}
	return () => togli(id);
}

/**
 * Quanto manca, in ms, a che ciò che sta uscendo dal posto di un avviso (un menu che si chiude, un altro avviso che se ne va) abbia finito,
 * e a che la pila sia ferma (#436, punto 1: mai una carta che passa sopra un'altra): lo dice l'interfaccia. Per un avviso che non sta nella
 * pila (la riga della casa) non c'è niente da aspettare.
 */
let quantoAspettare: (a: Avviso) => number = () => 0;

/**
 * Chi disegna gli avvisi dice alla logica quanto aspettare prima di mostrarne uno nato mentre qualcosa sta ancora uscendo dal suo posto
 * (`quantoMancaAUscire` di `aspetto/transizioni.ts`) o la pila si sta muovendo: la logica non sa che cos'è un menu né come esce un avviso.
 * Ritorna la funzione che lo toglie.
 */
export function avvisiAspettano(quanto: (a: Avviso) => number): () => void {
	quantoAspettare = quanto;
	return () => {
		if (quantoAspettare === quanto) quantoAspettare = () => 0;
	};
}

/** Il controllo del gesto da cui nasce un avviso, se chi disegna lo sa dire (`aspetto/avviso.ts`: `gestoRecente`). */
let gestoDa: () => HTMLElement | null = () => null;
export function avvisiDaDove(chi: () => HTMLElement | null): () => void {
	gestoDa = chi;
	return () => {
		if (gestoDa === chi) gestoDa = () => null;
	};
}

/**
 * Un avviso entra quando ciò che stava uscendo dal suo posto ha finito di uscire: il menu da cui nasce (giudizio dell'app #432, B1; il disegno,
 * `percorso-v1.8.33`, lo chiede a ogni avviso nato da una voce di menu: `app.js`, «Apri nel browser»), oppure un altro avviso (B2: «Copia
 * l'indirizzo» chiude «Ho chiesto al browser di aprirlo» e dice «Indirizzo copiato» nello stesso posto; il disegno qui non ha un secondo avviso, il
 * proprietario vuole un riscontro a ogni gesto, quindi l'avviso resta e aspetta). Nasce in attesa; quando chi l'ha chiesto ha finito il suo gesto
 * (una microattività: lo scatto di Svelte che chiude il menu o l'avviso e ne fa cominciare l'uscita è stato accodato dallo stesso gesto, prima o
 * dopo `avvisa`, e gira prima) si guarda se qualcosa sta uscendo: se sì si aspetta quanto manca, e si guarda di nuovo (può essere cominciata
 * un'altra uscita nel frattempo), se no l'avviso compare subito. Il suo tempo (`--t-avviso`) parte da quando compare. Con la scheda in secondo
 * piano non si aspetta (nessuno guarda, e i timer là si fermano per secondi).
 */
function aspettaChiEsce(id: number): void {
	const mostra = (): void => {
		const a = avvisi.find((x) => x.id === id);
		if (a) a.attesa = false;
	};
	const guarda = (): void => {
		const questo = avvisi.find((x) => x.id === id);
		if (!questo) return;
		const manca = quantoAspettare(questo);
		if (manca > 0 && !document.hidden) setTimeout(guarda, manca);
		else mostra();
	};
	queueMicrotask(guarda);
}

/** Toglie l'avviso con questa chiave, se c'è (la cosa si è risolta). */
export function togliChiave(chiave: string): void {
	const i = avvisi.findIndex((a) => a.chiave === chiave);
	if (i >= 0) avvisi.splice(i, 1);
}

export function togli(id: number): void {
	const i = avvisi.findIndex((a) => a.id === id);
	if (i >= 0) avvisi.splice(i, 1);
}

/** La persona chiude l'avviso con la ×: la logica lo sa (`alChiudere`: l'archivio non lo ripete fino al prossimo avvio) e poi lo toglie. */
export function chiudi(id: number): void {
	const a = avvisi.find((x) => x.id === id);
	a?.alChiudere?.();
	togli(id);
}

/**
 * Ciò che un avviso non copre mai (il campo della domanda con Invia, #376): dove lo coprirebbe,
 * l'avviso gli sta sopra. Si segna con `use:avvisiSopra`; la pila in basso a destra (gli avvisi, l'aggiornamento pronto)
 * porta `use:restaSopra` e nel CSS `bottom: max(var(--s-5), calc(var(--sopra, 0px) + var(--s-3)))`.
 */
const daNonCoprire: HTMLElement[] = [];
/** Le pile che misurano adesso (un array: non serve che sia reattivo). */
const chiMisura: { osserva: ResizeObserver; misura: () => void }[] = [];

/** `use:avvisiSopra` su un elemento: gli avvisi gli stanno sopra invece di coprirlo. */
export function avvisiSopra(el: HTMLElement) {
	daNonCoprire.push(el);
	for (const m of chiMisura) {
		m.osserva.observe(el);
		m.misura();
	}
	return {
		destroy() {
			const i = daNonCoprire.indexOf(el);
			if (i >= 0) daNonCoprire.splice(i, 1);
			for (const m of chiMisura) {
				m.osserva.unobserve(el);
				m.misura();
			}
		}
	};
}

/** L'elemento si vede davvero lì, e non sta sotto a un'altra cosa (al telefono il palco copre la domanda). */
function inVista(el: HTMLElement, r: DOMRect, pila: HTMLElement): boolean {
	if (
		el.checkVisibility &&
		!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
	)
		return false;
	const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1);
	const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
	const primo = document.elementsFromPoint(x, y).find((n) => !pila.contains(n));
	return !!primo && el.contains(primo);
}

/**
 * Quanto, dal fondo della finestra, è alto ciò che la pila coprirebbe stando in basso a destra (0: niente). La pila
 * vuota non copre niente.
 */
function quantoSopra(pila: HTMLElement): number {
	if (!pila.offsetHeight) return 0;
	const stile = getComputedStyle(pila);
	const margine = parseFloat(stile.getPropertyValue('--s-5')) || 20;
	const destra = document.documentElement.clientWidth - (parseFloat(stile.right) || margine);
	const area = {
		sinistra: destra - pila.offsetWidth,
		destra,
		su: innerHeight - margine - pila.offsetHeight,
		giu: innerHeight - margine
	};
	let alto = 0;
	for (const el of daNonCoprire) {
		const r = el.getBoundingClientRect();
		if (!r.width || !r.height) continue;
		if (
			r.right <= area.sinistra ||
			r.left >= area.destra ||
			r.bottom <= area.su ||
			r.top >= area.giu
		)
			continue;
		if (inVista(el, r, pila)) alto = Math.max(alto, innerHeight - r.top);
	}
	return alto;
}

/**
 * `use:restaSopra` sulla pila in basso a destra: scrive `--sopra` quando la pila coprirebbe una cosa segnata con
 * `use:avvisiSopra`. Si rimisura quando la pila o la cosa cambiano misura (la domanda cresce mentre si scrive), quando
 * la finestra cambia, a fine di ogni transizione (la domanda viaggia, segue la conversazione quando il palco si apre) e
 * quando una finestra modale si chiude.
 */
export function restaSopra(pila: HTMLElement) {
	const misura = () => {
		const sopra = quantoSopra(pila);
		if (sopra) pila.style.setProperty('--sopra', `${sopra}px`);
		else pila.style.removeProperty('--sopra');
	};
	const osserva = new ResizeObserver(misura);
	osserva.observe(pila);
	for (const el of daNonCoprire) osserva.observe(el);
	const io = { osserva, misura };
	chiMisura.push(io);
	addEventListener('resize', misura);
	document.addEventListener('transitionend', misura, true);
	// una finestra modale chiusa: mentre era aperta copriva la domanda, e l'avviso arrivato in quel momento (l'esito di
	// ciò che la finestra ha fatto fare) si era misurato come se la domanda non ci fosse (trovato con la #381, al telefono)
	document.addEventListener('close', misura, true);
	return {
		destroy() {
			chiMisura.splice(chiMisura.indexOf(io), 1);
			osserva.disconnect();
			removeEventListener('resize', misura);
			document.removeEventListener('transitionend', misura, true);
			document.removeEventListener('close', misura, true);
		}
	};
}
