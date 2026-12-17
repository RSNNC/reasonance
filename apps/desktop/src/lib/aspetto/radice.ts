/**
 * La forma della finestra con la misura vera del testo: gli attributi della radice che i fogli del disegno leggono e che
 * dipendono da com'è la finestra, non da una scelta (le scelte le scrive `app.html`). È `percorso/forma.js` del design
 * system (percorso-v1.6, P12), portato nell'app.
 *
 * Le media query misurano in rem del browser (16 px), non con la «Misura del testo» delle Impostazioni: a 800×600 col
 * testo al 200% la media query vede 50 rem e terrebbe due colonne, ma lo spazio vero è di 25 rem (la conversazione a
 * zero righe, il risultato una striscia: porting, passo 5, difetto 5). Qui la finestra si divide per il corpo della
 * radice; ogni foglio che dice «al telefono» con una media query ha accanto la stessa regola sotto l'attributo.
 *
 * - `data-stretta`: la forma del telefono (una colonna, il risultato a tutto schermo con «Torna alla chat»). Media query
 *   del telefono, oppure larghezza vera ≤ 48 rem, oppure altezza vera ≤ 28 rem.
 * - `data-bassa`: nella forma stretta con l'altezza vera ≤ 30 rem (o lo schermo basso al tocco): la finestra scorre
 *   tutta insieme (primo.css).
 * - `data-linea-compatta`: la linea con punti e ore: stretta con l'altezza vera ≤ 40 rem, o la larghezza vera ≤ 24 rem.
 * - `data-media`: la finestra piccola, larghezza vera ≤ 64 rem (anche la cartella: l'albero si chiude).
 * - `data-schermo-basso`: lo schermo basso, altezza vera ≤ 42 rem.
 * - `data-altezza-corta`: l'altezza che non basta alla chat senza il risultato (#418): altezza vera sotto i 48 rem (768 px).
 *   Col risultato nascosto la linea del lavoro sta sotto il campo e prende la forma compatta (`Linea.svelte`).
 * - `data-testo-grande`: il corpo della radice è di almeno 23 px (dal sistema, dal browser o dalla scelta).
 *
 * La forma è giusta già al primo disegno: lo script di `app.html` fa lo stesso conto prima che l'app ci sia (la prova
 * `forma-radice.test.ts` controlla che i due conti diano lo stesso). Poi `guardaLaRadice` la ricalcola, nello stesso
 * fotogramma, quando cambiano la finestra, la misura del testo (Impostazioni, Ctrl + e −, il browser, il sistema) o il
 * puntatore. Quando la forma cambia, per un fotogramma niente transizioni (`data-cambia-forma`, base.css) e parte
 * l'evento `forma` sulla finestra, con `detail.stretta`.
 */

/** Le media query di prima: senza la misura vera valgono ancora (il telefono girato, al tocco). */
export const QUERY = {
	telefono: '(max-width: 48rem), (max-height: 28rem) and (pointer: coarse)',
	bassa: '(max-width: 48rem) and (max-height: 30rem), (max-height: 28rem) and (pointer: coarse)',
	compatta:
		'(max-width: 48rem) and (max-height: 40rem), (max-width: 24rem), (max-height: 28rem) and (pointer: coarse)',
	media: '(max-width: 64rem)',
	basso: '(max-height: 42rem)',
	corta: '(height < 48rem)'
} as const;

/** Che cosa serve al conto: la finestra in px, il corpo della radice in px, le media query di prima. */
export interface Misure {
	larghezza: number;
	altezza: number;
	corpo: number;
	query: Record<keyof typeof QUERY, boolean>;
}

/** Gli attributi della radice, uno per uno. */
export interface Forma {
	'data-stretta': boolean;
	'data-bassa': boolean;
	'data-linea-compatta': boolean;
	'data-media': boolean;
	'data-schermo-basso': boolean;
	'data-altezza-corta': boolean;
	'data-testo-grande': boolean;
}

export const ATTRIBUTI = [
	'data-stretta',
	'data-bassa',
	'data-linea-compatta',
	'data-media',
	'data-schermo-basso',
	'data-altezza-corta',
	'data-testo-grande'
] as const satisfies readonly (keyof Forma)[];

/** La regola (percorso/forma.js), senza toccare la pagina. */
export function formaDa({ larghezza, altezza, corpo, query }: Misure): Forma {
	const px = corpo > 0 ? corpo : 16;
	const W = larghezza / px;
	const H = altezza / px;
	const stretta = query.telefono || W <= 48 || H <= 28;
	return {
		'data-stretta': stretta,
		'data-bassa': query.bassa || (stretta && H <= 30),
		'data-linea-compatta': query.compatta || (stretta && H <= 40) || W <= 24,
		'data-media': query.media || W <= 64,
		'data-schermo-basso': query.basso || H <= 42,
		'data-altezza-corta': query.corta || H < 48,
		'data-testo-grande': px >= 23
	};
}

/** La forma di adesso, misurata sulla finestra. */
export function misura(root: HTMLElement = document.documentElement): Forma {
	return formaDa({
		larghezza: innerWidth,
		altezza: innerHeight,
		corpo: parseFloat(getComputedStyle(root).fontSize),
		query: {
			telefono: matchMedia(QUERY.telefono).matches,
			bassa: matchMedia(QUERY.bassa).matches,
			compatta: matchMedia(QUERY.compatta).matches,
			media: matchMedia(QUERY.media).matches,
			basso: matchMedia(QUERY.basso).matches,
			corta: matchMedia(QUERY.corta).matches
		}
	});
}

/** La forma stretta di adesso, letta dalla radice (chi disegna legge questo, non la media query). */
export const stretta = (root: HTMLElement = document.documentElement): boolean =>
	root.hasAttribute('data-stretta');

/** La finestra piccola di adesso (≤ 64 rem veri), letta dalla radice. */
export const media = (root: HTMLElement = document.documentElement): boolean =>
	root.hasAttribute('data-media');

/** Il nome dell'evento che parte sulla finestra quando la forma stretta cambia. */
export const EVENTO_FORMA = 'forma';
export type EventoForma = CustomEvent<{ stretta: boolean }>;

/**
 * Mette gli attributi e li tiene giusti. Ritorna la funzione che smette di guardare (gli attributi restano: sono la
 * forma della finestra anche senza chi la guarda).
 */
export function guardaLaRadice(root: HTMLElement = document.documentElement): () => void {
	let primo = true;
	let fotogramma = 0;
	const calcola = () => {
		const forma = misura(root);
		const prima = root.hasAttribute('data-stretta');
		for (const a of ATTRIBUTI)
			if (root.hasAttribute(a) !== forma[a]) root.toggleAttribute(a, forma[a]);
		const cambia = prima !== forma['data-stretta'];
		if (cambia && !primo) {
			root.setAttribute('data-cambia-forma', '');
			cancelAnimationFrame(fotogramma);
			fotogramma = requestAnimationFrame(() => {
				fotogramma = requestAnimationFrame(() => root.removeAttribute('data-cambia-forma'));
			});
			dispatchEvent(new CustomEvent(EVENTO_FORMA, { detail: { stretta: forma['data-stretta'] } }));
		}
		primo = false;
	};
	calcola();
	const query = Object.values(QUERY).map((q) => matchMedia(q));
	addEventListener('resize', calcola);
	for (const q of query) q.addEventListener('change', calcola);
	// la misura delle Impostazioni (e Ctrl + −) scrive data-misura e lo stile della radice
	const osserva = new MutationObserver(calcola);
	osserva.observe(root, { attributes: true, attributeFilter: ['data-misura', 'style'] });
	// la misura del testo che cambia dal browser o dal sistema non manda «resize»: un segno largo 1 rem la sente
	const segno = document.createElement('div');
	segno.setAttribute('aria-hidden', 'true');
	segno.dataset.segnoRem = '';
	segno.style.cssText =
		'position:absolute;inset-block-start:0;inset-inline-start:0;width:1rem;height:0;visibility:hidden;pointer-events:none';
	document.body.append(segno);
	const rem = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(calcola);
	rem?.observe(segno);
	return () => {
		removeEventListener('resize', calcola);
		for (const q of query) q.removeEventListener('change', calcola);
		osserva.disconnect();
		rem?.disconnect();
		segno.remove();
		cancelAnimationFrame(fotogramma);
		root.removeAttribute('data-cambia-forma');
	};
}
