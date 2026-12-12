#!/usr/bin/env node
/**
 * `node tools/porta-pdfjs.mjs` — porta in `apps/desktop/static/pdfjs/` i file che pdf.js legge da solo mentre disegna un PDF
 * (anteprime dei documenti, #388): i CMap (testi cinesi, giapponesi, coreani), i caratteri standard dei PDF che non
 * portano i propri, il profilo colore e i due decodificatori d'immagine **senza WebAssembly** (JPEG 2000 e JBIG2, che si
 * trovano nelle scansioni). Il codice di pdf.js e il suo worker vengono dal pacchetto, nel bundle: qui ci sono solo i dati.
 *
 * Serviti dal bundle (`/pdfjs/…`) perché tutto è in locale e la CSP dell'app è `default-src 'self'`. Il WebAssembly non si
 * usa (`useWasm: false`): la CSP non ha `'wasm-unsafe-eval'` e non vogliamo aggiungercelo per un'anteprima.
 *
 * `ORIGINE.json` scrive la versione di pdfjs-dist e l'impronta (sha256) di ogni file; `tools/porta-pdfjs.test.mjs` fallisce se
 * la copia non corrisponde più al pacchetto installato (un aggiornamento di pdfjs-dist porta con sé una nuova copia).
 */
import { createHash } from 'node:crypto';
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const RADICE = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACCHETTO = join(RADICE, 'apps/desktop/node_modules/pdfjs-dist');
export const DESTINAZIONE = join(RADICE, 'apps/desktop/static/pdfjs');

/** Che cosa si porta, relativo al pacchetto. */
export const DA_PORTARE = [
	'cmaps',
	'standard_fonts',
	'iccs',
	'wasm/jbig2_nowasm_fallback.js',
	'wasm/openjpeg_nowasm_fallback.js',
	'wasm/LICENSE_PDFJS_JBIG2',
	'wasm/LICENSE_PDFJS_OPENJPEG',
	'wasm/LICENSE_JBIG2',
	'wasm/LICENSE_OPENJPEG',
	'LICENSE'
];

function file(cartella) {
	return readdirSync(cartella, { withFileTypes: true }).flatMap((d) =>
		d.isDirectory() ? file(join(cartella, d.name)) : [join(cartella, d.name)]
	);
}

export function impronte(cartella) {
	return Object.fromEntries(
		file(cartella)
			.filter((f) => !f.endsWith('ORIGINE.json'))
			.map((f) => [
				relative(cartella, f).split('\\').join('/'),
				createHash('sha256').update(readFileSync(f)).digest('hex')
			])
			.sort(([a], [b]) => a.localeCompare(b))
	);
}

export function versioneInstallata() {
	return JSON.parse(readFileSync(join(PACCHETTO, 'package.json'), 'utf8')).version;
}

/** Le impronte che ci aspettiamo dal pacchetto installato, senza scrivere niente. */
export function impronteDelPacchetto() {
	const tmp = join(RADICE, 'apps/desktop/node_modules/.porta-pdfjs-prova');
	rmSync(tmp, { recursive: true, force: true });
	copia(tmp);
	const r = impronte(tmp);
	rmSync(tmp, { recursive: true, force: true });
	return r;
}

function copia(dest) {
	mkdirSync(dest, { recursive: true });
	for (const rel of DA_PORTARE) {
		const da = join(PACCHETTO, rel);
		if (!existsSync(da)) throw new Error(`pdfjs-dist non ha ${rel}`);
		const a = join(
			dest,
			rel.startsWith('wasm/') ? rel.slice(5) : rel === 'LICENSE' ? 'LICENSE_PDFJS' : rel
		);
		mkdirSync(dirname(a), { recursive: true });
		cpSync(da, a, { recursive: statSync(da).isDirectory() });
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	rmSync(DESTINAZIONE, { recursive: true, force: true });
	copia(DESTINAZIONE);
	const origine = {
		pacchetto: 'pdfjs-dist',
		versione: versioneInstallata(),
		file: impronte(DESTINAZIONE)
	};
	writeFileSync(join(DESTINAZIONE, 'ORIGINE.json'), JSON.stringify(origine, null, '\t') + '\n');
	console.log(
		`pdf.js ${origine.versione}: ${Object.keys(origine.file).length} file in ${relative(RADICE, DESTINAZIONE)}`
	);
}
