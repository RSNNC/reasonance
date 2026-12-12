/**
 * L'annunciatore (#379, porting PIANO §2.5): ciò che il lettore di schermo deve sentire, detto da una regione viva che
 * c'è sempre. Ogni frase resta qualche secondo e poi si toglie: chi rilegge la trova una volta sola, nel testo vero. La
 * logica chiama `annuncia()` senza importare l'interfaccia; lo disegna `aspetto/Annunciatore.svelte`.
 */

/** Quanto resta una frase prima di togliersi. */
export const RESTA = 10_000;

let prossimo = 0;
export const annunci = $state<{ id: number; testo: string }[]>([]);

/** Fa dire una frase al lettore di schermo. */
export function annuncia(testo: string, resta: number = RESTA): void {
	const t = testo.trim();
	if (!t) return;
	const id = prossimo++;
	annunci.push({ id, testo: t });
	setTimeout(() => {
		const i = annunci.findIndex((a) => a.id === id);
		if (i >= 0) annunci.splice(i, 1);
	}, resta);
}
