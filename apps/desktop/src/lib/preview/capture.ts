/**
 * Cattura dell'anteprima per gli **occhi** dell'agente (#249, fetta 2).
 *
 * Misura il riquadro dell'iframe (in pixel CSS + `devicePixelRatio`) e lo passa al comando Rust
 * `pilot_capture`, che cattura la webview nativa, ritaglia su quel riquadro e ridimensiona → PNG.
 *
 * Perché il riquadro lo misura QUI: l'iframe è un elemento dentro la webview principale, e solo il
 * DOM sa dov'è finito nel layout. Rust cattura la finestra intera e ritaglia su ciò che gli diciamo.
 */
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../transport/cli';

/** PNG base64 (senza prefisso `data:`), oppure `null` se qui non si può catturare davvero. */
export type Cattura = string | null;

/**
 * Cattura l'anteprima mostrata nell'`iframe`. In browser-dev (niente Tauri) ritorna `null`: la
 * cattura nativa esiste solo nell'app vera, e preferiamo un `null` onesto a un'immagine finta.
 */
export async function capturePreview(iframe: HTMLIFrameElement | undefined): Promise<Cattura> {
	if (!iframe || !inTauri()) return null;
	const r = iframe.getBoundingClientRect();
	// Area nulla (pannello chiuso o non ancora misurato): niente da catturare.
	if (r.width < 1 || r.height < 1) return null;
	return invoke<string>('pilot_capture', {
		riquadro: {
			x: r.x,
			y: r.y,
			width: r.width,
			height: r.height,
			dpr: window.devicePixelRatio || 1
		}
	});
}
