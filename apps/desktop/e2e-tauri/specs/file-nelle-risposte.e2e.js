import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { azzeraChat, campo, chatInArchivio, confermaCartella, conClaude } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #376 — i file nominati nelle risposte si aprono, sull'app vera, con la Claude vera che parla col finto modello
// (`finto-modello.mjs`, frase-spia PROVA-FILE: niente account, niente messaggi spesi). Deciso col proprietario il
// 06/11/2026: il testo e il codice nel Codice (alla riga), le immagini in anteprima, i programmi mai, tutto il resto col
// programma del computer.
//
// Il «programma del computer» è un `xdg-open` finto, primo nel PATH dell'app, che annota che cosa gli si chiede di aprire:
// così si vede che il Word arriva al sistema e che l'eseguibile no. L'immagine la decodifica WebKitGTK davvero.
//
// Due turni: il primo («hi») fa nascere la cartella del progetto; la prova ci mette i file; il secondo (PROVA-FILE) li
// nomina, e la prova li tocca.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 PATH="<cartella con xdg-open finto>:$PATH" \
//     pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/file-nelle-risposte.e2e.js
// con REASONANCE_E2E_APRI=<cartella>/aperti.log, il registro che il finto `xdg-open` scrive accanto a sé: senza, la prova si
// salta. `e2e-tauri/senza-account.mjs` (nel giro completo) prepara tutto da sé.

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;
/** Il registro del finto `xdg-open`: lo scrive lo script, accanto a sé. */
const APRI = process.env.REASONANCE_E2E_APRI;

/** Un'immagine vera (320×200), la stessa del computer finto delle personas. */
const PNG = readFileSync(resolve(import.meta.dirname, '../../e2e/fixtures/paesaggio.png'));
const ELF = Buffer.concat([Buffer.from('\x7fELF\x02\x01\x01', 'latin1'), Buffer.alloc(64)]);

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const aperti = () => (APRI && existsSync(APRI) ? readFileSync(APRI, 'utf8') : '');

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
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

/** Un link a un file nel testo dell'ultima risposta (lo strato visivo), quando è diventato link. */
async function linkFile(nome) {
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const a of await $$('#turni > li.turno[data-risposta]:last-of-type .md a')) {
				if ((await testo(a)).includes(nome)) {
					trovato = a;
					return true;
				}
			}
			return false;
		},
		{ timeout: 15_000, timeoutMsg: `«${nome}» non è diventato un link` }
	);
	return trovato;
}

/** Il palco è aperto e dentro la finestra (chiuso resta nella pagina, spostato fuori vista). */
async function palcoInVista() {
	await browser.waitUntil(
		() =>
			browser.execute(() => {
				const p = document.querySelector('#palco');
				if (!p) return false;
				const r = p.getBoundingClientRect();
				return r.width > 200 && r.left >= 0 && r.right <= innerWidth + 1;
			}),
		{ timeout: 10_000, timeoutMsg: 'il palco non è aperto nella finestra' }
	);
}

/** Nessun avviso copre il campo della domanda: dove lo coprirebbe, gli sta sopra. */
async function avvisiNonCopronoLaDomanda() {
	await new Promise((ok) => setTimeout(ok, 400)); // l'avviso sale entrando: si misura dove si ferma
	const coperti = await browser.execute(() => {
		const d = document.querySelector('form.campo')?.getBoundingClientRect();
		if (!d?.width) return ['nessun campo della domanda'];
		return [...document.querySelectorAll('.avviso')]
			.filter((a) => {
				const r = a.getBoundingClientRect();
				return (
					r.width &&
					r.bottom > d.top + 1 &&
					r.top < d.bottom &&
					r.right > d.left &&
					r.left < d.right
				);
			})
			.map((a) => a.textContent.trim());
	});
	expect(coperti).toEqual([]);
}

/** Il testo dell'avviso che contiene `parte`. */
async function avviso(parte) {
	await browser.waitUntil(
		async () => {
			for (const a of await $$('.avviso')) if ((await testo(a)).includes(parte)) return true;
			return false;
		},
		{ timeout: 10_000, timeoutMsg: `nessun avviso «${parte}»` }
	);
}

(attiva && APRI ? describe : describe.skip)(
	'I file nominati nelle risposte si aprono, ognuno dove va (#376)',
	() => {
		let finto;
		before(async () => {
			finto = await avviaFinto('modello', {
				corpi: mkdtempSync(join(tmpdir(), 'reasonance-corpi-'))
			});
		});
		after(() => finto?.ferma());

		it('Claude: il Word al sistema, lo script alla riga nel Codice, l’immagine vista, l’eseguibile no', async function () {
			this.timeout(300_000);
			await azzeraChat();
			await campo();
			await conClaude();
			await invia('hi');
			await aspettaFine(1, 'ok');

			// i file, nella cartella del progetto appena nata
			const progetto = (await chatInArchivio())[0].projectDir;
			expect(progetto).toBeTruthy();
			writeFileSync(
				join(progetto, 'relazione.docx'),
				Buffer.from('PK\x03\x04\x14\0\0\0\x08\0', 'latin1')
			);
			writeFileSync(join(progetto, 'grafico.png'), PNG);
			writeFileSync(join(progetto, 'rigenera.sh'), '#!/bin/sh\npython3 disegna.py grafico\n');
			writeFileSync(join(progetto, 'installa.AppImage'), ELF);
			chmodSync(join(progetto, 'installa.AppImage'), 0o755);

			await invia('PROVA-FILE');
			await aspettaFine(2, 'relazione.docx');

			// il nome del file nella risposta ha l'aspetto del disegno (percorso-v1.3, `.file-nome--testo`): un link con il nome in
			// `<b>` nel carattere dei file, e il filetto puntinato che al passaggio diventa pieno. Non c'è più un `<code>` dentro
			// (#401): la prova guardava il vecchio markup, quello dell'interfaccia di base. Qui, in WebKitGTK, il filetto c'è.
			expect(
				await browser.execute(() => {
					const a = document.querySelector(
						'#turni > li.turno[data-risposta]:last-of-type .md a.file-nome--testo'
					);
					const b = a && a.querySelector('b');
					if (!b) return null;
					const s = getComputedStyle(b);
					return {
						codice: !!a.querySelector('code'),
						linea: s.textDecorationLine,
						stile: s.textDecorationStyle,
						famiglia: s.fontFamily
					};
				})
			).toMatchObject({ codice: false, linea: 'underline', stile: 'dotted' });

			// il Word: al programma del computer, e l'avviso lo dice
			await (await linkFile('relazione.docx')).click();
			await avviso('Apro relazione.docx');
			await avvisiNonCopronoLaDomanda();
			await browser.waitUntil(() => aperti().includes(join(progetto, 'relazione.docx')), {
				timeout: 10_000,
				timeoutMsg: `il Word non è arrivato al programma del computer (registro: «${aperti()}»)`
			});

			// la miniatura dell'immagine: letta dal lato Rust e decodificata da WebKitGTK
			await browser.waitUntil(
				() =>
					browser.execute(() => {
						const img = document.querySelector(
							'#turni > li.turno[data-risposta]:last-of-type .turno__immagini .miniatura img'
						);
						return !!img && img.src.startsWith('blob:') && img.complete && img.naturalWidth === 320;
					}),
				{ timeout: 15_000, timeoutMsg: 'la miniatura di grafico.png non si vede' }
			);

			// lo script: nella cartella del risultato, alla riga 2, mai al sistema
			await (await linkFile('rigenera.sh:2')).click();
			await palcoInVista();
			await browser.waitUntil(
				async () =>
					(await testo(await $('.sorgente__riga--citata'))).includes('python3 disegna.py'),
				{ timeout: 15_000, timeoutMsg: 'rigenera.sh non si è aperto alla riga 2' }
			);

			// l'eseguibile: non parte
			await (await linkFile('installa.AppImage')).click();
			await avviso('installa.AppImage è un programma');

			// fuori dal progetto: non si apre, e si dice perché
			await (await linkFile('modello.docx')).click();
			await avviso('è fuori dalla cartella del progetto');

			// l'immagine grande, nella cartella del risultato
			await (
				await $('#turni > li.turno[data-risposta]:last-of-type .turno__immagini .miniatura')
			).click();
			await palcoInVista();
			await browser.waitUntil(
				() =>
					browser.execute(() => {
						const img = document.querySelector('#vista-cartella .lettore__corpo img');
						return !!img && img.complete && img.naturalWidth === 320;
					}),
				{ timeout: 15_000, timeoutMsg: 'grafico.png non si vede nel Codice' }
			);
			await new Promise((ok) => setTimeout(ok, 600));
			await browser.saveScreenshot(
				resolve(import.meta.dirname, '../../../../screenshot-app-test/376/vera-01-immagine.png')
			);

			const registro = aperti();
			expect(registro).not.toContain('installa.AppImage');
			expect(registro).not.toContain('rigenera.sh');
			expect(registro.trim().split('\n')).toHaveLength(1);
		});
	}
);
