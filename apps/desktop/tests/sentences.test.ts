import { test, expect } from 'vitest';
import { extractSentences } from '../src/lib/chat/sentences';

test('estrae le frasi complete e lascia il resto incompleto', () => {
	const { sentences, rest } = extractSentences('Ciao mondo. Come stai');
	expect(sentences).toEqual(['Ciao mondo. ']);
	expect(rest).toBe('Come stai');
});

test('senza terminatore non finalizza nulla (tutto resta draft)', () => {
	const { sentences, rest } = extractSentences('sto ancora scrivendo');
	expect(sentences).toEqual([]);
	expect(rest).toBe('sto ancora scrivendo');
});

test('estrae più frasi in una passata', () => {
	const { sentences, rest } = extractSentences('Uno. Due! Tre? quattro');
	expect(sentences).toEqual(['Uno. ', 'Due! ', 'Tre? ']);
	expect(rest).toBe('quattro');
});

test('il newline termina una frase', () => {
	const { sentences } = extractSentences('riga uno\nriga due\n');
	expect(sentences).toHaveLength(2);
});

// #376: un punto dentro una parola non chiude la frase (i nomi dei file, le versioni, gli indirizzi)
test('il punto dentro un nome di file, una versione o un indirizzo non spezza la frase', () => {
	const { sentences, rest } = extractSentences(
		'La relazione è in `Disputatio_Canina.docx` e le fonti in `appunti.md`. Ho usato opencode 1.19.5 e example.com. Poi'
	);
	expect(sentences).toEqual([
		'La relazione è in `Disputatio_Canina.docx` e le fonti in `appunti.md`. ',
		'Ho usato opencode 1.19.5 e example.com. '
	]);
	expect(rest).toBe('Poi');
});

test('un nome di file spezzato fra due pezzi del flusso resta intero', () => {
	const primo = extractSentences('Scrivo index.');
	expect(primo.sentences, 'il punto in fondo aspetta il pezzo dopo').toEqual([]);
	const secondo = extractSentences(primo.rest + 'html e basta. Fatto');
	expect(secondo.sentences).toEqual(['Scrivo index.html e basta. ']);
	expect(secondo.rest).toBe('Fatto');
});

test('la frase finisce anche dopo le virgolette o la parentesi che chiudono', () => {
	expect(extractSentences('Ha detto «va bene.» Poi').sentences).toEqual(['Ha detto «va bene.» ']);
	expect(extractSentences('(vedi sopra.) Poi').sentences).toEqual(['(vedi sopra.) ']);
});
