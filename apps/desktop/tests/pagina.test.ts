import { test, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { expectNoA11yViolations } from '@reasonance/a11y';
import Pagina from '../src/lib/interfaccia/risultato/Pagina.svelte';
import PaginaStaccata from '../src/lib/interfaccia/risultato/PaginaStaccata.svelte';
import { createPreviewStore } from '../src/lib/preview';
import type { ElementContext } from '../src/lib/preview/messages';

/**
 * La pagina del risultato (`interfaccia/risultato/Pagina.svelte`) senza un sito: la pagina spenta, con che cosa si può
 * fare senza chiedere all'AI, solo quello che c'è davvero; e la finestra staccata (`PaginaStaccata.svelte`, luogo 18),
 * che manda le parti indicate al campo della chat. Il ponte con il sito (il clic dentro la pagina) lo provano
 * e2e/indica.spec.ts e e2e/preview.spec.ts.
 */
const el = (selector: string, text: string): ElementContext => ({
	selector,
	tag: 'button',
	text,
	rect: { x: 0, y: 0, width: 10, height: 10 },
	attributes: {}
});

test('mentre l’AI lavora: «La pagina arriva appena il sito è pronto.»', async () => {
	const screen = await render(Pagina, { store: createPreviewStore(), lavora: true });
	await expect.element(screen.getByText('La pagina arriva appena il sito è pronto.')).toBeVisible();
});

test('il sito spento: il comando dedotto si corregge; «Avvia il progetto» lo usa; l’errore vero si legge', async () => {
	const onStartDev = vi.fn();
	const screen = await render(Pagina, {
		store: createPreviewStore(),
		nomeAi: 'Claude',
		devSuggestion: { manager: 'pnpm', script: 'dev', commandLine: 'pnpm run dev' },
		onStartDev
	});
	await expect.element(screen.getByText('Il sito è spento')).toBeVisible();
	await expect
		.element(screen.getByText('Puoi riaccenderlo tu, senza chiedere a Claude.'))
		.toBeVisible();
	await screen.getByText('Il comando').click();
	const comando = screen.getByLabelText('Il comando che avvia il progetto');
	await expect.element(comando).toHaveValue('pnpm run dev');
	await comando.fill('pnpm dev --port 5174');
	const avvia = screen.getByRole('button', { name: /Avvia il progetto/ });
	await avvia.click();
	expect(onStartDev).toHaveBeenCalledWith('pnpm dev --port 5174');

	await screen.rerender({ devBusy: true });
	await expect.element(avvia).toHaveAttribute('aria-busy', 'true');
	await screen.rerender({ devBusy: false, devError: 'sh: 1: vite: not found' });
	await expect.element(screen.getByRole('alert')).toMatchTextContent(/vite: not found/);
});

test('senza un sito: «Vai alla cartella»; la cartella della chat con un tocco; un indirizzo, Apri spento finché è vuoto', async () => {
	const onCartella = vi.fn();
	const onOpenFolder = vi.fn();
	const onOpenUrl = vi.fn();
	const screen = await render(Pagina, {
		store: createPreviewStore(),
		cartella: '/home/persona/Reasonance/negozio-bici',
		onCartella,
		onOpenFolder,
		onOpenUrl
	});
	await expect.element(screen.getByText('Questa cartella non ha una pagina')).toBeVisible();
	await screen.getByRole('button', { name: 'Vai alla cartella' }).click();
	expect(onCartella).toHaveBeenCalled();

	const altri = screen.getByRole('button', { name: 'Mostrare lo stesso un sito della cartella' });
	await expect.element(altri).toHaveAttribute('aria-expanded', 'false');
	await altri.click();
	await expect.element(altri).toHaveAttribute('aria-expanded', 'true');
	await screen.getByRole('button', { name: /Mostra il sito della cartella/ }).click();
	expect(onOpenFolder).toHaveBeenLastCalledWith('/home/persona/Reasonance/negozio-bici');

	await screen.getByRole('button', { name: /Apri un indirizzo/ }).click();
	const apri = screen.getByRole('button', { name: 'Apri', exact: true });
	await expect.element(apri).toBeDisabled();
	await screen.getByLabelText('Indirizzo da mostrare').fill('  http://localhost:5173  ');
	await apri.click();
	expect(onOpenUrl).toHaveBeenCalledWith('http://localhost:5173');
	await expectNoA11yViolations(document.body);
});

// #262 — se l'AI della chat non può usare l'anteprima, la pagina lo dice col suo nome; altrimenti tace.
test('l’AI che non può usare l’anteprima: la pagina lo dice, e tace quando può', async () => {
	const screen = await render(Pagina, {
		store: createPreviewStore(),
		senzaStrumenti: 'Antigravity'
	});
	await expect
		.element(
			screen.getByText(/qui non può usare l'anteprima: la guardi tu e gli dici che cosa vedi/)
		)
		.toBeVisible();
	await expectNoA11yViolations(screen.container);
	// la foto della pagina vuota con la riga, da guardare (screenshot-app-test/262)
	await page.viewport(900, 700);
	await page.screenshot({
		path: '../../../screenshot-app-test/262/anteprima-vuota-senza-strumenti.png'
	});
	await screen.rerender({ senzaStrumenti: undefined });
	expect(screen.getByText(/qui non può usare l'anteprima/).query()).toBeNull();
});

test('l’AI che non può usare l’anteprima, con la pagina accesa: lo dice in una riga sopra la pagina', async () => {
	const store = createPreviewStore();
	store.setSource({ kind: 'url', value: 'about:blank', label: 'sito' });
	const screen = await render(Pagina, { store, senzaStrumenti: 'Antigravity' });
	await expect
		.element(screen.getByText(/^Antigravity qui non può usare l'anteprima/))
		.toBeVisible();
	await screen.rerender({ senzaStrumenti: undefined });
	expect(screen.getByText(/qui non può usare l'anteprima/).query()).toBeNull();
});

test('la finestra staccata: «Indica una parte» quando la pagina è pronta; le parti, una per una, verso il campo della chat', async () => {
	const store = createPreviewStore();
	store.setSource({ kind: 'url', value: 'about:blank', label: 'sito' });
	const onParte = vi.fn();
	const screen = await render(PaginaStaccata, {
		store,
		nome: 'Ciclofficina Rossi',
		onParte,
		onRiporta: vi.fn()
	});
	await expect
		.element(screen.getByText(/La richiesta va nella chat di/))
		.toMatchTextContent('La richiesta va nella chat di Ciclofficina Rossi');
	const indica = screen.getByRole('button', { name: 'Indica una parte' });
	await expect.element(indica).toHaveAttribute('aria-disabled', 'true');
	(indica.element() as HTMLButtonElement).click();
	expect(store.mode).toBe('browse');

	store.setReady();
	await expect.element(indica).not.toHaveAttribute('aria-disabled');
	await indica.click();
	expect(store.mode).toBe('select');
	await expect.element(indica).toHaveAttribute('aria-pressed', 'true');

	store.applySelection(el('#prenota', 'Prenota un giro'), true);
	await expect.poll(() => onParte.mock.calls.length).toBe(1);
	expect(onParte.mock.calls[0]![0].selector).toBe('#prenota');
	expect(onParte.mock.calls[0]![1]).toBe(true);
	// il commento cambiato sulla stessa parte la rimanda aggiornata
	store.applySelection({ ...el('#prenota', 'Prenota un giro'), comment: 'più grande' }, true);
	await expect.poll(() => onParte.mock.calls.length).toBe(2);
	expect(onParte.mock.calls[1]![0].comment).toBe('più grande');
	store.applySelection(el('#prenota', 'Prenota un giro'), false);
	await expect.poll(() => onParte.mock.calls.length).toBe(3);
	expect(onParte.mock.calls[2]![1]).toBe(false);
	await expectNoA11yViolations(screen.container);
});
