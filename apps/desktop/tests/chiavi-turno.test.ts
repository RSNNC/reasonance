import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	SendOptions
} from '@reasonance/transport-contract';
import { Turno } from '../src/lib/chat/turno.svelte';
import { ascoltaLeChiavi, chiusuraArrivata, richiestaArrivata } from '../src/lib/chat/chiaveBus';
import type { RichiestaChiave } from '../src/lib/chat/chiave';
import type { ChiaveUiBlock } from '../src/lib/chat/types';
import { preferences } from '../src/lib/preferences.svelte';
import type { ModelSelection } from '../src/lib/chat/modelSelection';

// La chiave che l'AI chiede (#398), provata senza la schermata: il turno che prende la carta, la chiude quando la CLI se ne va (e lo dice al lato Rust), non la lascia
// ferma dopo un salvataggio che non può riuscire, e non prende la carta di un'altra chat.

type Chiamata = { cmd: string; args: Record<string, unknown> | undefined };
const w = window as unknown as { __TAURI_INTERNALS__?: unknown };
let chiamate: Chiamata[] = [];
/** Come risponde il lato Rust a `chiave_rispondi`: di serie torna bene; una prova lo cambia. */
let rispostaRust: (args: Record<string, unknown> | undefined) => Promise<unknown> = () =>
	Promise.resolve({ ignorato_ora: false, non_ignorato: false });

beforeEach(() => {
	preferences.init();
	chiamate = [];
	rispostaRust = () => Promise.resolve({ ignorato_ora: false, non_ignorato: false });
	w.__TAURI_INTERNALS__ = {
		transformCallback: () => 1,
		unregisterCallback: () => {},
		invoke: (cmd: string, args?: Record<string, unknown>) => {
			chiamate.push({ cmd, args });
			return cmd === 'chiave_rispondi' ? rispostaRust(args) : Promise.resolve(null);
		}
	};
});
afterEach(() => {
	delete w.__TAURI_INTERNALS__;
	vi.useRealTimers();
});

class Trasporto implements Adapter {
	#ascolto: AgentEventListener | undefined;
	async send(o: SendOptions): Promise<string> {
		return o.sessionId ?? 'sess-1';
	}
	async interrupt(): Promise<void> {}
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
const fine = (): AgentEvent => ({ type: 'done', id: `d${++n}`, sessionId: 'sess-1', status: 'ok' });
const attesa = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const richiesta = (extra: Partial<RichiestaChiave> = {}): RichiestaChiave => ({
	id: `r${++n}`,
	sessione: 'sess-1',
	nome: 'STRIPE_SECRET_KEY',
	scopo: 'Serve per far pagare.',
	esiste: false,
	tracciato: false,
	minuti: 25,
	...extra
});

let stacca: (() => void) | undefined;
afterEach(() => {
	stacca?.();
	stacca = undefined;
});
async function nuovo() {
	const trasporto = new Trasporto();
	const turno = new Turno({ adapter: trasporto, chatKey: 'chat-prova' });
	stacca = turno.ascolta();
	await turno.invia('Fai pagare con la carta');
	return { turno, trasporto };
}
const chiavi = (turno: Turno): ChiaveUiBlock[] =>
	turno.messages.flatMap((m) => m.blocks.filter((b): b is ChiaveUiBlock => b.kind === 'chiave'));
const rispostePerRust = () => chiamate.filter((c) => c.cmd === 'chiave_rispondi');
/** Le risposte a una richiesta: la chiusura di una chat finita nella prova di prima arriva in ritardo, e non è di questa. */
const perId = (id: string) => rispostePerRust().flatMap((c) => (c.args?.id === id ? [c.args] : []));

test('la carta nasce dalla richiesta della sua chat, e aspetta', async () => {
	const { turno } = await nuovo();
	richiestaArrivata(richiesta());
	expect(chiavi(turno)).toHaveLength(1);
	expect(turno.chiaveAperta?.nome).toBe('STRIPE_SECRET_KEY');
});

test('una carta di un’altra chat non compare mai in questa', async () => {
	const { turno } = await nuovo();
	// la sessione è di un'altra chat: con Claude (l'id che la chat conosce è quello del lato Rust) non è questa
	richiestaArrivata(richiesta({ sessione: 'sess-di-un-altra-chat' }));
	expect(chiavi(turno)).toHaveLength(0);
});

test('una richiesta che nessuna chat prende non resta per la prossima: né subito né dopo 30 secondi', async () => {
	vi.useFakeTimers();
	const preso: string[] = [];
	const nonPrende = { richiesta: () => false, chiusa: () => {} };
	const prende = { richiesta: (r: RichiestaChiave) => (preso.push(r.id), true), chiusa: () => {} };
	// nessuna chat lavora: la richiesta non è di nessuno, e quella che arriva dopo non la trova
	richiestaArrivata(richiesta({ id: 'senza-chat', sessione: 'sess-di-A' }));
	const smetti = ascoltaLeChiavi(prende);
	try {
		expect(preso).toEqual([]);
	} finally {
		smetti();
	}
	// una chat lavora ma non la prende: aspetta; se la sua chat se ne va, non è più di nessuno
	const smettiA = ascoltaLeChiavi(nonPrende);
	richiestaArrivata(richiesta({ id: 'aspetta', sessione: 'sess-di-A' }));
	smettiA();
	const smettiB = ascoltaLeChiavi(prende);
	try {
		expect(preso, 'la chat di prima è andata via con ciò che aspettava').toEqual([]);
	} finally {
		smettiB();
	}
	// e passati 30 secondi non la prende nemmeno una chat nuova che sa l'id
	const smettiC = ascoltaLeChiavi(nonPrende);
	richiestaArrivata(richiesta({ id: 'scade', sessione: 'sess-di-A' }));
	vi.setSystemTime(Date.now() + 31_000);
	const smettiD = ascoltaLeChiavi(prende);
	try {
		expect(preso).toEqual([]);
	} finally {
		smettiC();
		smettiD();
	}
});

test('la fine del turno con la carta aperta la chiude «non salvata» e lo dice al lato Rust (non resta aperta 25 minuti)', async () => {
	const { turno, trasporto } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-fine' }));
	trasporto.manda(fine());
	await vi.waitFor(() => expect(perId('r-fine')).toHaveLength(1));
	expect(chiavi(turno)[0]?.stato).toBe('ferma');
	expect(perId('r-fine')).toEqual([{ id: 'r-fine', fermata: true }]);
});

test('la chat lasciata con la carta aperta la chiude anche dal lato Rust', async () => {
	const { turno } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-lasciata' }));
	stacca?.();
	stacca = undefined;
	await vi.waitFor(() => expect(perId('r-lasciata')).toHaveLength(1));
	expect(chiavi(turno)[0]?.stato).toBe('ferma');
	expect(perId('r-lasciata')).toEqual([{ id: 'r-lasciata', fermata: true }]);
});

test('«Salva» con la richiesta che non c’è più: la carta si chiude, non resta lì con un errore', async () => {
	const { turno } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-sparita' }));
	rispostaRust = () => Promise.reject('request-closed');
	await turno.salvaLaChiave(chiavi(turno)[0]!.id, 'sk_test_finta_398');
	expect(chiavi(turno)[0]?.stato).toBe('ferma');
});

test('«Salva» a turno finito: la carta si chiude anche se l’errore è un altro', async () => {
	const { turno, trasporto } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-dopo' }));
	const b = chiavi(turno)[0]!;
	// la risposta è in volo quando il turno finisce, e poi non riesce
	let fallisci!: () => void;
	rispostaRust = () => new Promise((_, no) => (fallisci = () => no('Permission denied')));
	const salvando = turno.salvaLaChiave(b.id, 'sk_test_finta_398');
	await vi.waitFor(() => expect(fallisci).toBeTypeOf('function'));
	trasporto.manda(fine());
	await attesa();
	expect(b.stato, 'una risposta in volo non si chiude da sola alla fine del turno').toBe('aperta');
	fallisci();
	await salvando;
	expect(chiavi(turno)[0]?.stato).toBe('ferma');
});

test('«Salva» che non riesce a turno finito: la carta si chiude e la richiesta si chiude anche dal lato Rust (che l’aveva rimessa in attesa)', async () => {
	const { turno, trasporto } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-dopo-rust' }));
	const b = chiavi(turno)[0]!;
	let fallisci!: () => void;
	rispostaRust = (args) =>
		args?.fermata
			? Promise.resolve(null)
			: new Promise((_, no) => (fallisci = () => no('Permission denied')));
	const salvando = turno.salvaLaChiave(b.id, 'sk_test_finta_398');
	await vi.waitFor(() => expect(fallisci).toBeTypeOf('function'));
	trasporto.manda(fine());
	await attesa();
	fallisci();
	await salvando;
	expect(chiavi(turno)[0]?.stato).toBe('ferma');
	// la carta è chiusa: la CLI non deve aspettare 25 minuti una risposta che nessuno può più dare
	await vi.waitFor(() =>
		expect(perId('r-dopo-rust')).toContainEqual({ id: 'r-dopo-rust', fermata: true })
	);
});

test('un errore di scrittura vero su una richiesta ancora aperta: la carta resta aperta e l’errore arriva alla carta (e la richiesta non si chiude)', async () => {
	const { turno } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-errore' }));
	rispostaRust = () => Promise.reject('Permission denied (os error 13)');
	await expect(turno.salvaLaChiave(chiavi(turno)[0]!.id, 'sk_test_finta_398')).rejects.toBe(
		'Permission denied (os error 13)'
	);
	expect(chiavi(turno)[0]?.stato).toBe('aperta');
	await attesa(20);
	expect(perId('r-errore').filter((a) => a?.fermata)).toEqual([]);
});

test('il turno finisce prima della risposta del comando: la chiave salvata si chiude «salvata»', async () => {
	const { turno, trasporto } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-corsa' }));
	let rispondi!: () => void;
	rispostaRust = () =>
		new Promise((ok) => (rispondi = () => ok({ ignorato_ora: false, non_ignorato: false })));
	const salvando = turno.salvaLaChiave(chiavi(turno)[0]!.id, 'sk_test_finta_398');
	await vi.waitFor(() => expect(rispondi).toBeTypeOf('function'));
	trasporto.manda(fine());
	await attesa();
	rispondi();
	await salvando;
	expect(chiavi(turno)[0]?.stato).toBe('salvata');
});

test('il .gitignore che non si è potuto aggiornare lo dice nella riga (come `.env` già in Git)', async () => {
	const { turno } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-git' }));
	rispostaRust = () => Promise.resolve({ ignorato_ora: false, non_ignorato: true });
	await turno.salvaLaChiave(chiavi(turno)[0]!.id, 'sk_test_finta_398');
	expect(chiavi(turno)[0]).toMatchObject({ stato: 'salvata', nonIgnorato: true });
});

test('il .gitignore non aggiornato si annuncia con la sua frase', async () => {
	const { turno } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-git-annuncio' }));
	rispostaRust = () => Promise.resolve({ ignorato_ora: false, non_ignorato: true });
	await turno.salvaLaChiave(chiavi(turno)[0]!.id, 'sk_test_finta_398');
	expect(turno.annunci.map((a) => a.testo)).toContain(
		'STRIPE_SECRET_KEY salvata in .env. Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit. Claude riprende.'
	);
});

test('la chiave sostituita con il .gitignore non aggiornato: la riga e l’annuncio dicono il rischio', async () => {
	const { turno } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-sostituita-git', esiste: true }));
	rispostaRust = () => Promise.resolve({ ignorato_ora: false, non_ignorato: true });
	await turno.salvaLaChiave(chiavi(turno)[0]!.id, 'sk_test_finta_398');
	expect(chiavi(turno)[0]).toMatchObject({ stato: 'sostituita', nonIgnorato: true });
	expect(turno.annunci.map((a) => a.testo)).toContain(
		'STRIPE_SECRET_KEY sostituita in .env. Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit. Claude riprende.'
	);
});

test('la chiusura dal lato Rust chiude la carta, con il motivo', async () => {
	const { turno } = await nuovo();
	richiestaArrivata(richiesta({ id: 'r-scaduta' }));
	chiusuraArrivata({ id: 'r-scaduta', motivo: 'scaduta' });
	expect(chiavi(turno)[0]?.stato).toBe('scaduta');
});

// ---------- Secondo giro di revisione (27/12) ----------

test('una richiesta che il bus butta (nessuna chat, la chat se ne va, 30 secondi) si chiude anche dal lato Rust', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	const nonPrende = { richiesta: () => false, chiusa: () => {} };
	const prende = { richiesta: () => true, chiusa: () => {} };
	// nessuna chat lavora: nessuno la prende
	richiestaArrivata(richiesta({ id: 'bus-senza-chat', sessione: 'sess-di-A' }));
	await vi.waitFor(() =>
		expect(perId('bus-senza-chat')).toEqual([{ id: 'bus-senza-chat', fermata: true }])
	);
	// una chat lavora ma non la prende, poi se ne va
	const smettiA = ascoltaLeChiavi(nonPrende);
	richiestaArrivata(richiesta({ id: 'bus-aspetta', sessione: 'sess-di-A' }));
	expect(perId('bus-aspetta'), 'finché la chat lavora aspetta').toEqual([]);
	smettiA();
	await vi.waitFor(() =>
		expect(perId('bus-aspetta')).toEqual([{ id: 'bus-aspetta', fermata: true }])
	);
	// passano 30 secondi e arriva una chat nuova
	const smettiC = ascoltaLeChiavi(nonPrende);
	richiestaArrivata(richiesta({ id: 'bus-scade', sessione: 'sess-di-A' }));
	vi.setSystemTime(Date.now() + 31_000);
	const smettiD = ascoltaLeChiavi(prende);
	try {
		await vi.waitFor(() =>
			expect(perId('bus-scade')).toEqual([{ id: 'bus-scade', fermata: true }])
		);
	} finally {
		smettiC();
		smettiD();
	}
});

test('una richiesta che una chat prende non si chiude dal bus', async () => {
	const { turno } = await nuovo();
	richiestaArrivata(richiesta({ id: 'bus-presa' }));
	expect(chiavi(turno)).toHaveLength(1);
	await attesa(20);
	expect(perId('bus-presa')).toEqual([]);
});

/** Una chat che ha mandato un turno con questa scelta: l'AI di quel turno, non quella che il menu dice poi. */
async function nuovoCon(scelta: ModelSelection) {
	const trasporto = new Trasporto();
	const turno = new Turno({ adapter: trasporto, chatKey: 'chat-prova', modelSel: scelta });
	stacca = turno.ascolta();
	await turno.invia('Fai pagare con la carta');
	return { turno, trasporto };
}

test('la chiave di processo provvisoria si decide dalla CLI del turno mandato: un turno di Codex la prende anche se il menu poi dice Claude', async () => {
	const { turno } = await nuovoCon({ channel: 'cli', cli: 'codex', model: 'gpt-5.5' });
	// con un id di processo che non è quello che la chat conosce: è così per Codex
	richiestaArrivata(richiesta({ id: 'cod-1', sessione: 'processo-di-codex' }));
	expect(chiavi(turno)).toHaveLength(1);
	// la persona sposta il menu (la scelta di adesso non è più quella del turno che gira)
	turno.chosenModelId = 'sub:default';
	richiestaArrivata(richiesta({ id: 'cod-2', sessione: 'processo-di-codex' }));
	expect(chiavi(turno), 'la seconda è dello stesso turno').toHaveLength(2);
});

test('un turno di Claude non prende la richiesta di un altro processo, anche se il menu dice Codex', async () => {
	const { turno } = await nuovo();
	turno.chosenModelId = 'cli:codex:gpt-5.5';
	richiestaArrivata(richiesta({ id: 'cla-1', sessione: 'processo-di-un-altro' }));
	expect(chiavi(turno)).toHaveLength(0);
});
