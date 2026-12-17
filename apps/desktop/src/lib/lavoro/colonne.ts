/**
 * Le colonne (#418, «la chat più grande»): quanto è larga la chat, e che cosa succede al risultato quando la persona lo
 * nasconde. La logica, senza interfaccia: i conti (i limiti, il passo, il valore che si dice al lettore di schermo, il
 * ricordo in rem) e le decisioni (un contenuto che arriva apre il risultato o accende il segno?). Come si vede e come si
 * muove sta nel design system (`componenti/colonne.css`, `percorso/colonne.js`) e in `aspetto/colonne.ts`; qui nessun
 * valore di disegno: le misure minime, i passi e i tempi arrivano dai token e li passa chi chiama.
 */

/** Le misure in px di cui serve il conto: la finestra (il corpo dell'app) e i due minimi dei token, già in px. */
export interface MisureColonne {
	/** La larghezza del corpo dell'app (conversazione + risultato). */
	finestra: number;
	/** `--conversazione-minima`: sotto questa misura la chat non va. */
	chatMinima: number;
	/** `--risultato-minimo`: sotto questa misura il risultato non va. */
	risultatoMinimo: number;
}

/** I limiti della chat: il minimo e il massimo (il massimo non scende mai sotto il minimo: finestra stretta). */
export function limitiChat({ finestra, chatMinima, risultatoMinimo }: MisureColonne): {
	min: number;
	max: number;
} {
	return { min: chatMinima, max: Math.max(chatMinima, finestra - risultatoMinimo) };
}

/** Il verso che resta quando si arriva a un limite: `'min'` (si può solo allargare), `'max'` (solo stringere) o niente. */
export type Limite = 'min' | 'max' | '';

/** La larghezza voluta, tenuta nei limiti, e se ha toccato un limite (il puntatore e il segno lo dicono). */
export function nelLimite(
	px: number,
	limiti: { min: number; max: number }
): { px: number; limite: Limite } {
	const x = Math.min(limiti.max, Math.max(limiti.min, px));
	return { px: x, limite: px <= limiti.min ? 'min' : px >= limiti.max ? 'max' : '' };
}

/** Quanta parte della finestra occupa la chat, in per cento intero (il valore del separatore per il lettore di schermo). */
export const percento = (px: number, finestra: number): number =>
	finestra > 0 ? Math.round((100 * px) / finestra) : 0;

/**
 * Il passo di una freccia: il 5% della finestra, con Maiusc il 20% (WAI-ARIA APG, «Window Splitter»; i valori sono i
 * token `--confine-passo` e `--confine-passo-lungo`, in per cento, e li passa chi chiama).
 */
export const passoTastiera = (finestra: number, percentoPasso: number): number =>
	(finestra * percentoPasso) / 100;

/** Quel che serve a decidere dove va una freccia: sinistra/destra, e se la scrittura va da destra a sinistra. */
export function spostamentoDaTasto(
	tasto: string,
	passo: number,
	{ destraSinistra = false }: { destraSinistra?: boolean } = {}
): number | null {
	if (tasto !== 'ArrowRight' && tasto !== 'ArrowLeft') return null;
	return (tasto === 'ArrowRight') !== destraSinistra ? passo : -passo;
}

// ---------- Il ricordo: la larghezza in rem (segue la misura del testo), il risultato nascosto sì/no ----------

/** Il valore che si scrive in memoria: rem con tre decimali. */
export const larghezzaInRem = (px: number, corpo: number): string =>
	(px / (corpo > 0 ? corpo : 16)).toFixed(3);

/**
 * Ciò che si legge dalla memoria: un numero di rem positivo e ragionevole, altrimenti niente (la misura di serie). I limiti
 * veri li tiene il CSS (`clamp`), anche se la finestra si stringe dopo; qui si scartano solo i valori che non sono misure.
 */
export function larghezzaRicordata(valore: string | null | undefined): number | null {
	if (valore === null || valore === undefined || valore.trim() === '') return null;
	const rem = Number(valore);
	return Number.isFinite(rem) && rem > 0 && rem <= 400 ? rem : null;
}

// ---------- Che cosa fa un contenuto che arriva ----------

/** Dove sta la persona rispetto al risultato: lo vede o l'ha nascosto, e se la finestra è la forma stretta (il telefono). */
export interface StatoRisultato {
	nascosto: boolean;
	stretta: boolean;
}

/**
 * Un contenuto nuovo per il risultato (la pagina pronta, un file cambiato) senza che la persona l'abbia chiesto:
 * - il risultato è visibile → `'apri'` (com'è sempre stato: il palco si segna aperto, dove sta accanto alla chat);
 * - il risultato è nascosto al computer → `'novita'`: **non si riapre in faccia alla persona**, si accende il segno su «La
 *   pagina» e lei lo apre quando vuole;
 * - il telefono → `'apri'` solo dove prima si apriva (il chiamante lo sa); qui `'niente'`: il risultato è già un foglio a
 *   tutto schermo a richiesta, e il segno delle novità non c'è.
 */
export function cheFaUnContenutoNuovo({
	nascosto,
	stretta
}: StatoRisultato): 'apri' | 'novita' | 'niente' {
	if (stretta) return 'niente';
	return nascosto ? 'novita' : 'apri';
}
