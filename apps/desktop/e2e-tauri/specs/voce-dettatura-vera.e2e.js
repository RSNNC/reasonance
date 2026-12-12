import { browser, expect } from '@wdio/globals';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { cartellaModelliDiProva, invocaApp } from '../aiuti.js';

// La dettatura VERA sull'app vera (#352): il binario, l'IPC Rust e i due motori veri. Parakeet trascrive l'italiano e Qwen3-ASR il
// cinese, dal comando `voice_transcribe_file` (lo stesso cuore del microfono: `stt::transcribe_samples`), con il modello scelto come
// lo sceglie la pagina. Il microfono qui non c'è: si dà un WAV di parlato vero.
//
// Non scarica niente (487 MB e 879 MB): i modelli sono le cartelle già estratte dagli archivi di sherpa-onnx, messe nella casa di
// prova con un collegamento, coi nomi che l'app si aspetta. Serve la casa di prova (`REASONANCE_E2E_HOME`) e due variabili:
//   REASONANCE_E2E_MODELLI_VOCE=<cartella con sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/ e sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25/>
//   REASONANCE_E2E_PARLATO_VOCE=<cartella con it.wav + it.txt (italiano) e zh.wav + zh.txt (cinese): il WAV e ciò che dice;
//     più, se c'è, zh-vuoto.wav + zh-vuoto.txt: un pezzo da 25 s che Qwen3-ASR, da solo, lascia quasi vuoto (2 caratteri su 70)>
// Senza, la prova si salta e lo dice (il titolo nomina la issue, così il giro la stampa come «da fare»).
//   REASONANCE_E2E_SPECS="voce-dettatura-vera" apps/desktop/e2e-tauri/anteprime-vere.sh

const MODELLI = {
	'parakeet-tdt-v3-int8': 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
	'qwen3-asr-0.6b-int8': 'sherpa-onnx-qwen3-asr-0.6B-int8-2026-03-25'
};

/** Pezzi di un testo senza maiuscole né punteggiatura: parole, o caratteri per il cinese. */
function pezzi(testo, aCaratteri) {
	const pulito = testo.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ');
	return aCaratteri ? [...pulito.replace(/\s+/g, '')] : pulito.split(/\s+/).filter(Boolean);
}

/** Pezzi sbagliati ogni cento del riferimento (distanza di Levenshtein sui pezzi). */
function errore(riferimento, trascritto, aCaratteri) {
	const r = pezzi(riferimento, aCaratteri);
	const h = pezzi(trascritto, aCaratteri);
	let prima = Array.from({ length: h.length + 1 }, (_, j) => j);
	for (let i = 0; i < r.length; i++) {
		const ora = [i + 1];
		for (let j = 0; j < h.length; j++)
			ora.push(Math.min(prima[j] + (r[i] === h[j] ? 0 : 1), prima[j + 1] + 1, ora[j] + 1));
		prima = ora;
	}
	return (100 * prima[h.length]) / Math.max(r.length, 1);
}

describe('Reasonance — dettatura vera: Parakeet in italiano, Qwen3-ASR in cinese (#352)', () => {
	const modelli = process.env.REASONANCE_E2E_MODELLI_VOCE;
	const parlato = process.env.REASONANCE_E2E_PARLATO_VOCE;

	before(function () {
		const cartella = cartellaModelliDiProva();
		if (!cartella || !modelli || !parlato) return this.skip();
		for (const [id, nome] of Object.entries(MODELLI)) {
			const dove = join(cartella, id);
			mkdirSync(dove, { recursive: true });
			if (!existsSync(join(dove, nome))) symlinkSync(join(modelli, nome), join(dove, nome));
		}
	});

	// il tempo che WebDriver concede a un comando torna quello di serie
	after(() => browser.setTimeout({ script: 30_000 }));

	// i collegamenti non devono restarci (rmSync toglie il collegamento, non la cartella a cui punta)
	after(() => {
		const cartella = cartellaModelliDiProva();
		if (cartella) rmSync(cartella, { recursive: true, force: true });
	});

	it('i due modelli risultano installati, senza che l’app li abbia scaricati (#352: serve una casa di prova, i modelli e il parlato)', async function () {
		if (!cartellaModelliDiProva() || !modelli || !parlato) return this.skip();
		const elenco = await invocaApp('voice_model_list');
		for (const id of Object.keys(MODELLI))
			expect(elenco.find((m) => m.id === id)?.installed).toBe(true);
	});

	for (const [lingua, modello, aCaratteri, nome] of [
		['it', 'parakeet-tdt-v3-int8', false, 'Parakeet trascrive l’italiano'],
		['zh', 'qwen3-asr-0.6b-int8', true, 'Qwen3-ASR trascrive il cinese']
	])
		it(`${nome}: poche parole sbagliate, dal comando vero (#352: serve una casa di prova, i modelli e il parlato)`, async function () {
			if (!cartellaModelliDiProva() || !modelli || !parlato) return this.skip();
			// Qwen3 su un parlato lungo (77 s) chiede più tempo di un modello da frase: il tempo si dice, non si indovina
			this.timeout(300_000);
			// e WebDriver di serie aspetta uno script al più 30 s (poi lo ritenta, e sono i 120 s di mocha): qui il comando ne chiede di più
			await browser.setTimeout({ script: 240_000 });
			const wavPath = join(parlato, `${lingua}.wav`);
			const detto = readFileSync(join(parlato, `${lingua}.txt`), 'utf8');
			const inizio = Date.now();
			const testo = await invocaApp('voice_transcribe_file', {
				modelId: modello,
				wavPath,
				language: lingua
			});
			const sbagliati = errore(detto, testo, aCaratteri);
			console.log(
				`${nome}: «${testo}» (${sbagliati.toFixed(1)} % di errore, ${((Date.now() - inizio) / 1000).toFixed(1)} s)`
			);
			expect(testo.length).toBeGreaterThan(0);
			expect(sbagliati).toBeLessThan(25);
		});

	// Il pezzo che Qwen3-ASR lascia vuoto: 25 s di parlato in cinese con un rumore d'ufficio a 5 dB, che il modello trascrive «提纲» e basta
	// (voice-spec.md §3). Senza la rete di `stt::decodifica_a_pezzi` (ritrascrivere in due metà un pezzo con molto parlato e quasi nessun
	// testo) la persona perde una frase intera senza accorgersene: qui il testo c'è e somiglia a quello detto.
	it('Qwen3-ASR non lascia vuoto un pezzo di parlato: la rete lo ritrascrive (#352: serve una casa di prova, i modelli e il parlato; zh-vuoto.wav)', async function () {
		if (!cartellaModelliDiProva() || !modelli || !parlato) return this.skip();
		if (!existsSync(join(parlato, 'zh-vuoto.wav'))) return this.skip();
		this.timeout(300_000);
		await browser.setTimeout({ script: 240_000 });
		const detto = readFileSync(join(parlato, 'zh-vuoto.txt'), 'utf8');
		const inizio = Date.now();
		const testo = await invocaApp('voice_transcribe_file', {
			modelId: 'qwen3-asr-0.6b-int8',
			wavPath: join(parlato, 'zh-vuoto.wav'),
			language: 'zh'
		});
		const sbagliati = errore(detto, testo, true);
		console.log(
			`pezzo vuoto: «${testo}» (${sbagliati.toFixed(1)} % di errore, ${((Date.now() - inizio) / 1000).toFixed(1)} s)`
		);
		expect([...testo].length).toBeGreaterThan(40);
		expect(sbagliati).toBeLessThan(25);
	});

	it('un modello che non è di dettatura, o che non è installato, dà un errore parlante, non un crash (#352: serve una casa di prova, i modelli e il parlato)', async function () {
		if (!cartellaModelliDiProva() || !modelli || !parlato) return this.skip();
		const wavPath = join(parlato, 'it.wav');
		const prova = (modelId) =>
			browser.execute(
				(m, w) =>
					window.__TAURI_INTERNALS__
						.invoke('voice_transcribe_file', { modelId: m, wavPath: w, language: 'it' })
						.then(
							() => 'ok',
							(e) => String(e)
						),
				modelId,
				wavPath
			);
		expect(await prova('supertonic-3-int8')).toContain('non è un modello di dettatura');
		expect(await prova('whisper-tiny-int8')).toContain('non installato');
		expect(await prova('non-esiste')).toContain('sconosciuto');
	});
});
