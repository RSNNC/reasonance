import { test, expect, afterEach } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
	albero,
	elenco,
	fuocoCheTorna,
	gruppo,
	menu,
	pista,
	tessere,
	usaLaTastiera
} from '../src/lib/aspetto/tastiera';

// La tastiera del design system come azioni (porting, passo 1): le regole di percorso/tastiera.js, provate da tastiera
// su elementi veri. Le azioni si applicano a mano (come fa Svelte con `use:`).

let pulisci: (() => void)[] = [];
afterEach(() => {
	for (const p of pulisci) p();
	pulisci = [];
	document.body.innerHTML = '';
});
function monta(html: string): HTMLElement {
	const d = document.createElement('div');
	d.innerHTML = html;
	document.body.append(d);
	return d;
}
const attivo = () => document.activeElement as HTMLElement;
const testo = () => attivo().textContent?.trim();

test('menu: frecce, Home e Fine, la lettera, Tab che gira, Esc', async () => {
	const d = monta(
		`<div role="menu"><button>Apri</button><button><b>Copia</b> il link</button><button>Chiudi</button><button hidden>Nascosta</button></div>`
	);
	let esc = 0;
	const m = d.querySelector<HTMLElement>('[role="menu"]')!;
	pulisci.push(menu(m, { onesc: () => esc++ }).destroy);
	m.querySelector('button')!.focus();
	await userEvent.keyboard('{ArrowDown}');
	expect(testo()).toBe('Copia il link');
	await userEvent.keyboard('{ArrowDown}{ArrowDown}');
	expect(testo()).toBe('Apri'); // gira, e la voce nascosta non c'è
	await userEvent.keyboard('{ArrowUp}');
	expect(testo()).toBe('Chiudi');
	await userEvent.keyboard('{Home}');
	expect(testo()).toBe('Apri');
	await userEvent.keyboard('{End}');
	expect(testo()).toBe('Chiudi');
	await userEvent.keyboard('{Tab}');
	expect(testo()).toBe('Apri'); // Tab dall'ultima torna alla prima
	await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
	expect(testo()).toBe('Chiudi');
	await userEvent.keyboard('c');
	expect(testo()).toBe('Copia il link'); // la lettera, dopo dov'è il fuoco, sul nome in grassetto
	await userEvent.keyboard('{Escape}');
	expect(esc).toBe(1);
});

test('gruppo: un solo posto nel giro del Tab, la freccia sceglie, Home e Fine; le voci spente si saltano', async () => {
	const d = monta(`<div role="radiogroup" aria-label="Tema">
		<button role="radio" aria-checked="false">Notte</button>
		<button role="radio" aria-checked="true">Carta</button>
		<button role="radio" aria-checked="false" aria-disabled="true">Spenta</button>
		<button role="radio" aria-checked="false">Sistema</button></div>`);
	const g = d.querySelector<HTMLElement>('[role="radiogroup"]')!;
	const radio = [...g.querySelectorAll<HTMLElement>('[role="radio"]')];
	// cliccare sceglie (come fa il componente)
	for (const r of radio)
		r.addEventListener('click', () =>
			radio.forEach((x) => x.setAttribute('aria-checked', String(x === r)))
		);
	pulisci.push(gruppo(g).destroy);
	expect(radio.map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1]);
	radio[1]!.focus();
	await userEvent.keyboard('{ArrowRight}');
	expect(testo()).toBe('Sistema');
	expect(radio[3]!.getAttribute('aria-checked')).toBe('true');
	await expect.poll(() => radio.map((r) => r.tabIndex)).toEqual([-1, -1, -1, 0]);
	await userEvent.keyboard('{ArrowRight}');
	expect(testo()).toBe('Notte'); // gira
	await userEvent.keyboard('{End}');
	expect(testo()).toBe('Sistema');
	await userEvent.keyboard('{Home}');
	expect(testo()).toBe('Notte');
});

test('elenco: dalla ricerca alla prima riga, frecce fra le righe, il comando accanto, Home e Fine', async () => {
	const d = monta(`<div><input id="cerca" aria-label="Cerca">
		<ul>${['A', 'B', 'C']
			.map((n) => `<li class="r"><a href="#${n}" data-chat>${n}</a><button>⋯ ${n}</button></li>`)
			.join('')}</ul></div>`);
	const e = d.firstElementChild as HTMLElement;
	pulisci.push(
		elenco(e, { riga: '.r', principale: 'a[data-chat]', accanto: 'button', cerca: '#cerca' })
			.destroy
	);
	d.querySelector<HTMLInputElement>('#cerca')!.focus();
	await userEvent.keyboard('{ArrowDown}');
	expect(testo()).toBe('A');
	await userEvent.keyboard('{ArrowDown}');
	expect(testo()).toBe('B');
	await userEvent.keyboard('{ArrowRight}');
	expect(testo()).toBe('⋯ B');
	await userEvent.keyboard('{ArrowDown}');
	expect(testo()).toBe('⋯ C'); // resta sul comando accanto
	await userEvent.keyboard('{ArrowLeft}');
	expect(testo()).toBe('C');
	await userEvent.keyboard('{Home}');
	expect(testo()).toBe('A');
	await userEvent.keyboard('{ArrowUp}');
	expect(attivo().id).toBe('cerca');
	d.querySelector<HTMLElement>('a[href="#A"]')!.focus();
	await userEvent.keyboard('{End}');
	expect(testo()).toBe('C');
});

test('pista e tessere: Home e Fine fra i punti; le frecce fra le tessere, che girano', async () => {
	const d = monta(
		`<div id="pista">${[1, 2, 3]
			.map((n) => `<button class="segno" data-segno>${n}</button>`)
			.join('')}</div><div id="tessere">${['x', 'y', 'z']
			.map((n) => `<a class="tessera" href="#${n}">${n}</a>`)
			.join('')}</div>`
	);
	pulisci.push(pista(d.querySelector('#pista')!, { segni: '.segno[data-segno]' }).destroy);
	pulisci.push(tessere(d.querySelector('#tessere')!, { tessera: '.tessera' }).destroy);
	d.querySelector<HTMLElement>('.segno')!.focus();
	await userEvent.keyboard('{End}');
	expect(testo()).toBe('3');
	await userEvent.keyboard('{Home}');
	expect(testo()).toBe('1');
	d.querySelector<HTMLElement>('.tessera')!.focus();
	await userEvent.keyboard('{ArrowRight}');
	expect(testo()).toBe('y');
	await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
	expect(testo()).toBe('z');
	await userEvent.keyboard('{Home}');
	expect(testo()).toBe('x');
});

test('albero: su e giù, a destra apre e poi entra, a sinistra chiude e poi risale, Home e Fine', async () => {
	const d = monta(`<ul role="tree">
		<li role="none"><button role="treeitem" aria-expanded="true" id="src">src</button>
			<ul role="group"><li role="none"><button role="treeitem" id="a">a.ts</button></li></ul></li>
		<li role="none"><button role="treeitem" aria-expanded="false" id="doc">doc</button></li></ul>`);
	const t = d.querySelector<HTMLElement>('[role="tree"]')!;
	const doc = d.querySelector<HTMLElement>('#doc')!;
	doc.addEventListener('click', () =>
		doc.setAttribute('aria-expanded', String(doc.getAttribute('aria-expanded') !== 'true'))
	);
	pulisci.push(albero(t).destroy);
	d.querySelector<HTMLElement>('#src')!.focus();
	await userEvent.keyboard('{ArrowDown}');
	expect(attivo().id).toBe('a');
	await userEvent.keyboard('{ArrowLeft}');
	expect(attivo().id).toBe('src'); // risale alla cartella
	await userEvent.keyboard('{ArrowRight}');
	expect(attivo().id).toBe('a'); // aperta: entra
	await userEvent.keyboard('{End}');
	expect(attivo().id).toBe('doc');
	await userEvent.keyboard('{ArrowRight}');
	expect(doc.getAttribute('aria-expanded')).toBe('true'); // chiusa: apre
	await userEvent.keyboard('{ArrowLeft}');
	expect(doc.getAttribute('aria-expanded')).toBe('false'); // aperta: chiude
	await userEvent.keyboard('{Home}');
	expect(attivo().id).toBe('src');
});

test('fuocoCheTorna: chiuso ciò che si era aperto, il fuoco torna a chi l’ha aperto (solo con la tastiera)', async () => {
	const d = monta(
		`<button id="apri">Apri</button><div id="sopra"><button id="dentro">Dentro</button></div>`
	);
	const apri = d.querySelector<HTMLElement>('#apri')!;
	apri.focus();
	const sopra = d.querySelector<HTMLElement>('#sopra')!;
	const a = fuocoCheTorna(sopra);
	d.querySelector<HTMLElement>('#dentro')!.focus();
	usaLaTastiera(true);
	sopra.remove(); // il fuoco cade sul corpo della pagina
	a.destroy();
	await expect.poll(() => attivo().id).toBe('apri');

	// col puntatore il fuoco resta dove l'ha messo la persona
	const d2 = monta(`<div id="sopra2"><button id="dentro2">Dentro</button></div>`);
	apri.focus();
	const sopra2 = d2.querySelector<HTMLElement>('#sopra2')!;
	const b = fuocoCheTorna(sopra2);
	d2.querySelector<HTMLElement>('#dentro2')!.focus();
	usaLaTastiera(false);
	sopra2.remove();
	b.destroy();
	await new Promise((r) => setTimeout(r, 30));
	expect(attivo()).toBe(document.body);
});

test('fuocoCheTorna: il comando che sparisce mentre ha il fuoco lo passa al primo comando rimasto dentro', async () => {
	const d = monta(
		`<div id="sopra"><button id="via">Via</button><button id="resta">Resta</button></div>`
	);
	const sopra = d.querySelector<HTMLElement>('#sopra')!;
	pulisci.push(fuocoCheTorna(sopra).destroy);
	d.querySelector<HTMLElement>('#via')!.focus();
	usaLaTastiera(true);
	d.querySelector('#via')!.remove();
	await expect.poll(() => attivo().id).toBe('resta');
});
