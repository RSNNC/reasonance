/**
 * Una radice per gli effetti di Svelte, per le prove che non montano un componente: `Finestra.collega()` registra effetti
 * (la ricerca del server del progetto) che vivono finché c'è una schermata. Qui `ferma()` li toglie.
 */
export function inUnaRadice<T>(f: () => T): { valore: T; ferma: () => void } {
	let valore!: T;
	const ferma = $effect.root(() => {
		valore = f();
	});
	return { valore, ferma };
}
