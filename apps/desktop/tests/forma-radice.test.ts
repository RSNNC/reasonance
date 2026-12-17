import { test, expect, afterEach } from 'vitest';
import { page } from 'vitest/browser';
import appHtml from '../src/app.html?raw';
import base from '../src/lib/aspetto/componenti/base.css?raw';
import composizione from '../src/lib/aspetto/componenti/composizione.css?raw';
import token from '../src/lib/aspetto/token.css?raw';
import {
	ATTRIBUTI,
	EVENTO_FORMA,
	QUERY,
	formaDa,
	guardaLaRadice,
	type Forma,
	type Misure
} from '../src/lib/aspetto/radice';

/**
 * La forma della finestra con la misura vera del testo (percorso-v1.6, P12; porting, passo 5b): la regola di
 * `percorso/forma.js` portata in `aspetto/radice.ts`, la stessa regola nello script di `app.html` (che la mette prima del
 * primo disegno), e i fogli portati che la leggono.
 */

const nessuna = {
	telefono: false,
	bassa: false,
	compatta: false,
	media: false,
	basso: false,
	corta: false
};
const forma = (larghezza: number, altezza: number, misura: number, query = nessuna) =>
	formaDa({ larghezza, altezza, corpo: (16 * misura) / 100, query });

test('la forma stretta con la misura vera: le quattro misure del percorso al 100, 150 e 200%', () => {
	// scritto a mano dalla regola: larghezza vera ≤ 48rem o altezza vera ≤ 28rem
	const attese: [number, number, number, boolean][] = [
		[800, 600, 100, false],
		[800, 600, 125, true], // 40rem
		[800, 600, 150, true],
		[800, 600, 200, true], // 25rem: la conversazione non resta più a zero righe
		[1366, 640, 100, false],
		[1366, 640, 125, false],
		[1366, 640, 150, true], // per l'altezza: 26,7rem
		[1366, 640, 200, true],
		[1440, 900, 100, false],
		[1440, 900, 150, false], // 60 × 37,5rem: due colonne
		[1440, 900, 200, true], // 45rem
		[390, 844, 100, true],
		[390, 844, 150, true],
		[390, 844, 200, true]
	];
	for (const [w, h, m, deve] of attese)
		expect(forma(w, h, m)['data-stretta'], `${w}×${h} al ${m}%`).toBe(deve);
});

test('al 100% la soglia resta di 48rem (768 stretta, 769 due colonne)', () => {
	expect(forma(768, 900, 100)['data-stretta']).toBe(true);
	expect(forma(769, 900, 100)['data-stretta']).toBe(false);
});

test('gli altri attributi seguono la stessa misura vera', () => {
	// 1366×640 al 150%: 56,9 × 26,7rem → stretta, bassa (≤ 30), linea compatta (≤ 40), media (≤ 64), schermo basso, altezza corta
	expect(forma(1366, 640, 150)).toEqual({
		'data-stretta': true,
		'data-bassa': true,
		'data-linea-compatta': true,
		'data-media': true,
		'data-schermo-basso': true,
		'data-altezza-corta': true,
		'data-testo-grande': true
	} satisfies Forma);
	// 1440×900 al 100%: nulla
	expect(Object.values(forma(1440, 900, 100)).some(Boolean)).toBe(false);
	// 1366×640 al 100%: lo schermo basso (40rem) e niente altro
	expect(forma(1366, 640, 100)).toMatchObject({
		'data-stretta': false,
		'data-bassa': false,
		'data-media': false,
		'data-schermo-basso': true
	});
	// la bassa e la linea compatta valgono solo nella forma stretta (per l'altezza), la linea compatta anche ≤ 24rem
	expect(forma(1440, 700, 150)).toMatchObject({ 'data-stretta': false, 'data-bassa': false });
	expect(forma(390, 844, 150)).toMatchObject({ 'data-linea-compatta': true, 'data-bassa': false });
	expect(forma(390, 844, 200)).toMatchObject({ 'data-bassa': true }); // 26,4rem d'altezza
	// il testo grande da 23 px
	expect(formaDa({ larghezza: 1440, altezza: 900, corpo: 22.9, query: nessuna })).toMatchObject({
		'data-testo-grande': false
	});
	expect(formaDa({ larghezza: 1440, altezza: 900, corpo: 23, query: nessuna })).toMatchObject({
		'data-testo-grande': true
	});
});

test("l'altezza corta (#418): sotto i 48 rem veri, 768 px al 100%; col testo più grande la soglia sale", () => {
	// 1366×768 al 100%: 48rem, non è sotto: la linea resta intera col risultato nascosto
	expect(forma(1366, 768, 100)['data-altezza-corta']).toBe(false);
	expect(forma(1366, 767, 100)['data-altezza-corta']).toBe(true);
	expect(forma(1366, 736, 100)['data-altezza-corta']).toBe(true); // una finestra massimizzata su uno schermo 768
	expect(forma(1440, 900, 100)['data-altezza-corta']).toBe(false);
	expect(forma(800, 600, 100)['data-altezza-corta']).toBe(true);
	// 1366×1000 al 150%: 41,7rem veri; al 100% sono 62,5
	expect(forma(1366, 1000, 150)['data-altezza-corta']).toBe(true);
	expect(forma(1366, 1000, 100)['data-altezza-corta']).toBe(false);
	// anche la media query vale, dove lo script non c'è
	expect(
		formaDa({ larghezza: 1440, altezza: 900, corpo: 16, query: { ...nessuna, corta: true } })
	).toMatchObject({ 'data-altezza-corta': true });
});

test('le media query di prima valgono ancora (il telefono girato, al tocco)', () => {
	const f = formaDa({
		larghezza: 844,
		altezza: 390,
		corpo: 16,
		query: { ...nessuna, telefono: true, bassa: true, compatta: true }
	});
	expect(f).toMatchObject({
		'data-stretta': true,
		'data-bassa': true,
		'data-linea-compatta': true
	});
	// un corpo che non si legge vale 16 px
	expect(
		formaDa({ larghezza: 800, altezza: 600, corpo: NaN, query: nessuna })['data-stretta']
	).toBe(false);
});

/** Lo script di `app.html`, eseguito con una finestra e media query finte (i nomi globali coperti dai parametri). */
function formaDiAppHtml(m: Misure, misuraScelta: string | null = null): Forma {
	const codice = appHtml.match(/<script>([\s\S]*?)<\/script>/)![1]!;
	const r = document.documentElement;
	const prima = { stile: r.getAttribute('style') ?? '', tema: r.getAttribute('data-tema') };
	r.style.fontSize = `${m.corpo}px`;
	const finta = (q: string) => ({
		matches: Object.entries(QUERY).some(([k, v]) => v === q && m.query[k as keyof typeof QUERY])
	});
	new Function('innerWidth', 'innerHeight', 'matchMedia', 'localStorage', codice)(
		m.larghezza,
		m.altezza,
		finta,
		{ getItem: (k: string) => (k === 'reasonance-font-size' ? misuraScelta : null) }
	);
	const f = Object.fromEntries(ATTRIBUTI.map((a) => [a, r.hasAttribute(a)])) as unknown as Forma;
	r.setAttribute('style', prima.stile);
	if (prima.tema === null) r.removeAttribute('data-tema');
	else r.setAttribute('data-tema', prima.tema);
	return f;
}

test('lo script di app.html conta la misura scelta anche se token.css non è ancora caricato', () => {
	// prima del primo disegno il foglio non c'è: la radice è al corpo del browser (16 px) e la misura scelta (200%) la
	// moltiplica lo script da sé; 800 px al 200% sono 25rem veri, la forma stretta
	const finestra = { larghezza: 800, altezza: 600, corpo: 16, query: nessuna };
	expect(formaDiAppHtml(finestra, 'double')['data-stretta']).toBe(true);
	expect(formaDiAppHtml(finestra, 'xlarge')['data-stretta']).toBe(true);
	expect(formaDiAppHtml(finestra, 'small')['data-stretta']).toBe(false);
	expect(formaDiAppHtml(finestra)['data-stretta']).toBe(false);
	// 1366×640 al 150%: alta 26,7rem veri, stretta; e il corpo (24 px) è testo grande
	expect(formaDiAppHtml({ ...finestra, larghezza: 1366, altezza: 640 }, 'xlarge')).toMatchObject({
		'data-stretta': true,
		'data-testo-grande': true
	});
	expect(formaDiAppHtml({ ...finestra, larghezza: 1366, altezza: 640 })['data-testo-grande']).toBe(
		false
	);
});

afterEach(() => {
	for (const a of [...ATTRIBUTI, 'data-cambia-forma', 'data-misura'])
		document.documentElement.removeAttribute(a);
});

test('lo script di app.html (prima del primo disegno) fa lo stesso conto di radice.ts', () => {
	const casi: Misure[] = [];
	for (const [w, h] of <[number, number][]>[
		[800, 600],
		[1366, 640],
		[1440, 900],
		[390, 844],
		[768, 900],
		[769, 900],
		[844, 390],
		[326, 326],
		[1920, 1080]
	])
		for (const corpo of [14, 16, 20, 24, 28, 32])
			for (const query of [
				nessuna,
				{ telefono: true, bassa: true, compatta: true, media: true, basso: true, corta: true },
				{ ...nessuna, media: true, basso: true },
				{ ...nessuna, corta: true }
			])
				casi.push({ larghezza: w, altezza: h, corpo, query });
	for (const c of casi)
		expect(formaDiAppHtml(c), `${c.larghezza}×${c.altezza}, ${c.corpo}px`).toEqual(formaDa(c));
});

test("guardaLaRadice: la misura del testo cambiata segna la forma, un fotogramma senza transizioni, l'evento", async () => {
	await page.viewport(1280, 800);
	const r = document.documentElement;
	const prima = r.getAttribute('style') ?? '';
	// lo spazio vero alla misura scelta: un corpo che rende la finestra della prova sotto i 48rem, e uno che no
	const grande = `${Math.ceil(Math.max(innerWidth / 47, 24))}px`;
	r.style.fontSize = '1px';
	const eventi: boolean[] = [];
	const ascolta = (e: Event) =>
		eventi.push((e as CustomEvent<{ stretta: boolean }>).detail.stretta);
	addEventListener(EVENTO_FORMA, ascolta);
	const smetti = guardaLaRadice(r);
	try {
		expect(r.hasAttribute('data-stretta'), 'la finestra della prova con un corpo minuscolo').toBe(
			false
		);
		expect(eventi, 'al primo conto nessun evento').toEqual([]);
		const cambi: string[] = [];
		const oss = new MutationObserver((ms) =>
			ms.forEach((m) => cambi.push(`${m.attributeName}:${r.hasAttribute(m.attributeName!)}`))
		);
		oss.observe(r, { attributes: true, attributeFilter: ['data-stretta', 'data-cambia-forma'] });
		r.style.fontSize = grande;
		await new Promise((ok) => setTimeout(ok, 0));
		expect(r.hasAttribute('data-stretta')).toBe(true);
		expect(r.hasAttribute('data-testo-grande')).toBe(true);
		expect(cambi.slice(0, 2)).toEqual(['data-stretta:true', 'data-cambia-forma:true']);
		expect(eventi).toEqual([true]);
		// il fotogramma senza transizioni si spegne da solo
		await new Promise((ok) =>
			requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(ok)))
		);
		expect(r.hasAttribute('data-cambia-forma')).toBe(false);
		// e indietro
		r.style.fontSize = '1px';
		await new Promise((ok) => setTimeout(ok, 0));
		expect(r.hasAttribute('data-stretta')).toBe(false);
		expect(eventi).toEqual([true, false]);
		oss.disconnect();
	} finally {
		smetti();
		removeEventListener(EVENTO_FORMA, ascolta);
		r.setAttribute('style', prima);
	}
	expect(document.querySelector('[data-segno-rem]'), 'smettere toglie il segno da 1rem').toBeNull();
});

test('i fogli portati leggono gli attributi: il fotogramma senza transizioni, la colonna stretta, i doppioni', () => {
	expect(base).toMatch(/:root\[data-cambia-forma\] \*[^{]*\{ transition: none !important; \}/);
	expect(token).toMatch(/--colonna-stretta: 44rem/);
	expect(composizione).toMatch(
		/:where\(:root\[data-stretta\]\) :is\(\.conversazione__testa[^)]*\) \{ justify-self: center; width: min\(100%, var\(--colonna-stretta\)\); \}/
	);
	// accanto a ogni media query «al telefono» la stessa regola sotto data-stretta
	const telefono =
		composizione.split('@media (max-width: 48rem), (max-height: 28rem) and (pointer: coarse)')
			.length - 1;
	const doppioni =
		composizione.match(/P12: lo stesso con la misura vera \(\[data-stretta\]\)/g)?.length ?? 0;
	expect(doppioni).toBe(telefono);
});

test('lo script di app.html mette il risultato nascosto e la misura della chat prima del primo disegno (#418)', () => {
	const codice = appHtml.match(/<script>([\s\S]*?)<\/script>/)![1]!;
	const r = document.documentElement;
	const stile = r.getAttribute('style');
	const prova = (memoria: Record<string, string>) => {
		r.removeAttribute('data-senza-risultato');
		r.style.removeProperty('--colonna-scelta');
		new Function('innerWidth', 'innerHeight', 'matchMedia', 'localStorage', codice)(
			1440,
			900,
			() => ({ matches: false }),
			{ getItem: (k: string) => memoria[k] ?? null }
		);
		return {
			nascosto: r.hasAttribute('data-senza-risultato'),
			colonna: r.style.getPropertyValue('--colonna-scelta')
		};
	};
	expect(prova({})).toEqual({ nascosto: false, colonna: '' });
	expect(prova({ 'reasonance-risultato': 'nascosto', 'reasonance-colonna': '33.5' })).toEqual({
		nascosto: true,
		colonna: '33.5rem'
	});
	// ciò che non è una misura non entra nella pagina
	expect(prova({ 'reasonance-colonna': 'larga' }).colonna).toBe('');
	expect(prova({ 'reasonance-colonna': '-4' }).colonna).toBe('');
	expect(prova({ 'reasonance-colonna': '9999' }).colonna).toBe('');
	expect(prova({ 'reasonance-risultato': 'forse' }).nascosto).toBe(false);
	r.removeAttribute('data-senza-risultato');
	r.style.removeProperty('--colonna-scelta');
	if (stile === null) r.removeAttribute('style');
	else r.setAttribute('style', stile);
});
