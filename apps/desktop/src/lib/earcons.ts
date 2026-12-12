/**
 * Earcon di stato (#81): brevi segnali sonori per notificare, SENZA guardare lo schermo,
 * gli eventi che contano — risposta pronta, errore, serve attenzione (permesso).
 *
 * Web Audio puro (oscillatori) → nessun file audio, footprint zero, coerente con l'app
 * Tauri leggera. Gated sulla preferenza `sound` (default OFF, opt-in dal pannello
 * Accessibilità): a preferenza spenta è un no-op. L'AudioContext è creato pigramente al
 * primo suono (dopo il gesto utente dell'invio → nessun blocco di autoplay) e riusato.
 */
import { invoke } from '@tauri-apps/api/core';
import { preferences } from './preferences.svelte';
import { inTauri } from './transport/cli';
import { registraErrore } from './registro.svelte';
import { m } from './paraglide/messages.js';
import { getLocale } from './paraglide/runtime.js';

export type Earcon = 'complete' | 'error' | 'attention';

// Melodie brevi (Hz) + timbro. `complete` sale (positivo), `error` scende (negativo),
// `attention` è un doppio bip neutro.
const TONES: Record<Earcon, { freqs: number[]; type: OscillatorType }> = {
	complete: { freqs: [660, 880], type: 'sine' },
	error: { freqs: [400, 300], type: 'triangle' },
	attention: { freqs: [560, 560], type: 'sine' }
};

let ctx: AudioContext | null = null;

/** Perché i suoni non si sentono e, quando lo sappiamo, il comando che li rimette a posto. */
export interface GuaioAudio {
	perche: string;
	/** Da dare in un terminale (Linux, un pacchetto che manca). `null` = non c'è un rimedio noto. */
	comando: string | null;
}

/**
 * L'ultimo motivo per cui il suono non si è sentito, o `null` se va tutto bene.
 *
 * Esiste perché il fallimento era **muto**: `resume()` veniva lanciato con `void` e, se il motore
 * lo rifiutava, non lo sapeva nessuno — né l'utente né noi. L'utente vedeva un toggle acceso e
 * sentiva silenzio, che è il modo peggiore di rompersi.
 */
let ultimoGuaio: GuaioAudio | null = null;

/** Perché i suoni non si sentono (o `null` se il contesto audio è vivo). Per la UI e i test. */
export function guaioAudio(): GuaioAudio | null {
	return ultimoGuaio;
}

/** Ciò che risponde `suoni_cosa_manca` (src-tauri/src/suoni.rs). */
interface AudioMancante {
	pacchetti: string[];
	comando: string | null;
}

/**
 * Il motore ha rifiutato di avviare l'audio: perché, in parole che servono a chi legge.
 *
 * Su Linux la frase del motore («InvalidStateError: Failed to start the audio device») fa pensare
 * all'audio del sistema, e invece quasi sempre manca un pacchetto di GStreamer: su EndeavourOS è
 * successo con `gst-plugins-good`, che `webkit2gtk-4.1` chiede solo come facoltativo (31/10/2026).
 * Il lato Rust guarda quale pezzo manca e come si installa su questa distribuzione; se non manca
 * niente che sappia vedere, resta la frase breve («il sistema ha rifiutato di avviare l'audio»), senza inventare una causa:
 * il nome dell'errore del motore sta nel registro (D23), non qui.
 */
async function spiegaRifiuto(_e: unknown): Promise<GuaioAudio> {
	const grezzo = {
		perche: m.suoni_rifiuto_breve(),
		comando: null
	};
	if (!inTauri()) return grezzo;
	let manca: AudioMancante | null;
	try {
		manca = await invoke<AudioMancante | null>('suoni_cosa_manca');
	} catch {
		return grezzo;
	}
	if (!manca?.pacchetti.length) return grezzo;
	// l'elenco dei nomi si congiunge nella lingua attiva («a e b», «a and b»)
	const nomi = new Intl.ListFormat(getLocale(), { style: 'long', type: 'conjunction' }).format(
		manca.pacchetti
	);
	const molti = manca.pacchetti.length > 1;
	return manca.comando
		? {
				perche: molti ? m.suoni_manca_molti_comando({ nomi }) : m.suoni_manca_uno_comando({ nomi }),
				comando: manca.comando
			}
		: {
				perche: molti ? m.suoni_manca_molti_gestore({ nomi }) : m.suoni_manca_uno_gestore({ nomi }),
				comando: null
			};
}

function getCtx(): AudioContext | null {
	if (typeof window === 'undefined') return null;
	const AC =
		window.AudioContext ??
		(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
	if (!AC) {
		ultimoGuaio = { perche: m.suoni_senza_web_audio(), comando: null };
		return null;
	}
	// ⚠️ Qui il contesto si CREA e basta: niente `resume()`. Il risveglio ha un posto solo —
	// `sbloccaAudio` — perché due `resume()` in volo scriverebbero `ultimoGuaio` senza coordinarsi e
	// vincerebbe quello che si risolve per ultimo, non quello giusto.
	ctx ??= new AC();
	return ctx;
}

// ---------- Il riposo: il motore audio dorme quando non deve suonare ----------
//
// Un AudioContext acceso lavora anche in silenzio: su Linux tiene in piedi la catena di GStreamer, e dove non c'è una
// scheda audio (un contenitore, un server) gira a vuoto e occupa un processore intero (03/11/2026: 88 minuti di CPU in
// meno di due ore, a turni finiti). Per questo il contesto si addormenta poco dopo l'ultimo suono, e mai mentre
// l'agente lavora: il suono di fine risposta deve partire anche dove il motore vuole un gesto per risvegliarlo
// (Chromium/WebView2 senza attivazione recente). Ci si sveglia all'invio, che è un gesto. WebKitGTK nell'app vera
// riaccende un contesto addormentato anche senza gesto (provato il 03/11/2026); se un motore rifiutasse, da lì in poi il
// contesto resta sveglio come prima e il prossimo gesto lo riaccende.

/** Quanto resta sveglio il contesto dopo la fine dell'ultimo suono, o dopo la fine di un turno. */
export const RIPOSO_MS = 1500;
/** Quanto si aspetta un risveglio senza gesto prima di dirlo rifiutato (`resume()` può restare in sospeso). */
const RISVEGLIO_MS = 400;

let timerRiposo: ReturnType<typeof setTimeout> | undefined;
/** Addormentato da noi (non «mai sbloccato»): si può risvegliare senza chiedere un gesto. */
let addormentato = false;
/** Il motore ha rifiutato un risveglio senza gesto: da qui in poi il contesto resta sveglio. */
let soloConGesto = false;
/** Turni dell'agente in corso: il loro suono di fine deve trovare il contesto sveglio. */
let turni = 0;
/** Dove finisce, nel tempo del contesto, l'ultimo suono programmato. */
let fineUltimoSuono = 0;

function programmaRiposo(audio: AudioContext): void {
	clearTimeout(timerRiposo);
	if (soloConGesto || turni > 0) return;
	const restano = Math.max(0, fineUltimoSuono - audio.currentTime) * 1000;
	timerRiposo = setTimeout(() => {
		if (audio.state !== 'running' || turni > 0 || soloConGesto) return;
		addormentato = true;
		void audio.suspend().catch(() => undefined);
	}, restano + RIPOSO_MS);
}

/** Risveglia un contesto addormentato da noi; `false` se il motore vuole un gesto. */
async function risveglia(audio: AudioContext): Promise<boolean> {
	clearTimeout(timerRiposo);
	try {
		await Promise.race([
			audio.resume(),
			new Promise((_, no) => setTimeout(() => no(new Error('risveglio in sospeso')), RISVEGLIO_MS))
		]);
	} catch {
		/* si guarda lo stato qui sotto */
	}
	addormentato = false;
	if (audio.state === 'running') return true;
	soloConGesto = true;
	ultimoGuaio = {
		perche: m.suoni_serve_un_gesto(),
		comando: null
	};
	return false;
}

/**
 * Comincia un turno dell'agente: il contesto si sveglia adesso (chi invia ha appena fatto un gesto) e resta sveglio
 * fino alla fine, perché il suono di fine risposta parta. Da chiamare all'invio.
 */
export function turnoInizia(): void {
	turni++;
	clearTimeout(timerRiposo);
	if (!preferences.sound || !ctx || !addormentato) return;
	void risveglia(ctx);
}

/** Finisce un turno: dopo il suono di fine (se c'è) il contesto torna a dormire. */
export function turnoFinisce(): void {
	turni = Math.max(0, turni - 1);
	if (ctx?.state === 'running') programmaRiposo(ctx);
}

/** Solo per le prove: il modulo come all'avvio (nel browser delle prove i moduli non si ricaricano). */
export function azzeraPerLeProve(): void {
	clearTimeout(timerRiposo);
	ctx = null;
	ultimoGuaio = null;
	addormentato = false;
	soloConGesto = false;
	turni = 0;
	fineUltimoSuono = 0;
}

/** Suoni spenti: il contesto si addormenta subito (zero lavoro, come promette l'interruttore). */
export function spegniAudio(): void {
	clearTimeout(timerRiposo);
	if (!ctx || ctx.state !== 'running') return;
	addormentato = true;
	void ctx.suspend().catch(() => undefined);
}

/**
 * Sblocca il contesto audio. **Va chiamata da dentro un gesto dell'utente**: il motore della
 * webview accetta di far partire l'audio solo lì (WebKitGTK e Chromium/WebView2 allo stesso modo).
 *
 * Restituisce il motivo per cui l'audio NON è disponibile, o `null` se ora è vivo — così chi accende
 * i suoni può dirlo all'utente subito, invece di lasciarlo davanti a un toggle acceso e al silenzio.
 */
export async function sbloccaAudio(): Promise<GuaioAudio | null> {
	const audio = getCtx();
	if (!audio) return ultimoGuaio;
	clearTimeout(timerRiposo);
	if (audio.state === 'suspended') {
		try {
			await audio.resume();
			ultimoGuaio = null;
			addormentato = false; // `soloConGesto` resta: un motore che ha rifiutato un risveglio lo rifiuterebbe ancora
		} catch (e: unknown) {
			const prima = ultimoGuaio;
			ultimoGuaio = await spiegaRifiuto(e);
			// il registro (D23), una volta per guaio
			if (prima?.perche !== ultimoGuaio.perche)
				registraErrore(
					m.registro_area_suoni(),
					m.suoni_non_partono(),
					`${String(e)}\n${ultimoGuaio.perche}${ultimoGuaio.comando ? `\n${ultimoGuaio.comando}` : ''}`
				);
		}
	} else {
		ultimoGuaio = null;
	}
	if (audio.state === 'running') programmaRiposo(audio);
	return ultimoGuaio;
}

/**
 * Sblocco audio (collaudo utente: «i suoni di stato non funzionano»): il motore rifiuta il
 * `resume()` FUORI da un gesto utente, e gli earcon partono da eventi asincroni (fine
 * risposta) → contesto sospeso → silenzio. Al primo gesto REALE (click/tasto) creiamo e
 * sblocchiamo il contesto. Da chiamare al bootstrap dell'app.
 *
 * ⚠️ Questi listener da soli NON bastano, ed è il bug: il gesto con cui l'utente **accende** i
 * suoni arriva qui quando `preferences.sound` è ancora `false` (il `pointerdown` precede il
 * `change` che scrive la preferenza) → si scarta proprio il gesto che serviva, e lo sblocco slitta
 * al successivo. Se l'utente accende i suoni e poi resta a guardare il turno senza toccare più
 * niente, non sente nulla. Per questo chi accende il toggle chiama `sbloccaAudio()` di suo.
 *
 * I listener restano: servono finché il contesto non è mai partito, e di nuovo se un motore ha rifiutato un risveglio
 * senza gesto. Un contesto addormentato da noi invece non si sveglia a ogni clic: lo sveglia l'invio, o il suono.
 */
export function initEarcons(): void {
	if (typeof window === 'undefined') return;
	const unlock = () => {
		// A suoni SPENTI niente contesto (zero risorse audio, come promette il toggle).
		if (!preferences.sound) return;
		if (ctx && (ctx.state === 'running' || (addormentato && !soloConGesto))) return;
		void sbloccaAudio();
	};
	window.addEventListener('pointerdown', unlock, { passive: true });
	window.addEventListener('keydown', unlock, { passive: true });
}

/** Un tono con inviluppo morbido (niente click) e volume basso (non invadente). */
function beep(
	audio: AudioContext,
	freq: number,
	startAt: number,
	dur: number,
	type: OscillatorType
): void {
	const osc = audio.createOscillator();
	const gain = audio.createGain();
	osc.type = type;
	osc.frequency.value = freq;
	const peak = 0.06;
	gain.gain.setValueAtTime(0.0001, startAt);
	gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.012);
	gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
	osc.connect(gain).connect(audio.destination);
	osc.start(startAt);
	osc.stop(startAt + dur + 0.02);
}

/** Riproduce un earcon se i suoni di stato sono attivi; altrimenti no-op. */
export function playEarcon(kind: Earcon): void {
	if (!preferences.sound) return;
	const audio = getCtx();
	if (!audio) return;
	if (audio.state === 'suspended' && addormentato) {
		void risveglia(audio).then((sveglio) => sveglio && suona(audio, kind));
		return;
	}
	// Contesto sospeso = gli oscillatori suonerebbero nel vuoto. Non è un dettaglio da ignorare:
	// è esattamente il sintomo «i suoni sono attivi ma non si sentono».
	if (audio.state === 'suspended') {
		ultimoGuaio = {
			perche: m.suoni_non_sbloccato(),
			comando: null
		};
		return;
	}
	suona(audio, kind);
}

function suona(audio: AudioContext, kind: Earcon): void {
	const { freqs, type } = TONES[kind];
	const step = 0.12;
	const t0 = audio.currentTime;
	freqs.forEach((f, i) => beep(audio, f, t0 + i * step, 0.11, type));
	fineUltimoSuono = Math.max(fineUltimoSuono, t0 + (freqs.length - 1) * step + 0.13);
	programmaRiposo(audio);
}
