// Quanto resta un avviso (#432, `aspetto/avviso.ts`, `percorso-v1.8.33`: `aTempo` di `cartella.js`): resta `--t-avviso`; si ferma solo se il puntatore
// SI MUOVE sopra di lui o il fuoco ci entra (non perché il puntatore c'era già: «Apri nel browser» da un menu lasciava l'avviso sotto il
// puntatore fermo, e l'avviso restava finché il puntatore non si spostava); il tocco non lo ferma; riparte con ciò che restava, mai meno di
// `--t-avviso-ripresa`; lo stesso avviso aggiornato riparte da capo; l'avviso fermo non ha tempo. I tempi si leggono dai token: la prova li
// accorcia sulla radice, la regola è la stessa.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Avvisi from '../src/lib/interfaccia/avvisi/Avvisi.svelte';
import { avvisa, avvisi } from '../src/lib/avvisi.svelte';

const radice = document.documentElement;
beforeEach(() => {
	radice.style.setProperty('--t-avviso', '700ms');
	radice.style.setProperty('--t-avviso-ripresa', '400ms');
});
afterEach(() => {
	avvisi.splice(0);
	radice.style.removeProperty('--t-avviso');
	radice.style.removeProperty('--t-avviso-ripresa');
});

const attendi = (ms: number) => new Promise((r) => setTimeout(r, ms));
const avviso = (titolo: string) =>
	[...document.querySelectorAll<HTMLElement>('.avviso')].find(
		(a) => a.querySelector('.avviso__titolo')?.textContent === titolo
	);
const c = (el: Element) => {
	const r = el.getBoundingClientRect();
	return { clientX: r.left + 20, clientY: r.top + 12 };
};
/** Un evento del puntatore, come lo manda il browser. */
const evento = (
	el: Element,
	tipo: string,
	dove: { clientX: number; clientY: number },
	pointerType = 'mouse'
) =>
	el.dispatchEvent(
		new PointerEvent(tipo, {
			bubbles: tipo !== 'pointerleave',
			pointerType,
			...dove
		})
	);

test('senza nessuno sopra, l’avviso va via dopo --t-avviso', async () => {
	await render(Avvisi);
	avvisa('Passa da solo');
	await expect.poll(() => !!avviso('Passa da solo')).toBe(true);
	const a = avviso('Passa da solo')!;
	expect(a.hasAttribute('data-in-pausa')).toBe(false);
	await attendi(300);
	expect(avviso('Passa da solo'), 'dopo 300 ms c’è ancora').toBeTruthy();
	await expect.poll(() => avvisi.length, { timeout: 2500 }).toBe(0);
});

test('un puntatore che c’era già e non si muove non lo ferma (Apri nel browser: l’avviso nasce sotto il puntatore)', async () => {
	await render(Avvisi);
	// il puntatore era già lì: il documento lo sa (l'ultimo punto), l'avviso nasce sotto
	const lì = { clientX: 700, clientY: 300 };
	document.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', ...lì }));
	avvisa('Sotto un puntatore fermo');
	await expect.poll(() => !!avviso('Sotto un puntatore fermo')).toBe(true);
	const a = avviso('Sotto un puntatore fermo')!;
	// il browser ripete il punto quando l'avviso compare sotto: non è un movimento
	evento(a, 'pointermove', lì);
	evento(a, 'pointermove', lì);
	expect(a.hasAttribute('data-in-pausa'), 'lo stesso punto non ferma').toBe(false);
	await expect.poll(() => avvisi.length, { timeout: 2500 }).toBe(0);
});

test('se il puntatore si muove sopra l’avviso, lui resta; quando va via parte con ciò che restava, mai meno di --t-avviso-ripresa', async () => {
	await render(Avvisi);
	avvisa('Ci passo sopra');
	await expect.poll(() => !!avviso('Ci passo sopra')).toBe(true);
	const a = avviso('Ci passo sopra')!;
	const p = c(a);
	evento(a, 'pointermove', p); // il primo evento dice solo dov'è
	expect(a.hasAttribute('data-in-pausa')).toBe(false);
	await attendi(500); // restano ~200 ms
	evento(a, 'pointermove', { clientX: p.clientX + 15, clientY: p.clientY + 3 }); // si muove sul serio
	expect(a.hasAttribute('data-in-pausa'), 'ferma').toBe(true);
	await attendi(1200); // più di tutto il tempo: resta lì
	expect(avviso('Ci passo sopra'), 'fermo da più di --t-avviso, c’è ancora').toBeTruthy();
	const via = performance.now();
	evento(a, 'pointerleave', p);
	expect(a.hasAttribute('data-in-pausa'), 'riparte').toBe(false);
	await attendi(250);
	expect(avviso('Ci passo sopra'), 'restavano ~200 ms ma il minimo è 400').toBeTruthy();
	await expect.poll(() => avvisi.length, { timeout: 2500 }).toBe(0);
	expect(performance.now() - via).toBeGreaterThanOrEqual(380);
});

test('il tocco non lo ferma', async () => {
	await render(Avvisi);
	avvisa('Un tocco');
	await expect.poll(() => !!avviso('Un tocco')).toBe(true);
	const a = avviso('Un tocco')!;
	evento(a, 'pointermove', c(a), 'touch');
	evento(a, 'pointermove', { clientX: c(a).clientX + 30, clientY: c(a).clientY + 9 }, 'touch');
	expect(a.hasAttribute('data-in-pausa')).toBe(false);
	await expect.poll(() => avvisi.length, { timeout: 2500 }).toBe(0);
});

test('il fuoco dentro lo ferma, e col fuoco fuori riparte', async () => {
	await render(Avvisi);
	avvisa('Col fuoco', 'dettaglio', { azione: { nome: 'Fai', fa: () => {}, resta: true } });
	await expect.poll(() => !!avviso('Col fuoco')).toBe(true);
	const a = avviso('Col fuoco')!;
	a.querySelector<HTMLButtonElement>('.avviso__comandi button')!.focus();
	expect(a.hasAttribute('data-in-pausa')).toBe(true);
	await attendi(1000);
	expect(avviso('Col fuoco'), 'col fuoco dentro resta').toBeTruthy();
	(document.activeElement as HTMLElement).blur();
	expect(a.hasAttribute('data-in-pausa')).toBe(false);
	await expect.poll(() => avvisi.length, { timeout: 2500 }).toBe(0);
});

test('col fuoco dentro e il puntatore che esce, resta: ripartono solo quando non c’è più nessuna delle due ragioni', async () => {
	await render(Avvisi);
	avvisa('Due ragioni', 'dettaglio', { azione: { nome: 'Fai', fa: () => {}, resta: true } });
	await expect.poll(() => !!avviso('Due ragioni')).toBe(true);
	const a = avviso('Due ragioni')!;
	const p = c(a);
	evento(a, 'pointermove', p);
	evento(a, 'pointermove', { clientX: p.clientX + 10, clientY: p.clientY + 4 });
	a.querySelector<HTMLButtonElement>('.avviso__comandi button')!.focus();
	evento(a, 'pointerleave', p); // il puntatore se ne va, il fuoco no
	expect(a.hasAttribute('data-in-pausa')).toBe(true);
	await attendi(1000);
	expect(avviso('Due ragioni')).toBeTruthy();
	(document.activeElement as HTMLElement).blur();
	await expect.poll(() => avvisi.length, { timeout: 2500 }).toBe(0);
});

test('lo stesso titolo aggiornato riparte da capo', async () => {
	await render(Avvisi);
	avvisa('Si aggiorna', 'uno');
	await expect.poll(() => !!avviso('Si aggiorna')).toBe(true);
	await attendi(450); // restano ~250 ms
	avvisa('Si aggiorna', 'due');
	await attendi(450); // senza l'aggiornamento sarebbe già andato via
	expect(avviso('Si aggiorna'), 'ripartito da capo').toBeTruthy();
	await expect.poll(() => avvisi.length, { timeout: 2500 }).toBe(0);
});

test('l’avviso fermo non ha tempo; un tempo chiesto da chi lo manda vale più di quello di serie', async () => {
	await render(Avvisi);
	avvisa('Resta', undefined, { fermo: true });
	avvisa('Breve', undefined, { dura: 150 });
	await expect.poll(() => !!avviso('Resta') && !!avviso('Breve')).toBe(true);
	await expect.poll(() => !!avviso('Breve'), { timeout: 1500 }).toBe(false);
	await attendi(1000);
	expect(avviso('Resta'), 'l’avviso fermo resta').toBeTruthy();
});
