import { test, expect, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Domanda from '../src/lib/interfaccia/campo/Campo.svelte';
import { propDomanda } from './aiuti/chat';

// 03/11/2026: su iPhone, e ora anche su Android, la tastiera a schermo non
// accorcia la pagina e il campo in fondo resta dov'è, sotto la tastiera. Il campo sale quanto serve per stare sopra la
// parte che si vede. Una tastiera vera nel browser delle prove non c'è: si finge `visualViewport`, come la vede l'app.

class VisualeFinta extends EventTarget {
	width = 0;
	height = 0;
	offsetTop = 0;
	offsetLeft = 0;
	pageTop = 0;
	pageLeft = 0;
	scale = 1;
}
const visuale = new VisualeFinta();
const vera = Object.getOwnPropertyDescriptor(window, 'visualViewport');

beforeEach(async () => {
	await page.viewport(390, 844);
	visuale.width = innerWidth;
	visuale.height = innerHeight;
	visuale.offsetTop = 0;
	Object.defineProperty(window, 'visualViewport', { configurable: true, value: visuale });
});
afterEach(() => {
	if (vera) Object.defineProperty(window, 'visualViewport', vera);
});

test('con la tastiera aperta la domanda sale sopra la tastiera, e torna giù quando si chiude', async () => {
	await render(Domanda, propDomanda());
	// il campo in fondo alla finestra, come al telefono (la composizione lo mette lì)
	const forma = document.querySelector<HTMLElement>('.conversazione__campo')!;
	forma.style.cssText = 'position:fixed;left:10px;right:10px;bottom:10px';
	await expect.poll(() => Math.round(forma.getBoundingClientRect().bottom)).toBeGreaterThan(780);
	const giu = forma.getBoundingClientRect().bottom;

	visuale.height = innerHeight - 320; // la tastiera copre 320 px
	visuale.dispatchEvent(new Event('resize'));
	flushSync();
	await expect
		.poll(() => forma.getBoundingClientRect().bottom, {
			message: 'la domanda resta sopra la tastiera'
		})
		.toBeLessThanOrEqual(visuale.height);

	visuale.height = innerHeight;
	visuale.dispatchEvent(new Event('resize'));
	flushSync();
	await expect.poll(() => forma.getBoundingClientRect().bottom).toBeCloseTo(giu, 0);
});
