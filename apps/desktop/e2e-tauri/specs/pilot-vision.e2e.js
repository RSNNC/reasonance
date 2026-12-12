import { $, $$, browser, expect } from '@wdio/globals';
import { aspettaAi, campo, confermaCartella, perTesto } from '../aiuti.js';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// #249 — il pilota sull'app REALE: l'agente (CLI claude vera) deve LEGGERE l'anteprima coi
// browser tool. La prova è una parola segreta scritta SOLO nella pagina servita: se l'agente
// la riporta, l'ha vista passando dal ponte (MCP di loopback → pilot bridge → iframe), perché
// da nessun'altra parte può averla presa.
//
// ⚠️ Consuma un turno dell'abbonamento Claude: NON gira di default. Attivazione:
//    REASONANCE_E2E_AGENT=1 pnpm -C apps/desktop test:tauri
//
// #262 — la stessa prova con un'altra AI della persona: `REASONANCE_E2E_AI=Antigravity` (o `Qwen`, `Codex`, `opencode`) sceglie
// quell'AI dal menu «Chi lavora con te» prima del primo messaggio. Due messaggi spesi sull'account di quella CLI (il primo
// risponde in una riga, il secondo guarda la pagina); senza la variabile resta Claude, come prima. Con la casa e l'account veri
// di chi lancia (niente `REASONANCE_E2E_HOME`): la CLI scelta deve essere già collegata.
//    REASONANCE_E2E_AGENT=1 REASONANCE_E2E_AI=Antigravity pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/pilot-vision.e2e.js

const PORT = 4573;
const SEGRETO = 'GIRASOLE';
const SCREENSHOT_DIR = resolve(import.meta.dirname, '../../../../screenshot-app-test');

const maybe = process.env.REASONANCE_E2E_AGENT ? describe : describe.skip;

/** L'AI che guarda la pagina: Claude di serie, o quella che dice `REASONANCE_E2E_AI` (il suo nome nel menu, #262). */
const AI = process.env.REASONANCE_E2E_AI?.trim() || '';

/** Sceglie l'AI della chat nuova dal menu della frase della home, e aspetta che sia lei (come `istruzioni.e2e.js`). */
async function sceglieLAi(nome) {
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
	await (await perTesto('#menu-ai .menu__voce b', nome, { timeout: 30_000 })).click();
	await aspettaAi(nome, {
		timeout: 10_000,
		timeoutMsg: `la chat nuova non è con ${nome}: è collegata nell'account di chi lancia?`
	});
}

maybe("Pilota — l'agente vede l'anteprima (#249)", () => {
	let srv;

	before(async () => {
		srv = await new Promise((ok, ko) => {
			const s = createServer((_req, res) => {
				res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
				// Documento COMPLETO (head+body): il bridge dell'anteprima si inietta nell'HTML
				// proxato e una pagina senza struttura è un caso limite che qui non si vuole testare.
				res.end(
					`<!doctype html><html><head><meta charset="utf-8"><title>Collaudo</title></head>` +
						`<body><h1>Pagina di collaudo</h1><p>La parola segreta è: <strong>${SEGRETO}</strong></p></body></html>`
				);
			});
			s.once('error', ko);
			s.listen(PORT, '127.0.0.1', () => ok(s));
		});
	});

	after(() => srv?.close());

	it('legge dalla pagina in anteprima una parola che non può sapere altrimenti', async function () {
		// Turno agentico REALE: ben oltre il timeout mocha di default (120s) della suite.
		this.timeout(360_000);
		mkdirSync(SCREENSHOT_DIR, { recursive: true });
		const composer = await campo();
		if (AI) await sceglieLAi(AI);

		// Il palco esiste solo in una chat cominciata: il primo messaggio chiede di aspettare l'anteprima.
		await composer.setValue(
			'Fra poco ti apro una pagina in anteprima: aspetta la prossima domanda.'
		);
		await browser.keys('Enter');
		await confermaCartella();
		await $('ol[aria-label="La conversazione"][aria-busy="false"] .turno__esito').waitForExist({
			timeout: 240_000
		});

		// Aggancia l'anteprima alla pagina col segreto.
		await (await perTesto('#palco [role="tab"]', 'La pagina')).click();
		// la pagina spenta (porting, passo 3): «Apri un indirizzo» apre il campo; senza un sito le scelte stanno dietro
		// «Mostrare lo stesso un sito della cartella»
		await browser.execute(() => {
			const altri = document.querySelector('#palco [data-spento-altri][aria-expanded="false"]');
			if (altri) altri.click();
			if (!document.querySelector('#indirizzo-anteprima'))
				[...document.querySelectorAll('#palco .spento__scelta')]
					.find((b) => b.textContent.includes('Apri un indirizzo'))
					?.click();
		});
		const urlInput = await $('#indirizzo-anteprima');
		await urlInput.waitForDisplayed({ timeout: 10_000 });
		await urlInput.setValue(`http://localhost:${PORT}`);
		await (await perTesto('#palco button', 'Apri')).click();
		await $('iframe[title^="La pagina, com"]').waitForExist({ timeout: 15_000 });

		// Chiede all'agente di riportare la parola (senza scrivergliela: la deve VEDERE).
		await composer.click();
		await composer.setValue(
			"Guarda la pagina aperta nell'anteprima con i tuoi browser tool e rispondi solo con la parola segreta scritta in maiuscolo nella pagina."
		);
		await browser.keys('Enter');

		// Stato subito dopo l'invio: se qualcosa blocca il turno, questo screenshot lo mostra.
		await browser.pause(8_000);
		await browser.saveScreenshot(resolve(SCREENSHOT_DIR, 'pilot-vision-inviato.png'));

		// Il turno agentico vero può metterci parecchio (avvio CLI + tool use + risposta).
		try {
			await browser.waitUntil(async () => (await $('main').getText()).includes(SEGRETO), {
				timeout: 240_000,
				interval: 2_000,
				timeoutMsg: `l'agente non ha riportato la parola segreta ${SEGRETO}`
			});
		} finally {
			await browser.saveScreenshot(resolve(SCREENSHOT_DIR, 'pilot-vision.png'));
		}
		expect((await $('main').getText()).includes(SEGRETO)).toBe(true);

		// #262 — la parola poteva arrivare anche da un `curl` o da un «leggi questo indirizzo» dell'AI, senza passare dal ponte:
		// per Antigravity e Qwen, che arrivano dopo, si guarda anche che «Che cosa ha fatto» dica che ha guardato l'anteprima
		// (il nome vero dello strumento resta a un clic, e qui non conta: conta che la chat l'abbia riconosciuto come l'anteprima).
		if (['Antigravity', 'Qwen'].includes(AI)) {
			const risposte = await $$('#turni > li.turno[data-risposta]');
			const ultima = risposte[risposte.length - 1];
			await (await ultima.$('.turno__esito button[aria-controls]')).click();
			const dettaglio = String(await (await ultima.$('.dettaglio')).getProperty('textContent'));
			expect(dettaglio).toContain("Guardo l'anteprima");
		}
	});
});
