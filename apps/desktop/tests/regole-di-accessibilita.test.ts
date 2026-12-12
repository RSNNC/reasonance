import { test, expect, afterEach } from 'vitest';

/**
 * Le regole di accessibilità che erano dell'app (`aspetto/aspetto.css`; di `lib/base/base.css` fino al passo 6) e dal
 * passo 7 sono del design system (`percorso-v1.7`, P13; `base.css` e `token.css`, regole RG20 e RG21): qui sono provate
 * nel browser vero, senza passare dalla pagina intera, e dicono che l'app non ne scrive più di sue.
 *
 * - ogni comando si prende bene: almeno 24 px (WCAG 2.2, 2.5.8), 44 sotto il dito;
 * - ciò che riceve il fuoco dal programma (`tabindex="-1"`) e non è un comando non ha anello; i comandi e le voci dei
 *   gruppi a frecce con `tabindex="-1"` (l'albero della cartella, i punti della linea) l'hanno, con la tastiera;
 * - `.solo-lettore` ha il margine di −1 px (un annunciatore in fondo alla pagina non la allunga di un pixel).
 */

const montati: HTMLElement[] = [];
afterEach(() => {
	for (const e of montati.splice(0)) e.remove();
});
function monta(html: string): HTMLElement {
	const d = document.createElement('div');
	d.innerHTML = html;
	document.body.append(d);
	montati.push(d);
	return d;
}

test('un comando senza misura sua (il nome di un file nella risposta) è alto almeno 24 px', () => {
	const d = monta(
		'<button type="button" class="file-nome"><b>appunti.md</b> <span>· si apre qui</span></button>'
	);
	const r = d.querySelector('button')!.getBoundingClientRect();
	expect(r.height).toBeGreaterThanOrEqual(24);
	expect(r.width).toBeGreaterThanOrEqual(24);
});

test('anche le schede, gli interruttori e i menu hanno almeno 24 px', () => {
	const d = monta(`
		<div role="tablist"><button role="tab" aria-selected="true" style="padding:0;border:0;font-size:10px">a</button></div>
		<button role="switch" aria-checked="false" style="padding:0;border:0;font-size:10px">b</button>
		<button role="menuitem" style="padding:0;border:0;font-size:10px">c</button>`);
	for (const e of d.querySelectorAll('button')) {
		const r = e.getBoundingClientRect();
		expect(r.height, e.getAttribute('role')!).toBeGreaterThanOrEqual(24);
		expect(r.width, e.getAttribute('role')!).toBeGreaterThanOrEqual(24);
	}
});

test('un link dentro un paragrafo resta in linea: non si allunga a 24 px', () => {
	const d = monta('<p style="font-size:10px;line-height:1">vedi <a href="#x">qui</a> dopo</p>');
	expect(d.querySelector('a')!.getBoundingClientRect().height).toBeLessThan(24);
});

test('il fuoco dato dal programma (tabindex -1) non disegna l’anello', () => {
	const d = monta(
		'<h2 id="t" tabindex="-1">Titolo</h2><button id="b" type="button">Premi</button>'
	);
	const t = d.querySelector<HTMLElement>('#t')!;
	t.focus();
	expect(document.activeElement).toBe(t);
	expect(getComputedStyle(t).outlineStyle).toBe('none');
});

test('i due valori hanno un nome (--bersaglio-minimo, --bersaglio-tocco) e sono quelli del WCAG', () => {
	const s = getComputedStyle(document.documentElement);
	expect(s.getPropertyValue('--bersaglio-minimo').trim()).toBe('24px');
	expect(s.getPropertyValue('--bersaglio-tocco').trim()).toBe('44px');
});

test('un comando con tabindex -1 (le voci dell’albero, i punti della linea) tiene l’anello col fuoco da tastiera', () => {
	const d = monta(
		'<ul role="tree"><li role="none"><button id="v" type="button" role="treeitem" tabindex="-1">cartella</button></li></ul>' +
			'<button id="p" type="button" class="segno" tabindex="-1" aria-label="punto"></button>' +
			'<a id="l" href="#x" tabindex="-1">collegamento</a>'
	);
	for (const id of ['v', 'p', 'l']) {
		const e = d.querySelector<HTMLElement>(`#${id}`)!;
		e.focus({ focusVisible: true } as FocusOptions);
		expect(document.activeElement, id).toBe(e);
		// senza un clic prima, il fuoco dato dal programma a un comando vale come da tastiera: l'anello c'è
		expect(getComputedStyle(e).outlineStyle, `anello su #${id}`).not.toBe('none');
		expect(parseFloat(getComputedStyle(e).outlineWidth), `spessore su #${id}`).toBeGreaterThan(0);
	}
});

test('le eccezioni piccole per disegno stanno nei fogli del disegno, non nei componenti', () => {
	// il punto della linea compatta, la casella della conferma, la voce dell’albero in larghezza (linea.css, elenco.css,
	// cartella.css): senza le regole che stavano nei componenti Svelte la misura minima non le tocca
	const d = monta(
		'<label class="conferma__scelta"><input type="checkbox" /> Anche la cartella</label>' +
			'<div class="linea"><button type="button" class="segno" aria-label="punto"></button></div>' +
			'<ul role="tree"><li role="none"><button type="button" role="treeitem" class="albero__voce">c</button></li></ul>'
	);
	const casella = d.querySelector('input')!;
	const segno = d.querySelector('.segno')!;
	const voce = d.querySelector('.albero__voce')!;
	expect(getComputedStyle(casella).minBlockSize).toBe('0px');
	expect(getComputedStyle(casella).minInlineSize).toBe('0px');
	expect(getComputedStyle(segno).minBlockSize).toBe('0px');
	expect(getComputedStyle(segno).minInlineSize).toBe('0px');
	expect(getComputedStyle(voce).minInlineSize).toBe('0px');
});

test('`.solo-lettore` ha il margine di −1 px: un annunciatore in fondo non allunga la pagina', () => {
	const d = monta('<div class="solo-lettore">Annuncio</div>');
	expect(getComputedStyle(d.firstElementChild!).marginTop).toBe('-1px');
});
