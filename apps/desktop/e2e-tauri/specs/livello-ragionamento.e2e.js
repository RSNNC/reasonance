import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { azzeraChat, campo, confermaCartella, conClaude, itConCli, perTesto } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #417 — il livello di ragionamento, sull'app VERA con la Claude vera e il finto modello (niente account, niente messaggi spesi).
// La Claude vera dice per ogni modello i livelli che ha (`supportedEffortLevels`: «Quanto ragiona» nel menu «Chi lavora con te»);
// scelto «Alto», il primo messaggio parte con `--effort high` e la richiesta che arriva al «modello» lo porta (`output_config.effort`);
// scelto «Massimo» a processo vivo, `apply_flag_settings` lo cambia senza riavviare e la richiesta dopo porta `max`; con Automatico non si
// passa niente (la CLI torna al suo livello di serie, che non è `max`). Il finto modello registra le richieste (`finto-modello.mjs`).
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/specs/livello-ragionamento.e2e.js

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;

const corpi = (dir) =>
	existsSync(dir)
		? readdirSync(dir)
				.filter((f) => f.endsWith('.json') && f.includes('messages'))
				.sort()
		: [];
const leggi = (dir, f) => JSON.parse(readFileSync(join(dir, f), 'utf8') || '{}');
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

const comando = async () => (await $$('.conversazione__dove .testata__scelta'))[1];

/** Apre «Chi lavora con te»; il gruppo dei livelli arriva con l'elenco dei modelli, qualche secondo dopo l'avvio: si riapre finché c'è. */
async function gruppoDeiLivelli() {
	let g;
	await browser.waitUntil(
		async () => {
			const c = await comando();
			if (!(await $('#menu-ai').isExisting())) {
				await c.waitForClickable({ timeout: 10_000 });
				await c.click();
			}
			g = await $('#menu-ai [role="radiogroup"][aria-label="Livello di ragionamento di Claude"]');
			if (await g.isExisting()) return true;
			// a menu aperto le righe restano ferme: si chiude e si riapre perché l'elenco nuovo si veda
			await browser.keys('Escape');
			await browser.pause(700);
			return false;
		},
		{
			timeout: 60_000,
			interval: 300,
			timeoutMsg: 'il menu di Claude non ha il gruppo «Quanto ragiona»: la CLI non dice i livelli?'
		}
	);
	return g;
}

async function scegli(nome) {
	const g = await gruppoDeiLivelli();
	for (const r of await g.$$('[role="radio"]')) if ((await testo(r)) === nome) return r.click();
	throw new Error(`nel gruppo non c'è «${nome}»`);
}

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
	const n = (await $$('#turni > li.turno[data-risposta]')).length;
	await browser.waitUntil(
		async () => {
			if ((await $$('#turni .errore-scheda')).length > 0)
				throw new Error(`l'agente si è fermato: ${await testo(await $('#turni .errore-scheda'))}`);
			return (
				(await $$('#turni > li.turno[data-risposta]')).length >= n &&
				(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false' &&
				(await $$('#turni > li.turno[data-risposta]')).length > 0
			);
		},
		{ timeout: 120_000, interval: 500, timeoutMsg: 'Claude non ha risposto' }
	);
}

(attiva ? describe : describe.skip)('Il livello di ragionamento arriva a Claude (#417)', () => {
	const dir = mkdtempSync(join(tmpdir(), 'reasonance-corpi-livello-'));
	let finto;
	before(async () => {
		finto = await avviaFinto('modello', { corpi: dir });
	});
	after(async () => {
		// la scelta resta nel profilo dell'app (l'ultimo livello): si rimette Automatico, perché le prove dopo trovino la frase com'era
		try {
			await scegli('Automatico');
		} catch {
			/* niente da rimettere */
		}
		await finto?.ferma();
	});

	itConCli(
		'claude',
		'si sceglie «Alto»: il messaggio parte con --effort e la richiesta lo porta; «Massimo» a processo vivo cambia il livello senza riavviare; Automatico lo toglie',
		async function () {
			this.timeout(420_000);
			await azzeraChat();
			await campo();
			await conClaude();

			await scegli('Alto');
			await browser.waitUntil(
				async () => /Quanto ragiona:\s*Alto/.test(await testo(await comando())),
				{
					timeout: 5_000,
					timeoutMsg: 'la frase della testata non dice «Alto»'
				}
			);
			// come ogni scelta del menu, chiude il menu (sfuma per 300 ms)
			await browser.waitUntil(async () => !(await $('#menu-ai').isExisting()), {
				timeout: 5_000,
				timeoutMsg: 'il menu non si è chiuso dopo la scelta del livello'
			});

			await invia('hi');
			const primo = corpi(dir).map((f) => leggi(dir, f));
			const richiesta = primo.find((b) => b.output_config);
			if (!richiesta)
				throw new Error(`nessuna richiesta porta output_config (${primo.length} richieste)`);
			expect(richiesta.output_config.effort).toBe('high');

			// a processo vivo: «Massimo» arriva col messaggio dopo, senza una chat nuova
			await scegli('Massimo');
			const prima = corpi(dir).length;
			await invia('and again');
			const dopo = corpi(dir)
				.slice(prima)
				.map((f) => leggi(dir, f));
			const seconda = dopo.find((b) => b.output_config);
			if (!seconda)
				throw new Error(`nessuna richiesta dopo il cambio porta output_config (${dopo.length})`);
			expect(seconda.output_config.effort).toBe('max');

			// Automatico: non si passa niente, e la CLI torna al suo livello di serie
			await scegli('Automatico');
			const prima3 = corpi(dir).length;
			await invia('last one');
			const terza = corpi(dir)
				.slice(prima3)
				.map((f) => leggi(dir, f))
				.find((b) => b.output_config);
			expect(terza?.output_config?.effort).not.toBe('max');
			expect(terza?.output_config?.effort).not.toBe('high');
		}
	);

	it('il menu non offre livelli che la CLI non dice: i nomi sono quelli di Claude, Automatico compreso', async function () {
		await azzeraChat();
		await campo();
		await conClaude();
		const g = await gruppoDeiLivelli();
		const nomi = [];
		for (const r of await g.$$('[role="radio"]')) nomi.push(await testo(r));
		expect(nomi[0]).toBe('Automatico');
		for (const n of nomi.slice(1))
			expect(['Niente', 'Minimo', 'Basso', 'Medio', 'Alto', 'Molto alto', 'Massimo']).toContain(n);
		expect(nomi.length).toBeGreaterThan(2);
		await browser.keys('Escape');
	});
});
