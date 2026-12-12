/**
 * L'uscita delle finestre col velo (porting, passo 6b, difetto 10 del giudice). Il percorso le chiude sfumando (la finestra
 * e il velo, `--t-uscita`, `--curva-sfuma-via`: `esce()` di `app.js`); l'app le toglieva di colpo con `d.close()`, che
 * toglie dallo schermo la finestra e il suo `::backdrop` nello stesso fotogramma («salta di colpo 99%»).
 *
 * Una finestra aperta con `showModal()` che resta aperta mentre sfuma terrebbe inerte tutto il resto per altri 300 ms e
 * rimanderebbe il fuoco, la conferma, la domanda che torna nel campo: la logica di chi la chiude (`d.close()`, il fuoco
 * che torna, `onchiudi`) deve restare quella di sempre, nello stesso istante. Quindi la finestra si chiude davvero e
 * subito, e quello che sfuma è la sua immagine: una copia di ciò che si vedeva (il contenuto, lo scorrimento, i campi),
 * senza fuoco, inerte e nascosta ai lettori di schermo, ferma dove stava la finestra, sopra il suo velo.
 *
 * Va chiesta PRIMA che il disegno cambi (in un `$effect.pre` di chi apre la finestra): dopo, il contenuto che dipende
 * dallo stato (le sezioni delle Impostazioni, i passi di Collega) è già sparito e la copia sarebbe vuota.
 *
 * Il tempo e la curva vengono dai token: con meno movimento e la modalità tranquilla `--t-uscita` resta quello (è una
 * dissolvenza, non uno spostamento); i colori sono quelli della finestra e del velo (`.velo`, `--c-velo-fondo`), e nei
 * colori forzati restano quelli che il sistema dà a loro.
 */
import { ciSonoFinestreSotto } from './entrata';
import { durata, token } from './movimento';

/**
 * La finestra vera stava nel livello superiore del browser (`showModal()`): sopra a tutto, la barra della finestra e i
 * bordi (`z-index: 100`) e «Vai alla domanda» (110) compresi, e il suo `::backdrop` li velava. L'immagine sta nella
 * pagina come ogni altra cosa: per stare sopra a tutto come lei ha un livello più alto di ogni altro dell'app (al più 110).
 */
const SOPRA_A_TUTTO = 1000;

export interface Uscita {
	/** La finestra si è riaperta: via la sua immagine, subito. */
	annulla(): void;
	/**
	 * Delle finestre modali sono state chiuse e riaperte mentre l'immagine sfuma (il registro che torna sotto Collega: la finestra
	 * vera si richiude e si riapre, poi Collega risale): ciò che si apre dopo sta sopra, e l'immagine, nel livello superiore da prima,
	 * finirebbe sotto di loro e non si vedrebbe sfumare (`percorso-v1.8.18`, giudizio della #392). La riporta sopra a tutto.
	 */
	inCima(): void;
}

export interface OpzioniUscita {
	/** Anche il velo sfuma (di serie sì). No quando sotto resta un'altra finestra col suo velo. */
	velo?: boolean;
	/** L'uscita è finita o è stata annullata: chi l'ha chiesta si dimentica di lei. */
	alFine?: () => void;
}

/** Gli elementi di `da` e della sua copia, nello stesso ordine (la copia ha la stessa struttura). */
function coppie(da: Element, copia: Element): [Element, Element][] {
	const a = [da, ...da.querySelectorAll('*')];
	const b = [copia, ...copia.querySelectorAll('*')];
	return a.map((e, i) => [e, b[i]!] as [Element, Element]);
}

/** Ciò che una copia di nodi non porta con sé: i valori dei campi (sono proprietà, non attributi). */
function copiaLoStato(da: Element, copia: Element): void {
	for (const [e, c] of coppie(da, copia)) {
		if (e instanceof HTMLInputElement && c instanceof HTMLInputElement) {
			c.value = e.value;
			c.checked = e.checked;
		} else if (e instanceof HTMLTextAreaElement && c instanceof HTMLTextAreaElement)
			c.value = e.value;
		else if (e instanceof HTMLSelectElement && c instanceof HTMLSelectElement)
			c.selectedIndex = e.selectedIndex;
	}
}

/** Lo scorrimento: si rimette dopo che la copia è nella pagina (prima non ha misure). */
function copiaLoScorrimento(da: Element, copia: Element): void {
	for (const [e, c] of coppie(da, copia))
		if (e.scrollTop || e.scrollLeft) {
			c.scrollTop = e.scrollTop;
			c.scrollLeft = e.scrollLeft;
		}
}

/**
 * La finestra sta per chiudersi: ne mette al suo posto l'immagine che sfuma e la toglie quando ha finito. `null` se non
 * c'è niente da far sfumare (la finestra non si vede, il browser non sa animare).
 */
export function sfumaVia(finestra: HTMLDialogElement, opz: OpzioniUscita = {}): Uscita | null {
	if (typeof finestra.animate !== 'function' || !finestra.isConnected) return null;
	const r = finestra.getBoundingClientRect();
	const t = durata('--t-uscita', finestra);
	if (!(r.width > 0 && r.height > 0) || t <= 0) return null;
	const s = getComputedStyle(finestra);

	// l'immagine: un riquadro che non è una <dialog> (non conta come finestra aperta: `dialog[open]`, i ruoli), con i
	// figli della finestra e le sue classi (i fogli la vestono come lei); misure, colore e scorrimento sono quelli di ora
	const copia = document.createElement('div');
	copia.className = finestra.className;
	// i fogli della finestra dicono «chiusa → nascosta» (`:not([open])`): la copia è aperta
	copia.setAttribute('open', '');
	copia.setAttribute('data-fantasma', '');
	copia.setAttribute('aria-hidden', 'true');
	copia.setAttribute('inert', '');
	for (const n of finestra.childNodes) copia.append(n.cloneNode(true));
	// gli id e i nomi della copia non devono esistere due volte (i `for`, e i gruppi di scelta dei campi)
	for (const e of copia.querySelectorAll('[id], [name]')) {
		e.removeAttribute('id');
		e.removeAttribute('name');
	}
	copiaLoStato(finestra, copia);
	Object.assign(copia.style, {
		position: 'fixed',
		left: `${r.left}px`,
		top: `${r.top}px`,
		width: `${r.width}px`,
		height: `${r.height}px`,
		right: 'auto',
		bottom: 'auto',
		margin: '0',
		transform: 'none',
		translate: 'none',
		maxWidth: 'none',
		maxHeight: 'none',
		boxSizing: 'border-box',
		color: s.color,
		overflowX: s.overflowX,
		overflowY: s.overflowY,
		pointerEvents: 'none'
	});
	// sopra a tutto, e il velo sotto di lei: la barra della finestra (100) non resta fuori dal velo, come non restava fuori dal suo
	copia.style.zIndex = String(SOPRA_A_TUTTO + 1);

	const velo = opz.velo === false ? null : document.createElement('div');
	if (velo) {
		velo.className = 'velo';
		velo.setAttribute('data-fantasma', '');
		velo.setAttribute('aria-hidden', 'true');
		velo.style.pointerEvents = 'none';
		velo.style.zIndex = String(SOPRA_A_TUTTO);
		finestra.after(velo);
		velo.after(copia);
	} else finestra.after(copia);
	// Collega sopra le Impostazioni (P19, giudizio 2 e 5, e il Collega di un'AI già in main): una finestra modale sta nel livello
	// superiore del browser, e una copia ordinaria, anche con uno `z-index` alto, resta sotto a ogni altra finestra modale ancora
	// aperta. L'immagine di Collega spariva dietro le Impostazioni, e la finestra «usciva in un fotogramma» (misurato: 66 ms, tutti i
	// punti di colpo; nel percorso sfuma in 300 ms). Si porta anche lei nel livello superiore (un popover manuale), dopo l'altra: così
	// sta sopra. Non serve se la copia sta dentro la finestra che resta aperta (la conferma dentro le Impostazioni).
	if (ciSonoFinestreSotto(finestra) && !copia.closest('dialog') && 'showPopover' in copia) {
		copia.setAttribute('popover', 'manual');
		// nel livello superiore anche l'immagine avrebbe il suo `::backdrop` (i fogli dei pezzi lo danno a `.collega`, `.conferma`,
		// `.impostazioni`): un secondo velo, per tutta la sfumatura, sopra la finestra che resta. Il velo sfumante è `.velo`, a parte.
		copia.setAttribute('data-senza-velo', '');
		try {
			copia.showPopover();
		} catch {
			/* il motore non ha i popover: l'immagine resta nella pagina, sotto le altre finestre */
		}
	}
	// dentro un antenato che sposta (un transform) la posizione fissa non è quella dello schermo: si corregge
	const g = copia.getBoundingClientRect();
	if (Math.abs(g.left - r.left) > 0.5 || Math.abs(g.top - r.top) > 0.5) {
		copia.style.left = `${r.left - (g.left - r.left)}px`;
		copia.style.top = `${r.top - (g.top - r.top)}px`;
	}
	copiaLoScorrimento(finestra, copia);

	let finita = false;
	const animazioni: Animation[] = [];
	// una scheda in secondo piano non disegna (l'orologio delle animazioni non corre): la copia non resta lì finché la persona
	// non torna, se ne va con un timer. `finisci` sta su da sola: il timer la chiama dopo, quando `rete` esiste già
	const rete = setTimeout(() => finisci(), t + 300);
	function finisci(): void {
		if (finita) return;
		finita = true;
		clearTimeout(rete);
		for (const a of animazioni) a.cancel();
		copia.remove();
		velo?.remove();
		opz.alFine?.();
	}
	// la finestra, da com'è adesso (se si chiude a metà dell'entrata parte da lì) a niente; il velo da pieno a niente
	const come = {
		duration: t,
		easing: token('--curva-sfuma-via', finestra) || 'linear',
		fill: 'forwards'
	} as const;
	const da = Number.parseFloat(s.opacity);
	const a = copia.animate([{ opacity: Number.isFinite(da) ? da : 1 }, { opacity: 0 }], come);
	animazioni.push(a);
	if (velo) {
		// il velo parte da com'è adesso: chiuso a metà dell'entrata (passo 7: il velo ora entra sfumando) non salta a pieno
		const daVelo = Number.parseFloat(getComputedStyle(finestra, '::backdrop').opacity);
		animazioni.push(
			velo.animate([{ opacity: Number.isFinite(daVelo) ? daVelo : 1 }, { opacity: 0 }], come)
		);
	}
	a.finished.then(finisci, () => {});

	function inCima(): void {
		if (finita || !copia.matches(':popover-open')) return;
		try {
			copia.hidePopover();
			copia.showPopover();
		} catch {
			/* come sopra: senza popover l'immagine resta dov'è */
		}
	}

	return { annulla: finisci, inCima };
}
