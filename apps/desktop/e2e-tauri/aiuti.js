import { $, $$, browser } from '@wdio/globals';
import { spawnSync } from 'node:child_process';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { rigaSaltataPerCli, rigaSaltataPerLoginFinto } from './saltate.mjs';

/** Invoca un comando Tauri dalla pagina dell'app, sullo stesso canale del frontend. (WebdriverIO 10
 *  non ha più `executeAsync`: `execute` aspetta da sé la promise, come vuole lo standard WebDriver.) */
export async function invocaApp(cmd, args = {}) {
	const r = await browser.execute(
		async (c, a) => {
			try {
				return { ok: await window.__TAURI_INTERNALS__.invoke(c, a) };
			} catch (e) {
				return { errore: String(e) };
			}
		},
		cmd,
		args
	);
	if (r && 'errore' in r) throw new Error(`${cmd}: ${r.errore}`);
	return r?.ok;
}

/**
 * Il programma è sul PATH di chi lancia le prove? Le case di prova ne copiano il PATH nel loro profilo (`wdio.conf.js`), e l'app le
 * cerca lì: se qui non c'è, nell'app non c'è.
 */
export function sulPath(bin) {
	return (
		spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' })
			.status === 0
	);
}

/**
 * Una prova che vuole una CLI sul PATH (#405). Se c'è, è un `it` come gli altri; se manca, la prova si SALTA e lo dice in chiaro, con
 * la riga che `senza-account.mjs` riconosce (`saltate.mjs`): «saltata: CLI non installata», che non è un rosso (è un pezzo
 * dell'ambiente che manca, e `tools/cli-per-le-prove.sh` lo rimette) ma nemmeno un salto muto. Una CLI che c'è e non risponde resta un
 * rosso della prova, come prima.
 */
export function itConCli(bin, titolo, corpo) {
	return it(titolo, async function (...argomenti) {
		if (!sulPath(bin)) saltaPerCli(this, bin, titolo);
		return corpo.apply(this, argomenti);
	});
}

/**
 * Dice «saltata: CLI non installata» (riga letta da `senza-account.mjs`) e salta la prova in corso. `perche` è la ragione per cui QUELLA
 * prova vuole QUELLA CLI quando non è ovvia dal titolo: si stampa su una riga a parte, che nessuno legge a macchina.
 */
export function saltaPerCli(prova, bin, titolo, perche) {
	console.log(rigaSaltataPerCli(bin, titolo));
	if (perche) console.log(`  perché serve ${bin}: ${perche}`);
	prova.skip();
}

/**
 * La Claude Code rifiuta il login FINTO della casa di prova? Dalla 2.1.357, con le credenziali claude.ai finte (`REASONANCE_E2E_ABBONAMENTO`,
 * `wdio.conf.js`) e un indirizzo suo (`ANTHROPIC_BASE_URL`, il finto modello) la CLI dice «OAuth session expired and could not be refreshed»
 * prima di mandare una richiesta, anche da terminale (archivio#438). Lo si guarda una volta, con una richiesta cortissima al finto modello
 * (nessun account vero, nessun messaggio speso): se la risposta è quella, le prove che dipendono da Claude finto si saltano in chiaro.
 * @param {string} indirizzo il finto modello, come lo vede la CLI (`http://127.0.0.1:18767`)
 */
export function claudeRifiutaIlLoginFinto(indirizzo = 'http://127.0.0.1:18767') {
	const casaDellaProva = process.env.REASONANCE_E2E_HOME;
	if (!casaDellaProva || !sulPath('claude')) return false;
	// in una COPIA delle credenziali, mai nella casa della prova: la CLI che non riesce a rinnovare il login lo toglie, e l'app della prova
	// si troverebbe senza accesso («Collega Claude Code» sul lavoro)
	const casa = mkdtempSync(join(tmpdir(), 'reasonance-sonda-login-'));
	const credenziali = join(casaDellaProva, '.claude', '.credentials.json');
	if (existsSync(credenziali)) {
		mkdirSync(join(casa, '.claude'), { recursive: true });
		copyFileSync(credenziali, join(casa, '.claude', '.credentials.json'));
	}
	const env = { ...process.env, HOME: casa, ANTHROPIC_BASE_URL: indirizzo };
	delete env.ANTHROPIC_API_KEY;
	for (const k of Object.keys(env))
		if (/^(NODE_OPTIONS|NODE_PATH|NODE_ENV|INIT_CWD)$/.test(k)) delete env[k];
	const r = spawnSync('claude', ['-p', 'rispondi solo: ok', '--output-format', 'json'], {
		cwd: casa,
		env,
		encoding: 'utf8',
		timeout: 90_000
	});
	return /OAuth session expired/i.test(`${r.stdout ?? ''}${r.stderr ?? ''}`);
}

/**
 * Dice «saltata: la CLI rifiuta il login finto» (riga letta da `senza-account.mjs`) e salta la prova in corso: né verde né rossa.
 */
export function saltaPerLoginFinto(prova, bin, titolo, perche) {
	console.log(rigaSaltataPerLoginFinto(bin, titolo));
	if (perche) console.log(`  perché: ${perche}`);
	prova.skip();
}

/**
 * Aspetta che `el` stia fermo, come fa Playwright prima di ogni clic: si vede, nessuna animazione con una fine è in corso (una scivolata
 * `in:slide`, una dissolvenza: `document.getAnimations()`; quelle che girano all'infinito, come il «Preparo…», non contano) e la sua
 * posizione e la sua misura sono uguali per quattro fotogrammi di fila. WebDriver calcola il punto del clic e poi spedisce il clic: se
 * nel mezzo la pagina si è mossa (le righe del benvenuto che cambiano mentre finiscono i controlli delle AI, il passo di «Collega» che
 * scivola), il clic cade accanto («element click intercepted») o su un pezzo che non fa niente, e la prova cade senza che il prodotto
 * c'entri (`collega`, 8/12/2026, «Ricontrollo ogni 3 secondi» non visibile: la pagina era rimasta sul passo di prima, senza nessun
 * errore; #405). Non è un ritardo a occhio: aspetta una condizione, e dice quale se non arriva.
 */
export async function aspettaFermo(el, { timeout = 10_000 } = {}) {
	await el.waitForDisplayed({ timeout });
	const elemento = await el; // il riferimento vero, non la promessa: è quello che si passa alla pagina
	await browser.waitUntil(
		() =>
			browser.execute(
				(e) =>
					new Promise((ok) => {
						const ancoraInMoto = () =>
							document.getAnimations().some(
								(a) =>
									(a.playState === 'running' || a.playState === 'pending') &&
									a.effect?.getComputedTiming().iterations !== Infinity &&
									// solo ciò che può spostare il pulsante: lui o chi lo contiene (la finestra che entra, il passo che scivola).
									// Un movimento altrove non lo sposta, e chi si muove accanto lo vede il controllo della posizione qui sotto:
									// la barra dello scaricamento della voce, che avanza a ogni numero, teneva «non ferma» la sezione delle
									// Impostazioni per tutto lo scaricamento (scaricamento-voce, 11/12/2026)
									(!a.effect?.target || a.effect.target.contains(e))
							);
						if (ancoraInMoto()) return ok(false);
						const inizio = performance.now();
						let ultimo = e.getBoundingClientRect();
						let uguali = 0;
						const passo = () => {
							const r = e.getBoundingClientRect();
							const fermo =
								r.x === ultimo.x &&
								r.y === ultimo.y &&
								r.width === ultimo.width &&
								r.height === ultimo.height;
							uguali = fermo ? uguali + 1 : 0;
							ultimo = r;
							if (uguali >= 4) return ok(!ancoraInMoto());
							if (performance.now() - inizio > 600) return ok(false);
							requestAnimationFrame(passo);
						};
						requestAnimationFrame(passo);
					}),
				elemento
			),
		{
			timeout,
			interval: 50,
			timeoutMsg: 'la pagina non sta ferma: qualcosa si muove ancora attorno al pulsante'
		}
	);
}

/** Il clic di una persona: prima si aspetta che il pulsante stia fermo (`aspettaFermo`), poi si preme. */
export async function clicca(el) {
	await aspettaFermo(el);
	await el.click();
}

/**
 * «Ferma» di chi lavora: sta nel campo, accanto a Invia (#396, `percorso-v1.8.47`), non più nel passo del turno. Si aspetta che il pulsante stia fermo (il campo cresce con
 * il testo e «Ferma» si sposta) e si preme.
 */
export async function ferma() {
	const f = await $('.campo__riga .campo__ferma');
	await f.waitForDisplayed({ timeout: 10_000, timeoutMsg: 'nessun «Ferma» nel campo' });
	await clicca(f);
}

/** Il benvenuto del primo avvio (interfaccia/Cancello.svelte) si mostra una volta: gli spec entrano senza fermarsi. */
export const BENVENUTO = 'reasonance.benvenuto';

/**
 * Riparte da zero: nessuna chat nell'archivio (quello di prova, vedi `wdio.conf.js`), nessuna bozza,
 * localStorage pulito (tranne il benvenuto già visto), pagina ricaricata. Con le chat su disco (#308 P-03) una chat
 * di uno spec precedente tornerebbe, con la sua sessione, e la chat corrente partirebbe in `--resume` di una
 * conversazione che non è di questo spec.
 */
export async function azzeraChat() {
	const { chats } = await invocaApp('archivio_carica');
	for (const c of chats) await invocaApp('archivio_elimina_chat', { id: c.id });
	await invocaApp('archivio_salva_bozze', { bozze: {} });
	await browser.execute((k) => {
		localStorage.clear();
		localStorage.setItem(k, 'si');
	}, BENVENUTO);
	await browser.refresh();
}

/** Le chat dell'archivio, la più nuova in cima (come la colonna). */
export async function chatInArchivio() {
	const { chats } = await invocaApp('archivio_carica');
	return chats.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
}

/**
 * Il campo della domanda («La tua domanda», interfaccia/campo/Campo.svelte). Si aspetta anche che il cancello d'avvio si
 * sia aperto (il corpo dell'app senza `inert`): il campo esiste già sotto il cancello, ma lì non si tocca niente. Il
 * cancello si apre quando un'AI ha l'accesso (#351), non più appena una è installata.
 */
export async function campo() {
	const c = await $('form.campo textarea');
	await c.waitForExist({ timeout: 30_000 });
	// «Progetti e chat» aperto rende inerte anche il corpo: lo si chiude, come farebbe una persona (Esc)
	if (await $('aside.elenco').isExisting()) {
		await browser.keys('Escape');
		await $('aside.elenco').waitForExist({ reverse: true, timeout: 5_000 });
	}
	const aperto = async () =>
		!(await browser.execute(() => !!document.querySelector('.app__corpo[inert]')));
	try {
		await browser.waitUntil(aperto, { timeout: 60_000 });
	} catch {
		// il cancello si apre quando UN'AI è pronta (`deriveStartupStatus`): dire quali righe vede il benvenuto, perché «non si è aperto
		// in 60 s» da solo non distingue una CLI che manca (nessuna AI pronta in una casa vuota) da un controllo lento (#405)
		const benvenuto = await browser.execute(() =>
			(document.querySelector('.primo')?.textContent ?? '')
				.replace(/\s+/g, ' ')
				.trim()
				.slice(0, 600)
		);
		throw new Error(
			`il cancello d'avvio non si è aperto in 60 s${
				benvenuto ? `: nessuna AI è pronta. Il benvenuto dice: «${benvenuto}»` : ''
			}`
		);
	}
	return c;
}

/** L'AI della chat, come la dice la frase della testata («Lavoriamo … con Claude»). */
export async function aiDellaChat() {
	const scelte = await $$('.conversazione__dove .testata__scelta');
	return scelte[1] ? String(await scelte[1].getProperty('textContent')).trim() : '';
}

/**
 * La chat nuova con Claude, come farebbe una persona (#351): si aspetta che il controllo dell'AI finisca («Controllo
 * …» accanto a Invia) e, se la chat riparte con un'altra AI (l'ultima usata nel profilo può essere qualunque), si
 * sceglie Claude dal menu «Chi lavora con te» della testata.
 */
export async function conClaude() {
	await browser.waitUntil(
		async () =>
			!(await browser.execute(() =>
				/^Controllo/.test(document.querySelector('form.campo [role="status"]')?.textContent ?? '')
			)),
		{ timeout: 60_000, timeoutMsg: "il controllo dell'AI della chat nuova non ha risposto in 60 s" }
	);
	if ((await aiDellaChat()) !== 'Claude') {
		const scelta = (await $$('.conversazione__dove .testata__scelta'))[1];
		await scelta.waitForClickable({ timeout: 10_000 });
		await scelta.click();
		const voce = await perTesto('#menu-ai .menu__voce b', 'Claude');
		await voce.click();
	}
	await browser.waitUntil(async () => (await aiDellaChat()) === 'Claude', {
		timeout: 10_000,
		timeoutMsg: "la chat nuova non è con Claude (Claude ha l'accesso su questo computer?)"
	});
}

/** Aspetta che la frase della testata dica quell'AI («… con Antigravity»). */
export async function aspettaAi(nome, { timeout = 10_000, timeoutMsg } = {}) {
	await browser
		.waitUntil(async () => (await aiDellaChat()) === nome, {
			timeout,
			timeoutMsg: timeoutMsg ?? `la chat non è con ${nome}`
		})
		.catch(async (e) => {
			// dice che cosa c'era invece: «la chat non è con opencode» senza sapere con chi era faceva cercare nel posto sbagliato
			throw new Error(`${e.message} (la frase della testata dice «${await aiDellaChat()}»)`);
		});
}

/** La conversazione: l'elenco dei turni («La conversazione»), occupato (`aria-busy`) mentre l'agente lavora. */
export const log = () => $('ol[aria-label="La conversazione"]');

/** Il primo invio di una chat nuova senza cartella chiede il nome della cartella: si accetta quello proposto. */
export async function confermaCartella() {
	const crea = await perTesto('dialog[open] button', 'Crea e comincia', { timeout: 5_000 }).catch(
		() => null
	);
	if (crea) await crea.click();
}

/** «Progetti e chat»: sale dal nome del progetto nella testata, con «Tutte le chat». */
export async function colonna() {
	if (await $('aside.elenco').isExisting()) return;
	await (await $('.testata__progetto')).click();
	const tutte = await perTesto('#menu-progetto .menu__voce b', 'Tutte le chat');
	await tutte.click();
	await $('aside.elenco').waitForExist({ timeout: 10_000 });
}

/** «Nuova chat», in «Progetti e chat». */
export async function nuovaChat() {
	await colonna();
	return (await $('aside.elenco .elenco__nuova')).click();
}

/** I titoli delle chat in «Progetti e chat». getText() su WebKitWebDriver restituisce "": si legge textContent. */
export async function titoliNellaColonna() {
	const titoli = [];
	for (const t of await $$('aside.elenco .elenco__nome'))
		titoli.push(String(await t.getProperty('textContent')).trim());
	return titoli;
}

/** Apre la chat con quel titolo da «Progetti e chat». */
export async function apriChat(titolo) {
	await colonna();
	await browser.waitUntil(async () => (await titoliNellaColonna()).includes(titolo), {
		timeout: 20_000,
		timeoutMsg: `la chat «${titolo}» non è nell'elenco: ${(await titoliNellaColonna()).join(' | ')}`
	});
	for (const a of await $$('aside.elenco a[data-chat]')) {
		const t = String(await (await a.$('.elenco__nome')).getProperty('textContent')).trim();
		if (t === titolo) return a.click();
	}
}

/**
 * Il primo elemento di `selettore` il cui testo (textContent, ripulito) è `testo`, aspettandolo. I selettori di testo di
 * WebdriverIO (`tag=testo`) non reggono gli attributi né i discendenti: qui sì.
 */
export async function perTesto(selettore, testo, { timeout = 10_000 } = {}) {
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const el of await $$(selettore)) {
				const t = String(await el.getProperty('textContent'))
					.replace(/\s+/g, ' ')
					.trim();
				if (t === testo) {
					trovato = el;
					return true;
				}
			}
			return false;
		},
		{ timeout, timeoutMsg: `nessun «${selettore}» con il testo «${testo}»` }
	);
	return trovato;
}

/**
 * I file che il lato Rust vuole per dare un modello della voce per «installato» (`models.rs`: la sentinella e gli altri file
 * dell'archivio, dentro la cartella del modello). Le prove dell'app vera non scaricano centinaia di MB per guardare le
 * Impostazioni: mettono nella casa di prova file finti, e l'app li vede installati come se li avesse scaricati.
 */
const FILE_DEI_MODELLI = {
	'parakeet-tdt-v3-int8': [
		'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/encoder.int8.onnx',
		'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/decoder.int8.onnx',
		'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/joiner.int8.onnx',
		'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/tokens.txt'
	],
	'supertonic-3-int8': ['sherpa-onnx-supertonic-3-tts-int8-2026-05-11/tts.json']
};

/**
 * La cartella dei modelli della voce nella casa di prova (`REASONANCE_E2E_HOME`), o `undefined` se non c'è una casa di prova
 * (o se i dati dell'app finirebbero fuori da lì: `XDG_DATA_HOME` della persona che lancia): allora non si scrive niente,
 * perché sarebbe la casa vera.
 */
export function cartellaModelliDiProva() {
	const casa = process.env.REASONANCE_E2E_HOME;
	if (!casa) return undefined;
	const dati = process.env.XDG_DATA_HOME || join(casa, '.local', 'share');
	if (!resolve(dati).startsWith(resolve(casa) + sep)) return undefined;
	return join(dati, 'com.reasonance.app', 'models');
}

/**
 * Chiede al lato Rust di scaricare un modello della voce, come fa la pagina (`voice_model_download`, canale dell'avanzamento
 * compreso), e dice com'è finita: `'ok'` o il messaggio d'errore. Con un modello già installato (anche «per finta») torna subito.
 */
export async function scaricaModello(id) {
	return browser.execute(
		(i) =>
			window.__TAURI_INTERNALS__
				.invoke('voice_model_download', {
					id: i,
					onProgress: `__CHANNEL__:${window.__TAURI_INTERNALS__.transformCallback(() => {})}`
				})
				.then(
					() => 'ok',
					(e) => String(e)
				),
		id
	);
}

/** Mette nella casa di prova un modello della voce «installato per finta» (file finti, nomi veri). Vedi `FILE_DEI_MODELLI`. */
export function installaModelloFinto(id) {
	const cartella = cartellaModelliDiProva();
	if (!cartella) throw new Error('nessuna casa di prova: non si installa niente nella casa vera');
	const file = FILE_DEI_MODELLI[id];
	if (!file) throw new Error(`modello senza file noti: ${id}`);
	for (const f of file) {
		const p = join(cartella, id, f);
		mkdirSync(dirname(p), { recursive: true });
		writeFileSync(p, 'finto');
	}
}

/** Le Impostazioni (una finestra sopra il lavoro), sulla sezione chiesta. */
export async function impostazioni(sezione) {
	await campo();
	const tasto = await $('.barra-titolo__impostazioni');
	await tasto.waitForClickable({ timeout: 10_000 });
	await tasto.click();
	await $('dialog.impostazioni[open]').waitForExist({ timeout: 10_000 });
	if (sezione) {
		const tab = await perTesto('dialog.impostazioni .impostazioni__sezioni button', sezione);
		// la finestra entra crescendo: un clic calcolato a metà entrata cade sul velo, e il velo la chiude (registro, 10/12/2026)
		await aspettaFermo(tab);
		await tab.click();
		await browser.waitUntil(async () => (await tab.getAttribute('aria-current')) === 'true', {
			timeout: 5_000,
			timeoutMsg: `la sezione «${sezione}» non si apre`
		});
	}
}

export async function chiudiImpostazioni() {
	await (await $('button[aria-label="Chiudi le impostazioni"]')).click();
	await browser.waitUntil(async () => !(await $('dialog.impostazioni[open]').isExisting()), {
		timeout: 5_000,
		timeoutMsg: 'le Impostazioni non si chiudono'
	});
}

/**
 * Un modello dentro la riga della sua AI nel menu aperto, per nome: «Sonnet» vale anche per «Sonnet 5.5». L'elenco vero
 * della CLI (#350, `cli_models`) arriva qualche secondo dopo l'avvio, con le versioni nei nomi; prima ci sono gli alias.
 */
export async function modelloNelMenu(ai, nome, { timeout = 15_000 } = {}) {
	const sel = `#menu-ai [aria-label="Modelli di ${ai}"] [role=radio]`;
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const el of await $$(sel)) {
				const t = String(await el.getProperty('textContent'))
					.replace(/\s+/g, ' ')
					.trim();
				if (t === nome || t.startsWith(`${nome} `)) {
					trovato = el;
					return true;
				}
			}
			return false;
		},
		{ timeout, timeoutMsg: `nel menu di ${ai} non c'è il modello «${nome}»` }
	);
	return trovato;
}

/**
 * I processi `codex app-server` di questa casa di prova (#421), uno per albero: `codex` è uno script di Node che lancia il binario
 * vero, e i due sono lo stesso app-server. Quelli di altre case (un'altra prova, chi lavora su questo computer) non contano, e uno
 * finito ma non ancora raccolto non è acceso. Solo Linux (`/proc`).
 */
export function processiAppServer(casa = process.env.REASONANCE_E2E_HOME) {
	const nostri = new Map();
	for (const d of readdirSync('/proc')) {
		if (!/^\d+$/.test(d)) continue;
		try {
			const argv = readFileSync(`/proc/${d}/cmdline`, 'utf8').split('\0');
			if (!argv.includes('app-server') || !argv.some((a) => /codex/.test(a))) continue;
			if (!readFileSync(`/proc/${d}/environ`, 'utf8').split('\0').includes(`HOME=${casa}`))
				continue;
			const stat = readFileSync(`/proc/${d}/stat`, 'utf8');
			const s = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
			if (s[0] === 'Z') continue;
			nostri.set(Number(d), Number(s[1]));
		} catch {
			/* finito nel frattempo, o non nostro */
		}
	}
	return [...nostri.keys()].filter((p) => !nostri.has(nostri.get(p))).sort();
}
