// Dove parte la pila degli avvisi (#432, `aspetto/avviso.ts`, `percorso-v1.8.33`: `sottoLaTesta` di `cartella.js`): con il risultato in vista dentro la finestra della
// pagina (non copre la testata del risultato); senza la finestra sotto la testata; al telefono col foglio chiuso sotto la testata della chat;
// con «Progetti e chat» aperto, o senza risultato in vista al computer, il posto di sempre. Qui si prova la misura su una scena costruita a
// mano; il posto vero sulla pagina vera, ai quattro formati e nei due temi, è in `e2e/aspetto/avvisi-posto.spec.ts`.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { postoDegliAvvisi } from '../src/lib/aspetto/avviso';
import { durata } from '../src/lib/aspetto/movimento';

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
	radice.removeAttribute('data-avvisi-in-basso');
	radice.removeAttribute('data-stretta');
	for (const p of [
		'--avvisi-da',
		'--avvisi-fondo',
		'--avvisi-sinistra',
		'--avvisi-destra',
		'--avvisi-largo-max'
	])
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

// ---------- #436 (`percorso-v1.8.35`): in basso sopra il campo (punto 5, M3) e larga come al computer al tablet (punto 8, M6) ----------

/**
 * La forma stretta senza il risultato in vista: la testata della chat in alto, il campo più giù (a `campo` px dalla cima), e una pila con un avviso
 * alto `alto`. È la casa al telefono; col testo al 175-200% la pila non sta fra la testata e il campo.
 */
/** Il movimento pieno (di serie le prove hanno meno movimento: lì un posto che cambia con delle carte in vista cambia dentro una sfumatura, un po' dopo). */
async function conMovimentoPieno(prova: () => void | Promise<void>): Promise<void> {
	const m = radice.getAttribute('data-movimento');
	radice.removeAttribute('data-movimento');
	try {
		await prova();
	} finally {
		if (m !== null) radice.setAttribute('data-movimento', m);
	}
}
const STRETTA = (campo: number, alto: number, larghezza = 360, fermo = false) => `
	<div class="conversazione__testa" style="position:fixed;left:0;top:0;width:${larghezza}px;height:60px"></div>
	<form class="conversazione__campo" style="position:fixed;left:0;top:${campo}px;width:${larghezza}px;height:90px"></form>
	<section class="anteprima" hidden></section>
	<div class="avvisi"><div class="avviso"${fermo ? ' data-fermo' : ''} style="height:${alto}px">uno</div></div>`;

test('al telefono, se la pila sta fra la testata e il campo, sta sotto la testata (come prima)', () =>
	conMovimentoPieno(() => {
		radice.setAttribute('data-stretta', '');
		costruisci(STRETTA(600, 120));
		postoDegliAvvisi();
		expect(radice.hasAttribute('data-avvisi-sotto')).toBe(true);
		expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(false);
		expect(quanto('--avvisi-da')).toBe(60);
	}));

test('#436 M3: se la pila non sta fra la testata e il campo (il testo grande), sta in basso, sopra il campo, e un avviso che passa tiene la regola del disegno: non copre la testata, scorre dentro di sé', () =>
	conMovimentoPieno(() => {
		radice.setAttribute('data-stretta', '');
		costruisci(STRETTA(300, 280));
		postoDegliAvvisi();
		expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(true);
		expect(radice.hasAttribute('data-avvisi-sotto')).toBe(false);
		// il fondo della pila è la cima del campo (un passo sopra lo mette il foglio): `--avvisi-fondo` è quanto il campo è alto dal fondo della finestra
		expect(quanto('--avvisi-fondo')).toBe(Math.round(innerHeight - 300));
		// lo spazio che ha comincia dove finisce la testata: mai sopra la testata
		expect(quanto('--avvisi-da')).toBe(60);
		expect(quanto('--avvisi-sinistra')).toBe(0);
		expect(quanto('--avvisi-destra')).toBe(Math.round(largo() - 360));
	}));

test('#436 B-app1: un avviso fermo che non sta intero fra la testata e il campo (216 px di spazio, 280 di carta) non si schiaccia: parte dalla cima della finestra e sale sopra la testata', () =>
	conMovimentoPieno(() => {
		radice.setAttribute('data-stretta', '');
		costruisci(STRETTA(300, 280, 360, true));
		postoDegliAvvisi();
		expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(true);
		expect(quanto('--avvisi-fondo')).toBe(Math.round(innerHeight - 300));
		// la regola del disegno lo stringeva a 48 px (216 − 24 = 192 di tetto, 14 a 360×640 al 200%): qui lo spazio comincia dalla cima della finestra
		expect(quanto('--avvisi-da')).toBe(0);
	}));

test('#436 B-app1: un avviso fermo che sta intero fra la testata e il campo resta sotto la testata', () =>
	conMovimentoPieno(() => {
		radice.setAttribute('data-stretta', '');
		costruisci(STRETTA(300, 214, 360, true));
		postoDegliAvvisi();
		expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(true);
		expect(quanto('--avvisi-da')).toBe(60);
	}));

test('#436 M3: se la pila sta intera fra la testata e il campo ma non sotto la testata con il suo passo, sta in basso e non copre la testata', () =>
	conMovimentoPieno(() => {
		radice.setAttribute('data-stretta', '');
		// 216 px di spazio fra la testata (60) e il campo (300), meno i due passi di 12: la carta da 214 ci sta, ma non con il passo di 16 sotto la testata
		costruisci(STRETTA(300, 214));
		postoDegliAvvisi();
		expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(true);
		expect(quanto('--avvisi-da')).toBe(60);
	}));

test('#436 M3: se la testata non si vede (scorre via col corpo) la pila sta in basso, e lo spazio che ha non ha un tetto', () =>
	conMovimentoPieno(() => {
		radice.setAttribute('data-stretta', '');
		costruisci(
			STRETTA(300, 280).replace(
				'top:0;width:360px;height:60px',
				'top:-80px;width:360px;height:60px'
			)
		);
		postoDegliAvvisi();
		expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(true);
		expect(quanto('--avvisi-da')).toBe(0);
	}));

test('#436 M3: tornando a starci, la pila torna sotto la testata (il lato si decide a ogni misura), dentro una sfumatura perché cambia lato', () =>
	conMovimentoPieno(async () => {
		radice.setAttribute('data-stretta', '');
		costruisci(STRETTA(300, 280));
		postoDegliAvvisi();
		expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(true);
		scena.querySelector<HTMLElement>('.avviso')!.style.height = '100px';
		postoDegliAvvisi();
		// cambia lato con una carta in vista: la carta sfuma via, cambia posto mentre non si vede e torna (punto 2); fino ad allora sta dov'era
		expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(true);
		await new Promise((r) => setTimeout(r, durata('--t-dissolvenza') + 100));
		expect(radice.hasAttribute('data-avvisi-sotto')).toBe(true);
		expect(radice.hasAttribute('data-avvisi-in-basso')).toBe(false);
	}));

test('#436 M6: al tablet l’avviso è largo come al computer (non una fascia di 712 px); al telefono resta largo quanto il suo posto', () =>
	conMovimentoPieno(() => {
		radice.setAttribute('data-stretta', '');
		costruisci(STRETTA(600, 120, 768));
		postoDegliAvvisi();
		expect(radice.style.getPropertyValue('--avvisi-largo-max')).toBe('var(--scheda-larghezza)');
		costruisci(STRETTA(600, 120, 390));
		postoDegliAvvisi();
		expect(radice.style.getPropertyValue('--avvisi-largo-max')).toBe('none');
		// e senza posto da misurare (il computer, «Progetti e chat» aperto) non resta quello di prima
		costruisci(COMPUTER + '<aside class="elenco"></aside>');
		postoDegliAvvisi();
		expect(radice.style.getPropertyValue('--avvisi-largo-max')).toBe('none');
	}));
