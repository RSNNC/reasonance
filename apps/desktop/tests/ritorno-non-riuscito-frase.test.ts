import { describe, expect, test } from 'vitest';
import rust from '../src-tauri/parole/it.json';
import interfaccia from '../messages/it.json';
// il lato Rust finto delle prove (e2e): deve dire lo stesso del lato Rust vero
import computerSorgente from '../e2e/personas/computer.ts?raw';

/**
 * Revisione estetica, secondo sguardo: «Non sono tornato indietro: Non ho potuto rimettere: forse è aperto…» (la maiuscola dopo
 * i due punti, e il «non» detto due volte). Il motivo arriva dal lato Rust come frase intera e la riga della conversazione gli
 * mette davanti «Non sono tornato indietro: » o «Non ho potuto annullare: »: perciò la frase del motivo è pensata per stare
 * dopo i due punti (minuscola, senza ripetere il «non ho potuto»). Mai un ritocco del testo mostrato: dipenderebbe dalla lingua.
 */
const MOTIVI = [
	'rust_ripristino_rimettere_permesso',
	'rust_ripristino_rimettere_permesso_file',
	'rust_ripristino_rimettere_errore',
	'rust_ripristino_rimettere_errore_file'
] as const;
const PRIMA = [
	interfaccia.conversazione_ritorno_non_riuscito,
	interfaccia.conversazione_annullo_non_riuscito
];

describe('i motivi del ritorno che non riesce stanno dopo i due punti', () => {
	test.each(MOTIVI)('%s: minuscola, e non ripete «non ho potuto»', (chiave) => {
		const frase = (rust as Record<string, string>)
			[chiave]!.replace('{rel}', 'index.html')
			.replace('{e}', 'x');
		expect(frase).toMatch(/^\p{Ll}/u);
		expect(frase).not.toMatch(/^non (ho potuto|sono tornato)/i);
	});
	test('la riga intera: dopo i due punti non c’è una maiuscola né un secondo «Non»', () => {
		for (const modello of PRIMA)
			for (const chiave of MOTIVI) {
				const riga = modello.replace(
					'{motivo}',
					(rust as Record<string, string>)
						[chiave]!.replace('{rel}', 'index.html')
						.replace('{e}', 'x')
				);
				expect(riga).toMatch(/^[^:]+: \p{Ll}/u);
				expect(riga.match(/\bNon\b/g)?.length ?? 0).toBe(1);
			}
	});
	test('il lato Rust finto delle prove dice la stessa frase del vero', () => {
		const vera = (rust as Record<string, string>).rust_ripristino_rimettere_permesso_file!.replace(
			'{rel}',
			'index.html'
		);
		expect(computerSorgente).toContain(vera);
	});
});
