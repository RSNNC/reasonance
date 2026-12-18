import { test, expect, beforeEach, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { createRawSnippet } from 'svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import PaginaStaccata from '../src/lib/interfaccia/risultato/PaginaStaccata.svelte';
import Pagina from '../src/lib/interfaccia/risultato/Pagina.svelte';
import Palco from '../src/lib/interfaccia/Palco.svelte';
import { createPreviewStore, PREVIEW_EVT } from '../src/lib/preview';
import { indirizzoCorto } from '../src/lib/preview/indirizzo';

/**
 * #428: la finestra staccata si chiude da sé, sempre. Il comando «Riportala nel risultato» nella sua testata, Esc (che prima
 * spegne «Indica una parte») e Ctrl W / ⌘W; e lo stesso con il fuoco dentro il sito, dove il tasto lo dice il ponte
 * (`preview:tasto`). #430: il menu «…» e i comandi spenti col sito spento.
 */

// la finestra staccata e il risultato sono cose da computer: una finestra larga, come quella vera
beforeEach(async () => {
	await page.viewport(1280, 800);
});

function staccata() {
	const store = createPreviewStore();
	store.setSource({ kind: 'url', value: 'about:blank', label: 'sito' });
	return store;
}

test('la testata della finestra ha «Riportala nel risultato» in fondo, dopo la nota, col suo suggerimento', async () => {
	const onRiporta = vi.fn();
	const store = staccata();
	const screen = await render(PaginaStaccata, {
		store,
		nome: 'Ciclofficina Rossi',
		onParte: vi.fn(),
		onRiporta
	});
	const comando = screen.getByRole('button', { name: 'Riportala nel risultato' });
	await expect.element(comando).toBeVisible();
	await expect.element(comando).toHaveAttribute('title', 'Riportala nel risultato (Esc)');
	await expect.element(comando).toHaveAttribute('aria-keyshortcuts', 'Escape Control+W Meta+W');
	// dopo la nota, nella stessa riga, in fondo a destra
	const nota = screen
		.getByText(/La richiesta va nella chat di/)
		.element()
		.getBoundingClientRect();
	const c = comando.element().getBoundingClientRect();
	expect(c.left).toBeGreaterThan(nota.right - 1);
	expect(Math.abs(c.top + c.height / 2 - (nota.top + nota.height / 2))).toBeLessThan(c.height);
	expect(innerWidth - c.right).toBeLessThanOrEqual(24);
	await comando.click();
	expect(onRiporta).toHaveBeenCalledTimes(1);
	await expectNoA11yViolations(screen.container);
});

test('Esc la riporta; con «Indica una parte» acceso il primo Esc lo spegne e solo il secondo la riporta', async () => {
	const onRiporta = vi.fn();
	const store = staccata();
	store.setReady();
	await render(PaginaStaccata, { store, nome: 'Ciclofficina Rossi', onParte: vi.fn(), onRiporta });
	store.mode = 'select';
	await userEvent.keyboard('{Escape}');
	expect(store.mode).toBe('browse');
	expect(onRiporta).not.toHaveBeenCalled();
	await userEvent.keyboard('{Escape}');
	expect(onRiporta).toHaveBeenCalledTimes(1);
});

test('Ctrl W e ⌘W la riportano; Maiusc o Alt no; una «w» sola no', async () => {
	const onRiporta = vi.fn();
	await render(PaginaStaccata, { store: staccata(), nome: '', onParte: vi.fn(), onRiporta });
	const tasto = (init: KeyboardEventInit) =>
		window.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true, ...init })
		);
	tasto({ ctrlKey: true });
	expect(onRiporta).toHaveBeenCalledTimes(1);
	tasto({ metaKey: true });
	expect(onRiporta).toHaveBeenCalledTimes(2);
	tasto({ ctrlKey: true, shiftKey: true });
	tasto({ ctrlKey: true, altKey: true });
	tasto({});
	expect(onRiporta).toHaveBeenCalledTimes(2);
	// un tasto tenuto premuto non la riporta due volte
	tasto({ ctrlKey: true, repeat: true });
	expect(onRiporta).toHaveBeenCalledTimes(2);
});

/** Un messaggio del ponte, come arriva dalla cornice del sito (un'altra origine: lì il fuoco non arriva alla finestra). */
function dalPonte(dati: unknown, comeFinestra = true) {
	const cornice = document.querySelector('iframe');
	window.dispatchEvent(
		new MessageEvent('message', {
			data: dati,
			origin: 'null',
			source: comeFinestra ? cornice!.contentWindow : window
		})
	);
}

test('con il fuoco dentro il sito il ponte dice Esc e Ctrl W, e la finestra la riporta', async () => {
	const onRiporta = vi.fn();
	await render(PaginaStaccata, {
		store: staccata(),
		nome: 'Ciclofficina Rossi',
		onParte: vi.fn(),
		onRiporta
	});
	dalPonte({ source: PREVIEW_EVT, type: 'preview:tasto', tasto: 'esc' });
	expect(onRiporta).toHaveBeenCalledTimes(1);
	dalPonte({ source: PREVIEW_EVT, type: 'preview:tasto', tasto: 'chiudi' });
	expect(onRiporta).toHaveBeenCalledTimes(2);
	// ciò che non è del ponte, o non viene dalla cornice, o dice un tasto che non c'è, non conta
	dalPonte({ source: PREVIEW_EVT, type: 'preview:tasto', tasto: 'altro' });
	dalPonte({ type: 'preview:tasto', tasto: 'esc' });
	dalPonte({ source: PREVIEW_EVT, type: 'preview:tasto', tasto: 'esc' }, false);
	expect(onRiporta).toHaveBeenCalledTimes(2);
});

test('nel risultato della finestra principale il tasto del ponte non fa niente', async () => {
	const store = staccata();
	await render(Pagina, { store });
	// nessuno lo ascolta: non cambia modo, non lancia, non annuncia
	dalPonte({ source: PREVIEW_EVT, type: 'preview:tasto', tasto: 'esc' });
	dalPonte({ source: PREVIEW_EVT, type: 'preview:tasto', tasto: 'chiudi' });
	expect(store.mode).toBe('browse');
});

// ── Il risultato: «In una finestra» premuto, i comandi col sito spento ─────────────────────────────────────────────────────
const vuoto = createRawSnippet(() => ({ render: () => '<div></div>' }));
function palco(extra: Record<string, unknown> = {}) {
	return render(Palco, {
		modo: 'preview',
		onModo: vi.fn(),
		onChiudi: vi.fn(),
		anteprima: vuoto,
		attivita: vuoto,
		codice: vuoto,
		...extra
	});
}
const vivo = {
	indirizzo: 'http://127.0.0.1:5173/',
	onStacca: vi.fn(),
	onFermaServer: vi.fn(),
	onRicarica: vi.fn(),
	indica: { acceso: false, pronto: true, onIndica: vi.fn() }
};

test('con la pagina in una finestra «In una finestra» è premuto, resta attivo e la riporta', async () => {
	const onRiporta = vi.fn();
	const onStacca = vi.fn();
	const s = await palco({ ...vivo, onStacca, staccata: true, onRiporta });
	const c = s.getByRole('button', { name: 'In una finestra' });
	await expect.element(c).toHaveAttribute('aria-pressed', 'true');
	await expect.element(c).not.toHaveAttribute('aria-disabled');
	await c.click();
	expect(onRiporta).toHaveBeenCalledTimes(1);
	expect(onStacca).not.toHaveBeenCalled();
	// anche col sito spento nel frattempo (N2): premuto vuol dire «riportala»
	await s.rerender({ ...vivo, onStacca: undefined, spenta: true, staccata: true, onRiporta });
	await expect.element(c).not.toHaveAttribute('aria-disabled');
	await c.click();
	expect(onRiporta).toHaveBeenCalledTimes(2);
	// al posto della pagina, un solo «Riportala nel risultato» (la nota di #428: un nome solo)
	await expect.element(s.getByRole('button', { name: 'Riportala nel risultato' })).toBeVisible();
});

test('un doppio clic su «In una finestra» fa una cosa sola: stacca una volta, o riporta una volta', async () => {
	const onStacca = vi.fn();
	const onRiporta = vi.fn();
	const s = await palco({ ...vivo, onStacca, onRiporta });
	await s.getByRole('button', { name: 'In una finestra' }).dblClick();
	expect(onStacca).toHaveBeenCalledTimes(1);
	await s.rerender({ ...vivo, onStacca, onRiporta, staccata: true });
	await s.getByRole('button', { name: 'In una finestra' }).dblClick();
	expect(onRiporta).toHaveBeenCalledTimes(1);
	expect(onStacca).toHaveBeenCalledTimes(1);
});

test('col sito spento «Indica una parte», «In una finestra» e il «…» sono spenti, dicono perché, e non fanno niente', async () => {
	const onIndica = vi.fn();
	const s = await palco({ spenta: true, indica: { acceso: false, pronto: false, onIndica } });
	const indica = s.getByRole('button', { name: 'Indica una parte' });
	const stacca = s.getByRole('button', { name: 'In una finestra' });
	const altro = s.getByRole('button', { name: 'Altro sulla pagina' });
	for (const [c, titolo] of [
		[indica, 'Indica una parte, quando il sito è acceso'],
		[stacca, 'In una finestra, quando il sito è acceso'],
		[altro, 'Altro sulla pagina, quando il sito è acceso']
	] as const) {
		await expect.element(c).toHaveAttribute('aria-disabled', 'true');
		await expect.element(c).toHaveAttribute('title', titolo);
	}
	// un clic vero su un comando spento (per Playwright `aria-disabled` non si può cliccare: si preme il bottone com'è)
	(indica.element() as HTMLElement).click();
	(altro.element() as HTMLElement).click();
	expect(onIndica).not.toHaveBeenCalled();
	expect(document.querySelector('.menu')).toBeNull();
	await expect.element(altro).toHaveAttribute('aria-expanded', 'false');
});

test('il menu «…»: voci su una riga con l’icona, il filetto prima di «Spegni il sito», l’indirizzo piccolo in fondo, dentro la finestra e a destra del comando', async () => {
	const s = await palco(vivo);
	const altro = s.getByRole('button', { name: 'Altro sulla pagina' });
	await altro.click();
	const menu = document.querySelector<HTMLElement>('.menu.menu--comandi')!;
	expect(menu).not.toBeNull();
	await expect.poll(() => menu.contains(document.activeElement)).toBe(true);
	const voci = [...menu.querySelectorAll<HTMLElement>('.menu__voce')];
	expect(voci.map((v) => v.textContent?.trim())).toEqual([
		'Ricarica la pagina',
		'Apri nel browser',
		'Spegni il sito'
	]);
	for (const v of voci) {
		expect(v.querySelector('svg.icona')).not.toBeNull();
		expect(v.getBoundingClientRect().height).toBeLessThan(36);
	}
	expect(menu.querySelectorAll('hr.menu__filo').length).toBe(2);
	const nota = menu.querySelector<HTMLElement>('.menu__indirizzo')!;
	expect(nota.textContent?.replace(/\s+/g, ' ').trim()).toBe('Indirizzo 127.0.0.1:5173');
	expect(menu.lastElementChild).toBe(nota);
	expect(getComputedStyle(nota).userSelect).toBe('text');
	// dentro la finestra, e il bordo destro è quello del comando se a sinistra non ci stava
	const r = menu.getBoundingClientRect();
	expect(r.right).toBeLessThanOrEqual(innerWidth);
	expect(r.left).toBeGreaterThanOrEqual(0);
	// l'icona e il grigio dell'indirizzo vengono dai token, non da valori a mano (il resto lo prova valori-solo-nei-token)
	expect(getComputedStyle(nota).fontSize).not.toBe(getComputedStyle(voci[0]!).fontSize);
	await userEvent.keyboard('{Escape}');
	await expect.poll(() => document.querySelector('.menu')).toBeNull();
	expect(document.activeElement).toBe(altro.element());
});

test('l’indirizzo si legge senza protocollo e senza la barra finale; un percorso resta', () => {
	expect(indirizzoCorto('http://127.0.0.1:5173/')).toBe('127.0.0.1:5173');
	expect(indirizzoCorto('https://localhost:3000')).toBe('localhost:3000');
	expect(indirizzoCorto('http://localhost:3000/chi-siamo')).toBe('localhost:3000/chi-siamo');
	expect(indirizzoCorto('http://localhost:3000/a/')).toBe('localhost:3000/a/');
	expect(indirizzoCorto(' http://x.it/?q=1 ')).toBe('x.it/?q=1');
});
