import { $, $$, browser } from '@wdio/globals';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { azzeraChat, campo, confermaCartella, conClaude } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #379 — che cosa riceve davvero un lettore di schermo dall'app vera (WebKitGTK), mentre una risposta arriva e dopo.
// Questa prova fa solo il percorso; l'ascolto e i controlli li fa `e2e-tauri/ascolto-atspi/ascolta.sh`, che la lancia
// dentro una sessione D-Bus col bus dell'accessibilità e un ascoltatore AT-SPI (gli eventi che usa Orca; Orca qui non
// parte, vuole X11 per la tastiera). Da sola, senza REASONANCE_E2E_ATSPI, si salta.

const attiva = !!process.env.REASONANCE_E2E_ATSPI && !!process.env.REASONANCE_E2E_HOME;
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
}

async function aspettaFine(n, atteso) {
	await browser.waitUntil(
		async () => {
			const r = await $$('#turni > li.turno[data-risposta]');
			return (
				r.length >= n &&
				(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false' &&
				(await testo(r[n - 1])).includes(atteso)
			);
		},
		{ timeout: 120_000, interval: 500 }
	);
}

(attiva ? describe : describe.skip)('Che cosa riceve un lettore di schermo (#379)', () => {
	let finto;
	before(async () => {
		finto = await avviaFinto('modello', {
			corpi: mkdtempSync(join(tmpdir(), 'reasonance-corpi-'))
		});
	});
	after(() => finto?.ferma());

	it('una risposta con i link, poi Maiusc+Tab fino al link della risposta', async function () {
		this.timeout(300_000);
		await azzeraChat();
		await campo();
		await conClaude();
		await invia('hi');
		await aspettaFine(1, 'ok');
		await invia('PROVA-FILE');
		await aspettaFine(2, 'relazione.docx');
		await new Promise((ok) => setTimeout(ok, 4000));
		// all'indietro dal campo (la linea del lavoro, i comandi della risposta, «Che cosa ha fatto», i file) fino al link
		// della risposta: quanti passi siano dipende dal disegno (porting, passo 5), quindi si va finché il fuoco non è
		// sul link, al più 20 volte
		await (await campo()).click();
		let sulLink = false;
		for (let i = 0; i < 20 && !sulLink; i++) {
			// i tasti di WebDriver: Maiusc \uE008, Tab \uE004
			await browser.action('key').down('\uE008').down('\uE004').up('\uE004').up('\uE008').perform();
			await new Promise((ok) => setTimeout(ok, 600));
			sulLink = await browser.execute(
				() =>
					document.activeElement?.tagName === 'A' &&
					/modello\.docx/.test(document.activeElement.textContent || '')
			);
		}
		if (!sulLink)
			throw new Error('Maiusc+Tab dal campo non arriva al link «modello.docx» della risposta');
		await new Promise((ok) => setTimeout(ok, 2000));
	});
});
