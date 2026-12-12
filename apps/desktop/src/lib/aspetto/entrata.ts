/**
 * L'entrata delle finestre col velo (porting, passo 7; allineata a percorso-v1.8.3, P15). Nel percorso una finestra con il suo velo (le
 * Impostazioni, Collega, la conferma del nome della cartella, la conferma di eliminazione) entra sfumando, con il velo:
 * il velo da 0 a 1 in `--t-medio` con `--curva-dissolvenza` (`velo.animate(...)` di `app.js`, solo se sotto non c'è già
 * un altro velo), la finestra che sale di `--spostamento-entrata` e sfuma in `--t-entrata` con `--curva-entrata`
 * (`entra(el)`; con meno movimento è la sola dissolvenza in `--t-medio`). Nell'app il velo (il `::backdrop`) e la conferma
 * apparivano di colpo (passo 6b, «Dubbi per il proprietario»; il proprietario ha approvato il movimento delle finestre,
 * D26).
 *
 * Tempi, curve e spostamenti si leggono dai token quando serve: con meno movimento e la modalità tranquilla lo spostamento
 * è zero e la finestra solo sfuma, in `--t-medio` (300 ms). Dalla v1.8.4 (P16) il percorso fa lo stesso: prima, nella
 * tranquilla, `entra()` di `app.js` usava `--t-entrata` (200 ms lì) e Collega e l'app 300 ms (issue #1 del design system).
 *
 * Le finestre centrate hanno già un `transform` (il centro, nei fogli del disegno): la finestra sale con la proprietà
 * `translate`, che si somma e non lo sostituisce (con `transform` starebbe fuori centro per tutta l'entrata). Fino a
 * percorso-v1.8.2 `entra()` del percorso usava `transform`: la finestra entrava spostata di metà della sua misura e a fine corsa
 * scattava al centro; dalla v1.8.3 (P15) sale con `translate` anche lui, con gli stessi tempi, la stessa curva e lo stesso
 * spostamento che qui.
 */
import { durata, ridotto, spostamento, token } from './movimento';

/**
 * Il velo di una finestra appena aperta con `showModal()` entra sfumando. Non se sotto c'è già un'altra finestra col suo
 * velo (le Impostazioni aperte sopra Collega: il velo c'è già, come `giaVelo` nel percorso). Un browser che non anima il
 * `::backdrop` lascia il velo com'era: appare di colpo.
 */
export function veloEntra(finestra: HTMLDialogElement): void {
	if (typeof finestra.animate !== 'function') return;
	if (ciSonoFinestreSotto(finestra)) return;
	const t = durata('--t-medio', finestra);
	if (t <= 0) return;
	try {
		finestra.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: t,
			easing: token('--curva-dissolvenza', finestra) || 'ease',
			pseudoElement: '::backdrop'
		});
	} catch {
		/* il motore non anima il ::backdrop: il velo appare com'è */
	}
}

/**
 * Un'altra finestra aperta con `showModal()` sta già sotto? (Le Impostazioni sotto una conferma o sotto Collega; Collega sotto
 * le Impostazioni del registro.) La copia che sfuma (`sfumaVia`) non conta: non è una `<dialog>`.
 */
export function ciSonoFinestreSotto(finestra: HTMLDialogElement): boolean {
	return [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].some(
		(d) => d !== finestra
	);
}

/** Le finestre modali aperte, dalla più bassa alla più alta (l'ordine in cui il browser le tiene nel livello superiore). */
const pila: HTMLDialogElement[] = [];

/**
 * Il velo è uno solo (porting #373, giudizio 1 e 5; `giaVelo` del percorso, `app.js` e `primo.js`): quello della finestra più
 * bassa. Chi si apre sopra (una conferma o Collega sopra le Impostazioni; le Impostazioni del registro sopra Collega) sfuma e sale
 * da sé, senza un secondo velo. Nel browser ogni `<dialog>` modale ha il suo `::backdrop`, e quello di chi sta sopra copre tutta
 * la finestra di sotto: le Impostazioni sbiadivano quasi fino al bianco e saltavano di colpo, in entrata (80% dei punti) e in
 * uscita (tutti in un fotogramma). Le finestre sopra la prima portano `data-senza-velo`, e il foglio del pezzo toglie loro il
 * `::backdrop`; se la più bassa si chiude (le Impostazioni che si riaprono sopra Collega), il velo passa alla successiva.
 */
function aggiornaVeli(): void {
	// una finestra tolta dalla pagina o chiusa da altro non conta più (la pila non deve tenere finestre morte)
	for (let i = pila.length - 1; i >= 0; i--)
		if (!pila[i]!.isConnected || !pila[i]!.open) pila.splice(i, 1);
	pila.forEach((d, i) => d.toggleAttribute('data-senza-velo', i > 0));
}

/** Una finestra si è appena aperta con `showModal()` (o riaperta: va in cima). */
export function finestraAperta(finestra: HTMLDialogElement): void {
	const i = pila.indexOf(finestra);
	if (i >= 0) pila.splice(i, 1);
	pila.push(finestra);
	aggiornaVeli();
}

/** Una finestra si è appena chiusa con `close()`. */
export function finestraChiusa(finestra: HTMLDialogElement): void {
	const i = pila.indexOf(finestra);
	if (i >= 0) pila.splice(i, 1);
	finestra.removeAttribute('data-senza-velo');
	aggiornaVeli();
}

/**
 * La finestra entra: sfuma e sale dello spostamento del disegno (`entra()` del percorso). Con meno movimento solo la
 * dissolvenza, in `--t-medio`.
 */
export function entraFinestra(el: HTMLElement): void {
	if (typeof el.animate !== 'function') return;
	const su = ridotto() ? 0 : spostamento('--spostamento-entrata', el);
	el.animate(
		[
			{ opacity: 0, translate: `0 ${su}px` },
			{ opacity: 1, translate: '0 0' }
		],
		{
			duration: durata(ridotto() ? '--t-medio' : '--t-entrata', el),
			easing: token('--curva-entrata', el) || 'ease'
		}
	);
}
