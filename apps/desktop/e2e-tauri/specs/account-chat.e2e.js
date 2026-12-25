import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
	aiDellaChat,
	azzeraChat,
	campo,
	confermaCartella,
	impostazioni,
	chiudiImpostazioni,
	invocaApp,
	log,
	perTesto
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #373 — «Fatto quando»: con due account Claude, dall'app vera, si sceglie l'account per la chat e si vede quale risponde.
// Qui senza spendere niente: la Claude vera parla col finto modello (`finto-modello.mjs`, chiavi finte nella casa di prova,
// come `domande.e2e.js`), e Reasonance ha due account aggiunti (due cartelle di configurazione, `REASONANCE_PROFILI_DIR` di
// prova). Si guarda sull'app vera, in WebKitGTK: gli account nelle Impostazioni, «Cambia nome», il menu «Chi lavora con te»
// con una riga per account, la frase della testata («Claude · Lavoro»), e che la conversazione sia finita NELLA CARTELLA
// dell'account scelto (`projects/` dentro la sua cartella: il segno di chi ha risposto) e non in quella dell'altro né nella
// cartella di serie della Claude. Con gli account veri c'è `account-veri.e2e.js`.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/specs/account-chat.e2e.js

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;
const RADICE = process.env.REASONANCE_PROFILI_DIR;
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/account');

async function foto(nome) {
	mkdirSync(FOTO, { recursive: true });
	await browser.saveScreenshot(resolve(FOTO, `vera-${nome}.png`));
}

const testo = async (el) =>
	String(await el.getProperty('textContent'))
		.replace(/\s+/g, ' ')
		.trim();

/** Il primo elemento di `selettore` che contiene `frammento` nel suo testo. */
async function conTesto(selettore, frammento, { timeout = 20_000 } = {}) {
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const el of await $$(selettore)) {
				if ((await testo(el)).includes(frammento)) {
					trovato = el;
					return true;
				}
			}
			return false;
		},
		{ timeout, timeoutMsg: `nessun «${selettore}» con «${frammento}»` }
	);
	return trovato;
}

/** Le sessioni che la Claude ha scritto nella cartella di configurazione (`projects/<cartella>/<sessione>.jsonl`). */
function sessioni(cartella) {
	const progetti = join(cartella, 'projects');
	if (!existsSync(progetti)) return [];
	return readdirSync(progetti).flatMap((d) =>
		readdirSync(join(progetti, d)).filter((f) => f.endsWith('.jsonl'))
	);
}

const dir = mkdtempSync(join(tmpdir(), 'reasonance-corpi-account-'));
let finto;
before(async () => {
	if (!attiva) return;
	finto = await avviaFinto('modello', { corpi: dir });
});
after(() => finto?.ferma());

(attiva ? describe : describe.skip)(
	'Account della stessa AI — app vera, Claude vera contro il finto modello (#373)',
	() => {
		let a;
		let b;
		// la cartella di serie della Claude DELL'APP è quella della casa di prova (la casa vera di chi lancia non si guarda)
		// (senza la casa di prova la prova si salta, ma mocha legge lo stesso il corpo del describe: niente join su undefined)
		const casaDiSerie = join(process.env.REASONANCE_E2E_HOME ?? '', '.claude');

		// le prove di prima, nella stessa casa di prova, possono aver lasciato sessioni nella cartella di serie: qui conta che non ne arrivino altre
		let inCasaDiSerie = 0;

		before(async () => {
			expect(!!RADICE).toBe(true); // wdio.conf.js dà una cartella di prova
			inCasaDiSerie = sessioni(casaDiSerie).length;
			a = await invocaApp('cli_profilo_nuovo', { cli: 'claude' });
			b = await invocaApp('cli_profilo_nuovo', { cli: 'claude' });
			// l'app rilegge gli account all'avvio: la pagina riparte
			await browser.refresh();
			await campo();
		});

		it('le Impostazioni mostrano i due account aggiunti, con il nome di serie, e quello che c’era già', async () => {
			await impostazioni('La tua AI');
			const gruppo = await $('[role="group"][aria-label="Account di Claude"]');
			await gruppo.waitForDisplayed({ timeout: 60_000 });
			await browser.waitUntil(async () => (await gruppo.$$('.imp-riga')).length === 3, {
				timeout: 30_000,
				timeoutMsg: 'gli account non sono tre'
			});
			// col modello finto la Claude risulta collegata (chiave nell'ambiente): tutti e tre «pronti»
			await browser.waitUntil(
				async () => {
					const stati = [];
					for (const r of await gruppo.$$('.imp-riga'))
						stati.push(await r.getAttribute('data-stato'));
					return stati.every((s) => s === 'pronto');
				},
				{ timeout: 60_000, timeoutMsg: 'gli account non risultano tutti pronti' }
			);
			const nomi = [];
			for (const r of await gruppo.$$('.imp-riga .imp-riga__nome'))
				nomi.push((await testo(r)).split('·')[0].trim());
			expect(nomi[0]).toContain('Account del computer');
			expect(nomi[1]).toContain('Account 2');
			expect(nomi[2]).toContain('Account 3');
			await foto('01-impostazioni');
		});

		it('«Cambia nome» dal vivo: il nome si cambia e il nome già usato si rifiuta', async () => {
			const gruppo = await $('[role="group"][aria-label="Account di Claude"]');
			await (await gruppo.$('button[aria-label="Cambia nome di Account 2"]')).click();
			const finestra = await $('dialog[open] input#conto-nome-claude');
			await finestra.waitForDisplayed({ timeout: 10_000 });
			await finestra.setValue('account 3');
			await browser.keys('Enter');
			const errore = await $('dialog[open] #conto-nome-errore-claude');
			await errore.waitForDisplayed({ timeout: 5_000 });
			expect(await testo(errore)).toBe('Un altro account si chiama già così.');
			await foto('02-nome-gia-usato');
			await finestra.setValue('Lavoro');
			await browser.keys('Enter');
			// il nome nuovo è nella riga, e la finestra del nome è chiusa (il fuoco torna al suo comando)
			await conTesto('[role="group"][aria-label="Account di Claude"] .imp-riga__nome', 'Lavoro');
			await chiudiImpostazioni();
		});

		it('la chat nuova: una riga per account nel menu, si sceglie «Lavoro», la frase lo dice', async () => {
			// una chat nuova davvero: nella casa del gruppo (le prove di prima) c'è la chat dell'ultimo spec, che l'app riapre; con la sua storia la prima richiesta sarebbe già un passaggio
			// (una riga «Da qui risponde Claude · Lavoro» sulla prima domanda, oltre a quella di «Account 3» sulla seconda: due righe, tutte e due giuste)
			await azzeraChat();
			await campo();
			const scelta = (await $$('.conversazione__dove .testata__scelta'))[1];
			await scelta.waitForClickable({ timeout: 30_000 });
			await scelta.click();
			const menu = await $('#menu-ai');
			await menu.waitForDisplayed({ timeout: 10_000 });
			// il menu mostra Claude tre volte: la riga di chi c'è adesso porta i modelli, le altre due sono righe
			await conTesto('#menu-ai .menu__voce', 'pronta · Lavoro');
			await conTesto('#menu-ai .menu__voce', 'pronta · Account 3');
			await foto('03-chi-lavora');
			const riga = await conTesto('#menu-ai .menu__voce', 'pronta · Lavoro');
			await riga.click();
			await browser.waitUntil(async () => (await aiDellaChat()) === 'Claude · Lavoro', {
				timeout: 10_000,
				timeoutMsg: `la frase dice «${await aiDellaChat()}»`
			});
		});

		it('la richiesta parte con l’account scelto: la conversazione finisce nella SUA cartella', async () => {
			const c = await campo();
			await c.setValue('Rispondi pure: ciao');
			await (await $('button[aria-label="Invia"]')).click();
			await confermaCartella();
			await browser.waitUntil(
				async () =>
					(await log().getAttribute('aria-busy')) === 'false' &&
					(await $$('#turni > li.turno[data-risposta]')).length >= 1,
				{ timeout: 120_000, interval: 500, timeoutMsg: 'il turno non è finito' }
			);
			expect((await $$('#turni .errore-scheda')).length).toBe(0);
			// chi ha risposto: la sessione sta dentro la cartella di «Lavoro» (a), non in quella di «Account 3» (b), né nella
			// cartella di serie della Claude
			expect(sessioni(join(RADICE, 'claude', a.id)).length).toBe(1);
			expect(sessioni(join(RADICE, 'claude', b.id)).length).toBe(0);
			expect(sessioni(casaDiSerie).length).toBe(inCasaDiSerie); // la cartella di serie non ha ricevuto niente
			expect(await aiDellaChat()).toBe('Claude · Lavoro');
			await foto('04-risposta-di-lavoro');
		});

		it('a chat cominciata l’altro account continua la stessa chat (#345), e con lui la conversazione va nella sua cartella', async () => {
			const scelta = (await $$('.conversazione__dove .testata__scelta'))[1];
			await scelta.click();
			await $('#menu-ai').waitForDisplayed({ timeout: 10_000 });
			const riga = await conTesto('#menu-ai .menu__voce', 'pronta · Account 3');
			expect(await testo(riga)).toContain('riceve le parti principali della chat');
			await foto('05-chi-lavora-a-chat-cominciata');
			await riga.click();
			await browser.waitUntil(async () => (await aiDellaChat()) === 'Claude · Account 3', {
				timeout: 15_000,
				timeoutMsg: `la frase dice «${await aiDellaChat()}»`
			});
			const c = await campo();
			await c.setValue('Un’altra cosa, per favore');
			await (await $('button[aria-label="Invia"]')).click();
			await confermaCartella();
			await browser.waitUntil(
				async () =>
					(await log().getAttribute('aria-busy')) === 'false' &&
					(await $$('#turni > li.turno[data-risposta]')).length >= 2,
				{ timeout: 120_000, interval: 500, timeoutMsg: 'il secondo turno non è finito' }
			);
			// la stessa chat: la riga del cambio dice chi risponde da qui (#345)
			// una riga sola: quella che la domanda ha salvato. La riga in fondo (la scelta, finché la richiesta non c'era) se n'è andata con la sua uscita; se restasse, sarebbe un doppione
			// e la prova lo dice con le righe che vede
			await browser
				.waitUntil(async () => (await $$('[data-cambio-ai]')).length === 1, { timeout: 10_000 })
				.catch(async () => {
					const righe = [];
					for (const r of await $$('[data-cambio-ai]')) righe.push(await testo(r));
					throw new Error(`le righe del cambio non sono una: ${JSON.stringify(righe)}`);
				});
			expect(await testo(await $('[data-cambio-ai]'))).toContain('Account 3');
			expect(sessioni(join(RADICE, 'claude', b.id)).length).toBe(1);
			expect(sessioni(join(RADICE, 'claude', a.id)).length).toBe(1);
			expect(sessioni(casaDiSerie).length).toBe(inCasaDiSerie); // la cartella di serie non ha ricevuto niente
			await foto('06-risposta-di-account-3');
		});

		it('rimuovere «Lavoro»: la sua cartella se ne va con le sue conversazioni, e le altre restano', async () => {
			await impostazioni('La tua AI');
			const gruppo = await $('[role="group"][aria-label="Account di Claude"]');
			await (await gruppo.$('button[aria-label="Rimuovi Lavoro"]')).click();
			await perTesto('dialog[open] button', "Rimuovi l'account").then((x) => x.click());
			await browser.waitUntil(async () => !existsSync(join(RADICE, 'claude', a.id)), {
				timeout: 10_000,
				timeoutMsg: 'la cartella dell’account non è stata tolta'
			});
			expect(existsSync(join(RADICE, 'claude', b.id))).toBe(true);
			await chiudiImpostazioni();
		});
	}
);
