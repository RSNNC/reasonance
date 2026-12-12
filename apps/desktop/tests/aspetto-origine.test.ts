import { test, expect } from 'vitest';

/**
 * La copia di sola lettura del design system (porting, PIANO §2.1; decisione del proprietario D19-D21). In
 * `src/lib/aspetto/` i token, i fogli dei pezzi e i caratteri sono quelli della repo del design system, alla versione
 * scritta in `ORIGINE.json`, e si aggiornano solo con `node tools/porta-design.mjs <versione>`. Questa prova fallisce se
 * un file copiato è stato toccato a mano, se ne manca uno o se ce n'è uno in più: un pezzo o un valore che manca si
 * aggiunge prima nella repo del design system, poi si riporta («si aggiunge, non si riscrive», D15).
 */
import origine from '../src/lib/aspetto/ORIGINE.json';

// i testi (i fogli, i token, le licenze) così come stanno sul disco; i caratteri come byte, dal loro indirizzo (Vite
// trasforma i CSS che si chiedono per indirizzo, quindi i testi si leggono `?raw`)
const testi = import.meta.glob(
	[
		'../src/lib/aspetto/token.css',
		'../src/lib/aspetto/icone.svg',
		'../src/lib/aspetto/componenti/**',
		'../src/lib/aspetto/caratteri/*.txt'
	],
	{ query: '?raw', import: 'default', eager: true }
) as Record<string, string>;
const binari = import.meta.glob('../src/lib/aspetto/caratteri/*.{ttf,woff,woff2}', {
	query: '?url',
	import: 'default',
	eager: true
}) as Record<string, string>;
const copiati = { ...testi, ...binari };

const relativo = (chiave: string) => chiave.replace('../src/lib/aspetto/', '');

async function impronta(chiave: string): Promise<string> {
	const dati =
		chiave in binari
			? await (await fetch(binari[chiave]!)).arrayBuffer()
			: new TextEncoder().encode(testi[chiave]!);
	const h = await crypto.subtle.digest('SHA-256', dati);
	return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

test('ORIGINE.json dice da dove viene la copia', () => {
	expect(origine.versione).toBeTruthy();
	expect(origine.commit).toMatch(/^[0-9a-f]{40}$/);
	expect(Object.keys(origine.file).length).toBeGreaterThan(0);
});

test('i file copiati sono tutti e soli quelli di ORIGINE.json', () => {
	expect(Object.keys(copiati).map(relativo).sort()).toEqual(Object.keys(origine.file).sort());
});

test('nessun file copiato è stato toccato a mano (impronte sha256)', async () => {
	const diversi: string[] = [];
	for (const chiave of Object.keys(copiati)) {
		const f = relativo(chiave);
		if ((await impronta(chiave)) !== (origine.file as Record<string, string>)[f]) diversi.push(f);
	}
	expect(diversi, 'rilancia node tools/porta-design.mjs, non correggere a mano').toEqual([]);
});

test('ci sono i token, i caratteri e le loro licenze OFL', () => {
	const f = Object.keys(origine.file);
	expect(f).toContain('token.css');
	for (const c of ['DMSans-VF.ttf', 'DMSans-Italic-VF.ttf', 'AzeretMono-VF.ttf'])
		expect(f).toContain(`caratteri/${c}`);
	expect(f).toContain('caratteri/OFL-DMSans.txt');
	expect(f).toContain('caratteri/OFL-AzeretMono.txt');
	// i fogli della ricostruzione non entrano nell'app
	for (const no of ['sito.css', 'arrivo.css', 'senza-script.css'])
		expect(f).not.toContain(`componenti/${no}`);
});

test('le icone sono i <symbol> del percorso, tutti con il loro nome', () => {
	const svg = testi['../src/lib/aspetto/icone.svg']!;
	const nomi = [...svg.matchAll(/<symbol id="(i-[a-z-]+)"/g)].map((m) => m[1]);
	expect(nomi.length).toBeGreaterThanOrEqual(29);
	for (const n of ['i-graffetta', 'i-invia', 'i-ferma', 'i-chiudi', 'i-spunta', 'i-impostazioni'])
		expect(nomi).toContain(n);
});
