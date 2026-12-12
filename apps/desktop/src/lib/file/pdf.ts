/**
 * pdf.js per l'anteprima dei PDF (#388). Il WebKitGTK di Tauri non mostra un PDF da solo, e un `blob:` PDF eredita la CSP
 * della pagina (bug WebKit 272590): si disegna su una tela, pagina per pagina. Tutto in locale:
 *
 * - il codice e il suo worker (`pdf.worker.min.mjs`) vengono dal pacchetto, nel bundle: il worker è un file dello stesso
 *   indirizzo, `worker-src 'self'` (cioè `default-src 'self'`) basta, niente `blob:`;
 * - i dati che pdf.js legge da solo (CMap, caratteri standard, profilo colore, decodificatori d'immagine senza WebAssembly)
 *   stanno in `static/pdfjs/` (`tools/porta-pdfjs.mjs`);
 * - niente WebAssembly (`useWasm: false`: la CSP non ha `wasm-unsafe-eval`), niente XFA, niente script dei moduli;
 *   dalla 6 pdf.js non ha più il percorso con `eval` (`isEvalSupported` non esiste più): `tests/anteprime-pdf.test.ts` lo
 *   controlla sul worker che c'è davvero;
 * - limiti: le prime `PAGINE_MAX` pagine; una tela non supera `PIXEL_MAX` né `ALTEZZA_MAX`; un'immagine non più di
 *   `IMMAGINE_MAX` pixel; un PDF che non si apre in `TEMPO_MAX` ms si molla.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { m } from '../paraglide/messages.js';

/** Quante pagine si mostrano. */
export const PAGINE_MAX = 30;
/** Quanti pixel al massimo ha la tela di una pagina, e quanto può essere alta. */
export const PIXEL_MAX = 8_000_000;
export const ALTEZZA_MAX = 12_000;
/** Pixel di un'immagine dentro il PDF, oltre i quali pdf.js non la decodifica. */
export const IMMAGINE_MAX = 16 * 1024 * 1024;
export const TEMPO_MAX = 30_000;

type Pdfjs = typeof import('pdfjs-dist');
let caricato: Promise<Pdfjs> | undefined;
/** pdf.js si carica la prima volta che serve: non pesa sull'avvio dell'app. */
function pdfjs(): Promise<Pdfjs> {
	return (caricato ??= import('pdfjs-dist').then((m) => {
		m.GlobalWorkerOptions.workerSrc = workerUrl;
		return m;
	}));
}

export interface PdfAperto {
	/** Quante pagine ha il PDF. */
	pagine: number;
	/** Quante se ne mostrano (al massimo `PAGINE_MAX`). */
	mostrate: number;
	/** Altezza su larghezza della prima pagina, per tenere il posto delle altre. */
	proporzione: number;
	/** Disegna la pagina `n` (da 1) su una tela, larga `larghezza` pixel di schermo. */
	disegna(
		n: number,
		tela: HTMLCanvasElement,
		larghezza: number
	): { fatto: Promise<void>; annulla(): void };
	/** Il testo della pagina, per chi legge con il lettore di schermo (la tela non ha testo). */
	testo(n: number): Promise<string>;
	chiudi(): void;
}

/** Il rifiuto di pdf.js, in una frase per la persona. */
export function frase(e: unknown): string {
	const nome = (e as { name?: string })?.name ?? '';
	if (nome === 'PasswordException') return m.file_pdf_con_password();
	if (nome === 'InvalidPDFException' || nome === 'FormatError') return m.file_pdf_rovinato();
	if (nome === 'TempoScaduto') return m.file_troppo_tempo();
	return m.file_pdf_non_si_apre();
}

function dati(cartella: string): string {
	return new URL(`/pdfjs/${cartella}/`, location.href).href;
}

export async function apriPdf(byte: ArrayBuffer): Promise<PdfAperto> {
	const lib = await pdfjs();
	const compito = lib.getDocument({
		data: new Uint8Array(byte),
		cMapUrl: dati('cmaps'),
		cMapPacked: true,
		standardFontDataUrl: dati('standard_fonts'),
		iccUrl: dati('iccs'),
		wasmUrl: dati('wasm'),
		useWasm: false,
		enableXfa: false,
		maxImageSize: IMMAGINE_MAX,
		canvasMaxAreaInBytes: PIXEL_MAX * 4,
		verbosity: 0
	});
	let scaduto: ReturnType<typeof setTimeout> | undefined;
	const doc: PDFDocumentProxy = await Promise.race([
		compito.promise,
		new Promise<never>((_, no) => {
			scaduto = setTimeout(() => {
				void compito.destroy();
				no(Object.assign(new Error('tempo scaduto'), { name: 'TempoScaduto' }));
			}, TEMPO_MAX);
		})
	]).finally(() => clearTimeout(scaduto));
	const prima = await doc.getPage(1);
	const v1 = prima.getViewport({ scale: 1 });
	const proporzione = v1.height / v1.width;
	prima.cleanup();
	return {
		pagine: doc.numPages,
		mostrate: Math.min(doc.numPages, PAGINE_MAX),
		proporzione,
		disegna(n, tela, larghezza) {
			let render: { cancel(): void; promise: Promise<unknown> } | undefined;
			let annullato = false;
			const fatto = (async () => {
				const pagina = await doc.getPage(n);
				if (annullato) return;
				const v = pagina.getViewport({ scale: 1 });
				const dpr = Math.min(window.devicePixelRatio || 1, 2);
				let scala = (larghezza / v.width) * dpr;
				// una pagina di misure assurde non fa una tela enorme: si rimpicciolisce
				const area = v.width * scala * (v.height * scala);
				if (area > PIXEL_MAX) scala *= Math.sqrt(PIXEL_MAX / area);
				if (v.height * scala > ALTEZZA_MAX) scala = ALTEZZA_MAX / v.height;
				const viewport = pagina.getViewport({ scale: scala });
				tela.width = Math.max(1, Math.floor(viewport.width));
				tela.height = Math.max(1, Math.floor(viewport.height));
				render = pagina.render({ canvas: tela, viewport, intent: 'display' });
				try {
					await render.promise;
				} finally {
					pagina.cleanup();
				}
			})().catch((e: unknown) => {
				if ((e as { name?: string })?.name === 'RenderingCancelledException') return;
				throw e;
			});
			return {
				fatto,
				annulla() {
					annullato = true;
					render?.cancel();
				}
			};
		},
		async testo(n) {
			const pagina = await doc.getPage(n);
			const t = await pagina.getTextContent();
			pagina.cleanup();
			return t.items
				.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : ' ') : ''))
				.join('')
				.replace(/[ \t]+/g, ' ')
				.trim()
				.slice(0, 6000);
		},
		chiudi() {
			// chiude il documento e il suo worker
			void compito.destroy();
		}
	};
}
