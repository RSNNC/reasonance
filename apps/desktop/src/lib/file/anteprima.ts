/**
 * Le anteprime di PDF, Word, fogli e CSV nel Risultato (#388, D13, D20): si guardano soltanto, per lavorarci si apre il file
 * con il programma del computer. Che file ha un'anteprima lo dice l'estensione (il lato Rust ricontrolla tipo e misura dai
 * primi byte: `anteprime.rs`); che cosa si legge e con quali limiti lo decide il lato Rust, qui si portano i byte o le
 * tabelle alla schermata.
 */
import { invoke } from '@tauri-apps/api/core';
import { m } from '../paraglide/messages.js';

export type TipoAnteprima = 'pdf' | 'word' | 'foglio';

const PER_ESTENSIONE: Record<string, TipoAnteprima> = {
	pdf: 'pdf',
	docx: 'word',
	xlsx: 'foglio',
	xlsm: 'foglio',
	xlsb: 'foglio',
	xls: 'foglio',
	ods: 'foglio',
	csv: 'foglio',
	tsv: 'foglio'
};

const estensione = (rel: string) => rel.split('.').pop()?.toLowerCase() ?? '';

/** Il tipo di anteprima di un file, o niente se non ne ha. */
export function tipoAnteprima(rel: string): TipoAnteprima | null {
	return rel.includes('.') ? (PER_ESTENSIONE[estensione(rel)] ?? null) : null;
}

const VIDEO = new Set(['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi']);

/**
 * Quale programma del computer lo apre, nelle parole del percorso (`#curriculum-docx`: «si apre con il programma del
 * computer, il programma di scrittura»). Per i tipi che non conosciamo, niente: la frase resta com'era.
 */
export function programmaDi(rel: string): string | null {
	const t = tipoAnteprima(rel);
	if (t === 'pdf') return m.file_programma_pdf();
	if (t === 'word') return m.file_programma_word();
	if (t === 'foglio') return m.file_programma_foglio();
	return VIDEO.has(estensione(rel)) ? m.file_programma_video() : null;
}

/** Un foglio (o un CSV) come lo manda il lato Rust. */
export interface Foglio {
	nome: string;
	righe: string[][];
	righeTotali: number;
	colonneTotali: number;
}
export interface Tabelle {
	fogli: Foglio[];
	fogliTotali: number;
	formuleSenzaRisultato: number;
}

/** Le tabelle di un CSV o di un foglio. Rifiuta con la frase che dice perché non si può (troppo grande, rovinato…). */
export function tabelle(base: string, rel: string): Promise<Tabelle> {
	return invoke<Tabelle>('anteprima_foglio', { base, rel });
}

/** I byte di un PDF o di un documento Word del progetto, già controllati dal lato Rust (tipo, misura, zip). */
export function byteDelDocumento(base: string, rel: string): Promise<ArrayBuffer> {
	return invoke<ArrayBuffer>(tipoAnteprima(rel) === 'word' ? 'anteprima_word' : 'anteprima_pdf', {
		base,
		rel
	});
}

/** La frase di un rifiuto del lato Rust o di un errore di lettura. */
export const motivo = (e: unknown): string =>
	(e instanceof Error ? e.message : String(e)).replace(/^Error: /, '');
