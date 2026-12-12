#!/usr/bin/env node
/**
 * `node tools/fabbrica-documenti.mjs <cartella>` — scrive in una cartella i file di prova veri delle anteprime (#388):
 * PDF, Word, fogli (xlsx, ods), CSV, e quelli cattivi (zip bomb, voci a migliaia, documento con link `javascript:`, foglio
 * sparso, ods che ripete a miliardi, PDF di 3000 pagine). Fabbricati a mano, byte per byte (`e2e/fixtures/documenti.ts`):
 * niente LibreOffice. Servono per guardarli nell'app vera (apri la cartella in Reasonance) e per le prove.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
	curriculum,
	curriculumVecchio,
	docx,
	docxCattivo,
	movimenti,
	ods,
	odsBomba,
	pdf,
	totaliPerMese,
	xlsx,
	xlsxSparso,
	zipBomba,
	zipConVoci
} from '../apps/desktop/e2e/fixtures/documenti.ts';

const dest = resolve(process.argv[2] ?? '');
if (!process.argv[2]) {
	console.error('uso: node tools/fabbrica-documenti.mjs <cartella>');
	process.exit(2);
}
mkdirSync(dest, { recursive: true });
const scrivi = (nome, byte) => {
	writeFileSync(join(dest, nome), byte);
	console.log(`${nome} (${byte.length} byte)`);
};
scrivi('curriculum.docx', await curriculum());
scrivi('curriculum-2019.pdf', curriculumVecchio());
scrivi('movimenti-2026.csv', movimenti());
scrivi('totali-per-mese.xlsx', await totaliPerMese());
scrivi(
	'mesi.ods',
	await ods([
		{
			nome: 'Mesi',
			righe: [
				['mese', 'casa'],
				['gennaio', 720],
				['febbraio', 720]
			]
		}
	])
);
scrivi('lungo.docx', await docx({ titolo: 'Lungo', riempimento: 30000 }));
scrivi('tremila-pagine.pdf', pdf({ pagine: 3000 }));
// i cattivi
scrivi('cattivo.docx', await docxCattivo());
scrivi('bomba.docx', await zipBomba(101));
scrivi('tante-voci.docx', await zipConVoci(2100));
scrivi('sparso.xlsx', await xlsxSparso());
scrivi('bomba.ods', await odsBomba());
scrivi('finto.pdf', new TextEncoder().encode('questo non è un pdf'));
scrivi('rovinato.xlsx', new TextEncoder().encode('PK non è uno zip vero'));
scrivi(
	'grande.xlsx',
	await xlsx([
		{
			nome: 'G',
			righe: Array.from({ length: 2000 }, (_, r) =>
				Array.from({ length: 60 }, (_, c) => r * 100 + c)
			)
		}
	])
);
