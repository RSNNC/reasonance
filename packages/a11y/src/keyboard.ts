import { userEvent } from 'vitest/browser';

/** Preme Tab `times` volte (navigazione da sola tastiera). */
export async function tab(times = 1): Promise<void> {
	for (let i = 0; i < times; i++) await userEvent.tab();
}

/** Preme Shift+Tab `times` volte. */
export async function shiftTab(times = 1): Promise<void> {
	for (let i = 0; i < times; i++) await userEvent.tab({ shift: true });
}

/** Elemento attualmente a fuoco (catena attiva, attraversa gli shadow root semplici). */
export function activeElement(): Element | null {
	return document.activeElement;
}

/** Raccoglie l'ordine dei fuochi premendo Tab `steps` volte; ritorna i `data-testid`/tag. */
export async function tabOrder(steps: number): Promise<string[]> {
	const order: string[] = [];
	for (let i = 0; i < steps; i++) {
		await userEvent.tab();
		const el = document.activeElement;
		if (!el || el === document.body) break;
		order.push(el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.tagName);
	}
	return order;
}
