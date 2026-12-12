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
