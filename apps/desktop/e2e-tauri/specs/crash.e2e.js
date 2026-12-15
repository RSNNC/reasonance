/**
 * Il crash dell'ultima volta, sull'app vera (#414). Il gancio dei panici ha le sue prove con un panico vero
 * (`cargo test crash`); qui si prova la riapertura: il file che il gancio lascia (`ultimo-crash.json` nella cartella del
 * giro, `REASONANCE_CRASH_DIR`) arriva dal lato Rust all'interfaccia, diventa una riga d'errore del registro e un avviso
 * con «Segnala» e «Vedi i dettagli»; letto una volta, alla riapertura dopo non torna. «Segnala» non si preme: aprirebbe il
 * browser del sistema (l'indirizzo ha le sue prove in `tests/crash.test.ts`).
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { $, $$, browser, expect } from '@wdio/globals';
import { clicca } from '../aiuti.js';

const dir = process.env.REASONANCE_CRASH_DIR;
const CRASH = {
	quando: Date.now() - 60_000,
	messaggio: 'there is no reactor running, must be called from the context of a Tokio 1.x runtime',
	posto: 'src/api_transport/session.rs:227:18',
	thread: 'main',
	versione: '2.1.2',
	sistema: 'linux x86_64',
	chiusa: true
};
const avviso = () =>
	$('//div[contains(@class,"avviso") and .//p[contains(., "si è chiusa per un errore")]]');

describe('Il crash dell’ultima volta', () => {
	it('alla riapertura: la riga nel registro, l’avviso con «Segnala», e «Vedi i dettagli» apre la riga', async () => {
		writeFileSync(join(dir, 'ultimo-crash.json'), JSON.stringify(CRASH));
		await browser.refresh(); // la riapertura: l'interfaccia riparte e chiede il crash dell'ultima volta
		await avviso().waitForDisplayed({ timeout: 15_000, timeoutMsg: 'nessun avviso per il crash' });
		await expect(avviso()).toHaveAttribute('data-errore');
		await expect(avviso().$('.//button[normalize-space()="Segnala"]')).toBeDisplayed();
		// letto: il file non c'è più, resta come «letto»
		expect(existsSync(join(dir, 'ultimo-crash.json'))).toBe(false);
		expect(existsSync(join(dir, 'ultimo-crash-letto.json'))).toBe(true);

		await clicca(await avviso().$('.//button[normalize-space()="Vedi i dettagli"]'));
		const reg = await $('dialog.impostazioni[open] .registro');
		await reg.waitForExist({ timeout: 10_000 });
		await browser.waitUntil(
			async () => (await reg.getText()).includes('Reasonance si è chiusa per un errore.'),
			{ timeout: 10_000, timeoutMsg: 'la riga del crash non è nel registro' }
		);
		await browser.keys('Escape');
	});

	it('alla riapertura dopo, il crash già letto non torna', async () => {
		await browser.refresh();
		await $('.avvisi').waitForExist({ timeout: 15_000 });
		await browser.pause(2_000); // il tempo che il crash, se ci fosse, arrivi
		expect(
			await $$(
				'//div[contains(@class,"avviso") and .//p[contains(., "si è chiusa per un errore")]]'
			)
		).toHaveLength(0);
	});
});
