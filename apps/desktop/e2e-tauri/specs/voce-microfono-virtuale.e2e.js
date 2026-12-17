import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
	campo,
	cartellaModelliDiProva,
	chiudiImpostazioni,
	conClaude,
	confermaCartella,
	impostazioni,
	log,
	perTesto
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';
import {
	avviaRumore,
	chiAscolta,
	chiSuona,
	collegamenti,
	disponibile,
	formatoDelFlusso,
	FLUSSO_APP,
	suona
} from '../microfono-virtuale/microfono.mjs';
import {
	RATE,
	aLivello,
	aRate,
	erroriPerFrase,
	fraseAlSecondo,
	leggiWav,
	montaDettatura,
	scriviWav
} from '../microfono-virtuale/parlato.mjs';

// Il percorso VERO della voce, sull'app vera (#385): microfono → cattura dell'app → taglio ai silenzi → modello → testo nel campo. Prima
// la dettatura e la Conversazione erano provate solo con file dati al motore (`voce-dettatura-vera`: `voice_transcribe_file`), e la
// cattura (`mic.rs`, cpal), il taglio (`taglio.rs`) e il fine-parlato (`fine_parlato.rs`) non avevano mai sentito un microfono.
// Qui il microfono è VIRTUALE: un server audio PRIVATO (PipeWire + WirePlumber, `microfono-virtuale/audio-privato.sh`) con una sorgente
// predefinita che sente ciò che la prova le suona (frasi italiane vere di FLEURS, e il rumore di una ventola), e l'app vera, lanciata
// dentro quell'ambiente, la apre dal dispositivo «default» di ALSA come su un computer con PipeWire. Il server audio del computer di chi
// lancia non si tocca e non si raggiunge (`nascondi-audio.sh`); nessun suono arriva a un altoparlante vero.
//
// Un microfono fisico, con una voce e una stanza vere, lo prova chi ha il computer: sta in #385.
//
// Non scarica niente: il modello di dettatura è la cartella già estratta di Parakeet, collegata nella casa di prova. Le variabili:
//   REASONANCE_E2E_MODELLI_VOCE=<cartella con sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/>
//   REASONANCE_E2E_FLEURS=<cartella con test/<id>.wav: documenti/misure-voce-2026-12/audio>
//   (e le `REASONANCE_MIC_*` e l'`ALSA_CONFIG_PATH` di `audio-privato.sh`)
// Le mette `microfono-virtuale.sh`, che lancia anche lo spec; da solo si salta e lo dice (il titolo nomina la issue: il giro lo stampa
// come «da fare»).
//   apps/desktop/e2e-tauri/microfono-virtuale.sh

/** Le frasi di FLEURS da suonare, con i loro testi e le pause (`microfono-virtuale/frasi.json`). */
const frasi = JSON.parse(
	readFileSync(resolve(import.meta.dirname, '../microfono-virtuale/frasi.json'), 'utf8')
);
const PARAKEET = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
const SUPERTONIC = 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11';
const COSA = '(#385: serve il microfono virtuale, `microfono-virtuale.sh`)';
const FOTO = '../../screenshot-app-test/microfono-virtuale';
/** I livelli (valore efficace, 0-1) della stanza e del parlato: il parlato di FLEURS a 0,05 come nelle misure del taglio (#407, `voice-spec.md` §3). */
const PARLATO = 0.05;
const STANZA = 0.0005; // una stanza silenziosa: il fondo del «silenzio» di `fine_parlato.rs`
const VENTOLA = 0.016; // 10 dB sotto il parlato, sopra la soglia fissa di prima (0,015): con quella il silenzio non c'era mai
// una voce piano in una stanza quieta. Il livello è l'RMS dell'intera frase, sotto la soglia fissa di prima (0,015), ma le sillabe forti la superano: sul binario
// di prima di #407 questa prova PASSA (9/12/2026), quindi non distingue quel difetto; per farlo servirebbe una voce con i picchi sotto 0,015 (forse RMS 0,006: da provare)
const VOCE_BASSA = 0.012;

/** Il principio del nome del flusso della lettura: `alsa_playback.` per ALSA, `cpal-pulseaudio-` per Pulse (#427). */
const SUONA_APP = process.env.REASONANCE_AUDIO_COME_VIBEDRIVE
	? 'cpal-pulseaudio-'
	: 'alsa_playback.';

const MIC = 'form.campo button[aria-label="Detta a voce"]';
const FERMA = 'form.campo button[aria-label="Ferma la dettatura"]';
const STATO = 'p.campo__avviso';

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const stato = async () => ((await $(STATO).isExisting()) ? testo(await $(STATO)) : '');

describe('Reasonance — voce: il microfono (virtuale) → l’app vera → il testo nel campo (#385)', () => {
	let pronto = false;
	let finto;
	let rumore;
	/** I WAV da suonare, con la linea del tempo di quello lungo. */
	const audio = {};

	/** Un parlato di FLEURS, a un livello, come campioni della frequenza di lavoro. */
	const carica = (id, livello) => {
		const w = leggiWav(join(process.env.REASONANCE_E2E_FLEURS, 'test', `${id}.wav`));
		return { campioni: aLivello(aRate(w.campioni, w.rate), livello) };
	};

	before(async function () {
		const cartella = cartellaModelliDiProva();
		const modelli = process.env.REASONANCE_E2E_MODELLI_VOCE;
		const fleurs = process.env.REASONANCE_E2E_FLEURS;
		pronto = !!(cartella && modelli && fleurs && disponibile());
		if (!pronto) return;
		// il modello di dettatura: un collegamento nella casa di prova, con il nome che l'app si aspetta (non si scarica niente)
		const dove = join(cartella, 'parakeet-tdt-v3-int8');
		mkdirSync(dove, { recursive: true });
		if (!existsSync(join(dove, PARAKEET)))
			symlinkSync(join(modelli, PARAKEET), join(dove, PARAKEET));
		// le registrazioni: la frase breve (a due livelli) e la dettatura lunga con il suo taglio fisso a 30 s nel mezzo di una frase
		const d = mkdtempSync(join(tmpdir(), 'reasonance-microfono-audio-'));
		const breve = montaDettatura([carica(frasi.breve.id, PARLATO)], [0.2]);
		audio.breve = join(d, 'breve.wav');
		scriviWav(audio.breve, breve.campioni, RATE);
		const bassa = montaDettatura([carica(frasi.breve.id, VOCE_BASSA)], [0.2]);
		audio.bassa = join(d, 'bassa.wav');
		scriviWav(audio.bassa, bassa.campioni, RATE);
		const lunga = montaDettatura(
			frasi.lunga.map((f) => carica(f.id, PARLATO)),
			frasi.pauseDopoS
		);
		audio.lunga = join(d, 'lunga.wav');
		audio.tempiLunga = lunga.tempi;
		audio.durataLunga = lunga.durataS;
		scriviWav(audio.lunga, lunga.campioni, RATE);
		// la chat per i turni a voce: con Claude (il finto modello) e una cartella di lavoro già scelta, come una persona che ha già
		// scritto una volta: il primo invio senza cartella chiede il nome, e una Conversazione non può aspettare un clic
		finto = await avviaFinto('modello', {
			corpi: mkdtempSync(join(tmpdir(), 'reasonance-corpi-'))
		});
		await campo();
		await conClaude();
		await (await campo()).setValue('Ciao');
		await (await $('button[aria-label="Invia"]')).click();
		await confermaCartella();
		await aspettaRisposte(1);
	});

	// i processi della prova, e il tempo che WebDriver concede a un comando, tornano come erano
	after(async () => {
		await rumore?.ferma();
		await finto?.ferma();
		await browser.setTimeout({ script: 30_000 });
	});

	// Una prova che cade lascia il microfono aperto («Ferma la dettatura» ancora lì): la prova dopo non troverebbe il microfono da cliccare e
	// cadrebbe a catena, per un motivo che non è suo (sul binario di prima di #407 ne cadevano tre per una). Qui si chiude, come farebbe
	// una persona, e si aspetta la trascrizione. Se la dettatura è già chiusa (una prova passata) non fa niente; non fa mai cadere una prova.
	afterEach(async () => {
		try {
			if (!pronto || !(await $(FERMA).isExisting())) return;
			await (await $(FERMA)).click();
			await browser.waitUntil(
				async () => (await $(MIC).isExisting()) && !/Trascrivo/.test(await stato()),
				{ timeout: 60_000, interval: 250 }
			);
		} catch {
			/* l'app non c'è più, o la trascrizione non finisce: la prova dopo lo dirà col suo messaggio */
		}
	});

	/** Aspetta che le risposte siano almeno `k` e il turno sia finito. */
	async function aspettaRisposte(k) {
		await browser.waitUntil(
			async () =>
				(await $$('#turni > li.turno[data-risposta]')).length >= k &&
				(await (await log()).getAttribute('aria-busy')) === 'false',
			{ timeout: 120_000, interval: 500, timeoutMsg: `la risposta ${k} non arriva` }
		);
	}

	/** La stanza: il rumore di fondo a un livello, acceso (spegnendo quello di prima). */
	async function stanza(livello, seme = 1) {
		await rumore?.ferma();
		rumore = await avviaRumore(livello, seme);
		await pausa(1500); // il fondo c'è da un po' quando una persona comincia: la regola lo cerca sugli ultimi secondi
	}

	/** Il testo del campo, vuotato come una persona: tutto selezionato, poi cancellato. */
	async function svuotaCampo() {
		const c = await campo();
		await c.click();
		await browser.keys(['Control', 'a']);
		await browser.keys('Backspace');
	}

	/** Un clic sul microfono, e si aspetta «Ti ascolto». Dice anche a chi è collegata la sorgente: l'app (per ALSA, o per Pulse come in vibedrive), o la prova non vale. */
	async function cominciaADettare() {
		const mic = await $(MIC);
		await mic.waitForClickable({ timeout: 15_000 });
		await mic.click();
		await browser.waitUntil(async () => /Ti ascolto/.test(await stato()), {
			timeout: 15_000,
			timeoutMsg: `nessun «Ti ascolto» dopo il clic sul microfono: «${await stato()}»`
		});
		let ascoltano = [];
		await browser.waitUntil(
			async () => (ascoltano = chiAscolta()).some((n) => n.startsWith(FLUSSO_APP)),
			{
				timeout: 8_000,
				timeoutMsg: `l'app non è collegata al microfono virtuale. Collegamenti:\n${collegamenti()}`
			}
		);
		return ascoltano;
	}

	/** Fine della dettatura a mano: «Ferma la dettatura», e si aspetta la trascrizione. */
	async function fermaEAspetta() {
		await (await $(FERMA)).click();
		await browser.waitUntil(
			async () =>
				/Testo inserito|Non ho sentito|Trascrizione fallita|Comando|Annullato|svuotato/.test(
					await stato()
				),
			{
				timeout: 120_000,
				interval: 250,
				timeoutMsg: `la trascrizione non finisce dopo «Ferma la dettatura»: «${await stato()}»`
			}
		);
		return stato();
	}

	/** Cambia il «Quando detti» nelle Impostazioni, come farebbe una persona. */
	async function quandoDetti(nome) {
		await impostazioni('Voce e lettura');
		const scelta = await perTesto(
			'dialog.impostazioni [role="radiogroup"][aria-label="Quando detti"] [role="radio"]',
			nome
		);
		await scelta.click();
		await browser.waitUntil(async () => (await scelta.getAttribute('aria-checked')) === 'true', {
			timeout: 5_000
		});
		await chiudiImpostazioni();
	}

	it(`senza che nessuno parli, la dettatura dice che non ha sentito nulla, e non inventa parole ${COSA}`, async function () {
		if (!pronto) return this.skip();
		await stanza(STANZA);
		const ascoltano = await cominciaADettare();
		const f = formatoDelFlusso();
		console.log(
			`il microfono virtuale è ascoltato da: ${ascoltano.join(', ')}${f ? ` (aperto a ${f.rate} Hz, ${f.canali} canali, ${f.formato})` : ''}`
		);
		await pausa(2500); // il tempo di una persona che sta zitta, oltre i 0,4 s sotto i quali l'app scarta
		const esito = await fermaEAspetta();
		console.log(`stanza vuota → «${esito}»`);
		expect(esito).toContain('Non ho sentito');
		expect(String(await (await campo()).getValue())).toBe('');
	});

	it(`una frase detta in una stanza quieta arriva nel campo, con poche parole sbagliate ${COSA}`, async function () {
		if (!pronto) return this.skip();
		this.timeout(180_000);
		await browser.setTimeout({ script: 240_000 });
		await stanza(STANZA);
		await cominciaADettare();
		await suona(audio.breve);
		await pausa(500); // il tempo di una persona che ha finito e va al pulsante
		await browser.saveScreenshot(`${FOTO}/01-breve-ti-ascolto.png`);
		const inizio = Date.now();
		const esito = await fermaEAspetta();
		const trascritto = String(await (await campo()).getValue());
		const r = erroriPerFrase([frasi.breve.testo], trascritto);
		console.log(
			`frase breve: «${trascritto}» (${r.errori} errori su ${r.parole} parole, ${r.percento.toFixed(1)} %; trascritta in ${((Date.now() - inizio) / 1000).toFixed(1)} s)\n   detta: «${frasi.breve.testo}»`
		);
		await browser.saveScreenshot(`${FOTO}/02-breve-testo-inserito.png`);
		expect(esito).toContain('Testo inserito');
		expect(trascritto.length).toBeGreaterThan(0);
		expect(r.percento).toBeLessThanOrEqual(20);
	});

	it(`una dettatura lunga, con la ventola accesa e una pausa lunga, si taglia in una pausa e tutte le frasi arrivano ${COSA}`, async function () {
		if (!pronto) return this.skip();
		this.timeout(300_000);
		await browser.setTimeout({ script: 240_000 });
		// la dettatura è fatta perché un taglio fisso a 30 s cada dentro una frase: se non lo fosse la prova non proverebbe il taglio
		const nellaFrase = fraseAlSecondo(audio.tempiLunga, 30);
		const t = audio.tempiLunga[nellaFrase];
		expect(nellaFrase).toBeGreaterThanOrEqual(0);
		expect(30 - t.da).toBeGreaterThan(1);
		expect(t.a - 30).toBeGreaterThan(1);
		await svuotaCampo();
		await stanza(VENTOLA, 2);
		await cominciaADettare();
		await suona(audio.lunga);
		await pausa(500);
		const inizio = Date.now();
		const esito = await fermaEAspetta();
		const trascritto = String(await (await campo()).getValue());
		const r = erroriPerFrase(
			frasi.lunga.map((f) => f.testo),
			trascritto
		);
		console.log(
			`dettatura lunga (${audio.durataLunga.toFixed(0)} s, ventola a ${VENTOLA}): ${r.errori} errori su ${r.parole} parole (${r.percento.toFixed(1)} %), ${((Date.now() - inizio) / 1000).toFixed(1)} s per trascriverla\n   «${trascritto}»`
		);
		for (const [i, f] of r.frasi.entries())
			console.log(
				`   frase ${i + 1}${i === nellaFrase ? ' (quella che un taglio fisso a 30 s spezzerebbe)' : ''}: ${f.errori}/${f.parole}`
			);
		await browser.saveScreenshot(`${FOTO}/03-lunga-testo-inserito.png`);
		expect(esito).toContain('Testo inserito');
		expect(r.percento).toBeLessThanOrEqual(20);
		// la frase che il taglio fisso avrebbe spezzato arriva intera (al più un errore, come le altre)
		expect(r.frasi[nellaFrase].errori).toBeLessThanOrEqual(2);
	});

	it(`Conversazione: detta la frase e fatta la pausa, il turno si chiude da solo e parte, anche con la ventola accesa ${COSA}`, async function () {
		if (!pronto) return this.skip();
		this.timeout(180_000);
		await browser.setTimeout({ script: 240_000 });
		await svuotaCampo();
		await quandoDetti('Parliamo');
		await stanza(VENTOLA, 3);
		const turniPrima = (await $$('#turni .turno__domanda')).length;
		await cominciaADettare();
		expect(await stato()).toContain('quando smetti di parlare');
		await suona(audio.breve);
		const fineParlato = Date.now();
		// nessun clic: il fine-parlato (1,8 s di fondo dopo aver sentito parlare) chiude il turno, lo trascrive e lo manda
		await browser.waitUntil(async () => (await $$('#turni .turno__domanda')).length > turniPrima, {
			timeout: 30_000,
			interval: 100,
			timeoutMsg: `il turno non si chiude da solo: «${await stato()}»; il microfono ${(await $(FERMA).isExisting()) ? 'ascolta ancora' : 'non ascolta più'}`
		});
		const ritardo = (Date.now() - fineParlato) / 1000;
		const domande = await $$('#turni .turno__domanda');
		const mandata = await testo(domande[domande.length - 1]);
		const r = erroriPerFrase([frasi.breve.testo], mandata);
		console.log(
			`Conversazione con la ventola: il turno si è chiuso ${ritardo.toFixed(1)} s dopo la fine del file e ha mandato «${mandata}» (${r.percento.toFixed(1)} % di parole sbagliate)`
		);
		await browser.saveScreenshot(`${FOTO}/04-conversazione-inviata.png`);
		expect(r.percento).toBeLessThanOrEqual(20);
		// il microfono si è fermato da sé e l'AI risponde (il finto modello)
		await $(MIC).waitForExist({ timeout: 10_000 });
		await aspettaRisposte(2);
		expect(ritardo).toBeLessThan(12); // 1,8 s di pausa + il tempo del modello: «mai» è il difetto della soglia fissa
	});

	it(`Conversazione: solo il rumore della stanza non apre né chiude un turno, e il pulsante lo ferma ${COSA}`, async function () {
		if (!pronto) return this.skip();
		this.timeout(120_000);
		await stanza(VENTOLA, 4);
		const turniPrima = (await $$('#turni .turno__domanda')).length;
		await cominciaADettare();
		await pausa(7000); // oltre i 1,8 s del fine-parlato, e oltre i 10 s della finestra del fondo non serve: nessuno ha parlato
		expect(await $(FERMA).isExisting()).toBe(true); // ascolta ancora
		expect((await $$('#turni .turno__domanda')).length).toBe(turniPrima);
		await fermaEAspetta();
		expect((await $$('#turni .turno__domanda')).length).toBe(turniPrima); // niente è stato mandato
		expect(String(await (await campo()).getValue())).toBe('');
	});

	it(`Conversazione: una voce piano (RMS 0,012) in una stanza quieta apre e chiude il turno ${COSA}`, async function () {
		if (!pronto) return this.skip();
		this.timeout(180_000);
		await browser.setTimeout({ script: 240_000 });
		await stanza(STANZA, 5);
		const turniPrima = (await $$('#turni .turno__domanda')).length;
		await cominciaADettare();
		await suona(audio.bassa);
		const fineParlato = Date.now();
		await browser.waitUntil(async () => (await $$('#turni .turno__domanda')).length > turniPrima, {
			timeout: 30_000,
			interval: 100,
			timeoutMsg: `con la voce piano il turno non si chiude da solo: «${await stato()}»`
		});
		const ritardo = (Date.now() - fineParlato) / 1000;
		const domande = await $$('#turni .turno__domanda');
		const mandata = await testo(domande[domande.length - 1]);
		const r = erroriPerFrase([frasi.breve.testo], mandata);
		console.log(
			`Conversazione con la voce piano (${VOCE_BASSA}): chiuso ${ritardo.toFixed(1)} s dopo la fine del file, mandato «${mandata}» (${r.percento.toFixed(1)} %)`
		);
		expect(r.percento).toBeLessThanOrEqual(25);
		await aspettaRisposte(3);
	});

	// #427: in vibedrive la lettura «riusciva» e non si sentiva (ALSA su «null»). Qui il suono deve arrivare al server audio: il flusso
	// dell'app è collegato alla sua uscita. Ultimo apposta: la voce si installa solo qui e non cambia i casi di prima.
	it(`la lettura ad alta voce arriva al server audio, anche quando c'è solo per Pulse (#427) ${COSA}`, async function () {
		if (!pronto) return this.skip();
		this.timeout(120_000);
		const voce = join(process.env.REASONANCE_E2E_MODELLI_VOCE, SUPERTONIC);
		if (!existsSync(voce)) throw new Error(`manca la voce di prova in ${voce}`);
		const dove = join(cartellaModelliDiProva(), 'supertonic-3-int8');
		mkdirSync(dove, { recursive: true });
		if (!existsSync(join(dove, SUPERTONIC))) symlinkSync(voce, join(dove, SUPERTONIC));
		await impostazioni('Voce e lettura');
		await (await perTesto('dialog.impostazioni button', 'Prova la voce')).click();
		const corpo = async () => String(await $('dialog.impostazioni').getProperty('textContent'));
		await browser.waitUntil(
			async () => /voce naturale funziona|voce naturale non è disponibile/i.test(await corpo()),
			{
				timeout: 60_000,
				interval: 500,
				timeoutMsg: 'nessun esito da «Prova la voce» in 60 s'
			}
		);
		const esito = (await corpo()).match(
			/(La voce naturale funziona[^.]*\.|La voce naturale non è disponibile[^\n]*)/
		)?.[1];
		console.log(`la lettura: «${esito}»`);
		let suonano = [];
		await browser.waitUntil(
			async () => (suonano = chiSuona()).some((n) => n.startsWith(SUONA_APP)),
			{
				timeout: 15_000,
				interval: 100,
				timeoutMsg: `la lettura non arriva all'uscita del server audio. Collegamenti:\n${collegamenti()}`
			}
		);
		console.log(`l'uscita del server audio suona: ${suonano.join(', ')}`);
		await browser.saveScreenshot(`${FOTO}/lettura-ad-alta-voce.png`);
		await chiudiImpostazioni();
		expect(esito).toMatch(/La voce naturale funziona/);
	});
});
