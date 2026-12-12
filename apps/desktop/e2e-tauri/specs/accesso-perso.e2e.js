import { $, $$, browser, expect } from '@wdio/globals';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	BENVENUTO,
	campo,
	confermaCartella,
	itConCli,
	nuovaChat,
	perTesto,
	saltaPerCli,
	sulPath
} from '../aiuti.js';

// #200, passo 4 — sull'app VERA, con Codex vero SENZA accesso (casa di prova vuota, come `collega.e2e.js`): si sceglie
// Codex «da collegare» dal menu, si scrive, e la chat deve dire «Codex ha perso l'accesso» con «Collega Codex» in pochi
// secondi. Prima Codex riprovava da solo («Reconnecting… 2/5», «401 Unauthorized») per più di 45 secondi e la chat
// restava appesa. Nessun accesso viene fatto: la CLI risponde da sola che non ce l'ha.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) BROWSER=/bin/true REASONANCE_E2E_COLLEGA=1 pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/specs/accesso-perso.e2e.js

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/da-capo/collega');
const attiva = process.env.REASONANCE_E2E_COLLEGA === '1';

/**
 * Entrare nella chat vuole che il cancello d'avvio sia aperto, e il cancello si apre quando UN'AI è pronta. In una casa di prova vuota
 * Claude e Codex sono «da collegare» e non lo sono: chi lo è è opencode, che ha i suoi modelli gratuiti (`opencode models` li elenca senza
 * accesso; `collega.e2e.js` lo dice). Senza opencode nessuna AI è pronta, il benvenuto non si chiude e la chat non si raggiunge: non è il
 * prodotto che sbaglia (è il benvenuto di chi non ha ancora un accesso), è una prova che quell'ambiente non può fare. 07-08/12/2026: «il
 * cancello d'avvio non si è aperto in 60 s» ogni volta, perché nel contenitore c'erano solo Claude e Codex (#405). Il controllo negativo
 * (la prova con un PATH senza opencode) cade con lo stesso messaggio; con opencode passa.
 */
function serveUnAiPronta(prova) {
	if (!sulPath('opencode'))
		saltaPerCli(
			prova,
			'opencode',
			prova.test.title,
			"in una casa vuota è l'unica AI pronta, e senza un'AI pronta il cancello d'avvio non si apre"
		);
}

(attiva ? describe : describe.skip)('Accesso perso — app vera, Codex senza accesso (#200)', () => {
	it('la chat lo dice in pochi secondi e offre «Collega Codex»', async function () {
		serveUnAiPronta(this);
		// il benvenuto del primo avvio (il cancello) lo toglie `collega.e2e.js`, che gira prima nella stessa casa: qui si entra nella
		// chat come chi l'ha già visto, senza dipendere dall'ordine delle prove
		await browser.execute((k) => localStorage.setItem(k, 'si'), BENVENUTO);
		await browser.refresh();
		await campo();
		// la chat con Codex, scelto a mano dal menu della frase della home (è «da collegare»)
		const pillola = (await $$('.conversazione__dove .testata__scelta'))[1];
		await pillola.waitForClickable({ timeout: 30_000 });
		await pillola.click();
		const voce = await perTesto('#menu-ai .menu__voce b', 'Codex');
		await voce.click();
		// scelta un'AI da collegare, si apre «Collega»: la si chiude per scrivere lo stesso
		const finestra = await $('dialog[open]');
		await finestra.waitForDisplayed({ timeout: 10_000 });
		await (await $('dialog[open] button[aria-label="Chiudi"]')).click();
		await finestra.waitForDisplayed({ reverse: true, timeout: 10_000 });

		const c = await campo();
		await c.setValue('Rispondi solo: ciao');
		await (await $('button[aria-label="Invia"]')).click();
		await confermaCartella();
		const inizio = Date.now();
		await browser.waitUntil(
			async () =>
				String(await browser.execute(() => document.body.innerText)).includes(
					"Codex ha perso l'accesso"
				),
			{ timeout: 40_000, timeoutMsg: 'la chat non ha detto che Codex ha perso l’accesso in 40 s' }
		);
		const secondi = (Date.now() - inizio) / 1000;
		console.log(`accesso perso detto dopo ${secondi.toFixed(1)} s`);
		// la foto a palco aperto, finito il passaggio della domanda (la risposta arriva prima che finisca)
		await browser.pause(1500);
		mkdirSync(FOTO, { recursive: true });
		await browser.saveScreenshot(resolve(FOTO, 'vera-07-codex-accesso-perso.png'));
		expect(secondi).toBeLessThan(30);
		await expect($('//button[normalize-space(.)="Collega Codex"]')).toBeDisplayed();
	});

	itConCli(
		'agy',
		'Antigravity (#359): agy senza accesso risponde in un attimo, la chat offre «Collega Antigravity»',
		async function () {
			serveUnAiPronta(this);
			await nuovaChat();
			await campo();
			const pillola = (await $$('.conversazione__dove .testata__scelta'))[1];
			await pillola.waitForClickable({ timeout: 30_000 });
			await pillola.click();
			await (await perTesto('#menu-ai .menu__voce b', 'Antigravity')).click();
			const finestra = await $('dialog[open]');
			await finestra.waitForDisplayed({ timeout: 10_000 });
			await (await $('dialog[open] button[aria-label="Chiudi"]')).click();
			await finestra.waitForDisplayed({ reverse: true, timeout: 10_000 });

			const c = await campo();
			await c.setValue('Rispondi solo: ciao');
			// il cronometro parte dall'invio e comprende l'attesa (fino a 5 s) della finestra della cartella, che qui non
			// viene: la chat nuova nasce nel progetto aperto. agy da solo risponde in meno di un secondo.
			const inizio = Date.now();
			await (await $('button[aria-label="Invia"]')).click();
			await confermaCartella();
			await browser.waitUntil(
				async () =>
					String(await browser.execute(() => document.body.innerText)).includes(
						"Antigravity ha perso l'accesso"
					),
				{ timeout: 30_000, timeoutMsg: 'la chat non ha detto che Antigravity ha perso l’accesso' }
			);
			const secondi = (Date.now() - inizio) / 1000;
			console.log(`Antigravity: accesso perso detto dopo ${secondi.toFixed(1)} s`);
			await browser.pause(1500);
			mkdirSync(FOTO, { recursive: true });
			await browser.saveScreenshot(resolve(FOTO, 'vera-08-antigravity-accesso-perso.png'));
			expect(secondi).toBeLessThan(15);
			await expect($('//button[normalize-space(.)="Collega Antigravity"]')).toBeDisplayed();
		}
	);
});
