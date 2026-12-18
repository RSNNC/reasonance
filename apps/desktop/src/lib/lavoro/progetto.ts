/**
 * Il progetto aperto prima della prima domanda (#426, la casa col progetto): i conti, senza interfaccia.
 *
 * Una chat nuova che ha già la sua cartella (avvio da `reasonance .`, «Apri una cartella» nella casa, una chat nuova dentro un
 * progetto) mostra a destra il risultato del progetto, non «I tuoi progetti». Che cosa mostra dipende da che cosa c'è nella
 * cartella; qui lo si dice con valori stabili (`StatoProgetto`), perché chi decide non confronti mai il testo mostrato.
 */

/**
 * Che cosa c'è da mostrare del progetto:
 * - `cerca`: la ricerca del server e della pagina non è ancora finita, non si sa;
 * - `sito`: c'è una pagina in vista (un sito acceso, o la cartella servita);
 * - `avviabile`: nessun sito, ma il progetto si avvia (c'è il comando);
 * - `pagina`: nessun sito, ma la cartella ha un `index.html` che si può mostrare;
 * - `vuota`: niente da mostrare: una cartella senza pagina.
 */
export type StatoProgetto = 'cerca' | 'sito' | 'avviabile' | 'pagina' | 'vuota';

export interface FattiDelProgetto {
	/** C'è una pagina in vista nell'anteprima. */
	sito: boolean;
	/** La ricerca del server e della pagina della cartella è finita. */
	cercato: boolean;
	/** Il progetto si avvia (la ricerca ha trovato il comando). */
	avviabile: boolean;
	/** La cartella ha un `index.html`. */
	conPagina: boolean;
}

/** Lo stato del progetto, dai fatti che la finestra conosce. Un sito in vista vince su tutto: c'è, non serve altro. */
export function statoDelProgetto(f: FattiDelProgetto): StatoProgetto {
	if (f.sito) return 'sito';
	if (!f.cercato) return 'cerca';
	if (f.avviabile) return 'avviabile';
	if (f.conPagina) return 'pagina';
	return 'vuota';
}

/** Gli esempi «Per cominciare» della casa: quelli di sempre, quelli sul progetto, o ancora nessuno (non si sa che cosa c'è). */
export type EsempiDellaCasa = 'generici' | 'progetto' | 'attesa';

/**
 * Quali esempi mostra la casa. Senza cartella (`null`) e con una cartella vuota restano quelli di sempre: servono a cominciare
 * da zero. Con un progetto che ha una pagina o un sito (acceso, avviabile, un `index.html`) parlano del progetto. Finché la
 * ricerca non è finita non si sa: la lista aspetta, invece di mostrarne una e cambiarla un istante dopo.
 */
export function esempiDellaCasa(stato: StatoProgetto | null): EsempiDellaCasa {
	if (stato === null) return 'generici';
	if (stato === 'cerca') return 'attesa';
	return stato === 'vuota' ? 'generici' : 'progetto';
}

/** Il file che la cartella deve avere perché «Mostra il sito della cartella» abbia una pagina da servire. */
export const PAGINA_DELLA_CARTELLA = 'index.html';

/** Fra le voci di una cartella (`files_list`) c'è la pagina? Un file, non una cartella con quel nome. */
export const haLaPagina = (voci: readonly { name: string; is_dir: boolean }[]): boolean =>
	voci.some((v) => v.name === PAGINA_DELLA_CARTELLA && !v.is_dir);
