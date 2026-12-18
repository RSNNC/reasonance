import { test, expect } from 'vitest';
import { PreviewStore } from '../src/lib/preview/previewStore.svelte';
import type { ElementContext } from '../src/lib/preview/messages';

const el = (selector: string, over: Partial<ElementContext> = {}): ElementContext => ({
	selector,
	tag: 'button',
	text: 'x',
	rect: { x: 0, y: 0, width: 1, height: 1 },
	attributes: {},
	...over
});

test('iniziale: niente sorgente, browse, niente selezione, non pubblicabile', () => {
	const s = new PreviewStore();
	expect(s.source).toBeNull();
	expect(s.mode).toBe('browse');
	expect(s.selected).toEqual([]);
	expect(s.canPublish).toBe(false);
});

test('setSource: imposta sorgente, pubblicabile, e azzera stato residuo', () => {
	const s = new PreviewStore();
	s.mode = 'select';
	s.applySelection(el('#a'), true);
	s.setReady();
	s.setSource({ kind: 'url', value: '/x.html', label: 'x' });
	expect(s.canPublish).toBe(true);
	expect(s.ready).toBe(false);
	expect(s.mode).toBe('browse');
	expect(s.selected).toEqual([]);
});

test('setSource folder (B3): conserva il path per il deploy unificato', () => {
	const s = new PreviewStore();
	s.setSource({
		kind: 'folder',
		value: 'http://127.0.0.1:54321/',
		label: 'sito',
		path: '/home/me/sito'
	});
	expect(s.canPublish).toBe(true);
	expect(s.source?.kind).toBe('folder');
	expect(s.source?.value).toBe('http://127.0.0.1:54321/');
	expect(s.source?.path).toBe('/home/me/sito');
});

test('toggleSelect: alterna modalità senza svuotare la selezione', () => {
	const s = new PreviewStore();
	s.applySelection(el('#a'), true);
	s.toggleSelect();
	expect(s.mode).toBe('select');
	s.toggleSelect();
	expect(s.mode).toBe('browse');
	expect(s.selected.length).toBe(1); // uscire da "seleziona" non cancella
});

test('applySelection: aggiunge, deduplica per selettore, rimuove', () => {
	const s = new PreviewStore();
	s.applySelection(el('#a'), true);
	s.applySelection(el('#a'), true); // stesso selettore → no duplicato
	s.applySelection(el('#b'), true);
	expect(s.selected.map((c) => c.selector)).toEqual(['#a', '#b']);
	s.applySelection(el('#a'), false);
	expect(s.selected.map((c) => c.selector)).toEqual(['#b']);
});

test('removeAt + clear', () => {
	const s = new PreviewStore();
	s.applySelection(el('#a'), true);
	s.applySelection(el('#b'), true);
	s.removeAt(0);
	expect(s.selected.map((c) => c.selector)).toEqual(['#b']);
	s.clear();
	expect(s.selected).toEqual([]);
});

test('buildPrompt riflette la selezione corrente', () => {
	const s = new PreviewStore();
	expect(s.buildPrompt()).toBe('');
	s.applySelection(el('#buy', { tag: 'button', text: 'Acquista' }), true);
	const p = s.buildPrompt();
	expect(p).toContain('<selettore>#buy</selettore>');
	expect(p).toContain('«Acquista»');
	// #222: ri-applicare lo stesso selettore con un commento AGGIORNA l'elemento (non duplica).
	s.applySelection(el('#buy', { tag: 'button', text: 'Acquista', comment: 'più grande' }), true);
	expect(s.selected.length).toBe(1);
	expect(s.buildPrompt()).toContain('<commento>più grande</commento>');
});

// ── M8: la pagina del sito che si sta guardando ─────────────────────────────────────────────────────────────────────────────
// Riportando la pagina dalla finestra staccata nel risultato deve tornare la pagina che era aperta nella finestra, non la prima
// del sito. Il ponte nel sito dice l'indirizzo (`preview:ready`, `preview:dove`): viene da una pagina non fidata, quindi si accetta
// solo se è dello stesso sito della sorgente.
const SITO = 'http://127.0.0.1:7001/';

test('aperta: la prima pagina è la sorgente; una pagina dello stesso sito diventa quella aperta, e tornare alla prima la azzera', () => {
	const s = new PreviewStore();
	s.setSource({ kind: 'url', value: SITO, label: 'sito' });
	expect(s.indirizzo).toBe(SITO);
	expect(s.dove('http://127.0.0.1:7001/orari.html')).toBe(true);
	expect(s.aperta).toBe('http://127.0.0.1:7001/orari.html');
	expect(s.indirizzo).toBe('http://127.0.0.1:7001/orari.html');
	// un indirizzo relativo, un’ancora, una query: sempre dello stesso sito
	expect(s.dove('/prezzi?x=1#top')).toBe(true);
	expect(s.indirizzo).toBe('http://127.0.0.1:7001/prezzi?x=1#top');
	// tornare alla prima pagina: niente da ricordare
	expect(s.dove(SITO)).toBe(true);
	expect(s.aperta).toBeNull();
	expect(s.indirizzo).toBe(SITO);
});

test('aperta: un indirizzo di un altro sito, di un altro protocollo o che non si legge non si accetta', () => {
	const s = new PreviewStore();
	s.setSource({ kind: 'url', value: SITO, label: 'sito' });
	s.dove('http://127.0.0.1:7001/orari.html');
	for (const male of [
		'http://127.0.0.1:7002/',
		'http://evil.example/orari.html',
		'javascript:alert(1)',
		'data:text/html,<p>x</p>',
		'file:///etc/passwd',
		'http://[::1',
		''
	])
		expect(s.dove(male), male).toBe(false);
	expect(s.aperta, 'la pagina aperta non cambia per un indirizzo rifiutato').toBe(
		'http://127.0.0.1:7001/orari.html'
	);
	// senza un sito non c’è una pagina aperta
	s.setSource(null);
	expect(s.dove('http://127.0.0.1:7001/')).toBe(false);
	expect(s.indirizzo).toBe('');
});

test('aperta: un sito nuovo ricomincia dalla prima pagina; lo stesso sito ripartito (#286) tiene la pagina se è lo stesso indirizzo', () => {
	const s = new PreviewStore();
	s.setSource({ kind: 'url', value: SITO, label: 'sito' });
	s.dove('http://127.0.0.1:7001/orari.html');
	// il server riparte con lo stesso indirizzo: è la stessa pagina
	s.riaggancia({ kind: 'url', value: SITO, label: 'sito' });
	expect(s.aperta).toBe('http://127.0.0.1:7001/orari.html');
	// il server riparte su un’altra porta: la pagina di prima non è di questo sito
	s.riaggancia({ kind: 'url', value: 'http://127.0.0.1:7009/', label: 'sito' });
	expect(s.aperta).toBeNull();
	expect(s.indirizzo).toBe('http://127.0.0.1:7009/');
	// un’altra sorgente (un altro progetto, un indirizzo scelto) ricomincia da capo
	s.dove('http://127.0.0.1:7009/x');
	s.setSource({ kind: 'url', value: SITO, label: 'altro' });
	expect(s.aperta).toBeNull();
});
