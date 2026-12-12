/**
 * Il pacchetto voce (feedback utente, voce #5): l'utente non deve ragionare in STT/TTS o nomi di modelli — c'è UN
 * «pacchetto voce» (dettatura + lettura insieme), uno solo: il modello di dettatura della lingua dell'app e Supertonic,
 * la voce di lettura. Un solo pulsante Scarica: sotto ci sono due download, con progresso unico. Si scarica solo il
 * modello che serve alla lingua (Parakeet per le 25 lingue europee, Qwen3-ASR per tutte le altre:
 * `dictationModelForLanguage`); le due qualità «Base» e «Accurata» di prima non ci sono più, perché Parakeet è insieme
 * il più preciso e il più veloce dei due Whisper. I nomi tecnici restano nel gestore modelli, non in UI.
 */
import { SUPERTONIC_ID, dictationModelForLanguage, type VoiceModelInfo } from './dictation';
import { getLocale } from '../paraglide/runtime.js';

/** I modelli del pacchetto voce per una lingua (in ordine di scaricamento): la dettatura, poi la lettura. */
export function voicePackageModels(lingua: string = getLocale()): string[] {
	return [dictationModelForLanguage(lingua), SUPERTONIC_ID];
}

export interface PackageState {
	/** Tutti i modelli del pacchetto sono installati. */
	installed: boolean;
	/** Modelli ancora da scaricare (in ordine di download). */
	missing: string[];
	/** Peso totale del pacchetto (byte). */
	totalSize: number;
	/** Peso ancora da scaricare (byte). */
	missingSize: number;
}

/** Stato del pacchetto della lingua a partire dall'elenco modelli del gestore (voice_model_list). */
export function packageState(models: VoiceModelInfo[], lingua: string = getLocale()): PackageState {
	const wanted = voicePackageModels(lingua);
	const byId = new Map(models.map((m) => [m.id, m]));
	let totalSize = 0;
	let missingSize = 0;
	const missing: string[] = [];
	for (const id of wanted) {
		const m = byId.get(id);
		if (!m) continue; // modello non nel manifesto di questa build: non scaricabile
		totalSize += m.size;
		if (!m.installed) {
			missing.push(id);
			missingSize += m.size;
		}
	}
	return { installed: missing.length === 0 && totalSize > 0, missing, totalSize, missingSize };
}

/**
 * I modelli del pacchetto in uso (quello della lingua dell'app) presenti sull'apparecchio: ciò che toglie «Elimina il
 * pacchetto voce». Solo il pacchetto in uso: i Whisper di prima si tolgono da soli quando il modello della lingua è
 * scaricato e verificato (`models.rs`, `dopo_lo_scaricamento`), e il modello di un'altra lingua non è di questo pacchetto.
 */
export function installedVoiceModels(
	models: VoiceModelInfo[],
	lingua: string = getLocale()
): string[] {
	const inUso = new Set(voicePackageModels(lingua));
	return models.filter((m) => inUso.has(m.id) && m.installed).map((m) => m.id);
}
