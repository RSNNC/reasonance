import { test, expect, beforeEach, afterEach } from 'vitest';
import {
	bezier,
	curva,
	curvaDa,
	durata,
	inMillisecondi,
	ridotto,
	scorriDaDovEra,
	spostamento
} from '../src/lib/aspetto/movimento';
import { entra, esce } from '../src/lib/aspetto/transizioni';

// Il movimento e le transizioni del design system (porting, passo 1): i tempi e le curve si leggono dai token quando
// servono, e con meno movimento (o la modalità tranquilla) diventano dissolvenze brevi senza spostamento. Le prove
// girano di serie con meno movimento (tests/setup.ts); qui lo si toglie e lo si rimette.

const r = document.documentElement;
const ATTRIBUTI = ['data-movimento', 'data-tranquilla'];
let prima: Record<string, string | null> = {};
beforeEach(() => {
	prima = Object.fromEntries(ATTRIBUTI.map((a) => [a, r.getAttribute(a)]));
	for (const a of ATTRIBUTI) r.removeAttribute(a);
});
afterEach(() => {
	for (const [a, v] of Object.entries(prima))
		if (v === null) r.removeAttribute(a);
		else r.setAttribute(a, v);
});

test('le durate dei token in millisecondi, con il movimento pieno', () => {
	expect(inMillisecondi('150ms')).toBe(150);
	expect(inMillisecondi('0.3s')).toBe(300);
	expect(inMillisecondi('boh')).toBe(0);
	expect(durata('--t-rapido')).toBe(150);
	expect(durata('--t-entrata')).toBe(500);
	expect(durata('--t-lungo')).toBe(760);
	expect(durata('--t-scatto')).toBe(60);
	expect(durata('--non-esiste')).toBe(0);
	expect(spostamento('--spostamento-entrata')).toBeCloseTo(
		0.5 * parseFloat(getComputedStyle(r).fontSize)
	);
	expect(ridotto()).toBe(false);
});

test('meno movimento (Impostazioni) e la modalità tranquilla: tempi brevi, niente spostamento, il respiro fermo', () => {
	for (const [a, v] of [
		['data-movimento', 'ridotto'],
		['data-tranquilla', '']
	] as const) {
		r.setAttribute(a, v);
		expect(ridotto()).toBe(true);
		expect(durata('--t-entrata')).toBe(200);
		expect(durata('--t-lungo')).toBe(300);
		expect(durata('--t-scatto')).toBe(0);
		expect(durata('--t-respiro')).toBe(0);
		expect(spostamento('--spostamento-entrata')).toBe(0);
		r.removeAttribute(a);
	}
	// gli attributi di prima (data-motion, data-calm) sono usciti al passo 6: non valgono più
	r.setAttribute('data-motion', 'reduce');
	r.setAttribute('data-calm', 'on');
	expect(ridotto()).toBe(false);
	r.removeAttribute('data-motion');
	r.removeAttribute('data-calm');
});

test('le curve: cubic-bezier come i browser, le parole chiave, lineare se non si capisce', () => {
	const lineare = bezier(0, 0, 1, 1);
	for (const t of [0, 0.25, 0.5, 0.9, 1]) expect(lineare(t)).toBeCloseTo(t, 5);
	// ease-in-out è simmetrica: a metà tempo, metà strada
	expect(curvaDa('ease-in-out')(0.5)).toBeCloseTo(0.5, 5);
	// la curva d'entrata (0.22, 1, 0.36, 1) corre subito: a un quarto del tempo è già oltre metà strada
	expect(curva('--curva-entrata')(0.25)).toBeGreaterThan(0.6);
	expect(curvaDa('ease')(0)).toBe(0);
	expect(curvaDa('ease')(1)).toBe(1);
	expect(curvaDa('steps(4)')(0.3)).toBe(0.3);
	// sempre crescente, fra 0 e 1
	const c = curva('--curva-standard');
	let ultimo = 0;
	for (let i = 1; i <= 20; i++) {
		const v = c(i / 20);
		expect(v).toBeGreaterThanOrEqual(ultimo);
		ultimo = v;
	}
	expect(ultimo).toBeCloseTo(1, 5);
});

test('entra: sale di poco e sfuma, coi tempi dei token; lo sfalsamento è in scatti', () => {
	const nodo = document.createElement('div');
	document.body.append(nodo);
	const t = entra(nodo, { ritardo: 2 });
	expect(t.duration).toBe(500);
	expect(t.delay).toBe(120);
	expect(t.css!(0, 1)).toMatch(/opacity: 0;.*translateY\(\d+(\.\d+)?px\)/);
	expect(t.css!(1, 0)).toBe('opacity: 1;');
	nodo.remove();
});

test('entra e esce con meno movimento: dissolvenze brevi, senza spostamento', () => {
	r.setAttribute('data-movimento', 'ridotto');
	const nodo = document.createElement('div');
	document.body.append(nodo);
	const t = entra(nodo, { ritardo: 3 });
	expect(t.duration).toBe(400); // la dissolvenza resta, lo spostamento è zero
	expect(t.delay).toBe(0);
	expect(t.css!(0.5, 0.5)).not.toMatch(/translate/);
	const u = esce(nodo);
	expect(u.duration).toBe(300);
	expect(u.css!(0.5, 0.5)).toBe('opacity: 0.5;');
	nodo.remove();
});

test('esce: sfuma con passo costante e scende di un soffio', () => {
	const nodo = document.createElement('div');
	document.body.append(nodo);
	const u = esce(nodo);
	expect(u.duration).toBe(300);
	expect(u.css!(1, 0)).toBe('opacity: 1;');
	expect(u.css!(0.5, 0.5)).toMatch(/^opacity: 0\.5; transform: translateY\(\d+(\.\d+)?px\);$/);
	nodo.remove();
});

test('scorriDaDovEra: scorre da dov’era col movimento pieno, si sposta e basta con meno movimento', () => {
	const nodo = document.createElement('div');
	nodo.style.cssText = 'position: absolute; left: 100px; top: 0; width: 10px; height: 10px';
	document.body.append(nodo);
	const prima = new DOMRect(40, 0, 10, 10);
	const a = scorriDaDovEra(nodo, prima);
	expect(a).not.toBeNull();
	expect((a!.effect as KeyframeEffect).getTiming().duration).toBe(300);
	a!.cancel();
	// nessuno spostamento: niente animazione
	expect(scorriDaDovEra(nodo, nodo.getBoundingClientRect())).toBeNull();
	r.setAttribute('data-movimento', 'ridotto');
	expect(scorriDaDovEra(nodo, prima)).toBeNull();
	nodo.remove();
});
