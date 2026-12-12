import { test, expect } from 'vitest';
import { pdf } from '../e2e/fixtures/documenti';
import { ALTEZZA_MAX, PAGINE_MAX, PIXEL_MAX, apriPdf, frase } from '../src/lib/file/pdf';
// il worker che si spedisce, come testo: per cercare ciò che non deve contenere
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?raw';
import principale from 'pdfjs-dist/build/pdf.min.mjs?raw';

/**
 * pdf.js per l'anteprima dei PDF (#388), nel browser vero (Chromium, con il suo worker). Che cosa si prova:
 *
 * - un PDF vero si apre e si disegna su una tela, e il testo della pagina c'è per il lettore di schermo;
 * - i limiti: le prime `PAGINE_MAX` pagine; una pagina di misure assurde non fa una tela enorme;
 * - un file rovinato si rifiuta con una frase, non con un errore di programmatore;
 * - **niente `eval`**: dalla 6 pdf.js non ha più l'opzione `isEvalSupported` (non c'è più il percorso con `new Function`):
 *   qui si controlla sul worker e sul codice che si spediscono davvero, così un aggiornamento che lo riportasse fallisce.
 */

const buffer = (b: Uint8Array): ArrayBuffer =>
	b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

function tela(): HTMLCanvasElement {
	const c = document.createElement('canvas');
	document.body.append(c);
	return c;
}
function pixelScuri(c: HTMLCanvasElement): number {
	const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
	let n = 0;
	for (let i = 0; i < d.length; i += 4) if (d[i]! < 128 && d[i + 3]! > 0) n++;
	return n;
}

test('un PDF vero: pagine, tela disegnata, testo per il lettore di schermo', async () => {
	const aperto = await apriPdf(
		buffer(
			pdf({ pagine: 3, testo: (n) => ['Curriculum di Maria', `Pagina ${n}: lingue (è già così)`] })
		)
	);
	try {
		expect(aperto.pagine).toBe(3);
		expect(aperto.mostrate).toBe(3);
		expect(aperto.proporzione).toBeCloseTo(842 / 595, 3);
		const c = tela();
		await aperto.disegna(1, c, 400).fatto;
		expect(c.width).toBeGreaterThanOrEqual(400);
		expect(c.height / c.width).toBeCloseTo(842 / 595, 1);
		expect(pixelScuri(c)).toBeGreaterThan(200); // il testo è davvero sulla tela
		const t = await aperto.testo(2);
		expect(t).toContain('Curriculum di Maria');
		expect(t).toContain('Pagina 2: lingue (è già così)');
		c.remove();
	} finally {
		aperto.chiudi();
	}
});

test('un PDF di migliaia di pagine si apre, e se ne mostrano le prime', async () => {
	const aperto = await apriPdf(buffer(pdf({ pagine: 2500 })));
	try {
		expect(aperto.pagine).toBe(2500);
		expect(aperto.mostrate).toBe(PAGINE_MAX);
	} finally {
		aperto.chiudi();
	}
});

test('una pagina di misure assurde non fa una tela enorme', async () => {
	// 14.400 × 14.400 punti è il massimo che la specifica ammette; qui anche stretta e lunghissima
	for (const [l, a] of [
		[14400, 14400],
		[100, 14400]
	] as const) {
		const aperto = await apriPdf(buffer(pdf({ pagine: 1, larghezza: l, altezza: a })));
		try {
			const c = tela();
			await aperto.disegna(1, c, 1200).fatto;
			expect(c.width * c.height, `${l}×${a}: area`).toBeLessThanOrEqual(PIXEL_MAX);
			expect(c.height, `${l}×${a}: altezza`).toBeLessThanOrEqual(ALTEZZA_MAX);
			c.remove();
		} finally {
			aperto.chiudi();
		}
	}
});

test('un file rovinato si rifiuta, e la frase lo dice in parole', async () => {
	const e = await apriPdf(buffer(new TextEncoder().encode('%PDF-1.7\nnon è un pdf\n'))).then(
		() => null,
		(x: unknown) => x
	);
	expect(e).not.toBeNull();
	expect(frase(e)).toBe('il file è rovinato, o non è un PDF che si riesce a leggere');
	expect(frase({ name: 'PasswordException' })).toBe('è protetto da una password');
	expect(frase({ name: 'TempoScaduto' })).toBe('ci mette troppo ad aprirsi');
	expect(frase(new Error('boh'))).toBe('il lettore non riesce ad aprirlo');
});

test('nel codice che si spedisce non c’è `eval` né `new Function` (niente `unsafe-eval` nella CSP)', () => {
	for (const [nome, codice] of [
		['pdf.worker.min.mjs', worker],
		['pdf.min.mjs', principale]
	] as const) {
		// `eval(` come chiamata e `new Function(` come costruttore; le parole dentro un testo non sono chiamate
		expect(codice.match(/(?<![\w.$"'])eval\s*\(/g) ?? [], `${nome}: eval(`).toEqual([]);
		expect(codice.match(/new\s+Function\s*\(/g) ?? [], `${nome}: new Function(`).toEqual([]);
	}
});
