import { test, expect } from 'vitest';
import {
	transizione,
	transizioneSenzaMessaggio,
	type ContestoAttesa,
	type EventoAttesa,
	type VistaAttesa
} from '../src/lib/chat/attese';

// #396, secondo giro di correzioni: lo stato di ogni messaggio in attesa sta in un posto solo, una funzione pura. Qui la tabella, cella per cella: ogni riga è un incrocio fra la
// fila, la CLI e i gesti che la revisione ha trovato (o che le correzioni di prima avevano toppato una corsa alla volta).

const lavora: ContestoAttesa = { streaming: true, interrupting: false, smontata: false };
const finito: ContestoAttesa = { streaming: false, interrupting: false, smontata: false };
const fermando: ContestoAttesa = { streaming: true, interrupting: true, smontata: false };
const attesaCli: VistaAttesa = { stato: 'attesa', chi: 'cli' };
const attesaChat: VistaAttesa = { stato: 'attesa', chi: 'chat' };
const azioni = (m: VistaAttesa, ev: EventoAttesa, ctx: ContestoAttesa) =>
	transizione(m, ev, ctx).azioni.map((a) => a.a);

test('un messaggio già letto non diventa «preso» due volte, qualunque cosa arrivi dopo (A)', () => {
	for (const stato of ['presa', 'presa-via'] as const) {
		const m: VistaAttesa = { stato, chi: 'cli' };
		expect(azioni(m, { t: 'cli', stato: 'started' }, lavora)).toEqual([]);
		// l'esito del ritiro dice solo «già letto», e basta
		expect(azioni(m, { t: 'ritiro-esito', esito: 'preso' }, lavora)).toEqual(['avviso-tardi']);
		expect(azioni(m, { t: 'ritira' }, lavora)).toEqual([]);
		expect(azioni(m, { t: 'manda-ora' }, lavora)).toEqual([]);
		expect(azioni(m, { t: 'turno-finito', fine: 'fermato', ruolo: 'altro' }, fermando)).toEqual([]);
	}
	// e un messaggio che non c'è più (salito, tornato nel campo) può ancora ricevere l'esito di un ritiro, per dire «già letto»
	expect(transizioneSenzaMessaggio({ t: 'ritiro-esito', esito: 'preso' }).map((a) => a.a)).toEqual([
		'avviso-tardi'
	]);
	expect(transizioneSenzaMessaggio({ t: 'ritiro-esito', esito: 'chiuso' })).toEqual([]);
	expect(transizioneSenzaMessaggio({ t: 'cli', stato: 'started' })).toEqual([]);
});

test('«Ritira» a Claude: si chiede alla CLI e il testo non torna finché non risponde; lo tiene la chat: torna subito (B)', () => {
	const t = transizione(attesaCli, { t: 'ritira' }, lavora);
	expect(t).toMatchObject({ stato: 'ritiro', ritiroPerche: 'ritira' });
	expect(t.azioni.map((a) => a.a)).toEqual(['chiedi-ritiro']);
	expect(transizione(attesaChat, { t: 'ritira' }, lavora)).toMatchObject({ stato: null });
	expect(azioni(attesaChat, { t: 'ritira' }, lavora)).toEqual(['torna']);
	// con lo steer ancora in volo la CLI non lo ha in fila: torna subito (e quando la riga arriva, si toglie)
	expect(azioni({ ...attesaCli, inVolo: true }, { t: 'ritira' }, lavora)).toEqual(['torna']);
});

test('l’esito di un ritiro: solo «preso» dà «già letto» (B)', () => {
	const ritiro: VistaAttesa = { stato: 'ritiro', chi: 'cli', ritiroPerche: 'ritira' };
	// tolto: torna nel campo
	expect(transizione(ritiro, { t: 'ritiro-esito', esito: 'tolto' }, lavora)).toMatchObject({
		stato: null,
		azioni: [{ a: 'torna', perche: 'ritira' }]
	});
	// già letto: nella risposta, una volta sola, con la frase
	const preso = transizione(ritiro, { t: 'ritiro-esito', esito: 'preso' }, lavora);
	expect(preso.stato).toBe('presa');
	expect(preso.azioni.map((a) => a.a)).toEqual(['preso', 'avviso-tardi']);
	// processo chiuso: non si dà per letto, torna nel campo con la frase di un errore
	expect(transizione(ritiro, { t: 'ritiro-esito', esito: 'chiuso' }, lavora)).toMatchObject({
		stato: null,
		azioni: [{ a: 'torna', perche: 'errore' }]
	});
	// nessuna risposta: non è letto né tolto, resta com'era e decide un evento
	const muto = transizione(ritiro, { t: 'ritiro-esito', esito: 'senza-risposta' }, lavora);
	expect(muto).toMatchObject({ stato: 'attesa', azioni: [] });
	// e se il turno è già finito nessun evento verrà a deciderlo da solo: si aspetta la CLI, e se tace si chiede di nuovo
	expect(transizione(ritiro, { t: 'ritiro-esito', esito: 'senza-risposta' }, finito)).toMatchObject(
		{
			stato: 'attesa',
			azioni: [{ a: 'aspetta-la-cli' }]
		}
	);
	// la CLI che ha eseguito il messaggio lo ha letto anche se nessuno ha visto `started`
	expect(azioni(attesaCli, { t: 'cli', stato: 'completed' }, lavora)).toEqual(['preso']);
});

test('a turno finito un messaggio non resta «in attesa» per sempre (B)', () => {
	// il primo della fila di Claude: aspetta che la CLI lo cominci da sola
	expect(azioni(attesaCli, { t: 'turno-finito', fine: 'bene', ruolo: 'primo' }, finito)).toEqual([
		'aspetta-la-cli'
	]);
	// la CLI tace: si chiede se lo ha ancora in fila, per farlo partire se è tolto
	const silenzio = transizione(attesaCli, { t: 'cli-silenziosa' }, finito);
	expect(silenzio).toMatchObject({ stato: 'ritiro', ritiroPerche: 'parte' });
	const inRitiro = { stato: 'ritiro', chi: 'cli', ritiroPerche: 'parte' } as const;
	expect(transizione(inRitiro, { t: 'ritiro-esito', esito: 'tolto' }, finito).azioni).toEqual([
		{ a: 'parte', passaggio: false, subito: true }
	]);
	// senza risposta, o a processo chiuso, a turno finito torna nel campo
	expect(
		transizione(inRitiro, { t: 'ritiro-esito', esito: 'senza-risposta' }, finito)
	).toMatchObject({
		azioni: [{ a: 'torna', perche: 'errore' }]
	});
	expect(transizione(inRitiro, { t: 'ritiro-esito', esito: 'chiuso' }, finito)).toMatchObject({
		stato: null,
		azioni: [{ a: 'torna', perche: 'errore' }]
	});
	// a schermata smontata niente si chiede e niente parte
	expect(azioni(attesaCli, { t: 'cli-silenziosa' }, { ...finito, smontata: true })).toEqual([]);
});

test('«Ferma e manda ora» a turno in corso ferma e passa; a turno finito parte subito, senza fermare niente (C)', () => {
	expect(transizione(attesaChat, { t: 'manda-ora' }, lavora)).toMatchObject({
		stato: 'parte',
		azioni: [{ a: 'ferma-e-passa' }]
	});
	expect(transizione(attesaChat, { t: 'manda-ora' }, finito)).toMatchObject({
		stato: 'parte',
		azioni: [{ a: 'parte', passaggio: false, subito: true }]
	});
	// se la CLI lo ha ancora in fila, prima lo si toglie (se no lo comincerebbe lei, e sarebbero due)
	expect(transizione(attesaCli, { t: 'manda-ora' }, finito)).toMatchObject({
		stato: 'ritiro',
		ritiroPerche: 'parte',
		azioni: [{ a: 'chiedi-ritiro' }]
	});
});

test('«Ferma e manda ora» su un messaggio che la CLI aveva già letto: vale come il ritiro tardivo e il passaggio si chiude (D)', () => {
	const parte: VistaAttesa = { stato: 'parte', chi: 'cli' };
	const t = transizione(parte, { t: 'cli', stato: 'started' }, lavora);
	expect(t.stato).toBe('presa');
	expect(t.azioni.map((a) => a.a)).toEqual(['preso', 'avviso-tardi', 'chiudi-passaggio']);
	// e a fine turno, se non c'è più il messaggio scelto, il turno non parte da lui
	expect(
		azioni(
			{ stato: 'presa', chi: 'cli' },
			{ t: 'turno-finito', fine: 'fermato', ruolo: 'scelto' },
			fermando
		)
	).toEqual([]);
});

test('«Ferma» con la riga ancora in volo: non si dice «tornato» finché la CLI non lo ha tolto; letto, resta letto (E)', () => {
	const inVolo: VistaAttesa = { stato: 'attesa', chi: 'cli', inVolo: true };
	// il turno finisce fermato: niente «tornato nel campo» adesso
	const rinviato = transizione(
		inVolo,
		{ t: 'turno-finito', fine: 'fermato', ruolo: 'altro' },
		finito
	);
	expect(rinviato).toMatchObject({ stato: 'attesa', daTornare: 'ferma', azioni: [] });
	// la riga arriva: si toglie davvero, e solo con l'esito si decide
	const arrivata = transizione(
		{ ...inVolo, daTornare: 'ferma' },
		{ t: 'consegna', esito: 'queued' },
		finito
	);
	expect(arrivata).toMatchObject({
		stato: 'ritiro',
		ritiroPerche: 'ferma',
		azioni: [{ a: 'chiedi-ritiro' }]
	});
	// già letto: è letto
	expect(
		transizione(
			{ stato: 'ritiro', chi: 'cli', ritiroPerche: 'ferma' },
			{ t: 'ritiro-esito', esito: 'preso' },
			finito
		).azioni.map((a) => a.a)
	).toEqual(['avviso-tardi']);
	// se la persona ferma mentre la riga è in volo (turno ancora in corso), appena arriva si toglie
	expect(transizione(inVolo, { t: 'consegna', esito: 'queued' }, fermando)).toMatchObject({
		stato: 'ritiro',
		azioni: [{ a: 'chiedi-ritiro' }]
	});
	// la CLI non lo prende: lo tiene la chat; la riga non è arrivata: torna nel campo
	expect(azioni(inVolo, { t: 'consegna', esito: 'no-turn' }, lavora)).toEqual(['alla-chat']);
	expect(azioni(inVolo, { t: 'consegna', esito: 'errore' }, lavora)).toEqual(['torna']);
});

test('la fine del turno: chi parte e chi torna (voci 9, 10, 15, 16)', () => {
	// fermato o con un errore: tutti tornano nel campo, con la loro frase
	expect(
		azioni(attesaChat, { t: 'turno-finito', fine: 'fermato', ruolo: 'altro' }, fermando)
	).toEqual(['torna']);
	expect(
		transizione(attesaCli, { t: 'turno-finito', fine: 'errore', ruolo: 'altro' }, finito).azioni
	).toEqual([{ a: 'torna', perche: 'errore' }]);
	// il messaggio scelto parte come turno nuovo; chi sta dietro di lui aspetta
	const scelto: VistaAttesa = { stato: 'parte', chi: 'chat' };
	expect(
		transizione(scelto, { t: 'turno-finito', fine: 'fermato', ruolo: 'scelto' }, fermando).azioni
	).toEqual([{ a: 'parte', passaggio: true }]);
	expect(
		azioni(attesaChat, { t: 'turno-finito', fine: 'fermato', ruolo: 'dietro' }, fermando)
	).toEqual([]);
	// finito bene: parte il primo, gli altri aspettano
	expect(azioni(attesaChat, { t: 'turno-finito', fine: 'bene', ruolo: 'primo' }, finito)).toEqual([
		'parte'
	]);
	expect(azioni(attesaChat, { t: 'turno-finito', fine: 'bene', ruolo: 'altro' }, finito)).toEqual(
		[]
	);
	// scritto dopo «Ferma»: parte come turno
	expect(
		azioni(attesaChat, { t: 'turno-finito', fine: 'fermato', ruolo: 'dopo-ferma' }, fermando)
	).toEqual(['parte']);
	// a schermata smontata niente parte e niente si mostra
	expect(
		azioni(
			attesaChat,
			{ t: 'turno-finito', fine: 'bene', ruolo: 'primo' },
			{ ...finito, smontata: true }
		)
	).toEqual([]);
});

test('la CLI dice: `started` a turno in corso è una presa, a turno finito un turno cominciato da lei; `cancelled` che nessuno ha chiesto torna nel campo', () => {
	expect(azioni(attesaCli, { t: 'cli', stato: 'started' }, lavora)).toEqual(['preso']);
	expect(azioni(attesaCli, { t: 'cli', stato: 'started' }, finito)).toEqual(['adotta']);
	// «Ritira» già chiesto e la CLI l'aveva già letto: preso, senza il «ha letto» (lo dice l'esito)
	const r: VistaAttesa = { stato: 'ritiro', chi: 'cli', ritiroPerche: 'ritira' };
	expect(transizione(r, { t: 'cli', stato: 'started' }, lavora).azioni).toEqual([
		{ a: 'preso', annuncio: false }
	]);
	// il turno che la CLI comincia da sola con un messaggio già rimesso nel campo (un errore) si butta
	const dopoErrore: VistaAttesa = { stato: 'ritiro', chi: 'cli', ritiroPerche: 'errore' };
	expect(azioni(dopoErrore, { t: 'cli', stato: 'started' }, finito)).toEqual([
		'scarta-il-turno-della-cli'
	]);
	expect(azioni(attesaCli, { t: 'cli', stato: 'cancelled' }, lavora)).toEqual(['torna']);
	// con «Ferma» in corso i `cancelled` della fila svuotata non fanno tornare niente da soli: li rimette tutti la fine del turno
	expect(azioni(attesaCli, { t: 'cli', stato: 'cancelled' }, fermando)).toEqual([]);
});
