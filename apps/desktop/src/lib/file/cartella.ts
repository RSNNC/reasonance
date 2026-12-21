/**
 * La cartella di una chat c'è ancora? (la giornata tipo, i gesti sbagliati, #426). Spostata o rinominata con l'app aperta, il
 * turno non deve partire: la CLI non si avvierebbe («No such file or directory», scambiato per il programma mancante) e il punto
 * di ripristino fallirebbe con un avviso in gergo. Il turno lo dice con una scheda sua (`CARTELLA_SPARITA`).
 */
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../transport/cli';
import { documentiDellaCartella, haLaPagina } from '../lavoro/progetto';

/** Il codice dell'errore di una chat la cui cartella non c'è più: un valore stabile, mai il testo mostrato. */
export const CARTELLA_SPARITA = 'folder_missing';

/** Il turno non è partito perché la cartella della chat non c'è più. */
export class CartellaSparita extends Error {
	constructor(readonly cartella: string) {
		super(cartella);
	}
}

/** `false` solo se il lato Rust dice che la cartella non c'è: nel dubbio (fuori da Tauri, un errore) si prova lo stesso. */
export async function cartellaCe(percorso: string): Promise<boolean> {
	if (!inTauri()) return true;
	try {
		return (await invoke<boolean>('cartella_c_e', { percorso })) !== false;
	} catch {
		return true;
	}
}

/**
 * La cartella ha una pagina da mostrare (un `index.html`)? Si guarda l'elenco della cartella, senza servirla: serve alla casa col
 * progetto (#426) per dire «La pagina è pronta» prima di accendere niente. Nel dubbio (fuori da Tauri, un errore) `false`: il
 * risultato dice che la cartella non ha una pagina, e «Mostra il sito della cartella» resta fra le scelte.
 */
export async function cartellaHaUnaPagina(percorso: string): Promise<boolean> {
	if (!inTauri()) return false;
	try {
		return haLaPagina(
			await invoke<{ name: string; is_dir: boolean }[]>('files_list', { base: percorso, rel: '' })
		);
	} catch {
		return false;
	}
}

/**
 * Che cosa c'è nella cartella del progetto, prima che sia acceso o scritto qualcosa (#426, #436): se ha una pagina e se è una cartella di
 * documenti (quanti, e qual è il primo). Un solo elenco della cartella per tutte e due le domande. Nel dubbio (fuori da Tauri, un
 * errore) niente: né pagina né documenti.
 */
export async function contenutoDellaCartella(
	percorso: string
): Promise<{ conPagina: boolean; documenti: number; primo: string | null }> {
	const niente = { conPagina: false, documenti: 0, primo: null };
	if (!inTauri()) return niente;
	try {
		const voci = await invoke<{ name: string; is_dir: boolean }[]>('files_list', {
			base: percorso,
			rel: ''
		});
		return { conPagina: haLaPagina(voci), ...documentiDellaCartella(voci) };
	} catch {
		return niente;
	}
}
