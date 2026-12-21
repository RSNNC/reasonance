import { $, $$, browser, expect } from '@wdio/globals';
import { execFileSync, spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { campo, conClaude, log, perTesto } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// La giornata tipo con due progetti (#426, regola 9 di CLAUDE.md): chi lavora a due cose apre Reasonance nel primo
// (`cd sito-statico && reasonance .`), poi da un altro terminale `cd bottega-npm && reasonance .`. Reasonance è una sola finestra
// (istanza unica, #404): la seconda chiamata esce, e la sua cartella arriva qui. La persona si aspetta di trovarci il secondo
// progetto, di poter tornare al primo con la sua conversazione, e che il lavoro che l'AI sta facendo in un progetto non sparisca
// perché dal terminale ha aperto l'altro.
//
// Gruppo «la giornata tipo con due progetti» di `senza-account.mjs`; Claude vera col finto modello (`PROVA-LENTO <secondi>`).

const PROGETTO = process.env.REASONANCE_E2E_GIORNATA;
const ALTRO = process.env.REASONANCE_E2E_ALTRO_PROGETTO;
const LANCIATORE = process.env.REASONANCE_E2E_BINARIO;
const LANCIATORE_ALTRO = process.env.REASONANCE_E2E_BINARIO_ALTRO;
const FOTO = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/giornata-tipo-due-progetti'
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
const domande = () => $$('#turni .turno__domanda');
const occupata = async () => (await (await log()).getAttribute('aria-busy')) === 'true';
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
const testata = async () => testo(await $('.conversazione__testa'));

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

/** `cd <progetto> && reasonance .` da un altro terminale: esce da sola (istanza unica) e passa la cartella a questa finestra. */
async function reasonanceDaUnAltroTerminale(lanciatore) {
	const prima = processiApp();
	const seconda = spawn(lanciatore, ['.'], { stdio: 'ignore', detached: true });
	const uscita = await new Promise((ok) => {
		const t = setTimeout(() => ok('ancora viva'), 15_000);
		seconda.on('exit', (code) => {
			clearTimeout(t);
			ok(code);
		});
	});
	if (uscita === 'ancora viva')
		try {
			process.kill(-seconda.pid);
		} catch {
			/* già finita */
		}
	expect(uscita).toBe(0);
	await pausa(1000);
	expect(processiApp()).toEqual(prima);
}

// le parole dell'avviso (`messages/it.json`, lavoro_da_fuori_*)
const AVVISO_LAVORA = 'sta lavorando in sito-statico';
const APRI_LO_STESSO = 'Apri bottega-npm lo stesso';

/** L'avviso che contiene `parte`, quando compare. */
async function avvisoCon(parte) {
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const a of await $$('.avviso')) if ((await testo(a)).includes(parte)) trovato = a;
			return !!trovato;
		},
		{ timeout: 15_000, timeoutMsg: `nessun avviso dice «${parte}»` }
	);
	return trovato;
}

/** Il primo progetto dalla sua tessera di «I tuoi progetti» (menu del progetto): riapre la sua ultima chat. */
async function alProgetto(nome) {
	await (await $('.testata__progetto')).click();
	await (await perTesto('#menu-progetto .menu__voce b', 'I tuoi progetti')).click();
	const tessera = await $(`button.tessera[title="${nome}"]`);
	await tessera.waitForDisplayed({ timeout: 20_000, timeoutMsg: `la tessera di ${nome} non c’è` });
	await tessera.click();
}

describe('La giornata tipo con due progetti (#426)', () => {
	let finto;

	before(async function () {
		if (!PROGETTO || !ALTRO || !LANCIATORE || !LANCIATORE_ALTRO) this.skip();
		rmSync(FOTO, { recursive: true, force: true });
		finto = await avviaFinto('modello');
	});

	after(async () => {
		await finto?.ferma();
	});

	it('nel primo progetto si lavora come sempre', async () => {
		await campo();
		await conClaude();
		await invia('Che cosa c’è in questa cartella?');
		await aspettaRisposte(1);
		expect(await testata()).toContain('sito-statico');
		await foto('il-primo-progetto');
	});

	it('`reasonance .` nel secondo progetto, da un altro terminale: nessuna app in più, e la finestra passa al secondo progetto', async () => {
		const finestre = (await browser.getWindowHandles()).length;
		await reasonanceDaUnAltroTerminale(LANCIATORE_ALTRO);
		expect((await browser.getWindowHandles()).length).toBe(finestre);
		await browser.waitUntil(async () => (await testata()).includes('bottega-npm'), {
			timeout: 15_000,
			timeoutMsg: 'la finestra non è passata al secondo progetto'
		});
		// la casa del secondo progetto: a destra il progetto (un npm spento: «Avvia il progetto»), non il sito del primo
		await browser.waitUntil(
			async () => (await testo(await $('#palco'))).includes('Avvia il progetto'),
			{ timeout: 20_000, timeoutMsg: 'a destra non c’è il secondo progetto' }
		);
		expect(await testo(await $('#palco'))).not.toMatch(GERGO);
		await foto('il-secondo-progetto');
	});

	it('si torna al primo progetto, con la sua conversazione', async () => {
		await alProgetto('sito-statico');
		await browser.waitUntil(async () => (await testata()).includes('sito-statico'), {
			timeout: 15_000,
			timeoutMsg: 'non si torna al primo progetto'
		});
		expect(await testo(await $('#turni'))).toContain('Che cosa c’è in questa cartella?');
		await foto('di-nuovo-nel-primo');
	});

	it('mentre l’AI lavora nel primo, `reasonance .` nel secondo non ferma il lavoro: lo dice, e il secondo si apre solo se lo chiedi', async () => {
		await invia('PROVA-LENTO 15 Rifammi la pagina degli orari');
		await browser.waitUntil(occupata, {
			timeout: 30_000,
			timeoutMsg: 'l’AI non si è messa al lavoro'
		});
		await pausa(1500);
		await reasonanceDaUnAltroTerminale(LANCIATORE_ALTRO);
		const avviso = await avvisoCon(AVVISO_LAVORA);
		await foto('il-secondo-mentre-lavora');
		// il lavoro va avanti: la finestra resta dove l'AI lavora
		expect(await testata()).toContain('sito-statico');
		expect(await occupata()).toBe(true);
		await expect(await avviso.$(`button=${APRI_LO_STESSO}`)).toBeDisplayed();
		await aspettaRisposte(2, { timeout: 60_000 });
		const ultima = (await $$('#turni > li')).at(-1);
		expect(await (await ultima.$('[data-interrotta]')).isExisting()).toBe(false);
		await foto('il-lavoro-finito');
	});

	it('«Apri … lo stesso» apre il secondo progetto; il lavoro nel primo si ferma e lo dice, con «Riprova»', async () => {
		await invia('PROVA-LENTO 30 E la pagina dei prezzi');
		await browser.waitUntil(occupata, {
			timeout: 30_000,
			timeoutMsg: 'l’AI non si è messa al lavoro'
		});
		await pausa(1500);
		await reasonanceDaUnAltroTerminale(LANCIATORE_ALTRO);
		const avviso = await avvisoCon(AVVISO_LAVORA);
		await (await avviso.$(`button=${APRI_LO_STESSO}`)).click();
		await browser.waitUntil(async () => (await testata()).includes('bottega-npm'), {
			timeout: 15_000,
			timeoutMsg: '«Apri … lo stesso» non apre il secondo progetto'
		});
		await foto('aperto-lo-stesso');
		await alProgetto('sito-statico');
		await browser.waitUntil(async () => (await testata()).includes('sito-statico'), {
			timeout: 15_000
		});
		await pausa(1000);
		const ultima = (await $$('#turni > li')).at(-1);
		expect(await testo(ultima)).toContain('Fermato quando hai cambiato chat');
		await expect(await ultima.$('button=Riprova')).toBeDisplayed();
		expect(await testo(await $('#turni'))).not.toMatch(GERGO);
		await foto('il-primo-fermato-con-riprova');
	});
});
