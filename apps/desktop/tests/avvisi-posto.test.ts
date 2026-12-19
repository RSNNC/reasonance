// Dove parte la pila degli avvisi (#432, `aspetto/avviso.ts`, `percorso-v1.8.33`: `sottoLaTesta` di `cartella.js`): con il risultato in vista dentro la finestra della
// pagina (non copre la testata del risultato); senza la finestra sotto la testata; al telefono col foglio chiuso sotto la testata della chat;
// con «Progetti e chat» aperto, o senza risultato in vista al computer, il posto di sempre. Qui si prova la misura su una scena costruita a
// mano; il posto vero sulla pagina vera, ai quattro formati e nei due temi, è in `e2e/aspetto/avvisi-posto.spec.ts`.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { postoDegliAvvisi } from '../src/lib/aspetto/avviso';

const radice = document.documentElement;
let scena: HTMLElement;
const costruisci = (html: string): void => {
	scena.innerHTML = html;
};
beforeEach(() => {
	scena = document.createElement('div');
	document.body.append(scena);
});
afterEach(() => {
	scena.remove();
	radice.removeAttribute('data-avvisi-sotto');
	radice.removeAttribute('data-stretta');
	for (const p of ['--avvisi-da', '--avvisi-sinistra', '--avvisi-destra'])
		radice.style.removeProperty(p);
});

const quanto = (p: string): number => parseFloat(radice.style.getPropertyValue(p));
const largo = (): number => radice.clientWidth;

/**
 * Il computer: la chat a sinistra, il risultato a destra con la sua testata e la finestra della pagina sotto. La finestra di prova è stretta
 * (la forma del telefono, che nasconde il foglio del risultato finché non è aperto): `data-aperta` lo apre, e i fogli veri fanno il resto.
 */
const COMPUTER = `
	<div class="conversazione__testa" style="position:fixed;left:0;top:48px;width:200px;height:44px"></div>
	<section class="anteprima" data-aperta style="position:fixed;left:220px;right:10px;top:48px;bottom:0">
		<div class="anteprima__testa" style="height:40px"></div>
		<div class="anteprima__finestra" style="position:absolute;left:0;right:0;top:56px;bottom:0"></div>
	</section>`;

test('con il risultato in vista parte dentro la finestra della pagina: il suo bordo in alto e a destra', () => {
	costruisci(COMPUTER);
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(true);
	const f = scena.querySelector('.anteprima__finestra')!.getBoundingClientRect();
	expect(quanto('--avvisi-da')).toBe(Math.round(f.top));
	expect(quanto('--avvisi-destra')).toBe(Math.round(largo() - f.right));
	expect(quanto('--avvisi-sinistra')).toBe(Math.round(f.left));
});

test('senza la finestra della pagina (un’altra vista) parte sotto la testata del risultato', () => {
	costruisci(COMPUTER.replace(/<div class="anteprima__finestra"[^>]*><\/div>/, ''));
	postoDegliAvvisi();
	const t = scena.querySelector('.anteprima__testa')!.getBoundingClientRect();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(true);
	expect(quanto('--avvisi-da')).toBe(Math.round(t.bottom));
});

test('si misura senza lo spostamento dell’arrivo: il risultato che sale non sposta il posto', () => {
	costruisci(COMPUTER);
	postoDegliAvvisi();
	const fermo = quanto('--avvisi-da');
	scena.querySelector<HTMLElement>('.anteprima')!.style.transform = 'translateY(30px)';
	postoDegliAvvisi();
	expect(quanto('--avvisi-da')).toBe(fermo);
});

test('con «Progetti e chat» aperto il posto è quello di sempre (in basso, lo dice il foglio)', () => {
	costruisci(COMPUTER + '<aside class="elenco"></aside>');
	radice.setAttribute('data-avvisi-sotto', '');
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(false);
});

test('col risultato nascosto, al computer, il posto è quello di sempre', () => {
	costruisci(COMPUTER);
	scena.querySelector<HTMLElement>('.anteprima')!.style.display = 'none';
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(false);
	// e con l'attributo `hidden`
	scena.querySelector<HTMLElement>('.anteprima')!.style.display = '';
	scena.querySelector('.anteprima')!.setAttribute('hidden', '');
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(false);
});

test('al telefono col foglio chiuso (la testata del risultato non si vede) sta sotto la testata della chat', () => {
	costruisci(COMPUTER);
	radice.setAttribute('data-stretta', '');
	scena.querySelector<HTMLElement>('.anteprima')!.style.visibility = 'hidden';
	postoDegliAvvisi();
	const chat = scena.querySelector('.conversazione__testa')!.getBoundingClientRect();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(true);
	expect(quanto('--avvisi-da')).toBe(Math.round(chat.bottom));
	expect(quanto('--avvisi-sinistra')).toBe(Math.round(chat.left));
	expect(quanto('--avvisi-destra')).toBe(Math.round(largo() - chat.right));
});

test('senza risultato in vista e non nella forma stretta il posto è quello di sempre', () => {
	costruisci(COMPUTER);
	scena.querySelector<HTMLElement>('.anteprima')!.style.visibility = 'hidden';
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(false);
});

test('col foglio aperto, al telefono, il posto è dentro la pagina e anche a sinistra', () => {
	costruisci(COMPUTER);
	radice.setAttribute('data-stretta', '');
	postoDegliAvvisi();
	const f = scena.querySelector('.anteprima__finestra')!.getBoundingClientRect();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(true);
	expect(quanto('--avvisi-sinistra')).toBe(Math.round(f.left));
	expect(quanto('--avvisi-da')).toBe(Math.round(f.top));
});

test('un posto oltre metà altezza della finestra non vale: il posto di sempre', () => {
	costruisci(
		COMPUTER.replace('top:48px;bottom:0', 'top:600px;bottom:0').replace('top:56px', 'top:700px')
	);
	postoDegliAvvisi();
	expect(radice.hasAttribute('data-avvisi-sotto')).toBe(false);
});
