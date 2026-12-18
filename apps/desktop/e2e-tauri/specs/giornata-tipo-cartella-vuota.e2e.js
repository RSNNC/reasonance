import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, readlinkSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { campo, conClaude, log, perTesto } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// La giornata tipo in una cartella vuota (#426, regola 9 di CLAUDE.md): chi comincia un progetto da zero fa `mkdir orto && cd orto &&
// reasonance .`. La prima domanda lavora lì (nessuna cartella nuova), «La pagina» e «La cartella» dicono che non c'è ancora niente
// senza sembrare un errore, e quando l'agente scrive la pagina questa compare da sola, come promette il pannello («Se Claude fa una
// pagina, compare qui da sola»).
//
// Gruppo «la giornata tipo in una cartella vuota» di `senza-account.mjs`; Claude vera col finto modello: `PROVA-PAGINA` fa scrivere
// all'agente un `index.html` con lo strumento dei comandi.

const PROGETTO = process.env.REASONANCE_E2E_GIORNATA;
const SPIA = 'GIORNATA-TIPO-PAGINA';
const FOTO = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/giornata-tipo-cartella-vuota'
);
const GERGO =
	/os error|No such file|ENOENT|Could not connect|Connection refused|undefined|\[object/;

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
async function aspettaRisposte(k) {
	await browser.waitUntil(
		async () =>
			(await risposte()).length >= k && (await (await log()).getAttribute('aria-busy')) === 'false',
		{ timeout: 120_000, interval: 500, timeoutMsg: `le risposte non sono arrivate a ${k}` }
	);
}
async function invia(domanda) {
	const c = await campo();
	await c.setValue(domanda);
	await (await $('button[aria-label="Invia"]')).click();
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
const cosaSiVede = async () => `${await testo(await $('#palco'))}\n${await testoNellAnteprima()}`;
const scheda = async (nome) =>
	(await perTesto('#palco [role="tab"]', nome, { timeout: 15_000 })).click();

describe('La giornata tipo in una cartella vuota (#426)', () => {
	let finto;

	before(async function () {
		if (!PROGETTO) this.skip();
		rmSync(FOTO, { recursive: true, force: true });
		finto = await avviaFinto('modello');
	});

	after(async () => {
		await finto?.ferma();
	});

	it('prima della prima domanda a destra c’è la cartella senza pagina, non «I tuoi progetti» (#426, decisione del 18/12)', async () => {
		await campo();
		await browser.waitUntil(async () => await (await $('#palco')).isDisplayed(), {
			timeout: 20_000,
			timeoutMsg:
				'aperta in una cartella vuota, la destra non mostra il progetto prima della prima domanda'
		});
		await expect($('#progetti-titolo')).not.toBeDisplayed();
		// la ricerca finisce: la cartella dice che non ha una pagina, con parole sue e senza un errore
		await browser.waitUntil(
			async () => (await testo(await $('#palco'))).includes('Questa cartella non ha una pagina'),
			{ timeout: 20_000, timeoutMsg: 'la cartella vuota non dice che non ha una pagina' }
		);
		const visto = await testo(await $('#palco'));
		expect(visto).toContain(
			'I file li trovi in «La cartella». Se Claude fa una pagina, compare qui da sola.'
		);
		expect(visto).not.toMatch(GERGO);
		// la storia comincia con la prima richiesta: è spenta, e dice perché
		const storia = await perTesto('#palco [role="tab"]', 'La storia');
		expect(await storia.getAttribute('aria-disabled')).toBe('true');
		expect(await storia.getAttribute('title')).toBe('La storia comincia con la prima richiesta');
		// una cartella vuota comincia da zero: gli esempi sono quelli di sempre
		expect(await testo(await $('.casa__esempi ul'))).toContain('Una pagina per il negozio');
		await foto('casa-col-progetto-cartella-vuota');
	});

	it('la prima domanda lavora nella cartella vuota, senza chiederne una nuova', async () => {
		const pid = Number(
			execFileSync('pgrep', ['-n', '-f', 'target/debug/reasonance'], { encoding: 'utf8' }).trim()
		);
		expect(readlinkSync(`/proc/${pid}/cwd`)).toBe(PROGETTO);
		await campo();
		await conClaude();
		await foto('apertura');
		await invia('Che cosa possiamo fare qui?');
		await pausa(1500);
		const finestra = await browser.execute(
			() => document.querySelector('dialog[open]')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
		);
		expect(finestra).toBe('');
		await aspettaRisposte(1);
		expect(await testo(await $('.conversazione__testa'))).toContain('orto');
	});

	it('«La pagina» e «La cartella» dicono che non c’è ancora niente, senza un errore', async () => {
		await scheda('La pagina');
		await pausa(1500);
		await foto('la-pagina-di-una-cartella-vuota');
		expect(await cosaSiVede()).not.toMatch(GERGO);
		await scheda('La cartella');
		await pausa(1500);
		await foto('la-cartella-vuota');
		expect(await testo(await $('#palco'))).not.toMatch(GERGO);
	});

	it('l’agente scrive la pagina, e la pagina compare da sola', async () => {
		await scheda('La pagina');
		await invia('PROVA-PAGINA fammi una pagina per il mio orto');
		await aspettaRisposte(2);
		expect(existsSync(join(PROGETTO, 'index.html'))).toBe(true);
		await browser
			.waitUntil(async () => (await cosaSiVede()).includes(SPIA), {
				timeout: 30_000,
				interval: 1000
			})
			.catch(async () => {
				await foto('la-pagina-non-compare');
				throw new Error(
					`la pagina scritta dall’agente non compare da sola; si vede: «${(await cosaSiVede()).slice(0, 300)}»`
				);
			});
		await foto('la-pagina-compare-da-sola');
	});
});
