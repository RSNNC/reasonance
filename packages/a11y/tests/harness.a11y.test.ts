import { test, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import GoodButton from './fixtures/GoodButton.svelte';
import BadImage from './fixtures/BadImage.svelte';
import {
	axeScan,
	expectNoA11yViolations,
	expectA11yViolation,
	assertTargetSize,
	tab,
	activeElement
} from '../src/index';

test('component accessibile → zero violazioni WCAG 2.2 AA', async () => {
	const screen = await render(GoodButton, { label: 'Salva' });
	await expect.element(screen.getByRole('button', { name: 'Salva' })).toBeInTheDocument();
	await expectNoA11yViolations(document.body);
});

test('il gate axe ha "i denti": rileva una <img> senza alt (image-alt)', async () => {
	await render(BadImage);
	await expectA11yViolation(document.body, 'image-alt');
});

test('assertTargetSize misura il layout REALE del browser (≥44px)', async () => {
	const screen = await render(GoodButton, { label: 'Ok' });
	const btn = screen.getByRole('button', { name: 'Ok' }).element();
	assertTargetSize(btn, 44);
});

test('navigazione da sola tastiera: Tab porta il focus al button', async () => {
	await render(GoodButton, { label: 'Focus' });
	await tab();
	expect(activeElement()?.tagName).toBe('BUTTON');
});

// #409: il colore a metà di una transizione. Il testo parte da grigio scurissimo su nero (quasi invisibile) e in un secondo e mezzo diventa
// bianco: un controllo che lo legge subito vede il colore di partenza e dice «contrasto 1:1», uno che aspetta vede quello
// di arrivo. Nei giri interi sotto carico i controlli a11y delle conversazioni leggevano colori così, che nel tema
// scuro non esistono (`#636363` su `#121212`), e cadevano senza che niente fosse sbagliato.
function testoCheCambiaColore(): HTMLElement {
	const el = document.createElement('p');
	el.textContent = 'Fatto in 3 secondi';
	el.style.cssText = 'background:#000;color:#222;font-size:16px;transition:color 1500ms linear';
	document.body.append(el);
	void el.offsetWidth; // lo stile di partenza è calcolato: ora il cambio parte come transizione
	el.style.color = '#fff';
	return el;
}

test('axe legge il colore a metà di una transizione se non si aspetta (il difetto)', async () => {
	const el = testoCheCambiaColore();
	try {
		const { violations } = await axeScan(el, undefined, { aspettaLeTransizioni: false });
		expect(violations.map((v) => v.id)).toContain('color-contrast');
	} finally {
		el.remove();
	}
});

test('il gate aspetta che le transizioni finiscano e legge il colore fermo', async () => {
	const el = testoCheCambiaColore();
	try {
		await expectNoA11yViolations(el);
		expect(getComputedStyle(el).color).toBe('rgb(255, 255, 255)');
	} finally {
		el.remove();
	}
});
