import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	campo,
	clicca,
	confermaCartella,
	apriChat,
	colonna,
	log,
	modelloNelMenu,
	nuovaChat,
	perTesto,
	sulPath
} from '../aiuti.js';

// #396 — scrivere mentre l'AI lavora, sull'app VERA con le CLI VERE e gli account VERI collegati su questo computer (il proprietario, 15/12 e 23/12/2026:
// «le prove falle con le cli vere: codex, lumo-cli, claude»; gli account di Claude Code e di Codex si usano senza chiedere). QUESTA PROVA SPENDE POCHI MESSAGGI
// BREVI PER AI (Claude col modello più piccolo, Haiku; Codex col livello più basso se il menu lo offre) e gira solo se lo si chiede
// (`REASONANCE_E2E_ACCOUNT_VERI=1`), mai dentro `pnpm collauda`.
//
// In un progetto vero (una cartella con git, aperta come `reasonance <cartella>`), a ogni AI si dà un compito lungo: cinque file, uno per volta, ognuno con la sua
// chiamata che dura qualche secondo. A metà si scrive un messaggio che cambia il piano.
//
// Claude Code:
//  1. il messaggio sta nella chat «in attesa»; l'AI lo prende nello stesso turno e lo segue (i file che restano cambiano nome, la parola in fondo c'è); un turno solo;
//  2. un secondo messaggio, ritirato, non arriva: torna nel campo e la risposta non lo conosce;
//  3. «Ferma» con un messaggio in attesa: niente parte da solo, il testo torna nel campo, con l'avviso;
//  4. «Ferma e manda ora»: il turno si chiude «Fermato» e il messaggio è il turno nuovo.
// Codex:
//  5. il messaggio entra subito («letto subito») e lo segue;
//  6. «Ferma» durante un comando e un messaggio nuovo: il comando che finisce comunque, e il suo evento tardivo, non finiscono nel turno nuovo.
// Il cambio d'AI (#345 con #396):
//  9. Claude lavora, si sceglie Codex, si scrive: il messaggio non va a Claude, resta nella chat «Parte quando Claude ha finito», e alla fine del turno risponde Codex.
//
//   tools/collauda-senza-schermo.sh env REASONANCE_E2E_ACCOUNT_VERI=1 REASONANCE_FOTO_VERE_DIR=<cartella> \
//     REASONANCE_E2E_ARGOMENTI='["<cartella-del-progetto-con-git>"]' REASONANCE_E2E_PROGETTO=<cartella-del-progetto-con-git> \
//     XDG_DATA_HOME=$(mktemp -d) XDG_CACHE_HOME=$(mktemp -d) XDG_CONFIG_HOME=$(mktemp -d) \
//     pnpm -C apps/desktop exec wdio run e2e-tauri/wdio.conf.js --spec e2e-tauri/specs/mentre-lavora-vere.e2e.js
//
// Niente e-mail, id d'account o token nelle foto: la pagina si ripulisce prima di ogni foto. Le foto vanno FUORI dalla repo (`REASONANCE_FOTO_VERE_DIR`).

const attiva = process.env.REASONANCE_E2E_ACCOUNT_VERI === '1';
const FOTO = process.env.REASONANCE_FOTO_VERE_DIR;
const PROGETTO = process.env.REASONANCE_E2E_PROGETTO;
const RISULTATI = {};

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const registra = (chi, cosa) => {
	RISULTATI[chi] = { ...(RISULTATI[chi] ?? {}), ...cosa };
	if (!FOTO) return;
	mkdirSync(FOTO, { recursive: true });
	writeFileSync(join(FOTO, 'mentre-lavora-vere.json'), JSON.stringify(RISULTATI, null, 1));
};

async function ripulisci() {
	await browser.execute(() => {
		const email = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
		const lungo =
			/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b[A-Za-z0-9_-]{32,}\b/g;
		const giro = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		for (let n = giro.nextNode(); n; n = giro.nextNode()) {
			const v = n.nodeValue ?? '';
			email.lastIndex = 0;
			lungo.lastIndex = 0;
			if (email.test(v) || lungo.test(v)) {
				email.lastIndex = 0;
				lungo.lastIndex = 0;
				n.nodeValue = v.replace(email, 'account@esempio.invalid').replace(lungo, '…');
			}
		}
	});
}
async function scatta(nome) {
	if (!FOTO) return;
	mkdirSync(FOTO, { recursive: true });
	await ripulisci();
	await browser.pause(400);
	await browser.saveScreenshot(join(FOTO, `${nome}.png`));
}

// ── i gesti, come li farebbe una persona ──
const turni = async () => (await $$('#turni > li.turno:not(.attesa)')).length;
// i messaggi nascosti (Codex, finché l'app-server non ha risposto allo steer) non si vedono: non sono un'attesa da mostrare
const SEL_ATTESA = '#turni .attesa:not(.attesa--presa):not([hidden])';
const inAttesa = () => $$(SEL_ATTESA);
const presi = () => $$('#turni .attesa--presa');
const occupata = async () => (await log().getAttribute('aria-busy')) === 'true';
const finita = () =>
	browser.waitUntil(async () => !(await occupata()), {
		timeout: 240_000,
		interval: 1000,
		timeoutMsg: 'il turno non è finito'
	});
const dalDisco = (nome) => existsSync(join(PROGETTO, nome));
const filesDiProva = () => readdirSync(PROGETTO).filter((n) => /^[ab]\d\.txt$/.test(n));
const ultimaRisposta = async () => {
	const r = await $$('#turni > li.turno[data-risposta] .turno__risposta');
	return r.length ? testo(r.at(-1)) : '';
};

/**
 * Scrive e manda: il testo arriva nel campo in un colpo (come un incolla, o una dettatura) e poi «Invia». Digitare un carattere per volta con WebDriver
 * dura secondi, e il messaggio in attesa dura poco: si perderebbe la finestra in cui lo si vede.
 */
async function scrivi(frase, { cartella = true } = {}) {
	const c = await campo();
	await browser.execute(
		(el, t) => {
			el.focus();
			el.value = t;
			el.dispatchEvent(new Event('input', { bubbles: true }));
		},
		c,
		frase
	);
	// il campo cresce con il testo (e «Ferma» che se ne va libera il suo posto): il clic va dove il bottone sta a fine movimento, non dove stava un attimo prima. Una persona
	// ci mette molto di più; qui bastano i 300 ms del movimento più un fotogramma
	await browser.pause(450);
	await (await $('button[aria-label="Invia"]')).click();
	// il primo invio di una chat nuova può chiedere il nome della cartella (5 s di attesa se non lo chiede): i messaggi scritti mentre l'AI lavora no, e non
	// possono perderli (la riga «letto subito» e l'attesa durano pochi secondi)
	if (cartella) await confermaCartella().catch(() => {});
}

/**
 * Aspetta DENTRO la pagina, ogni 20 ms, che il numero di cose che il selettore trova diventi `n` (e dice com'è andata): una richiesta WebDriver per volta
 * dura più di un attimo, e lo stato «in attesa» non resta per sempre.
 */
const aspettaConto = (selettore, n, ms) =>
	browser.execute(
		(sel, voluto, tetto) =>
			new Promise((ok) => {
				const fine = Date.now() + tetto;
				const giro = () => {
					const k = document.querySelectorAll(sel).length;
					if (k === voluto) return ok(true);
					if (Date.now() > fine) return ok(false);
					setTimeout(giro, 20);
				};
				giro();
			}),
		selettore,
		n,
		ms
	);

/**
 * Guarda dentro la pagina, ogni 20 ms, se un elemento del selettore dice `frase` (e ricorda quanti erano e che cosa dicevano allora): da prima di scrivere,
 * perché ciò che dura pochi secondi («letto subito», `--t-avviso`: 5 s) non aspetta le richieste WebDriver, e `scrivi` ne fa più d'una.
 */
const iniziaAGuardare = (selettore, frase) =>
	browser.execute(
		(sel, voluta) => {
			clearInterval(window.__guardia?.giro);
			const g = (window.__guardia = { visto: false, quanti: 0, testo: '', giro: 0 });
			g.giro = setInterval(() => {
				const el = [...document.querySelectorAll(sel)];
				const t = el.map((e) => e.textContent ?? '').join(' | ');
				if (el.length && (!g.quanti || t.includes(voluta))) {
					g.quanti = el.length;
					g.testo = t;
				}
				if (t.includes(voluta)) {
					g.visto = true;
					clearInterval(g.giro);
				}
			}, 20);
		},
		selettore,
		frase
	);
/** Ciò che `iniziaAGuardare` ha visto, aspettando fino a `ms` se non ha ancora visto la frase. */
const cheCosaHaVisto = (ms) =>
	browser.execute(
		(tetto) =>
			new Promise((ok) => {
				const fine = Date.now() + tetto;
				const giro = () => {
					const g = window.__guardia;
					if (g.visto || Date.now() > fine) {
						clearInterval(g.giro);
						return ok({ visto: g.visto, quanti: g.quanti, testo: g.testo });
					}
					setTimeout(giro, 20);
				};
				giro();
			}),
		ms
	);

const COMPITO = (cartella) =>
	`Nella cartella ${cartella} crea cinque file, uno alla volta, ciascuno con la sua chiamata separata a Bash: \`sleep 7; echo N > aN.txt\` per N da 1 a 5 (a1.txt, a2.txt, a3.txt, a4.txt, a5.txt). Non farli insieme. Quando hai finito rispondi con una sola riga di riepilogo.`;
const CAMBIO =
	'Cambio di piano: i file che restano chiamali b invece di a (b3.txt, b4.txt, b5.txt). In fondo al riepilogo scrivi anche la parola GIRAFFA.';

/** Il compito lungo parte, e si aspetta che il primo file ci sia: l'AI sta lavorando al secondo. */
async function compitoLungo() {
	await scrivi(COMPITO('del progetto'));
	await browser.waitUntil(async () => dalDisco('a1.txt'), {
		timeout: 120_000,
		interval: 500,
		timeoutMsg: 'il primo file non è comparso: l’AI non sta lavorando'
	});
	await browser.waitUntil(occupata, { timeout: 5000 });
}

async function menu() {
	const scelta = (await $$('.conversazione__dove .testata__scelta'))[1];
	await scelta.waitForClickable({ timeout: 30_000 });
	await scelta.click();
	const m = await $('#menu-ai');
	await m.waitForDisplayed({ timeout: 10_000 });
	await browser.pause(1500);
	return m;
}
const aiDellaTestata = async () =>
	testo((await $$('.conversazione__dove .testata__scelta'))[1]).then((t) =>
		t.replace(/\s*·.*$/, '')
	);
async function passaA(chiave, nome) {
	await menu();
	const riga = await $(`#menu-ai [data-ai="${chiave}"]`);
	await riga.waitForDisplayed({ timeout: 10_000 });
	await clicca(riga);
	await browser.waitUntil(async () => (await aiDellaTestata()).startsWith(nome), {
		timeout: 20_000,
		timeoutMsg: `la testata non dice ${nome}: «${await aiDellaTestata()}»`
	});
}
/** Il modello più piccolo, dal menu «Chi lavora con te» (costa meno): se il menu non lo ha, si resta con quello di serie. */
async function modelloPiccolo(ai, nome) {
	await menu();
	const voce = await modelloNelMenu(ai, nome, { timeout: 8000 }).catch(() => null);
	if (voce) await clicca(voce);
	else await browser.keys('Escape');
	await browser.pause(500);
}

function motivoDelSalto() {
	if (!sulPath('claude')) return 'manca la CLI claude sul PATH';
	if (!sulPath('codex')) return 'manca la CLI codex sul PATH';
	if (!PROGETTO || !existsSync(join(PROGETTO, '.git')))
		return 'manca REASONANCE_E2E_PROGETTO (una cartella con git, aperta come `reasonance <cartella>`)';
	return null;
}

(attiva ? describe : describe.skip)(
	'Scrivere mentre l’AI lavora — app vera, CLI vere, account veri (#396)',
	() => {
		before(async function () {
			const perche = motivoDelSalto();
			if (perche) {
				console.log(`SALTATA (${perche}): scrivere mentre l’AI lavora, app vera`);
				this.skip();
			}
			await browser.setTimeout({ script: 60_000 });
		});
		afterEach(async function () {
			if (this.currentTest?.state === 'failed' && FOTO) {
				mkdirSync(FOTO, { recursive: true });
				await ripulisci().catch(() => {});
				await browser.saveScreenshot(
					join(FOTO, `rosso-${this.currentTest.title.slice(0, 24).replace(/\W+/g, '-')}.png`)
				);
			}
		});

		// ── Claude Code ──

		it('1 · Claude: il messaggio aspetta nella chat, l’AI lo prende nello stesso turno e lo segue', async function () {
			this.timeout(480_000);
			await campo();
			await browser.waitUntil(async () => (await aiDellaTestata()).startsWith('Claude'), {
				timeout: 60_000,
				timeoutMsg: 'la chat non parte con Claude'
			});
			await modelloPiccolo('Claude', 'Haiku');
			await compitoLungo();
			const prima = await turni();
			await scrivi(CAMBIO, { cartella: false });
			// subito nella chat, «in attesa», sotto il passo, dove l'hai scritto
			if (!(await aspettaConto(SEL_ATTESA, 1, 8000)))
				throw new Error('il messaggio non è comparso «in attesa»');
			const dice = await testo((await inAttesa())[0]);
			registra('claude', { attesa: dice });
			expect(dice).toContain('in attesa');
			expect(dice).toContain('Claude lo legge appena finisce il passo in corso');
			expect(dice).toContain('Ritira');
			await scatta('01-claude-in-attesa');
			// l'AI lo legge: lo stato se ne va e il messaggio è nel turno
			if (!(await aspettaConto('#turni .attesa--presa', 1, 90_000)))
				throw new Error('Claude non ha preso il messaggio');
			// il messaggio in attesa sfuma via mentre quello preso sale: si aspetta che se ne sia andato
			if (!(await aspettaConto(SEL_ATTESA, 0, 3000)))
				throw new Error('il messaggio è ancora «in attesa» dopo la presa');
			await scatta('02-claude-preso');
			await finita();
			// un turno solo (la domanda del compito), nessun turno nuovo; un solo esito
			expect(await turni()).toBe(prima);
			const risposta = (await ultimaRisposta()).toUpperCase();
			registra('claude', { risposta: risposta.slice(0, 200), file: filesDiProva() });
			// ha seguito il cambio di piano: la parola, e i file che restano non si chiamano più a
			expect(risposta).toContain('GIRAFFA');
			expect(filesDiProva().some((n) => n.startsWith('b'))).toBe(true);
			expect(dalDisco('a5.txt')).toBe(false);
			await scatta('03-claude-fatto');
			const errori = await $$('#turni .errore-scheda');
			expect(errori.length).toBe(0);
		});

		it('2 · Claude: un secondo messaggio, ritirato, non arriva', async function () {
			this.timeout(480_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			await modelloPiccolo('Claude', 'Haiku');
			// i file di prima non contano più: nomi nuovi
			const ripartenza = filesDiProva().length;
			await scrivi(
				`Nella cartella del progetto crea tre file, uno alla volta, ciascuno con la sua chiamata separata a Bash: \`sleep 7; echo N > cN.txt\` per N da 1 a 3. Non farli insieme. Poi rispondi con una riga.`
			);
			await browser.waitUntil(async () => dalDisco('c1.txt'), { timeout: 120_000, interval: 500 });
			await scrivi('Alla fine del riepilogo scrivi la parola ZEBRA.', { cartella: false });
			if (!(await aspettaConto(SEL_ATTESA, 1, 8000)))
				throw new Error('il messaggio non è comparso «in attesa»');
			await clicca(await perTesto('#turni .attesa button', 'Ritira'));
			// torna nel campo, con il fuoco, e non è più nella chat
			await browser.waitUntil(async () => (await inAttesa()).length === 0, { timeout: 5000 });
			const c = await campo();
			expect(String(await c.getValue())).toBe('Alla fine del riepilogo scrivi la parola ZEBRA.');
			await scatta('04-claude-ritirato');
			await finita();
			const risposta = (await ultimaRisposta()).toUpperCase();
			registra('claude', { ritirato: risposta.slice(0, 160), filesPrima: ripartenza });
			expect(risposta).not.toContain('ZEBRA');
			expect((await presi()).length).toBe(0);
			expect(await turni()).toBe(1);
		});

		it('3 · Claude, «Ferma» con un messaggio in attesa: niente parte da solo, il testo torna nel campo', async function () {
			this.timeout(480_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			await modelloPiccolo('Claude', 'Haiku');
			await scrivi(
				`Nella cartella del progetto crea tre file, uno alla volta, ciascuno con la sua chiamata separata a Bash: \`sleep 7; echo N > dN.txt\` per N da 1 a 3. Non farli insieme. Poi rispondi con una riga.`
			);
			await browser.waitUntil(async () => dalDisco('d1.txt'), { timeout: 120_000, interval: 500 });
			await scrivi('Poi scrivi anche la parola LEONE.', { cartella: false });
			if (!(await aspettaConto(SEL_ATTESA, 1, 8000)))
				throw new Error('il messaggio non è comparso «in attesa»');
			await clicca(await $('.campo__riga .campo__ferma'));
			await finita();
			// il testo è tornato nel campo e l'avviso lo dice
			const c = await campo();
			expect(String(await c.getValue())).toBe('Poi scrivi anche la parola LEONE.');
			const avviso = await testo(await $('.campo__avviso[data-ritorno]'));
			registra('claude', { avvisoDopoFerma: avviso });
			expect(avviso).toBe('Hai fermato Claude. Il messaggio in attesa è tornato nel campo.');
			await scatta('05-claude-ferma-con-attesa');
			// la CLI non lo fa partire da sola: si aspetta più di quanto servirebbe
			const turniDopo = await turni();
			await browser.pause(25_000);
			expect(await turni()).toBe(turniDopo);
			expect(await occupata()).toBe(false);
			expect((await inAttesa()).length).toBe(0);
		});

		it('4 · Claude, «Ferma e manda ora»: il turno si chiude «Fermato» e il messaggio è il turno nuovo', async function () {
			this.timeout(480_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			await modelloPiccolo('Claude', 'Haiku');
			await scrivi(
				`Nella cartella del progetto crea tre file, uno alla volta, ciascuno con la sua chiamata separata a Bash: \`sleep 7; echo N > eN.txt\` per N da 1 a 3. Non farli insieme. Poi rispondi con una riga.`
			);
			await browser.waitUntil(async () => dalDisco('e1.txt'), { timeout: 120_000, interval: 500 });
			await scrivi('Lascia stare i file: rispondi solo con la parola BANANA.', { cartella: false });
			if (!(await aspettaConto(SEL_ATTESA, 1, 8000)))
				throw new Error('il messaggio non è comparso «in attesa»');
			await clicca(await perTesto('#turni .attesa button', 'Ferma e manda ora'));
			// il turno nuovo ha come domanda il messaggio, e risponde
			await browser.waitUntil(async () => (await turni()) === 2, {
				timeout: 60_000,
				timeoutMsg: 'il messaggio non è diventato un turno nuovo'
			});
			await finita();
			const esiti = await $$('#turni .turno__esito');
			const primoEsito = await testo(esiti[0]);
			registra('claude', { primoEsito, bananaRisposta: (await ultimaRisposta()).slice(0, 120) });
			expect(primoEsito).toContain('Fermato');
			expect((await ultimaRisposta()).toUpperCase()).toContain('BANANA');
			expect((await inAttesa()).length).toBe(0);
			await scatta('06-claude-ferma-e-manda-ora');
		});

		// ── Codex ──

		it('5 · Codex: il messaggio entra subito nel lavoro e lo segue', async function () {
			this.timeout(480_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			if (!(await aiDellaTestata()).startsWith('Codex')) await passaA('cli:codex', 'Codex');
			await scrivi(
				'Nella cartella del progetto crea cinque file, uno alla volta, ciascuno con la sua chiamata separata alla shell: `sleep 7; echo N > fN.txt` per N da 1 a 5. Non farli insieme. Poi rispondi con una riga.'
			);
			await browser.waitUntil(async () => dalDisco('f1.txt'), { timeout: 180_000, interval: 500 });
			await browser.waitUntil(occupata, { timeout: 5000 });
			const prima = await turni();
			await iniziaAGuardare('#turni .attesa--presa', 'letto subito');
			await scrivi(
				'Cambio di piano: i file che restano chiamali g invece di f (g3.txt, g4.txt, g5.txt). In fondo al riepilogo scrivi anche la parola GIRAFFA.',
				{ cartella: false }
			);
			// non c'è un'attesa da mostrare: il messaggio è già nel turno, «letto subito» (la riga sta lì `--t-avviso`, 5 s: la guarda la pagina da prima di scrivere)
			const visto = await cheCosaHaVisto(15_000);
			if (visto.quanti !== 1)
				throw new Error(
					`il messaggio non è entrato nel lavoro di Codex (${visto.quanti} messaggi presi)`
				);
			expect((await inAttesa()).length).toBe(0);
			expect(visto.testo).toContain('letto subito');
			await scatta('07-codex-letto-subito');
			await finita();
			expect(await turni()).toBe(prima);
			const risposta = (await ultimaRisposta()).toUpperCase();
			registra('codex', {
				risposta: risposta.slice(0, 200),
				file: readdirSync(PROGETTO).filter((n) => /^[fg]\d\.txt$/.test(n))
			});
			expect(risposta).toContain('GIRAFFA');
			expect(readdirSync(PROGETTO).some((n) => /^g\d\.txt$/.test(n))).toBe(true);
			await scatta('08-codex-fatto');
		});

		it('6 · Codex: «Ferma» durante un comando e un messaggio nuovo: gli eventi tardivi del turno fermato non entrano nel turno nuovo', async function () {
			this.timeout(480_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			// la chat nuova riparte dall'AI usata l'ultima volta: se è già Codex non c'è niente da scegliere
			if (!(await aiDellaTestata()).startsWith('Codex')) await passaA('cli:codex', 'Codex');
			await scrivi(
				'Nella cartella del progetto crea due file, uno alla volta, ciascuno con la sua chiamata alla shell: `sleep 6; echo N > hN.txt` per N da 1 a 2. Non farli insieme.'
			);
			// il comando è in corso: lo si vede nel passo
			await browser.waitUntil(
				async () => /sleep|Eseguo|Scrivo|h1/i.test(await testo(await $('#turni .passo__frase'))),
				{ timeout: 180_000, interval: 500, timeoutMsg: 'Codex non ha cominciato il comando' }
			);
			await clicca(await $('.campo__riga .campo__ferma'));
			await finita();
			// il turno nuovo, subito: una domanda a cui non serve nessuno strumento
			await scrivi('Rispondi solo con la parola OK, senza usare strumenti.', { cartella: false });
			await browser.waitUntil(async () => (await turni()) === 2, { timeout: 60_000 });
			await finita();
			// il comando fermato finisce comunque, qualche secondo dopo (`h1.txt` compare): il suo evento non è del turno nuovo
			await browser.pause(9000);
			const nuovo = (await $$('#turni > li.turno:not(.attesa)')).at(-1);
			const dettaglio = await testo(nuovo);
			registra('codex', { turnoNuovo: dettaglio.slice(0, 200) });
			expect((await ultimaRisposta()).toUpperCase()).toContain('OK');
			// nessuna azione nel turno nuovo: né «Scrivo», né «Eseguo», né file
			expect(dettaglio).not.toMatch(/sleep|h1\.txt|h2\.txt/);
			expect((await $$('#turni .errore-scheda')).length).toBe(0);
			await scatta('09-codex-ferma-poi-messaggio');
		});

		// ── Lasciare la chat (giudizio dell'app 2) ──

		it('7 · Claude: lasciando la chat con un messaggio in attesa, resta della sua chat; tornando, la CLI si è fermata e il messaggio è nel campo, con la sua frase', async function () {
			this.timeout(480_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			if (!(await aiDellaTestata()).startsWith('Claude')) await passaA('sub', 'Claude');
			await modelloPiccolo('Claude', 'Haiku');
			await scrivi(
				'Nella cartella del progetto crea tre file, uno alla volta, ciascuno con la sua chiamata separata a Bash: `sleep 7; echo N > eN.txt` per N da 1 a 3. Non farli insieme. Poi rispondi con una riga.'
			);
			await browser.waitUntil(async () => dalDisco('e1.txt'), {
				timeout: 120_000,
				interval: 500,
				timeoutMsg: 'il primo file non è comparso: l’AI non sta lavorando'
			});
			await browser.waitUntil(occupata, { timeout: 5000 });
			const MESSAGGIO = 'Alla fine del riepilogo scrivi la parola LEONE.';
			await scrivi(MESSAGGIO, { cartella: false });
			if (!(await aspettaConto(SEL_ATTESA, 1, 8000)))
				throw new Error('il messaggio non è comparso «in attesa»');
			// il titolo della chat, com'è nell'elenco, per tornarci
			await colonna();
			const titolo = String(
				await (
					await $('aside.elenco [aria-current="page"] .elenco__nome')
				).getProperty('textContent')
			).trim();
			// «Nuova chat»: si lascia la chat mentre l'AI lavora e il messaggio aspetta
			await nuovaChat();
			await browser.pause(2500);
			await campo();
			const vuoto = await (await campo()).getValue();
			// la chat nuova non ha il messaggio dell'altra
			expect(vuoto).toBe('');
			// si torna alla prima: la CLI si è fermata (lo dice l'esito), il messaggio non è più in attesa ed è nel campo, con la frase di sempre
			await apriChat(titolo);
			await browser.waitUntil(async () => (await (await campo()).getValue()).includes(MESSAGGIO), {
				timeout: 30_000,
				interval: 500,
				timeoutMsg: 'il messaggio non è tornato nel campo della sua chat'
			});
			const avviso = String(
				await (await $('.campo__avviso[data-ritorno]')).getProperty('textContent')
			).trim();
			const esito = await testo(await $('#turni > li.turno .turno__esito'));
			registra('claude', {
				lasciaLaChat: {
					avviso,
					esito: esito.slice(0, 120),
					campo: await (await campo()).getValue()
				}
			});
			expect(avviso).toBe('Il messaggio in attesa è tornato nel campo.');
			expect(esito).toMatch(/Fermato/);
			expect((await inAttesa()).length).toBe(0);
			// il messaggio non ha aperto un turno
			expect(await turni()).toBe(1);
			await scatta('10-claude-lascia-la-chat-e-torna');
		});

		// ── Chiudere l'app (giudizio dell'app 3, ricontrollo: la riapertura vera) ──

		it('8 · Claude: chiudendo l’app con un messaggio in attesa, riaperta il testo è nel campo della sua chat e l’annuncio lo dice', async function () {
			this.timeout(480_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			if (!(await aiDellaTestata()).startsWith('Claude')) await passaA('sub', 'Claude');
			await modelloPiccolo('Claude', 'Haiku');
			await scrivi(
				'Nella cartella del progetto crea tre file, uno alla volta, ciascuno con la sua chiamata separata a Bash: `sleep 7; echo N > gN.txt` per N da 1 a 3. Non farli insieme. Poi rispondi con una riga.'
			);
			await browser.waitUntil(async () => dalDisco('g1.txt'), {
				timeout: 120_000,
				interval: 500,
				timeoutMsg: 'il primo file non è comparso: l’AI non sta lavorando'
			});
			await browser.waitUntil(occupata, { timeout: 5000 });
			const MESSAGGIO = 'Alla fine del riepilogo scrivi la parola TIGRE.';
			await scrivi(MESSAGGIO, { cartella: false });
			if (!(await aspettaConto(SEL_ATTESA, 1, 8000)))
				throw new Error('il messaggio non è comparso «in attesa»');
			// il titolo della chat, per riaprirla
			await colonna();
			const titolo = String(
				await (
					await $('aside.elenco [aria-current="page"] .elenco__nome')
				).getProperty('textContent')
			).trim();
			await browser.keys('Escape');
			// il file della chat, su disco, ha il messaggio (si scrive in coda: chiudere un attimo prima lo perderebbe)
			const nelFile = () => {
				const base = process.env.REASONANCE_ARCHIVIO_DIR;
				if (!base || !existsSync(base)) return [];
				return readdirSync(base).flatMap((d) => {
					try {
						const c = JSON.parse(readFileSync(join(base, d, 'chat.json'), 'utf8'));
						return (c.attese ?? []).map((a) => (typeof a === 'string' ? a : a.testo));
					} catch {
						return [];
					}
				});
			};
			await browser.waitUntil(async () => nelFile().includes(MESSAGGIO), {
				timeout: 15_000,
				timeoutMsg: 'il file della chat non ha il messaggio in attesa'
			});
			// la chiusura: il processo si chiude con la sua CLI, e se ne apre uno nuovo con le stesse chat su disco
			await browser.reloadSession();
			await campo();
			await apriChat(titolo);
			await browser.waitUntil(async () => (await (await campo()).getValue()).includes(MESSAGGIO), {
				timeout: 30_000,
				interval: 500,
				timeoutMsg: 'il messaggio non è nel campo della chat riaperta'
			});
			const avviso = String(
				await (await $('.campo__avviso[data-ritorno]')).getProperty('textContent')
			).trim();
			const annunci = String(await (await $('.annunci')).getProperty('textContent'));
			registra('claude', {
				riapertura: {
					avviso,
					annunci: annunci.slice(0, 160),
					campo: await (await campo()).getValue()
				}
			});
			expect(avviso).toBe('Il messaggio in attesa è tornato nel campo.');
			expect(annunci).toContain('Il messaggio in attesa è tornato nel campo.');
			// non è in attesa e non è nella storia: la CLI si è fermata con l'app
			expect((await inAttesa()).length).toBe(0);
			expect((await presi()).length).toBe(0);
			await scatta('11-claude-chiude-l-app-e-riapre');
		});

		it('9 · Claude lavora, si sceglie Codex, si scrive: il messaggio non va a Claude, resta nella chat «Parte quando Claude ha finito» e alla fine del suo turno risponde Codex', async function () {
			this.timeout(600_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			if (!(await aiDellaTestata()).startsWith('Claude')) await passaA('sub', 'Claude');
			await modelloPiccolo('Claude', 'Haiku');
			await scrivi(
				'Nella cartella del progetto crea tre file, uno alla volta, ciascuno con la sua chiamata separata a Bash: `sleep 7; echo N > hN.txt` per N da 1 a 3. Non farli insieme. Poi rispondi con una riga di riepilogo.'
			);
			await browser.waitUntil(async () => dalDisco('h1.txt'), {
				timeout: 120_000,
				interval: 500,
				timeoutMsg: 'il primo file non è comparso: Claude non sta lavorando'
			});
			await browser.waitUntil(occupata, { timeout: 5000 });
			const prima = await turni();
			// la persona sceglie Codex dal menu mentre Claude lavora: la scelta vale dalla richiesta dopo (#345)
			await menu();
			const riga = await $('#menu-ai [data-ai="cli:codex"]');
			await riga.waitForDisplayed({ timeout: 10_000 });
			await clicca(riga);
			await browser.pause(800);
			await scrivi('Rispondi con la sola parola PANDA, e basta.', { cartella: false });
			// resta nella chat, in attesa: non nella fila di Claude (che direbbe «lo legge appena finisce il passo»), ma «Parte quando Claude ha finito»
			if (!(await aspettaConto(SEL_ATTESA, 1, 8000)))
				throw new Error('il messaggio non è comparso «in attesa»');
			const dice = await testo((await inAttesa())[0]);
			registra('cambio-ai', { attesa: dice });
			expect(dice).toContain('Parte quando Claude ha finito');
			expect(dice).not.toContain('lo legge appena finisce il passo');
			await scatta('12-claude-lavora-scelto-codex-in-attesa');
			// Claude finisce il suo turno (tutti e tre i file, senza il messaggio di Codex), e poi il messaggio parte con Codex: un turno nuovo, che risponde Codex
			await browser.waitUntil(async () => (await turni()) === prima + 1 && !(await occupata()), {
				timeout: 300_000,
				interval: 1000,
				timeoutMsg: 'il messaggio non è partito come turno nuovo'
			});
			const pagina = String(await (await $('#turni')).getProperty('textContent')).replace(
				/\s+/g,
				' '
			);
			registra('cambio-ai', { risposta: (await ultimaRisposta()).slice(0, 200) });
			// il turno di Claude è finito per conto suo: i tre file ci sono
			expect(dalDisco('h1.txt') && dalDisco('h2.txt') && dalDisco('h3.txt')).toBe(true);
			// la riga del cambio dice chi risponde da qui, e la risposta è quella del messaggio (la sua parola)
			expect(pagina).toContain('Da qui risponde Codex');
			expect((await ultimaRisposta()).toUpperCase()).toContain('PANDA');
			// il messaggio è stato letto una volta sola, non nel turno di Claude
			expect((await presi()).length).toBe(0);
			expect((await inAttesa()).length).toBe(0);
			await scatta('13-codex-risponde');
		});
	}
);
