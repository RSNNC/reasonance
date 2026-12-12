import { test, expect } from 'vitest';
import {
	esitoInParole,
	fileDelPiano,
	soloIlRitorno,
	notaPerIlModello,
	notaRitornoAnnullato,
	pianoInParole,
	quanti,
	ricordaIlRitorno,
	ritorniDi,
	risposteTornateIndietro,
	ritornoInCorso,
	type Piano,
	type RicordoRipristino
} from '../src/lib/file/ripristino.svelte';

// #353 — «Torna a prima di questa risposta»: le frasi della conferma e dell'avviso, e la nota per il modello.

const piano = (p: Partial<Piano>): Piano => ({
	tornano: [],
	rimessi: [],
	tolti: [],
	nonTornano: [],
	...p
});

test('la conferma dice che cosa cambia, una riga per tipo, coi nomi dei file', () => {
	expect(
		pianoInParole(piano({ tornano: ['index.html'], tolti: ['stile.css', 'js/app.js'] }))
	).toEqual([
		{ frase: '1 file torna come prima', nomi: ['index.html'], altri: 0 },
		{ frase: '2 file nuovi si tolgono', nomi: ['stile.css', 'js/app.js'], altri: 0 }
	]);
	expect(pianoInParole(piano({ rimessi: ['note.md'] }))).toEqual([
		{ frase: '1 file cancellato torna', nomi: ['note.md'], altri: 0 }
	]);
});

test('oltre tre file: i primi tre, e «altri N»', () => {
	const [r] = pianoInParole(piano({ tornano: ['a', 'b', 'c', 'd', 'e'] }));
	expect(r).toEqual({ frase: '5 file tornano come prima', nomi: ['a', 'b', 'c'], altri: 2 });
});

test('i file troppo grandi si dicono: restano come sono, e non contano fra quelli che cambiano', () => {
	const p = piano({ tornano: ['a.txt'], nonTornano: ['video.mp4'] });
	expect(quanti(p)).toBe(1);
	expect(pianoInParole(p).at(-1)).toEqual({
		frase: "1 file resta com'è adesso: è troppo grande per il punto di ripristino",
		nomi: ['video.mp4'],
		altri: 0
	});
});

test("l'avviso dice l'esito in una frase", () => {
	expect(esitoInParole(piano({ tornano: ['a'], tolti: ['b'] }))).toBe(
		'1 file tornato come prima, 1 file nuovo tolto.'
	);
	expect(esitoInParole(piano({ tornano: ['a', 'b'], rimessi: ['c', 'd'] }))).toBe(
		'2 file tornati come prima, 2 file cancellati rimessi.'
	);
	expect(esitoInParole(piano({}))).toBe('I file erano già come prima.');
});

test('la nota per il modello è in inglese, dice che non è della persona e quale risposta', () => {
	// verso i modelli si parla inglese (CLAUDE.md): la nota intera, parola per parola; solo la domanda è della persona
	expect(notaPerIlModello('Fai   tutto\nrosso')).toBe(
		'[Note from Reasonance, not written by the user: the user restored the project files to how they were before ' +
			'your reply to "Fai tutto rosso". Every file change made after that point is gone. Do not assume your earlier ' +
			'edits are still there: read the files again before relying on them.]'
	);
});

test('una domanda lunga si accorcia; senza domanda la nota resta sensata', () => {
	const lunga = 'parola '.repeat(40);
	const nota = notaPerIlModello(lunga);
	expect(nota).toMatch(/before your reply to "(parola ){10,}.*…"/);
	expect(nota.length).toBeLessThan(500);
	expect(notaPerIlModello('')).toContain('before one of your earlier replies');
});

// #381 — i ritorni restano nella storia: ognuno col suo punto per annullarlo; quello delle chat della prima #353 si legge
// come un ritorno che non si annulla.
test('i ritorni di una risposta, compreso quello della prima #353, e quello che vale adesso', () => {
	const vecchio: RicordoRipristino = { punto: 'p1', cambiati: 2, tornato: 1000 };
	expect(ritorniDi(vecchio)).toEqual([{ at: 1000 }]);
	expect(ritornoInCorso(vecchio)).toEqual({ at: 1000 });
	ricordaIlRitorno(vecchio, { at: 2000, annulla: 'p2', esito: "1 file tornato com'era." });
	expect(vecchio).toEqual({
		punto: 'p1',
		cambiati: 2,
		ritorni: [{ at: 1000 }, { at: 2000, annulla: 'p2', esito: "1 file tornato com'era." }]
	});
	vecchio.ritorni![1]!.annullato = 3000;
	expect(ritornoInCorso(vecchio)).toBeUndefined();
	expect(ritorniDi(undefined)).toEqual([]);
	expect(ritorniDi({ punto: 'p', cambiati: 1 })).toEqual([]);
});

test('annullato un ritorno già detto al modello, il modello lo sa: la nota in inglese, parola per parola', () => {
	expect(notaRitornoAnnullato('Fai tutto rosso')).toBe(
		'[Note from Reasonance, not written by the user: the user undid the earlier restore of the project files to how ' +
			'they were before your reply to "Fai tutto rosso". The files are back to how they were before that restore, ' +
			'including the edits it had removed. Read the files again before relying on them.]'
	);
	expect(notaRitornoAnnullato('')).toContain('before one of your earlier replies.');
});

// c P19: dopo un ritorno «il lavoro com'è adesso» non conta i file delle risposte tolte, ma conta quelle arrivate dopo il ritorno
test('le risposte tornate indietro: quella a cui si è tornati e le successive; non quelle arrivate dopo il ritorno', () => {
	const m = (role: string, at: number, ripristino?: RicordoRipristino) => ({
		role,
		at,
		ripristino
	});
	const messaggi = [
		m('user', 10),
		m('assistant', 11, { punto: 'p1', cambiati: 1 }),
		m('user', 20),
		m('assistant', 21, { punto: 'p2', cambiati: 2, ritorni: [{ at: 100, annulla: 'x' }] }),
		m('user', 30),
		m('assistant', 31, { punto: 'p3', cambiati: 1 }),
		m('user', 200),
		m('assistant', 201, { punto: 'p4', cambiati: 1 })
	];
	// si è tornati (alle 100) a prima della seconda risposta: la seconda e la terza non ci sono più; la quarta è nata dopo
	expect([...risposteTornateIndietro(messaggi)].sort()).toEqual([3, 5]);
	// un ritorno annullato non toglie niente
	const annullato = [
		...messaggi.slice(0, 3),
		m('assistant', 21, {
			punto: 'p2',
			cambiati: 2,
			ritorni: [{ at: 100, annulla: 'x', annullato: 150 }]
		}),
		...messaggi.slice(4)
	];
	expect(risposteTornateIndietro(annullato).size).toBe(0);
	expect(risposteTornateIndietro([]).size).toBe(0);
});

// #392 — «Annulla il ritorno» agisce subito solo quando rimette ciò che il ritorno aveva cambiato, e non altro.

test('i file di un piano: quelli che tornano, si rimettono e si tolgono, ognuno una volta', () => {
	expect(
		fileDelPiano(
			piano({ tornano: ['a.html', 'b.css'], rimessi: ['b.css', 'c.js'], tolti: ['d.txt'] })
		)
	).toEqual(['a.html', 'b.css', 'c.js', 'd.txt']);
	expect(fileDelPiano(piano({ nonTornano: ['grande.bin'] }))).toEqual([]);
});

test('annullare un ritorno è «solo il ritorno» se i file che cambierebbero sono tutti del ritorno', () => {
	const delRitorno = ['index.html', 'stile.css'];
	// l'annullamento rimette esattamente ciò che il ritorno aveva toccato
	expect(
		soloIlRitorno(piano({ tornano: ['index.html'], rimessi: ['stile.css'] }), delRitorno)
	).toBe(true);
	// anche un pezzo solo di ciò che il ritorno aveva toccato (un file è già com'era)
	expect(soloIlRitorno(piano({ tornano: ['index.html'] }), delRitorno)).toBe(true);
});

test('se dopo il ritorno è cambiato altro (una risposta arrivata dopo, un file toccato a mano) non è solo il ritorno', () => {
	const delRitorno = ['index.html', 'stile.css'];
	expect(soloIlRitorno(piano({ tornano: ['index.html', 'nuovo.js'] }), delRitorno)).toBe(false);
	expect(soloIlRitorno(piano({ tolti: ['altro.md'] }), delRitorno)).toBe(false);
	expect(soloIlRitorno(piano({ rimessi: ['stile.css', 'letto-a-mano.txt'] }), delRitorno)).toBe(
		false
	);
});

test('un piano vuoto non è «solo il ritorno»: non c’è niente da rimettere e la riga lo dice', () => {
	expect(soloIlRitorno(piano({}), ['index.html'])).toBe(false);
	expect(soloIlRitorno(piano({ nonTornano: ['grande.bin'] }), ['grande.bin'])).toBe(false);
});

test('il ritorno ricorda i suoi file, e quelli di prima della #392 no', () => {
	const r: RicordoRipristino = { punto: 'p1', cambiati: 1 };
	ricordaIlRitorno(r, { at: 1, annulla: 'p2', file: ['index.html'] });
	ricordaIlRitorno(r, { at: 2, annulla: 'p3' });
	expect(ritorniDi(r).map((x) => x.file)).toEqual([['index.html'], undefined]);
});
