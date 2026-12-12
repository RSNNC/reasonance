import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	DESTINAZIONE,
	impronte,
	impronteDelPacchetto,
	versioneInstallata
} from './porta-pdfjs.mjs';

// I dati di pdf.js serviti dal bundle (`static/pdfjs/`) sono quelli del pacchetto installato: se si aggiorna pdfjs-dist e non si
// rilancia `node tools/porta-pdfjs.mjs`, o se un file è stato toccato a mano, fallisce.
const origine = JSON.parse(readFileSync(join(DESTINAZIONE, 'ORIGINE.json'), 'utf8'));

test('la copia dei dati di pdf.js è della versione installata', () => {
	assert.equal(origine.versione, versioneInstallata(), 'rilancia: node tools/porta-pdfjs.mjs');
});

test('ogni file copiato ha l’impronta scritta, e nessuno manca o è in più', () => {
	assert.deepEqual(impronte(DESTINAZIONE), origine.file);
});

test('e sono quelli del pacchetto', () => {
	assert.deepEqual(impronteDelPacchetto(), origine.file);
});
