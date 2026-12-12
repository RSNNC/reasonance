import { test, expect } from 'vitest';
import {
	cambioDiModello,
	disposizione,
	giorniDellaLinea,
	linea,
	tacche,
	titoloDelGiorno
} from '../src/lib/chat/linea';
import { ACCESSO_PERSO } from '../src/lib/transport/accesso-perso';
import type { UiMessage } from '../src/lib/chat/types';

// La linea del lavoro (porting, passo 0): dai messaggi di una chat, un punto per richiesta con l'esito, il cambio di
// modello, i ritorni e il giorno. Le ore sono del dispositivo: qui si costruiscono con l'ora locale, come le vede la
// persona.

const alle = (g: number, h: number, m: number, anno = 2026) =>
	new Date(anno, 10, g, h, m).getTime();

function domanda(id: string, extra: Partial<UiMessage> = {}): UiMessage {
	return {
		id,
		role: 'user',
		blocks: [
			{ kind: 'text', id: `${id}t`, role: 'user', sentences: ['Fai una pagina'], draft: '' }
		],
		...extra
	};
}
function risposta(id: string, extra: Partial<UiMessage> = {}): UiMessage {
	return {
		id,
		role: 'assistant',
		blocks: [{ kind: 'text', id: `${id}t`, role: 'assistant', sentences: ['Fatto.'], draft: '' }],
		...extra
	};
}
const errore = (id: string, code?: string): UiMessage =>
	risposta(id, {
		blocks: [{ kind: 'error', id: `${id}e`, message: 'Qualcosa non va', ...(code ? { code } : {}) }]
	});

test('una chat vuota non ha punti', () => {
	expect(linea([])).toEqual([]);
	expect(giorniDellaLinea([])).toEqual([]);
});

test('un punto per ogni richiesta, con la sua risposta, l’ora, il modello e la durata', () => {
	const punti = linea([
		domanda('d1', { at: alle(27, 18, 20), scelta: 'sub:sonnet' }),
		risposta('r1', { at: alle(27, 18, 21), modello: 'claude-sonnet-5-5', durata: 46_000 }),
		domanda('d2', { at: alle(27, 18, 30), scelta: 'sub:sonnet' }),
		risposta('r2')
	]);
	expect(punti.map((p) => [p.id, p.risposta, p.indice])).toEqual([
		['d1', 'r1', 0],
		['d2', 'r2', 2]
	]);
	expect(punti[0]).toMatchObject({
		at: alle(27, 18, 20),
		giorno: '2026-11-27',
		esito: 'fatto',
		scelta: 'sub:sonnet',
		modello: 'claude-sonnet-5-5',
		durata: 46_000,
		cambiati: 0,
		tornaQui: false,
		tornato: false,
		ritorni: []
	});
	expect(punti[0]!.cambio).toBeUndefined();
	expect(punti[1]!.modello).toBeUndefined();
});

test('gli esiti: fatto, errore, accesso perso, senza risposta, in corso', () => {
	const messaggi = [
		domanda('d1'),
		risposta('r1'),
		domanda('d2'),
		errore('r2'),
		domanda('d3'),
		errore('r3', ACCESSO_PERSO),
		domanda('d4'),
		domanda('d5')
	];
	expect(linea(messaggi).map((p) => p.esito)).toEqual([
		'fatto',
		'errore',
		'accesso-perso',
		'senza-risposta',
		'senza-risposta'
	]);
	// l'AI lavora: solo l'ultima richiesta è in corso
	expect(linea(messaggi, { inCorso: true }).map((p) => p.esito)).toEqual([
		'fatto',
		'errore',
		'accesso-perso',
		'senza-risposta',
		'in-corso'
	]);
	// in corso anche quando la risposta ha già cominciato ad arrivare
	expect(linea([domanda('d1'), risposta('r1')], { inCorso: true })[0]!.esito).toBe('in-corso');
});

test('un errore in mezzo ad altri blocchi conta; l’accesso perso vince sull’errore', () => {
	const r = risposta('r1', {
		blocks: [
			{ kind: 'text', id: 't', role: 'assistant', sentences: ['Comincio.'], draft: '' },
			{ kind: 'error', id: 'e1', message: 'rete' },
			{ kind: 'error', id: 'e2', message: 'Not logged in', code: ACCESSO_PERSO }
		]
	});
	expect(linea([domanda('d1'), r])[0]!.esito).toBe('accesso-perso');
});

test('il cambio di modello comincia con la richiesta che ha una scelta diversa dalla precedente', () => {
	const messaggi = [
		domanda('d1', { scelta: 'sub:sonnet' }),
		risposta('r1'),
		domanda('d2', { scelta: 'sub:sonnet' }),
		risposta('r2'),
		domanda('d3', { scelta: 'sub:opus' }),
		risposta('r3'),
		domanda('d4'), // una domanda senza scelta (chat di prima della #350) non cambia niente
		risposta('r4'),
		domanda('d5', { scelta: 'sub:default' })
	];
	expect(linea(messaggi).map((p) => p.cambio)).toEqual([
		undefined,
		undefined,
		{ da: 'sub:sonnet', a: 'sub:opus' },
		undefined,
		{ da: 'sub:opus', a: 'sub:default' }
	]);
	// la stessa regola della riga «Da qui risponde …» nella conversazione
	expect(cambioDiModello(messaggi, 4)).toEqual({ da: 'sub:sonnet', a: 'sub:opus' });
	expect(cambioDiModello(messaggi, 0)).toBeUndefined();
	expect(cambioDiModello(messaggi, 99)).toBeUndefined();
});

test('«Torna qui» solo sulle risposte che hanno cambiato dei file e hanno il loro punto', () => {
	const punti = linea([
		domanda('d1'),
		risposta('r1', { ripristino: { punto: 'p1', cambiati: 3 } }),
		domanda('d2'),
		risposta('r2', { ripristino: { punto: 'p2', cambiati: 0 } }),
		domanda('d3'),
		risposta('r3')
	]);
	expect(punti.map((p) => [p.cambiati, p.tornaQui])).toEqual([
		[3, true],
		[0, false],
		[0, false]
	]);
});

test('i ritorni: quello che vale toglie «Torna qui», quello annullato lo ridà', () => {
	const punti = linea([
		domanda('d1'),
		risposta('r1', {
			ripristino: {
				punto: 'p1',
				cambiati: 2,
				ritorni: [{ at: alle(27, 18, 40), annulla: 'a1', esito: '2 file tornano com’erano.' }]
			}
		}),
		domanda('d2'),
		risposta('r2', {
			ripristino: {
				punto: 'p2',
				cambiati: 1,
				ritorni: [{ at: alle(27, 18, 50), annulla: 'a2', annullato: alle(27, 18, 55) }]
			}
		}),
		domanda('d3'),
		// un ritorno della prima #353: senza il punto per annullarlo
		risposta('r3', { ripristino: { punto: 'p3', cambiati: 1, tornato: alle(26, 9, 0) } })
	]);
	expect(punti[0]).toMatchObject({ tornaQui: false, tornato: true });
	expect(punti[0]!.ritorni).toEqual([
		{ at: alle(27, 18, 40), annullabile: true, esito: '2 file tornano com’erano.' }
	]);
	expect(punti[1]).toMatchObject({ tornaQui: true, tornato: false });
	expect(punti[1]!.ritorni).toEqual([
		{ at: alle(27, 18, 50), annullabile: false, annullato: alle(27, 18, 55) }
	]);
	expect(punti[2]).toMatchObject({ tornaQui: false, tornato: true });
	expect(punti[2]!.ritorni).toEqual([{ at: alle(26, 9, 0), annullabile: false }]);
});

test('i giorni: «ieri · oggi», nell’ordine della chat', () => {
	const adesso = alle(27, 19, 0);
	const punti = linea([
		domanda('d1', { at: alle(26, 17, 0) }),
		risposta('r1'),
		domanda('d2', { at: alle(26, 18, 0) }),
		risposta('r2'),
		domanda('d3', { at: alle(27, 9, 0) }),
		risposta('r3')
	]);
	const giorni = giorniDellaLinea(punti, adesso);
	expect(giorni.map((g) => [g.chiave, g.titolo, g.punti.map((p) => p.id)])).toEqual([
		['2026-11-26', 'Ieri', ['d1', 'd2']],
		['2026-11-27', 'Oggi', ['d3']]
	]);
	// chi deve decidere se è oggi o ieri guarda il valore stabile, non la parola della testata (#383)
	expect(giorni.map((g) => g.quando)).toEqual(['ieri', 'oggi']);
});

test('i giorni più lontani hanno il loro nome, con l’anno se non è quello in corso', () => {
	const adesso = alle(27, 19, 0);
	const giorni = giorniDellaLinea(
		linea([domanda('d1', { at: alle(5, 10, 0, 2025) }), domanda('d2', { at: alle(20, 10, 0) })]),
		adesso
	);
	expect(giorni.map((g) => g.titolo)).toEqual(['Mercoledì 5 novembre 2025', 'Venerdì 20 novembre']);
	expect(giorni.map((g) => g.quando)).toEqual(['altro', 'altro']);
});

test('le richieste senza ora stanno nel giorno della richiesta prima, o in testa senza titolo', () => {
	const adesso = alle(27, 19, 0);
	const punti = linea([
		domanda('vecchia'),
		domanda('d1', { at: alle(27, 9, 0) }),
		domanda('senza-ora'),
		domanda('d2', { at: alle(27, 10, 0) })
	]);
	expect(punti[0]!.giorno).toBeUndefined();
	const giorni = giorniDellaLinea(punti, adesso);
	expect(giorni.map((g) => [g.chiave, g.titolo, g.punti.map((p) => p.id)])).toEqual([
		['', '', ['vecchia']],
		['2026-11-27', 'Oggi', ['d1', 'senza-ora', 'd2']]
	]);
});

test('la linea non tocca i messaggi', () => {
	const messaggi = [
		domanda('d1', { at: alle(27, 9, 0), scelta: 'sub:sonnet' }),
		risposta('r1', { ripristino: { punto: 'p', cambiati: 1, ritorni: [{ at: 1, annulla: 'a' }] } })
	];
	const prima = structuredClone(messaggi);
	giorniDellaLinea(linea(messaggi, { inCorso: true }));
	expect(messaggi).toEqual(prima);
});

// ---------- Porting, passo 3: la linea intera ----------

const scrive = (id: string, file: string): UiMessage =>
	risposta(id, {
		blocks: [
			{
				kind: 'tool_use',
				id: `${id}w`,
				toolName: 'Write',
				input: { file_path: `/p/${file}`, content: 'a\nb' },
				toolUseId: `${id}u`
			},
			{ kind: 'tool_result', id: `${id}r`, output: '', isError: false, toolUseId: `${id}u` }
		]
	});

test('il punto fermato, e quello senza il suo punto di ripristino', () => {
	const punti = linea([
		domanda('d1', { at: alle(27, 9, 0) }),
		risposta('r1', { fermata: true }),
		domanda('d2', { at: alle(27, 9, 5) }),
		scrive('r2', 'index.html'),
		domanda('d3', { at: alle(27, 9, 9) }),
		{ ...scrive('r3', 'stile.css'), ripristino: { punto: 'p3', cambiati: 1 } }
	]);
	expect(punti.map((p) => p.esito)).toEqual(['fermato', 'fatto', 'fatto']);
	// ha scritto index.html ma il punto di ripristino non c'è: da lì non si torna
	expect(punti.map((p) => p.senzaPunto)).toEqual([false, true, false]);
	expect(punti[1]!.file).toEqual(['/p/index.html']);
	expect(punti.map((p) => p.tornaQui)).toEqual([false, false, true]);
	// un errore vince sulla fermata
	expect(linea([domanda('d'), { ...errore('r'), fermata: true }])[0]!.esito).toBe('errore');
});

// c P14: la cartella troppo grande ha il suo motivo (quello del lato Rust): la scheda lo dice, non «o non si è potuta fotografare»
test('il punto senza il suo punto di ripristino porta il motivo che la risposta ricorda', () => {
	const [p, q] = linea([
		domanda('d1', { at: alle(27, 9, 0) }),
		{ ...scrive('r1', 'index.html'), senzaPunto: 'la cartella ha più di 100.000 file' },
		domanda('d2', { at: alle(27, 9, 5) }),
		scrive('r2', 'stile.css')
	]);
	expect(p!.senzaPunto).toBe(true);
	expect(p!.perche).toBe('la cartella ha più di 100.000 file');
	// senza il motivo (una risposta di prima) la scheda tiene la frase generica
	expect(q!.senzaPunto).toBe(true);
	expect(q!.perche).toBeUndefined();
});

test('il punto in corso non è mai «senza punto»: il punto di ripristino può arrivare dopo', () => {
	const [p] = linea([domanda('d1', { at: alle(27, 9, 0) }), scrive('r1', 'a.txt')], {
		inCorso: true
	});
	expect(p!.esito).toBe('in-corso');
	expect(p!.senzaPunto).toBe(false);
});

test('la disposizione: il tempo da sinistra a destra, la testina adesso, i punti che non si toccano', () => {
	const adesso = alle(27, 10, 0);
	const punti = linea([
		domanda('d1', { at: alle(27, 9, 0) }),
		risposta('r1', { durata: 600_000 }),
		domanda('d2', { at: alle(27, 9, 30) }),
		risposta('r2'),
		domanda('d3', { at: alle(27, 9, 30) + 1000 }),
		risposta('r3')
	]);
	const d = disposizione(punti, { adesso, passo: 0.05 });
	expect(d.pos[0]).toBeCloseTo(0.02, 5);
	// a metà del tempo: a metà della linea
	expect(d.pos[1]).toBeCloseTo(0.02 + 0.95 * 0.5, 2);
	// un secondo dopo: spostato di un passo, non sopra
	expect(d.pos[2]! - d.pos[1]!).toBeCloseTo(0.05, 5);
	// il tratto dura dieci minuti: un sesto della linea
	expect(d.fine[0]! - d.pos[0]!).toBeCloseTo(0.95 / 6, 2);
	expect(d.testina).toBe(0.97);
	expect(d.salti).toEqual([]);
	// un ritorno di adesso sta sulla testina
	expect(d.quando(adesso)).toBeCloseTo(0.97, 5);
});

test('la disposizione con ieri e oggi: ieri prende il 30% della linea, il salto fra i due', () => {
	const adesso = alle(27, 10, 0);
	const punti = linea([
		domanda('d1', { at: alle(26, 18, 0) }),
		risposta('r1'),
		domanda('d2', { at: alle(26, 19, 0) }),
		risposta('r2'),
		domanda('d3', { at: alle(27, 9, 0) }),
		risposta('r3')
	]);
	const d = disposizione(punti, { adesso, passo: 0.01 });
	expect(d.salti).toHaveLength(1);
	expect(d.salti[0]).toMatchObject({ da: 'Ieri', a: 'Oggi', daQuando: 'ieri', aQuando: 'oggi' });
	// ieri: dal primo all'ultimo punto, nel 30% dello spazio
	expect(d.pos[1]! - d.pos[0]!).toBeCloseTo((0.97 - 0.02 - 0.04) * 0.3, 2);
	expect(d.salti[0]!.pos).toBeGreaterThan(d.pos[1]!);
	expect(d.salti[0]!.pos).toBeLessThan(d.pos[2]!);
});

test('troppi punti per la larghezza, o senza le ore: in fila con lo stesso passo', () => {
	const tanti = linea(
		Array.from({ length: 30 }, (_, i) => domanda(`d${i}`, { at: alle(27, 9, 0) + i * 1000 }))
	);
	const d = disposizione(tanti, { adesso: alle(27, 9, 1), passo: 0.1 });
	const passi = d.pos.slice(1).map((p, i) => p - d.pos[i]!);
	expect(Math.max(...passi) - Math.min(...passi)).toBeLessThan(1e-9);
	const senzaOre = disposizione(linea([domanda('a'), domanda('b')]));
	expect(senzaOre.pos[1]).toBeGreaterThan(senzaOre.pos[0]!);
});

// ---------- Le tacche delle ore e il giorno sopra la linea (percorso-v1.8.6, minore 14 del giudizio) ----------

const punto = (id: string, at: number, fine?: number): UiMessage[] => [
	domanda(id, { at }),
	risposta(`r${id}`, { at: at + 1000, ...(fine ? { durata: fine - at } : {}) })
];

test('le tacche: una al minuto, ogni cinque più alta, dentro il pezzo di linea del giorno', () => {
	const m = [...punto('a', alle(27, 18, 31), alle(27, 18, 33)), ...punto('b', alle(27, 18, 36))];
	const adesso = alle(27, 18, 41);
	const d = disposizione(linea(m), { adesso });
	expect(d.pezzi).toHaveLength(1);
	const t = tacche(d.pezzi, 1000, 8);
	expect(t.length).toBeGreaterThanOrEqual(10); // da 18:31 a 18:41: undici minuti
	expect(t.every((x) => x.t % 60_000 === 0)).toBe(true);
	// le tacche vanno da sinistra a destra, dentro la linea
	for (let i = 1; i < t.length; i++) expect(t[i]!.pos).toBeGreaterThan(t[i - 1]!.pos);
	expect(t[0]!.pos).toBeGreaterThanOrEqual(0);
	expect(t.at(-1)!.pos).toBeLessThanOrEqual(1);
	// quelle alte sono i minuti multipli di cinque
	for (const x of t) expect(x.cinque).toBe(new Date(x.t).getMinutes() % 5 === 0);
});

test('le tacche: se la linea copre ore, il passo cresce e le tacche restano distinte', () => {
	const m = [...punto('a', alle(27, 9, 0), alle(27, 9, 5)), ...punto('b', alle(27, 17, 30))];
	const d = disposizione(linea(m), { adesso: alle(27, 18, 0) });
	const t = tacche(d.pezzi, 800, 8);
	expect(t.length).toBeGreaterThan(0);
	for (let i = 1; i < t.length; i++)
		expect((t[i]!.pos - t[i - 1]!.pos) * 800).toBeGreaterThanOrEqual(8 - 1e-6);
	// nove ore a 800 px: mai una tacca al minuto
	expect(t.length).toBeLessThan(80);
});

test('le tacche: senza ore (le chat vecchissime) o senza larghezza non ce ne sono', () => {
	const senzaOre = [domanda('a'), risposta('ra')];
	expect(tacche(disposizione(linea(senzaOre)).pezzi, 800, 8)).toEqual([]);
	const d = disposizione(linea(punto('a', alle(27, 18, 31))), { adesso: alle(27, 18, 40) });
	expect(tacche(d.pezzi, 0, 8)).toEqual([]);
});

test('le tacche: con due giorni non ce ne sono nel salto della notte', () => {
	const m = [...punto('a', alle(26, 21, 0), alle(26, 21, 4)), ...punto('b', alle(27, 18, 31))];
	const d = disposizione(linea(m), { adesso: alle(27, 18, 40) });
	expect(d.pezzi).toHaveLength(2);
	const t = tacche(d.pezzi, 1000, 8);
	const [ieri, oggi] = d.pezzi;
	for (const x of t) {
		const dentro = (p: { da: number; a: number }) => x.pos >= p.da - 1e-9 && x.pos <= p.a + 1e-9;
		expect(dentro(ieri!) || dentro(oggi!)).toBe(true);
	}
});

test('la riga sopra la linea dice il giorno', () => {
	const adesso = alle(27, 18, 40);
	const oggi = linea([...punto('a', alle(27, 18, 31))]);
	const t = titoloDelGiorno(oggi, adesso);
	expect(t).toMatch(/^Oggi, \p{L}+ 27 novembre$/u);
	const duegiorni = linea([...punto('a', alle(26, 21, 0)), ...punto('b', alle(27, 18, 31))]);
	expect(titoloDelGiorno(duegiorni, adesso)).toBe('Ieri e oggi');
	const ieri = linea([...punto('a', alle(26, 21, 0))]);
	expect(titoloDelGiorno(ieri, adesso)).toBe('Ieri');
	expect(titoloDelGiorno([], adesso)).toBe('Oggi');
});
