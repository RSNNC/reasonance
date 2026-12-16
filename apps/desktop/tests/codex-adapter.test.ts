import { test, expect } from 'vitest';
import type { AgentEvent } from '@reasonance/transport-contract';
import { CodexCliAdapter } from '../src/lib/transport/codex-adapter';
import type { AgentLine, TauriBridge } from '../src/lib/transport/tauri-adapter';

// #209 fetta 3: il thread id lo assegna CODEX → send() si risolve col thread id vero
// (quello persistito e passato a `exec resume`), non con la chiave provvisoria.

const THREAD = '{"type":"thread.started","thread_id":"019f5277-a599-7512-9bb4-808609af998a"}';
const MSG =
	'{"type":"item.completed","item":{"id":"item_2","type":"agent_message","text":"Fatto."}}';
const TURN_DONE =
	'{"type":"turn.completed","usage":{"input_tokens":240,"cached_input_tokens":0,"output_tokens":22}}';

function fakeBridge() {
	const starts: Array<{ sessionId: string; resume: boolean; cli?: string; effort?: string }> = [];
	const stops: string[] = [];
	let onLine: ((l: AgentLine) => void) | undefined;
	const bridge: TauriBridge = {
		async start(args, cb) {
			starts.push({
				sessionId: args.sessionId,
				resume: args.resume,
				...(args.cli !== undefined ? { cli: args.cli } : {}),
				...(args.effort !== undefined ? { effort: args.effort } : {})
			});
			onLine = cb;
		},
		async send() {
			throw new Error('codex non usa agent_send (per-turno)');
		},
		async setModel() {
			throw new Error('un processo per turno: il modello va col turno, non con set_model');
		},
		async setEffort() {
			throw new Error(
				'un processo per turno: il livello va col turno, non con apply_flag_settings'
			);
		},
		async interrupt() {
			throw new Error('codex non usa la control-line di interrupt');
		},
		async stop(sid) {
			stops.push(sid);
		}
	};
	return { bridge, starts, stops, line: (l: AgentLine) => onLine?.(l) };
}

test('send() si risolve col THREAD ID di codex; il turno dopo fa `exec resume <thread>`', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	const pending = adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'codex' });
	expect(starts[0]).toMatchObject({ sessionId: 'prov-1', resume: false, cli: 'codex' });
	line({ kind: 'stdout', line: THREAD });
	const sid = await pending;
	expect(sid).toBe('019f5277-a599-7512-9bb4-808609af998a');

	line({ kind: 'stdout', line: MSG });
	line({ kind: 'stdout', line: TURN_DONE });
	line({ kind: 'exit', code: 0 });
	// Gli eventi UI portano il thread id (ChatView filtra su quello dopo la risoluzione).
	expect(events.every((e) => e.sessionId === sid)).toBe(true);
	expect(events.some((e) => e.type === 'error')).toBe(false);

	// Turno successivo: la chiave di processo È il thread id → resume.
	const pending2 = adapter.send({ prompt: 'ancora', sessionId: sid });
	expect(starts[1]).toMatchObject({ sessionId: sid, resume: true, cli: 'codex' });
	line({ kind: 'stdout', line: THREAD });
	expect(await pending2).toBe(sid);
});

test('interrupt col thread id raggiunge il PROCESSO (chiave provvisoria) → done cancelled', async () => {
	const { bridge, stops, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	const pending = adapter.send({ prompt: 'lavora' });
	line({ kind: 'stdout', line: THREAD });
	const sid = await pending;

	await adapter.interrupt(sid); // l'UI conosce solo il thread id
	expect(stops).toEqual(['prov-1']); // …ma il kill va alla chiave del processo
	line({ kind: 'exit', code: null });
	const done = events.find((e) => e.type === 'done');
	expect(done?.type === 'done' && done.status).toBe('cancelled');
	expect(events.some((e) => e.type === 'error')).toBe(false);
});

test('processo morto PRIMA del thread.started → send() si sblocca e l’errore è utile', async () => {
	const { bridge, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	const pending = adapter.send({ prompt: 'ciao' });
	line({ kind: 'stdout', line: 'Reading prompt from stdin...' }); // riga REALE non-JSON
	line({ kind: 'exit', code: 1 });
	const sid = await pending; // ripiego: chiave provvisoria, niente deadlock
	expect(sid).toBe('prov-1');
	const err = events.find((e) => e.type === 'error');
	expect(err?.type === 'error' && err.message).toContain('stdin');
	expect(events.at(-1)?.type === 'done' && events.at(-1)).toMatchObject({ status: 'error' });
});

test('#3: il processo di prima esce quando il turno dopo è già partito, e il turno dopo non muore con lui', async () => {
	const linee: Array<(l: AgentLine) => void> = [];
	const bridge: TauriBridge = {
		async start(_args, cb) {
			linee.push(cb);
		},
		async send() {},
		async setModel() {
			return false;
		},
		async setEffort() {
			throw new Error(
				'un processo per turno: il livello va col turno, non con apply_flag_settings'
			);
		},
		async interrupt() {},
		async stop() {}
	};
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	// Il terzo turno di una chat: riprende la sessione col thread id, come chiave del processo.
	const sid = '019f5277-a599-7512-9bb4-808609af998a';
	void adapter.send({ prompt: 'cambia lo sfondo', sessionId: sid });
	linee[0]!({ kind: 'stdout', line: THREAD });
	linee[0]!({ kind: 'stdout', line: MSG });
	linee[0]!({ kind: 'stdout', line: TURN_DONE });
	// Codex chiude ancora i suoi aiutanti: il processo non è uscito, e la persona manda già il turno dopo.
	void adapter.send({ prompt: 'aggiungi la data', sessionId: sid });
	events.length = 0;
	// Ora esce il processo di prima (il lato Rust lo abbatte se non esce da sé): non è del turno nuovo.
	linee[0]!({ kind: 'exit', code: null });
	expect(events.filter((e) => e.type === 'error' || e.type === 'done')).toEqual([]);

	// Il turno nuovo va avanti con il suo processo e finisce bene.
	linee[1]!({ kind: 'stdout', line: THREAD });
	linee[1]!({ kind: 'stdout', line: MSG });
	linee[1]!({ kind: 'stdout', line: TURN_DONE });
	linee[1]!({ kind: 'exit', code: 0 });
	expect(events.some((e) => e.type === 'error')).toBe(false);
	expect(events.filter((e) => e.type === 'done').map((e) => e.status)).toEqual(['ok']);
});

test('#417 il livello va col lancio di ogni turno; Automatico non si passa', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const primo = adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'codex', effort: 'xhigh' });
	line({ kind: 'stdout', line: THREAD });
	const sid = await primo;
	line({ kind: 'stdout', line: TURN_DONE });
	line({ kind: 'exit', code: 0 });
	const secondo = adapter.send({
		prompt: 'e poi',
		sessionId: sid,
		channel: 'cli',
		cli: 'codex',
		effort: 'default'
	});
	line({ kind: 'stdout', line: THREAD });
	await secondo;
	expect(starts[0]?.effort).toBe('xhigh');
	expect(starts[1]).toMatchObject({ resume: true });
	expect(starts[1]?.effort).toBeUndefined();
});
