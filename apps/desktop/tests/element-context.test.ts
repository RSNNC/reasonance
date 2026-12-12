import { test, expect, afterEach } from 'vitest';
import { cssSelector, describeElement } from '../src/lib/preview/element-context';

// Test in browser reale (vitest browser): il DOM è disponibile.
let root: HTMLElement | undefined;

afterEach(() => {
	root?.remove();
	root = undefined;
});

function mount(html: string): HTMLElement {
	root = document.createElement('div');
	root.innerHTML = html;
	document.body.appendChild(root);
	return root;
}

test('cssSelector: id → #id', () => {
	const r = mount('<button id="buy">x</button>');
	expect(cssSelector(r.querySelector('#buy')!)).toBe('#buy');
});

test('cssSelector: id con caratteri speciali → escaped', () => {
	const r = mount('<div id="a.b"><span>x</span></div>');
	expect(cssSelector(r.querySelector('#a\\.b')!)).toBe('#a\\.b');
});

test('cssSelector: senza id usa tag.class e si ancora a un antenato con id', () => {
	const r = mount('<section id="hero"><p class="lead big">x</p></section>');
	const sel = cssSelector(r.querySelector('.lead')!);
	expect(sel).toBe('#hero > p.lead.big');
});

test('cssSelector: fratelli stesso tag → nth-of-type', () => {
	const r = mount('<ul id="l"><li>a</li><li class="t">b</li></ul>');
	const sel = cssSelector(r.querySelectorAll('li')[1]!);
	expect(sel).toBe('#l > li.t:nth-of-type(2)');
});

test('describeElement: tag, testo normalizzato, attributi salienti, selettore', () => {
	const r = mount('<button id="buy" class="cta" aria-label="Compra">  Acquista\n  ora </button>');
	const ctx = describeElement(r.querySelector('#buy')!, cssSelector);
	expect(ctx.tag).toBe('button');
	expect(ctx.text).toBe('Acquista ora');
	expect(ctx.selector).toBe('#buy');
	expect(ctx.attributes.id).toBe('buy');
	expect(ctx.attributes.class).toBe('cta');
	expect(ctx.attributes['aria-label']).toBe('Compra');
	expect(typeof ctx.rect.width).toBe('number');
});

test('describeElement: testo lungo troncato a 120 caratteri', () => {
	const long = 'a'.repeat(200);
	const r = mount(`<p>${long}</p>`);
	const ctx = describeElement(r.querySelector('p')!, cssSelector);
	expect(ctx.text.length).toBe(120);
});
