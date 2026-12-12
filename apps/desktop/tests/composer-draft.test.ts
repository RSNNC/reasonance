import { test, expect, beforeEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Domanda from '../src/lib/interfaccia/campo/Campo.svelte';
import { propDomanda } from './aiuti/chat';

beforeEach(async () => {
	await page.viewport(1280, 800);
});

// #196: la bozza non inviata sopravvive al cambio di chat. La domanda si rimonta a ogni chat (il `{#key}` della
// finestra): deve (a) ripartire dalla bozza salvata e (b) dire ogni cambio perché la chat la salvi.

test('#196 la domanda riparte dalla bozza salvata della chat', async () => {
	const screen = await render(Domanda, propDomanda({ valoreIniziale: 'bozza a metà' }));
	await expect.element(screen.getByRole('textbox')).toHaveValue('bozza a metà');
});

test('#196 ogni cambio del testo arriva a onBozza (per salvarlo)', async () => {
	let ultima: string | undefined;
	const screen = await render(Domanda, propDomanda({ onBozza: (t: string) => (ultima = t) }));
	await screen.getByRole('textbox').fill('sto scrivendo');
	await expect.poll(() => ultima).toBe('sto scrivendo');
});

test('Invio manda, Maiusc+Invio va a capo', async () => {
	const mandati: string[] = [];
	const screen = await render(Domanda, propDomanda({ onInvia: (t: string) => mandati.push(t) }));
	const campo = screen.getByRole('textbox');
	await campo.fill('prima riga');
	(campo.element() as HTMLTextAreaElement).focus();
	const { userEvent } = await import('vitest/browser');
	await userEvent.keyboard('{Shift>}{Enter}{/Shift}seconda');
	expect(mandati).toEqual([]);
	await expect.element(campo).toHaveValue('prima riga\nseconda');
	await userEvent.keyboard('{Enter}');
	expect(mandati).toEqual(['prima riga\nseconda']);
	await expect.element(campo).toHaveValue('');
});
