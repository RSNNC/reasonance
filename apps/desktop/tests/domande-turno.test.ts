import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import {
	CodexCliParser,
	StreamJsonParser,
	type Adapter,
	type AgentEvent,
	type AgentEventListener,
	type SendOptions
} from '@reasonance/transport-contract';
import { Turno } from '../src/lib/chat/turno.svelte';
import { linea } from '../src/lib/chat/linea';
import { domandaDelTurno } from '../src/lib/chat/domanda';
import { conAzione } from '../src/lib/transport/azioni';
import { paroleDellaNotifica } from '../src/lib/notifiche';
import { ricetta } from '../src/lib/transport/recipes';
import { preferences } from '../src/lib/preferences.svelte';
import type { UiMessage } from '../src/lib/chat/types';
import askDiClaude from './fixtures/domande/claude-ask-non-offerto.ndjson?raw';
import codexRichiesta from './fixtures/domande/codex-richiesta-non-disponibile.jsonl?raw';

// La domanda dell'agente (#356), provata senza la schermata: il turno che la riconosce (a parole o dallo strumento delle
// domande della CLI), la ferma, la tiene finché la persona non risponde, e dice «ti chiede una cosa» al sistema e al lettore
// di schermo. Le righe «vere» sono quelle che claude 2.1.334 e codex 0.173.0 hanno scritto contro il finto modello
// (`e2e-tauri/finto-modello.mjs`, PROVA-DOMANDA-FORZATA e PROVA-DOMANDA-STRUMENTO), senza account.

type Chiamata = { cmd: string; args: Record<string, unknown> | undefined };
const w = window as unknown as { __TAURI_INTERNALS__?: unknown; [k: string]: unknown };
let chiamate: Chiamata[] = [];
const notifiche = () =>
	chiamate
		.filter((c) => c.cmd === 'notifica_sistema')
		.map((c) => c.args?.richiesta as { titolo: string; testo: string; chat: string });

beforeEach(() => {
	preferences.init();
	chiamate = [];
	w.__TAURI_INTERNALS__ = {
		transformCallback: () => 1,
		unregisterCallback: () => {},
		invoke: (cmd: string, args?: Record<string, unknown>) => {
			chiamate.push({ cmd, args });
			return Promise.resolve(cmd === 'notifica_sistema' ? 'mostrata' : null);
		}
	};
});
afterEach(() => {
	delete w.__TAURI_INTERNALS__;
	vi.useRealTimers();
});

/** Un trasporto che NON ferma niente quando glielo si chiede: la CLI che, interrotta, continua per qualche riga. */
class Trasporto implements Adapter {
	inviati: SendOptions[] = [];
	interrotti: string[] = [];
	#ascolto: AgentEventListener | undefined;
	#sblocca: (() => void) | undefined;
	constructor(private lento = false) {}
	async send(o: SendOptions): Promise<string> {
		this.inviati.push(o);
		if (this.lento) await new Promise<void>((r) => (this.#sblocca = r));
		return o.sessionId ?? 'sess-1';
	}
	parti(): void {
		this.#sblocca?.();
	}
	async interrupt(sid: string): Promise<void> {
		this.interrotti.push(sid);
	}
	async stop(): Promise<void> {}
	onEvent(l: AgentEventListener) {
		this.#ascolto = l;
		return () => (this.#ascolto = undefined);
	}
	manda(e: AgentEvent): void {
		this.#ascolto?.(e);
	}
}

let n = 0;
const id = () => `d${++n}`;
const testo = (t: string, blockId = 'b1'): AgentEvent => ({
	type: 'text',
	id: id(),
	sessionId: 'sess-1',
	role: 'assistant',
	blockId,
	text: t,
	done: true
});
const fine = (): AgentEvent => ({ type: 'done', id: id(), sessionId: 'sess-1', status: 'ok' });
const usoDelloStrumento = (extra: Record<string, unknown> = {}): AgentEvent => ({
	type: 'tool_use',
	id: id(),
	sessionId: 'sess-1',
	toolUseId: 'tu-domanda',
	toolName: 'AskUserQuestion',
	input: {
		questions: [
			{
				question: 'Lo metto sopra o sotto?',
				options: [{ label: 'Sopra' }, { label: 'Sotto' }]
			}
		]
	},
	action: {
		kind: 'ask',
		questions: ['Lo metto sopra o sotto?'],
		options: ['Sopra', 'Sotto']
	},
	...extra
});
const attesa = () => new Promise((r) => setTimeout(r, 0));

let stacca: (() => void) | undefined;
afterEach(() => {
	stacca?.();
	stacca = undefined;
});
function nuovo(o: { lento?: boolean; persisti?: UiMessage[][] } = {}) {
	const trasporto = new Trasporto(o.lento);
	const turno = new Turno({
		adapter: trasporto,
		chatKey: 'chat-prova',
		nomeDelLavoro: () => 'Ciclofficina Rossi',
		onPersist: (m) => o.persisti?.push(m)
	});
	stacca = turno.ascolta();
	return { turno, trasporto };
}

// ---------- A parole ----------

test('a parole: la risposta che finisce su una domanda aspetta la persona, e il sistema lo sa', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('Aggiungi il modulo in inglese');
	trasporto.manda(testo('Ho guardato la pagina.\n\nLa metto sopra o sotto?'));
	trasporto.manda(fine());
	await attesa();

	expect(turno.streaming).toBe(false);
	expect(turno.domandaInSospeso).toMatchObject({
		origine: 'testo',
		domande: ['La metto sopra o sotto?']
	});
	expect(turno.turnStatus).toBe('Claude ti chiede una cosa.');
	// una notifica sola, «ti chiede una cosa», e non quella di «ha finito»
	expect(notifiche()).toEqual([
		{
			titolo: 'Claude ti chiede una cosa in Ciclofficina Rossi',
			testo: 'Rispondi dalla chat: Claude aspetta.',
			chat: 'chat-prova'
		}
	]);
	// le parole dell'AI non entrano nella notifica, e l'annuncio non le ripete (le ha già dette la risposta)
	expect(JSON.stringify(chiamate)).not.toContain('sopra o sotto');
	expect(turno.annunci.map((a) => a.testo)).toContain(
		'Claude ti chiede una cosa: rispondi nel campo.'
	);
	// non è «fermato», e non ci sono errori
	expect(turno.messages[1]!.fermata).toBeUndefined();
	expect(turno.messages[1]!.blocks.some((b) => b.kind === 'error')).toBe(false);
});

test('una risposta che non chiede finisce com’è: «ha finito», nessuna domanda', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('Fai una pagina');
	trasporto.manda(testo('Fatto: la pagina è pronta.'));
	trasporto.manda(fine());
	await attesa();
	expect(turno.domandaInSospeso).toBeNull();
	expect(turno.turnStatus).toBe('Risposta completata.');
	expect(notifiche().map((x) => x.titolo)).toEqual(['Claude ha finito in Ciclofficina Rossi']);
});

test('appena la persona risponde, la domanda non aspetta più; e senza una risposta aspetta, per sempre', async () => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] });
	const { turno, trasporto } = nuovo();
	await turno.invia('Aggiungi il modulo in inglese');
	trasporto.manda(testo('La metto sopra o sotto?'));
	trasporto.manda(fine());
	expect(turno.domandaInSospeso).not.toBeNull();

	// il minuto dopo il quale Claude Code e Codex rispondevano da soli, e un'ora: non succede niente
	for (const minuti of [1, 5, 60]) {
		await vi.advanceTimersByTimeAsync(minuti * 60_000);
		expect(turno.domandaInSospeso).not.toBeNull();
		expect(turno.streaming).toBe(false);
		expect(trasporto.inviati).toHaveLength(1);
		expect(trasporto.interrotti).toHaveLength(0);
	}

	// la persona risponde: è un messaggio come un altro, e la domanda in sospeso sparisce
	await turno.invia('Sopra');
	expect(trasporto.inviati.at(-1)!.prompt).toBe('Sopra');
	expect(turno.domandaInSospeso).toBeNull();
	trasporto.manda(testo('Ricevuto.'));
	trasporto.manda(fine());
	expect(turno.domandaInSospeso).toBeNull();
	expect(turno.turnStatus).toBe('Risposta completata.');
});

test('la domanda di una chat riaperta c’è ancora, ma non si ruba il fuoco né si riavvisa il sistema', async () => {
	const trasporto = new Trasporto();
	const messaggi: UiMessage[] = [
		{
			id: 'u',
			role: 'user',
			blocks: [{ kind: 'text', id: 'u1', role: 'user', sentences: ['Fai'], draft: '' }]
		},
		{
			id: 'a',
			role: 'assistant',
			blocks: [
				{ kind: 'text', id: 'a1', role: 'assistant', sentences: ['Sopra o sotto?'], draft: '' }
			]
		}
	];
	const turno = new Turno({ adapter: trasporto, initialMessages: messaggi, chatKey: 'c' });
	stacca = turno.ascolta();
	expect(turno.domandaInSospeso).toMatchObject({ domande: ['Sopra o sotto?'] });
	expect(notifiche()).toHaveLength(0);
});

// ---------- Con lo strumento delle domande ----------

test('con lo strumento delle domande: si mostra la domanda, il turno si interrompe, il resto non si vede', async () => {
	const persisti: UiMessage[][] = [];
	const { turno, trasporto } = nuovo({ persisti });
	await turno.invia('Aggiungi il modulo in inglese');
	trasporto.manda(testo('Prima di cominciare ti faccio una domanda.'));
	trasporto.manda(usoDelloStrumento());

	// la CLI avrebbe risposto da sola all'istante: il turno la ferma (una volta), la sessione resta
	expect(trasporto.interrotti).toEqual(['sess-1']);
	expect(turno.messages[1]!.blocks.map((b) => b.kind)).toEqual(['text', 'question']);

	// ciò che la CLI dice ancora (lo strumento che dà errore, il modello che decide al posto della persona) si butta
	trasporto.manda({
		type: 'tool_result',
		id: id(),
		sessionId: 'sess-1',
		toolUseId: 'tu-domanda',
		output: 'No such tool available: AskUserQuestion',
		isError: true
	});
	trasporto.manda(testo('Procedo da solo: lo metto sopra.', 'b2'));
	trasporto.manda({ type: 'error', id: id(), sessionId: 'sess-1', message: 'interrotto' });
	trasporto.manda({
		type: 'tool_use',
		id: id(),
		sessionId: 'sess-1',
		toolUseId: 'tu2',
		toolName: 'Write',
		input: { file_path: '/p/a.txt' }
	});
	trasporto.manda(fine());
	await attesa();

	const risposta = turno.messages[1]!;
	expect(risposta.blocks.map((b) => b.kind)).toEqual(['text', 'question']);
	expect(JSON.stringify(risposta)).not.toContain('Procedo da solo');
	expect(turno.streaming).toBe(false);
	expect(turno.domandaInSospeso).toEqual({
		origine: 'evento',
		domande: ['Lo metto sopra o sotto?'],
		opzioni: ['Sopra', 'Sotto']
	});
	expect(turno.turnStatus).toBe('Claude ti chiede una cosa.');
	expect(risposta.fermata).toBeUndefined();
	expect(trasporto.interrotti).toHaveLength(1);
	expect(notifiche().map((x) => x.titolo)).toEqual([
		'Claude ti chiede una cosa in Ciclofficina Rossi'
	]);
	// l'annuncio dice anche le parole: dall'evento nessuno le ha ancora lette
	expect(turno.annunci.map((a) => a.testo)).toContain(
		'Claude ti chiede: Lo metto sopra o sotto? Rispondi nel campo.'
	);
	// la domanda è salvata con la chat
	expect(persisti.at(-1)![1]!.blocks.some((b) => b.kind === 'question')).toBe(true);
});

test('la risposta della persona dopo la domanda dello strumento riparte dalla stessa sessione', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('Aggiungi il modulo in inglese');
	trasporto.manda(usoDelloStrumento());
	trasporto.manda(fine());
	await turno.invia('Sotto');
	expect(trasporto.inviati.at(-1)).toMatchObject({ prompt: 'Sotto', sessionId: 'sess-1' });
	expect(turno.domandaInSospeso).toBeNull();
	trasporto.manda(testo('Fatto.'));
	trasporto.manda(fine());
	await attesa();
	expect(turno.turnStatus).toBe('Risposta completata.');
	// la domanda di prima è un turno come gli altri: la linea non la fa più aspettare
	expect(linea(turno.messages).map((p) => p.esito)).toEqual(['fatto', 'fatto']);
});

test('se la CLI non risponde all’interruzione, il turno si chiude lo stesso con la sua domanda', async () => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] });
	const { turno, trasporto } = nuovo();
	await turno.invia('Aggiungi il modulo in inglese');
	trasporto.manda(usoDelloStrumento());
	expect(turno.streaming).toBe(true);
	await vi.advanceTimersByTimeAsync(5100);
	expect(turno.streaming).toBe(false);
	expect(turno.domandaInSospeso).toMatchObject({ origine: 'evento' });
	expect(notifiche()).toHaveLength(1);
});

test('la domanda arrivata mentre la CLI sta ancora partendo interrompe il turno appena c’è la sessione', async () => {
	const { turno, trasporto } = nuovo({ lento: true });
	const invio = turno.invia('Aggiungi il modulo in inglese');
	await attesa();
	trasporto.manda(usoDelloStrumento());
	expect(trasporto.interrotti).toEqual([]);
	trasporto.parti();
	await invio;
	expect(trasporto.interrotti).toEqual(['sess-1']);
	trasporto.manda(fine());
	await attesa();
	expect(turno.domandaInSospeso).toMatchObject({ origine: 'evento' });
});

test('un evento senza le parole che la ricetta conosce è una domanda lo stesso: «ti chiede una cosa»', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('Fai');
	trasporto.manda(usoDelloStrumento({ input: { chiedo: 'qualcosa' }, action: { kind: 'ask' } }));
	trasporto.manda(fine());
	await attesa();
	expect(turno.domandaInSospeso).toEqual({ origine: 'evento', domande: [], opzioni: [] });
	expect(turno.annunci.map((a) => a.testo)).toContain(
		'Claude ti chiede una cosa: rispondi nel campo.'
	);
});

test('«Ferma» e una domanda non si confondono: fermato non è in attesa', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('Fai');
	trasporto.manda(testo('Prima parte. '));
	await turno.ferma();
	trasporto.manda(testo('Sopra o sotto?', 'b2'));
	trasporto.manda(fine());
	await attesa();
	expect(turno.messages[1]!.fermata).toBe(true);
	expect(notifiche()).toHaveLength(0);
});

// ---------- La linea ----------

test('la linea: l’ultima richiesta aspetta; con una risposta dopo, torna «fatto»', () => {
	const u = (idm: string, at: number): UiMessage => ({
		id: idm,
		role: 'user',
		at,
		blocks: [{ kind: 'text', id: `${idm}t`, role: 'user', sentences: ['Fai'], draft: '' }]
	});
	const a = (idm: string, t: string): UiMessage => ({
		id: idm,
		role: 'assistant',
		blocks: [{ kind: 'text', id: `${idm}t`, role: 'assistant', sentences: [t], draft: '' }]
	});
	const prima = [u('u1', 1), a('a1', 'Sopra o sotto?')];
	expect(linea(prima).map((p) => p.esito)).toEqual(['aspetta']);
	// finché l'AI lavora è «in corso», non «aspetta»
	expect(linea(prima, { inCorso: true }).map((p) => p.esito)).toEqual(['in-corso']);
	// una risposta dopo: il punto della domanda si posa
	const dopo = [...prima, u('u2', 2), a('a2', 'Fatto.')];
	expect(linea(dopo).map((p) => p.esito)).toEqual(['fatto', 'fatto']);
	// la domanda vecchia, con un'altra richiesta dopo che non ha risposta: non è l'ultima cosa della chat
	expect(linea([...prima, u('u2', 2)]).map((p) => p.esito)).toEqual(['fatto', 'senza-risposta']);
	// un turno fermato non aspetta
	expect(
		linea([u('u1', 1), { ...a('a1', 'Sopra o sotto?'), fermata: true }]).map((p) => p.esito)
	).toEqual(['fermato']);
});

// ---------- Le parole ----------

test('le parole della notifica: chi chiede, dove, e che cosa fare; mai la domanda', () => {
	expect(
		paroleDellaNotifica({
			evento: 'domanda',
			ai: 'Claude',
			lavoro: 'Ciclofficina Rossi',
			chat: 'c'
		})
	).toEqual({
		titolo: 'Claude ti chiede una cosa in Ciclofficina Rossi',
		testo: 'Rispondi dalla chat: Claude aspetta.'
	});
	expect(paroleDellaNotifica({ evento: 'domanda', ai: 'Codex', chat: 'c' })).toEqual({
		titolo: 'Codex ti chiede una cosa',
		testo: 'Rispondi dalla chat: Codex aspetta.'
	});
});

// ---------- La ricetta e le righe vere ----------

test('la ricetta di Claude dichiara lo strumento delle domande: AskUserQuestion è «ask»', () => {
	const tabella = ricetta('claude').tools;
	expect(tabella?.names.AskUserQuestion).toEqual({
		action: 'ask',
		fields: { question: 'questions.*.question', option: 'questions.*.options.*.label' }
	});
});

test('le righe vere di claude quando il modello chiama lo strumento che la CLI non offre: la domanda si legge', () => {
	const p = new StreamJsonParser('s');
	const eventi: AgentEvent[] = [];
	for (const riga of askDiClaude.split('\n').filter(Boolean))
		eventi.push(...p.push(riga).map((e) => conAzione('claude', e)));
	const uso = eventi.find((e) => e.type === 'tool_use');
	expect(uso).toMatchObject({
		type: 'tool_use',
		toolName: 'AskUserQuestion',
		action: {
			kind: 'ask',
			questions: [
				'Il modulo in inglese lo metto nella stessa pagina, sotto quello in italiano, o in una pagina a parte?'
			],
			options: ['Nella stessa pagina', 'In una pagina a parte']
		}
	});
	// ciò che la CLI vera fa dopo, se nessuno la ferma: lo strumento dà errore e il modello va avanti da solo
	const risultato = eventi.find((e) => e.type === 'tool_result');
	expect(risultato).toMatchObject({ isError: true });
	expect(JSON.stringify(risultato)).toContain('No such tool available: AskUserQuestion');
	expect(eventi.some((e) => e.type === 'text' && e.text.includes('PROCEDO-DA-SOLO'))).toBe(true);
});

test('quelle stesse righe vere dentro il turno: la domanda si ferma lì e il «PROCEDO-DA-SOLO» non arriva a nessuno', async () => {
	const { turno, trasporto } = nuovo();
	await turno.invia('PROVA-DOMANDA-FORZATA');
	const p = new StreamJsonParser('sess-1');
	for (const riga of askDiClaude.split('\n').filter(Boolean))
		for (const e of p.push(riga)) trasporto.manda(conAzione('claude', e));
	await attesa();
	expect(trasporto.interrotti).toHaveLength(1);
	expect(JSON.stringify(turno.messages)).not.toContain('PROCEDO-DA-SOLO');
	expect(turno.domandaInSospeso?.domande[0]).toMatch(/^Il modulo in inglese lo metto/);
	expect(domandaDelTurno(turno.messages[1]!.blocks)?.origine).toBe('evento');
});

test('canarino: Codex 0.173.0 non fa vedere la domanda nel flusso (un errore su stderr e basta); se un giorno la fa vedere, qui si sa', () => {
	// Nella prova vera il finto modello ha chiamato `request_user_input`; Codex ha risposto da sé «unavailable in Default
	// mode» (solo su stderr) e il modello è andato avanti. Nel JSONL non c'è nessuna riga della domanda: per Codex ci sono
	// solo le istruzioni di Reasonance (`istruzioni.rs`), non un evento da leggere.
	const p = new CodexCliParser('s', 't1');
	const eventi = codexRichiesta
		.split('\n')
		.filter(Boolean)
		.flatMap((r) => p.push(r))
		.map((e) => conAzione('codex', e));
	expect(eventi.filter((e) => e.type === 'tool_use')).toEqual([]);
	expect(JSON.stringify(eventi)).not.toContain('request_user_input');
	expect(ricetta('codex').tools?.names).not.toHaveProperty('request_user_input');
});
