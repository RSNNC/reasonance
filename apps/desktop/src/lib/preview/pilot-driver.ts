/**
 * Lato frontend del ponte dei browser tool (#249, fetta 1b).
 *
 * Rust emette `pilot://azione` con `{ id, azione }`; qui si gira l'azione al **pilota** dentro
 * l'iframe (via `postMessage`), si attende la sua risposta, e la si rimanda a Rust col comando
 * `pilot_result`. È il traghetto Rust → iframe → Rust.
 *
 * Perché passa di qui e non parla l'iframe direttamente: l'iframe è servito dal nostro proxy ed è
 * cross-origin rispetto all'app (per sicurezza — non tocca l'IPC di Tauri). Solo la finestra
 * principale può fargli da tramite.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { PILOT_CMD, isPilotEvt, type PilotEvt } from './messages';
import { capturePreview } from './capture';

/** Esito di un'azione del pilota, nella forma che Rust si aspetta da `pilot_result`. `dati` ed `errore` vanno al MODELLO:
 *  in inglese (#264). */
export interface EsitoPilota {
	ok: boolean;
	dati?: string;
	/** Screenshot PNG base64 — solo per l'azione `vedi`. */
	immagine?: string;
	errore?: string;
}

/**
 * Manda UNA azione al pilota nell'iframe e ne attende l'esito, correlando per `id`.
 *
 * Timeout locale (10s): se il pilota non è nell'iframe (pagina non ancora caricata, o iframe vuoto)
 * non si resta appesi — Rust ha comunque il suo timeout più lungo come rete di sicurezza. Un errore
 * onesto è meglio di un blocco.
 */
export function runPilotAction(
	iframe: HTMLIFrameElement | undefined,
	id: string,
	azione: unknown
): Promise<EsitoPilota> {
	const win = iframe?.contentWindow;
	if (!win) {
		return Promise.resolve({
			ok: false,
			errore: 'no live preview is open in Reasonance to act on'
		});
	}
	return new Promise((resolve) => {
		let fatto = false;
		const chiudi = (esito: EsitoPilota): void => {
			if (fatto) return;
			fatto = true;
			window.removeEventListener('message', onMessage);
			clearTimeout(timer);
			resolve(esito);
		};
		const onMessage = (e: MessageEvent): void => {
			const d = e.data;
			if (isPilotEvt(d) && (d as PilotEvt).id === id) {
				const evt = d as PilotEvt;
				chiudi({ ok: evt.ok, dati: evt.dati, errore: evt.errore });
			}
		};
		window.addEventListener('message', onMessage);
		const timer = setTimeout(
			() => chiudi({ ok: false, errore: 'the live preview did not answer' }),
			10_000
		);
		win.postMessage({ source: PILOT_CMD, id, azione }, '*');
	});
}

/**
 * `vedi` non passa dal pilota: cattura lo screenshot nativo dell'anteprima (fetta 2) e lo rimanda
 * come immagine. Separato da `runPilotAction` perché è un percorso diverso (cattura, non postMessage).
 */
export async function runPilotSee(iframe: HTMLIFrameElement | undefined): Promise<EsitoPilota> {
	const png = await capturePreview(iframe);
	return png
		? { ok: true, dati: 'screenshot of the live preview', immagine: png }
		: { ok: false, errore: 'could not capture the live preview (is it open and loaded?)' };
}

/** L'anteprima che il pannello presta al traghetto finché è montato. */
let prestata: (() => HTMLIFrameElement | undefined) | undefined;

/**
 * Il pannello Anteprima presta la sua finestra al traghetto, e la riprende quando si smonta (la funzione che ritorna).
 * Il traghetto invece resta acceso in tutta l'app (`App.svelte`): prima viveva nel pannello, e a pannello chiuso nessuno
 * ascoltava, così ogni strumento dell'anteprima aspettava i 20 secondi del lato Rust prima di sapere che non c'era
 * (visto con Qwen e Antigravity, #262, 06/11/2026). Ora la risposta «nessuna anteprima aperta» arriva subito.
 */
export function prestaAnteprima(get: () => HTMLIFrameElement | undefined): () => void {
	prestata = get;
	return () => {
		if (prestata === get) prestata = undefined;
	};
}

/** La finestra dell'anteprima prestata, se il pannello è montato. */
export const anteprimaPrestata = (): HTMLIFrameElement | undefined => prestata?.();

/**
 * Aggancia il traghetto: in ascolto su `pilot://azione`, esegue e rimanda l'esito a Rust.
 * `getIframe` è una funzione perché l'iframe cambia (si monta/smonta col pannello anteprima): nell'app è
 * `anteprimaPrestata`. Ritorna una funzione per staccarsi.
 */
export async function wirePilotDriver(
	getIframe: () => HTMLIFrameElement | undefined
): Promise<UnlistenFn> {
	return listen<{ id: string; azione: { tipo?: string } }>(
		'pilot://azione',
		async ({ payload }) => {
			// `vedi` → cattura nativa; ogni altra azione → pilota nell'iframe.
			const esito =
				payload.azione?.tipo === 'vedi'
					? await runPilotSee(getIframe())
					: await runPilotAction(getIframe(), payload.id, payload.azione);
			await invoke('pilot_result', {
				id: payload.id,
				ok: esito.ok,
				dati: esito.dati ?? null,
				immagine: esito.immagine ?? null,
				errore: esito.errore ?? null
			});
		}
	);
}
