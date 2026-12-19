/**
 * Gli avvisi: dove stanno e quanto restano (design system `percorso-v1.8.33`, `cartella.js`: `sottoLaTesta` e `aTempo`; #432).
 *
 * **Il posto.** Un avviso che passa non copre i comandi del risultato. Con il risultato in vista (al computer sempre; al telefono e
 * nella finestra stretta quando il suo foglio è aperto) la pila parte *dentro la finestra della pagina*, a `--s-4` dal suo bordo in alto
 * e da quello a destra (e, nella forma stretta, da quello a sinistra): «La pagina», «Indica una parte», «In una finestra» e il «…» restano
 * scoperti. Dove la finestra non c'è (un'altra vista del risultato) parte sotto la testata del risultato. Senza il risultato in vista,
 * nella forma stretta (il foglio chiuso, la casa) sta sotto la testata della chat e, chiudendosi il foglio, scivola lì da dove stava
 * (`--t-medio`, il foglio `cartella.css`). Altrimenti vale il posto di sempre (in alto a destra; in basso con «Progetti e chat» aperto).
 * Qui si misura e si scrivono `data-avvisi-sotto` e `--avvisi-da`, `--avvisi-sinistra`, `--avvisi-destra` sulla radice; il resto lo dice
 * il foglio. Si misura senza lo spostamento dell'arrivo in corso (il `translateY` del risultato tolto).
 *
 * **Il tempo.** Un avviso che passa resta `--t-avviso` (5200 ms). Si ferma solo se la persona ci va sopra davvero: il puntatore che *si
 * muove* sopra l'avviso (non un puntatore che c'era già: chi ha appena scelto una voce di un menu e non si muove non lo ferma), oppure il
 * fuoco che entra (Tab, o un tocco su un comando). Il tocco da solo non lo ferma. Riparte quando il puntatore esce e il fuoco non c'è
 * più, con il tempo che restava e mai meno di `--t-avviso-ripresa`. Lo stesso avviso aggiornato riparte da capo (fermo se ha il fuoco
 * o il puntatore che si è mosso sopra). L'avviso fermo (`fermo`) non ha tempo. Mentre è fermo porta `data-in-pausa`.
 */
import { durata } from './movimento';
import { stretta as formaStretta } from './radice';

const q = <T extends Element = HTMLElement>(s: string): T | null => document.querySelector<T>(s);

/** L'elemento c'è, si vede (non nascosto) e ha un'altezza: la testata di un risultato chiuso o fuori dal foglio non conta. */
function siVede(el: Element | null | undefined): el is Element {
	if (!el) return false;
	const visibile =
		typeof el.checkVisibility === 'function'
			? el.checkVisibility({ visibilityProperty: true })
			: !!(el as HTMLElement).offsetParent;
	return visibile && el.getBoundingClientRect().height > 0;
}

/**
 * Decide dove parte la pila degli avvisi e lo scrive sulla radice (`data-avvisi-sotto` e le tre misure), o lo toglie. Si chiama a ogni
 * avviso che entra o esce, a ogni cambio di forma o di misura, e quando il risultato si apre o si chiude.
 */
export function postoDegliAvvisi(radice: HTMLElement = document.documentElement): void {
	const via = (): void => radice.removeAttribute('data-avvisi-sotto');
	const larghezza = radice.clientWidth;
	const metti = (da: number, sinistra: number, destra: number): void => {
		radice.style.setProperty('--avvisi-da', `${Math.round(da)}px`);
		radice.style.setProperty('--avvisi-sinistra', `${Math.round(sinistra)}px`);
		radice.style.setProperty('--avvisi-destra', `${Math.round(larghezza - destra)}px`);
		radice.setAttribute('data-avvisi-sotto', '');
	};
	// con «Progetti e chat» aperto l'avviso sta in basso (il foglio lo dice): niente da misurare
	if (q('.elenco:not([hidden])')) return via();
	const risultato = q('.anteprima');
	const testa = q('.anteprima__testa');
	if (!risultato || risultato.hasAttribute('hidden') || !siVede(testa)) {
		// la forma stretta, senza il risultato in vista: sotto la testata della chat, dove prima copriva «Nuova chat», «La pagina»
		const chat = q('.conversazione__testa');
		if (!formaStretta(radice) || !siVede(chat)) return via();
		const r = chat.getBoundingClientRect();
		if (r.bottom <= 0 || r.bottom >= innerHeight / 2) return via();
		return metti(r.bottom, r.left, r.right);
	}
	const trasformata = getComputedStyle(risultato).transform;
	const sposta = trasformata && trasformata !== 'none' ? new DOMMatrixReadOnly(trasformata).m42 : 0;
	const finestra = q('.anteprima__finestra');
	const rt = testa.getBoundingClientRect();
	const rf = siVede(finestra) ? finestra.getBoundingClientRect() : undefined;
	const usa =
		rf && rf.top - sposta >= rt.bottom - sposta - 1
			? { alto: rf.top - sposta, sinistra: rf.left, destra: rf.right }
			: { alto: rt.bottom - sposta, sinistra: rt.left, destra: rt.right };
	if (usa.destra <= 0 || usa.sinistra >= larghezza || usa.alto <= 0 || usa.alto >= innerHeight / 2)
		return via();
	metti(usa.alto, usa.sinistra, usa.destra);
}

// ---------- Il tempo ----------

/** Dov'era l'ultimo punto del puntatore (non da tocco), fuori da ogni avviso: serve a sapere se un avviso nasce sotto un puntatore fermo. */
let ultimoPunto: [number, number] | null = null;

/** Tiene l'ultimo punto del puntatore. Ritorna la funzione che smette. */
export function seguiIlPuntatore(): () => void {
	const segna = (e: PointerEvent): void => {
		if (e.pointerType !== 'touch') ultimoPunto = [e.clientX, e.clientY];
	};
	document.addEventListener('pointermove', segna, { capture: true, passive: true });
	return () => {
		document.removeEventListener('pointermove', segna, { capture: true });
		ultimoPunto = null;
	};
}

export interface OpzioniTempoAvviso {
	/** Quanto resta, in ms; senza, `--t-avviso`. */
	dura?: number | undefined;
	/** Cresce quando lo stesso avviso si aggiorna: il suo tempo riparte. */
	volta: number;
	/** L'avviso fermo non ha tempo. */
	fermo: boolean;
	/** Il tempo è finito: l'avviso va via. */
	scade: () => void;
}

/** `use:tempoDellAvviso={…}` su un avviso: la regola del tempo qui sopra. */
export function tempoDellAvviso(el: HTMLElement, opz: OpzioniTempoAvviso) {
	let o = opz;
	interface Stato {
		resta: number;
		partito: number;
		/** Dov'era il puntatore quando l'avviso è comparso (o l'ultimo punto visto sopra): un punto uguale non è un movimento. */
		punto: [number, number] | null;
		sopra: boolean;
		fuoco: boolean;
		pausa: boolean;
	}
	let s: Stato = { resta: 0, partito: 0, punto: null, sopra: false, fuoco: false, pausa: false };
	let t: ReturnType<typeof setTimeout> | undefined;

	const parti = (): void => {
		s.partito = performance.now();
		clearTimeout(t);
		t = Number.isFinite(s.resta) ? setTimeout(o.scade, s.resta) : undefined;
	};
	const ferma = (): void => {
		if (s.pausa) return;
		clearTimeout(t);
		s.resta -= performance.now() - s.partito;
		s.pausa = true;
		el.setAttribute('data-in-pausa', '');
	};
	const riparti = (): void => {
		if (!s.pausa || s.sopra || s.fuoco) return;
		s.pausa = false;
		el.removeAttribute('data-in-pausa');
		s.resta = Math.max(durata('--t-avviso-ripresa', el), s.resta);
		parti();
	};
	/** Il tempo di un avviso appena arrivato o aggiornato: da capo, fermo solo se ha già il fuoco o il puntatore che si è mosso sopra. */
	const ricomincia = (prima?: Stato): void => {
		clearTimeout(t);
		s = {
			resta: o.dura ?? durata('--t-avviso', el),
			partito: performance.now(),
			punto: ultimoPunto,
			sopra: !!prima?.sopra && el.matches(':hover'),
			fuoco: el.contains(document.activeElement),
			pausa: false
		};
		el.removeAttribute('data-in-pausa');
		if (o.fermo) return;
		if (s.sopra || s.fuoco) {
			s.pausa = true;
			el.setAttribute('data-in-pausa', '');
		} else parti();
	};

	const muovi = (e: PointerEvent): void => {
		if (o.fermo || e.pointerType === 'touch') return;
		const p: [number, number] = [e.clientX, e.clientY];
		if (!s.punto) {
			// il puntatore non si era mai mosso: il primo evento dice solo dov'è
			s.punto = p;
			return;
		}
		// fermo dov'era (il browser ripete il punto quando l'avviso compare sotto): non è un movimento
		if (p[0] === s.punto[0] && p[1] === s.punto[1]) return;
		s.sopra = true;
		ferma();
	};
	const esce = (): void => {
		if (o.fermo) return;
		s.sopra = false;
		s.punto = null;
		riparti();
	};
	const dentro = (): void => {
		if (o.fermo) return;
		s.fuoco = true;
		ferma();
	};
	const fuori = (e: FocusEvent): void => {
		if (o.fermo || el.contains(e.relatedTarget as Node | null)) return;
		s.fuoco = false;
		riparti();
	};
	el.addEventListener('pointermove', muovi);
	el.addEventListener('pointerleave', esce);
	el.addEventListener('focusin', dentro);
	el.addEventListener('focusout', fuori);
	ricomincia();
	return {
		update(nuovo: OpzioniTempoAvviso): void {
			o = nuovo;
			ricomincia(s);
		},
		destroy(): void {
			clearTimeout(t);
			el.removeEventListener('pointermove', muovi);
			el.removeEventListener('pointerleave', esce);
			el.removeEventListener('focusin', dentro);
			el.removeEventListener('focusout', fuori);
		}
	};
}
