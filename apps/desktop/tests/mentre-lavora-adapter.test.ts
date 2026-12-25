import { test, expect, vi } from 'vitest';
import type { AgentEvent, MessageEvent } from '@reasonance/transport-contract';
import { TauriAdapter, type AgentLine, type TauriBridge } from '../src/lib/transport/tauri-adapter';
import { CodexCliAdapter } from '../src/lib/transport/codex-adapter';
import { OpencodeCliAdapter } from '../src/lib/transport/opencode-adapter';
import { trasportiDalleRicette } from '../src/lib/transport/adapter';
import { SwitchingAdapter } from '../src/lib/transport/switching-adapter';
import { ricetta } from '../src/lib/transport/recipes';

// #396, scrivere mentre l'AI lavora: gli adattatori. Le righe hanno la forma di quelle della CLI nelle prove dal vivo del 24/12/2026
// (Claude Code 2.1.357, Codex 0.180.0), con valori inventati.

const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';
const CAPACITA = ['msg_lifecycle_v1', 'interrupt_cancel_queued_v1', 'interrupt_send_now_v1'];
const init = (capabilities: string[]) =>
	JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-haiku-5', capabilities });
const ciclo = (uuid: string, state: string) =>
	JSON.stringify({ type: 'command_lifecycle', command_uuid: uuid, state });
const risultato = JSON.stringify({
	type: 'result',
	subtype: 'success',
	is_error: false,
	usage: {}
});

function claude(opts: { dichiara?: string[] | null; midTurn?: 'next-step' | 'after-turn' } = {}) {
	let onLine: ((l: AgentLine) => void) | undefined;
	const calls = {
		sends: [] as Array<{ sessionId: string; text: string; messageId?: string | undefined }>,
		interrupts: [] as Array<{
			sessionId: string;
			dropQueued?: boolean | undefined;
			sendNow?: string | undefined;
		}>,
		cancels: [] as Array<[string, string]>
	};
	let rispondeAlRitiro: ((id: string) => void) | undefined;
	let rifiutaIlRitiro = false;
	const bridge: TauriBridge = {
		start: async (_args, cb) => {
			onLine = cb;
		},
		send: async (sessionId, text, _i, _d, messageId) => {
			calls.sends.push({ sessionId, text, messageId });
		},
		interrupt: async (sessionId, dropQueued, sendNow) => {
			calls.interrupts.push({ sessionId, dropQueued, sendNow });
		},
		cancelMessage: async (sessionId, messageId) => {
			calls.cancels.push([sessionId, messageId]);
			if (rifiutaIlRitiro) throw new Error('rust_agent_non_accetta_input');
			rispondeAlRitiro?.(messageId);
			return true;
		},
		setModel: async () => true,
		setEffort: async () => true,
		stop: async () => {}
	};
	const events: AgentEvent[] = [];
	const adapter = new TauriAdapter({
		bridge,
		newSessionId: () => 'sess-1',
		cli: 'claude',
		displayName: 'Claude',
		midTurn: opts.midTurn ?? 'next-step'
	});
	adapter.onEvent((e) => events.push(e));
	const stdout = (line: string) => onLine?.({ kind: 'stdout', line });
	const exit = (code: number | null) => onLine?.({ kind: 'exit', code });
	return {
		exit,
		adapter,
		calls,
		events,
		stdout,
		/** Il lato Rust rifiuta la richiesta di togliere un messaggio dalla fila (il canale si sta chiudendo). */
		rifiutaRitiri: () => (rifiutaIlRitiro = true),
		/** Claude risponde al ritiro come la CLI vera: `cancelled` (o `started`, se lo aveva già preso). */
		alRitiro: (f: (id: string) => string) => (rispondeAlRitiro = (id) => stdout(f(id))),
		avvia: async () => {
			await adapter.send({ prompt: 'ciao' });
			if (opts.dichiara !== null) stdout(init(opts.dichiara ?? CAPACITA));
		},
		messaggi: () => events.filter((e): e is MessageEvent => e.type === 'message')
	};
}

test('Claude: «next-step» solo se la CLI ha dichiarato la sua coda in `system/init`', async () => {
	const c = claude();
	// il processo non ha ancora detto niente: la chat non si fida
	expect(c.adapter.midTurn('sess-1')).toBe('after-turn');
	await c.avvia();
	expect(c.adapter.midTurn('sess-1')).toBe('next-step');
	// una versione della CLI che togliesse una delle due capacità: la fila la tiene la chat
	const senza = claude({ dichiara: ['msg_lifecycle_v1'] });
	await senza.avvia();
	expect(senza.adapter.midTurn('sess-1')).toBe('after-turn');
	// qwen e qoder parlano lo stesso dialetto ma la loro ricetta non dice «next-step»
	const qwen = claude({ midTurn: 'after-turn' });
	await qwen.avvia();
	expect(qwen.adapter.midTurn('sess-1')).toBe('after-turn');
	// una sessione che non c'è
	expect(c.adapter.midTurn('altra')).toBe('after-turn');
	expect(c.adapter.midTurn(undefined)).toBe('after-turn');
});

test('Claude: il messaggio scritto a metà turno va sullo stdin col suo id, e non apre un turno', async () => {
	const c = claude();
	await c.avvia();
	const esito = await c.adapter.steer({
		sessionId: 'sess-1',
		messageId: U2,
		prompt: 'cambia il piano'
	});
	expect(esito).toBe('queued');
	expect(c.calls.sends).toEqual([{ sessionId: 'sess-1', text: 'cambia il piano', messageId: U2 }]);
});

test('Claude: senza un turno in corso, o senza la coda, il messaggio non va alla CLI («no-turn»)', async () => {
	const c = claude();
	await c.avvia();
	c.stdout(risultato); // il turno è finito
	expect(await c.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'dopo' })).toBe(
		'no-turn'
	);
	const senza = claude({ dichiara: ['msg_lifecycle_v1'] });
	await senza.avvia();
	expect(await senza.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'x' })).toBe(
		'no-turn'
	);
	expect(senza.calls.sends).toEqual([]);
});

test('Claude: gli eventi della fila arrivano a chi ascolta, e il messaggio preso dopo la fine è un turno nuovo', async () => {
	const c = claude();
	await c.avvia();
	await c.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'poi anche questo' });
	c.stdout(ciclo(U2, 'queued'));
	c.stdout(risultato); // il primo turno finisce senza altri passi
	c.stdout(ciclo(U2, 'started')); // la CLI comincia il secondo da sola
	expect(c.messaggi().map((e) => e.state)).toEqual(['queued', 'started']);
	expect(c.events.map((e) => e.type)).toContain('done');
	// da qui un turno è di nuovo in corso: un altro messaggio può entrarci
	expect(await c.adapter.steer({ sessionId: 'sess-1', messageId: U3, prompt: 'e questo' })).toBe(
		'queued'
	);
});

test('Claude, «Ritira»: tolto dalla fila se la CLI risponde cancelled; già letto se risponde started; un messaggio già tolto resta tolto', async () => {
	const c = claude();
	await c.avvia();
	await c.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'a' });
	await c.adapter.steer({ sessionId: 'sess-1', messageId: U3, prompt: 'b' });
	c.alRitiro((id) => ciclo(id, id === U2 ? 'cancelled' : 'started'));
	expect(await c.adapter.withdraw('sess-1', U2)).toBe('removed');
	expect(c.calls.cancels).toEqual([['sess-1', U2]]);
	// U3: la CLI lo ha preso un attimo prima del ritiro → non è tolto: è letto
	expect(await c.adapter.withdraw('sess-1', U3)).toBe('taken');
	// un messaggio già tolto non si chiede un'altra volta alla CLI, e non diventa «già letto» perché non è più in fila
	expect(await c.adapter.withdraw('sess-1', U2)).toBe('removed');
	expect(c.calls.cancels).toHaveLength(2);
});

test('Claude, «Ritira» senza risposta: nessun tempo lo decide, resta aperto finché la CLI non dice `cancelled` o `started` (#396, terzo giro)', async () => {
	vi.useFakeTimers();
	try {
		const c = claude();
		await c.avvia();
		await c.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'a' });
		// la CLI non risponde a `cancel_async_message`
		let esito: string | undefined;
		void c.adapter.withdraw('sess-1', U2).then((e) => (esito = e));
		// passa un'ora: niente
		await vi.advanceTimersByTimeAsync(3_600_000);
		expect(esito).toBeUndefined();
		// quando la CLI dice cosa ne ha fatto, risponde
		c.stdout(ciclo(U2, 'cancelled'));
		await vi.advanceTimersByTimeAsync(0);
		expect(esito).toBe('removed');
	} finally {
		vi.useRealTimers();
	}
});

test('Claude, il processo si chiude: ciò che aveva in fila non lo leggerà mai, e l’adattatore lo dice con un `cancelled` per messaggio (motivo: processo chiuso); «Ritira» in sospeso risponde «chiuso»', async () => {
	const c = claude();
	await c.avvia();
	await c.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'a' });
	await c.adapter.steer({ sessionId: 'sess-1', messageId: U3, prompt: 'b' });
	c.stdout(ciclo(U3, 'started')); // U3 lo ha già letto
	const esito = c.adapter.withdraw('sess-1', U2);
	await Promise.resolve();
	c.exit(1); // il processo esce
	expect(await esito).toBe('closed');
	// solo U2 era ancora in fila: un `cancelled` con il suo motivo, dopo l'errore e la fine del turno
	const cancellati = c.messaggi().filter((e) => e.state === 'cancelled');
	expect(cancellati.map((e) => [e.messageId, e.motivo])).toEqual([[U2, 'processo-chiuso']]);
	expect(c.events.map((e) => e.type).lastIndexOf('done')).toBeLessThan(
		c.events.findIndex((e) => e.type === 'message' && e.state === 'cancelled')
	);
	// una sessione che non c'è
	expect(await c.adapter.withdraw('sess-1', U3)).toBe('closed');
	expect(await c.adapter.withdraw('mai-vista', U3)).toBe('closed');
});

test('Claude, «Ferma e manda ora» su un messaggio in fila: `interrupt` con `sendNow`, senza svuotare la fila', async () => {
	const c = claude();
	await c.avvia();
	await c.adapter.interrupt('sess-1', { sendNow: U2 });
	expect(c.calls.interrupts).toEqual([{ sessionId: 'sess-1', dropQueued: false, sendNow: U2 }]);
});

test('Claude, «Ferma»: con `dropQueued` ferma anche la fila; senza, la lascia (serve a «Ferma e manda ora»)', async () => {
	const c = claude();
	await c.avvia();
	await c.adapter.interrupt('sess-1', { dropQueued: true });
	await c.adapter.interrupt('sess-1');
	expect(c.calls.interrupts).toEqual([
		{ sessionId: 'sess-1', dropQueued: true, sendNow: undefined },
		{ sessionId: 'sess-1', dropQueued: false, sendNow: undefined }
	]);
});

// ── Codex ──
function codex(steer: (key: string, testo: string) => Promise<boolean>) {
	let onLine: ((l: AgentLine) => void) | undefined;
	const steers: Array<{ key: string; testo: string; cwd: string | undefined }> = [];
	const bridge: TauriBridge = {
		start: async (_a, cb) => {
			onLine = cb;
		},
		send: async () => {},
		interrupt: async () => {},
		setModel: async () => true,
		setEffort: async () => true,
		stop: async () => {},
		steer: async (key, testo, _i, cwd) => {
			steers.push({ key, testo, cwd });
			return steer(key, testo);
		}
	};
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'chat-1' });
	const thread = 'thread-1';
	const avvio = adapter.send({ prompt: 'ciao' });
	onLine?.({
		kind: 'stdout',
		line: JSON.stringify({
			method: 'turn/started',
			params: { threadId: thread, turn: { id: 't1' } }
		})
	});
	return { adapter, steers, avvio, riga: (l: AgentLine) => onLine?.(l) };
}

test('Codex: il messaggio entra subito nel turno («immediate»), e la chiave è quella della sessione', async () => {
	const c = codex(async () => true);
	const sid = await c.avvio;
	expect(c.adapter.midTurn(sid)).toBe('immediate');
	const esito = await c.adapter.steer({
		sessionId: sid,
		messageId: U2,
		prompt: 'cambia',
		cwd: '/p'
	});
	expect(esito).toBe('taken');
	expect(c.steers).toEqual([{ key: 'chat-1', testo: 'cambia', cwd: '/p' }]);
});

test('Codex: il turno era appena finito (il lato Rust dice di no): «no-turn», e la chat manda il messaggio come turno nuovo', async () => {
	const c = codex(async () => false);
	const sid = await c.avvio;
	expect(await c.adapter.steer({ sessionId: sid, messageId: U2, prompt: 'tardi' })).toBe('no-turn');
	// dopo la fine del turno (l'uscita) non si prova nemmeno
	c.riga({ kind: 'exit', code: 0, chat: true, thread: 'thread-1' });
	expect(await c.adapter.steer({ sessionId: sid, messageId: U3, prompt: 'più tardi' })).toBe(
		'no-turn'
	);
	expect(c.steers).toHaveLength(1);
});

test('Codex col ripiego su `exec`: niente processo che resta, il messaggio aspetta la fine del turno', async () => {
	const c = codex(async () => true);
	const sid = await c.avvio;
	c.riga({ kind: 'ripiego', motivo: 'codex è troppo vecchio' });
	expect(c.adapter.midTurn(sid)).toBe('after-turn');
	expect(await c.adapter.steer({ sessionId: sid, messageId: U2, prompt: 'x' })).toBe('no-turn');
	expect(c.steers).toEqual([]);
});

test('le altre CLI prendono un messaggio per volta: opencode, antigravity, qwen, qoder e il canale API', () => {
	expect(new OpencodeCliAdapter().midTurn('s')).toBe('after-turn');
	const t = trasportiDalleRicette();
	for (const cli of ['antigravity', 'qwen', 'opencode', 'qoder'])
		expect(t.clis?.[cli]?.midTurn?.('x'), cli).toBe('after-turn');
	expect(t.api.midTurn?.('x') ?? 'after-turn').toBe('after-turn');
	// la ricetta dice la stessa cosa: solo Claude e Codex hanno qualcosa di diverso
	expect(ricetta('claude').midTurn).toBe('next-step');
	expect(ricetta('codex').midTurn).toBe('immediate');
	for (const cli of ['antigravity', 'qwen', 'opencode', 'qoder'] as const)
		expect(ricetta(cli).midTurn ?? 'after-turn', cli).toBe('after-turn');
});

test('lo SwitchingAdapter manda ogni messaggio al trasporto dove è nata la sessione', async () => {
	const c = claude();
	const switching = new SwitchingAdapter({
		subscription: c.adapter,
		api: {
			send: async () => 'api-1',
			interrupt: async () => {},
			stop: async () => {},
			onEvent: () => () => {}
		}
	});
	const sid = await switching.send({ prompt: 'ciao' });
	c.stdout(init(CAPACITA));
	expect(switching.midTurn(sid)).toBe('next-step');
	expect(await switching.steer({ sessionId: sid, messageId: U2, prompt: 'x' })).toBe('queued');
	// una sessione che lo Switching non conosce: niente da fare, e non rompe
	expect(switching.midTurn('mai-vista')).toBe('after-turn');
	expect(await switching.steer({ sessionId: 'mai-vista', messageId: U3, prompt: 'x' })).toBe(
		'no-turn'
	);
	expect(await switching.withdraw('mai-vista', U3)).toBe('closed');
});

test('la ricetta di Claude parte come la coda dei messaggi la vuole: stdin vivo, righe di stato e di controllo (`controlla-coda-claude.mjs` lo prova sulla CLI vera)', () => {
	const r = ricetta('claude');
	const argv = r.launch.newSession.filter((a): a is string => typeof a === 'string');
	for (const flag of ['--input-format', 'stream-json', '--include-partial-messages'])
		expect(argv, flag).toContain(flag);
	expect(r.turnDelivery).toBe('stdin-stream-json');
	expect(r.interrupt).toBe('control-line');
});

// ── Sesto giro (quinta revisione, 5eab0bb) ──

test('Claude, il lato Rust rifiuta la richiesta di ritiro: l’errore arriva a chi chiama, e la voce non resta aperta (il messaggio resta nella fila: «non ritirato»)', async () => {
	const c = claude();
	await c.avvia();
	await c.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'Aggiungi il telefono.' });
	c.rifiutaRitiri();
	await expect(c.adapter.withdraw('sess-1', U2)).rejects.toThrow('rust_agent_non_accetta_input');
	// nessuno aspetta più una risposta per lui: la CLI lo prende (era ancora in fila) e lo dice, o lo toglie un ritiro nuovo
	c.stdout(ciclo(U2, 'started'));
	expect(c.messaggi().map((e) => e.state)).toContain('started');
});

test('Claude, «Ferma e manda ora» con `started` del messaggio scelto PRIMA del `result` del turno fermato: chi ascolta vede prima la fine del turno fermato e poi l’inizio del nuovo, mai il contrario', async () => {
	const c = claude();
	await c.avvia();
	await c.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'Cambia piano.' });
	c.stdout(ciclo(U2, 'queued'));
	await c.adapter.interrupt('sess-1', { sendNow: U2 });
	const visti = () =>
		c.events
			.filter((e) => e.type === 'done' || (e.type === 'message' && e.state === 'started'))
			.map((e) => (e.type === 'done' ? `done:${e.status}` : 'started'));
	// la CLI risponde alla richiesta, dice `started` e solo dopo il `result` del turno che ha fermato
	c.stdout(
		JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'r' } })
	);
	c.stdout(ciclo(U2, 'started'));
	expect(
		visti(),
		'il `started` aspetta il turno fermato: non è una lettura a metà di quello'
	).toEqual([]);
	c.stdout(
		JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, usage: {} })
	);
	expect(visti()[0]).toMatch(/^done:/);
	expect(visti()[1]).toBe('started');
	// il turno nuovo è in corso: un'uscita del processo adesso è un errore, e «Ferma» lo ferma
	c.exit(1);
	expect(c.events.some((e) => e.type === 'error')).toBe(true);
});

test('Claude, «Ferma e manda ora» con l’ordine di sempre (`result` e poi `started`): non cambia niente', async () => {
	const c = claude();
	await c.avvia();
	await c.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'Cambia piano.' });
	await c.adapter.interrupt('sess-1', { sendNow: U2 });
	c.stdout(
		JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, usage: {} })
	);
	c.stdout(ciclo(U2, 'started'));
	const nomi = c.events
		.filter((e) => e.type === 'done' || (e.type === 'message' && e.state === 'started'))
		.map((e) => e.type);
	expect(nomi).toEqual(['done', 'message']);
});

test('Claude, «Ferma e manda ora» su un messaggio che la CLI aveva già letto a metà turno (`started` prima della risposta alla richiesta): è una lettura come le altre, non l’inizio di un turno nuovo', async () => {
	const c = claude();
	await c.avvia();
	await c.adapter.steer({ sessionId: 'sess-1', messageId: U2, prompt: 'Cambia piano.' });
	await c.adapter.interrupt('sess-1', { sendNow: U2 });
	// la CLI lo leggeva proprio allora: `started` prima di rispondere alla richiesta
	c.stdout(ciclo(U2, 'started'));
	expect(c.messaggi().map((e) => e.state)).toContain('started');
	c.stdout(
		JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: 'r' } })
	);
	c.stdout(
		JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, usage: {} })
	);
	// il turno fermato è finito e non ne comincia un altro: un'uscita del processo adesso non è un errore di un turno in corso
	const errori = c.events.filter((e) => e.type === 'error').length;
	c.exit(0);
	expect(c.events.filter((e) => e.type === 'error')).toHaveLength(errori);
});
