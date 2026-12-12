import { test, expect } from 'vitest';
import { buildEditPrompt, buildEditRequest } from '../src/lib/preview/prompt';
import type { ElementContext } from '../src/lib/preview/messages';

const ctx = (over: Partial<ElementContext> = {}): ElementContext => ({
	selector: '#buy',
	tag: 'button',
	text: 'Acquista ora',
	rect: { x: 0, y: 0, width: 100, height: 40 },
	attributes: { id: 'buy' },
	...over
});

test('nessun elemento → stringa vuota', () => {
	expect(buildEditPrompt([])).toBe('');
});

test('un elemento senza commento → blocco referenziato + placeholder modifica', () => {
	const p = buildEditPrompt([ctx()]);
	expect(p).toContain('questo elemento');
	expect(p).toContain('<elemento n="1">');
	expect(p).toContain('<tag>button</tag>');
	expect(p).toContain('«Acquista ora»');
	expect(p).toContain('<selettore>#buy</selettore>');
	// Senza commenti l'utente scrive lui l'istruzione.
	expect(p.trimEnd().endsWith('Modifica da apportare:')).toBe(true);
});

test('più elementi → blocchi numerati n="1"/n="2"', () => {
	const p = buildEditPrompt([ctx(), ctx({ selector: '#title', tag: 'h1', text: 'Benvenuto' })]);
	expect(p).toContain('questi 2 elementi');
	expect(p).toContain('<elemento n="1">');
	expect(p).toContain('<elemento n="2">');
	expect(p).toContain('<selettore>#title</selettore>');
});

test('elemento senza testo → etichetta (senza testo)', () => {
	const p = buildEditPrompt([ctx({ text: '' })]);
	expect(p).toContain('(senza testo)');
});

test('#222 commento per-elemento → <commento> + coda "applica dai commenti"', () => {
	const p = buildEditPrompt([ctx({ comment: '  ingrandiscilo  ' })]);
	expect(p).toContain('<commento>ingrandiscilo</commento>'); // trimmato
	expect(p).toContain('Applica per ogni elemento la modifica descritta nel suo <commento>.');
	expect(p).not.toContain('Modifica da apportare:');
});

test('#222 screenshot presente → riferimento «Immagine N» nel blocco', () => {
	const p = buildEditPrompt([ctx({ screenshot: 'AAAA' })]);
	expect(p).toContain('<riferimento>Immagine 1</riferimento>');
});

test('#222 buildEditRequest: immagini allineate a «Immagine K» (numerazione per screenshot)', () => {
	const req = buildEditRequest([
		ctx({ selector: '#a', screenshot: 'AAAA' }),
		ctx({ selector: '#b' }), // niente screenshot
		ctx({ selector: '#c', screenshot: 'CCCC' })
	]);
	// Due immagini, in ordine.
	expect(req.images).toEqual([
		{ mediaType: 'image/png', data: 'AAAA' },
		{ mediaType: 'image/png', data: 'CCCC' }
	]);
	// Elemento 1 → Immagine 1; elemento 3 → Immagine 2 (K = indice screenshot, non elemento).
	expect(req.text).toMatch(/n="1"[\s\S]*?<riferimento>Immagine 1<\/riferimento>/);
	expect(req.text).toMatch(/n="3"[\s\S]*?<riferimento>Immagine 2<\/riferimento>/);
	// Elemento 2 (senza screenshot): nessun riferimento immagine nel suo blocco.
	expect(req.text).not.toContain('<riferimento>Immagine 3');
});
