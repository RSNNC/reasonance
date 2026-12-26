import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { azzeraChat, campo, chatInArchivio, perTesto, conClaude, invocaApp } from '../aiuti.js';
import {
	curriculum,
	movimenti,
	ods,
	odsBomba,
	totaliPerMese,
	xlsx,
	xlsxSparso,
	docxCattivo,
	pdf,
	utf8,
	zipBomba,
	zipConVoci
} from '../../e2e/fixtures/documenti.ts';
import { avviaFinto } from '../finti.mjs';

// #388 — le anteprime di PDF e CSV sull'app vera (WebKitGTK), con la Claude vera che parla col finto modello
// (`finto-modello.mjs`: niente account, niente messaggi spesi). Il punto è ciò che Chromium non dice: pdf.js e il suo worker
// dentro WebKitGTK sotto la CSP dell'app (`default-src 'self'`, niente `blob:`, niente `unsafe-eval`, niente wasm), le tele
// disegnate davvero, e i comandi del lato Rust (`anteprima_*`) invocati dal canale vero, anche con file cattivi.
//
// Due turni: «hi» fa nascere la cartella del progetto; la prova ci mette i file e li guarda dal palco.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 PATH="<cartella con xdg-open finto>:$PATH" \
//     REASONANCE_E2E_APRI=<cartella>/aperti.log pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/anteprime.e2e.js
// `e2e-tauri/anteprime-vere.sh` (display virtuale, WebKit della radice utente) e `senza-account.mjs` preparano tutto da sé.

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;
const APRI = process.env.REASONANCE_E2E_APRI;
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/anteprime');

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const aperti = () => (APRI && existsSync(APRI) ? readFileSync(APRI, 'utf8') : '');

async function foto(nome) {
	await new Promise((ok) => setTimeout(ok, 700));
	await browser.saveScreenshot(join(FOTO, `${nome}.png`));
}

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	const crea = await perTesto('dialog[open] button', 'Crea e comincia', { timeout: 5_000 }).catch(
		() => null
	);
	if (!crea) return;
	await crea.click();
	// chi scrive subito dopo il clic scrive nel campo: chiusa la domanda del nome il fuoco torna lì (#443: cadeva sul corpo della
	// pagina e i tasti si perdevano)
	await browser.keys('e poi');
	await browser.pause(400);
	expect(
		await browser.execute(() => document.querySelector('form.campo textarea')?.value ?? null)
	).toBe('e poi');
}

async function aspettaFine(n, atteso) {
	await browser.waitUntil(
		async () => {
			const risposte = await $$('#turni > li.turno[data-risposta]');
			return (
				risposte.length >= n &&
				(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false' &&
				(await testo(risposte[n - 1])).includes(atteso)
			);
		},
		{ timeout: 120_000, interval: 500, timeoutMsg: `la risposta ${n} non contiene «${atteso}»` }
	);
}

/** «La cartella» nel palco, e il file dall'albero. */
async function apriDalPalco(nome) {
	await browser.execute(() => {
		const t = [...document.querySelectorAll('#palco [role="tab"]')].find((x) =>
			/La cartella/.test(x.textContent ?? '')
		);
		t?.click();
	});
	const voce = await $(`#palco [data-percorso="${nome}"]`);
	await voce.waitForClickable({ timeout: 15_000 });
	await voce.click();
}

/** Le violazioni della CSP, gli errori e gli avvisi della console che la pagina vede da ora in poi (WebDriver non li dà). */
async function ascoltaLaCsp() {
	await browser.execute(() => {
		window.__csp = [];
		window.__console = [];
		document.addEventListener('securitypolicyviolation', (e) =>
			window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`)
		);
		window.addEventListener('error', (e) => window.__console.push(`error: ${e.message}`));
		// i worker che la pagina crea, e se uno non parte: pdf.js, se il suo non parte, ripiega sul filo principale in silenzio
		window.__workers = [];
		const Originale = window.Worker;
		window.Worker = class extends Originale {
			constructor(url, opzioni) {
				super(url, opzioni);
				window.__workers.push(String(url));
				this.addEventListener('error', (e) =>
					window.__console.push(`worker: ${e.message ?? 'errore'}`)
				);
			}
		};
		window.addEventListener('unhandledrejection', (e) =>
			window.__console.push(`rifiuto: ${e.reason?.message ?? e.reason}`)
		);
		for (const k of ['error', 'warn']) {
			const orig = console[k].bind(console);
			console[k] = (...a) => {
				window.__console.push(`${k}: ${a.map(String).join(' ')}`.slice(0, 300));
				orig(...a);
			};
		}
	});
}
const violazioni = () => browser.execute(() => window.__csp ?? []);
const dallaConsole = () => browser.execute(() => window.__console ?? []);
/** Come stanno le pagine del PDF (per capire perché una non si disegna). */
const statoPagine = () =>
	browser.execute(() => {
		const f = document.querySelector('figure.fuori__anteprima .scorre');
		const r = f?.getBoundingClientRect();
		return {
			io: typeof IntersectionObserver,
			finestra: f ? [Math.round(r.width), Math.round(r.height), f.scrollHeight] : null,
			pagine: [...document.querySelectorAll('figure.fuori__anteprima .pagina')].map((p) => {
				const b = p.getBoundingClientRect();
				const c = p.querySelector('canvas');
				return [
					Math.round(b.top - (r?.top ?? 0)),
					Math.round(b.height),
					c?.width,
					c?.height,
					c?.dataset.disegnata ?? null
				];
			})
		};
	});

(attiva ? describe : describe.skip)('Le anteprime di PDF e CSV sull’app vera (#388)', () => {
	let finto;
	let progetto = '';
	before(async () => {
		finto = await avviaFinto('modello', {
			corpi: mkdtempSync(join(tmpdir(), 'reasonance-corpi-'))
		});
		await azzeraChat();
		await campo();
		await conClaude();
		await invia('hi');
		await aspettaFine(1, 'ok');
		progetto = (await chatInArchivio())[0].projectDir;
		if (!progetto) throw new Error('la cartella del progetto non è nata');
		mkdirSync(FOTO, { recursive: true });
		// i file, nella cartella del progetto appena nata (l'albero li legge quando si apre «La cartella»)
		writeFileSync(
			join(progetto, 'spese.csv'),
			utf8('mese;casa;spesa\ngennaio;720;402\nfebbraio;720;388\nmarzo;720;431\n')
		);
		writeFileSync(
			join(progetto, 'curriculum.pdf'),
			pdf({
				pagine: 3,
				testo: (n) => ['Curriculum di Maria Rossi', `Pagina ${n}: esperienze e lingue (è già così)`]
			})
		);
		writeFileSync(join(progetto, 'finto.pdf'), utf8('questo non è un pdf'));
		writeFileSync(join(progetto, 'curriculum.docx'), await curriculum());
		writeFileSync(join(progetto, 'cattivo.docx'), await docxCattivo());
		writeFileSync(join(progetto, 'bomba.docx'), await zipBomba(101));
		writeFileSync(join(progetto, 'tante-voci.docx'), await zipConVoci(2100));
		writeFileSync(join(progetto, 'movimenti-2026.csv'), movimenti());
		writeFileSync(join(progetto, 'totali-per-mese.xlsx'), await totaliPerMese());
		writeFileSync(
			join(progetto, 'mesi.ods'),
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
		writeFileSync(join(progetto, 'sparso.xlsx'), await xlsxSparso());
		writeFileSync(join(progetto, 'bomba.ods'), await odsBomba());
		writeFileSync(join(progetto, 'rovinato.xlsx'), utf8('PK non è uno zip vero'));
		writeFileSync(
			join(progetto, 'grande.xlsx'),
			await xlsx([
				{
					nome: 'G',
					righe: Array.from({ length: 2000 }, (_, r) =>
						Array.from({ length: 60 }, (_, c) => r * 100 + c)
					)
				}
			])
		);
	});
	after(() => finto?.ferma());

	it('un CSV: la tabella, e «Apri con il programma del computer» lo manda al sistema', async function () {
		this.timeout(120_000);
		await apriDalPalco('spese.csv');
		await browser.waitUntil(
			() =>
				browser.execute(
					() => document.querySelectorAll('figure.fuori__anteprima table tbody tr').length === 3
				),
			{ timeout: 15_000, timeoutMsg: 'la tabella del CSV non c’è' }
		);
		expect(await testo(await $('#palco .fuori p'))).toBe(
			'spese.csv si apre con il programma del computer, il foglio di calcolo: lì lo leggi e lo modifichi.'
		);
		expect(await testo(await $('figure.fuori__anteprima th:first-child'))).toBe('mese');
		await foto('vera-01-csv');
		await (await $('#palco .fuori button.comando--pieno')).click();
		await browser.waitUntil(() => aperti().includes(join(progetto, 'spese.csv')), {
			timeout: 10_000,
			timeoutMsg: `il CSV non è arrivato al programma del computer (registro: «${aperti()}»)`
		});
	});

	it('un PDF: pdf.js e il suo worker disegnano le tele dentro WebKitGTK, senza violare la CSP', async function () {
		this.timeout(120_000);
		await ascoltaLaCsp();
		await apriDalPalco('curriculum.pdf');
		await browser.waitUntil(
			() =>
				browser.execute(
					() => document.querySelectorAll('figure.fuori__anteprima .pagina').length === 3
				),
			{ timeout: 30_000, timeoutMsg: 'le pagine del PDF non ci sono' }
		);
		// la prima pagina è disegnata davvero: la tela ha dei pixel scuri (il testo)
		await browser
			.waitUntil(
				() =>
					browser.execute(() => {
						const c = document.querySelector('figure.fuori__anteprima .pagina canvas');
						if (!c || c.dataset.disegnata === undefined) return false;
						const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
						let scuri = 0;
						for (let i = 0; i < d.length; i += 4) if (d[i] < 200 && d[i + 3] > 0) scuri++;
						return scuri > 100;
					}),
				{
					timeout: 30_000,
					timeoutMsg: 'la prima pagina non è stata disegnata (worker? CSP?)'
				}
			)
			.catch(async (e) => {
				const png = await browser.execute(() =>
					document.querySelector('figure.fuori__anteprima .pagina canvas')?.toDataURL('image/png')
				);
				if (png)
					writeFileSync(
						join(FOTO, 'vera-02-pdf-tela.png'),
						Buffer.from(png.split(',')[1], 'base64')
					);
				await foto('vera-02-pdf-caduto');
				const px = await browser.execute(() => {
					const c = document.querySelector('figure.fuori__anteprima .pagina canvas');
					const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
					const m = {};
					for (let i = 0; i < d.length; i += 4) {
						const k = `${d[i]},${d[i + 1]},${d[i + 2]},${d[i + 3]}`;
						m[k] = (m[k] ?? 0) + 1;
					}
					return Object.entries(m)
						.sort((a, b) => b[1] - a[1])
						.slice(0, 6);
				});
				e.message += `\npixel: ${JSON.stringify(px)}`;
				throw new Error(
					`${e.message}\nCSP: ${JSON.stringify(await violazioni())}\npagine: ${JSON.stringify(await statoPagine())}\nconsole: ${JSON.stringify(await dallaConsole())}`
				);
			});
		// il testo per il lettore di schermo
		expect(await testo((await $$('figure.fuori__anteprima .pagina'))[0])).toContain(
			'Pagina 1: esperienze e lingue (è già così)'
		);
		// il worker è partito come worker (non è il ripiego sul filo principale)? Lo dice la lista delle risorse della pagina.
		const lavoratori = await browser.execute(() => window.__workers ?? []);
		if (!lavoratori.some((n) => /pdf\.worker/.test(n)))
			throw new Error(`il worker di pdf.js non è stato creato: ${JSON.stringify(lavoratori)}`);
		const errori = (await dallaConsole()).filter((r) => /^worker:|^error:|^rifiuto:/.test(r));
		if (errori.length) throw new Error(`errori: ${JSON.stringify(errori)}`);
		console.log(`    worker: ${lavoratori.join(', ')}`);
		const viol = await violazioni();
		if (viol.length) throw new Error(`violazioni della CSP: ${JSON.stringify(viol)}`);
		await foto('vera-02-pdf');
	});

	it('il lato Rust rifiuta i file cattivi, dal canale vero', async function () {
		this.timeout(60_000);
		let errore = '';
		try {
			await invocaApp('anteprima_pdf', { base: progetto, rel: 'finto.pdf' });
		} catch (e) {
			errore = String(e);
		}
		expect(errore).toContain('non sembra un PDF');
		errore = '';
		try {
			await invocaApp('anteprima_pdf', { base: progetto, rel: '../fuori.pdf' });
		} catch (e) {
			errore = String(e);
		}
		expect(errore).not.toBe('');
	});

	it('un documento Word: la cornice isolata si carica in WebKitGTK (la CSP dell’app non la blocca) e non esegue niente', async function () {
		this.timeout(120_000);
		await ascoltaLaCsp();
		await browser.execute(() => {
			window.__messaggi = [];
			window.addEventListener('message', (e) => {
				if (e.source !== window) window.__messaggi.push(String(e.data));
			});
		});
		await apriDalPalco('curriculum.docx');
		const cornice = await $('figure.fuori__anteprima iframe');
		await cornice.waitForExist({ timeout: 30_000, timeoutMsg: 'la cornice di Word non c’è' });
		expect(await cornice.getAttribute('sandbox')).toBe('');
		expect(await cornice.getAttribute('srcdoc')).toContain("default-src 'none'");
		// il documento dentro la cornice (WebDriver entra anche in una cornice isolata)
		await browser.switchFrame(cornice);
		await browser.waitUntil(
			async () =>
				(await browser.execute(() => document.body?.textContent ?? '')).includes('Maria Rossi'),
			{
				timeout: 20_000,
				timeoutMsg: 'il testo del documento non è nella cornice (srcdoc bloccato?)'
			}
		);
		const dentro = await browser.execute(() => ({
			testo: document.body.textContent,
			tabelle: document.querySelectorAll('table').length,
			immagini: [...document.images].map((i) => `${i.complete && i.naturalWidth > 0}`),
			link: document.querySelectorAll('a, script').length,
			fondo: getComputedStyle(document.body).backgroundColor
		}));
		await browser.switchFrame(null);
		expect(dentro.testo).toContain('Ciclofficina Rossi');
		expect(dentro.tabelle).toBe(1);
		expect(dentro.immagini).toEqual(['true']);
		expect(dentro.link).toBe(0);
		const viol = await violazioni();
		if (viol.length) throw new Error(`violazioni della CSP: ${JSON.stringify(viol)}`);
		await foto('vera-03-word');

		// il documento cattivo: il testo c'è, niente parte
		await apriDalPalco('cattivo.docx');
		const cattiva = await $('figure.fuori__anteprima iframe[title="Anteprima di cattivo.docx"]');
		await cattiva.waitForExist({ timeout: 30_000 });
		await browser.switchFrame(cattiva);
		await browser.waitUntil(
			async () =>
				(await browser.execute(() => document.body?.textContent ?? '')).includes(
					'Testo normale che deve restare.'
				),
			{ timeout: 20_000, timeoutMsg: 'il testo del documento cattivo non è nella cornice' }
		);
		const cattivo = await browser.execute(() => ({
			elementi: document.querySelectorAll('a, script, iframe, object, embed, form, svg').length,
			href: document.querySelectorAll('[href]').length
		}));
		await browser.switchFrame(null);
		expect(cattivo).toEqual({ elementi: 0, href: 0 });
		await new Promise((ok) => setTimeout(ok, 500));
		expect(await browser.execute(() => window.__messaggi)).toEqual([]);
		await foto('vera-04-word-cattivo');
	});

	it('i file cattivi: il lato Rust li rifiuta dal canale vero, e la zip bomb non si apre mai', async function () {
		this.timeout(120_000);
		const rifiuto = async (rel) => {
			try {
				await invocaApp('anteprima_word', { base: progetto, rel });
			} catch (e) {
				return String(e);
			}
			return '';
		};
		const t0 = Date.now();
		expect(await rifiuto('bomba.docx')).toContain('troppo grande');
		const ms = Date.now() - t0;
		// 101 MB di zeri: si smette di decomprimere al tetto, senza riempire la memoria né metterci un minuto
		expect(ms).toBeLessThan(20_000);
		expect(await rifiuto('tante-voci.docx')).toContain('troppe parti');
		expect(await rifiuto('finto.pdf')).toContain('di questo tipo di file non c');
		// dalla schermata: la bomba dice la frase e il programma del computer resta
		await apriDalPalco('bomba.docx');
		await browser.waitUntil(
			async () =>
				(await testo(await $('#palco [role="status"]'))).includes(
					'una volta aperto è troppo grande'
				),
			{ timeout: 20_000, timeoutMsg: 'la frase della bomba non c’è' }
		);
		expect(await $('#palco .fuori button.comando--pieno').isExisting()).toBe(true);
		await foto('vera-05-word-bomba');
	});

	it('i fogli: xlsx con due schede, ods, il CSV della banca (decimali con la virgola) e i limiti, dentro WebKitGTK', async function () {
		this.timeout(180_000);
		const tabella = () =>
			browser.execute(() => ({
				intestazione: [...document.querySelectorAll('figure.fuori__anteprima th')].map(
					(x) => x.textContent
				),
				righe: [...document.querySelectorAll('figure.fuori__anteprima tbody tr')].map((r) =>
					[...r.children].map((c) => c.textContent)
				),
				nota: document.querySelector('figure.fuori__anteprima .nota')?.textContent ?? '',
				schede: [...document.querySelectorAll('figure.fuori__anteprima [role="radio"]')].map(
					(r) => r.textContent
				)
			}));
		const aspetta = async (cond, msg) =>
			browser.waitUntil(async () => cond(await tabella()), { timeout: 30_000, timeoutMsg: msg });

		await apriDalPalco('totali-per-mese.xlsx');
		await aspetta((t) => t.righe.length === 5, 'la tabella dei mesi non c’è');
		let t = await tabella();
		expect(t.intestazione).toEqual([
			'mese',
			'casa',
			'spesa',
			'auto',
			'bollette',
			'svago',
			'salute'
		]);
		expect(t.righe[0]).toEqual(['gennaio', '720', '402', '251', '298', '96', '40']);
		expect(t.schede).toEqual(['Mesi', 'Categorie']);
		expect(await testo(await $('#palco .fuori p'))).toBe(
			'totali-per-mese.xlsx si apre con il programma del computer, il foglio di calcolo: lì lo leggi e lo modifichi.'
		);
		await foto('vera-06-xlsx');

		await apriDalPalco('mesi.ods');
		await aspetta(
			(t) => t.righe.length === 2 && t.intestazione[0] === 'mese',
			'la tabella dell’ods non c’è'
		);
		t = await tabella();
		expect(t.righe).toEqual([
			['gennaio', '720'],
			['febbraio', '720']
		]);
		await foto('vera-07-ods');

		await apriDalPalco('movimenti-2026.csv');
		await aspetta((t) => t.righe.length === 3, 'la tabella del CSV della banca non c’è');
		t = await tabella();
		expect(t.intestazione).toEqual(['data', 'descrizione', 'importo']);
		expect(t.righe[1]).toEqual(['03/01/2026', 'Stipendio', '1850,00']);

		// un foglio che dichiara una cella in XFD1048576: si legge in un attimo, senza riempire la memoria
		const t0 = Date.now();
		await apriDalPalco('sparso.xlsx');
		await aspetta((t) => t.nota.includes('1.048.576'), 'il foglio sparso non si è aperto');
		expect(Date.now() - t0).toBeLessThan(15_000);
		expect((await tabella()).nota).toContain('Mostro le prime 1 righe di 1.048.576');
		await foto('vera-08-xlsx-sparso');

		// un foglio più grande dei limiti: si mostrano le prime righe e colonne, e lo si dice
		await apriDalPalco('grande.xlsx');
		await aspetta(
			(t) => t.nota.includes('di 2000') || t.nota.includes('di 2.000'),
			'il foglio grande non si è aperto'
		);
		t = await tabella();
		expect(t.righe.length).toBe(499); // 500 righe, la prima è l'intestazione
		expect(t.intestazione.length).toBe(40);
		expect(t.nota).toContain('Mostro le prime 500 righe');
		expect(t.nota).toContain('Mostro le prime 40 colonne di 60');
		await foto('vera-09-xlsx-grande');

		// l'ods che ripete a miliardi: una tabella limitata, non un blocco
		const t1 = Date.now();
		await apriDalPalco('bomba.ods');
		await aspetta(
			(t) => t.nota.includes('1000000000') || t.nota.includes('1.000.000.000'),
			'la bomba ods non si è aperta'
		);
		expect(Date.now() - t1).toBeLessThan(15_000);
		t = await tabella();
		expect(t.righe.length).toBeLessThanOrEqual(500);

		// un foglio rovinato, dal canale vero e dalla schermata
		let errore = '';
		try {
			await invocaApp('anteprima_foglio', { base: progetto, rel: 'rovinato.xlsx' });
		} catch (e) {
			errore = String(e);
		}
		expect(errore).toContain('rovinato');
		await apriDalPalco('rovinato.xlsx');
		await browser.waitUntil(
			async () => (await testo(await $('#palco [role="status"]'))).includes('il file è rovinato'),
			{ timeout: 20_000, timeoutMsg: 'la frase del foglio rovinato non c’è' }
		);
	});
});
