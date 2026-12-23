import { $, $$, browser, expect } from '@wdio/globals';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	aiDellaChat,
	azzeraChat,
	campo,
	chiudiImpostazioni,
	clicca,
	confermaCartella,
	impostazioni,
	itConCli,
	log,
	perTesto
} from '../aiuti.js';

// #354 — quanto resta dell'abbonamento, sull'app VERA con le CLI VERE e gli account VERI collegati su questo computer (decisione del
// proprietario, 23/12/2026: le prove con account veri sono permesse senza chiedere). QUESTA PROVA SPENDE UN MESSAGGIO CORTISSIMO PER AI
// («rispondi solo: ok») e gira solo se lo si chiede (`REASONANCE_E2E_ACCOUNT_VERI=1`), mai dentro `pnpm collauda`.
//
// Che cosa guarda, per ogni AI, e lo scrive in `quanto-resta-vere.json`:
// - Claude (login claude.ai): dopo la prima risposta il menu «Chi lavora con te» e le Impostazioni mostrano la misura che la CLI ha detto
//   (le finestre di `unifiedWindows`: «5 ore», «Settimana», con l'ora di rinnovo);
// - Codex (login ChatGPT): la misura c'è già prima del primo messaggio (`cli_limiti`: `account/rateLimits/read`) e si aggiorna dopo un turno;
// - Lumo: non è una CLI di Reasonance (`lumo-cli` è un agente a sé, senza ricetta): c'è come fornitore a chiave (portachiavi del sistema).
//   Qui si guarda che col fornitore Lumo la misura non compaia e non resti nessun segnaposto, e che la riga che chiude la risposta non
//   dica un costo che Lumo non ha detto.
// L'avviso dell'80% e il limite raggiunto non si possono provocare con un account vero (si spenderebbe il limite): restano coi finti.
//
// Niente e-mail, id o token nelle foto e nei file: prima di ogni foto la pagina si ripulisce («account@esempio.invalid», «…»), e la foto
// riprende un riquadro (il menu, la misura), mai le Impostazioni intere. Le foto e il file con ciò che si è visto vanno FUORI dalla repo,
// nella cartella di `REASONANCE_FOTO_VERE_DIR` (senza, nessuna foto).
//
//   tools/collauda-senza-schermo.sh env REASONANCE_E2E_ACCOUNT_VERI=1 REASONANCE_FOTO_VERE_DIR=<cartella fuori dalla repo> \
//     XDG_DATA_HOME=$(mktemp -d) XDG_CACHE_HOME=$(mktemp -d) XDG_CONFIG_HOME=$(mktemp -d) \
//     pnpm -C apps/desktop exec wdio run e2e-tauri/wdio.conf.js --spec e2e-tauri/specs/quanto-resta-vere.e2e.js
// (le tre cartelle XDG tengono le preferenze dell'app di prova lontane da quelle di chi lancia; le CLI cercano l'accesso in `HOME`)

const attiva = process.env.REASONANCE_E2E_ACCOUNT_VERI === '1';
const FOTO = process.env.REASONANCE_FOTO_VERE_DIR;
const VISTO = {};

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

/** Ripulisce la pagina da e-mail, id e simili, prima di una foto o di una lettura che si scrive. */
async function ripulisci() {
	await browser.execute(() => {
		const email = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
		const lungo =
			/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[A-Za-z0-9_-]{32,}\b/g;
		const giro = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		for (let n = giro.nextNode(); n; n = giro.nextNode()) {
			const v = n.nodeValue ?? '';
			if (email.test(v) || lungo.test(v)) {
				email.lastIndex = 0;
				lungo.lastIndex = 0;
				n.nodeValue = v.replace(email, 'account@esempio.invalid').replace(lungo, '…');
			}
			email.lastIndex = 0;
			lungo.lastIndex = 0;
		}
		for (const e of document.querySelectorAll('[title], [aria-label]'))
			for (const a of ['title', 'aria-label']) {
				const v = e.getAttribute(a);
				if (v && email.test(v)) e.setAttribute(a, v.replace(email, 'account@esempio.invalid'));
				email.lastIndex = 0;
			}
	});
}
/** La foto di un riquadro, ripulita; senza cartella non si fa. Se WebKit non riesce a riprendere il riquadro, la finestra intera (ripulita lo stesso). */
async function scatta(nome, selettore) {
	if (!FOTO) return;
	mkdirSync(FOTO, { recursive: true });
	await ripulisci();
	const el = (await $$(selettore))[0];
	await el.waitForDisplayed({ timeout: 10_000 });
	await el.scrollIntoView({ block: 'center' }).catch(() => {});
	await browser.pause(400);
	try {
		await el.saveScreenshot(join(FOTO, `${nome}.png`));
	} catch {
		await browser.saveScreenshot(join(FOTO, `${nome}-finestra.png`));
	}
}
const registra = (chi, cosa) => {
	VISTO[chi] = { ...(VISTO[chi] ?? {}), ...cosa };
	if (!FOTO) return;
	mkdirSync(FOTO, { recursive: true });
	writeFileSync(join(FOTO, 'quanto-resta-vere.json'), JSON.stringify(VISTO, null, 1));
};

/** Ciò che una misura dice, finestra per finestra, nel riquadro dato (il menu, o le Impostazioni). */
async function misure(radice) {
	return browser.execute((r) => {
		const base = document.querySelector(r);
		if (!base) return null;
		const pulisci = (t) => (t ?? '').replace(/\s+/g, ' ').trim();
		return {
			quote: [...base.querySelectorAll('[data-quota]')].map((q) => ({
				finestre: [...q.querySelectorAll('.quota__finestra')].map((f) => ({
					tipo: f.getAttribute('data-tipo'),
					quando: pulisci(f.querySelector('.quota__quando')?.textContent),
					resta: pulisci(f.querySelector('.quota__resta')?.textContent),
					restaPerCento: f.getAttribute('data-resta'),
					poco: f.hasAttribute('data-poco'),
					finita: f.hasAttribute('data-finita')
				})),
				altro: pulisci(q.textContent)
			})),
			stati: [...base.querySelectorAll('.menu__stato')].map((s) => pulisci(s.textContent)),
			costi: [...base.querySelectorAll('.costo')].map((c) => pulisci(c.textContent))
		};
	}, radice);
}

async function menu() {
	const scelta = (await $$('.conversazione__dove .testata__scelta'))[1];
	await scelta.waitForClickable({ timeout: 30_000 });
	await scelta.click();
	const m = await $('#menu-ai');
	await m.waitForDisplayed({ timeout: 10_000 });
	// le righe dell'AI e il suo elenco vero dei modelli arrivano qualche secondo dopo
	await browser.pause(1500);
	return m;
}
async function chiudiIlMenu() {
	await browser.keys('Escape');
	await $('#menu-ai').waitForDisplayed({ reverse: true, timeout: 5_000 });
}
/** La chat con quell'AI (il nome come sta nel menu), come farebbe una persona. */
async function conAi(nome) {
	await browser.waitUntil(
		async () =>
			!(await browser.execute(() =>
				/^Controllo/.test(document.querySelector('form.campo [role="status"]')?.textContent ?? '')
			)),
		{ timeout: 90_000, timeoutMsg: "il controllo dell'AI della chat nuova non ha risposto in 90 s" }
	);
	if (!(await aiDellaChat()).startsWith(nome)) {
		await menu();
		const voci = await $$('#menu-ai .menu__voce b');
		let scelta;
		for (const v of voci) if ((await testo(v)).startsWith(nome)) scelta = v;
		if (!scelta) throw new Error(`«${nome}» non è fra le AI del menu`);
		await clicca(scelta);
	}
	await browser.waitUntil(async () => (await aiDellaChat()).startsWith(nome), {
		timeout: 15_000,
		timeoutMsg: `la chat non è con ${nome}: «${await aiDellaChat()}»`
	});
}
async function manda(frase) {
	const c = await campo();
	const prima = (await $$('#turni > li.turno[data-risposta]')).length;
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella().catch(() => {});
	await browser.waitUntil(
		async () =>
			(await log().getAttribute('aria-busy')) === 'false' &&
			(await $$('#turni > li.turno[data-risposta]')).length > prima,
		{ timeout: 180_000, interval: 1000, timeoutMsg: 'il turno non è finito' }
	);
}

/** Nessun segnaposto, nessun valore rotto: ciò che una persona non deve mai vedere in una misura. */
const sano = (t) => expect(t).not.toMatch(/undefined|NaN|null|—|Infinity|\[object/);

const PORTACHIAVI = [
	process.env.REASONANCE_WEBKIT_UTENTE &&
		join(process.env.REASONANCE_WEBKIT_UTENTE, 'usr/bin/gnome-keyring-daemon'),
	'/usr/bin/gnome-keyring-daemon'
].find((p) => p && existsSync(p));
const CHIAVE_LUMO = join(homedir(), '.config', 'lumo-cli', 'api-key.json');
const privato = process.env.REASONANCE_COLLAUDA_DENTRO === '1';

(attiva ? describe : describe.skip)(
	'Quanto resta dell’abbonamento — app vera, CLI vere, account veri (#354)',
	() => {
		// il portachiavi del sistema parte PRIMA che l'app lo cerchi (la prima volta che si apre «La tua AI»): se lo cerca e non c'è, non lo cerca
		// più («No default store has been set»); la chiave di Lumo ci va dentro dalle Impostazioni, come per una persona
		let portachiavi;
		before(async () => {
			if (PORTACHIAVI && privato) {
				portachiavi = spawn(PORTACHIAVI, ['--foreground', '--unlock', '--components=secrets'], {
					env: {
						...process.env,
						XDG_DATA_HOME: mkdtempSync(join(tmpdir(), 'reasonance-portachiavi-'))
					},
					stdio: ['pipe', 'ignore', 'ignore']
				});
				portachiavi.stdin.end('prova');
				await new Promise((r) => setTimeout(r, 1500));
			}
			await azzeraChat();
		});
		after(() => {
			portachiavi?.kill();
		});
		afterEach(async function () {
			if (this.currentTest?.state === 'failed' && FOTO) {
				mkdirSync(FOTO, { recursive: true });
				await ripulisci().catch(() => {});
				await browser.saveScreenshot(
					join(FOTO, `rosso-${this.currentTest.title.slice(0, 20).replace(/\W+/g, '-')}.png`)
				);
			}
		});

		itConCli(
			'claude',
			'Claude vero: dopo una risposta, il menu e le Impostazioni dicono la misura che la CLI ha detto',
			async function () {
				this.timeout(420_000);
				await campo();
				await conAi('Claude');
				// prima del primo messaggio: Claude non dice niente (la misura arriva con la prima risposta)
				await menu();
				const prima = await misure('#menu-ai');
				registra('claude', { primaDelPrimoMessaggio: prima });
				await scatta('claude-menu-prima', '#menu-ai');
				await chiudiIlMenu();

				await manda('rispondi solo: ok');
				expect((await $$('#turni .errore-scheda')).length).toBe(0);
				await menu();
				const dopo = await misure('#menu-ai');
				registra('claude', { dopoLaRisposta: dopo });
				await scatta('claude-menu-dopo', '#menu-ai');
				await chiudiIlMenu();
				// la chat: l'avviso c'è solo se resta poco; si registra se compare
				registra('claude', {
					avvisoNellaChat: (await $$('[data-avviso-quota]')).length,
					costoNellaRiga: (await $$('#turni .costo')).length
				});

				await impostazioni('La tua AI');
				const dentro = await misure('dialog.impostazioni');
				registra('claude', { impostazioni: dentro });
				if ((await $$('dialog.impostazioni [data-quota]')).length)
					await scatta('claude-impostazioni-misura', 'dialog.impostazioni [data-quota]');
				await chiudiImpostazioni();

				const finestre = dopo.quote.flatMap((q) => q.finestre);
				for (const f of finestre) {
					sano(f.quando);
					sano(f.resta);
					expect(f.quando).toMatch(/^(5 ore|Settimana|\d+ giorni?|\d+ ore|Settimana di )/);
					expect(f.resta).toMatch(/^(resta|non resta|restano)/);
				}
				sano(JSON.stringify(dopo));
				// il menu e le Impostazioni dicono le stesse finestre (la stessa misura), con le parole di ognuno
				const nelleImp = dentro.quote
					.flatMap((q) => q.finestre)
					.map((f) => `${f.quando}|${f.resta}`);
				for (const f of finestre) expect(nelleImp).toContain(`${f.quando}|${f.resta}`);
				// un abbonamento: mai un costo
				expect(dopo.costi.length).toBe(0);
			}
		);

		itConCli(
			'codex',
			'Codex vero: la misura c’è prima del primo messaggio e si aggiorna dopo un turno',
			async function () {
				this.timeout(420_000);
				await campo();
				await nuovaChatSeServe();
				await conAi('Codex');
				// la lettura prima di scrivere parte dopo i modelli all'avvio: si dà tempo
				await browser.pause(8000);
				await menu();
				const prima = await misure('#menu-ai');
				registra('codex', { primaDelPrimoMessaggio: prima });
				await scatta('codex-menu-prima', '#menu-ai');
				await chiudiIlMenu();

				await manda('rispondi solo: ok');
				expect((await $$('#turni .errore-scheda')).length).toBe(0);
				await menu();
				const dopo = await misure('#menu-ai');
				registra('codex', { dopoLaRisposta: dopo });
				await scatta('codex-menu-dopo', '#menu-ai');
				await chiudiIlMenu();

				await impostazioni('La tua AI');
				const dentro = await misure('dialog.impostazioni');
				registra('codex', { impostazioni: dentro });
				if ((await $$('dialog.impostazioni [data-quota]')).length)
					await scatta('codex-impostazioni-misura', 'dialog.impostazioni [data-quota]');
				await chiudiImpostazioni();

				for (const m of [prima, dopo])
					for (const f of m.quote.flatMap((q) => q.finestre)) {
						sano(f.quando);
						sano(f.resta);
						expect(f.resta).toMatch(/^(resta|non resta|restano)/);
					}
				sano(JSON.stringify([prima, dopo]));
				// la misura c'è prima del primo messaggio (è il punto di Codex: la dice la CLI senza che si scriva)
				expect(prima.quote.flatMap((q) => q.finestre).length).toBeGreaterThan(0);
				expect(dopo.quote.flatMap((q) => q.finestre).length).toBeGreaterThan(0);
			}
		);

		(PORTACHIAVI && privato && existsSync(CHIAVE_LUMO) ? it : it.skip)(
			'Lumo (fornitore a chiave, non una CLI): nessuna misura, nessun segnaposto, nessun costo inventato',
			async function () {
				this.timeout(420_000);
				try {
					const chiave = JSON.parse(readFileSync(CHIAVE_LUMO, 'utf8')).key;
					await nuovaChatSeServe();
					await impostazioni('La tua AI');
					await (await perTesto('dialog.impostazioni button', 'Aggiungi una chiave')).click();
					let radio;
					await browser.waitUntil(
						async () => {
							for (const r of await $$('dialog.impostazioni .fornitori [role=radio]'))
								if ((await testo(r)).startsWith('Lumo')) radio = r;
							return !!radio;
						},
						{ timeout: 10_000, timeoutMsg: 'Lumo non è fra i fornitori' }
					);
					await radio.click();
					await (await $('#chiave-valore')).setValue(chiave);
					await (
						await perTesto('dialog.impostazioni button[type=submit]', 'Prova e salva')
					).click();
					await browser.waitUntil(
						async () => (await $$('dialog.impostazioni .imp-spunte label')).length > 0,
						{
							timeout: 60_000,
							timeoutMsg: 'nessun modello di Lumo dopo «Prova e salva»'
						}
					);
					const spunta = await $('dialog.impostazioni .imp-spunte label:first-child input');
					if (!(await spunta.getProperty('checked'))) await spunta.click();
					registra('lumo', {
						erroreNelSalvataggio: await $('#chiave-errore').isExisting()
					});
					await chiudiImpostazioni();

					await campo();
					await conAi('Lumo');
					await menu();
					const prima = await misure('#menu-ai');
					registra('lumo', { primaDelPrimoMessaggio: prima });
					await scatta('lumo-menu-prima', '#menu-ai');
					await chiudiIlMenu();
					await manda('rispondi solo: ok');
					await menu();
					const dopo = await misure('#menu-ai');
					registra('lumo', {
						dopoLaRisposta: dopo,
						schedeDErrore: (await $$('#turni .errore-scheda')).length,
						costoNellaRiga: (await $$('#turni .costo')).length,
						avvisoNellaChat: (await $$('[data-avviso-quota]')).length
					});
					await scatta('lumo-menu-dopo', '#menu-ai');
					await chiudiIlMenu();
					await scatta('lumo-risposta', '#turni');
					// nessuna misura per Lumo, e nessun segnaposto al posto suo
					expect(dopo.quote.flatMap((q) => q.finestre).length).toBe(0);
					sano(JSON.stringify([prima, dopo]));
				} catch (e) {
					// perché la chiave non si salva: il messaggio dell'app (non contiene la chiave)
					const el = await $('#chiave-errore');
					registra('lumo', { errore: (await el.isExisting()) ? await testo(el) : null });
					throw e;
				}
			}
		);
	}
);

/** Una chat nuova (la prova di prima ha lasciato la sua): così l'AI si sceglie da capo. */
async function nuovaChatSeServe() {
	if ((await $$('#turni > li.turno')).length === 0) return;
	await azzeraChat();
	await campo();
}
