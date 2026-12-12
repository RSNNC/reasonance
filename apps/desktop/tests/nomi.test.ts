import { test, expect } from 'vitest';
import { accorcia, nomeBreve } from '../src/lib/chat/nomi';

// Porting, passo 2, fedeltà A1: il nome proposto al primo invio è breve e leggibile, a parole intere; i titoli si
// accorciano su una parola, con i puntini.

test('il nome proposto: la cosa chiesta, senza la mezza frase dopo i due punti', () => {
	expect(nomeBreve('Fammi una pagina per il mio ristorante: orari, menù e come prenotare')).toBe(
		'Pagina per il mio ristorante'
	);
	expect(nomeBreve('Scrivimi una relazione sui cani, con due immagini')).toBe('Relazione sui cani');
	expect(nomeBreve('Puoi farmi il curriculum in una pagina?')).toBe('Curriculum in una pagina');
	expect(nomeBreve('Metti in ordine i preventivi del mese')).toBe(
		'In ordine i preventivi del mese'
	);
});

test('il nome proposto non taglia mai a metà parola, e c’è sempre', () => {
	const n = nomeBreve(
		'Costruisci un gestionale completo per la contabilità della associazione sportiva'
	);
	expect(n.length).toBeLessThanOrEqual(32);
	expect('Gestionale completo per la contabilità della associazione sportiva'.startsWith(n)).toBe(
		true
	);
	expect(n.endsWith(' ')).toBe(false);
	expect(nomeBreve('   ')).toBe('Progetto');
	expect(nomeBreve('Fammi')).toBe('Progetto');
});

test('i titoli si accorciano su una parola intera, con i puntini', () => {
	expect(accorcia('Fammi una pagina per il mio ristorante: orari, menù e come prenotare', 48)).toBe(
		'Fammi una pagina per il mio ristorante: orari…'
	);
	expect(accorcia('Breve', 48)).toBe('Breve');
});

test('un saluto con la virgola non è il nome; «Ciao mondo» sì', () => {
	expect(nomeBreve('Ciao, fammi un sito per la palestra')).toBe('Sito per la palestra');
	expect(nomeBreve('Ciao mondo')).toBe('Ciao mondo');
});

test('un nome che comincia con l’articolo resta com’è', () => {
	expect(nomeBreve('Il mio sito')).toBe('Il mio sito');
	expect(nomeBreve('La mia app')).toBe('La mia app');
});
