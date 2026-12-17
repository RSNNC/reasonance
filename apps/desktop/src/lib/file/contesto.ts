import { getContext, setContext } from 'svelte';
import type { NelCodice } from './apri';

/**
 * La cartella del progetto per i file nominati nelle risposte (#376): la mette la conversazione, la usano il testo delle
 * risposte (i link) e la scheda «fatto» (pillole e miniature), senza passarla di componente in componente.
 */
export interface Progetto {
	/** La cartella della chat (assoluta); assente finché la chat non ne ha una, o fuori dall'app desktop. */
	readonly base: string | undefined;
	/** Apre nel Codice un file della cartella (percorso relativo) alla riga. */
	nelCodice: NelCodice;
	/** Apre nell'anteprima un sito di questo computer (`http://localhost:8765/`), toccato in una risposta (#425). */
	nelSito?: (indirizzo: string) => void;
}

const CHIAVE = Symbol('progetto');

export function mettiProgetto(p: Progetto): void {
	setContext(CHIAVE, p);
}

export function progetto(): Progetto | undefined {
	return getContext<Progetto | undefined>(CHIAVE);
}
