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
 * - `documenti`: nessuna pagina né sito, ma la cartella è fatta di documenti (Word, PDF, fogli, presentazioni): a destra si apre «La
 *   cartella», non una pagina che non c'è (#436, la giornata tipo dei documenti);
 * - `vuota`: niente da mostrare: una cartella senza pagina.
 */
export type StatoProgetto = 'cerca' | 'sito' | 'avviabile' | 'pagina' | 'documenti' | 'vuota';

export interface FattiDelProgetto {
	/** C'è una pagina in vista nell'anteprima. */
	sito: boolean;
	/** La ricerca del server e della pagina della cartella è finita. */
	cercato: boolean;
	/** Il progetto si avvia (la ricerca ha trovato il comando). */
	avviabile: boolean;
	/** La cartella ha un `index.html`. */
	conPagina: boolean;
	/** Quanti documenti ha la cartella, se è una cartella di documenti (`documentiDellaCartella`); 0 se non lo è. */
	documenti: number;
}

/**
 * Lo stato del progetto, dai fatti che la finestra conosce. Un sito in vista vince su tutto: c'è, non serve altro. Una cartella di
 * documenti viene dopo la pagina e il sito: se ha una pagina o si avvia, il progetto è quello (#436).
 */
export function statoDelProgetto(f: FattiDelProgetto): StatoProgetto {
	if (f.sito) return 'sito';
	if (!f.cercato) return 'cerca';
	if (f.avviabile) return 'avviabile';
	if (f.conPagina) return 'pagina';
	if (f.documenti > 0) return 'documenti';
	return 'vuota';
}

/** Gli esempi «Per cominciare» della casa: quelli di sempre, quelli sul progetto, o ancora nessuno (non si sa che cosa c'è). */
export type EsempiDellaCasa = 'generici' | 'progetto' | 'documenti' | 'attesa';

/**
 * Quali esempi mostra la casa. Senza cartella (`null`) e con una cartella vuota restano quelli di sempre: servono a cominciare
 * da zero. Con un progetto che ha una pagina o un sito (acceso, avviabile, un `index.html`) parlano del progetto; con una cartella di
 * documenti, dei documenti (riassumere, confrontare, rispondere: #436). Finché la ricerca non è finita non si sa: la lista aspetta,
 * invece di mostrarne una e cambiarla un istante dopo.
 */
export function esempiDellaCasa(stato: StatoProgetto | null): EsempiDellaCasa {
	if (stato === null) return 'generici';
	if (stato === 'cerca') return 'attesa';
	if (stato === 'documenti') return 'documenti';
	return stato === 'vuota' ? 'generici' : 'progetto';
}

/** Il file che la cartella deve avere perché «Mostra il sito della cartella» abbia una pagina da servire. */
export const PAGINA_DELLA_CARTELLA = 'index.html';

/** Fra le voci di una cartella (`files_list`) c'è la pagina? Un file, non una cartella con quel nome. */
export const haLaPagina = (voci: readonly { name: string; is_dir: boolean }[]): boolean =>
	voci.some((v) => v.name === PAGINA_DELLA_CARTELLA && !v.is_dir);

/**
 * Che cosa conta come documento (#436): ciò che una persona scrive, legge o firma con un programma d'ufficio, e che l'app guarda nelle
 * anteprime senza aprirlo (D13, #388). Word e testi formattati, PDF, fogli di calcolo, presentazioni. Non i CSV né i TSV (sono dati, e
 * per «i conti dal file della banca» ci sono gli esempi di sempre), né il testo semplice e il markdown (un `README.md` ce l'ha ogni
 * progetto di codice: non ne fa una cartella di documenti).
 */
const DOCUMENTO = /\.(docx?|odt|rtf|pdf|xlsx?|xlsm|xlsb|ods|pptx?|odp)$/i;

/** Il nome è quello di un documento? */
export const eUnDocumento = (nome: string): boolean => DOCUMENTO.test(nome);

/**
 * Una cartella di documenti (#436): nessuna pagina né sito (lo dice chi decide lo stato, `statoDelProgetto`), almeno un documento, e i
 * documenti sono almeno la metà dei file della cartella (i file nascosti e le cartelle non contano): una cartella di foto con un
 * biglietto in PDF resta una cartella di foto. Si guardano soltanto le voci della cartella, come per la pagina (`haLaPagina`).
 * `primo` è il primo documento dell'elenco (l'ordine di `files_list`: per nome), quello che «La cartella» apre.
 */
export function documentiDellaCartella(voci: readonly { name: string; is_dir: boolean }[]): {
	documenti: number;
	primo: string | null;
} {
	const file = voci.filter((v) => !v.is_dir && !v.name.startsWith('.'));
	const documenti = file.filter((v) => eUnDocumento(v.name));
	if (!documenti.length || documenti.length * 2 < file.length) return { documenti: 0, primo: null };
	return { documenti: documenti.length, primo: documenti[0]!.name };
}
