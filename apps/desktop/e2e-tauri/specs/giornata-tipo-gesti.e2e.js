import { $, $$, browser, expect } from '@wdio/globals';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { campo, conClaude, log, perTesto } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// La giornata tipo, i gesti sbagliati (#426, regola 9 di CLAUDE.md): ciò che una persona fa davvero e che chi scrive una prova
// non fa mai. Mentre l'AI lavora scrive la domanda dopo e preme Invio, guarda altro; chiude l'app a metà di un lavoro e la riapre;
// il sito che l'agente aveva acceso si spegne (il terminale chiuso, il computer che dorme); lancia `reasonance .` una seconda
// volta; sposta la cartella del progetto con l'app aperta.
//
// Stesso avvio della giornata tipo (`cd sito-statico && reasonance .`, gruppo «la giornata tipo, i gesti sbagliati» di
// `senza-account.mjs`), Claude Code vera col finto modello: `PROVA-LENTO <secondi>` fa tardare la risposta, `PROVA-SITO <porta>`
// fa accendere il sito all'agente. Una foto per passo in `screenshot-app-test/giornata-tipo-gesti/`.

const PROGETTO = process.env.REASONANCE_E2E_GIORNATA;
const LANCIATORE = process.env.REASONANCE_E2E_BINARIO;
const ARGOMENTI = JSON.parse(process.env.REASONANCE_E2E_ARGOMENTI ?? '[]');
const APERTI = process.env.REASONANCE_E2E_APRI;
const PORTA = 18792;
const SPIA = 'GIORNATA-TIPO-SITO';
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/giornata-tipo-gesti');

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

let n = 0;
async function foto(nome) {
	await pausa(400);
	n++;
	await browser.saveScreenshot(resolve(FOTO, `${String(n).padStart(2, '0')}-${nome}.png`));
}

const risposte = () => $$('#turni > li.turno[data-risposta]');
const domande = () => $$('#turni .turno__domanda');
const occupata = async () => (await (await log()).getAttribute('aria-busy')) === 'true';

/** Aspetta `k` risposte a turno finito. */
async function aspettaRisposte(k, { timeout = 120_000 } = {}) {
	await browser.waitUntil(async () => (await risposte()).length >= k && !(await occupata()), {
		timeout,
		interval: 500,
		timeoutMsg: `le risposte non sono arrivate a ${k}`
	});
}

async function invia(domanda) {
	const c = await campo();
	await c.setValue(domanda);
	await (await $('button[aria-label="Invia"]')).click();
}

/** I processi dell'app sotto prova (il binario di debug). */
function processiApp() {
	try {
		return execFileSync('pgrep', ['-f', 'target/debug/reasonance'], { encoding: 'utf8' })
			.trim()
			.split('\n')
			.filter(Boolean);
	} catch {
		return [];
	}
}

/** Ciò che si legge nella pagina dentro l'anteprima ('' se non c'è). */
async function testoNellAnteprima() {
	const cornice = await $('#palco iframe');
	if (!(await cornice.isExisting())) return '';
	try {
		await browser.switchFrame(cornice);
		return String(await browser.execute(() => document.body?.innerText ?? ''));
	} catch {
		return '';
	} finally {
		await browser.switchFrame(null);
	}
}
const cosaSiVede = async () => `${await testo(await $('#palco'))}\n${await testoNellAnteprima()}`;

async function laPagina() {
	await (await perTesto('#palco [role="tab"]', 'La pagina', { timeout: 15_000 })).click();
}

/** Le parole di una libreria o del sistema che una persona non deve mai leggere. */
const GERGO =
	/os error|No such file|ENOENT|Could not connect|Connection refused|undefined|\[object/;

/**
 * Riaperta nel progetto (`reasonance .`) la casa è quella del progetto, con a destra il suo sito (#426): la chat di prima sta nella tessera di
 * «I tuoi progetti», che si raggiunge dal menu del progetto («Aprirne uno riapre la sua ultima chat»).
 */
async function allaChatDiPrima() {
	await (
		await $('#palco')
	).waitForDisplayed({
		timeout: 20_000,
		timeoutMsg: 'riaperta nel progetto, la destra non mostra il progetto'
	});
	await (await $('.testata__progetto')).click();
	await (await perTesto('#menu-progetto .menu__voce b', 'I tuoi progetti')).click();
	const tessera = await $('button.tessera[title="sito-statico"]');
	await tessera.waitForDisplayed({ timeout: 20_000 });
	await tessera.click();
}

describe('La giornata tipo, i gesti sbagliati (#426)', () => {
	let finto;

	before(async function () {
		if (!PROGETTO) this.skip();
		rmSync(FOTO, { recursive: true, force: true });
		finto = await avviaFinto('modello');
	});

	after(async () => {
		await finto?.ferma();
		try {
			execFileSync('pkill', ['-f', `http.server ${PORTA}`]);
		} catch {
			/* già spento */
		}
	});

	it('Ctrl N nella casa col progetto non perde la cartella né il sito che si guarda (#426)', async () => {
		await campo();
		// il sito della cartella si mostra da «Mostra il sito della cartella» (c'è un index.html, nessun server)
		await (
			await perTesto('#palco .spento__scelta b', 'Mostra il sito della cartella', {
				timeout: 20_000
			})
		).click();
		await browser.waitUntil(async () => await (await $('#palco iframe')).isExisting(), {
			timeout: 20_000,
			timeoutMsg: 'il sito della cartella non si vede'
		});
		const prima = await browser.execute(() => document.querySelector('#palco iframe')?.src ?? '');
		await browser.keys(['Control', 'n']);
		await pausa(1500);
		// la chat è la stessa (era già nuova), la cartella resta, il sito non si spegne e non si ricarica
		expect(await testo(await $('.conversazione__testa'))).toContain('sito-statico');
		expect(await browser.execute(() => document.querySelector('#palco iframe')?.src ?? '')).toBe(
			prima
		);
		await expect($('#progetti-titolo')).not.toBeDisplayed();
		await foto('ctrl-n-nella-casa-col-progetto');
	});

	it('mentre l’AI lavora: la domanda dopo si scrive, Invio la manda una volta sola e non la perde, e l’AI la legge (#396)', async () => {
		await campo();
		await conClaude();
		await invia('PROVA-LENTO 12 Che cosa c’è in questa cartella?');
		await browser.waitUntil(occupata, {
			timeout: 30_000,
			timeoutMsg: 'l’AI non si è messa al lavoro'
		});
		// la persona non aspetta: scrive la domanda dopo, preme Invio, clicca anche Invia, guarda la cartella
		const c = await campo();
		await c.setValue('E quanti file ci sono?');
		await browser.keys('Enter');
		await (await $('button[aria-label="Invia"]')).click().catch(() => {});
		// (#396) il messaggio sta nella chat «in attesa», una volta sola (Invio e il clic non lo mandano due volte), e il campo è libero per il prossimo
		await browser.waitUntil(async () => (await $$('#turni .attesa')).length >= 1, {
			timeout: 10_000,
			timeoutMsg: 'il messaggio scritto mentre l’AI lavora non è nella chat'
		});
		expect((await $$('#turni .attesa')).length).toBe(1);
		expect(await (await campo()).getValue()).toBe('');
		const cartella = await perTesto('#palco [role="tab"]', 'La cartella').catch(() => null);
		if (cartella) await cartella.click();
		await foto('mentre-lavora');
		// l'AI lo legge: nello stesso turno (preso, dentro la risposta) o, finito quello, come un turno suo. Si aspetta che ogni turno abbia la sua risposta e che nessuno lavori
		const letto = async () => {
			const turni = await $$('#turni > li.turno');
			return (
				!(await occupata()) &&
				(await $$('#turni .attesa:not(.attesa--presa)')).length === 0 &&
				turni.length >= 1 &&
				(await risposte()).length === turni.length
			);
		};
		await browser.waitUntil(letto, {
			timeout: 120_000,
			interval: 500,
			timeoutMsg: 'il messaggio scritto nel frattempo non è stato letto'
		});
		await pausa(1500);
		await browser.waitUntil(letto, { timeout: 60_000, interval: 500 });
		const testi = [];
		for (const d of await domande()) testi.push(await testo(d));
		await foto('la-domanda-dopo-letta');
		expect(testi.filter((t) => t.includes('E quanti file ci sono?')).length).toBe(1);
		expect(testi.length).toBe(2);
		expect(await (await campo()).getValue()).toBe('');
	});

	it('chiusa a metà di un lavoro e riaperta: la chat torna, non resta «al lavoro» e si continua', async () => {
		await invia('PROVA-LENTO 40 Rifammi la pagina degli orari');
		await browser.waitUntil(occupata, {
			timeout: 30_000,
			timeoutMsg: 'l’AI non si è messa al lavoro'
		});
		await pausa(1500);
		await browser.reloadSession();
		await campo();
		await foto('riaperta-dopo-chiusa-a-meta');
		await allaChatDiPrima();
		await browser.waitUntil(async () => (await domande()).length >= 2, {
			timeout: 15_000,
			timeoutMsg: 'la chat di prima non è tornata'
		});
		const nDomande = (await domande()).length;
		await pausa(3000);
		await foto('la-chat-lasciata-a-meta');
		expect(await occupata()).toBe(false);
		const visto = await testo(await $('#turni'));
		expect(visto).not.toMatch(GERGO);
		// la domanda lasciata a metà dice perché non ha risposta, e si può riprovare (prima: niente sotto la domanda)
		const ultima = (await $$('#turni > li')).at(-1);
		expect(await testo(await ultima.$('[data-interrotta]'))).toContain(
			'Fermato quando Reasonance si è chiusa'
		);
		await expect(await ultima.$('button=Riprova')).toBeDisplayed();
		// e si continua a lavorare
		await invia('Ci sei ancora?');
		await browser.waitUntil(async () => (await domande()).length === nDomande + 1, {
			timeout: 15_000
		});
		await browser.waitUntil(async () => !(await occupata()), { timeout: 120_000 });
		await foto('si-continua');
	});

	it('il sito che l’agente aveva acceso si spegne: la pagina resta, e un suo link non porta a una pagina d’errore in gergo', async () => {
		// la pagina resta com'era quando il server si spegne (`Finestra.#cercaServer`, «era acceso: la pagina resta com'è»): Claude
		// Code spegne spesso i suoi server a fine turno, e una pagina «spenta» dopo ogni turno sarebbe peggio. Ma la persona ci clicca
		const prima = (await risposte()).length;
		await invia(`PROVA-SITO ${PORTA} accendimi il sito`);
		await aspettaRisposte(prima + 1);
		await laPagina();
		await browser.waitUntil(async () => (await cosaSiVede()).includes(SPIA), {
			timeout: 30_000,
			interval: 1000,
			timeoutMsg: 'l’anteprima non mostra il sito acceso dall’agente'
		});
		await foto('il-sito-acceso');
		execFileSync('pkill', ['-f', `http.server ${PORTA}`]);
		await pausa(12_000);
		await foto('il-sito-spento-da-solo');
		const cornice = await $('#palco iframe');
		await browser.switchFrame(cornice);
		await (await $('a=Gli orari')).click();
		await browser.switchFrame(null);
		await pausa(3000);
		await foto('un-link-col-sito-spento');
		expect(await cosaSiVede()).not.toMatch(GERGO);
	});

	it('`reasonance .` lanciata una seconda volta non apre un’altra app', async () => {
		const prima = processiApp();
		const finestre = (await browser.getWindowHandles()).length;
		const seconda = spawn(LANCIATORE, ARGOMENTI, { stdio: 'ignore', detached: true });
		const uscita = await new Promise((ok) => {
			const t = setTimeout(() => ok('ancora viva'), 15_000);
			seconda.on('exit', (code) => {
				clearTimeout(t);
				ok(code);
			});
		});
		if (uscita === 'ancora viva') {
			try {
				process.kill(-seconda.pid);
			} catch {
				/* già finita */
			}
		}
		expect(uscita).toBe(0);
		await pausa(1000);
		expect(processiApp()).toEqual(prima);
		expect((await browser.getWindowHandles()).length).toBe(finestre);
		await foto('dopo-il-secondo-avvio');
	});

	it('la cartella del progetto spostata con l’app aperta: la domanda dopo dice che cosa succede, in parole sue', async () => {
		renameSync(PROGETTO, `${PROGETTO}-spostata`);
		try {
			const prima = (await risposte()).length;
			await invia('Aggiungi una pagina dei contatti');
			await browser.waitUntil(
				async () => !(await occupata()) && (await testo(await $('#turni'))).length > 0,
				{ timeout: 120_000 }
			);
			await pausa(3000);
			await foto('cartella-spostata');
			const visto = await testo(await $('#turni'));
			expect(visto).not.toMatch(GERGO);
			// la scheda dice che la cartella non c'è più (prima: «Claude si è fermato per un errore», e un avviso con «os error 2»)
			expect(visto).toContain('Non trovo la cartella di questa chat');
			expect(await testo(await $('body'))).not.toMatch(/os error/);
			expect((await risposte()).length).toBe(prima + 1);
		} finally {
			if (existsSync(`${PROGETTO}-spostata`)) renameSync(`${PROGETTO}-spostata`, PROGETTO);
		}
		// il «browser del sistema» non è mai stato chiamato da questi gesti
		expect(APERTI && existsSync(APERTI) ? readFileSync(APERTI, 'utf8') : '').toBe('');
	});
});
