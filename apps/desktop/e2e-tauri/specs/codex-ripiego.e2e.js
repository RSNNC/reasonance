import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	aspettaAi,
	azzeraChat,
	campo,
	chiudiImpostazioni,
	confermaCartella,
	impostazioni,
	perTesto,
	processiAppServer,
	saltaPerCli
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #421 — il ripiego: un Codex che non ha ancora `codex app-server` (un `codex` finto, primo nel PATH, che dice 0.150.0 e passa tutto
// il resto al Codex vero) lavora come prima, con un `codex exec` per messaggio, e il registro dice perché. Col finto modello, nella
// casa di prova (niente account). Gruppo suo in `senza-account.mjs` («un Codex senza app-server»), perché cambia il PATH dell'app.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 REASONANCE_E2E_CODEX_VECCHIO=<lanciato.log> \
//     PATH=<cartella del codex finto>:$PATH pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/codex-ripiego.e2e.js

const LANCIATO = process.env.REASONANCE_E2E_CODEX_VECCHIO;
const attiva =
	process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME && !!LANCIATO;

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const lanci = () =>
	existsSync(LANCIATO) ? readFileSync(LANCIATO, 'utf8').split('\n').filter(Boolean) : [];

const appServer = () => processiAppServer();

(attiva ? describe : describe.skip)('Codex senza `app-server`: il ripiego su exec (#421)', () => {
	let finto;
	before(async () => {
		finto = await avviaFinto('modello');
	});
	after(() => finto?.ferma());

	const TITOLO =
		'un Codex 0.150.0 risponde con `codex exec`, mai con l’app-server, e il registro lo dice';
	it(TITOLO, async function () {
		this.timeout(300_000);
		// il codex finto passa tutto al Codex vero: senza, non c'è niente da provare (e lo si dice)
		if (!process.env.REASONANCE_E2E_CODEX_VERO) saltaPerCli(this, 'codex', TITOLO);
		await azzeraChat();
		await campo();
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
		await (await perTesto('#menu-ai .menu__voce b', 'Codex', { timeout: 30_000 })).click();
		await aspettaAi('Codex');

		for (const [n, frase] of ['hi', 'ancora'].entries()) {
			const c = await campo();
			await c.setValue(frase);
			await (await $('button[aria-label="Invia"]')).click();
			await confermaCartella();
			await browser.waitUntil(
				async () => {
					if ((await $$('#turni .errore-scheda')).length > 0)
						throw new Error(`Codex si è fermato: ${await testo(await $('#turni .errore-scheda'))}`);
					const r = await $$('#turni > li.turno[data-risposta]');
					return (
						r.length > n &&
						(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false' &&
						(await testo(r[n])).includes('ok')
					);
				},
				{ timeout: 120_000, interval: 500, timeoutMsg: `Codex non ha risposto a «${frase}»` }
			);
			expect(appServer()).toEqual([]);
		}
		// il primo messaggio con `exec`, il secondo con `exec resume`: come prima di #421; l'app-server non si è mai lanciato
		const lanciati = lanci();
		expect(lanciati.filter((l) => /^exec --json/.test(l))).toHaveLength(1);
		expect(lanciati.filter((l) => /^exec resume /.test(l))).toHaveLength(1);
		expect(lanciati.some((l) => /app-server/.test(l))).toBe(false);

		// il registro dice che Reasonance esegue il comando di Codex a ogni messaggio, una volta, con il perché nei dettagli
		await impostazioni('Registro');
		await browser.waitUntil(
			async () =>
				/Reasonance esegue il comando di Codex a ogni messaggio/.test(
					await browser.execute(() => document.querySelector('.registro')?.textContent ?? '')
				),
			{ timeout: 10_000, timeoutMsg: 'il registro non dice il ripiego' }
		);
		const registro = await browser.execute(
			() => document.querySelector('.registro')?.textContent ?? ''
		);
		expect(registro.match(/Reasonance esegue il comando di Codex a ogni messaggio/g)).toHaveLength(
			1
		);
		expect(registro).toContain('0.150.0');
		await chiudiImpostazioni().catch(() => {});
	});
});
