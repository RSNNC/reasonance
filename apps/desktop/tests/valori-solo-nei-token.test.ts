import { test, expect } from 'vitest';

/**
 * Niente valori fuori dai token (porting, PIANO §2.4): i componenti del design system non scrivono a mano colori, tempi
 * né misure. Usano le classi dei fogli di `aspetto/componenti/` e i token di `aspetto/token.css`; un valore che manca si
 * aggiunge prima nella repo del design system (D15: «si aggiunge, non si riscrive»).
 *
 * Vale per i pezzi di `aspetto/` e per tutto `interfaccia/`: le cartelle delle schermate e, dal #392, anche le
 * Impostazioni (`impostazioni/`) e i pezzi che stanno nella radice (App, Palco, Testo, la barra e i bordi della finestra…).
 * L'interfaccia di base è uscita al passo 6.
 *
 * Permessi: `0`, `auto`, `none`, `inherit`, `transparent`, `currentColor`, i `var(--…)`, le percentuali, i numeri senza
 * unità (opacità, pesi, z-index, proporzioni).
 */
const CARTELLE_DEL_DISEGNO = [
	'../src/lib/aspetto/',
	'../src/lib/interfaccia/conversazione/',
	'../src/lib/interfaccia/campo/',
	'../src/lib/interfaccia/casa/',
	'../src/lib/interfaccia/linea/',
	'../src/lib/interfaccia/risultato/',
	'../src/lib/interfaccia/menu/',
	'../src/lib/interfaccia/elenco/',
	'../src/lib/interfaccia/primo/',
	'../src/lib/interfaccia/avvisi/',
	'../src/lib/interfaccia/impostazioni/',
	'../src/lib/interfaccia/quota/'
];
/** I pezzi nella radice di `interfaccia/` (non in una sottocartella). Nessuno ha più eccezioni (#392). */
const NELLA_RADICE = /^\.\.\/src\/lib\/interfaccia\/[^/]+\.svelte$/;

const tutti = import.meta.glob('../src/lib/**/*.svelte', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;
const componenti = Object.fromEntries(
	Object.entries(tutti).filter(
		([k]) => CARTELLE_DEL_DISEGNO.some((c) => k.startsWith(c)) || NELLA_RADICE.test(k)
	)
);

/** I valori scritti a mano: colori, tempi, misure con l'unità (non zero). */
const A_MANO: { nome: string; r: RegExp }[] = [
	{ nome: 'colore esadecimale', r: /#[0-9a-f]{3,8}\b/gi },
	{ nome: 'colore funzione', r: /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\(/gi },
	{ nome: 'tempo', r: /(?<![\w-])\d*\.?\d+m?s\b/g },
	{ nome: 'misura', r: /(?<![\w.])-?(?:\d*\.\d+|[1-9]\d*)(?:px|rem|em|vh|vw|dvh|svh|ch|pt)\b/g },
	{ nome: 'curva', r: /cubic-bezier\(/g }
];

/** Ciò che conta di un componente: i blocchi <style> e gli attributi style scritti per intero (non quelli calcolati). */
function stili(sorgente: string): string {
	const blocchi = [...sorgente.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]!);
	const attributi = [...sorgente.matchAll(/\sstyle="([^"{]*)"/g)].map((m) => m[1]!);
	return [...blocchi, ...attributi].join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
}

function trovati(file: Record<string, string>): string[] {
	const fuori: string[] = [];
	for (const [k, s] of Object.entries(file)) {
		const css = stili(s);
		for (const { nome, r } of A_MANO)
			for (const m of css.matchAll(r))
				fuori.push(`${k.replace('../src/lib/', '')}: ${nome} «${m[0]}»`);
	}
	return fuori;
}

test('la guardia vede i valori a mano e lascia stare i token, lo zero e i commenti (controprova)', () => {
	expect(
		trovati({
			'../src/lib/aspetto/X.svelte':
				'<div style="color: #fff"></div><style>.a { margin: 4px; transition: opacity 150ms cubic-bezier(0, 0, 1, 1); background: rgb(0 0 0); padding: .5rem }</style>'
		})
	).toEqual([
		'aspetto/X.svelte: colore esadecimale «#fff»',
		'aspetto/X.svelte: colore funzione «rgb(»',
		'aspetto/X.svelte: tempo «150ms»',
		'aspetto/X.svelte: misura «4px»',
		'aspetto/X.svelte: misura «.5rem»',
		'aspetto/X.svelte: curva «cubic-bezier(»'
	]);
	expect(
		trovati({
			'../src/lib/aspetto/Y.svelte':
				'<div style:--x="{x}px"></div><style>/* 4px */ .a { margin: 0; right: auto; padding: var(--s-2); width: 100%; opacity: 0.5; z-index: 2; background: var(--c-velo-fondo) }</style>'
		})
	).toEqual([]);
});

test('i componenti del design system non scrivono valori a mano: nessuna eccezione (#392)', () => {
	expect(Object.keys(componenti).length).toBeGreaterThan(0);
	expect(trovati(componenti)).toEqual([]);
});

/** I nomi `--…` che i token del disegno definiscono (una riga `--nome: valore;` in `token.css`). */
function definiti(css: string): Set<string> {
	return new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!));
}
/** I `var(--nome)` che uno stile usa, senza i nomi che il componente dichiara da sé (`--x: …`, `style:--x`). */
function usati(file: Record<string, string>, propri: (sorgente: string) => Set<string>): string[] {
	const fuori: string[] = [];
	for (const [k, s] of Object.entries(file)) {
		const mio = propri(s);
		for (const m of stili(s).matchAll(/var\(\s*(--[\w-]+)/g))
			if (!mio.has(m[1]!)) fuori.push(`${k.replace('../src/lib/', '')}: ${m[1]}`);
	}
	return fuori;
}
const tokenCss = Object.values(
	import.meta.glob('../src/lib/aspetto/token.css', {
		query: '?raw',
		import: 'default',
		eager: true
	}) as Record<string, string>
)[0]!;
const dichiaratiNelComponente = (sorgente: string) =>
	new Set([
		...[...sorgente.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!),
		...[...sorgente.matchAll(/style:(--[\w-]+)/g)].map((m) => m[1]!)
	]);

test('ogni token che un componente usa esiste: un nome sbagliato non lascia la misura a metà in silenzio (#392)', () => {
	const noti = definiti(tokenCss);
	// i nomi che i fogli dei pezzi dichiarano (`--comando-fondo`…) e usano fra loro non sono del file dei token
	const fogli = Object.values(
		import.meta.glob('../src/lib/aspetto/componenti/*.css', {
			query: '?raw',
			import: 'default',
			eager: true
		}) as Record<string, string>
	).join('\n');
	for (const n of definiti(fogli)) noti.add(n);
	expect(
		usati(componenti, dichiaratiNelComponente).filter((riga) => !noti.has(riga.split(': ')[1]!))
	).toEqual([]);
});

test('le misure che erano eccezioni hanno il loro nome nei token, e i componenti lo usano (#392)', () => {
	const noti = definiti(tokenCss);
	for (const n of [
		'--finestra-presa',
		'--finestra-presa-angolo',
		'--finestra-presa-scarto',
		'--immagine-allegata',
		'--immagine-testo-alta'
	])
		expect(noti.has(n), `${n} nei token`).toBe(true);
	const f = (nome: string) => stili(tutti[`../src/lib/interfaccia/${nome}.svelte`]!);
	expect(f('BordiFinestra')).toContain('var(--finestra-presa-scarto)');
	expect(f('BordiFinestra')).toContain('var(--finestra-presa-angolo)');
	expect(f('Testo')).toContain('var(--immagine-testo-alta)');
	// l'immagine allegata è la classe del foglio: il componente non ha un suo stile
	expect(tutti['../src/lib/interfaccia/Immagine.svelte']).toContain('class="allegato__immagine"');
});

test('la guardia dei token scatta anche su un nome che non esiste e su una misura a mano in un pezzo della radice (controprova)', () => {
	const noti = definiti('--a: 1px;\n --b: 2px;');
	expect(
		usati(
			{
				'../src/lib/interfaccia/X.svelte':
					'<style>.a { width: var(--a); height: var(--c); margin: var(--locale) } .b { --locale: 3px }</style>'
			},
			dichiaratiNelComponente
		).filter((riga) => !noti.has(riga.split(': ')[1]!))
	).toEqual(['interfaccia/X.svelte: --c']);
	expect(
		trovati({ '../src/lib/interfaccia/BordiFinestra.svelte': '<style>.n { height: 5px }</style>' })
	).toEqual(['interfaccia/BordiFinestra.svelte: misura «5px»']);
});

test('la guardia guarda anche le Impostazioni e i pezzi nella radice di interfaccia/ (#392)', () => {
	const chiavi = Object.keys(componenti);
	expect(chiavi).toContain('../src/lib/interfaccia/impostazioni/ImpProgetti.svelte');
	expect(chiavi).toContain('../src/lib/interfaccia/BordiFinestra.svelte');
	expect(chiavi).toContain('../src/lib/interfaccia/Immagine.svelte');
	expect(chiavi).toContain('../src/lib/interfaccia/App.svelte');
	// e non tira dentro ciò che non è del disegno
	expect(chiavi.some((k) => k.includes('/transport/') || k.includes('/chat/'))).toBe(false);
});

test('la guardia legge una misura intera: un decimale è uno solo, e un valore negativo si vede (controprova)', () => {
	expect(
		trovati({
			'../src/lib/aspetto/Z.svelte': '<style>.a { vertical-align: -0.15em; margin: 0 -4px }</style>'
		})
	).toEqual(['aspetto/Z.svelte: misura «-0.15em»', 'aspetto/Z.svelte: misura «-4px»']);
	// i nomi dei token non sono misure: `--s-2`, `-1` e il resto restano fuori
	expect(
		trovati({
			'../src/lib/aspetto/W.svelte':
				'<style>.a { margin: calc(-1 * var(--s-2)); inset-inline-start: calc(-1 * var(--s-10)) }</style>'
		})
	).toEqual([]);
});
