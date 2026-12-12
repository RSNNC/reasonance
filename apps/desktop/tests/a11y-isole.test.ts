import { test, expect, beforeEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { a11yReport } from '@reasonance/a11y';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import App from '../src/lib/interfaccia/App.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { inCoda, invia } from './aiuti/chat';

// #101 — le «isole deboli» dell'audit: SC 4.1.3 sul «Copiato», il fuoco quando si aprono e chiudono le Impostazioni,
// e il report AAA/incomplete non bloccante accanto al cancello AA.
beforeEach(async () => {
	await page.viewport(1280, 800);
	localStorage.clear();
	preferences.init();
});

test('Copia la risposta: «Copiato» è un VERO messaggio di stato (SC 4.1.3) e la spunta è decorativa', async () => {
	Object.defineProperty(navigator, 'clipboard', {
		value: { writeText: () => Promise.resolve() },
		configurable: true
	});
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await rilascia();

	// l'annunciatore della conversazione c'è PRIMA del tocco (o l'annuncio si perde), vuoto
	const annunci = document.querySelector('[aria-live="polite"][aria-relevant="additions"]')!;
	expect(annunci, 'la regione degli annunci esiste prima del tocco').not.toBeNull();

	// il comando sta nel margine del turno, in vista al passaggio: la persona ci passa sopra
	await userEvent.hover(document.querySelector('#turni > li.turno')!);
	await screen.getByRole('button', { name: 'Copia la risposta' }).click();
	await expect.element(screen.getByRole('button', { name: 'Copiata' })).toBeVisible();
	await expect.poll(() => annunci.textContent).toContain('Risposta copiata.');
	// la spunta è decorativa: il nome lo dà il comando
	expect(
		screen
			.getByRole('button', { name: 'Copiata' })
			.element()
			.querySelector('svg')
			?.getAttribute('aria-hidden')
	).toBe('true');
});

test('Impostazioni: con la tastiera il fuoco va sulla sezione scelta, col mouse al titolo; chiudendole torna a chi le ha aperte', async () => {
	const screen = await render(App);
	const apri = screen.getByRole('button', { name: 'Impostazioni' }).first();
	// con la tastiera: le frecce cambiano sezione subito
	(apri.element() as HTMLElement).focus();
	await userEvent.keyboard('{Enter}');
	await expect.element(screen.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	await expect
		.element(
			screen.getByRole('navigation', { name: 'Sezioni' }).getByRole('button', { name: 'La tua AI' })
		)
		.toHaveFocus();
	await userEvent.keyboard('{Escape}');
	await expect
		.element(screen.getByRole('dialog', { name: 'Impostazioni' }))
		.not.toBeInTheDocument();

	// col mouse: il titolo, senza l'anello su una sezione che nessuno ha scelto con i tasti (giro estetico, 03/11/2026)
	await apri.click();
	await expect.element(screen.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	await expect.poll(() => document.activeElement?.id).toBe('titolo-impostazioni');

	await screen.getByRole('button', { name: 'Chiudi le impostazioni' }).click();
	await expect
		.element(screen.getByRole('dialog', { name: 'Impostazioni' }))
		.not.toBeInTheDocument();
	expect(document.activeElement, 'il fuoco torna al tasto che le ha aperte').toBe(apri.element());
});

test('report AAA + incomplete: non bloccante, fotografa lo stato della finestra con il risultato sulla storia', async () => {
	const screen = await render(App);
	// nell'app del browser l'agente è finto (MockAdapter); il risultato sta accanto alla conversazione, e lo si guarda
	// sulla storia
	await screen.getByRole('textbox', { name: 'La tua domanda' }).fill('leggi il readme');
	await screen.getByRole('button', { name: 'Invia' }).click();
	await screen.getByRole('tab', { name: 'La storia' }).click();
	await expect
		.element(screen.getByRole('tab', { name: 'La storia' }), { timeout: 8000 })
		.toHaveAttribute('aria-selected', 'true');

	// MISURA, non cancello: qualunque esito il test resta verde; il report va nei log.
	const report = await a11yReport(document.body);
	expect(Array.isArray(report.aaaViolations)).toBe(true);
	expect(Array.isArray(report.aaIncomplete)).toBe(true);
});
