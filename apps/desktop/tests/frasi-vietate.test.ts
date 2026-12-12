import { test, expect } from 'vitest';

/**
 * D16 (il proprietario, 27/11/2026): la frase sul confine della cartella non si scrive, né nel sito né nell'app. Non è
 * vera: Claude scrive anche fuori dalla cartella del progetto (#239) e ogni CLI parte in modalità autonoma (CLAUDE.md,
 * «yolo»). L'app la diceva nella finestra del nome della cartella: «Reasonance lavora dentro questa cartella».
 *
 * La guardia cerca in tutto il frontend (le schermate, la logica, le frasi di Paraglide, le pagine statiche) ciò che la
 * persona legge, cioè il testo senza i commenti del codice. Resta permesso dire che un file è fuori dalla cartella del
 * progetto: è un fatto su quel file (il Codice non lo apre), non una promessa su dove lavora l'AI.
 */
const sorgenti = {
	...import.meta.glob(['../src/**/*.{svelte,ts,js,html}', '!../src/lib/paraglide/**'], {
		query: '?raw',
		import: 'default',
		eager: true
	}),
	...import.meta.glob('../messages/**/*.json', { query: '?raw', import: 'default', eager: true }),
	...import.meta.glob('../static/**/*.html', { query: '?raw', import: 'default', eager: true })
} as Record<string, string>;

/** Le frasi vietate: «dentro la cartella», «non esce dalla cartella» e le loro sorelle, anche in inglese. */
const VIETATE: RegExp[] = [
	/\bdentro\s+(?:la|questa|alla|nella|quella|tua|sua|una)\s+cartella/i,
	/\bnon\s+(?:esce|uscirà|esca|va|andrà|scrive|scriverà|tocca|toccherà)\s+(?:mai\s+)?(?:fuori\s+)?(?:dalla|da\s+questa|dalla\s+tua)\s+cartella/i,
	/\b(?:resta|rimane|lavora)\s+(?:sempre\s+|solo\s+)?(?:dentro|chius[oa]\s+(?:nella|in))\s+(?:la\s+|questa\s+|alla\s+|nella\s+)?cartella/i,
	/\blavora\s+(?:solo|soltanto)\s+(?:nella|in\s+questa|nella\s+tua)\s+cartella/i,
	/\bconfinat[oaie]\s+(?:nella|alla|in\s+questa|dentro\s+la)\s+cartella/i,
	/\bsolo\s+(?:dentro|nella)\s+(?:la\s+|questa\s+|tua\s+)?cartella\s+(?:del\s+progetto|che\s+scegli)/i,
	/\b(?:inside|within)\s+(?:the|this|your)\s+(?:project\s+)?folder/i,
	/\bnever\s+(?:leaves|writes\s+outside|touches\s+anything\s+outside)\s+(?:the|this|your)\s+(?:project\s+)?folder/i,
	/\bstays?\s+(?:inside|in)\s+(?:the|this|your)\s+(?:project\s+)?folder/i
];

/** Il testo che la persona può leggere: senza i commenti di Svelte/HTML, di blocco e di riga. */
function senzaCommenti(sorgente: string): string {
	return sorgente
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

function trovate(file: Record<string, string>): string[] {
	const fuori: string[] = [];
	for (const [chiave, testo] of Object.entries(file)) {
		// il testo che va a capo nel sorgente si legge su una riga sola
		const leggibile = senzaCommenti(testo).replace(/\s+/g, ' ');
		for (const r of VIETATE) {
			const m = leggibile.match(r);
			if (m) fuori.push(`${chiave.replace(/^\.\.\//, '')}: «${m[0]}»`);
		}
	}
	return fuori;
}

test('la guardia trova la frase di prima, a capo, in inglese e nelle sue sorelle (controprova)', () => {
	expect(
		trovate({
			'a.svelte':
				'<p>\n\tReasonance lavora dentro questa\n\tcartella, e la chat prende lo stesso nome.</p>',
			'b.ts': "const f = 'L’AI non esce mai dalla cartella';",
			'c.json': '{ "x": "Claude works inside your project folder" }',
			'd.svelte': '<p>Il lavoro resta sempre dentro la cartella.</p>',
			'e.ts': "avvisa('Tutto resta confinato nella cartella');"
		})
	).toEqual([
		'a.svelte: «dentro questa cartella»',
		'a.svelte: «lavora dentro questa cartella»',
		'b.ts: «non esce mai dalla cartella»',
		'c.json: «inside your project folder»',
		'd.svelte: «dentro la cartella»',
		'd.svelte: «resta sempre dentro la cartella»',
		'e.ts: «confinato nella cartella»'
	]);
});

test('la guardia lascia stare i commenti e i fatti su un file (controprova)', () => {
	expect(
		trovate({
			'a.svelte':
				'<!-- Reasonance lavora dentro questa cartella -->\n<p>La chat prende lo stesso nome.</p>',
			'b.ts':
				"// non esce dalla cartella\n/* dentro la cartella */\nconst u = 'https://x.y/dentro';\navvisa(`${nome} è fuori dalla cartella del progetto`);",
			'c.svelte': '<p>Lavoriamo in una cartella nuova con Claude.</p>'
		})
	).toEqual([]);
});

test('nessuna frase sul confine della cartella nel frontend (D16)', () => {
	expect(Object.keys(sorgenti).length).toBeGreaterThan(100);
	expect(trovate(sorgenti)).toEqual([]);
});
