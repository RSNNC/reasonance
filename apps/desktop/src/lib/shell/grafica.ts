/**
 * La grafica leggera. Su Linux l'accelerazione grafica si può spegnere
 * (`graphics_set`, #235): WebKit allora disegna con il processore, e le ombre a tre strati con la sfocatura pesano a
 * ogni fotogramma. In quel caso l'app mette `data-grafica="leggera"` su <html>, e i token del design system
 * (`aspetto/token.css`, da percorso-v1.1, decisione D21) riducono le ombre al filetto, come nella modalità tranquilla.
 * Prima del porting il valore era `semplice`, per il vetro pieno del design system di prima: nessun foglio lo legge più.
 *
 * La scelta la legge WebKit solo all'avvio del processo: lo stato che conta è quello letto dal Rust all'avvio
 * (`graphics_get`), e cambiarla vale dal prossimo avvio. Fuori da Tauri, e su Windows e macOS dove la leva non esiste,
 * la grafica resta quella piena.
 */
import { inTauri } from '../transport/cli';

export interface StatoGrafica {
	/** La leva esiste su questo sistema (Linux / WebKitGTK). */
	supportata: boolean;
	/** L'accelerazione è accesa (la scelta salvata, che vale dall'avvio). */
	accelerazione: boolean;
}

/** Lo stato vero, dal Rust; `null` fuori da Tauri o se il comando non risponde. */
export async function leggiGrafica(): Promise<StatoGrafica | null> {
	if (!inTauri()) return null;
	try {
		const { invoke } = await import('@tauri-apps/api/core');
		const s = await invoke<{ supported: boolean; enabled: boolean }>('graphics_get');
		return { supportata: s.supported, accelerazione: s.enabled };
	} catch {
		return null;
	}
}

/** Mette o toglie `data-grafica="leggera"` su <html>. */
export function segnaGrafica(
	leggera: boolean,
	radice: HTMLElement = document.documentElement
): void {
	if (leggera) radice.dataset.grafica = 'leggera';
	else delete radice.dataset.grafica;
}

/**
 * Da chiamare una volta all'avvio dell'interfaccia: con l'accelerazione spenta la grafica è leggera. Non lancia mai:
 * uno stato illeggibile lascia la grafica piena.
 */
export async function applicaGrafica(): Promise<void> {
	const s = await leggiGrafica();
	segnaGrafica(!!s && s.supportata && !s.accelerazione);
}

/** Salva la scelta (vale dal prossimo avvio). */
export async function scegliAccelerazione(accesa: boolean): Promise<void> {
	const { invoke } = await import('@tauri-apps/api/core');
	await invoke('graphics_set', { enabled: accesa });
}

/** Riavvia l'app per applicare la scelta. */
export async function riavviaPerGrafica(): Promise<void> {
	const { invoke } = await import('@tauri-apps/api/core');
	await invoke('graphics_restart');
}
