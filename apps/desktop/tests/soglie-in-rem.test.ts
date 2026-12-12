import { test, expect } from 'vitest';

/**
 * Le soglie dei contenitori in `rem`. Trovato col testo grande
 * (#346, 07/11/2026): la scheda di un'AI nelle Impostazioni cambiava forma sotto i 560 px, misura fissa; col testo al
 * 200% la scheda era ancora larga 620 px ma il testo era doppio, e la frase andava una parola per riga. In `rem` la
 * soglia cresce col testo («Misura del testo» scrive la grandezza della radice): la scheda va a capo quando serve.
 *
 * Le `@media` restano in px: lì `rem` vale il carattere iniziale del browser, non quello della radice, e non seguirebbe
 * «Misura del testo».
 */
const sorgenti = {
	...import.meta.glob('../src/**/*.{svelte,css}', {
		query: '?raw',
		import: 'default',
		eager: true
	}),
	...import.meta.glob('../../../packages/design-system/src/**/*.{svelte,css}', {
		query: '?raw',
		import: 'default',
		eager: true
	})
} as Record<string, string>;

/** Le condizioni `@container` che misurano in px (i commenti non contano). */
function sogliePx(sorgente: string): string[] {
	const senzaCommenti = sorgente.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
	return [...senzaCommenti.matchAll(/@container[^{]*?\b\d+(?:\.\d+)?px[^{]*\{/g)].map((m) =>
		m[0].replace(/\s+/g, ' ').trim()
	);
}

test('la guardia vede una soglia in px e lascia stare quelle in rem e i commenti (controprova)', () => {
	expect(sogliePx('@container scheda (max-width: 560px) { .a { b: c } }')).toEqual([
		'@container scheda (max-width: 560px) {'
	]);
	expect(sogliePx('@container scheda (max-width: 35rem) { .a { width: 40px } }')).toEqual([]);
	expect(sogliePx('/* @container x (max-width: 300px) { */ .a {}')).toEqual([]);
});

test('nessuna soglia di contenitore in px nell’app e nel design system', () => {
	expect(Object.keys(sorgenti).length).toBeGreaterThan(50);
	const trovate = Object.entries(sorgenti).flatMap(([file, testo]) =>
		sogliePx(testo).map((s) => `${file.replace(/^.*?(src\/)/, '$1')}: ${s}`)
	);
	expect(trovate).toEqual([]);
});
