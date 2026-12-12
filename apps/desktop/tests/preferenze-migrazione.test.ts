import { test, expect, beforeEach, afterEach } from 'vitest';
import appHtml from '../src/app.html?raw';
import token from '../src/lib/aspetto/token.css?raw';
import {
	initPreferenze,
	setCalm,
	setContrast,
	setMotion,
	setPreference
} from '../src/lib/aspetto/preferenze';
import { applyFontSize, FONT_VALUES, MISURA_DEL_DISEGNO } from '../src/lib/preferences.svelte';

/**
 * Le scelte di chi usa già l'app non si perdono (porting, PIANO §2.3): le chiavi di `localStorage` restano le stesse,
 * cambia che cosa si scrive su `<html>`: gli attributi del disegno (`token.css`). Gli attributi di prima (`data-theme`,
 * `data-motion`, `data-contrast`, `data-calm`, lo stile della misura) sono usciti al passo 6 e non si scrivono più. Qui:
 * lo script di `app.html`, quello che gira prima del primo disegno, letto così com'è; e le funzioni che scrivono gli
 * stessi attributi quando la persona cambia scelta.
 */

const ATTRIBUTI = [
	'data-tema',
	'data-movimento',
	'data-contrasto',
	'data-tranquilla',
	'data-misura'
];
/** Gli attributi di prima: nessuno li scrive più (passo 6). */
const DI_PRIMA = ['data-theme', 'data-motion', 'data-contrast', 'data-calm'];
const CHIAVI = [
	'reasonance-theme',
	'reasonance-motion',
	'reasonance-contrast',
	'reasonance-calm',
	'reasonance-font-size'
];

/** Lo script di `app.html` prima del primo disegno, eseguito sulla pagina della prova. */
function scriptPrimaDelDisegno(): string {
	const m = appHtml.match(/<script>([\s\S]*?)<\/script>/g);
	expect(m, 'app.html ha uno script solo prima del primo disegno').toHaveLength(1);
	return m![0].replace(/<\/?script>/g, '');
}

let salvato: Record<string, string | null> = {};
let attributiPrima: Record<string, string | null> = {};
let stilePrima = '';
beforeEach(() => {
	const e = document.documentElement;
	salvato = Object.fromEntries(CHIAVI.map((k) => [k, localStorage.getItem(k)]));
	attributiPrima = Object.fromEntries(ATTRIBUTI.map((a) => [a, e.getAttribute(a)]));
	stilePrima = e.getAttribute('style') ?? '';
	pulisci();
});
afterEach(() => {
	const e = document.documentElement;
	for (const [k, v] of Object.entries(salvato))
		if (v === null) localStorage.removeItem(k);
		else localStorage.setItem(k, v);
	for (const [a, v] of Object.entries(attributiPrima))
		if (v === null) e.removeAttribute(a);
		else e.setAttribute(a, v);
	e.setAttribute('style', stilePrima);
});
function pulisci() {
	const e = document.documentElement;
	for (const k of CHIAVI) localStorage.removeItem(k);
	for (const a of ATTRIBUTI) e.removeAttribute(a);
	e.removeAttribute('style');
}
function attributi(): Record<string, string | null> {
	const e = document.documentElement;
	return Object.fromEntries(ATTRIBUTI.map((a) => [a, e.getAttribute(a)]));
}

/** Un profilo di oggi: le chiavi come le ha scritte l'app fino al passo 0. */
interface Profilo {
	nome: string;
	chiavi: Partial<Record<(typeof CHIAVI)[number], string>>;
	attesi: Partial<Record<(typeof ATTRIBUTI)[number], string | null>>;
	/** `color-scheme` sulla radice: fissato quando la persona sceglie il tema. */
	schema?: string;
}
const PROFILI: Profilo[] = [
	{
		nome: 'nessuna scelta: il disegno segue il computer',
		chiavi: {},
		attesi: {
			'data-tema': null,
			'data-movimento': null,
			'data-contrasto': null,
			'data-tranquilla': null,
			'data-misura': null
		}
	},
	{
		nome: 'tema scelto «Sistema»',
		chiavi: { 'reasonance-theme': 'system' },
		attesi: { 'data-tema': null }
	},
	{
		nome: 'giorno, meno movimento, più contrasto, tranquilla, testo al 200%',
		chiavi: {
			'reasonance-theme': 'light',
			'reasonance-motion': 'reduce',
			'reasonance-contrast': 'more',
			'reasonance-calm': 'on',
			'reasonance-font-size': 'double'
		},
		attesi: {
			'data-tema': 'giorno',
			'data-movimento': 'ridotto',
			'data-contrasto': 'alto',
			'data-tranquilla': '',
			'data-misura': '200'
		},
		schema: 'light'
	},
	{
		nome: 'contrasto «Normale» anche se il computer chiede di più (D19)',
		chiavi: { 'reasonance-contrast': 'normale' },
		attesi: { 'data-contrasto': 'normale' }
	},
	{
		nome: 'notte e testo piccolo',
		chiavi: { 'reasonance-theme': 'dark', 'reasonance-font-size': 'small' },
		attesi: { 'data-tema': 'notte', 'data-misura': '87' },
		schema: 'dark'
	},
	{
		nome: 'valori di sistema scritti per esteso, e un valore sconosciuto',
		chiavi: {
			'reasonance-motion': 'system',
			'reasonance-contrast': 'system',
			'reasonance-calm': 'off',
			'reasonance-font-size': 'enorme'
		},
		attesi: {
			'data-movimento': null,
			'data-contrasto': null,
			'data-tranquilla': null,
			'data-misura': null
		}
	}
];

function semina(p: Profilo) {
	for (const [k, v] of Object.entries(p.chiavi)) if (v !== undefined) localStorage.setItem(k, v);
}

for (const p of PROFILI) {
	test(`prima del primo disegno: ${p.nome}`, () => {
		semina(p);
		new Function(scriptPrimaDelDisegno())();
		expect(attributi()).toMatchObject(p.attesi);
		// la misura la fa token.css, non lo stile in linea; color-scheme solo quando il tema è scelto
		expect(document.documentElement.style.fontSize).toBe('');
		expect(document.documentElement.style.colorScheme).toBe(p.schema ?? '');
		for (const a of DI_PRIMA) expect(document.documentElement.hasAttribute(a), a).toBe(false);
	});

	test(`all'avvio dell'app, le stesse cose dello script: ${p.nome}`, () => {
		semina(p);
		new Function(scriptPrimaDelDisegno())();
		const dalloScript = attributi();
		const stileDalloScript = document.documentElement.getAttribute('style') ?? '';
		pulisci();
		semina(p);
		initPreferenze();
		const s = p.chiavi['reasonance-font-size'];
		applyFontSize(FONT_VALUES.includes(s as never) ? (s as never) : 'normal');
		expect(attributi()).toEqual(dalloScript);
		expect(document.documentElement.getAttribute('style') ?? '').toBe(stileDalloScript);
	});
}

test('cambiare scelta scrive gli attributi del disegno, e «Come il computer» li toglie', () => {
	setPreference('light');
	expect(attributi()).toMatchObject({ 'data-tema': 'giorno' });
	expect(document.documentElement.style.colorScheme).toBe('light');
	setPreference('dark');
	expect(attributi()).toMatchObject({ 'data-tema': 'notte' });
	expect(document.documentElement.style.colorScheme).toBe('dark');
	setPreference('system');
	expect(attributi()['data-tema']).toBeNull();
	expect(document.documentElement.style.colorScheme).toBe('');
	expect(localStorage.getItem('reasonance-theme')).toBe('system');

	setMotion('reduce');
	setContrast('more');
	setCalm('on');
	expect(attributi()).toMatchObject({
		'data-movimento': 'ridotto',
		'data-contrasto': 'alto',
		'data-tranquilla': ''
	});
	setContrast('normale');
	expect(attributi()).toMatchObject({ 'data-contrasto': 'normale' });
	expect(localStorage.getItem('reasonance-contrast')).toBe('normale');
	setMotion('system');
	setContrast('system');
	setCalm('off');
	expect(attributi()).toMatchObject({
		'data-movimento': null,
		'data-contrasto': null,
		'data-tranquilla': null
	});
	for (const a of DI_PRIMA) expect(document.documentElement.hasAttribute(a), a).toBe(false);
	// le chiavi restano quelle di prima
	expect(localStorage.getItem('reasonance-motion')).toBe('system');
	expect(localStorage.getItem('reasonance-contrast')).toBe('system');
	expect(localStorage.getItem('reasonance-calm')).toBe('off');
});

test('la misura del testo: i sette passi del prodotto sono i sette del disegno', () => {
	expect(Object.keys(MISURA_DEL_DISEGNO)).toEqual([...FONT_VALUES]);
	for (const s of FONT_VALUES) {
		applyFontSize(s);
		expect(attributi()['data-misura']).toBe(MISURA_DEL_DISEGNO[s]);
	}
	// i valori che token.css conosce: «normale» è senza attributo
	for (const v of Object.values(MISURA_DEL_DISEGNO).filter(Boolean))
		expect(token).toContain(`:root[data-misura="${v}"]`);
	for (const a of [
		':root[data-tema="notte"]',
		':root:not([data-tema="giorno"])',
		':root[data-contrasto="alto"]',
		':root:not([data-contrasto="normale"])',
		':root[data-movimento="ridotto"]',
		':root[data-tranquilla]'
	])
		expect(token, a).toContain(a);
	expect(Object.values(MISURA_DEL_DISEGNO).filter(Boolean)).toEqual([
		'87',
		'112',
		'125',
		'150',
		'175',
		'200'
	]);
});
