import { test, expect } from 'vitest';
import type { AgentEvent } from '@reasonance/transport-contract';
import { AntigravityCliAdapter } from '../src/lib/transport/antigravity-adapter';
import type { AgentLine, TauriBridge } from '../src/lib/transport/tauri-adapter';

// #359: Antigravity è PER-TURNO, con l'id della conversazione ASSEGNATO da agy (`init`): send() si risolve con l'id
// vero (quello salvato e passato a `--conversation`), non con la chiave provvisoria. Righe vere di agy 1.5.0 col
// finto server Gemini (05/11/2026).

const TURNO: readonly string[] = [
	'{"event":"init","conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","init":{"cwd":"/home/persona/progetto","tools":["ask_custom_permission","ask_permission"],"permission_mode":"always-proceed"}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":0,"state":"DONE","step_type":"user_input"}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Let me "}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"look at "}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"the folder."}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"\\n","duration_seconds":3.507961258,"usage":{"input_tokens":1200,"output_tokens":27,"thinking_tokens":7,"cache_read_tokens":0,"total_tokens":1227}}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"run_command","tool_info":{"name":"run_command","parameters":{"CommandLine":"ls -1"}}}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":2,"state":"DONE","step_type":"tool","tool_name":"run_command","duration_seconds":0.712856893,"tool_info":{"name":"run_command","parameters":{"CommandLine":"ls -1"},"output":"Command exited with code 0.\\n\\nCommand output:\\nnuovo.txt\\r\\n"}}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":3,"state":"DONE","step_type":"agent_response","duration_seconds":0.70355597,"usage":{"input_tokens":1200,"output_tokens":27,"thinking_tokens":7,"cache_read_tokens":0,"total_tokens":1227}}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":4,"state":"ACTIVE","step_type":"tool","tool_name":"write_file","tool_info":{"name":"write_file","parameters":{"Path":"/home/persona/progetto/nuovo.txt"}}}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":4,"state":"DONE","step_type":"tool","tool_name":"write_file","duration_seconds":0.70543468,"tool_info":{"name":"write_file","parameters":{"Path":"/home/persona/progetto/nuovo.txt"}}}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":5,"state":"ACTIVE","step_type":"agent_response","text_delta":"Hi! "}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":5,"state":"ACTIVE","step_type":"agent_response","text_delta":"I listed the folder "}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":5,"state":"ACTIVE","step_type":"agent_response","text_delta":"and wrote nuovo.txt."}}',
	'{"event":"step_update","step_update":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","step_index":5,"state":"DONE","step_type":"agent_response","text_delta":"\\n","duration_seconds":2.805388658,"usage":{"input_tokens":1200,"output_tokens":27,"thinking_tokens":7,"cache_read_tokens":0,"total_tokens":1227}}}',
	'{"event":"result","result":{"conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","status":"SUCCESS","response":"Let me look at the folder.\\nHi! I listed the folder and wrote nuovo.txt.\\n","duration_seconds":7.084751265,"num_turns":1,"usage":{"input_tokens":3600,"output_tokens":81,"thinking_tokens":21,"cache_read_tokens":0,"total_tokens":3681}}}'
];
const ID = '35beaa5c-851e-4154-8d86-df4bce3519c6';

function fakeBridge() {
	const starts: Array<{ sessionId: string; resume: boolean; cli?: string; model?: string }> = [];
	const stops: string[] = [];
	let onLine: ((l: AgentLine) => void) | undefined;
	const bridge: TauriBridge = {
		async start(args, cb) {
			starts.push({
				sessionId: args.sessionId,
				resume: args.resume,
				...(args.cli !== undefined ? { cli: args.cli } : {}),
				...(args.model !== undefined ? { model: args.model } : {})
			});
			onLine = cb;
		},
		async send() {
			throw new Error('antigravity non usa agent_send (per-turno)');
		},
		async setModel() {
			throw new Error('un processo per turno: il modello va col turno, non con set_model');
		},
		async setEffort() {
			return true;
		},
		async interrupt() {
			throw new Error('antigravity non usa la control-line di interrupt');
		},
		async stop(sid) {
			stops.push(sid);
		}
	};
	return { bridge, starts, stops, line: (l: AgentLine) => onLine?.(l) };
}

function collect(adapter: AntigravityCliAdapter): AgentEvent[] {
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	return events;
}

test("send() si risolve con l'id di agy; il turno dopo riprende QUELLA conversazione", async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new AntigravityCliAdapter({ bridge, newSessionId: () => 'provvisorio' });
	const events = collect(adapter);

	const sid = adapter.send({ prompt: 'guarda la cartella', channel: 'cli', cli: 'antigravity' });
	expect(starts[0]).toMatchObject({ sessionId: 'provvisorio', resume: false, cli: 'antigravity' });
	for (const l of TURNO) line({ kind: 'stdout', line: l });
	line({ kind: 'exit', code: 0 }); // fine del processo del turno: NESSUN errore
	expect(await sid).toBe(ID);

	const tipi = events.map((e) => e.type);
	expect(tipi).toContain('text');
	expect(tipi.filter((t) => t === 'tool_use')).toHaveLength(2);
	expect(tipi.filter((t) => t === 'done')).toHaveLength(1);
	expect(tipi).not.toContain('error');
	expect(events.at(-1)).toMatchObject({ type: 'done', status: 'ok', sessionId: ID });

	void adapter.send({ prompt: 'ancora', sessionId: ID, model: 'gemini-3.1-pro-high' });
	expect(starts[1]).toMatchObject({
		sessionId: ID,
		resume: true,
		cli: 'antigravity',
		model: 'gemini-3.1-pro-high'
	});
});

test("«Ferma» uccide il processo del turno, anche chiamato con l'id vero → done cancelled, nessun errore", async () => {
	const { bridge, stops, line } = fakeBridge();
	const adapter = new AntigravityCliAdapter({ bridge, newSessionId: () => 'provvisorio' });
	const events = collect(adapter);

	const sid = adapter.send({ prompt: 'lavora' });
	for (const l of TURNO.slice(0, 4)) line({ kind: 'stdout', line: l });
	expect(await sid).toBe(ID);
	await adapter.interrupt(ID);
	expect(stops).toEqual(['provvisorio']); // l'alias porta al processo giusto
	line({ kind: 'exit', code: null }); // ucciso: niente result

	expect(events.at(-1)).toMatchObject({ type: 'done', status: 'cancelled' });
	expect(events.some((e) => e.type === 'error')).toBe(false);
});

test('uscita senza result né «Ferma» → errore con le parole in chiaro di agy', async () => {
	const { bridge, line } = fakeBridge();
	const adapter = new AntigravityCliAdapter({ bridge, newSessionId: () => 'provvisorio' });
	const events = collect(adapter);

	void adapter.send({ prompt: 'ciao' });
	line({ kind: 'stdout', line: TURNO[0]! });
	line({ kind: 'stdout', line: 'panic: qualcosa si è rotto' });
	line({ kind: 'exit', code: 2 });

	const err = events.find((e) => e.type === 'error');
	expect(err?.type === 'error' && err.message).toContain('panic');
	expect(events.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});
