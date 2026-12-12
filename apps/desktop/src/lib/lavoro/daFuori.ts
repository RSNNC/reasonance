/**
 * Una cartella che arriva da fuori (#404): `reasonance /percorso/del/progetto`, dal terminale, da vibedrive o da un altro
 * programma. Il lato Rust (`da_fuori.rs`) l'ha già controllata: qui arriva la cartella vera, oppure il percorso chiesto e la
 * frase che dice perché non si apre. All'avvio si chiede una volta; con l'app già aperta arriva come evento.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export interface ArrivoDaFuori {
	/** La cartella controllata (assoluta, canonicalizzata); `null` se non si apre. */
	cartella: string | null;
	/** Il percorso che è stato chiesto, già intero: per dire quale non si apre. */
	chiesto: string;
	/** La frase del problema, nella lingua dell'app; `null` se la cartella si apre. */
	problema: string | null;
}

/** L'evento del lato Rust per la seconda chiamata (`da_fuori::EVENTO`). */
export const EVENTO_DA_FUORI = 'da-fuori-cartella';

/** La cartella chiesta all'avvio, se c'era (una volta sola: un ricaricamento non la riapre). */
export async function cartellaDellAvvio(): Promise<ArrivoDaFuori | null> {
	return (await invoke<ArrivoDaFuori | null>('da_fuori_iniziale')) ?? null;
}

/** Le cartelle chieste mentre l'app è aperta (una seconda `reasonance <cartella>`). Ritorna la funzione per smettere. */
export function ascoltaLeCartelleDaFuori(apri: (a: ArrivoDaFuori) => void): Promise<() => void> {
	return listen<ArrivoDaFuori>(EVENTO_DA_FUORI, (e) => apri(e.payload));
}
