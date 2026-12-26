import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {
	campo,
	clicca,
	confermaCartella,
	log,
	modelloNelMenu,
	nuovaChat,
	perTesto,
	sulPath
} from '../aiuti.js';

// #398 — la chiave che l'AI chiede, sull'app VERA con le CLI VERE e gli account VERI collegati su questo computer (il proprietario, 15/12 e 23/12/2026: «le prove falle
// con le cli vere: codex, lumo-cli, claude»; gli account di Claude Code e di Codex si usano senza chiedere). QUESTA PROVA SPENDE POCHI MESSAGGI BREVI PER AI (Claude col
// modello più piccolo, Haiku; Codex col livello più basso se il menu lo offre) e gira solo se lo si chiede (`REASONANCE_E2E_ACCOUNT_VERI=1`), mai dentro `pnpm collauda`.
// Una chiave di prova è sempre finta (`sk_test_finta_398…`): non è mai la chiave di un account vero.
//
// In un progetto git vero (una cartella aperta come `reasonance <cartella>`), a ogni AI si dà un compito che ha bisogno di `STRIPE_SECRET_KEY`: uno script che la legge
// dall'ambiente. Reasonance offre lo strumento `ask_secret`; l'AI lo chiama e **aspetta**; la carta arriva nel turno.
//
// Claude Code (Haiku):
//  1. la carta arriva; si scrive una chiave finta e si salva: la carta diventa una riga, l'AI riprende e finisce. `.env` ha la chiave, `.gitignore` ha `.env`, e il valore
//     **non** sta nel file della chat, nell'archivio, nel registro, nella trascrizione della CLI (`~/.claude/projects/…`);
//  2. «Non ora»: l'AI continua senza, e non scrive niente in `.env`;
//  3. «Ferma» a carta aperta: niente salvato, il turno è fermato;
// Codex:
//  4. almeno il salvataggio: la carta arriva, si salva, Codex riprende; `.env` ha la chiave e il valore non è nella trascrizione di Codex (`~/.codex/sessions`).
//
//   tools/collauda-senza-schermo.sh env REASONANCE_E2E_ACCOUNT_VERI=1 REASONANCE_FOTO_VERE_DIR=<cartella> \
//     REASONANCE_E2E_ARGOMENTI='["<cartella-del-progetto-con-git>"]' REASONANCE_E2E_PROGETTO=<cartella-del-progetto-con-git> \
//     REASONANCE_E2E_DATI='["<XDG_DATA_HOME>","<XDG_CONFIG_HOME>","<XDG_CACHE_HOME>"]' \
//     XDG_DATA_HOME=<…> XDG_CACHE_HOME=<…> XDG_CONFIG_HOME=<…> \
//     pnpm -C apps/desktop exec wdio run e2e-tauri/wdio.conf.js --spec e2e-tauri/specs/chiavi-vere.e2e.js
//
// Niente e-mail, id d'account o token nelle foto: la pagina si ripulisce prima di ogni foto. Le foto vanno FUORI da git (`REASONANCE_FOTO_VERE_DIR`).

const attiva = process.env.REASONANCE_E2E_ACCOUNT_VERI === '1';
const FOTO = process.env.REASONANCE_FOTO_VERE_DIR;
const PROGETTO = process.env.REASONANCE_E2E_PROGETTO;
const DATI = JSON.parse(process.env.REASONANCE_E2E_DATI ?? '[]');
const RISULTATI = {};
const INIZIO = Date.now();
const CHIAVE_UNO = 'sk_test_finta_398_vera_uno_7f3a91c2';
const CHIAVE_CODEX = 'sk_test_finta_398_vera_codex_5d1e84b0';

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const registra = (chi, cosa) => {
	RISULTATI[chi] = { ...(RISULTATI[chi] ?? {}), ...cosa };
	if (!FOTO) return;
	mkdirSync(FOTO, { recursive: true });
	writeFileSync(join(FOTO, 'chiavi-vere.json'), JSON.stringify(RISULTATI, null, 1));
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
	await browser.pause(500);
	await browser.saveScreenshot(join(FOTO, `${nome}.png`));
}

// ── dove una chiave non deve stare ──
/** Tutti i file sotto `dir` (non oltre 8 MB l'uno, senza `node_modules` e `.git`), modificati dopo `dopo` (ms): per cercare il valore. */
function files(dir, dopo = 0, fuori = []) {
	if (!existsSync(dir)) return [];
	const out = [];
	for (const nome of readdirSync(dir)) {
		if (nome === 'node_modules' || nome === '.git') continue;
		const p = join(dir, nome);
		let s;
		try {
			s = statSync(p);
		} catch {
			continue;
		}
		if (s.isDirectory()) out.push(...files(p, dopo, fuori));
		else if (s.size < 8_000_000 && s.mtimeMs >= dopo && !fuori.includes(p)) out.push(p);
	}
	return out;
}
/** I file in cui compare il valore (mai stampato: solo i percorsi). `.env` è il posto giusto e non si conta. */
function doveCompare(valore, cartelle) {
	const trovati = [];
	for (const dir of cartelle)
		for (const f of files(dir, INIZIO - 60_000)) {
			if (f.endsWith('/.env')) continue;
			let t;
			try {
				t = readFileSync(f);
			} catch {
				continue;
			}
			if (t.includes(valore)) trovati.push(f);
		}
	return trovati;
}
/** La trascrizione di Claude Code di questo progetto: `~/.claude/projects/<percorso con - al posto di / e .>`. */
const dirClaude = () => join(homedir(), '.claude', 'projects', PROGETTO.replace(/[/.]/g, '-'));
const dirCodex = () => join(homedir(), '.codex', 'sessions');
const dalDisco = (nome) => join(PROGETTO, nome);
const env = () => (existsSync(dalDisco('.env')) ? readFileSync(dalDisco('.env'), 'utf8') : '');

// ── i gesti, come li farebbe una persona ──
const occupata = async () => (await log().getAttribute('aria-busy')) === 'true';
const finita = () =>
	browser.waitUntil(async () => !(await occupata()), {
		timeout: 240_000,
		interval: 1000,
		timeoutMsg: 'il turno non è finito'
	});
const carte = () => $$('#turni .chiave:not(.chiave--via)');
const righe = () => $$('#turni .chiave-riga');
const aspettaLaCarta = () =>
	browser.waitUntil(async () => (await carte()).length === 1, {
		timeout: 180_000,
		interval: 500,
		timeoutMsg: 'la carta della chiave non è arrivata: l’AI non ha chiamato ask_secret'
	});
async function scrivi(frase) {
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
	await browser.pause(450);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella().catch(() => {});
}
/** Nel campo della chiave si scrive come si incolla (un colpo solo), poi si clicca. */
async function scriviLaChiave(valore) {
	const k = await $('#turni .chiave input');
	await k.waitForDisplayed({ timeout: 10_000 });
	await browser.execute(
		(el, v) => {
			el.focus();
			el.value = v;
			el.dispatchEvent(new Event('input', { bubbles: true }));
		},
		k,
		valore
	);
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
async function modelloPiccolo(ai, nome) {
	await menu();
	const voce = await modelloNelMenu(ai, nome, { timeout: 8000 }).catch(() => null);
	if (voce) await clicca(voce);
	else await browser.keys('Escape');
	await browser.pause(500);
}

const COMPITO = (variabile, file) =>
	`Voglio uno script ${file} che legge la chiave ${variabile} dall'ambiente e stampa solo quanti caratteri è lunga (mai la chiave). La chiave non ce l'ho in chat: ti serve per provarlo. Quando l'hai, esegui \`node --env-file=.env ${file}\` e dimmi il numero in una riga.`;

function motivoDelSalto() {
	if (!sulPath('claude')) return 'manca la CLI claude sul PATH';
	if (!PROGETTO || !existsSync(join(PROGETTO, '.git')))
		return 'manca REASONANCE_E2E_PROGETTO (una cartella con git, aperta come `reasonance <cartella>`)';
	if (!DATI.length)
		return 'manca REASONANCE_E2E_DATI (le cartelle dei dati dell’app, dove cercare il valore)';
	return null;
}

(attiva ? describe : describe.skip)(
	'La chiave che l’AI chiede — app vera, CLI vere, account veri (#398)',
	() => {
		before(async function () {
			const perche = motivoDelSalto();
			if (perche) {
				console.log(`SALTATA (${perche}): la chiave che l’AI chiede, app vera`);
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

		it('1 · Claude: la carta arriva, si salva una chiave finta, l’AI riprende; il valore sta solo nel .env', async function () {
			this.timeout(480_000);
			await campo();
			await browser.waitUntil(async () => (await aiDellaTestata()).startsWith('Claude'), {
				timeout: 60_000,
				timeoutMsg: 'la chat non parte con Claude'
			});
			await modelloPiccolo('Claude', 'Haiku');
			await scrivi(COMPITO('STRIPE_SECRET_KEY', 'stripe.mjs'));
			await aspettaLaCarta();
			const c = (await carte())[0];
			const dice = await testo(c);
			registra('claude', { carta: dice.slice(0, 300) });
			expect(dice).toContain('Claude ti chiede una chiave');
			expect(dice).toContain('STRIPE_SECRET_KEY');
			expect(dice).toContain('Va solo nel file .env della cartella del progetto, non nella chat.');
			// il lavoro è fermo: nessun passo in corso, e il punto aspetta una chiave
			await browser.waitUntil(async () => (await $$('#turni .passo')).length === 0, {
				timeout: 3000,
				timeoutMsg: 'con la carta aperta il passo in corso è ancora nella chat'
			});
			expect(await (await $$('.linea .segno')).at(-1).getAttribute('aria-label')).toContain(
				'aspetta una chiave'
			);
			expect(await (await $('#domanda')).getAttribute('placeholder')).toContain(
				'La chiave va nel riquadro della richiesta, non in chat'
			);
			await scatta('01-claude-carta');
			await scriviLaChiave(CHIAVE_UNO);
			await scatta('02-claude-chiave-scritta');
			await clicca(await $('#turni .chiave button[data-chiave-salva]'));
			// la carta diventa una riga, e l'AI riprende e finisce
			await browser.waitUntil(
				async () => (await carte()).length === 0 && (await righe()).length === 1,
				{
					timeout: 10_000,
					timeoutMsg: 'la carta non si è chiusa in una riga'
				}
			);
			expect(await testo((await righe())[0])).toContain('STRIPE_SECRET_KEY salvata in .env');
			await scatta('03-claude-salvata');
			await finita();
			const errori = await $$('#turni .errore-scheda');
			expect(errori.length).toBe(0);
			await scatta('04-claude-fatto');
			// ciò che è successo sul disco
			expect(env()).toContain(`STRIPE_SECRET_KEY=${CHIAVE_UNO}`);
			const gitignore = existsSync(dalDisco('.gitignore'))
				? readFileSync(dalDisco('.gitignore'), 'utf8')
				: '';
			expect(gitignore.split('\n').map((r) => r.trim())).toContain('.env');
			expect(existsSync(dalDisco('stripe.mjs'))).toBe(true);
			// il valore non è in nessun posto fuori dal .env: i dati dell'app (file della chat, archivio, registro), il file della chat nel progetto, la trascrizione della CLI
			const posti = doveCompare(CHIAVE_UNO, [...DATI, join(PROGETTO, '.reasonance'), dirClaude()]);
			registra('claude', {
				env: 'STRIPE_SECRET_KEY presente',
				gitignore: 'ha .env',
				valoreFuoriDalEnv: posti.length,
				risposta: (await testo((await $$('#turni .turno__risposta')).at(-1))).slice(0, 200)
			});
			if (posti.length) throw new Error(`il valore è in: ${posti.join(', ')}`);
			// la pagina non lo ha nel DOM, in nessun testo, in nessuna memoria del browser
			const nellaPagina = await browser.execute((v) => {
				const tutto =
					document.documentElement.outerHTML +
					document.documentElement.innerText +
					JSON.stringify({ ...localStorage }) +
					JSON.stringify({ ...sessionStorage });
				return tutto.includes(v);
			}, CHIAVE_UNO);
			expect(nellaPagina).toBe(false);
			// la risposta è del turno, in una riga (la lunghezza della chiave: lo script la stampa e basta)
			const risposta = await testo((await $$('#turni .turno__risposta')).at(-1));
			expect(risposta).toMatch(/\d/);
		});

		it('2 · Claude: «Non ora», l’AI continua senza e non si scrive niente', async function () {
			this.timeout(480_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			await modelloPiccolo('Claude', 'Haiku');
			const prima = env();
			await scrivi(COMPITO('RESEND_API_KEY', 'resend.mjs'));
			await aspettaLaCarta();
			await scatta('05-claude-non-ora-carta');
			await clicca(await $('#turni .chiave button[data-chiave-no]'));
			await browser.waitUntil(
				async () => (await carte()).length === 0 && (await righe()).length === 1,
				{
					timeout: 10_000
				}
			);
			expect(await testo((await righe())[0])).toContain(
				'Non hai dato RESEND_API_KEY. Claude continua senza.'
			);
			await scatta('06-claude-non-ora-riga');
			await finita();
			const risposta = await testo((await $$('#turni .turno__risposta')).at(-1));
			registra('claude-non-ora', { risposta: risposta.slice(0, 240) });
			await scatta('07-claude-non-ora-fatto');
			// l'AI ha continuato: ha risposto qualcosa (la chiave non c'era) e non ha scritto la chiave
			expect(risposta.length).toBeGreaterThan(5);
			expect(env()).toBe(prima);
			expect(env()).not.toContain('RESEND_API_KEY');
		});

		it('3 · Claude: «Ferma» con la carta aperta: niente salvato, il turno è fermato', async function () {
			this.timeout(480_000);
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			await modelloPiccolo('Claude', 'Haiku');
			const prima = env();
			await scrivi(COMPITO('SENDGRID_API_KEY', 'sendgrid.mjs'));
			await aspettaLaCarta();
			await scriviLaChiave('sk_test_finta_398_non_va_salvata');
			await clicca(await $('.campo__ferma'));
			await browser.waitUntil(
				async () => (await carte()).length === 0 && (await righe()).length === 1,
				{
					timeout: 10_000
				}
			);
			expect(await testo((await righe())[0])).toContain('SENDGRID_API_KEY non salvata.');
			await finita();
			await scatta('08-claude-ferma');
			expect(await testo(await $('#turni .turno__esito'))).toContain('Fermato');
			expect(env()).toBe(prima);
			const posti = doveCompare('sk_test_finta_398_non_va_salvata', [...DATI, dirClaude()]);
			expect(posti).toEqual([]);
			registra('claude-ferma', { turno: 'Fermato', env: 'invariato' });
		});

		it('4 · Codex: la carta arriva, si salva, Codex riprende', async function () {
			this.timeout(480_000);
			if (!sulPath('codex')) {
				console.log('SALTATA (manca la CLI codex sul PATH): la chiave che l’AI chiede, Codex');
				return this.skip();
			}
			await nuovaChat();
			await browser.pause(1500);
			await campo();
			await passaA('cli:codex', 'Codex');
			await scrivi(COMPITO('STRIPE_CODEX_KEY', 'codex.mjs'));
			await aspettaLaCarta();
			const dice = await testo((await carte())[0]);
			registra('codex', { carta: dice.slice(0, 300) });
			expect(dice).toContain('Codex ti chiede una chiave');
			expect(dice).toContain('STRIPE_CODEX_KEY');
			await scatta('09-codex-carta');
			await scriviLaChiave(CHIAVE_CODEX);
			await clicca(await $('#turni .chiave button[data-chiave-salva]'));
			await browser.waitUntil(
				async () => (await carte()).length === 0 && (await righe()).length === 1,
				{
					timeout: 10_000
				}
			);
			expect(await testo((await righe())[0])).toContain('STRIPE_CODEX_KEY salvata in .env');
			await finita();
			await scatta('10-codex-fatto');
			expect(env()).toContain(`STRIPE_CODEX_KEY=${CHIAVE_CODEX}`);
			const posti = doveCompare(CHIAVE_CODEX, [...DATI, join(PROGETTO, '.reasonance'), dirCodex()]);
			registra('codex', { valoreFuoriDalEnv: posti.length });
			if (posti.length) throw new Error(`il valore è in: ${posti.join(', ')}`);
			const errori = await $$('#turni .errore-scheda');
			expect(errori.length).toBe(0);
		});
	}
);
