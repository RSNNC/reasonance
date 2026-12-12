/**
 * Lettura ad alta voce (voce #5, Fetta 0): ponte verso i comandi Rust `tts_speak`/`tts_stop`
 * (TTS di SISTEMA, zero download). Fuori da Tauri (dev nel browser) è un no-op silenzioso, così
 * la logica di chat non si rompe. Gli errori del TTS di sistema non devono mai bloccare la chat.
 */
import { inTauri } from '../transport/cli';
import { getLocale } from '../paraglide/runtime.js';
import { m } from '../paraglide/messages.js';

/**
 * Toglie emoji/pittogrammi dal testo da LEGGERE (collaudo utente: la voce leggeva «✅» come
 * «segno di spunta» e le emoji sconvolgevano la pronuncia delle parole intorno). Le emoji
 * restano nel testo SCRITTO — alla voce arriva solo il contenuto verbale. (Farne interpretare
 * il tono al motore è un raffinamento futuro: Kokoro non ha un controllo di tono per-frase.)
 */
export function stripEmoji(s: string): string {
	return s
		.replace(/\p{Extended_Pictographic}/gu, '') // emoji e simboli pittografici
		.replace(/\u{FE0E}|\u{FE0F}|\u{200D}|\u{20E3}/gu, '') // variation selector, ZWJ, keycap
		.replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '') // toni pelle
		.replace(/ {2,}/g, ' ');
}

/**
 * Marcatori residui che NON devono mai arrivare alla voce («asterisco asterisco» al collaudo:
 * un grassetto SPEZZATO tra due frasi sfugge allo strip a coppie di stripInlineMarkdown).
 * Per il PARLATO i simboli tipografici si tolgono sempre: asterischi/backtick via,
 * underscore→spazio (snake_case si legge meglio), cancelletti a inizio riga via.
 */
export function speechText(s: string): string {
	return stripEmoji(s)
		.replace(/[*`]+/g, '')
		.replace(/^#+\s*/gm, '')
		.replace(/_/g, ' ')
		.replace(/ {2,}/g, ' ');
}

/** Esito della lettura: quale motore ha parlato (mai più fallback MUTO). */
export type SpeakOutcome = { engine: 'neural' | 'system'; reason?: string } | undefined;

/** Legge `text` ad alta voce (interrompe una lettura in corso). No-op se vuoto o fuori da Tauri.
 *  La lingua guida la voce neurale Kokoro (es. `it` → if_sara); il fallback è la voce di sistema
 *  e viene RIPORTATO al chiamante (engine + motivo) così la UI può dirlo all'utente. */
export async function speak(text: string): Promise<SpeakOutcome> {
	const clean = speechText(text).trim();
	if (!inTauri() || !clean) return undefined;
	try {
		const { invoke } = await import('@tauri-apps/api/core');
		const res = await invoke<string>('tts_speak', { text: clean, lang: getLocale() });
		if (res.startsWith('system:')) return { engine: 'system', reason: res.slice(7) };
		return { engine: 'neural' };
	} catch {
		return undefined; /* TTS non disponibile: silenzioso */
	}
}

/** Prova la voce NATURALE senza fallback: Ok = parla Kokoro, Err = il motivo esatto.
 *  Per il tasto «Prova la voce» nelle Impostazioni (diagnosi in un click). */
export async function testNeuralVoice(): Promise<{ ok: boolean; error?: string }> {
	if (!inTauri()) return { ok: false, error: m.chat_tts_solo_desktop() };
	try {
		const { invoke } = await import('@tauri-apps/api/core');
		await invoke<string>('tts_speak', {
			text: m.chat_tts_prova_voce(),
			lang: getLocale(),
			strict: true
		});
		return { ok: true };
	} catch (e) {
		return { ok: false, error: e instanceof Error ? e.message : String(e) };
	}
}

/** Ferma la lettura in corso. */
export async function stop(): Promise<void> {
	if (!inTauri()) return;
	try {
		const { invoke } = await import('@tauri-apps/api/core');
		await invoke('tts_stop');
	} catch {
		/* ignora */
	}
}
