import { test, expect } from 'vitest';
import {
	eUnProvino,
	genereDi,
	principale,
	relativo,
	senzaPagina,
	sitoStatico,
	type AlberoDelPunto
} from '../src/lib/file/comEra.svelte';
import { disposizione, linea } from '../src/lib/chat/linea';
import type { UiMessage } from '../src/lib/chat/types';

// «Guarda com'era» (#387): che cosa è un file, quale file dice com'era il lavoro in un punto, se il punto ha una pagina da
// ridisegnare, e come la linea porta il punto di ripristino di ogni richiesta.

const file = (percorso: string, modificato = 0, siLegge = true) => ({
	percorso,
	byte: 10,
	modificato,
	siLegge
});
const albero = (...f: ReturnType<typeof file>[]): AlberoDelPunto => ({
	creato: 1_700_000_000_000,
	file: f,
	cartelle: []
});

test('il genere di un file dal nome', () => {
	expect(genereDi('index.html')).toBe('testo');
	expect(genereDi('src/app.ts')).toBe('testo');
	expect(genereDi('README.md')).toBe('markdown');
	expect(genereDi('foto/mare.JPG')).toBe('immagine');
	expect(genereDi('logo.svg')).toBe('immagine');
	expect(genereDi('curriculum.docx')).toBe('altro');
	expect(genereDi('bilancio.xlsx')).toBe('altro');
	expect(genereDi('installa.AppImage')).toBe('programma');
});

test('un sito statico ha index.html e non ha package.json', () => {
	expect(sitoStatico(albero(file('index.html'), file('stile.css')))).toBe(true);
	// uno che va costruito non si ridisegna dai sorgenti
	expect(sitoStatico(albero(file('index.html'), file('package.json')))).toBe(false);
	// un index.html che non si sa com'era (troppo grande) non c'è
	expect(sitoStatico(albero(file('index.html', 0, false)))).toBe(false);
	expect(sitoStatico(albero(file('note.md')))).toBe(false);
});

test('perché la pagina di un punto non c’è', () => {
	expect(senzaPagina(albero())).toBe('vuota');
	expect(senzaPagina(albero(file('index.html'), file('package.json')))).toBe('da-costruire');
	expect(senzaPagina(albero(file('note.md')))).toBe('nessuna');
	expect(senzaPagina(albero(file('package.json')))).toBe('nessuna');
});

test('il file che dice com’era il lavoro: la pagina, poi l’ultimo toccato che c’era, poi il più recente', () => {
	// un sito: la pagina, anche se l'ultima cosa toccata è il foglio di stile
	const sito = albero(file('index.html', 5), file('stile.css', 9));
	expect(principale(sito, ['index.html', 'stile.css'])?.percorso).toBe('index.html');
	// un documento: l'ultimo file che la richiesta di prima ha toccato e che allora c'era (i nomi in ordine di tocco)
	const cartella = albero(file('a.md', 1), file('b.md', 2), file('c.md', 3));
	expect(principale(cartella, ['a.md', 'non-c-era.md'])?.percorso).toBe('a.md');
	expect(principale(cartella, ['a.md', 'b.md'])?.percorso).toBe('b.md');
	// senza indicazioni: il più recente; a parità, l'ordine dei nomi
	expect(principale(cartella)?.percorso).toBe('c.md');
	expect(principale(albero(file('z.md', 4), file('a.md', 4)))?.percorso).toBe('a.md');
	// mai un programma, mai un file che non si sa com'era
	expect(principale(albero(file('x.AppImage', 9), file('n.md', 1)))?.percorso).toBe('n.md');
	expect(principale(albero(file('grande.bin', 9, false)))).toBeUndefined();
	expect(principale(albero())).toBeUndefined();
});

test('una cartella fatta soprattutto di foto è un provino', () => {
	const foto = (n: number) => Array.from({ length: n }, (_, i) => file(`m${i}.jpg`));
	expect(eUnProvino(albero(...foto(4), file('note.txt')))).toBe(true);
	expect(eUnProvino(albero(...foto(2)))).toBe(false); // due foto non sono un provino
	expect(
		eUnProvino(albero(...foto(3), file('a.md'), file('b.md'), file('c.md'), file('d.md')))
	).toBe(false);
});

test('un percorso dell’AI come lo conosce la cartella, o niente se sta fuori', () => {
	const base = '/home/persona/progetti/sito';
	expect(relativo(base, `${base}/index.html`)).toBe('index.html');
	expect(relativo(`${base}/`, `${base}/css/stile.css`)).toBe('css/stile.css');
	expect(relativo(base, 'css/stile.css')).toBe('css/stile.css');
	expect(relativo(base, './index.html')).toBe('index.html');
	expect(relativo(base, '/etc/passwd')).toBeNull();
	expect(relativo(base, '../altro/file.txt')).toBeNull();
	expect(relativo(base, '~/Documenti/x.md')).toBeNull();
	expect(relativo(base, `${base}-altro/x.md`)).toBeNull(); // una cartella che comincia allo stesso modo non è la stessa
	expect(relativo(undefined, 'x.md')).toBeNull();
});

// ---------- La linea porta il punto di ripristino ----------

const domanda = (id: string): UiMessage => ({
	id,
	role: 'user',
	blocks: [{ kind: 'text', id: `${id}t`, role: 'user', sentences: ['Fai'], draft: '' }]
});
const risposta = (id: string, extra: Partial<UiMessage> = {}): UiMessage => ({
	id,
	role: 'assistant',
	blocks: [{ kind: 'text', id: `${id}t`, role: 'assistant', sentences: ['Fatto.'], draft: '' }],
	...extra
});

test('ogni punto porta il punto di ripristino della sua risposta, anche senza file cambiati', () => {
	const punti = linea([
		domanda('d1'),
		risposta('r1', { ripristino: { punto: '1730000000000-001', cambiati: 2 } }),
		domanda('d2'),
		risposta('r2', { ripristino: { punto: '1730000000000-002', cambiati: 0 } }),
		domanda('d3'),
		risposta('r3')
	]);
	expect(punti.map((p) => p.punto)).toEqual(['1730000000000-001', '1730000000000-002', undefined]);
	// «Torna qui» solo dove i file sono cambiati; da guardare c'è anche l'altro
	expect(punti.map((p) => p.tornaQui)).toEqual([true, false, false]);
});

test('il punto del turno in corso si vede subito, la risposta lo ricorderà a fine turno', () => {
	const messaggi = [
		domanda('d1'),
		risposta('r1', { ripristino: { punto: 'p1', cambiati: 1 } }),
		domanda('d2')
	];
	const [primo, secondo] = linea(messaggi, { inCorso: true, puntoInCorso: 'p2' });
	expect(primo!.punto).toBe('p1');
	expect(secondo!.punto).toBe('p2');
	// un turno che non è in corso non prende il punto del turno in corso
	expect(linea(messaggi, { inCorso: false, puntoInCorso: 'p2' })[1]!.punto).toBeUndefined();
});

test('con le figurine l’ultimo punto lascia il posto a quella di adesso', () => {
	const punti = linea([
		domanda('d1'),
		risposta('r1'),
		domanda('d2'),
		risposta('r2'),
		domanda('d3'),
		risposta('r3')
	]).map((p, i) => ({ ...p, at: Date.now() - (3 - i) * 60_000 }));
	const senza = disposizione(punti, { passo: 0.1 });
	const con = disposizione(punti, { passo: 0.1, massimo: 0.6 });
	expect(senza.pos.at(-1)!).toBeGreaterThan(0.6);
	expect(con.pos.at(-1)!).toBeLessThanOrEqual(0.6 + 1e-9);
	// i punti non si toccano mai, qualunque sia il massimo
	for (let i = 1; i < con.pos.length; i++)
		expect(con.pos[i]! - con.pos[i - 1]!).toBeGreaterThanOrEqual(0.1 - 1e-9);
});
