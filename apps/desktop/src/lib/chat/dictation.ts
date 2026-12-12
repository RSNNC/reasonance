/**
 * Dettatura a voce (voce #5, Fetta 1): ponte verso i comandi Rust del microfono
 * (`voice_dictation_start/stop/cancel`) e scelta del modello di dettatura installato.
 * Fuori da Tauri (dev nel browser) tutto è indisponibile in modo pulito: il bottone
 * microfono resta visibile ma disabilitato con spiegazione (pattern del paperclip).
 */
import { inTauri } from '../transport/cli';
import { getLocale } from '../paraglide/runtime.js';

/** Il modello di dettatura delle 25 lingue europee (NVIDIA Parakeet TDT 0.6B v3). */
export const PARAKEET_ID = 'parakeet-tdt-v3-int8';
/** Il modello di dettatura di tutte le altre lingue (Qwen3-ASR 0.6B). */
export const QWEN3_ID = 'qwen3-asr-0.6b-int8';
/** La voce di lettura (Supertonic): non è un modello di dettatura, ma sta nello stesso pacchetto voce. */
export const SUPERTONIC_ID = 'supertonic-3-int8';
/** I Whisper di prima, dal migliore al più leggero: non si offrono più da scaricare, ma chi li ha ancora installati
 *  detta con loro finché non scarica il modello nuovo (ripiego), e «Elimina» li toglie. */
export const WHISPER_DI_PRIMA = ['whisper-small-int8', 'whisper-tiny-int8'] as const;

/** Le 25 lingue di Parakeet (tutte europee), come codice di lingua a due lettere. */
export const LINGUE_PARAKEET = [
	...['bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it'],
	...['lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv', 'ru', 'uk']
] as const;

export interface VoiceModelInfo {
	id: string;
	label: string;
	size: number;
	installed: boolean;
}

/** Il codice di lingua a due lettere, in minuscolo: «it-IT», «IT», «pt_BR» e « de » diventano «it», «it», «pt», «de». */
function linguaBase(lingua: string): string {
	return lingua.trim().split(/[-_]/)[0]!.toLowerCase();
}

/**
 * Il modello di dettatura che serve a una lingua: Parakeet se è una delle 25 europee, Qwen3-ASR per tutte le altre
 * (anche per le lingue che nessuno dei due ha). Senza lingua il modello delle lingue europee, quello di serie.
 * **Funzione pura, uguale a `model_for_language` di `src-tauri/src/stt.rs`**: la tabella condivisa è
 * `tests/fixtures/modello-dettatura.json`.
 */
export function dictationModelForLanguage(lingua: string): string {
	const l = linguaBase(lingua);
	return l === '' || (LINGUE_PARAKEET as readonly string[]).includes(l) ? PARAKEET_ID : QWEN3_ID;
}

/**
 * Il modello con cui dettare, fra quelli INSTALLATI: il modello della lingua se c'è; se no un Whisper di prima (small,
 * poi tiny), perché chi l'aveva già non resti senza dettatura; se no `undefined`. Non si ripiega mai sull'altro modello
 * nuovo (Parakeet non sa il cinese, Qwen3 è più pesante): meglio «scarica la voce» che una dettatura sbagliata o lenta.
 * **Funzione pura, uguale a `pick_model` di `stt.rs`.** La lingua è quella dell'app.
 */
export function pickDictationModel(
	models: Pick<VoiceModelInfo, 'id' | 'installed'>[],
	lingua: string = getLocale()
): string | undefined {
	const installato = (id: string) => models.some((m) => m.id === id && m.installed);
	const voluto = dictationModelForLanguage(lingua);
	if (installato(voluto)) return voluto;
	return WHISPER_DI_PRIMA.find(installato);
}

/** Interroga il gestore modelli e ritorna il modello di dettatura pronto (o undefined). */
export async function dictationModelReady(): Promise<string | undefined> {
	if (!inTauri()) return undefined;
	try {
		const { invoke } = await import('@tauri-apps/api/core');
		const list = await invoke<VoiceModelInfo[]>('voice_model_list');
		return pickDictationModel(list);
	} catch {
		return undefined;
	}
}

/** Avvia la cattura dal microfono (errore parlante se manca il microfono).
 *  Con `vad` (modalità Conversazione) il fine-parlato sul silenzio emette `dictation-silence`. */
export async function startDictation(vad = false): Promise<void> {
	const { invoke } = await import('@tauri-apps/api/core');
	await invoke('voice_dictation_start', { vad });
}

/** Ferma la cattura e trascrive: ritorna il testo. La lingua segue quella dell'app. */
export async function stopDictation(modelId: string): Promise<string> {
	const { invoke } = await import('@tauri-apps/api/core');
	return await invoke<string>('voice_dictation_stop', {
		modelId,
		language: getLocale()
	});
}

/** Annulla la cattura in corso (scarta l'audio). Fire-and-forget nei cleanup: MAI un throw. */
export async function cancelDictation(): Promise<void> {
	try {
		const { invoke } = await import('@tauri-apps/api/core');
		await invoke('voice_dictation_cancel');
	} catch {
		/* smontaggio/ambiente senza Tauri: niente da annullare */
	}
}
