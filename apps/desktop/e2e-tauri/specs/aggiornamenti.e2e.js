import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { $, browser, expect } from '@wdio/globals';
import { impostazioni } from '../aiuti.js';

const SCREENSHOT_DIR = resolve(import.meta.dirname, '../../../../screenshot-app-test');

// Gli aggiornamenti automatici (#331) nell'app VERA: il controllo parte da sé all'avvio, legge il
// manifest con i comandi Rust veri (permessi compresi) e arriva a una conclusione DETTA A PAROLE.
// Il manifest è quello finto delle prove (`wdio.conf.js`, REASONANCE_AGGIORNAMENTI_MANIFEST, versione
// 0.0.0): mai la release pubblicata, che l'app sotto prova scaricherebbe sostituendosi con lei
// (18/12/2026). Si accetta ogni esito finale, non «Sto controllando…» per sempre né un avviso muto.
const FINALI = [
	/È aggiornata\. Ultimo controllo alle \d\d:\d\d\./,
	/è pronta: (si installa quando chiudi Reasonance|vale dal prossimo avvio)\./,
	/C’è la [\d.]+/,
	/Non sono riuscito a controllare: .+\. La versione che hai funziona come prima\./,
	/L’aggiornamento alla [\d.]+ non è riuscito: .+/,
	/L’hai installata con un gestore di pacchetti/
];

describe('Aggiornamenti — app vera', () => {
	it('Impostazioni › Aggiornamenti: il controllo vero arriva a un esito detto a parole', async () => {
		await impostazioni('Aggiornamenti');
		const stato = $('dialog.impostazioni [data-versione-stato]');
		let testo = '';
		await browser.waitUntil(
			async () => {
				testo = String(await stato.getProperty('textContent')).trim();
				return FINALI.some((re) => re.test(testo));
			},
			{ timeout: 30_000, timeoutMsg: 'lo stato degli aggiornamenti non arriva a un esito' }
		);
		console.log(`[aggiornamenti] esito del controllo vero: «${testo}»`);
		// La rete può mancare, un permesso no: «not allowed» vuol dire capabilities sbagliate.
		expect(testo).not.toMatch(/not allowed|permission/i);
		await expect(
			$('dialog.impostazioni [role="switch"][aria-labelledby="automatici-titolo"]')
		).toHaveAttribute('aria-checked', 'true');
		mkdirSync(SCREENSHOT_DIR, { recursive: true });
		await browser.saveScreenshot(resolve(SCREENSHOT_DIR, 'aggiornamenti-app-vera.png'));
	});
});
