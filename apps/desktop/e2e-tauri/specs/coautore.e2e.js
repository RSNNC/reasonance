import { $, $$, browser, expect } from '@wdio/globals';
import { mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { azzeraChat, campo, chatInArchivio, confermaCartella, conClaude } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// Reasonance coautore dei commit (deciso dal proprietario il 10/12/2026): la Claude VERA, col finto modello (frase-spia
// PROVA-COMMIT: niente account, niente messaggi spesi), salva il lavoro con git nella cartella del progetto. Il commit deve
// finire con «Co-authored-by: Reasonance <…>»: la mette git, con gli hook che Reasonance dà solo a quella sessione
// (`coautore.rs`). Spenta la scelta, il commit della chat dopo non la porta. La prova guarda la repo vera, non l'interfaccia.

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;
const CORPI = mkdtempSync(join(tmpdir(), 'reasonance-corpi-'));
const RIGA = 'Co-authored-by: Reasonance <270735277+REASONANCE-BUILD@users.noreply.github.com>';

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
}

async function aspettaFine(n, atteso) {
	await browser.waitUntil(
		async () => {
			const risposte = await $$('#turni > li.turno[data-risposta]');
			return (
				risposte.length >= n &&
				(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false' &&
				(await testo(risposte[n - 1])).includes(atteso)
			);
		},
		{ timeout: 120_000, interval: 500, timeoutMsg: `la risposta ${n} non contiene «${atteso}»` }
	);
}

const git = (dir, ...args) =>
	execFileSync('git', args, {
		cwd: dir,
		encoding: 'utf8',
		env: { ...process.env, GIT_CONFIG_COUNT: '0' }
	});

(attiva ? describe : describe.skip)('Reasonance coautore dei commit, sull’app vera', () => {
	let finto;
	before(async () => {
		finto = await avviaFinto('modello', { corpi: CORPI });
	});
	after(async () => {
		// la scelta torna com'era per le prove dopo
		await browser.execute(() => localStorage.removeItem('reasonance-coautore'));
		await finto?.ferma();
	});

	it('acceso di serie: il commit dell’AI ha Reasonance coautore; spento, il commit della chat dopo no', async function () {
		this.timeout(300_000);
		await azzeraChat();
		await campo();
		await conClaude();
		await invia('hi');
		await aspettaFine(1, 'ok');
		const progetto = (await chatInArchivio())[0].projectDir;
		expect(progetto).toBeTruthy();

		await invia('PROVA-COMMIT');
		await aspettaFine(2, 'ok');
		const primo = git(progetto, 'log', '-1', '--format=%B');
		expect(primo).toContain('Lavoro della AI');
		expect(primo.split(RIGA).length - 1).toBe(1);
		// l'autore resta la persona
		expect(git(progetto, 'log', '-1', '--format=%an').trim()).toBe('Marta');
		// nessun file della persona toccato: la repo non ha hook o configurazione nostri
		expect(git(progetto, 'config', '--local', '--list')).not.toContain('hookspath');

		// spenta (la scelta delle Impostazioni), in una chat nuova: un processo già vivo tiene l'ambiente con cui è nato
		// (`azzeraChat` svuota il localStorage: la scelta si mette dopo, poi si ricarica)
		await azzeraChat();
		await browser.execute(() => localStorage.setItem('reasonance-coautore', 'false'));
		await browser.refresh();
		await campo();
		await conClaude();
		await invia('hi');
		await aspettaFine(1, 'ok');
		const progetto2 = (await chatInArchivio())[0].projectDir;
		await invia('PROVA-COMMIT');
		await aspettaFine(2, 'ok');
		// il commit c'è davvero (la riga manca perché è spenta, non perché il commit non è avvenuto)
		expect(Number(git(progetto2, 'rev-list', '--count', 'HEAD'))).toBe(
			progetto2 === progetto ? 2 : 1
		);
		const secondo = git(progetto2, 'log', '-1', '--format=%B');
		expect(secondo).toContain('Lavoro della AI');
		expect(secondo).not.toContain('Reasonance');
	});
});
