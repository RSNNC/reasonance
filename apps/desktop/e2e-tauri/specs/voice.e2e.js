import { $, $$, browser, expect } from '@wdio/globals';
import { closeSync, existsSync, ftruncateSync, mkdirSync, openSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
	campo,
	cartellaModelliDiProva,
	chiudiImpostazioni,
	impostazioni,
	installaModelloFinto,
	scaricaModello
} from '../aiuti.js';

// Voce #5 sull'app REALE (binario + IPC Rust veri): il giro che l'utente fa a mano — Impostazioni › Voce e lettura → il
// «Pacchetto voce» (uno solo, dal 08/12/2026: il modello di dettatura della lingua + la voce di lettura) → torna alla chat →
// il microfono della domanda.
// Non scarica niente: Parakeet pesa 487 MB e la voce 129, e il lato Rust (download, verifica sha256, estrazione) lo provano
// `cargo test` con un server finto e `scaricamento-voce.e2e.js` coi primi byte veri. Qui i modelli sono «installati per finta»
// nella casa di prova (`aiuti.js`, `installaModelloFinto`: file finti coi nomi veri), e l'app li vede come se li avesse scaricati:
// serve la casa di prova (`REASONANCE_E2E_HOME`), dove si scrive, mai quella vera di chi lancia.
// Nel sandbox NON c'è un microfono: il clic deve produrre un errore PARLANTE E VISIBILE
// (la lezione del primo collaudo utente: mai feedback solo sr-only), senza far crashare l'app.
//   REASONANCE_E2E_SPECS="voice" apps/desktop/e2e-tauri/anteprime-vere.sh   (e lo lancia anche senza-account.mjs)

const SCARICA = 'button[aria-label^="Scarica il pacchetto voce"]';
const ELIMINA = 'button[aria-label="Elimina il pacchetto voce"]';
const MIC = 'form.campo button[aria-label^="Detta a voce"]';

/** I Whisper di prima, a peso giusto ma senza scrivere 375 MB: file sparsi (`model_installed` guarda il peso). */
function installaWhisperDiPrima() {
	const cartella = join(cartellaModelliDiProva(), 'whisper-small-int8');
	mkdirSync(cartella, { recursive: true });
	for (const [nome, peso] of [
		['small-encoder.int8.onnx', 112_442_483],
		['small-decoder.int8.onnx', 262_226_114],
		['small-tokens.txt', 816_730]
	]) {
		const fd = openSync(join(cartella, nome), 'w');
		ftruncateSync(fd, peso);
		closeSync(fd);
	}
	return cartella;
}

/** Chiude e riapre le Impostazioni sulla voce: l'elenco dei modelli si rilegge, e il microfono rilegge se la voce c'è. */
async function riapriLaVoce() {
	await chiudiImpostazioni();
	await impostazioni('Voce e lettura');
}

const testo = async () => String(await $('dialog.impostazioni').getProperty('textContent'));

describe('Reasonance — voce: il pacchetto (uno solo) + dettatura con errori visibili', () => {
	// `saveScreenshot` non crea le cartelle: in un clone pulito (`screenshot-app-test/` è
	// gitignorata) il test falliva per la cartella mancante, non per la voce.
	before(() => mkdirSync('../../screenshot-app-test/voice-live', { recursive: true }));
	// I modelli finti stanno solo nella casa di prova, e non devono restarci: le prove che vengono dopo (`scaricamento-voce`)
	// vogliono la casa senza il modello.
	after(() => {
		const cartella = cartellaModelliDiProva();
		if (cartella) rmSync(cartella, { recursive: true, force: true });
	});

	it('impostazioni: «Pacchetto voce» è uno solo, col suo peso e un solo Scarica (#352: serve una casa di prova)', async function () {
		if (!cartellaModelliDiProva()) return this.skip();
		await impostazioni('Voce e lettura');

		// UI a PACCHETTO (feedback utente): niente gergo STT/TTS o nomi modello, niente scelta di qualità (c'erano «Base» e
		// «Accurata»: dal 08/12/2026 il modello giusto lo sceglie la lingua) — il peso da scaricare e UN pulsante Scarica.
		const body = await testo();
		expect(body).toContain('Pacchetto voce');
		expect(body).toContain('Quando detti');
		expect(body).toContain('Da scaricare · 587 MB'); // Parakeet 487211443 byte + la voce 128774318
		expect(body).not.toContain('Base');
		expect(body).not.toContain('Accurata');
		expect(body).not.toContain('Whisper'); // il gergo dei modelli NON arriva all'utente
		expect(body).not.toContain('Parakeet');
		expect(body).not.toContain('Qwen');
		expect(body).not.toContain('Kokoro');
		expect((await $$('dialog.impostazioni .pacchetto__scelta')).length).toBe(0);
		const scarica = await $(SCARICA);
		await scarica.waitForEnabled({ timeout: 20_000 });
		expect(await scarica.getAttribute('aria-label')).toBe('Scarica il pacchetto voce (587 MB)');
		await browser.saveScreenshot('../../screenshot-app-test/voice-live/00-da-scaricare.png');
		await chiudiImpostazioni();
	});

	it('chi aveva già un Whisper non resta senza dettatura: il microfono è pronto, e il pacchetto nuovo si offre lo stesso (#352: serve una casa di prova)', async function () {
		if (!cartellaModelliDiProva()) return this.skip();
		installaWhisperDiPrima();
		await impostazioni('Voce e lettura');
		// il Whisper non conta come pacchetto: c'è ancora da scaricare il modello nuovo
		await (await $(SCARICA)).waitForEnabled({ timeout: 20_000 });
		expect(await testo()).toContain('Da scaricare · 587 MB');
		await chiudiImpostazioni();
		// …ma la dettatura c'è già: il microfono non dice «serve il pacchetto voce»
		await campo();
		const mic = await $(MIC);
		await mic.waitForExist({ timeout: 10_000 });
		expect(await mic.getAttribute('aria-label')).toBe('Detta a voce');
	});

	it('scaricato e verificato il modello della lingua, il Whisper di prima si toglie da solo (#352: serve una casa di prova)', async function () {
		if (!cartellaModelliDiProva()) return this.skip();
		// c'è il Whisper di prima (test precedente) e il modello nuovo è installato «per finta»: chiedere di scaricarlo torna subito
		// (c'è già) e il lato Rust toglie i Whisper, come dopo uno scaricamento vero (non si scaricano 487 MB per guardarlo)
		installaModelloFinto('parakeet-tdt-v3-int8');
		installaModelloFinto('supertonic-3-int8');
		const cartella = cartellaModelliDiProva();
		expect(existsSync(join(cartella, 'whisper-small-int8'))).toBe(true);
		expect(await scaricaModello('supertonic-3-int8')).toBe('ok');
		// la voce non è un modello di dettatura: i Whisper restano
		expect(existsSync(join(cartella, 'whisper-small-int8'))).toBe(true);
		expect(await scaricaModello('parakeet-tdt-v3-int8')).toBe('ok');
		expect(existsSync(join(cartella, 'whisper-small-int8'))).toBe(false);
		// e il pacchetto è intero: niente è stato toccato
		expect(existsSync(join(cartella, 'parakeet-tdt-v3-int8'))).toBe(true);
		expect(existsSync(join(cartella, 'supertonic-3-int8'))).toBe(true);
	});

	it('installato il pacchetto: «Pronta» col peso, «Prova la voce», e «Elimina» toglie il pacchetto in uso (#352: serve una casa di prova)', async function () {
		if (!cartellaModelliDiProva()) return this.skip();
		installaModelloFinto('parakeet-tdt-v3-int8');
		installaModelloFinto('supertonic-3-int8');
		await impostazioni('Voce e lettura');
		const elimina = await $(ELIMINA);
		await elimina.waitForExist({
			timeout: 20_000,
			timeoutMsg: 'il pacchetto non risulta installato («Elimina»)'
		});
		expect(await testo()).toContain('Pronta · 587 MB sul computer');
		expect(await testo()).not.toContain('Da scaricare');
		await browser.saveScreenshot(
			'../../screenshot-app-test/voice-live/01-impostazioni-modello.png'
		);

		await elimina.click();
		await (await $(SCARICA)).waitForExist({ timeout: 20_000 });
		expect(await testo()).toContain('Da scaricare · 587 MB');
		const cartella = cartellaModelliDiProva();
		for (const id of ['parakeet-tdt-v3-int8', 'supertonic-3-int8'])
			expect(existsSync(join(cartella, id))).toBe(false); // la cartella del modello è tolta
		// senza nessun modello (il Whisper non c'è più: si è tolto da solo) il microfono guida, come prima
		await chiudiImpostazioni();
		await campo();
		const mic = await $(MIC);
		await mic.waitForExist({ timeout: 10_000 });
		expect(await mic.getAttribute('aria-label')).toBe('Detta a voce (serve il pacchetto voce)');
	});

	it('domanda: col pacchetto installato il microfono si attiva; senza microfono fisico l’errore è VISIBILE e l’app resta viva (#352: serve una casa di prova)', async function () {
		if (!cartellaModelliDiProva()) return this.skip();
		// il pacchetto c'è (di nuovo, dopo «Elimina»): il microfono lo rilegge quando si chiudono le Impostazioni
		installaModelloFinto('parakeet-tdt-v3-int8');
		installaModelloFinto('supertonic-3-int8');
		await impostazioni('Voce e lettura');
		await (await $(ELIMINA)).waitForExist({ timeout: 20_000 });
		await chiudiImpostazioni();
		// Il tasto annuncia «Detta a voce» (pacchetto presente, riletto quando si chiudono le Impostazioni).
		const mic = await $('form.campo button[aria-label="Detta a voce"]');
		await mic.waitForExist({ timeout: 10_000 });
		await mic.click();

		// Sandbox senza microfono → lo stato VISIBILE sotto il campo con l'errore parlante (non solo per il lettore).
		const stato = $('.conversazione__campo p.campo__avviso');
		let msg = '';
		await browser.waitUntil(
			async () => (msg = String(await stato.getProperty('textContent')).trim()).length > 0,
			{ timeout: 15_000, timeoutMsg: 'nessuno stato visibile dopo il clic sul microfono' }
		);
		// O il microfono manca (sandbox) o la dettatura è partita (macchina con mic): entrambi
		// stati LEGITTIMI e visibili; ciò che non deve succedere è il silenzio o il crash.
		expect(/microfono|ti ascolto/i.test(msg)).toBe(true);
		expect(await stato.isDisplayed()).toBe(true);
		await browser.saveScreenshot('../../screenshot-app-test/voice-live/02-mic-feedback.png');

		// Se la dettatura fosse partita (mic presente), fermala pulita.
		// Se la dettatura fosse partita (mic presente), fermala pulita e aspetta che la trascrizione finisca: il testo
		// arriva nella domanda quando arriva, e scrivere prima mescolerebbe le due cose.
		if (/ti ascolto/i.test(msg)) {
			await (await $('form.campo button[aria-label="Ferma la dettatura"]')).click();
			await browser.waitUntil(
				async () => {
					const t = String(await stato.getProperty('textContent')).trim();
					return /Testo inserito|Non ho sentito|Non sono riuscito a trascrivere|Annullato|svuotato|Comando/.test(
						t
					);
				},
				{
					timeout: 60_000,
					interval: 500,
					timeoutMsg: 'la trascrizione non finisce dopo «Ferma la dettatura»'
				}
			);
		}

		// L'app è VIVA: la domanda risponde ancora (il crash del primo collaudo non si ripete).
		const c = await campo();
		await c.setValue('ancora viva');
		expect(await c.getValue()).toBe('ancora viva');
	});
});
