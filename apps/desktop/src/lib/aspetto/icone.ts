/**
 * Le icone del design system: i `<symbol>` di `percorso/index.html`, copiati così come sono in `icone.svg` da
 * `tools/porta-design.mjs` (con la loro impronta in `ORIGINE.json`). Qui si leggono una volta, per nome.
 */
import foglio from './icone.svg?raw';

/** I nomi delle icone del percorso (`i-<nome>`); `aspetto-pezzi.test.ts` controlla che siano tutti e soli quelli del foglio. */
export const ICONE = [
	'graffetta',
	'voce',
	'invia',
	'ferma',
	'indica',
	'stacca',
	'riduci',
	'ingrandisci',
	'chiudi',
	'indietro',
	'occhio',
	'lucchetto',
	'tema',
	'impostazioni',
	'giu',
	'spunta',
	'copia',
	'leggi',
	'rifai',
	'pausa',
	'riprendi',
	'altro',
	'cartella',
	'meno',
	'piu',
	'file',
	'immagine',
	'programma',
	'albero',
	'bici',
	'nascondi-risultato',
	'browser',
	'spegni'
] as const;
export type NomeIcona = (typeof ICONE)[number];

export interface Simbolo {
	viewBox: string;
	/** Il disegno dentro il simbolo, così com'è nel foglio. */
	disegno: string;
}

/** I simboli del foglio, per nome (senza `i-`). */
export const SIMBOLI: ReadonlyMap<string, Simbolo> = new Map(
	[...foglio.matchAll(/<symbol id="i-([a-z-]+)"([^>]*)>([\s\S]*?)<\/symbol>/g)].map((m) => [
		m[1]!,
		{ viewBox: /viewBox="([^"]+)"/.exec(m[2]!)?.[1] ?? '0 0 16 16', disegno: m[3]! }
	])
);
