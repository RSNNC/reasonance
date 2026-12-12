import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync } from 'node:fs';
import { campo, chiudiImpostazioni, impostazioni } from '../aiuti.js';

// #378 — un'AI più vecchia della versione minima della sua ricetta non si lancia, sull'app vera. Un `opencode` finto,
// primo nel PATH dell'app, dice di essere la 1.0.3 (la ricetta vuole almeno la 1.17.12, da cui esiste `--auto`) e
// annota se qualcuno lo lancia per altro che `--version`.
//
//   D=$(mktemp -d); printf '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 1.0.3; exit 0; fi\necho "$*" >> "$(dirname "$0")/lanciato.log"; exit 1\n' > $D/opencode; chmod +x $D/opencode
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 REASONANCE_E2E_VECCHIA=$D/lanciato.log PATH="$D:$PATH" \
//     pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/versione-minima.e2e.js
// (con REASONANCE_E2E_ISTRUZIONI Claude ha una chiave finta: il cancello d'avvio si apre senza account)

const VECCHIA = process.env.REASONANCE_E2E_VECCHIA;
const attiva = !!process.env.REASONANCE_E2E_HOME && !!VECCHIA;
const FRASE =
	'La versione 1.0.3 di opencode è troppo vecchia per Reasonance: serve almeno la 1.17.12.';
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

/** Il primo elemento di `selettore` il cui testo comincia con `inizio`, aspettandolo. */
async function cheComincia(selettore, inizio, { timeout = 30_000 } = {}) {
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const el of await $$(selettore))
				if ((await testo(el)).startsWith(inizio)) {
					trovato = el;
					return true;
				}
			return false;
		},
		{ timeout, timeoutMsg: `nessun «${selettore}» che comincia con «${inizio}»` }
	);
	return trovato;
}

(attiva ? describe : describe.skip)('Un’AI troppo vecchia non si lancia (#378)', () => {
	it('opencode 1.0.3: «da aggiornare» nelle Impostazioni e nel menu, e il lancio rifiuta', async function () {
		this.timeout(180_000);
		await campo();

		// le Impostazioni: la riga lo dice, con «Come si aggiorna»
		await impostazioni('La tua AI');
		const scheda = await $('dialog.impostazioni .ai-riga[data-ai="opencode"]');
		await browser.waitUntil(async () => (await scheda.getAttribute('data-stato')) === 'vecchia', {
			timeout: 30_000,
			timeoutMsg: `opencode non è «da aggiornare»: «${await testo(scheda)}»`
		});
		expect(await testo(scheda)).toContain(FRASE);
		// «Come si aggiorna» nella riga
		expect(await scheda.$('button[aria-label="Come si aggiorna opencode"]').isExisting()).toBe(
			true
		);
		await chiudiImpostazioni();

		// il menu di chi lavora con te: c'è, «da aggiornare»
		const pillola = (await $$('.conversazione__dove .testata__scelta'))[1];
		await pillola.waitForClickable({ timeout: 10_000 });
		await pillola.click();
		const voce = await cheComincia('#menu-ai button.menu__voce', 'opencode');
		expect(await testo(voce)).toContain('da aggiornare');
		await browser.keys('Escape');

		// il lancio, chiesto direttamente al lato Rust: rifiuta con la frase, e opencode non parte
		const esito = await browser.execute(async () => {
			const t = window.__TAURI_INTERNALS__;
			const canale = t.transformCallback(() => {});
			try {
				await t.invoke('agent_start', {
					sessionId: 'prova-378',
					prompt: 'ciao',
					images: [],
					documents: [],
					resume: false,
					systemPrompt: null,
					model: null,
					cwd: null,
					cli: 'opencode',
					onEvent: `__CHANNEL__:${canale}`
				});
				return 'partita';
			} catch (e) {
				return String(e);
			}
		});
		expect(esito).toBe(FRASE);
		// opencode non è stato lanciato per altro che --version
		expect(existsSync(VECCHIA) ? readFileSync(VECCHIA, 'utf8') : '').toBe('');
	});
});
