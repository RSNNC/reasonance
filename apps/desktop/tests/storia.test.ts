import { test, expect } from 'vitest';
import { storia, type VoceStoria } from '../src/lib/chat/lavoro';
import { giorno, ora, quandoGiorno } from '../src/lib/chat/ore';
import type { UiMessage } from '../src/lib/chat/types';

// #381 — la storia della chat nell'Attività: i turni nell'ordine in cui sono avvenuti, i ritorni e gli annullamenti
// all'ora in cui sono successi, divisi per giorno. Le ore sono del dispositivo: `at` lo scrive l'app con `Date.now()`, e
// qui le si costruisce con l'ora locale (`new Date(anno, mese, giorno, ore, minuti)`), come le vede la persona.

const alle = (g: number, h: number, m: number, anno = 2026) =>
	new Date(anno, 10, g, h, m).getTime();

function domanda(id: string, testo: string, at?: number): UiMessage {
	return {
		id,
		role: 'user',
		...(at ? { at } : {}),
		blocks: [{ kind: 'text', id: `${id}t`, role: 'user', sentences: [testo], draft: '' }]
	};
}
function risposta(id: string, at: number | undefined, extra: Partial<UiMessage> = {}): UiMessage {
	return {
		id,
		role: 'assistant',
		...(at ? { at } : {}),
		durata: 12_300,
		blocks: [{ kind: 'text', id: `${id}t`, role: 'assistant', sentences: ['Fatto.'], draft: '' }],
		...extra
	};
}
const tipi = (voci: VoceStoria[]) =>
	voci.map((v) => (v.tipo === 'turno' ? `turno:${v.id}` : v.tipo));

test('l’ora è quella del dispositivo, come la legge la persona', () => {
	expect(ora(alle(7, 10, 42))).toBe('10:42');
	expect(ora(alle(7, 9, 5))).toBe('09:05');
});

test('le testate dei giorni: oggi, ieri, un giorno della settimana, un altro anno', () => {
	const adesso = alle(7, 9, 0);
	expect(giorno(alle(7, 0, 1), adesso)).toBe('Oggi');
	expect(giorno(alle(6, 23, 59), adesso)).toBe('Ieri');
	expect(giorno(alle(5, 12, 0), adesso)).toBe('Giovedì 5 novembre');
	// il valore stabile, per chi confronta (#383): non cambia con la lingua della testata
	expect(quandoGiorno(alle(7, 0, 1), adesso)).toBe('oggi');
	expect(quandoGiorno(alle(6, 23, 59), adesso)).toBe('ieri');
	expect(quandoGiorno(alle(5, 12, 0), adesso)).toBe('altro');
	expect(giorno(alle(5, 12, 0, 2025), adesso)).toBe('Mercoledì 5 novembre 2025');
});

test('un ritorno sta fra i turni all’ora in cui è successo; un annullamento dopo un turno nuovo sta dopo di lui', () => {
	const messaggi = [
		domanda('u1', 'Fai tutto rosso', alle(7, 10, 42)),
		risposta('a1', alle(7, 10, 42), {
			ripristino: {
				punto: 'p1',
				cambiati: 2,
				ritorni: [
					{
						at: alle(7, 10, 47),
						annulla: 'p2',
						esito: "1 file tornato com'era.",
						annullato: alle(7, 10, 55)
					}
				]
			}
		}),
		domanda('u2', 'Aggiungi gli orari', alle(7, 10, 51)),
		risposta('a2', alle(7, 10, 51))
	];
	const [oggi, ...altri] = storia(messaggi, { adesso: alle(7, 11, 0) });
	expect(altri).toEqual([]);
	expect(oggi!.giorno).toBe('Oggi');
	expect(tipi(oggi!.voci)).toEqual(['turno:u1', 'ritorno', 'turno:u2', 'annullato']);
	const ritorno = oggi!.voci[1]!;
	expect(ritorno).toMatchObject({
		tipo: 'ritorno',
		msgId: 'a1',
		k: 0,
		domanda: 'Fai tutto rosso',
		esito: "1 file tornato com'era.",
		// già annullato: non si annulla due volte
		annullabile: false
	});
	expect(oggi!.voci[3]).toMatchObject({ tipo: 'annullato', tornatoAt: alle(7, 10, 47) });
	// annullato il ritorno, da quella risposta si torna di nuovo
	expect(oggi!.voci[0]).toMatchObject({
		tipo: 'turno',
		puoTornare: true,
		cambiati: 2,
		durata: 12_300
	});
});

test('finché il ritorno vale, da quella risposta non si torna (c’è «Annulla il ritorno»); mentre lavora, nemmeno', () => {
	const messaggi = [
		domanda('u1', 'Fai tutto rosso', alle(7, 10, 42)),
		risposta('a1', alle(7, 10, 42), {
			ripristino: { punto: 'p1', cambiati: 2, ritorni: [{ at: alle(7, 10, 47), annulla: 'p2' }] }
		}),
		domanda('u2', 'Rifallo', alle(7, 10, 50)),
		risposta('a2', alle(7, 10, 50), { ripristino: { punto: 'p3', cambiati: 1 } })
	];
	const voci = storia(messaggi, { lavora: true, adesso: alle(7, 11, 0) })[0]!.voci;
	expect(voci[0]).toMatchObject({ tipo: 'turno', puoTornare: false });
	expect(voci[1]).toMatchObject({ tipo: 'ritorno', annullabile: true });
	// l'ultima risposta è quella in corso: non è finita, e non si torna
	expect(voci[2]).toMatchObject({ tipo: 'turno', finita: false, puoTornare: false });
	expect(storia(messaggi, { adesso: alle(7, 11, 0) })[0]!.voci[2]).toMatchObject({
		finita: true,
		puoTornare: true
	});
});

test('la mezzanotte divide i giorni, nell’ora del dispositivo', () => {
	const messaggi = [
		domanda('u1', 'Prima', alle(6, 23, 58)),
		risposta('a1', alle(6, 23, 58)),
		domanda('u2', 'Dopo', alle(7, 0, 3)),
		risposta('a2', alle(7, 0, 3))
	];
	const giorni = storia(messaggi, { adesso: alle(7, 9, 0) });
	expect(giorni.map((g) => g.giorno)).toEqual(['Ieri', 'Oggi']);
	expect(giorni.map((g) => g.quando)).toEqual(['ieri', 'oggi']);
	expect(giorni.map((g) => tipi(g.voci))).toEqual([['turno:u1'], ['turno:u2']]);
});

test('ogni domanda c’è, anche senza azioni o senza risposta; un errore si dice', () => {
	const messaggi = [
		domanda('u1', 'Ciao', alle(7, 10, 0)),
		risposta('a1', alle(7, 10, 0)),
		domanda('u2', 'E allora?', alle(7, 10, 5)),
		risposta('a2', alle(7, 10, 5), {
			blocks: [{ kind: 'error', id: 'e', message: 'si è fermato' } as UiMessage['blocks'][number]]
		}),
		domanda('u3', 'Rispondi', alle(7, 10, 9))
	];
	const voci = storia(messaggi, { adesso: alle(7, 11, 0) })[0]!.voci;
	expect(tipi(voci)).toEqual(['turno:u1', 'turno:u2', 'turno:u3']);
	expect(voci[0]).toMatchObject({
		voci: [],
		finita: true,
		errore: false,
		cambiati: 0,
		puoTornare: false
	});
	expect(voci[1]).toMatchObject({ errore: true });
	expect(voci[2]).toMatchObject({ finita: false });
	expect(voci[2]!.tipo === 'turno' && voci[2]!.msgId).toBeFalsy();
});

test('le chat vecchie: senza ore la storia c’è, senza testate; il ritorno della prima #353 non si annulla', () => {
	const senzaOre = storia([domanda('u1', 'Ciao'), risposta('a1', undefined)]);
	expect(senzaOre).toHaveLength(1);
	expect(senzaOre[0]!.giorno).toBe('');
	expect(tipi(senzaOre[0]!.voci)).toEqual(['turno:u1']);

	const prima353 = storia(
		[
			domanda('u1', 'Fai tutto rosso', alle(7, 10, 42)),
			risposta('a1', alle(7, 10, 42), {
				ripristino: { punto: 'p1', cambiati: 2, tornato: alle(7, 10, 47) }
			})
		],
		{ adesso: alle(7, 11, 0) }
	)[0]!.voci;
	expect(prima353[1]).toMatchObject({ tipo: 'ritorno', at: alle(7, 10, 47), annullabile: false });
	expect(prima353[0]).toMatchObject({ puoTornare: false });
});
