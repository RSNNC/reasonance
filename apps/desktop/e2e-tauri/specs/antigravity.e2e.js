import { $, $$, browser, expect } from '@wdio/globals';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	azzeraChat,
	campo,
	chatInArchivio,
	confermaCartella,
	itConCli,
	perTesto,
	aspettaAi
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #359 — Antigravity sull'app VERA, con il vero `agy`, SENZA account: nella casa di prova `wdio.conf.js` mette una
// chiave Gemini finta e l'indirizzo del finto server (`finto-gemini.mjs`), che risponde come un modello vero (testo a
// pezzi, `run_command`, `write_file`, la risposta finale). Il login vero di agy, nella casa di chi lancia, non si tocca.
// Gira solo se lo si chiede:
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ANTIGRAVITY=1 pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/specs/antigravity.e2e.js

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/359');
const attiva = process.env.REASONANCE_E2E_ANTIGRAVITY === '1' && !!process.env.REASONANCE_E2E_HOME;

async function foto(nome) {
	mkdirSync(FOTO, { recursive: true });
	await browser.saveScreenshot(resolve(FOTO, `vera-${nome}.png`));
}

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

/** Aspetta la risposta numero `n` (contando da 1), fallendo subito se l'agente si ferma con un errore. */
async function risposta(n) {
	await browser.waitUntil(
		async () => {
			if ((await $$('#turni .errore-scheda')).length > 0)
				throw new Error(`l'agente si è fermato: ${await testo(await $('#turni .errore-scheda'))}`);
			const fatte = await $$('#turni .turno__risposta .md');
			return (
				fatte.length >= n &&
				(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false'
			);
		},
		{ timeout: 90_000, interval: 500, timeoutMsg: `la risposta ${n} non è arrivata in 90 s` }
	);
	const teste = await $$('#turni .turno .dettaglio');
	const messaggi = await $$('#turni > li.turno[data-risposta]');
	return { testa: await testo(teste[n - 1]), tutto: await testo(messaggi[n - 1]) };
}

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
}

(attiva ? describe : describe.skip)(
	'Antigravity — app vera, agy vero col finto server (#359)',
	() => {
		let finto;
		before(async () => {
			finto = await avviaFinto('gemini');
		});
		after(() => finto?.ferma());

		itConCli(
			'agy',
			'una chat: il testo arriva a pezzi, gli strumenti si vedono, la seconda domanda riprende la conversazione',
			async () => {
				await azzeraChat();
				await campo();
				// la chat nuova con Antigravity, dal menu della frase della home (pronta: la chiave c'è)
				await browser.waitUntil(
					async () =>
						!/^Controllo/.test(
							String(await $('form.campo .campo__nota').getProperty('textContent')).trim()
						),
					{ timeout: 60_000, timeoutMsg: "il controllo dell'AI della chat nuova non ha risposto" }
				);
				const pillola = (await $$('.conversazione__dove .testata__scelta'))[1];
				await pillola.waitForClickable({ timeout: 10_000 });
				await pillola.click();
				await (
					await perTesto('#menu-ai .menu__voce b', 'Antigravity', { timeout: 30_000 })
				).click();
				await aspettaAi('Antigravity', {
					timeout: 10_000,
					timeoutMsg: 'la chat nuova non è con Antigravity (la chiave finta è arrivata ad agy?)'
				});

				await invia('Guarda la cartella e scrivi un file');
				await confermaCartella();
				// mentre scrive: il testo arriva a pezzi lenti (700 ms l'uno), la risposta non è ancora finita
				await browser.waitUntil(
					async () =>
						(await testo(await $('ol[aria-label="La conversazione"]'))).includes('Let me look'),
					{ timeout: 60_000, timeoutMsg: 'il primo pezzo di testo non è arrivato' }
				);
				await foto('01-mentre-scrive');
				const prima = await risposta(1);
				expect(prima.testa).toContain('Antigravity');
				expect(prima.tutto).toContain('I listed the folder and wrote nuovo.txt.');
				// #374: «Che cosa ha fatto» di agy come quello di Claude: le azioni con lo strumento vero, e il file scritto si
				// conta (la prova vera del 05/11/2026 diceva «2 azioni · 0 file»)
				const turno = await $('#turni > li.turno[data-risposta]');
				await (await turno.$('.turno__esito button[aria-controls]')).click();
				const passi = await testo(await turno.$('.dettaglio'));
				expect(passi).toMatch(/2 azioni,\s*1 file/);
				expect(passi).toContain('nuovo.txt');
				// la foto a passi aperti (l'elenco si apre in 350 ms)
				await browser.pause(600);
				await foto('02-risposta');

				// l'id della conversazione è quello di agy, salvato con la chat
				const [chat] = await chatInArchivio();
				expect(chat.modelSel).toEqual({ channel: 'cli', cli: 'antigravity', model: 'default' });
				expect(chat.sessionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);
				const id = chat.sessionId;

				await invia('Ancora una volta');
				const seconda = await risposta(2);
				expect(seconda.tutto).toContain('I listed the folder');
				// la stessa conversazione: agy l'ha ripresa con `--conversation`, l'id non cambia
				const [dopo] = await chatInArchivio();
				expect(dopo.sessionId).toBe(id);
				await foto('03-seconda');
			}
		);
	}
);
