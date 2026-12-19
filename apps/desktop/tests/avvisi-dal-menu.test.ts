// Gli avvisi che nascono dal gesto di un menu (#432, giudizio dell'app, B1 e M2; `percorso-v1.8.33`: «Apri nel browser» di `app.js`): l'avviso
// entra quando il menu ha finito di uscire (`--t-uscita`), mai insieme (prima per ~115 ms si leggevano due scritte una sull'altra); è una regola
// di ogni menu e di ogni avviso, non di un comando solo. Gli avvisi in cima scendono dall'alto, quelli in basso salgono (`data-verso` del disegno).
// Scelta una voce, il fuoco torna al comando che aveva aperto il menu, col mouse come con la tastiera (`chiudiMenu()` del disegno).
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { tick } from 'svelte';
import { cleanup, render } from 'vitest-browser-svelte';
import Scena from './aiuti/MenuEAvvisi.svelte';
import Avvisi from '../src/lib/interfaccia/avvisi/Avvisi.svelte';
import { avvisa, avvisi } from '../src/lib/avvisi.svelte';
import { durata } from '../src/lib/aspetto/movimento';

const radice = document.documentElement;
let movimento: string | null = null;
beforeEach(() => {
	// il movimento pieno: la prova guarda ciò che si vede mentre si muove
	movimento = radice.getAttribute('data-movimento');
	radice.removeAttribute('data-movimento');
});
afterEach(() => {
	if (movimento !== null) radice.setAttribute('data-movimento', movimento);
	// prima si smonta la scena, poi si svuota la coda: nessun avviso esce, e nessuna uscita resta in corso per la prova dopo (un avviso che nasce
	// mentre un altro esce aspetta, `aspettaChiEsce`)
	cleanup();
	avvisi.splice(0);
	radice.querySelectorAll('.elenco').forEach((e) => e.remove());
});

/** Opacità come si vede: il prodotto di quelle di tutti gli antenati; 0 se non c'è o non si vede. */
function opacita(el: Element | null | undefined): number {
	if (!el || el.getBoundingClientRect().width === 0) return 0;
	let o = 1;
	for (let n: Element | null = el; n; n = n.parentElement) o *= +getComputedStyle(n).opacity;
	return +o.toFixed(3);
}
const spostaY = (el: Element): number => {
	const t = getComputedStyle(el).transform;
	return t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0;
};

interface Fotogramma {
	t: number;
	menu: number;
	avviso: number;
	y: number;
	/** C'è un avviso nel documento (anche se ancora trasparente). */
	nodo: boolean;
	menuNelDocumento: boolean;
}
/**
 * Un fotogramma per volta, dal gesto in poi, finché `basta` non dice di fermarsi o passano `max` millisecondi. La fine dipende da ciò che si è
 * visto e non da un tempo fisso: a macchina carica (il giro intero di vitest, con una decina di file insieme) i fotogrammi si diradano e ogni
 * movimento dura di più, ma l'ordine delle cose, che è ciò che si prova, resta lo stesso.
 */
function guarda(
	basta: (righe: Fotogramma[]) => boolean,
	max = 6000
): { fine: Promise<Fotogramma[]>; parte: () => void } {
	const righe: Fotogramma[] = [];
	let t0 = 0;
	let acceso = false;
	let fine!: (r: Fotogramma[]) => void;
	const promessa = new Promise<Fotogramma[]>((ok) => (fine = ok));
	const f = (): void => {
		if (acceso) {
			const a = document.querySelector('.avviso');
			const m = document.querySelector('.menu');
			righe.push({
				t: Math.round(performance.now() - t0),
				menu: opacita(m),
				avviso: opacita(a),
				y: a ? +spostaY(a).toFixed(2) : 0,
				nodo: !!a,
				menuNelDocumento: !!m
			});
		}
		if (!acceso || (!basta(righe) && performance.now() - t0 < max)) requestAnimationFrame(f);
		else fine(righe);
	};
	requestAnimationFrame(f);
	return {
		fine: promessa,
		parte: () => {
			t0 = performance.now();
			acceso = true;
		}
	};
}
/** L'avviso è arrivato del tutto e il menu se n'è andato. */
const finito = (r: Fotogramma[]): boolean =>
	r.some((x) => x.avviso > 0.95) && r.at(-1)!.menu === 0 && r.length > 3;

for (const [voce, descrizione] of [
	['[data-dopo-la-chiusura]', 'chiude il menu e poi lo dice'],
	['[data-prima-della-chiusura]', 'lo dice e poi chiude il menu (nello stesso gesto)']
] as const)
	test(`l’avviso nato da una voce che ${descrizione} entra dopo l’uscita del menu: mai le due scritte insieme`, async () => {
		await render(Scena);
		await expect.poll(() => document.querySelector('.menu') !== null).toBe(true);
		await new Promise((r) => setTimeout(r, 700)); // il menu ha finito di entrare
		const uscita = durata('--t-uscita');
		expect(uscita, 'il tempo viene dal token').toBe(300);
		const v = guarda(finito);
		v.parte();
		await userEvent.click(document.querySelector<HTMLElement>(voce)!);
		const f = await v.fine;
		const insieme = f.filter((r) => r.menu > 0.3 && r.avviso > 0.3);
		expect(insieme, 'fotogrammi con il menu e l’avviso sopra il 30%').toEqual([]);
		const compare = f.find((r) => r.avviso > 0.05)!;
		const menuVia = f.find((r) => r.menu < 0.05)!;
		expect(compare, 'l’avviso compare').toBeTruthy();
		// non prima che il menu abbia finito (un fotogramma di tolleranza), e subito dopo, non molto più tardi; dal gesto, non prima del tempo di uscita
		expect(compare.t, 'quando compare l’avviso').toBeGreaterThanOrEqual(menuVia.t - 20);
		expect(compare.t - menuVia.t, 'quanto dopo il menu').toBeLessThan(300);
		expect(compare.t, 'quando compare l’avviso, dal gesto').toBeGreaterThanOrEqual(uscita - 40);
		// niente nel documento prima del tempo: l’avviso non c’è ancora (non solo trasparente)
		expect(
			f.filter((r) => r.nodo && r.menuNelDocumento && r.menu > 0.3),
			'un avviso già nel documento mentre il menu è ancora leggibile'
		).toEqual([]);
	});

test('con meno movimento è lo stesso: l’avviso entra dopo il menu, solo dissolvendo (nessuno spostamento)', async () => {
	radice.setAttribute('data-movimento', 'ridotto');
	await render(Scena);
	await expect.poll(() => document.querySelector('.menu') !== null).toBe(true);
	await new Promise((r) => setTimeout(r, 500));
	const v = guarda(finito);
	v.parte();
	await userEvent.click(document.querySelector<HTMLElement>('[data-dopo-la-chiusura]')!);
	const f = await v.fine;
	expect(f.filter((r) => r.menu > 0.3 && r.avviso > 0.3)).toEqual([]);
	const compare = f.find((r) => r.avviso > 0.05)!;
	const menuVia = f.find((r) => r.menu < 0.05)!;
	expect(compare, 'l’avviso compare').toBeTruthy();
	expect(compare.t, 'dopo il menu').toBeGreaterThanOrEqual(menuVia.t - 20);
	expect(
		f.filter((r) => r.y !== 0),
		'nessuno spostamento'
	).toEqual([]);
});

test('la regola vale per ogni avviso, anche se nasce un po’ dopo la chiusura del menu: aspetta solo quello che manca', async () => {
	await render(Scena);
	await expect.poll(() => document.querySelector('.menu') !== null).toBe(true);
	await new Promise((r) => setTimeout(r, 700));
	const v = guarda(finito);
	v.parte();
	await userEvent.click(document.querySelector<HTMLElement>('[data-piu-tardi]')!);
	const f = await v.fine;
	expect(f.filter((r) => r.menu > 0.3 && r.avviso > 0.3)).toEqual([]);
	const compare = f.find((r) => r.avviso > 0.05)!;
	const menuVia = f.find((r) => r.menu < 0.05)!;
	// nasce a 40 ms dal gesto: parte quando il menu ha finito (300 ms), non 300 ms dopo la sua nascita
	expect(compare.t - menuVia.t, 'quanto dopo il menu').toBeLessThan(300);
});

test('un avviso che non nasce da un menu entra subito, senza aspettare', async () => {
	await render(Avvisi);
	avvisa('Copiato', 'Il percorso è negli appunti.');
	// senza fotogrammi di mezzo: dopo un attimo il nodo c'è, non aspetta niente
	await tick();
	await tick();
	expect(document.querySelector('.avviso'), 'l’avviso è già nel documento').not.toBeNull();
	await expect.poll(() => opacita(document.querySelector('.avviso'))).toBeGreaterThan(0.95);
});

test('con la scheda in secondo piano non si aspetta il menu: nessuno guarda, e i timer là si fermano per secondi', async () => {
	await render(Scena);
	await expect.poll(() => document.querySelector('.menu') !== null).toBe(true);
	await new Promise((r) => setTimeout(r, 700));
	Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
	try {
		document.querySelector<HTMLElement>('[data-dopo-la-chiusura]')!.click();
		await tick();
		await tick();
		expect(document.querySelector('.menu'), 'il menu sta uscendo').not.toBeNull();
		expect(document.querySelector('.avviso'), 'l’avviso c’è già').not.toBeNull();
	} finally {
		// il valore vero (della pagina) torna a vedersi senza il nostro
		Reflect.deleteProperty(document, 'hidden');
	}
});

test('un avviso nato mentre il menu esce non c’è nel documento finché il menu non ha finito, e il suo tempo parte allora', async () => {
	await render(Scena);
	await expect.poll(() => document.querySelector('.menu') !== null).toBe(true);
	await new Promise((r) => setTimeout(r, 700));
	radice.style.setProperty('--t-avviso', '900ms');
	try {
		// il gesto dentro la pagina, e subito dopo (soltanto microattività, nessun orologio di mezzo) si guarda: il menu esce, l'avviso non c'è
		const gesto = performance.now();
		document.querySelector<HTMLElement>('[data-dopo-la-chiusura]')!.click();
		await tick();
		await tick();
		expect(document.querySelector('.menu'), 'il menu sta uscendo').not.toBeNull();
		expect(document.querySelector('.avviso'), 'l’avviso non c’è ancora').toBeNull();
		await expect.poll(() => document.querySelector('.avviso') !== null).toBe(true);
		const nato = performance.now();
		expect(nato - gesto, 'nasce quando il menu ha finito').toBeGreaterThan(250);
		// resta --t-avviso da quando compare, non da quando è stato chiesto
		await expect
			.poll(() => document.querySelector('.avviso') === null, { timeout: 5000 })
			.toBe(true);
		expect(performance.now() - nato, 'quanto resta').toBeGreaterThan(800);
	} finally {
		radice.style.removeProperty('--t-avviso');
	}
});

test('gli avvisi in cima scendono dall’alto; quelli in basso (con «Progetti e chat» aperto) salgono dal basso', async () => {
	await render(Avvisi);
	let v = guarda((r) => r.some((x) => x.avviso > 0.95));
	v.parte();
	avvisa('In cima');
	let f = await v.fine;
	const dallAlto = f.find((r) => r.avviso > 0 && r.avviso < 0.5)!;
	expect(dallAlto.y, 'sopra il suo posto: scende').toBeLessThan(0);
	await expect
		.poll(() => spostaY(document.querySelector('.avviso')!), { message: 'arriva al suo posto' })
		.toBe(0);
	avvisi.splice(0);
	await expect.poll(() => document.querySelector('.avviso')).toBeNull();

	// con l'elenco aperto l'avviso sta in basso (il foglio lo dice) e sale
	const elenco = document.createElement('div');
	elenco.className = 'elenco';
	document.body.append(elenco);
	await render(Avvisi, { elencoAperto: true });
	v = guarda((r) => r.some((x) => x.avviso > 0.95));
	v.parte();
	avvisa('In basso');
	f = await v.fine;
	const dalBasso = f.find((r) => r.avviso > 0 && r.avviso < 0.5)!;
	expect(
		document.querySelector('.avviso')!.getBoundingClientRect().top,
		'sta nella metà bassa'
	).toBeGreaterThan(innerHeight / 2);
	expect(dalBasso.y, 'sotto il suo posto: sale').toBeGreaterThan(0);
});

test('l’avviso porta il titolo e il testo nello stesso blocco: lo spazio fra le due righe non c’è (103 px come nel disegno, non 116)', async () => {
	await render(Avvisi);
	avvisa('Ho chiesto al browser di aprirlo', 'http://127.0.0.1:5173/', {
		azione: { nome: 'Copia l’indirizzo', fa: () => {} }
	});
	await expect.poll(() => document.querySelector('.avviso') !== null).toBe(true);
	const a = document.querySelector<HTMLElement>('.avviso')!;
	const titolo = a.querySelector('.avviso__titolo')!;
	const testo = a.querySelector('.avviso__testo')!;
	expect(titolo.parentElement, 'titolo e testo insieme').toBe(testo.parentElement);
	expect(titolo.parentElement, 'in un blocco, non figli dell’avviso').not.toBe(a);
	const gap = testo.getBoundingClientRect().top - titolo.getBoundingClientRect().bottom;
	expect(Math.abs(gap), 'spazio fra titolo e testo').toBeLessThanOrEqual(1);
});

test('scelta una voce col mouse, il fuoco torna al comando che aveva aperto il menu (come con la tastiera)', async () => {
	await render(Scena);
	const ancora = document.querySelector<HTMLElement>('[data-ancora]')!;
	await expect.poll(() => document.querySelector('.menu') !== null).toBe(true);
	await expect
		.poll(() => document.querySelector('.menu')!.contains(document.activeElement))
		.toBe(true);
	await userEvent.click(document.querySelector<HTMLElement>('[data-dopo-la-chiusura]')!);
	await expect.poll(() => document.querySelector('.menu')).toBeNull();
	expect(document.activeElement, 'il fuoco sul comando').toBe(ancora);
	// anche a menu chiuso da dentro e con l’avviso arrivato dopo: non è finito sul corpo né nell’avviso
	await expect.poll(() => document.querySelector('.avviso') !== null).toBe(true);
	expect(document.activeElement).toBe(ancora);
});

test('il clic fuori dal menu lo chiude senza rubare il fuoco a ciò che si è scelto; Esc lo riporta al comando', async () => {
	await render(Scena);
	const ancora = document.querySelector<HTMLElement>('[data-ancora]')!;
	const altro = document.querySelector<HTMLElement>('[data-altro]')!;
	await expect.poll(() => document.querySelector('.menu') !== null).toBe(true);
	await page.getByRole('button', { name: 'Un altro comando' }).click();
	await expect.poll(() => document.querySelector('.menu')).toBeNull();
	expect(document.activeElement, 'il fuoco resta dove la persona ha cliccato').toBe(altro);
	// riaperto e chiuso con Esc: il fuoco sul comando
	ancora.click();
	await expect.poll(() => document.querySelector('.menu') !== null).toBe(true);
	await userEvent.keyboard('{Escape}');
	await expect.poll(() => document.querySelector('.menu')).toBeNull();
	expect(document.activeElement).toBe(ancora);
});
