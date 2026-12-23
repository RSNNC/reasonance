import { test, expect } from 'vitest';
import pilota from '../src/lib/preview/pilot.ts?raw';
import conducente from '../src/lib/preview/pilot-driver.ts?raw';
import passaggio from '../src/lib/chat/passaggio.ts?raw';

// La regola del progetto (16/07/2026, #264): tutto ciò che Reasonance manda ai modelli è in inglese. Il pilota
// dell'anteprima risponde al modello (l'albero della pagina, gli esiti, gli errori): era tutto in italiano fino al
// 05/11/2026. La guardia gemella lato Rust è `src-tauri/src/verso_i_modelli.rs`. Dal #345 ci sta anche la nota che
// l'AI riceve quando la chat passa a lei (`passaggio.ts`).

const PAROLE = new Set(
	(
		'il lo la le gli di del della delle dello dei degli che per una uno con alla nella sono oppure cartella ' +
		'percorso testo nome ruolo contenuto pagina riferimento elemento campo rete anteprima atteso invano ' +
		'cliccato scritto caricato comparso disabilitato selezionato obbligatorio espanso richiuso valore'
	).split(' ')
);

/** La parola che fa sembrare italiano un testo, se c'è. */
function sembraItaliano(testo: string): string | undefined {
	const accento = /[àèéìòù]/i.exec(testo);
	if (accento) return accento[0];
	return testo
		.toLowerCase()
		.split(/[^\p{L}]+/u)
		.find((p) => PAROLE.has(p));
}

/** Le frasi tra apici, virgolette o backtick fuori dai commenti; le parole sole (chiavi, selettori) no. */
function frasi(sorgente: string): string[] {
	const senzaCommenti = sorgente
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.split('\n')
		.filter((r) => !r.trim().startsWith('//'))
		.map((r) => r.replace(/\s\/\/.*$/, ''))
		.join('\n');
	const out: string[] = [];
	for (const m of senzaCommenti.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)) {
		const f = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, 'X');
		if (f.includes(' ')) out.push(f);
	}
	return out;
}

test('il pilota dell’anteprima e la nota del passaggio rispondono ai modelli in inglese', () => {
	const sbagli = [
		['pilot.ts', pilota],
		['pilot-driver.ts', conducente],
		['passaggio.ts', passaggio]
	].flatMap(([file, src]) =>
		frasi(src!).flatMap((f) => {
			const p = sembraItaliano(f);
			return p ? [`${file}: «${p}» in ${JSON.stringify(f)}`] : [];
		})
	);
	expect(sbagli).toEqual([]);
});

test('la controprova: le frasi di prima la guardia le avrebbe prese', () => {
	for (const vecchia of [
		"riferimento «e3» sconosciuto: i ref valgono per l'ultimo «guarda». Rifallo.",
		'nessuna anteprima aperta su cui agire',
		'cliccato button "Entra"',
		'atteso invano per 5000ms.'
	])
		expect(sembraItaliano(vecchia), vecchia).toBeDefined();
	expect(sembraItaliano('the live preview did not answer')).toBeUndefined();
});
