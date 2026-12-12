/**
 * Il registro nell'app vera (D23, D25, #384; design system `percorso-v1.5.2`, #registro): la sesta sezione delle
 * Impostazioni; resta sul disco 7 giorni, un file al giorno nella cartella del giro. Con il binario vero la prima riga dice la versione vera, e «Salva in un file…» c'è (il comando
 * `registro_salva` è permesso alla finestra: build.rs e capabilities). Il dialogo del sistema non si pilota da WebDriver:
 * qui si prova che il comando arriva al lato Rust e che annullare non rompe niente.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { $, browser, expect } from '@wdio/globals';
import { impostazioni, chiudiImpostazioni } from '../aiuti.js';

describe('Il registro', () => {
	it('la sesta sezione: la riga d’avvio con la versione vera, copia e salva', async () => {
		await impostazioni('Registro');
		const reg = await $('dialog.impostazioni[open] .registro');
		await reg.waitForExist({ timeout: 10_000 });
		await browser.waitUntil(
			async () =>
				/Reasonance \d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)? è partita\./.test(
					await browser.execute(() => document.querySelector('.registro')?.textContent ?? '')
				),
			{ timeout: 10_000, timeoutMsg: 'la riga d’avvio con la versione non c’è' }
		);
		// D25: la riga d'avvio è anche sul disco, nel file di oggi (la cartella del giro, `REASONANCE_REGISTRO_DIR`)
		const dir = process.env.REASONANCE_REGISTRO_DIR;
		const suDisco = () =>
			readdirSync(dir)
				.filter((f) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f))
				.map((f) => readFileSync(join(dir, f), 'utf8'))
				.join('');
		await browser.waitUntil(
			() => /Reasonance \d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)? è partita\./.test(suDisco()),
			{
				timeout: 10_000,
				timeoutMsg: 'la riga d’avvio non è arrivata sul disco'
			}
		);
		await expect($('//dialog[@open]//button[contains(., "Copia il registro")]')).toBeDisplayed();
		await expect($('//dialog[@open]//button[contains(., "Salva in un file")]')).toBeDisplayed();
		// il comando esiste ed è permesso: una chiamata con la finestra del sistema chiusa subito non dà «not allowed»
		const esito = await browser.execute(async () => {
			const p = window.__TAURI_INTERNALS__.invoke('registro_salva', {
				nome: 'prova.txt',
				testo: 'x'
			});
			return Promise.race([
				p.then(
					() => 'ok',
					(e) => String(e)
				),
				new Promise((ok) => setTimeout(() => ok('aperto'), 1500))
			]);
		});
		expect(String(esito)).not.toMatch(/not allowed|Command not found/);
		await browser.keys('Escape');
		await chiudiImpostazioni().catch(() => {});
	});
});
