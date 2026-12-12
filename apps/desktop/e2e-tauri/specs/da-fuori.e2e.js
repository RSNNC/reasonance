import { browser, expect } from '@wdio/globals';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

// #404 — una cartella da fuori sull'app VERA: `reasonance <cartella>`.
// 1. All'avvio con una cartella la chat è in quella cartella (la testata la nomina).
// 2. Con l'app aperta, una seconda `reasonance <altra>` non apre un'altra finestra: esce subito e la cartella arriva qui
//    (l'istanza unica passa da D-Bus: il gruppo di `senza-account.mjs` la lancia dentro `dbus-run-session`).
// 3. Una cartella che non c'è: la persona legge quale percorso e perché.
// Le cartelle le prepara `senza-account.mjs`: REASONANCE_E2E_DA_FUORI (la radice), REASONANCE_E2E_ARGOMENTI (l'avvio).
const RADICE = process.env.REASONANCE_E2E_DA_FUORI;
const APP = resolve(
	import.meta.dirname,
	`../../src-tauri/target/debug/reasonance${process.platform === 'win32' ? '.exe' : ''}`
);

const testata = async () => (await browser.$('.conversazione__testa')).getText();

/** Una seconda chiamata dell'app, come dal terminale: deve uscire da sola (la finestra resta quella di prima). */
function secondaChiamata(cartella) {
	return new Promise((fatto, rotto) => {
		const p = spawn(APP, [cartella], { cwd: RADICE, env: process.env, stdio: 'ignore' });
		const t = setTimeout(() => {
			p.kill('SIGKILL');
			rotto(
				new Error('la seconda chiamata non è uscita entro 15 secondi: ha aperto un’altra finestra?')
			);
		}, 15_000);
		p.on('exit', (codice) => {
			clearTimeout(t);
			fatto(codice);
		});
	});
}

describe('Reasonance — una cartella da fuori (#404)', () => {
	before(function () {
		if (!RADICE) this.skip();
	});

	it('all’avvio con una cartella la chat è in quella cartella', async () => {
		await browser.waitUntil(async () => (await testata()).includes('negozio-da-fuori'), {
			timeout: 20_000,
			interval: 250,
			timeoutMsg: 'la testata non nomina la cartella dell’avvio'
		});
		// il lato Rust la dà una volta sola: un ricaricamento non la riapre
		const ancora = await browser.execute(() =>
			window.__TAURI_INTERNALS__.invoke('da_fuori_iniziale')
		);
		expect(ancora).toBeNull();
	});

	it('una seconda chiamata esce da sola e la sua cartella arriva in questa finestra', async () => {
		// relativa: si risolve nella cartella di chi chiama (qui RADICE)
		expect(await secondaChiamata('blog-da-fuori')).toBe(0);
		await browser.waitUntil(async () => (await testata()).includes('blog-da-fuori'), {
			timeout: 15_000,
			interval: 250,
			timeoutMsg: 'la cartella della seconda chiamata non è arrivata nella finestra'
		});
		const finestre = await browser.getWindowHandles();
		expect(finestre.length).toBe(1);
	});

	it('una cartella che non c’è: l’avviso dice quale e perché', async () => {
		expect(await secondaChiamata('non-c-e')).toBe(0);
		const percorso = `${RADICE}/non-c-e`;
		await browser.waitUntil(
			async () => (await browser.$('body').getText()).includes(`Non riesco ad aprire ${percorso}`),
			{ timeout: 15_000, interval: 250, timeoutMsg: 'nessun avviso per la cartella che non c’è' }
		);
		expect(await browser.$('body').getText()).toContain("Questa cartella non c'è.");
		expect(await testata()).toContain('blog-da-fuori');
	});
});
