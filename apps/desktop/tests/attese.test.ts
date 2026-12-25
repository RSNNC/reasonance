import { test, expect } from 'vitest';
import {
	transizione,
	transizioneSenzaMessaggio,
	type ContestoAttese,
	type EventoAttesa,
	type VistaAttesa
} from '../src/lib/chat/attese';

// #396, terzo giro di correzioni: lo stato di ogni messaggio in attesa sta in un posto solo, una funzione pura, e nessuna cella della tabella ha un tempo dentro. Qui la tabella,
// cella per cella: ogni riga è un incrocio fra la fila, la CLI e i gesti che le due revisioni hanno trovato.

const lavora: ContestoAttese = { streaming: true, interrupting: false, errore: false };
const finito: ContestoAttese = { streaming: false, interrupting: false, errore: false };
const fermando: ContestoAttese = { streaming: true, interrupting: true, errore: false };
const attesaCli: VistaAttesa = { stato: 'attesa', chi: 'cli' };
const attesaChat: VistaAttesa = { stato: 'attesa', chi: 'chat' };
const codex: VistaAttesa = { stato: 'attesa', chi: 'cli', subito: true, inVolo: true };
const azioni = (m: VistaAttesa, ev: EventoAttesa, ctx: ContestoAttese) =>
	transizione(m, ev, ctx).azioni.map((a) => a.a);

test('un messaggio già letto non diventa «preso» due volte, qualunque cosa arrivi dopo', () => {
	for (const stato of ['presa', 'presa-via'] as const) {
		const m: VistaAttesa = { stato, chi: 'cli' };
		expect(azioni(m, { t: 'cli', stato: 'started' }, lavora)).toEqual([]);
		// l'esito del ritiro dice solo «già letto», e basta
		expect(azioni(m, { t: 'ritiro-esito', esito: 'preso' }, lavora)).toEqual(['avviso-tardi']);
		expect(azioni(m, { t: 'ritira' }, lavora)).toEqual([]);
		expect(azioni(m, { t: 'manda-ora' }, lavora)).toEqual([]);
		expect(azioni(m, { t: 'interruzione', perche: 'ferma' }, fermando)).toEqual([]);
		expect(azioni(m, { t: 'turno-finito', fine: 'fermato', ruolo: 'altro' }, fermando)).toEqual([]);
	}
	// e un messaggio che non c'è più (salito, tornato nel campo) può ancora ricevere l'esito di un ritiro, per dire «già letto»
	expect(transizioneSenzaMessaggio({ t: 'ritiro-esito', esito: 'preso' }).map((a) => a.a)).toEqual([
		'avviso-tardi'
	]);
	expect(transizioneSenzaMessaggio({ t: 'ritiro-esito', esito: 'tolto' })).toEqual([]);
	expect(transizioneSenzaMessaggio({ t: 'cli', stato: 'started' })).toEqual([]);
});

test('«Ritira»: Claude lo toglie dalla sua fila e il testo non torna finché non lo dice; lo tiene la chat: torna subito; la riga ancora in volo: si chiede appena risponde', () => {
	const t = transizione(attesaCli, { t: 'ritira' }, lavora);
	expect(t).toMatchObject({ stato: 'ritiro', ritiroPerche: 'ritira' });
	expect(t.azioni.map((a) => a.a)).toEqual(['chiedi-ritiro']);
	expect(azioni(attesaChat, { t: 'ritira' }, lavora)).toEqual(['torna']);
	const inVolo = transizione({ ...attesaCli, inVolo: true }, { t: 'ritira' }, lavora);
	expect(inVolo).toMatchObject({ stato: 'ritiro', ritiroPerche: 'ritira', azioni: [] });
	// quando la CLI risponde che lo ha in fila, lo si toglie
	expect(
		azioni(
			{ stato: 'ritiro', chi: 'cli', inVolo: true, ritiroPerche: 'ritira' },
			{ t: 'consegna', esito: 'queued' },
			lavora
		)
	).toEqual(['chiedi-ritiro']);
	// Codex: finché l'app-server non risponde il messaggio non si vede, e non c'è niente da ritirare
	expect(azioni(codex, { t: 'ritira' }, lavora)).toEqual([]);
});

test('il ritiro lo decide la CLI: `cancelled` lo riporta nel campo, `started` lo lascia nella chat come letto; nessuna cella aspetta un tempo', () => {
	const ritiro: VistaAttesa = { stato: 'ritiro', chi: 'cli', ritiroPerche: 'ritira' };
	expect(transizione(ritiro, { t: 'cli', stato: 'cancelled' }, lavora)).toMatchObject({
		stato: null,
		azioni: [{ a: 'torna', perche: 'ritira' }]
	});
	expect(transizione(ritiro, { t: 'ritiro-esito', esito: 'tolto' }, lavora)).toMatchObject({
		stato: null,
		azioni: [{ a: 'torna', perche: 'ritira' }]
	});
	const letto = transizione(ritiro, { t: 'cli', stato: 'started' }, lavora);
	expect(letto.stato).toBe('presa');
	expect(letto.azioni).toEqual([{ a: 'preso', annuncio: false }]);
	// l'esito «già letto» arriva dopo `started`: dice la frase, una volta
	expect(
		azioni({ stato: 'presa', chi: 'cli' }, { t: 'ritiro-esito', esito: 'preso' }, lavora)
	).toEqual(['avviso-tardi']);
	// in nessun altro caso un messaggio in ritiro cambia stato: non c'è un evento «nessuna risposta»
	expect(
		transizione(ritiro, { t: 'turno-finito', fine: 'bene', ruolo: 'primo' }, finito)
	).toMatchObject({
		stato: 'ritiro'
	});
	expect(
		transizione(ritiro, { t: 'turno-finito', fine: 'fermato', ruolo: 'altro' }, finito)
	).toMatchObject({
		stato: 'ritiro'
	});
});

test('la fine del processo è l’unico momento in cui un messaggio non confermato torna da solo: l’adattatore lo dice con `cancelled` e `chiuso`', () => {
	for (const m of [
		attesaCli,
		{ stato: 'ritiro', chi: 'cli', ritiroPerche: 'ritira' } as const,
		{ stato: 'parte', chi: 'cli' } as const
	]) {
		const t = transizione(m, { t: 'cli', stato: 'cancelled', chiuso: true }, finito);
		expect(t.stato).toBe(null);
		expect(t.azioni).toContainEqual({ a: 'torna', perche: 'errore' });
	}
	// «Ferma e manda ora» in corso: il campo non resta «al lavoro»
	expect(
		azioni({ stato: 'parte', chi: 'cli' }, { t: 'cli', stato: 'cancelled', chiuso: true }, finito)
	).toContain('chiudi-passaggio');
});

test('un’interruzione dell’app (Ferma, la domanda, un errore) passa da una strada sola: quello che la CLI ha in fila aspetta che lo tolga, quello della chat torna a fine turno', () => {
	for (const perche of ['ferma', 'domanda', 'errore'] as const) {
		expect(transizione(attesaCli, { t: 'interruzione', perche }, lavora)).toMatchObject({
			stato: 'ritiro',
			ritiroPerche: perche,
			azioni: []
		});
		// la chat lo tiene lei: non c'è niente da chiedere alla CLI
		expect(transizione(attesaChat, { t: 'interruzione', perche }, lavora)).toMatchObject({
			stato: 'attesa'
		});
	}
	// la CLI lo toglie: torna con la frase del suo perché
	for (const perche of ['ferma', 'domanda', 'errore'] as const)
		expect(
			transizione(
				{ stato: 'ritiro', chi: 'cli', ritiroPerche: perche },
				{ t: 'cli', stato: 'cancelled' },
				lavora
			).azioni
		).toEqual([{ a: 'torna', perche }]);
	// la fine del turno non lo decide: lo dice la CLI
	for (const fine of ['fermato', 'errore', 'domanda'] as const)
		expect(
			transizione(attesaCli, { t: 'turno-finito', fine, ruolo: 'altro' }, finito)
		).toMatchObject({ stato: 'attesa', azioni: [] });
	// quello della chat torna a fine turno, con il suo perché; quello scritto dopo «Ferma» parte
	expect(
		azioni(attesaChat, { t: 'turno-finito', fine: 'fermato', ruolo: 'altro' }, finito)
	).toEqual(['torna']);
	expect(
		transizione(attesaChat, { t: 'turno-finito', fine: 'domanda', ruolo: 'altro' }, finito).azioni
	).toEqual([{ a: 'torna', perche: 'domanda' }]);
	expect(
		azioni(attesaChat, { t: 'turno-finito', fine: 'fermato', ruolo: 'dopo-ferma' }, finito)
	).toEqual(['parte']);
});

test('«Ferma e manda ora»: con Claude la CLI lo comincia lei (send_now), senza rinviare niente; a turno finito è un invio normale; la riga in volo lo saprà appena risponde', () => {
	// la CLI lo ha in fila: interrupt con send_now, e lo stato «parte» lo chiude `started` (o `cancelled`, o la fine del processo), non un tempo
	const t = transizione(attesaCli, { t: 'manda-ora' }, lavora);
	expect(t).toMatchObject({ stato: 'parte' });
	expect(t.azioni.map((a) => a.a)).toEqual(['manda-subito']);
	expect(
		transizione({ stato: 'parte', chi: 'cli' }, { t: 'cli', stato: 'started' }, finito)
	).toMatchObject({ stato: null, azioni: [{ a: 'adotta' }] });
	// già letto prima che la CLI si fermasse: vale come il ritiro tardivo
	expect(azioni({ stato: 'parte', chi: 'cli' }, { t: 'cli', stato: 'started' }, lavora)).toEqual([
		'preso',
		'avviso-tardi',
		'chiudi-passaggio'
	]);
	// la riga è ancora in volo: si ricorda, e a risposta arrivata si manda
	expect(transizione({ ...attesaCli, inVolo: true }, { t: 'manda-ora' }, lavora)).toMatchObject({
		stato: 'parte',
		ora: true,
		azioni: []
	});
	expect(
		azioni(
			{ stato: 'parte', chi: 'cli', ora: true, inVolo: true },
			{ t: 'consegna', esito: 'queued' },
			lavora
		)
	).toEqual(['manda-subito']);
	// a turno finito la CLI comincia da sola ciò che ha in fila: non c'è niente da fare
	expect(transizione(attesaCli, { t: 'manda-ora' }, finito)).toMatchObject({
		stato: 'attesa',
		azioni: []
	});
	// lo tiene la chat: si ferma il turno e parte a turno fermato; a turno finito parte subito (qualunque cosa dica `interrupting`)
	expect(azioni(attesaChat, { t: 'manda-ora' }, lavora)).toEqual(['ferma-e-passa']);
	expect(azioni(attesaChat, { t: 'manda-ora' }, { ...finito, interrupting: true })).toEqual([
		'parte'
	]);
	expect(
		azioni(
			{ stato: 'parte', chi: 'chat' },
			{ t: 'turno-finito', fine: 'fermato', ruolo: 'scelto' },
			finito
		)
	).toEqual(['parte']);
});

test('la riga non arriva (o la CLI non ha un turno): il messaggio non è stato dato a nessuno, e dopo «Ferma» o un errore non parte da solo', () => {
	// la riga non è arrivata: torna nel campo
	expect(transizione(attesaCli, { t: 'consegna', esito: 'errore' }, lavora)).toMatchObject({
		stato: null,
		azioni: [{ a: 'torna', perche: 'errore' }]
	});
	// un messaggio in ritiro che non è mai arrivato torna con il suo perché
	expect(
		azioni(
			{ stato: 'ritiro', chi: 'cli', ritiroPerche: 'ferma', inVolo: true },
			{ t: 'consegna', esito: 'errore' },
			lavora
		)
	).toEqual(['torna']);
	// «manda ora» in volo: il campo non resta «al lavoro»
	expect(
		azioni({ stato: 'parte', chi: 'cli', inVolo: true }, { t: 'consegna', esito: 'errore' }, lavora)
	).toEqual(['torna', 'chiudi-passaggio']);
	// Codex: nessun turno a cui darlo. Dopo «Ferma» o un errore torna nel campo; se la chat non sa ancora che il turno è finito aspetta; se no parte come un invio qualunque
	expect(transizione(codex, { t: 'consegna', esito: 'no-turn' }, fermando).azioni).toEqual([
		{ a: 'torna', perche: 'ferma' }
	]);
	expect(
		transizione(codex, { t: 'consegna', esito: 'no-turn' }, { ...finito, errore: true }).azioni
	).toEqual([{ a: 'torna', perche: 'errore' }]);
	expect(azioni(codex, { t: 'consegna', esito: 'no-turn' }, lavora)).toEqual(['alla-chat']);
	expect(transizione(codex, { t: 'consegna', esito: 'no-turn' }, finito).azioni).toEqual([
		{ a: 'parte', passaggio: false, subito: true }
	]);
	// Codex ha detto di sì: letto subito
	expect(azioni(codex, { t: 'consegna', esito: 'taken' }, lavora)).toEqual(['preso-subito']);
});

test('la CLI lo comincia da sola dopo la fine del turno: è il turno di adesso; se la persona aveva chiesto di fermare, si apre e si ferma', () => {
	expect(azioni(attesaCli, { t: 'cli', stato: 'started' }, finito)).toEqual(['adotta']);
	// `completed` senza che nessuno abbia visto `started` vale lo stesso
	expect(azioni(attesaCli, { t: 'cli', stato: 'completed' }, finito)).toEqual(['adotta']);
	expect(
		azioni(
			{ stato: 'ritiro', chi: 'cli', ritiroPerche: 'ferma' },
			{ t: 'cli', stato: 'started' },
			finito
		)
	).toEqual(['adotta', 'ferma-subito']);
	// «Ritira» ha chiesto di toglierlo ma la CLI era già partita: è il turno, e basta
	expect(
		azioni(
			{ stato: 'ritiro', chi: 'cli', ritiroPerche: 'ritira' },
			{ t: 'cli', stato: 'started' },
			finito
		)
	).toEqual(['adotta']);
	// un messaggio della chat non lo comincia la CLI
	expect(azioni(attesaChat, { t: 'cli', stato: 'started' }, finito)).toEqual([]);
});

test('finito bene, il primo messaggio della chat parte da solo; quello della CLI aspetta ciò che la CLI dice', () => {
	expect(azioni(attesaChat, { t: 'turno-finito', fine: 'bene', ruolo: 'primo' }, finito)).toEqual([
		'parte'
	]);
	expect(azioni(attesaChat, { t: 'turno-finito', fine: 'bene', ruolo: 'altro' }, finito)).toEqual(
		[]
	);
	expect(
		transizione(attesaCli, { t: 'turno-finito', fine: 'bene', ruolo: 'primo' }, finito)
	).toMatchObject({ stato: 'attesa', azioni: [] });
});

// ── Sesto giro: la richiesta di ritiro che non arriva alla CLI ──

test('un ritiro che il lato Rust rifiuta (`ritiro-esito` «fallito»): il messaggio che la persona aveva ritirato torna «in attesa», non resta in «Ritira…»', () => {
	const inRitiro: VistaAttesa = { stato: 'ritiro', chi: 'cli', ritiroPerche: 'ritira' };
	const t = transizione(inRitiro, { t: 'ritiro-esito', esito: 'fallito' }, lavora);
	expect(t.stato).toBe('attesa');
	expect(t.azioni).toEqual([]);
	// un messaggio che era in ritiro per un'interruzione («Ferma»): lo decidono gli eventi della CLI o la fine del processo, come sempre
	const perFerma: VistaAttesa = { stato: 'ritiro', chi: 'cli', ritiroPerche: 'ferma' };
	expect(transizione(perFerma, { t: 'ritiro-esito', esito: 'fallito' }, fermando).stato).toBe(
		'ritiro'
	);
	// e uno che non era in ritiro non cambia
	expect(transizione(attesaCli, { t: 'ritiro-esito', esito: 'fallito' }, lavora).stato).toBe(
		'attesa'
	);
});
