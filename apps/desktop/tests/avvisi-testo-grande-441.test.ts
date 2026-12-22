// Gli avvisi col testo grande (#441; `percorso-v1.8.37`, `cartella.js`: `sottoLaTesta`, `riserva`, `dopoIlPuntatore`): un avviso fermo nel lavoro ha un posto suo
// sopra il campo (`--avvisi-riserva`, punto 7), la testata conta «in vista» solo se intera quando c'è un avviso fermo, il margine sopra il campo vale
// solo col posto in basso, e il fuoco dopo la × col mouse non resta sul corpo (V5). Qui la misura su una scena costruita a mano; la pagina vera,
// col suo turno e il suo link, è in `e2e/aspetto/testo-grande-441.spec.ts`.
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
	fuocoDopoIlPuntatore,
	postoDegliAvvisi,
	riservaDegliAvvisi
} from '../src/lib/aspetto/avviso';

const radice = document.documentElement;
let scena: HTMLElement;
let movimento: string | null = null;
beforeEach(() => {
	scena = document.createElement('div');
	document.body.append(scena);
	movimento = radice.getAttribute('data-movimento');
	radice.removeAttribute('data-movimento');
	radice.setAttribute('data-stretta', '');
	riservaDegliAvvisi.ferma = 0;
});
afterEach(() => {
	scena.remove();
	if (movimento !== null) radice.setAttribute('data-movimento', movimento);
	for (const a of ['data-avvisi-sotto', 'data-avvisi-in-basso', 'data-stretta', 'data-scena'])
		radice.removeAttribute(a);
	for (const p of [
		'--avvisi-da',
		'--avvisi-fondo',
		'--avvisi-sinistra',
		'--avvisi-destra',
		'--avvisi-largo-max',
		'--avvisi-riserva'
	])
		radice.style.removeProperty(p);
});

const quanto = (p: string): number => parseFloat(radice.style.getPropertyValue(p));
const passo = (nome: string): number =>
	parseFloat(getComputedStyle(radice).getPropertyValue(nome)) *
	parseFloat(getComputedStyle(radice).fontSize);

/**
 * Il lavoro nella forma stretta, senza il risultato in vista: la testata in alto, il campo più giù, una carta alta `alto`. Col testo grande la pila non
 * sta fra la testata e il campo (60 + 16 + 260 > 300 − 12): sta in basso, sopra il campo, ed è il posto da riservare.
 */
const LAVORO = (alto: number, { fermo = true, testa = 0 } = {}) => `
	<div class="conversazione__testa" style="position:fixed;left:0;top:${testa}px;width:360px;height:60px"></div>
	<form class="conversazione__campo" style="position:fixed;left:0;top:300px;width:360px;height:90px"></form>
	<section class="anteprima" hidden></section>
	<div class="avvisi"><div class="avviso"${fermo ? ' data-fermo' : ''} style="height:${alto}px">uno</div></div>`;

test('#441 punto 7: un avviso fermo nel lavoro, in basso sopra il campo, ha il suo posto: la pila più un passo sopra e uno sotto', () => {
	scena.innerHTML = LAVORO(260);
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(true);
	expect(quanto('--avvisi-riserva')).toBe(Math.round(260 + 2 * passo('--s-3')));
});

test('#441 punto 7: più avvisi fermi o la pila lunga: il posto è alto quanto la pila (con il passo fra le carte)', () => {
	scena.innerHTML = LAVORO(150);
	scena
		.querySelector('.avvisi')!
		.insertAdjacentHTML(
			'beforeend',
			'<div class="avviso" data-fermo style="height:120px">due</div>'
		);
	postoDegliAvvisi();
	expect(quanto('--avvisi-riserva')).toBe(
		Math.round(150 + passo('--s-2') + 120 + 2 * passo('--s-3'))
	);
});

test('#441 punto 7: un avviso che passa non riserva niente (la chat non si muove per lui)', () => {
	scena.innerHTML = LAVORO(260, { fermo: false });
	postoDegliAvvisi();
	expect(quanto('--avvisi-riserva') || 0).toBe(0);
});

test('#441 punto 7: nella casa (la riga della casa non sta nella pila) e fuori dal lavoro il posto non si riserva', () => {
	scena.innerHTML = LAVORO(260) + '<section id="casa-inizio" style="height:200px"></section>';
	radice.dataset.scena = 'casa';
	postoDegliAvvisi();
	expect(quanto('--avvisi-riserva') || 0, 'nella casa').toBe(0);
	// «Progetti e chat» aperto: il posto è quello di sempre
	delete radice.dataset.scena;
	scena.querySelector('#casa-inizio')!.remove();
	postoDegliAvvisi();
	expect(quanto('--avvisi-riserva')).toBeGreaterThan(0);
	scena.insertAdjacentHTML('beforeend', '<aside class="elenco"></aside>');
	postoDegliAvvisi();
	expect(quanto('--avvisi-riserva'), 'con «Progetti e chat» aperto').toBe(0);
});

test('#441 punto 7: l’avviso se ne va, il posto si richiude (torna a zero) e il campo non resta con un margine', () => {
	scena.innerHTML = LAVORO(260);
	postoDegliAvvisi();
	expect(quanto('--avvisi-riserva')).toBeGreaterThan(0);
	scena.querySelector('.avviso')!.remove();
	postoDegliAvvisi();
	expect(quanto('--avvisi-riserva')).toBe(0);
});

test('#441 punto 7: il margine sopra il campo vale solo col posto in basso (cartella.css)', () => {
	scena.innerHTML = LAVORO(260);
	postoDegliAvvisi();
	const campo = scena.querySelector<HTMLElement>('.conversazione__campo')!;
	expect(getComputedStyle(campo).marginBlockStart).toBe(`${quanto('--avvisi-riserva')}px`);
	// senza il posto in basso il margine non c'è, anche se la variabile è rimasta
	radice.removeAttribute('data-avvisi-in-basso');
	expect(getComputedStyle(campo).marginBlockStart).toBe('0px');
});

test('#441 punto 7: quando il posto si apre la chat sale di quanto serve, scorrendo; chi era in fondo ci resta, e la carta aspetta che la chat abbia finito', () => {
	scena.innerHTML =
		LAVORO(260) +
		'<div class="app__corpo" style="position:fixed;left:0;top:0;width:10px;height:200px;overflow:auto"><div style="height:1000px">chat</div></div>';
	const corpo = scena.querySelector<HTMLElement>('.app__corpo')!;
	corpo.scrollTop = 100;
	const prima = performance.now();
	postoDegliAvvisi();
	const riserva = quanto('--avvisi-riserva');
	expect(corpo.scrollTop, 'la chat sale di quanto è alto il posto').toBe(100 + riserva);
	expect(riservaDegliAvvisi.ferma, 'la carta aspetta').toBeGreaterThan(prima + 100);
	// già aperto: un'altra misura uguale non scorre di nuovo
	const dopo = corpo.scrollTop;
	postoDegliAvvisi();
	expect(corpo.scrollTop).toBe(dopo);
});

test('#441 (aggiunta dell’app): se il posto cambia perché la persona scorre (la testata esce dalla vista) la chat non scorre per lui e le sue parti non scivolano', () => {
	scena.innerHTML =
		LAVORO(260, { fermo: true, testa: 0 }) +
		'<div class="app__corpo" style="position:fixed;left:0;top:0;width:10px;height:200px;overflow:auto"><div style="height:1000px">chat</div></div>';
	const corpo = scena.querySelector<HTMLElement>('.app__corpo')!;
	// con la testata intera la pila sta in basso (non ci sta sotto), poi la testata esce dalla vista scorrendo
	scena.querySelector<HTMLElement>('.conversazione__testa')!.style.top = '-30px';
	corpo.scrollTop = 100;
	const prima = riservaDegliAvvisi.ferma;
	postoDegliAvvisi(radice, { daScorrimento: true });
	expect(quanto('--avvisi-riserva'), 'il posto si riserva').toBeGreaterThan(0);
	expect(corpo.scrollTop, 'la chat non scorre per lui').toBe(100);
	expect(riservaDegliAvvisi.ferma, 'nessuno scivolo da aspettare').toBe(prima);
	for (const el of corpo.children) expect(el.getAnimations().length).toBe(0);
	// chiuso lo stesso modo: senza scivolare
	scena.querySelector('.avviso')!.remove();
	postoDegliAvvisi(radice, { daScorrimento: true });
	expect(quanto('--avvisi-riserva')).toBe(0);
	expect(scena.querySelector('.conversazione__campo')!.getAnimations().length).toBe(0);
});

test('#441 punto 7: in fondo alla chat non si scorre oltre la fine; con meno movimento si cambia di colpo e la carta non aspetta', () => {
	radice.setAttribute('data-movimento', 'ridotto');
	scena.innerHTML =
		LAVORO(260) +
		'<div class="app__corpo" style="position:fixed;left:0;top:0;width:10px;height:200px;overflow:auto"><div style="height:260px">chat</div></div>';
	const corpo = scena.querySelector<HTMLElement>('.app__corpo')!;
	corpo.scrollTop = 40; // la fine della chat è a 60: restano 20
	postoDegliAvvisi();
	expect(corpo.scrollTop, 'non oltre la fine').toBe(60);
	expect(riservaDegliAvvisi.ferma, 'senza movimento non si aspetta').toBe(0);
});

/** Con un avviso che passa la pila sta sotto la testata (se ci sta); la testata qui sporge dalla cima di 5 px. */
test('#441 punto 7: con un avviso che passa una testata che sporge di 5 px dalla cima è ancora «in vista»: la pila sta sotto di lei', () => {
	scena.innerHTML = LAVORO(100, { fermo: false, testa: -5 });
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(true);
	expect(quanto('--avvisi-da')).toBe(55);
});

test('#441 punto 7: con un avviso fermo la testata conta «in vista» solo se intera: la carta non va sotto una testata tagliata (coprirebbe la fine di ciò che si legge), parte dalla cima', () => {
	scena.innerHTML = LAVORO(100, { fermo: true, testa: -5 });
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(false);
	expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(true);
	expect(quanto('--avvisi-da')).toBe(0);
});

test('#441 punto 7: con un avviso fermo e la testata intera vale come prima: sotto la testata', () => {
	scena.innerHTML = LAVORO(100, { fermo: true, testa: 0 });
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(true);
	expect(quanto('--avvisi-da')).toBe(60);
	expect(quanto('--avvisi-riserva') || 0, 'sotto la testata non c’è il posto sopra il campo').toBe(
		0
	);
});

// ---------- V5: il fuoco dopo la × col mouse ----------

const FUOCO = `
	<ol id="turni" style="height:40px"><li>turno</li></ol>
	<button id="campo">campo</button>
	<div class="avvisi"><div class="avviso" data-fermo><button id="x" class="avviso__chiudi">×</button></div></div>`;

test('#441 V5: col fuoco sulla × (che sta per sparire) va alla conversazione, con un tabindex −1 che non entra nel giro del Tab', () => {
	scena.innerHTML = FUOCO;
	scena.querySelector<HTMLElement>('#x')!.focus();
	fuocoDopoIlPuntatore();
	const turni = scena.querySelector<HTMLElement>('#turni')!;
	expect(document.activeElement).toBe(turni);
	expect(turni.getAttribute('tabindex')).toBe('-1');
});

test('#441 V5: nella casa va alla colonna della casa, non ai turni che non si vedono', () => {
	scena.innerHTML = FUOCO + '<section id="casa-inizio" style="height:30px">casa</section>';
	scena.querySelector<HTMLElement>('#turni')!.hidden = true;
	scena.querySelector<HTMLElement>('#x')!.focus();
	fuocoDopoIlPuntatore();
	expect(document.activeElement).toBe(scena.querySelector('#casa-inizio'));
});

test('#441 V5: se il fuoco è già su un controllo della pagina (un campo, una finestra) resta lì; sul corpo va alla conversazione', () => {
	scena.innerHTML = FUOCO;
	scena.querySelector<HTMLElement>('#campo')!.focus();
	fuocoDopoIlPuntatore();
	expect(document.activeElement).toBe(scena.querySelector('#campo'));
	(document.activeElement as HTMLElement).blur();
	expect(document.activeElement).toBe(document.body);
	fuocoDopoIlPuntatore();
	expect(document.activeElement).toBe(scena.querySelector('#turni'));
});

test('#441 V5: senza conversazione in vista non fa niente (il fuoco non va nel vuoto né nel campo)', () => {
	scena.innerHTML = FUOCO;
	scena.querySelector<HTMLElement>('#turni')!.hidden = true;
	(document.activeElement as HTMLElement | null)?.blur();
	fuocoDopoIlPuntatore();
	expect(document.activeElement).toBe(document.body);
});
