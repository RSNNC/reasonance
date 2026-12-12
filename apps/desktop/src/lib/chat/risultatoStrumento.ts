/**
 * Ciò che uno strumento restituisce all'AI, com'è giusto mostrarlo alla persona (#145): nella storia, a un clic, «Che cosa
 * è tornato». Le CLI aggiungono al risultato delle annotazioni che parlano al modello, non alla persona: «(file state is
 * current in your context — no need to Read it back)» di Claude Code dopo ogni scrittura, i blocchi `<system-reminder>`,
 * l'involucro `<tool_use_error>` degli errori. Qui si tolgono (il risultato vero resta com'è, anche nei dettagli di un
 * programmatore) e un risultato fatto di pezzi di testo diventa il testo, invece del suo JSON.
 *
 * Il messaggio salvato nella chat resta quello che ha mandato la CLI: si ripulisce solo mentre si mostra.
 */

/** Le annotazioni interne conosciute: ciascuna nasce da una CLI vera, e ha la sua prova in `risultato-strumento.test.ts`. */
const ANNOTAZIONI_INTERNE: readonly RegExp[] = [
	// Claude Code, dopo una scrittura o una modifica: un'avvertenza per il modello, in coda, fra parentesi
	/[ \t]*\((?:file state is current in your context|file unchanged since last read)[^)\n]*\)/gi,
	// i promemoria che la CLI infila nel risultato per il modello
	/\s*<system-reminder>[\s\S]*?<\/system-reminder>/gi
];
/** L'involucro degli errori di Claude Code: il messaggio dentro è per la persona, i segni attorno no. */
const INVOLUCRO_ERRORE = /<\/?tool_use_error>/gi;

/** Un risultato in testo: una stringa com'è, un elenco di pezzi di testo uniti, il resto come dati. */
function intesto(output: unknown): string {
	if (output === undefined || output === null) return '';
	if (typeof output === 'string') return output;
	if (Array.isArray(output)) {
		const pezzi = output.map((p): string | null => {
			if (typeof p === 'string') return p;
			if (p && typeof p === 'object' && (p as { type?: unknown }).type === 'text') {
				const t = (p as { text?: unknown }).text;
				return typeof t === 'string' ? t : null;
			}
			return null;
		});
		// se ogni pezzo è testo si legge come testo; altrimenti (immagini, dati) restano i dati com'erano
		if (pezzi.every((t): t is string => t !== null)) return pezzi.join('\n');
	}
	return JSON.stringify(output, null, 2);
}

/**
 * Il risultato di uno strumento da mostrare: senza le annotazioni che parlano al modello. Vuoto se non resta niente.
 * Un risultato senza annotazioni torna identico (spazi compresi).
 */
export function risultatoInParole(output: unknown): string {
	const testo = intesto(output);
	let pulito = testo;
	for (const a of ANNOTAZIONI_INTERNE) pulito = pulito.replace(a, '');
	pulito = pulito.replace(INVOLUCRO_ERRORE, '');
	return pulito === testo ? testo : pulito.trim();
}
