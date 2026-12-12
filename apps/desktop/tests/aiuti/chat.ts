/**
 * Aiuti comuni alle prove della conversazione (conversazione/Conversazione, campo/Campo, conversazione/Turno, design
 * system «La linea del lavoro», porting passo 2): l'adapter finto con la coda
 * da rilasciare a mano, quello che registra gli invii, e l'invio come lo fa una persona (scrive, tocca Invia).
 */
import { flushSync } from 'svelte';
import { expect } from 'vitest';
import type { render } from 'vitest-browser-svelte';
import {
	MockAdapter,
	type Adapter,
	type AgentEvent,
	type SendOptions
} from '@reasonance/transport-contract';

export type Schermo = Awaited<ReturnType<typeof render>>;

/** Un fotogramma: la conversazione resta in fondo una volta per fotogramma. */
export function fotogramma(): Promise<void> {
	return new Promise((fatto) => requestAnimationFrame(() => fatto()));
}

/**
 * Le animazioni che finiscono, finite (quelle infinite, come il segno del lavoro, non si aspettano). Il controllo del
 * contrasto misura il colore che c'è: a metà di una dissolvenza il testo è più chiaro di com'è davvero.
 */
export async function animazioniFinite(): Promise<void> {
	await Promise.all(
		document
			.getAnimations()
			.filter((a) => a.effect?.getTiming().iterations !== Infinity)
			.map((a) => a.finished.catch(() => undefined))
	);
}

/**
 * Scheduler manuale: gli eventi finiscono in coda e li rilascio uno alla volta. Rilasciati, si aspetta il fotogramma in
 * cui la conversazione torna in fondo: l'attesa si registra dopo la sua, quindi arriva quando lo è già.
 */
export function inCoda() {
	const q: Array<() => void> = [];
	const adapter = new MockAdapter({ schedule: (fn) => q.push(fn) });
	return {
		adapter,
		async rilascia(n = Infinity) {
			let i = 0;
			while (q.length && i++ < n) q.shift()!();
			flushSync(); // prima gli effetti: la conversazione chiede il suo fotogramma prima del nostro
			await fotogramma();
			flushSync();
		},
		quanti: () => q.length
	};
}

/** Adapter che registra le opzioni di ogni invio e chiude subito il turno. */
export function cheRegistra() {
	const inviati: SendOptions[] = [];
	let ascolta: ((e: AgentEvent) => void) | undefined;
	let n = 0;
	const adapter: Adapter = {
		onEvent(l) {
			ascolta = l;
			return () => {
				ascolta = undefined;
			};
		},
		async send(o) {
			inviati.push(o);
			const sessionId = o.sessionId ?? `cap-${++n}`;
			ascolta?.({ type: 'done', id: `${sessionId}-done`, sessionId, status: 'ok' });
			return sessionId;
		},
		async stop() {},
		async interrupt() {}
	};
	return { adapter, inviati, emetti: (e: AgentEvent) => ascolta?.(e) };
}

/** Il campo della domanda: «La tua domanda», nella casa e nella conversazione. */
export function campo(screen: Schermo) {
	return screen.getByRole('textbox', { name: 'La tua domanda' });
}

/** Scrive e tocca Invia, come una persona. */
export async function invia(screen: Schermo, testo: string) {
	await campo(screen).fill(testo);
	const tasto = screen.getByRole('button', { name: 'Invia' });
	await expect.element(tasto).toBeEnabled();
	await tasto.click();
}

/** La conversazione: l'elenco dei turni («La conversazione»), occupato mentre l'agente lavora. */
export function registro(): HTMLElement {
	return document.querySelector('ol[aria-label="La conversazione"]') as HTMLElement;
}

/** I turni della conversazione (una domanda e la sua risposta). */
export function turni(): HTMLElement[] {
	return [...document.querySelectorAll<HTMLElement>('#turni > li.turno')];
}

/** Le prop minime per montare il campo della domanda da solo, come sta nella conversazione (non nella casa). */
export function propDomanda(altre: Record<string, unknown> = {}) {
	return {
		inCasa: false,
		onInvia: () => {},
		...altre
	};
}
