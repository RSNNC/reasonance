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

// ── Dopo il giudizio dell'app: B1, M1, M3, M4, M6 ───────────────────────────────────────────────────────────────────────────
const rettangolo = (e: { element: () => Element }) => e.element().getBoundingClientRect();

test('B1: con la pagina in una finestra il «…» resta acceso al suo posto e «In una finestra» non si sposta', async () => {
	const onRicarica = vi.fn();
	const s = await palco({ ...vivo, onRicarica });
	const stacca = s.getByRole('button', { name: 'In una finestra' });
	const altro = s.getByRole('button', { name: 'Altro sulla pagina' });
	const prima = { stacca: rettangolo(stacca), altro: rettangolo(altro) };
	await s.rerender({ ...vivo, onRicarica, staccata: true, onRiporta: vi.fn() });
	// la barra non cambia forma per un cambio di stato: il comando appena premuto sta dov'era, e il «…» c'è
	await expect.element(altro).toBeVisible();
	await expect.element(altro).not.toHaveAttribute('aria-disabled');
	for (const [nome, c] of [
		['stacca', stacca],
		['altro', altro]
	] as const) {
		const dopo = rettangolo(c);
		for (const lato of ['left', 'right', 'top', 'bottom'] as const)
			expect(Math.abs(dopo[lato] - prima[nome][lato]), `${nome}.${lato}`).toBeLessThanOrEqual(1);
	}
	// il menu si apre e «Ricarica la pagina» arriva dove deve (la finestra staccata)
	await altro.click();
	const menu = document.querySelector<HTMLElement>('.menu.menu--comandi')!;
	expect(menu).not.toBeNull();
	expect([...menu.querySelectorAll('.menu__voce')].map((v) => v.textContent?.trim())).toEqual([
		'Ricarica la pagina',
		'Apri nel browser',
		'Spegni il sito'
	]);
	(menu.querySelector('[data-ricarica]') as HTMLElement).click();
	expect(onRicarica).toHaveBeenCalledTimes(1);
	await expect.poll(() => document.querySelector('.menu')).toBeNull();
});

test('B1: «Spegni il sito» dal menu con la pagina staccata fa quello che fa sempre, e il menu resta aperto finché non si sceglie', async () => {
	const onFermaServer = vi.fn();
	const s = await palco({ ...vivo, onFermaServer, staccata: true, onRiporta: vi.fn() });
	await s.getByRole('button', { name: 'Altro sulla pagina' }).click();
	(document.querySelector('[data-spegni]') as HTMLElement).click();
	expect(onFermaServer).toHaveBeenCalledTimes(1);
	// il sito si spegne: il «…» si spegne e il menu non resta aperto
	await s.rerender({ ...vivo, spenta: true, staccata: true, onRiporta: vi.fn() });
	await expect
		.element(s.getByRole('button', { name: 'Altro sulla pagina' }))
		.toHaveAttribute('aria-disabled', 'true');
	await expect.poll(() => document.querySelector('.menu')).toBeNull();
});

test('M1: il titolo accanto alle schede dice «com’è adesso» anche con la pagina in una finestra, e «spenta» col sito spento', async () => {
	const s = await palco({ ...vivo, staccata: true, onRiporta: vi.fn() });
	const titolo = () => document.querySelector('[data-anteprima-titolo]')?.textContent?.trim();
	expect(titolo()).toBe("com'è adesso");
	await s.rerender({ ...vivo, spenta: true, staccata: true, onRiporta: vi.fn() });
	expect(titolo()).toBe('spenta');
	// e la frase «in una finestra» non è più un titolo da nessuna parte
	expect(document.body.textContent).not.toMatch(/in una finestra\s*$/m);
});

test('M3: nella finestra staccata «Indica una parte» spento dice «quando il sito è acceso» se il sito è spento, «quando c’è una pagina» finché si carica', async () => {
	const store = staccata();
	const s = await render(PaginaStaccata, {
		store,
		nome: 'Ciclofficina Rossi',
		onParte: vi.fn(),
		onRiporta: vi.fn()
	});
	const indica = s.getByRole('button', { name: 'Indica una parte' });
	await expect.element(indica).toHaveAttribute('aria-disabled', 'true');
	await expect.element(indica).toHaveAttribute('title', 'Quando c’è una pagina');
	store.setSource(null); // il sito si spegne
	await expect
		.element(indica)
		.toHaveAttribute('title', 'Indica una parte, quando il sito è acceso');
	store.setSource({ kind: 'url', value: 'about:blank', label: 'sito' });
	store.setReady();
	await expect.element(indica).not.toHaveAttribute('aria-disabled');
	await expect.element(indica).not.toHaveAttribute('title');
});

test('M3: col sito spento la finestra staccata mostra la pagina spenta, con le sue scelte che chiedono alla finestra principale', async () => {
	const store = createPreviewStore();
	const avvia = vi.fn();
	const cartella = vi.fn();
	const indirizzo = vi.fn();
	const s = await render(PaginaStaccata, {
		store,
		nome: 'Ciclofficina Rossi',
		onParte: vi.fn(),
		onRiporta: vi.fn(),
		nomeAi: 'Claude',
		cartella: '/progetti/ciclofficina',
		devSuggestion: { manager: 'npm', script: 'dev', commandLine: 'npm run dev' },
		onStartDev: avvia,
		onOpenFolder: cartella,
		onOpenUrl: indirizzo
	});
	// la finestra del sistema ha la sua altezza (`.staccata-finestra`, 100vh): nel banco la si dà al contenitore
	(s.container as HTMLElement).style.blockSize = '700px';
	await expect.element(s.getByText('Il sito è spento')).toBeVisible();
	await s.getByRole('button', { name: /Avvia il progetto/ }).click();
	expect(avvia).toHaveBeenCalledWith('npm run dev');
	await s.getByRole('button', { name: /Mostra il sito della cartella/ }).click();
	expect(cartella).toHaveBeenCalledTimes(1);
	await s.getByRole('button', { name: /Apri un indirizzo/ }).click();
	await s.getByLabelText(/indirizzo/i).fill('http://localhost:5173');
	await s.getByRole('button', { name: 'Apri' }).click();
	expect(indirizzo).toHaveBeenCalledWith('http://localhost:5173');
});

test('M4: la finestra staccata si apre con il fuoco su «Indica una parte»', async () => {
	const s = await render(PaginaStaccata, {
		store: staccata(),
		nome: '',
		onParte: vi.fn(),
		onRiporta: vi.fn()
	});
	await expect
		.poll(() => document.activeElement)
		.toBe(s.getByRole('button', { name: 'Indica una parte' }).element());
});

// ── M6 e #432: il riquadro esce, poi la pagina entra (mai insieme); le altre viste non sfumano ───────────────────────────────
test('M6, #432: tornando dalla finestra il riquadro sfuma via e solo dopo la pagina entra (un id solo, mai i due insieme); passando a «La cartella» con la pagina staccata nessuna vista sfuma', async () => {
	// qui serve il movimento vero: i tempi dei token, non quelli di «meno movimento»
	document.documentElement.removeAttribute('data-movimento');
	try {
		const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
		const onRiporta = vi.fn();
		const s = await palco({ ...vivo, staccata: true, onRiporta });
		const sotto = () => document.querySelector<HTMLElement>('.anteprima__altrove');
		const pagina = () => document.querySelector<HTMLElement>('.anteprima__finestra');
		/** Le durate delle animazioni in corso sulla pagina: Svelte ne parte una di durata zero (il ritardo) prima di quella vera. */
		const durate = () =>
			(pagina()?.getAnimations() ?? [])
				.map((a) => Number((a.effect as KeyframeEffect).getTiming().duration))
				.filter((d) => d > 0);
		expect(sotto()).not.toBeNull();
		expect(pagina()).toBeNull();
		// 1) un cambio di vista con la pagina staccata: la nuova vista appare e basta, e il riquadro se ne va subito
		await s.rerender({ ...vivo, staccata: true, onRiporta, modo: 'code' });
		for (let i = 0; i < 4; i++) await frame();
		expect(pagina()).not.toBeNull();
		expect(durate(), 'la vista nuova non deve sfumare').toEqual([]);
		expect(sotto(), 'il riquadro non resta mentre si cambia vista').toBeNull();
		// 2) il ritorno vero (#432, `riporta()` del percorso): il riquadro sfuma via sul posto in --t-uscita; nel momento in cui ha finito la pagina
		// entra con la sola opacità, per --t-dissolvenza (attesa zero: Svelte tiene la pagina ferma per quanto dura l'uscita). Mai i due insieme.
		await s.rerender({ ...vivo, staccata: true, onRiporta, modo: 'preview' });
		await s.rerender({ ...vivo, staccata: false, onRiporta, modo: 'preview' });
		const ms = (n: string) => {
			const v = getComputedStyle(document.documentElement).getPropertyValue(n).trim();
			return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000;
		};
		const dissolvenza = ms('--t-dissolvenza');
		const uscita = ms('--t-uscita');
		await vi.waitFor(() =>
			expect(durate(), 'la pagina aspetta l’uscita del riquadro').toEqual([uscita])
		);
		expect(sotto(), 'il riquadro resta sotto mentre esce').not.toBeNull();
		expect(
			sotto()!.hasAttribute('id'),
			'un solo pannello: il riquadro che se ne va non è più «il pannello»'
		).toBe(false);
		expect(document.querySelectorAll('#pannello-palco').length).toBe(1);
		expect(sotto()!.inert).toBe(true);
		// il riquadro sfuma via in --t-uscita, sul posto (solo l'opacità; Svelte ne parte prima una di durata zero)
		await vi.waitFor(() =>
			expect(
				(sotto()?.getAnimations() ?? []).map((a) =>
					Number((a.effect as KeyframeEffect).getTiming().duration)
				)
			).toContain(uscita)
		);
		// stanno nella stessa cella: il riquadro non spinge la pagina più in basso
		expect(
			Math.abs(pagina()!.getBoundingClientRect().top - sotto()!.getBoundingClientRect().top)
		).toBeLessThanOrEqual(1);
		// finita l'uscita il riquadro non c'è più, e la pagina comincia la sua dissolvenza
		await expect.poll(sotto, { timeout: uscita + 1500 }).toBeNull();
		await vi.waitFor(() => expect(durate()).toEqual([dissolvenza]));
		// finita anche la dissolvenza, non c'è più niente che si muove
		await vi.waitFor(() => expect(durate()).toEqual([]), { timeout: dissolvenza + 1500 });
		// 3) la pagina che torna mentre si guarda «La cartella» (il riquadro non c'era): non c'è niente da sfumare
		await s.rerender({ ...vivo, staccata: true, onRiporta, modo: 'code' });
		for (let i = 0; i < 4; i++) await frame();
		await s.rerender({ ...vivo, staccata: false, onRiporta, modo: 'code' });
		for (let i = 0; i < 4; i++) await frame();
		expect(durate(), 'tornata mentre si guarda la cartella: niente sfuma').toEqual([]);
	} finally {
		document.documentElement.setAttribute('data-movimento', 'ridotto');
	}
});
