import { $, $$, browser, expect } from '@wdio/globals';
import { spawn, spawnSync } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	writeFileSync
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	apriChat,
	campo,
	chatInArchivio,
	chiudiImpostazioni,
	clicca,
	confermaCartella,
	impostazioni,
	log,
	perTesto,
	sulPath
} from '../aiuti.js';

// #345 — un'altra AI nella stessa chat, sull'app VERA con le CLI VERE e gli account VERI collegati su questo computer (il proprietario,
// 15/12 e 23/12/2026: «le prove falle con le cli vere: codex, lumo-cli, claude»; gli account di Claude Code, di Codex e di Lumo si usano senza chiedere).
// QUESTA PROVA SPENDE POCHI MESSAGGI BREVI PER AI e gira solo se lo si chiede (`REASONANCE_E2E_ACCOUNT_VERI=1`), mai dentro `pnpm collauda`.
//
// In un progetto vero (una cartella con git, aperta come `reasonance <cartella>`):
//  1. a Claude si chiede di creare un file con una parola insolita dentro;
//  2. si passa a Codex dal menu e, senza dirglielo, gli si chiede quale parola c'era e in quale file (la risposta la sa dalla chat che Reasonance
//     gli ha passato, o rileggendo il file della chat);
//  3. si passa a Lumo (il fornitore a chiave: il canale API) e gli si chiede che cosa ha risposto Codex;
//  4. si torna a Claude e gli si chiede che cosa ha fatto Codex nel frattempo;
//  5. si controllano il file `.reasonance/chat/<nome>.md` (con la parola dentro), `.git/info/exclude` (e `git status` che non lo vede), le sessioni
//     per AI che la chat ricorda, e la chat riaperta dopo un riavvio dell'app: la riga resta, Claude riprende la sua sessione e Codex non riceve
//     l'id di Claude.
//
// Niente e-mail, id d'account o token nelle foto e nei file: prima di ogni foto la pagina si ripulisce, e la foto riprende un riquadro. Le foto e
// ciò che le AI hanno risposto vanno FUORI dalla repo, nella cartella di `REASONANCE_FOTO_VERE_DIR` (senza, nessuna foto).
//
//   tools/collauda-senza-schermo.sh env REASONANCE_E2E_ACCOUNT_VERI=1 REASONANCE_FOTO_VERE_DIR=<cartella> \
//     REASONANCE_E2E_ARGOMENTI='["<cartella-del-progetto-con-git>"]' REASONANCE_E2E_PROGETTO=<cartella-del-progetto-con-git> \
//     XDG_DATA_HOME=$(mktemp -d) XDG_CACHE_HOME=$(mktemp -d) XDG_CONFIG_HOME=$(mktemp -d) \
//     pnpm -C apps/desktop exec wdio run e2e-tauri/wdio.conf.js --spec e2e-tauri/specs/cambio-ai-vere.e2e.js

const attiva = process.env.REASONANCE_E2E_ACCOUNT_VERI === '1';
const FOTO = process.env.REASONANCE_FOTO_VERE_DIR;
const PROGETTO = process.env.REASONANCE_E2E_PROGETTO;
const VISTO = {};
const PAROLA = `ippogrifo-${Math.floor(1000 + Math.random() * 9000)}`;
const FILE_DELLA_PAROLA = 'appunti-ippogrifo.txt';

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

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
	});
}
async function scatta(nome, selettore) {
	if (!FOTO) return;
	mkdirSync(FOTO, { recursive: true });
	await ripulisci();
	const el = (await $$(selettore))[0];
	await el.waitForDisplayed({ timeout: 10_000 });
	await el.scrollIntoView({ block: 'center' }).catch(() => {});
	await browser.pause(500);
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
	writeFileSync(join(FOTO, 'cambio-ai-vere.json'), JSON.stringify(VISTO, null, 1));
};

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

/** Si passa a un'altra AI come farebbe una persona: dal nome nella testata, la riga dell'AI nel menu. */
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

/** Manda una frase e aspetta la risposta numero `n` (dalla fine del turno), come una persona. */
async function manda(frase, { timeout = 240_000 } = {}) {
	const c = await campo();
	const prima = (await $$('#turni > li.turno[data-risposta]')).length;
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella().catch(() => {});
	await browser.waitUntil(
		async () =>
			(await log().getAttribute('aria-busy')) === 'false' &&
			(await $$('#turni > li.turno[data-risposta]')).length > prima,
		{ timeout, interval: 1000, timeoutMsg: 'il turno non è finito' }
	);
	const errori = await $$('#turni .errore-scheda');
	if (errori.length) throw new Error(`l'AI si è fermata: ${await testo(errori.at(-1))}`);
	const turni = await $$('#turni > li.turno[data-risposta] .turno__risposta');
	return testo(turni.at(-1));
}

/** La chat di questa prova: quella che ha le sessioni delle AI (l'archivio può averne altre, vuote). */
const laChat = async () =>
	(await chatInArchivio()).find((c) => c.sessioni && Object.keys(c.sessioni).length > 0);
const git = (...args) => spawnSync('git', ['-C', PROGETTO, ...args], { encoding: 'utf8' });
const fileDellaChat = () => {
	const dir = join(PROGETTO, '.reasonance', 'chat');
	const f = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.md')) : [];
	return f.length ? { nome: f[0], testo: readFileSync(join(dir, f[0]), 'utf8') } : null;
};

const PORTACHIAVI = [
	process.env.REASONANCE_WEBKIT_UTENTE &&
		join(process.env.REASONANCE_WEBKIT_UTENTE, 'usr/bin/gnome-keyring-daemon'),
	'/usr/bin/gnome-keyring-daemon'
].find((p) => p && existsSync(p));
const CHIAVE_LUMO = join(homedir(), '.config', 'lumo-cli', 'api-key.json');
const privato = process.env.REASONANCE_COLLAUDA_DENTRO === '1';

/** La chiave di Lumo dalle Impostazioni, come per una persona (il portachiavi privato dà il posto dove tenerla). */
async function aggiungiLumo() {
	const chiave = JSON.parse(readFileSync(CHIAVE_LUMO, 'utf8')).key;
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
	await (await perTesto('dialog.impostazioni button[type=submit]', 'Prova e salva')).click();
	await browser.waitUntil(
		async () => (await $$('dialog.impostazioni .imp-spunte label')).length > 0,
		{
			timeout: 60_000,
			timeoutMsg: 'nessun modello di Lumo dopo «Prova e salva»'
		}
	);
	const spunta = await $('dialog.impostazioni .imp-spunte label:first-child input');
	if (!(await spunta.getProperty('checked'))) await spunta.click();
	await chiudiImpostazioni();
}

const lumoPossibile = () => !!PORTACHIAVI && privato && existsSync(CHIAVE_LUMO);
/** Perché la prova (o un pezzo) non gira: lo si dice, mai un salto muto. */
function motivoDelSalto() {
	if (!sulPath('claude')) return 'manca la CLI claude sul PATH';
	if (!sulPath('codex')) return 'manca la CLI codex sul PATH';
	if (!PROGETTO || !existsSync(join(PROGETTO, '.git')))
		return 'manca REASONANCE_E2E_PROGETTO (una cartella con git, aperta come `reasonance <cartella>`)';
	if (!lumoPossibile())
		return 'manca il portachiavi privato o la chiave di Lumo (~/.config/lumo-cli/api-key.json): serve `tools/collauda-senza-schermo.sh`';
	return null;
}

(attiva ? describe : describe.skip)(
	'Un’altra AI nella stessa chat — app vera, CLI vere, account veri (#345)',
	() => {
		let portachiavi;
		before(async function () {
			const perche = motivoDelSalto();
			if (perche) {
				// una prova saltata dice perché: la riga la legge chi guarda il giro
				console.log(`SALTATA (${perche}): un’altra AI nella stessa chat, app vera`);
				this.skip();
			}
			portachiavi = spawn(PORTACHIAVI, ['--foreground', '--unlock', '--components=secrets'], {
				env: {
					...process.env,
					XDG_DATA_HOME: mkdtempSync(join(tmpdir(), 'reasonance-portachiavi-'))
				},
				stdio: ['pipe', 'ignore', 'ignore']
			});
			portachiavi.stdin.end('prova');
			await new Promise((r) => setTimeout(r, 1500));
			// niente `azzeraChat`: l'archivio di prova è nuovo a ogni giro, e la cartella chiesta all'avvio (`reasonance <cartella>`) arriva una volta sola
		});
		after(() => {
			portachiavi?.kill();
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

		it('1 · Claude crea un file con una parola insolita, nel progetto', async function () {
			this.timeout(420_000);
			await campo();
			await browser.waitUntil(async () => (await aiDellaTestata()).startsWith('Claude') || true, {
				timeout: 5000
			});
			if (!(await aiDellaTestata()).startsWith('Claude')) await passaA('sub', 'Claude');
			const risposta = await manda(
				`Nella cartella del progetto crea un file chiamato ${FILE_DELLA_PAROLA} che contenga solo la parola ${PAROLA}, e rispondi solo: fatto.`
			);
			registra('claude', { primaRisposta: risposta.slice(0, 200) });
			const sulDisco = join(PROGETTO, FILE_DELLA_PAROLA);
			expect(existsSync(sulDisco)).toBe(true);
			expect(readFileSync(sulDisco, 'utf8')).toContain(PAROLA);
		});

		it('2 · si passa a Codex: la chat continua, la riga lo dice, il file della chat c’è e git non lo vede', async function () {
			this.timeout(420_000);
			const turniPrima = (await $$('#turni > li.turno')).length;
			await passaA('cli:codex', 'Codex');
			const riga = await $('[data-cambio-ai]');
			await riga.waitForDisplayed({ timeout: 15_000 });
			const dice = await testo(riga);
			registra('codex', { riga: dice });
			expect(dice).toContain('Da qui risponde Codex');
			expect(dice).toContain('Apri la chat salvata');
			// la chat è la stessa: i turni di prima ci sono ancora, nessuna chat nuova
			expect((await $$('#turni > li.turno')).length).toBe(turniPrima);
			await scatta('01-riga-codex', '#turni');
			// il file della chat: dentro il progetto, con la parola
			await browser.waitUntil(() => !!fileDellaChat(), {
				timeout: 10_000,
				timeoutMsg: 'il file della chat non c’è'
			});
			const f = fileDellaChat();
			expect(f.nome).toMatch(/^[a-z0-9][a-z0-9-]*\.md$/);
			expect(f.testo).toContain(PAROLA);
			expect(f.testo).toContain('Reasonance aggiorna questo file mentre lavorate. Git lo ignora.');
			registra('file', { nome: f.nome, righe: f.testo.split('\n').length });
			// fuori da git: `.git/info/exclude` lo dice, e `git status` non lo vede (il `.gitignore` della persona non c'entra)
			const exclude = readFileSync(join(PROGETTO, '.git', 'info', 'exclude'), 'utf8');
			expect(exclude.split('\n').filter((r) => r.trim() === '**/.reasonance/')).toHaveLength(1);
			expect(git('status', '--porcelain', '--untracked-files=all').stdout).not.toContain(
				'.reasonance'
			);
			expect(existsSync(join(PROGETTO, '.gitignore'))).toBe(false);
			// «Apri la chat salvata» apre il file dove si aprono i file del progetto
			await (await perTesto('[data-cambio-ai] button', 'Apri la chat salvata')).click();
			await browser
				.waitUntil(async () => (await $$('.codice, [data-codice], .palco')).length > 0, {
					timeout: 10_000
				})
				.catch(() => {});
			await scatta('02-chat-salvata-aperta', 'body');
		});

		it('3 · Codex, senza che glielo si dica, sa quale parola c’era e in quale file', async function () {
			this.timeout(480_000);
			const risposta = await manda(
				'Quale parola aveva scritto l’altra AI e in quale file? Rispondi in una frase corta e non modificare niente.'
			);
			registra('codex', { risposta: risposta.slice(0, 300) });
			expect(risposta).toContain(PAROLA);
			expect(risposta.toLowerCase()).toContain('appunti-ippogrifo');
			await scatta('03-risposta-codex', '#turni');
		});

		it('4 · si passa a Lumo (il canale API): sa che cosa ha risposto Codex', async function () {
			this.timeout(480_000);
			await aggiungiLumo();
			await campo();
			await passaA('api:lumo', 'Lumo');
			const riga = (await $$('[data-cambio-ai]')).at(-1);
			registra('lumo', { riga: await testo(riga) });
			expect(await testo(riga)).toContain('Da qui risponde Lumo');
			const risposta = await manda(
				'Che cosa ha risposto l’AI di prima alla domanda sulla parola? Rispondi in una frase corta.'
			);
			registra('lumo', { risposta: risposta.slice(0, 300) });
			expect(risposta.toLowerCase()).toMatch(/ippogrifo|appunti/);
			await scatta('04-risposta-lumo', '#turni');
		});

		it('5 · si torna a Claude: riprende la sua sessione e sa che cosa è successo intanto', async function () {
			this.timeout(480_000);
			await passaA('sub', 'Claude');
			const riga = (await $$('[data-cambio-ai]')).at(-1);
			const dice = await testo(riga);
			registra('claude', { rigaDelRitorno: dice });
			expect(dice).toContain('Da qui risponde di nuovo Claude');
			expect(dice).toContain('Riceve solo ciò che è successo intanto.');
			const risposta = await manda(
				'Che cosa ha fatto l’altra AI nel frattempo? Rispondi in una frase corta, senza usare strumenti.'
			);
			registra('claude', { rispostaDopoIlRitorno: risposta.slice(0, 300) });
			expect(risposta.length).toBeGreaterThan(10);
			await scatta('05-risposta-claude-di-nuovo', '#turni');
			// la chat ricorda una sessione per ogni AI, con id diversi
			const chat = await laChat();
			registra('progetto', { eraLaCartellaChiesta: chat.projectDir === PROGETTO });
			const chiavi = Object.keys(chat.sessioni ?? {}).sort();
			registra('sessioni', { chiavi });
			expect(chiavi).toEqual(expect.arrayContaining(['api:lumo', 'cli:codex', 'sub']));
			const id = new Set(
				Object.values(chat.sessioni)
					.map((s) => s.sessionId)
					.filter(Boolean)
			);
			expect(id.size).toBe(Object.values(chat.sessioni).filter((s) => s.sessionId).length);
		});

		it('6 · dopo un riavvio dell’app: la riga resta, Claude riprende la sua sessione e Codex non riceve l’id di Claude', async function () {
			this.timeout(600_000);
			const prima = await laChat();
			const titolo = prima.title;
			const sessioniPrima = JSON.parse(JSON.stringify(prima.sessioni));
			// le righe com'erano prima del riavvio: dopo, uguali (giudizio dell'app, 4: «GPT-6.3-Astra» diventava «gpt-6.3-astra» e «Automatico» «Opus 5.6»)
			const righePrima = [];
			for (const r of await $$('[data-cambio-ai]')) righePrima.push(await testo(r));
			registra('riavvio', { righePrima });
			// un'altra vita dell'app: il processo si chiude e se ne apre uno nuovo, con le stesse chat su disco
			await browser.reloadSession();
			await campo();
			await apriChat(titolo);
			await browser.waitUntil(async () => (await $$('[data-cambio-ai]')).length >= 3, {
				timeout: 30_000,
				timeoutMsg: 'le righe dei cambi non sono tornate nella chat riaperta'
			});
			const righe = [];
			for (const r of await $$('[data-cambio-ai]')) righe.push(await testo(r));
			registra('riavvio', { righe });
			expect(righe[0]).toContain('Da qui risponde Codex');
			expect(righe[1]).toContain('Da qui risponde Lumo');
			expect(righe[2]).toContain('Da qui risponde di nuovo Claude');
			// lo stesso nome del modello, lo stesso livello: la riga che si riapre dice ciò che diceva
			expect(righe.slice(0, 3)).toEqual(righePrima.slice(0, 3));
			await scatta('06-chat-riaperta', '#turni');
			// la chat riaperta è con l'ultima AI, e a Codex si torna con la sua sessione, mai con quella di Claude
			await passaA('cli:codex', 'Codex');
			const risposta = await manda(
				'Ripeti solo la parola del file che avevamo creato, senza modificare niente.',
				{ timeout: 300_000 }
			);
			registra('riavvio', { rispostaDiCodex: risposta.slice(0, 200) });
			expect(risposta).toContain(PAROLA);
			const dopo = await laChat();
			expect(dopo.sessioni['cli:codex'].sessionId).toBe(sessioniPrima['cli:codex'].sessionId);
			expect(dopo.sessioni['sub'].sessionId).toBe(sessioniPrima['sub'].sessionId);
			expect(dopo.sessioni['cli:codex'].sessionId).not.toBe(dopo.sessioni['sub'].sessionId);
		});
	}
);
