import { $, browser, expect } from '@wdio/globals';
import { mkdirSync, rmSync } from 'node:fs';
import { cartellaModelliDiProva, impostazioni, installaModelloFinto, perTesto } from '../aiuti.js';

// Il percorso NEURALE completo DENTRO l'app vera (domanda 3 dell'utente: «sei certo che
// l'implementazione e il trigger siano corretti?»): pacchetto voce installato → «Prova la
// voce» = tts_speak strict (SENZA fallback) → o l'intera catena (check installato → thread
// → caricamento della voce → sintesi → uscita audio) funziona, o l'errore esatto è VISIBILE.
// Nel sandbox l'uscita è un dispositivo ALSA null (~/.asoundrc): niente suono, ma l'API
// audio è vera — se qui è verde, sul campo può fallire solo l'hardware/config audio locale.
//
// 08/12/2026 (#352): il pacchetto è Parakeet (dettatura) + Supertonic (la voce). Questa prova vuole la voce VERA (129 MB, dalla
// fonte originale, con rete) e della dettatura solo la presenza: Parakeet (487 MB) è «installato per finta» nella casa di prova,
// perché «Prova la voce» c'è solo a pacchetto completo e qui non serve ascoltare la dettatura. Serve la casa di prova
// (`REASONANCE_E2E_HOME`) e la rete; senza, si salta.
//   REASONANCE_E2E_SPECS="voice-neural" apps/desktop/e2e-tauri/anteprime-vere.sh
describe('Reasonance — voce neurale in-app (strict, senza fallback)', () => {
	// `saveScreenshot` non crea le cartelle: in un clone pulito (`screenshot-app-test/` è
	// gitignorata) il test falliva per la cartella mancante, non per la voce.
	before(() => mkdirSync('../../screenshot-app-test/voice-live', { recursive: true }));
	// Il pacchetto scaricato qui (e il Parakeet finto) non deve restare nella casa di prova: `voice` e `scaricamento-voce`, se
	// girano dopo nella stessa casa, vogliono il pacchetto assente (12/12/2026: quattro rossi di `voice` solo per l'ordine).
	after(() => {
		const cartella = cartellaModelliDiProva();
		if (cartella) rmSync(cartella, { recursive: true, force: true });
	});

	it('«Prova la voce» esegue la voce naturale dentro l’app e riporta l’esito (#352: serve una casa di prova e la rete)', async function () {
		if (!cartellaModelliDiProva()) return this.skip();
		const rete = await fetch('https://github.com/k2-fsa/sherpa-onnx/releases/', {
			method: 'HEAD',
			signal: AbortSignal.timeout(8000)
		}).then(
			() => true,
			() => false
		);
		if (!rete) return this.skip();
		installaModelloFinto('parakeet-tdt-v3-int8');
		await impostazioni('Voce e lettura');

		// Del pacchetto manca solo la voce: «Scarica» la scarica per davvero (129 MB), poi «Elimina» dice che c'è tutto.
		const scarica = await $('button[aria-label^="Scarica il pacchetto voce"]');
		if (await scarica.isExisting()) {
			await scarica.waitForEnabled({ timeout: 20_000 });
			await scarica.click();
		}
		await $('button[aria-label="Elimina il pacchetto voce"]').waitForExist({
			timeout: 600_000,
			interval: 2000,
			timeoutMsg: 'il pacchetto voce non risulta installato («Elimina») entro 10 minuti'
		});

		await (await perTesto('dialog.impostazioni button', 'Prova la voce')).click();
		// Esito visibile (successo o errore ESATTO): la sintesi della frase di prova può
		// richiedere qualche secondo (caricamento modello alla prima volta).
		const testo = async () => String(await $('dialog.impostazioni').getProperty('textContent'));
		await browser.waitUntil(
			async () => /voce naturale funziona|voce naturale non è disponibile/i.test(await testo()),
			{ timeout: 60_000, interval: 1000, timeoutMsg: 'nessun esito da «Prova la voce» in 60s' }
		);
		const body = await testo();
		const esito = body.match(
			/(La voce naturale funziona[^.]*\.|La voce naturale non è disponibile: [^\n]*)/
		)?.[1];
		console.log(`ESITO PROVA VOCE: ${esito}`);
		await browser.saveScreenshot('../../screenshot-app-test/voice-live/03-prova-la-voce.png');
		// La catena DEVE essere verde qui (modello presente + uscita audio null valida).
		expect(/la voce naturale funziona/i.test(body)).toBe(true);
	});
});
