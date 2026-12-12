import { test, expect } from 'vitest';

/**
 * Le funzioni stanno fuori dall'interfaccia (CLAUDE.md; porting del design system, passo 0): la logica non importa niente
 * dall'interfaccia (`interfaccia/`) né dal design system (`aspetto/`). Così le schermate si
 * rifanno col disegno nuovo senza toccare le funzioni, e una funzione nuova si scrive senza toccare il disegno.
 *
 * La logica: le cartelle qui sotto e i moduli alla radice di `src/lib` che non sono schermate.
 */
const CARTELLE_DELLA_LOGICA = [
	'chat',
	'file',
	'transport',
	'lavoro',
	'preview',
	'shell',
	'project',
	'code'
];
const MODULI_DELLA_LOGICA = [
	'avvisi.svelte.ts',
	'annunci.svelte.ts',
	'preferences.svelte.ts',
	'earcons.ts'
];
const VIETATE = ['interfaccia', 'aspetto'];

const sorgenti = import.meta.glob('../src/lib/**/*.{ts,js}', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

const LIB = 'src/lib/';

/** Il percorso dentro `src/lib` di un file del glob («../src/lib/chat/x.ts» → «chat/x.ts»). */
const inLib = (chiave: string) => chiave.slice(chiave.indexOf(LIB) + LIB.length);

function eLogica(percorso: string): boolean {
	if (percorso.includes('/vendor/') || percorso.startsWith('paraglide/')) return false;
	const [prima, ...resto] = percorso.split('/');
	if (resto.length === 0) return MODULI_DELLA_LOGICA.includes(prima!);
	return CARTELLE_DELLA_LOGICA.includes(prima!);
}

/** Dove porta un import, dentro `src/lib` (`null` se porta fuori: un pacchetto, o fuori da `src/lib`). */
function destinazione(da: string, spec: string): string | null {
	if (spec.startsWith('$lib/')) return spec.slice(5);
	if (spec.startsWith('#lib/')) return spec.slice(5);
	if (!spec.startsWith('.')) return null;
	const parti = da.split('/').slice(0, -1);
	for (const p of spec.split('/')) {
		if (p === '.' || p === '') continue;
		if (p === '..') {
			if (parti.length === 0) return null;
			parti.pop();
		} else parti.push(p);
	}
	return parti.join('/');
}

/** Gli import di un sorgente: statici, `export … from`, dinamici e `vi.mock`, senza i commenti. */
function importDi(sorgente: string): string[] {
	const senzaCommenti = sorgente
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
	return [
		...senzaCommenti.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"]+)\1/g)
	].map((m) => m[2]!);
}

function violazioni(file: Record<string, string>): string[] {
	const fuori: string[] = [];
	for (const [chiave, testo] of Object.entries(file)) {
		const da = inLib(chiave);
		if (!eLogica(da)) continue;
		for (const spec of importDi(testo)) {
			const verso = destinazione(da, spec);
			if (verso && VIETATE.includes(verso.split('/')[0]!)) fuori.push(`${da} → ${spec}`);
		}
	}
	return fuori;
}

test('la guardia vede gli import vietati, anche con gli alias e dinamici, e lascia stare i commenti (controprova)', () => {
	expect(
		violazioni({
			'../src/lib/chat/a.ts': "import { Icona } from '../aspetto';",
			'../src/lib/chat/b.ts': "import type { NomeIcona } from '../aspetto/icone';",
			'../src/lib/file/c.ts': "export { x } from '$lib/interfaccia/stato.svelte';",
			'../src/lib/transport/d.ts': "const m = await import('../aspetto/movimento');",
			'../src/lib/lavoro/e.ts': "import { ui } from '#lib/interfaccia/x.js';",
			'../src/lib/preferences.svelte.ts': "import { applyTheme } from './aspetto/preferenze';"
		})
	).toEqual([
		'chat/a.ts → ../aspetto',
		'chat/b.ts → ../aspetto/icone',
		'file/c.ts → $lib/interfaccia/stato.svelte',
		'transport/d.ts → ../aspetto/movimento',
		'lavoro/e.ts → #lib/interfaccia/x.js',
		'preferences.svelte.ts → ./aspetto/preferenze'
	]);
	expect(
		violazioni({
			// i commenti, una cartella che si chiama come una vietata ma sta altrove, un pacchetto, le schermate stesse
			'../src/lib/chat/a.ts':
				"// import { Icona } from '../aspetto';\n/* from '../interfaccia/x' */\nimport { y } from './aspetto';\nimport { z } from 'aspetto';",
			'../src/lib/interfaccia/Foo.ts': "import { Icona } from '../aspetto';",
			'../src/lib/aspetto/preferenze.ts': "import { x } from '../interfaccia/y';"
		})
	).toEqual([]);
});

test('la logica non importa niente da interfaccia/ o aspetto/', () => {
	expect(Object.keys(sorgenti).length).toBeGreaterThan(50);
	expect(violazioni(sorgenti)).toEqual([]);
});

test('i moduli usciti dalle schermate stanno nella logica', () => {
	const tutti = Object.keys(sorgenti).map(inLib);
	for (const m of [
		'lavoro/finestra.svelte.ts',
		'lavoro/stato.svelte.ts',
		'lavoro/miniature.svelte.ts',
		'chat/turno.svelte.ts',
		'chat/campo.svelte.ts',
		'chat/linea.ts',
		'chat/lavoro.ts',
		'chat/ore.ts',
		'file/link.ts',
		'transport/collega.svelte.ts',
		'transport/chiavi.svelte.ts',
		'transport/ai.ts',
		'transport/collegare.ts',
		'shell/grafica.ts'
	])
		expect(tutti, m).toContain(m);
	// e in interfaccia/ non resta un modulo di logica (solo componenti)
	expect(tutti.filter((p) => p.startsWith('interfaccia/'))).toEqual([]);
});
