import { $, browser, expect } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { cartellaModelliDiProva, chiudiImpostazioni, impostazioni, invocaApp } from '../aiuti.js';

// #389 — il pacchetto voce si può annullare, sull'app VERA (binario + IPC Rust veri, permessi di Tauri compresi).
// Il primo caso non ha bisogno di rete; il secondo scarica per davvero i primi byte di un modello dalla fonte originale
// (le release di sherpa-onnx su GitHub: Parakeet, 487 MB), poi annulla: lo scaricamento si ferma, il file a metà è tolto, si
// può ripartire. Mai l'archivio intero: si annulla appena arriva il primo byte. Senza rete il secondo caso si salta.
// Gli ultimi due casi provano il PULSANTE «Annulla» del disegno (`.pacchetto__stato`) dalle Impostazioni, da tastiera e dopo
// aver chiuso e riaperto le Impostazioni (lo scaricamento sta fuori dal pannello): anche questi vogliono la rete.
// Dal 08/12/2026 il pacchetto è uno solo: «Scarica» comincia dal modello di dettatura della lingua (Parakeet in italiano).
// Il terzo e il quarto caso non scelgono più una qualità. In più: i Whisper di prima non si offrono più, e il lato Rust rifiuta
// di scaricarli (senza rete).
//   REASONANCE_E2E_SPECS="scaricamento-voce" apps/desktop/e2e-tauri/anteprime-vere.sh   (e lo lancia anche senza-account.mjs)
const MODELLO = 'parakeet-tdt-v3-int8';

/** I file `.part` del modello nella casa di prova dell'app (`REASONANCE_E2E_HOME`, `app_data_dir/models/<id>/`). */
function parziali() {
	const casa = process.env.REASONANCE_E2E_HOME;
	if (!casa) return [];
	try {
		return execFileSync('find', [casa, '-path', `*/models/${MODELLO}/*.part`], { encoding: 'utf8' })
			.split('\n')
			.filter(Boolean);
	} catch {
		return [];
	}
}

/** Tutti i file `.part` dei modelli nella casa di prova (qualunque modello: il pacchetto ne scarica più d'uno). */
function parzialiDiTutti() {
	const casa = process.env.REASONANCE_E2E_HOME;
	if (!casa) return [];
	try {
		return execFileSync('find', [casa, '-path', '*/models/*', '-name', '*.part'], {
			encoding: 'utf8'
		})
			.split('\n')
			.filter(Boolean);
	} catch {
		return [];
	}
}

/** La fonte originale dei modelli (`models.rs`: le release di k2-fsa/sherpa-onnx). */
const FONTE = 'https://github.com/k2-fsa/sherpa-onnx/releases/';
const SCARICA = 'button[aria-label^="Scarica il pacchetto voce"]';
const ANNULLA = 'button[aria-label="Annulla lo scaricamento del pacchetto voce"]';
const AVANZAMENTO =
	'dialog.impostazioni [role="progressbar"][aria-label="Scaricamento del pacchetto voce"]';
const fuocoSu = () =>
	browser.execute(() => document.activeElement?.getAttribute('aria-label') ?? '');

/** C'è la rete (la fonte dei modelli) e la casa è di prova: senza, la prova si salta e lo dice. */
async function conLaRete(prova) {
	if (!process.env.REASONANCE_E2E_HOME) return prova.skip();
	const rete = await fetch(FONTE, {
		method: 'HEAD',
		signal: AbortSignal.timeout(8000)
	}).then(
		() => true,
		() => false
	);
	if (!rete) return prova.skip();
}

/** Le Impostazioni sul pacchetto voce, con «Scarica» pronto, e il fuoco su «Scarica» come dopo un Tab. */
async function sulPacchetto() {
	await impostazioni('Voce e lettura');
	const scarica = await $(SCARICA);
	await scarica.waitForExist({ timeout: 10_000 });
	// spento finché l'app non ha letto quali modelli ci sono
	await scarica.waitForEnabled({ timeout: 20_000 });
	await browser.execute((el) => el.focus(), scarica);
	return scarica;
}

/** Avvia lo scaricamento nella pagina, senza aspettarlo: l'esito ('ok' o l'errore) e i byte arrivati stanno su `window`. */
async function avvia() {
	await browser.execute((id) => {
		const w = window;
		w.__ricevuti = 0;
		const canale = w.__TAURI_INTERNALS__.transformCallback((p) => {
			w.__ricevuti = p?.message?.received ?? p?.received ?? w.__ricevuti;
		});
		w.__scarico = w.__TAURI_INTERNALS__
			.invoke('voice_model_download', { id, onProgress: `__CHANNEL__:${canale}` })
			.then(
				() => 'ok',
				(e) => String(e)
			);
	}, MODELLO);
}

describe('Reasonance — pacchetto voce: lo scaricamento si può annullare (#389)', () => {
	// la casa di prova senza nessun modello della voce: con un modello già installato (anche «per finta», come lascia `voice`)
	// lo scaricamento torna subito e non c'è niente da annullare
	before(() => {
		const cartella = cartellaModelliDiProva();
		if (cartella) rmSync(cartella, { recursive: true, force: true });
	});

	it('senza uno scaricamento in corso, annullare risponde «niente da fermare» (il comando c’è ed è permesso)', async () => {
		expect(await invocaApp('voice_model_download_cancel')).toBe(false);
	});

	// 08/12/2026 (#352): i Whisper di prima non si offrono più da scaricare. Il lato Rust rifiuta, e la pagina non li chiede mai.
	it('i Whisper di prima non si scaricano più: il lato Rust rifiuta, e un modello che non c’è è sconosciuto (#352)', async () => {
		for (const id of ['whisper-small-int8', 'whisper-tiny-int8']) {
			await expect(
				browser.execute(
					(i) =>
						window.__TAURI_INTERNALS__
							.invoke('voice_model_download', {
								id: i,
								onProgress: `__CHANNEL__:${window.__TAURI_INTERNALS__.transformCallback(() => {})}`
							})
							.then(
								() => 'ok',
								(e) => String(e)
							),
					id
				)
			).resolves.toContain('modello non offerto');
		}
		const sconosciuto = await browser.execute(
			(i) =>
				window.__TAURI_INTERNALS__
					.invoke('voice_model_download', {
						id: i,
						onProgress: `__CHANNEL__:${window.__TAURI_INTERNALS__.transformCallback(() => {})}`
					})
					.then(
						() => 'ok',
						(e) => String(e)
					),
			'non-esiste'
		);
		expect(sconosciuto).toContain('modello non offerto');
		// e l'elenco li nomina ancora (se sono installati si usano come ripiego e si eliminano), ma non offre altro che i tre del catalogo
		const elenco = await invocaApp('voice_model_list');
		expect(elenco.map((m) => m.id)).toEqual([
			'parakeet-tdt-v3-int8',
			'qwen3-asr-0.6b-int8',
			'supertonic-3-int8',
			'whisper-tiny-int8',
			'whisper-small-int8'
		]);
	});

	// serve la rete: senza, la prova si salta e dice perché (il titolo nomina la issue, così il giro la stampa come «da fare»)
	it('uno scaricamento vero si ferma: «annullato», il file a metà è tolto, e si può ripartire (#389: serve la rete e una casa di prova)', async function () {
		// serve una casa di prova senza il modello (`REASONANCE_E2E_HOME`, come fa `anteprime-vere.sh`): nella casa vera di chi
		// lancia il modello può esserci già (allora non si scarica niente) e non si tocca
		if (!process.env.REASONANCE_E2E_HOME) return this.skip();
		const rete = await fetch(FONTE, {
			method: 'HEAD',
			signal: AbortSignal.timeout(8000)
		}).then(
			() => true,
			() => false
		);
		if (!rete) return this.skip();
		await avvia();
		await browser.waitUntil(async () => (await browser.execute(() => window.__ricevuti)) > 0, {
			timeout: 90_000,
			interval: 250,
			timeoutMsg: 'nessun byte è arrivato da GitHub (rete?)'
		});
		expect(parziali().length).toBeGreaterThan(0); // il file a metà c’è mentre scarica

		expect(await invocaApp('voice_model_download_cancel')).toBe(true);
		const esito = await browser.execute(() => window.__scarico);
		expect(esito).toBe('annullato');
		expect(parziali()).toEqual([]); // il file a metà è tolto

		// ripartire si può: lo stato dello scaricamento è libero, e annullare di nuovo vale
		await avvia();
		await browser.waitUntil(async () => (await browser.execute(() => window.__ricevuti)) > 0, {
			timeout: 90_000,
			interval: 250
		});
		expect(await invocaApp('voice_model_download_cancel')).toBe(true);
		expect(await browser.execute(() => window.__scarico)).toBe('annullato');
		expect(parziali()).toEqual([]);
	});

	// #389, il pulsante: sull'app vera (WebKitGTK, IPC Rust veri), da tastiera come lo usa chi non ha il mouse
	it('«Annulla» da tastiera: ferma lo scaricamento vero, toglie il file a metà, il fuoco torna su «Scarica», niente errore (#389: serve la rete e una casa di prova)', async function () {
		await conLaRete(this);
		await sulPacchetto();
		await browser.keys('Enter');
		await $(ANNULLA).waitForExist({ timeout: 10_000 });
		// il fuoco è passato al comando che ha preso il posto di «Scarica»
		expect(await fuocoSu()).toBe('Annulla lo scaricamento del pacchetto voce');
		mkdirSync('../../screenshot-app-test/voice-live', { recursive: true });
		await browser.saveScreenshot('../../screenshot-app-test/voice-live/02-scarico-con-annulla.png');
		await browser.waitUntil(
			async () => Number(await $(AVANZAMENTO).getAttribute('aria-valuenow')) > 0,
			{
				timeout: 90_000,
				interval: 250,
				timeoutMsg: 'nessun byte è arrivato da GitHub (rete?)'
			}
		);
		expect(parzialiDiTutti().length).toBeGreaterThan(0);

		await browser.keys('Enter');
		await $(SCARICA).waitForExist({ timeout: 20_000 });
		expect(await fuocoSu()).toMatch(/^Scarica il pacchetto voce/);
		await browser.waitUntil(() => parzialiDiTutti().length === 0, {
			timeout: 20_000,
			timeoutMsg: 'il file a metà è rimasto'
		});
		await browser.saveScreenshot('../../screenshot-app-test/voice-live/03-annullato.png');
		// non è un errore: niente scritto sotto la riga
		expect(await $('dialog.impostazioni .pacchetto .imp-errore').isExisting()).toBe(false);
		await chiudiImpostazioni();
	});

	it('chiudendo le Impostazioni lo scaricamento vero continua: tornando c’è l’avanzamento e «Annulla» lo ferma (#389: serve la rete e una casa di prova)', async function () {
		await conLaRete(this);
		const scarica = await sulPacchetto();
		await scarica.click();
		await $(ANNULLA).waitForExist({ timeout: 10_000 });
		await browser.waitUntil(
			async () => Number(await $(AVANZAMENTO).getAttribute('aria-valuenow')) > 0,
			{
				timeout: 90_000,
				interval: 250
			}
		);
		await chiudiImpostazioni();
		await impostazioni('Voce e lettura');
		// non «Scarica» da capo (il lato Rust direbbe «già in corso»): l'avanzamento e «Annulla» ci sono ancora
		await $(ANNULLA).waitForExist({ timeout: 10_000 });
		expect(await $(SCARICA).isExisting()).toBe(false);
		await (await $(ANNULLA)).click();
		await $(SCARICA).waitForExist({ timeout: 20_000 });
		await browser.waitUntil(() => parzialiDiTutti().length === 0, { timeout: 20_000 });
		expect(await $('dialog.impostazioni .pacchetto .imp-errore').isExisting()).toBe(false);
		await chiudiImpostazioni();
	});
});
