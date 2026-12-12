import { test, expect, beforeEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Domanda from '../src/lib/interfaccia/campo/Campo.svelte';
import { propDomanda } from './aiuti/chat';

beforeEach(async () => {
	await page.viewport(1280, 800);
});

// #198: il campo della domanda cresce con il testo (fino al massimo del foglio, poi scorre) e si riduce quando il testo si
// accorcia.

test('#198 il campo cresce con le righe, si ferma al massimo e si riduce quando il testo si accorcia', async () => {
	const screen = await render(Domanda, propDomanda());
	const box = screen.getByRole('textbox');
	const el = box.element() as HTMLTextAreaElement;
	const unaRiga = el.offsetHeight;

	await box.fill('riga1\nriga2\nriga3\nriga4\nriga5');
	await expect.poll(() => el.offsetHeight).toBeGreaterThan(unaRiga);
	const cresciuto = el.offsetHeight;

	await box.fill(Array.from({ length: 40 }, (_, i) => `riga ${i}`).join('\n'));
	await expect.poll(() => el.offsetHeight).toBeLessThanOrEqual(200);

	await box.fill('una riga');
	await expect.poll(() => el.offsetHeight).toBeLessThan(cresciuto);
});
