import { $, $$, browser, expect } from '@wdio/globals';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
	aspettaAi,
	azzeraChat,
	campo,
	claudeRifiutaIlLoginFinto,
	confermaCartella,
	conClaude,
	log,
	perTesto,
	saltaPerLoginFinto
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #354 — quanto resta dell'abbonamento, sull'app VERA con le CLI vere: Claude (con un abbonamento finto nella casa di prova: il suo
// `rate_limit_event` arriva solo a chi ha il login di claude.ai) e Codex (`app-server`), che parlano col finto modello
// (`finto-modello.mjs`). Il finto manda i limiti nelle intestazioni di ogni risposta, come i fornitori veri, e li legge da un file
// (`FINTO_LIMITI`) che questa prova riscrive fra un messaggio e l'altro. Si guarda ciò che la persona vede: il menu «Chi lavora con
// te» prima e dopo la prima risposta, quanto resta e quando si rinnova, l'avviso nella chat, la riga ferma, la memoria dopo un
// riavvio della pagina. Nessun account vero, nessun messaggio speso.
//
// Che cosa NON si prova qui: la lettura di Codex prima di scrivere (`account/rateLimits/read` vuole il login ChatGPT, che il finto
// non ha: con la chiave la CLI risponde «authentication required» e l'app non mostra niente, ed è ciò che si controlla); il suo lato
// Rust lo prova `cargo test limiti_codex` con un finto app-server, e il computer finto delle personas (`limitiCodex`) la pagina.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 REASONANCE_E2E_ABBONAMENTO=1 FINTO_LIMITI=<file> \
//     pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/quanto-resta.e2e.js
// (dentro `senza-account.mjs`, `--solo quanto-resta`)

const FILE = process.env.FINTO_LIMITI;
const attiva =
	process.env.REASONANCE_E2E_ISTRUZIONI === '1' &&
	process.env.REASONANCE_E2E_ABBONAMENTO === '1' &&
	!!process.env.REASONANCE_E2E_HOME &&
	!!FILE;
const CORPI = mkdtempSync(join(tmpdir(), 'reasonance-corpi-limiti-'));
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/quanto-resta-354');

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const foto = async (nome) => {
	mkdirSync(FOTO, { recursive: true });
	await browser.saveScreenshot(join(FOTO, `app-vera-${nome}.png`));
};
const adesso = () => Math.floor(Date.now() / 1000);

/** I limiti che il finto manda con la prossima risposta di Claude: le intestazioni `anthropic-ratelimit-unified-*` come le scrive Anthropic. */
function limitiClaude({ cinqueOre, settimana }) {
	const h = {};
	if (cinqueOre) {
		h['anthropic-ratelimit-unified-5h-utilization'] = String(cinqueOre.usata);
		h['anthropic-ratelimit-unified-5h-reset'] = String(adesso() + cinqueOre.tornaTraMin * 60);
		h['anthropic-ratelimit-unified-5h-status'] = cinqueOre.stato ?? 'allowed';
	}
	if (settimana) {
		h['anthropic-ratelimit-unified-7d-utilization'] = String(settimana.usata);
		h['anthropic-ratelimit-unified-7d-reset'] = String(adesso() + settimana.tornaTraMin * 60);
		h['anthropic-ratelimit-unified-7d-status'] = settimana.stato ?? 'allowed';
	}
	const primo = cinqueOre ?? settimana;
	h['anthropic-ratelimit-unified-status'] = primo.stato ?? 'allowed';
	h['anthropic-ratelimit-unified-reset'] = String(adesso() + primo.tornaTraMin * 60);
	h['anthropic-ratelimit-unified-representative-claim'] = cinqueOre ? 'five_hour' : 'seven_day';
	h['anthropic-ratelimit-unified-overage-status'] = 'rejected';
	return { anthropic: h };
}
/** I limiti che il finto manda a Codex: le intestazioni `x-codex-*` come le scrive OpenAI. */
function limitiCodex({ breve, lunga, crediti }) {
	const h = {
		'x-codex-primary-used-percent': String(breve.usata),
		'x-codex-primary-window-minutes': String(breve.minuti),
		'x-codex-primary-reset-at': String(adesso() + breve.tornaTraMin * 60),
		'x-codex-secondary-used-percent': String(lunga.usata),
		'x-codex-secondary-window-minutes': String(lunga.minuti),
		'x-codex-secondary-reset-at': String(adesso() + lunga.tornaTraMin * 60)
	};
	if (crediti) {
		h['x-codex-credits-has-credits'] = 'true';
		h['x-codex-credits-unlimited'] = 'false';
		h['x-codex-credits-balance'] = crediti;
	}
	return { responses: h };
}
const scrivi = (limiti) => {
	mkdirSync(resolve(FILE, '..'), { recursive: true });
	writeFileSync(FILE, JSON.stringify(limiti));
};

async function menu() {
	const scelta = (await $$('.conversazione__dove .testata__scelta'))[1];
	await scelta.waitForClickable({ timeout: 15_000 });
	await scelta.click();
	const m = await $('#menu-ai');
	await m.waitForDisplayed({ timeout: 10_000 });
	return m;
}
async function chiudiIlMenu() {
	await browser.keys('Escape');
	await $('#menu-ai').waitForDisplayed({ reverse: true, timeout: 5_000 });
}
async function manda(frase) {
	const c = await campo();
	// le risposte di prima si contano PRIMA di inviare: una risposta veloce sarebbe già in conto quando si guarda
	const prima = (await $$('#turni > li.turno[data-risposta]')).length;
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella().catch(() => {});
	await browser.waitUntil(
		async () =>
			(await log().getAttribute('aria-busy')) === 'false' &&
			(await $$('#turni > li.turno[data-risposta]')).length > prima,
		{ timeout: 120_000, interval: 500, timeoutMsg: 'il turno non è finito' }
	);
}
const nelMenu = (sel) =>
	browser.execute(
		(s) =>
			[...document.querySelectorAll(`#menu-ai ${s}`)].map((e) =>
				e.textContent.replace(/\s+/g, ' ').trim()
			),
		sel
	);

(attiva ? describe : describe.skip)(
	'Quanto resta dell’abbonamento — app vera, Claude e Codex veri contro il finto modello (#354)',
	() => {
		let finto;
		// Claude Code 2.1.357 rifiuta il login finto prima di qualsiasi richiesta (archivio#438): le prove che mandano un messaggio a Claude
		// finto si saltano in chiaro (né verdi né rosse); il menu prima della prima risposta e Codex girano
		let loginFintoRifiutato = false;
		before(async () => {
			scrivi({});
			finto = await avviaFinto('modello', { corpi: CORPI });
			loginFintoRifiutato = claudeRifiutaIlLoginFinto();
			await azzeraChat();
		});
		const saltaSeClaudeFintoNonVa = (prova, titolo) => {
			if (loginFintoRifiutato)
				saltaPerLoginFinto(
					prova,
					'claude',
					titolo,
					'la Claude Code rifiuta il login claude.ai finto («OAuth session expired and could not be refreshed») prima di mandare una richiesta; le prove con Claude vero sono in quanto-resta-vere.e2e.js'
				);
		};
		after(async () => {
			await finto?.ferma();
		});
		afterEach(async function () {
			if (this.currentTest?.state === 'failed')
				await foto(`rosso-${this.currentTest.title.slice(0, 24)}`);
		});

		it('prima della prima risposta di Claude il menu è quello di sempre: niente misura, niente segnaposto', async function () {
			this.timeout(180_000);
			await campo();
			await conClaude();
			await menu();
			expect((await nelMenu('[data-quota]')).length).toBe(0);
			expect((await nelMenu('.menu__voce--ai .menu__stato'))[0]).toMatch(/^pronta · /);
			await foto('menu-prima');
			await chiudiIlMenu();
		});

		it('dopo la risposta: le due finestre, prima quella che si rinnova prima; la riga resta «pronta», e la chat dice «resta poco»', async function () {
			saltaSeClaudeFintoNonVa(
				this,
				'dopo la risposta: le due finestre, prima quella che si rinnova prima; la riga resta «pronta», e la chat dice «resta poco»'
			);
			this.timeout(240_000);
			scrivi(
				limitiClaude({
					cinqueOre: { usata: 0.82, tornaTraMin: 120, stato: 'allowed_warning' },
					settimana: { usata: 0.48, tornaTraMin: 3000 }
				})
			);
			await manda('Rispondi solo: ok');
			// l'avviso nella chat: calmo, una volta, con «Apri una chat nuova»
			const avviso = await $('[data-avviso-quota]');
			await avviso.waitForDisplayed({ timeout: 15_000 });
			expect(await testo(await avviso.$('.avviso-chat__titolo'))).toBe('Resta poco con Claude');
			expect(await testo(await avviso.$('.avviso-chat__testo'))).toMatch(
				/^Per queste 5 ore resta il 18%\. Il prossimo periodo inizia .+\. Se raggiungi il limite, puoi aprire una chat nuova con un’altra AI\.$/
			);
			await foto('avviso');
			await menu();
			const finestre = await nelMenu('.quota__finestra .quota__quando');
			expect(finestre.length).toBe(2);
			expect(finestre[0]).toMatch(/^5 ore, fino /);
			expect(finestre[1]).toMatch(/^Settimana, fino /);
			expect(await nelMenu('.quota__finestra .quota__resta')).toEqual([
				'resta il 18%',
				'resta il 52%'
			]);
			expect((await nelMenu('.menu__voce--ai .menu__stato'))[0]).toMatch(/^pronta · /);
			await foto('menu-due-finestre');
			await chiudiIlMenu();
			// la stessa finestra e lo stesso rinnovo: una seconda risposta non ripete l'avviso
			await manda('Un’altra cosa: rispondi solo ok');
			expect((await $$('[data-avviso-quota]')).length).toBe(1);
		});

		it('la misura resta quando la pagina riparte (si ricorda finché la finestra non si rinnova)', async function () {
			saltaSeClaudeFintoNonVa(
				this,
				'la misura resta quando la pagina riparte (si ricorda finché la finestra non si rinnova)'
			);
			this.timeout(120_000);
			await browser.refresh();
			await campo();
			await $('.conversazione__dove').waitForDisplayed({ timeout: 30_000 });
			await menu();
			expect((await nelMenu('.quota__finestra')).length).toBeGreaterThan(0);
			await chiudiIlMenu();
		});

		it('al limite la riga non dice «pronta»: dice quando torna; la finestra finita è vuota e dice che non resta nulla', async function () {
			saltaSeClaudeFintoNonVa(
				this,
				'al limite la riga non dice «pronta»: dice quando torna; la finestra finita è vuota e dice che non resta nulla'
			);
			this.timeout(240_000);
			scrivi(
				limitiClaude({
					cinqueOre: { usata: 1, tornaTraMin: 90, stato: 'rejected' },
					settimana: { usata: 0.52, tornaTraMin: 3000 }
				})
			);
			await manda('Rispondi solo: ok');
			await menu();
			await browser.waitUntil(
				async () =>
					/^ferma fino (alle\s|all’)/.test(
						(await nelMenu('.menu__voce--ai .menu__stato'))[0] ?? ''
					),
				{
					timeout: 10_000,
					timeoutMsg: `lo stato dice «${(await nelMenu('.menu__voce--ai .menu__stato'))[0]}»`
				}
			);
			expect((await nelMenu('.menu__voce--ai .menu__stato'))[0]).toMatch(/ · il tuo abbonamento/);
			const resta = await nelMenu('.quota__finestra .quota__resta');
			expect(resta).toEqual(['non resta nulla', 'resta il 48%']);
			expect((await nelMenu('.quota__finestra .quota__quando'))[0]).toMatch(
				/^5 ore, puoi riprovare /
			);
			await foto('menu-al-limite');
			await chiudiIlMenu();
		});

		it('Codex: la lettura prima di scrivere con la chiave non dice niente e non rompe niente; dopo la prima risposta, le sue due finestre e i crediti', async function () {
			this.timeout(300_000);
			await azzeraChat();
			await campo();
			await browser.waitUntil(
				async () =>
					!(await browser.execute(() =>
						/^Controllo/.test(
							document.querySelector('form.campo [role="status"]')?.textContent ?? ''
						)
					)),
				{ timeout: 60_000 }
			);
			const scelta = (await $$('.conversazione__dove .testata__scelta'))[1];
			await scelta.waitForClickable({ timeout: 10_000 });
			await scelta.click();
			await (await perTesto('#menu-ai .menu__voce b', 'Codex', { timeout: 30_000 })).click();
			await aspettaAi('Codex', { timeout: 10_000 });
			await menu();
			// la CLI vera risponde «authentication required to read rate limits» (un'accesso con una chiave): niente misura, niente errore
			expect((await nelMenu('[data-quota]')).length).toBe(0);
			await chiudiIlMenu();
			scrivi(
				limitiCodex({
					breve: { usata: 91, minuti: 300, tornaTraMin: 100 },
					lunga: { usata: 23, minuti: 10080, tornaTraMin: 4000 },
					crediti: '120'
				})
			);
			await manda('Rispondi solo: ok');
			await menu();
			await browser.waitUntil(async () => (await nelMenu('.quota__finestra')).length === 2, {
				timeout: 10_000,
				timeoutMsg: 'Codex non ha detto le sue due finestre'
			});
			expect(await nelMenu('.quota__finestra .quota__resta')).toEqual([
				'resta il 9%',
				'resta il 77%'
			]);
			expect((await nelMenu('.quota__finestra .quota__quando'))[0]).toMatch(/^5 ore, fino /);
			expect((await nelMenu('.quota__finestra .quota__quando'))[1]).toMatch(/^Settimana, fino /);
			expect(await nelMenu('.quota__crediti')).toEqual(['Crediti dopo il limite120 crediti']);
			await foto('menu-codex');
			await chiudiIlMenu();
			// il 9% è oltre l'80%: la chat lo dice, con Codex nel titolo
			expect(await testo(await $('[data-avviso-quota] .avviso-chat__titolo'))).toBe(
				'Resta poco con Codex'
			);
		});
	}
);
