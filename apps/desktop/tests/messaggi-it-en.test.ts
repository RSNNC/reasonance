import { test, expect } from 'vitest';
import it from '../messages/it.json';
import en from '../messages/en.json';

/**
 * L'interfaccia in inglese (#383): ogni frase che la persona legge sta in `messages/it.json` (la lingua di base) e il
 * codice la dice con `m.<chiave>()`; l'inglese sta in `messages/en.json`, e dove manca una voce Paraglide usa l'italiano.
 * Queste guardie tengono i due file e il codice d'accordo:
 *  - ogni voce italiana è usata da qualche parte del frontend (una voce che nessuno dice è una frase morta);
 *  - l'inglese non ha voci che l'italiano non ha (una traduzione senza originale non si dice mai);
 *  - le voci tradotte hanno gli stessi pezzi variabili dell'originale (`{nome}`): se ne manca uno, la frase perde il
 *    nome, il numero o l'errore che doveva dire.
 * Le chiavi usate che non esistono le ferma già il typecheck (`m.chiave_che_non_c_e()` non compila).
 */

const sorgenti = import.meta.glob(['../src/**/*.{svelte,ts,js}', '!../src/lib/paraglide/**'], {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

const voci = (o: Record<string, unknown>) =>
	Object.entries(o).filter(([k]) => k !== '$schema') as [string, string][];

const segnaposto = (t: string) =>
	[...t.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g)].map((m) => m[1]!).sort();

/**
 * Le famiglie di voci la cui chiave si compone mentre l'app gira: non si trovano scritte per intero nel sorgente. Le
 * guarda un'altra prova (`ricette-localizzate.test.ts`: ogni testo di ogni ricetta ha la sua voce).
 */
const COMPOSTE = ['transport_ricetta_'];

test('ogni voce italiana è detta da qualche parte del frontend', () => {
	const tutto = Object.values(sorgenti).join('\n');
	const orfane = voci(it)
		.map(([k]) => k)
		.filter((k) => !COMPOSTE.some((p) => k.startsWith(p)))
		// la chiave intera, come parola: `m.chiave(`, `m['chiave']`, o scritta in una tabella di chiavi
		.filter((k) => !new RegExp(`(?<![A-Za-z0-9_])${k}(?![A-Za-z0-9_])`).test(tutto));
	expect(orfane, `voci di messages/it.json che nessun codice usa: ${orfane.join(', ')}`).toEqual(
		[]
	);
});

test('l’inglese non ha voci che l’italiano non ha', () => {
	const italiane = new Set(voci(it).map(([k]) => k));
	const inPiu = voci(en)
		.map(([k]) => k)
		.filter((k) => !italiane.has(k));
	expect(
		inPiu,
		`voci di messages/en.json assenti da messages/it.json: ${inPiu.join(', ')}`
	).toEqual([]);
});

test('le voci tradotte hanno gli stessi pezzi variabili dell’italiano', () => {
	const originali = new Map(voci(it));
	const diverse = voci(en)
		.filter(
			([k, t]) => originali.has(k) && segnaposto(originali.get(k)!).join() !== segnaposto(t).join()
		)
		.map(([k]) => k);
	expect(
		diverse,
		`traduzioni con pezzi variabili diversi dall’italiano: ${diverse.join(', ')}`
	).toEqual([]);
});

test('le chiavi sono in minuscolo con i trattini bassi, e nessuna ha il testo vuoto', () => {
	const storte = voci(it)
		.filter(([k, t]) => !/^[a-z][a-z0-9_]*$/.test(k) || t.trim() === '')
		.map(([k]) => k);
	expect(storte).toEqual([]);
});
