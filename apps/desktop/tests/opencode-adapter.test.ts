import { test, expect } from 'vitest';
import type { AgentEvent } from '@reasonance/transport-contract';
import { OpencodeCliAdapter } from '../src/lib/transport/opencode-adapter';
import type { AgentLine, TauriBridge } from '../src/lib/transport/tauri-adapter';

// #209 fetta 4: opencode assegna il suo session id (ses_…) → stessa meccanica di codex
// via CapturedIdCliAdapter, più il quirk exit-0-senza-ultimo-evento = turno OK.

const STEP_START =
	'{"type":"step_start","sessionID":"ses_ABC","part":{"id":"prt_1","type":"step-start"}}';
const TEXT =
	'{"type":"text","sessionID":"ses_ABC","part":{"id":"prt_2","type":"text","text":"Ciao!"}}';
const STEP_STOP =
	'{"type":"step_finish","sessionID":"ses_ABC","part":{"reason":"stop","type":"step-finish","tokens":{"input":10,"output":2,"cache":{"read":0,"write":0}}}}';

function fakeBridge() {
	const starts: Array<{ sessionId: string; resume: boolean; cli?: string }> = [];
	const stops: string[] = [];
	let onLine: ((l: AgentLine) => void) | undefined;
	const bridge: TauriBridge = {
		async start(args, cb) {
			starts.push({
				sessionId: args.sessionId,
				resume: args.resume,
				...(args.cli !== undefined ? { cli: args.cli } : {})
			});
			onLine = cb;
		},
		async send() {
			throw new Error('per-turno: niente agent_send');
		},
		async setModel() {
			throw new Error('un processo per turno: il modello va col turno, non con set_model');
		},
		async setEffort() {
			return true;
		},
		async interrupt() {
			throw new Error('per-turno: interrupt = stop');
		},
		async stop(sid) {
			stops.push(sid);
		}
	};
	return { bridge, starts, stops, line: (l: AgentLine) => onLine?.(l) };
}

test('send() si risolve col ses_… di opencode; resume con -s sulla stessa sessione', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new OpencodeCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	const pending = adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'opencode' });
	expect(starts[0]).toMatchObject({ sessionId: 'prov-1', resume: false, cli: 'opencode' });
	line({ kind: 'stdout', line: STEP_START });
	const sid = await pending; // il primo evento porta già il sessionID
	expect(sid).toBe('ses_ABC');

	line({ kind: 'stdout', line: TEXT });
	line({ kind: 'stdout', line: STEP_STOP });
	line({ kind: 'exit', code: 0 });
	expect(events.some((e) => e.type === 'error')).toBe(false);
	expect(events.filter((e) => e.type === 'done')).toHaveLength(1);

	const pending2 = adapter.send({ prompt: 'ancora', sessionId: sid });
	expect(starts[1]).toMatchObject({ sessionId: 'ses_ABC', resume: true, cli: 'opencode' });
	line({ kind: 'stdout', line: STEP_START }); // l'id arriva dagli eventi anche in ripresa
	expect(await pending2).toBe(sid);
});

test('quirk noto: exit 0 PRIMA dello step_finish finale → done ok, nessun errore', async () => {
	const { bridge, line } = fakeBridge();
	const adapter = new OpencodeCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	const pending = adapter.send({ prompt: 'ciao' });
	line({ kind: 'stdout', line: STEP_START });
	await pending;
	line({ kind: 'stdout', line: TEXT });
	line({ kind: 'exit', code: 0 }); // niente step_finish "stop" (issue nota della CLI)

	const done = events.find((e) => e.type === 'done');
	expect(done?.type === 'done' && done.status).toBe('ok');
	expect(events.some((e) => e.type === 'error')).toBe(false);
});

test('exit NON-zero senza done → errore con hint di configurazione', async () => {
	const { bridge, line } = fakeBridge();
	const adapter = new OpencodeCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	const pending = adapter.send({ prompt: 'ciao' });
	line({ kind: 'exit', code: 1 });
	expect(await pending).toBe('prov-1'); // ripiego, niente deadlock
	const err = events.find((e) => e.type === 'error');
	expect(err?.type === 'error' && err.message).toContain('opencode');
	expect(events.at(-1)?.type === 'done' && events.at(-1)).toMatchObject({ status: 'error' });
});

test('«Ferma» subito in una conversazione ripresa: il messaggio dopo la riprende ancora, con la sua storia (#442)', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new OpencodeCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const primo = adapter.send({ prompt: 'ciao' });
	line({ kind: 'stdout', line: STEP_START });
	const sid = await primo;
	line({ kind: 'stdout', line: STEP_STOP });
	line({ kind: 'exit', code: 0 });

	// secondo messaggio, fermato prima che opencode scriva il suo primo evento: esce senza ridire l'id
	void adapter.send({ prompt: 'ancora', sessionId: sid });
	await adapter.interrupt(sid);
	line({ kind: 'exit', code: null });

	// il terzo riprende la stessa conversazione, non ne apre una nuova
	void adapter.send({ prompt: 'e poi', sessionId: sid });
	expect(starts[2]).toMatchObject({ sessionId: 'ses_ABC', resume: true });
});

test('una conversazione ripresa che opencode non conosce più (esce senza id, senza «Ferma»): il messaggio dopo ne apre una nuova', async () => {
	const { bridge, starts, line } = fakeBridge();
	let n = 0;
	const adapter = new OpencodeCliAdapter({ bridge, newSessionId: () => `prov-${++n}` });
	void adapter.send({ prompt: 'riprendi', sessionId: 'ses_SPARITA' });
	line({ kind: 'stderr', line: 'Session not found' });
	line({ kind: 'exit', code: 1 });
	void adapter.send({ prompt: 'di nuovo', sessionId: 'ses_SPARITA' });
	expect(starts[1]).toMatchObject({ resume: false });
});
