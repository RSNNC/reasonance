import { $, $$, browser, expect } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import { readlinkSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { campo, conClaude, log, nuovaChat, perTesto } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// La giornata tipo (#426), la seconda strada: l'app aperta **dal menu** del computer, come la apre chi non usa il terminale. Nessuna
// cartella: l'app parte nella casa della persona, senza argomenti, e il progetto nasce con la prima domanda («Come chiamo la
// cartella?»). Come nella prima giornata (`giornata-tipo.e2e.js`): Claude vera col finto modello, i gesti sbagliati (Invia a campo
// vuoto, doppio clic su «Crea e comincia», la finestra stretta a metà lavoro), e si guarda ciò che vede la persona.

const CASA = process.env.REASONANCE_E2E_GIORNATA_CASA;
const PORTA = 18791;
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/giornata-tipo-dal-menu');

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

let n = 0;
async function foto(nome) {
	await pausa(400);
	n++;
	await browser.saveScreenshot(resolve(FOTO, `${String(n).padStart(2, '0')}-${nome}.png`));
}

function pidApp() {
	const righe = execFileSync('pgrep', ['-n', '-f', 'target/debug/reasonance'], {
		encoding: 'utf8'
	}).trim();
	return Number(righe.split('\n').at(-1));
}

const risposte = () => $$('#turni > li.turno[data-risposta]');
const domande = () => $$('#turni .turno__domanda');

async function aspettaRisposta(k, { contiene } = {}) {
	await browser.waitUntil(
		async () => {
			const r = await risposte();
			return (
				r.length >= k &&
				(await (await log()).getAttribute('aria-busy')) === 'false' &&
				(!contiene || (await testo(r[k - 1])).includes(contiene))
			);
		},
		{
			timeout: 120_000,
			interval: 500,
			timeoutMsg: `la risposta ${k}${contiene ? ` con «${contiene}»` : ''} non è arrivata`
		}
	);
}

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

/** Quanto la pagina dell'app scorre di lato (0 = niente barra orizzontale). */
const scorreDiLato = () =>
	browser.execute(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);

describe('La giornata tipo dal menu (#426): l’app aperta senza cartella, il progetto nasce dalla prima domanda', () => {
	let finto;

	before(async function () {
		if (!CASA) this.skip();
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

	it('dal menu l’app parte nella casa della persona, senza un progetto aperto', async () => {
		expect(readlinkSync(`/proc/${pidApp()}/cwd`)).toBe(CASA);
		await campo();
		await foto('apertura');
		// la casa: i progetti (nessuno ancora) e la chat nuova; nessun progetto nella testata
		expect(await $$('#turni .turno__domanda')).toHaveLength(0);
	});

	it('Invia a campo vuoto non fa niente e non rompe niente', async () => {
		await conClaude();
		const invia = await $('button[aria-label="Invia"]');
		if (await invia.isClickable().catch(() => false)) await invia.click();
		await pausa(800);
		expect(
			await browser.execute(() => document.querySelector('dialog[open]')?.textContent ?? '')
		).toBe('');
		expect(await domande()).toHaveLength(0);
	});

	it('la prima domanda chiede il nome della cartella; il doppio clic su «Crea e comincia» fa un progetto e una domanda', async () => {
		const c = await campo();
		await c.setValue(`PROVA-SITO ${PORTA} fammi il sito della pasticceria e accendilo`);
		await (await $('button[aria-label="Invia"]')).click();
		const crea = await perTesto('dialog[open] button', 'Crea e comincia', { timeout: 10_000 });
		await foto('come-chiamo-la-cartella');
		await crea.doubleClick().catch(() => crea.click());
		await aspettaRisposta(1, { contiene: `localhost:${PORTA}` });
		expect(await domande()).toHaveLength(1);
		expect(await $$('dialog[open]')).toHaveLength(0);
		await foto('prima-risposta');
	});

	it('l’anteprima mostra il sito che l’agente ha acceso nella cartella nuova', async () => {
		await (await perTesto('#palco [role="tab"]', 'La pagina', { timeout: 15_000 })).click();
		// la cartella nuova è vuota: il server dell'agente mostra l'elenco dei file, e mai Reasonance stessa (#425)
		await browser
			.waitUntil(async () => /Directory listing/.test(await testoNellAnteprima()), {
				timeout: 30_000,
				interval: 1000
			})
			.catch(async () => {
				await foto('il-sito-non-si-vede');
				throw new Error(
					`l’anteprima non mostra il sito acceso dall’agente su ${PORTA}: «${(await testoNellAnteprima()).slice(0, 200)}»`
				);
			});
		expect(await testoNellAnteprima()).not.toContain('POST /mcp');
		await foto('il-sito-nell-anteprima');
	});

	it('la finestra stretta a 800×600 a metà lavoro: niente barra di lato, il campo resta raggiungibile', async () => {
		await browser.setWindowSize(800, 600);
		await pausa(1200);
		const c = await campo();
		await c.setValue('Grazie, e adesso?');
		await (await $('button[aria-label="Invia"]')).click();
		await pausa(300);
		expect(await scorreDiLato()).toBeLessThanOrEqual(0);
		await foto('stretta-mentre-lavora');
		await aspettaRisposta(2);
		expect(await scorreDiLato()).toBeLessThanOrEqual(0);
		await foto('stretta-finito');
		await browser.setWindowSize(1440, 900);
	});

	it('chiusa e riaperta dal menu, torna la sua chat; nella casa c’è la tessera del progetto nuovo', async () => {
		// riaprendo l'app torna la chat aperta (#382): la persona ritrova dove era rimasta
		await browser.reloadSession();
		await campo();
		expect(readlinkSync(`/proc/${pidApp()}/cwd`)).toBe(CASA);
		await browser.waitUntil(async () => (await domande()).length === 2, {
			timeout: 20_000,
			timeoutMsg: 'riaperta dal menu, l’app non riporta la chat di prima con le sue due domande'
		});
		await foto('riaperta-la-chat');
		// una chat nuova: la casa, con la tessera del progetto nato dalla prima domanda, che riporta alla sua chat
		await nuovaChat();
		// la tessera del progetto (l'altra tessera della casa è «Apri una cartella»): il nome è quello confermato alla prima domanda
		const tessera = await $('button.tessera[title^="PROVA-SITO"]');
		await tessera.waitForDisplayed({
			timeout: 20_000,
			timeoutMsg: 'nella casa non c’è la tessera del progetto creato'
		});
		expect(await $$('button.tessera[title^="PROVA-SITO"]')).toHaveLength(1);
		await foto('la-casa-col-progetto');
		await tessera.click();
		await browser.waitUntil(async () => (await domande()).length === 2, {
			timeout: 20_000,
			timeoutMsg: 'la tessera non riporta alla chat del progetto con le sue due domande'
		});
	});
});
