import { test, expect } from 'vitest';
import { AntigravityCliParser, type AgentEvent } from '../src/index';

/** Spinge tutte le righe nel parser e appiattisce gli eventi prodotti. */
function run(
	lines: readonly string[],
	parser = new AntigravityCliParser('provvisorio', 't1')
): AgentEvent[] {
	return lines.flatMap((l) => parser.push(l));
}

// ── Un turno VERO di `agy --input-format stream-json --output-format stream-json --dangerously-skip-permissions -p=`
//    (agy 1.5.0, 05/11/2026), contro il finto server Gemini (`apps/desktop/e2e-tauri/finto-gemini.mjs`): testo a
//    pezzi, `run_command`, `write_file`, la risposta finale. Solo l'elenco degli strumenti di `init` è accorciato e il
//    percorso del progetto reso neutro. ──
const TURNO: readonly string[] = [
	'{"event":"init","conversation_id":"35beaa5c-851e-4154-8d86-df4bce3519c6","init":{"cwd":"/home/persona/progetto","tools":["ask_custom_permission","ask_permission","ask_question"],"permission_mode":"always-proceed"}}',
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

// Senza accesso agy esce in 1 secondo con questo `result` (e «Error: authentication required…» sullo stderr).
const SENZA_ACCESSO =
	'{"event":"result","result":{"conversation_id":"","status":"ERROR","response":"","error":"authentication failed or timed out","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"error"}}';

// Ctrl+C (SIGINT) a metà risposta: il `result` porta il testo già scritto e `interrupted`.
const INTERROTTO = [
	'{"event":"init","conversation_id":"9136436c-6642-4196-8f55-4e00ad91ff93","init":{"cwd":"/home/persona/progetto","tools":[],"permission_mode":"always-proceed"}}',
	'{"event":"step_update","step_update":{"conversation_id":"9136436c-6642-4196-8f55-4e00ad91ff93","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"Let me "}}',
	'{"event":"result","result":{"conversation_id":"9136436c-6642-4196-8f55-4e00ad91ff93","status":"ERROR","response":"Let me look at ","error":"interrupted","duration_seconds":1.550881213,"num_turns":1,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"interrupted"}}'
];

test("init: l'id della conversazione lo assegna agy, e da lì timbra gli eventi", () => {
	const p = new AntigravityCliParser('provvisorio', 't1');
	expect(p.threadId()).toBeNull();
	expect(p.push(TURNO[0]!)).toEqual([]);
	expect(p.threadId()).toBe(ID);
	const eventi = run(TURNO.slice(1), p);
	expect(eventi.every((e) => e.sessionId === ID)).toBe(true);
});

test('il turno vero: due blocchi di testo, due strumenti accoppiati, i token e la fine', () => {
	const eventi = run(TURNO);
	expect(eventi.map((e) => e.type)).toEqual([
		'text',
		'text',
		'text',
		'text',
		'text', // «Let me » «look at » «the folder.» «\n» + chiusura
		'tool_use',
		'tool_result',
		'tool_use',
		'tool_result',
		'text',
		'text',
		'text',
		'text',
		'text',
		'usage',
		'done'
	]);
	const testo = (blocco: string) =>
		eventi
			.filter(
				(e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text' && e.blockId === blocco
			)
			.map((e) => e.text)
			.join('');
	const blocchi = [...new Set(eventi.flatMap((e) => (e.type === 'text' ? [e.blockId] : [])))];
	expect(blocchi).toHaveLength(2);
	expect(testo(blocchi[0]!)).toBe('Let me look at the folder.\n');
	expect(testo(blocchi[1]!)).toBe('Hi! I listed the folder and wrote nuovo.txt.\n');
	// ogni blocco si chiude
	for (const b of blocchi) {
		expect(eventi.some((e) => e.type === 'text' && e.blockId === b && e.done)).toBe(true);
	}
});

test("gli strumenti: nome, parametri, uscita; l'uso e il risultato hanno lo stesso id", () => {
	const eventi = run(TURNO);
	const usi = eventi.filter((e) => e.type === 'tool_use');
	const risultati = eventi.filter((e) => e.type === 'tool_result');
	expect(usi.map((e) => e.type === 'tool_use' && e.toolName)).toEqual([
		'run_command',
		'write_file'
	]);
	expect(usi[0]?.type === 'tool_use' && usi[0].input).toEqual({ CommandLine: 'ls -1' });
	expect(risultati.map((e) => e.type === 'tool_result' && e.toolUseId)).toEqual(
		usi.map((e) => e.type === 'tool_use' && e.toolUseId)
	);
	const ls = risultati[0];
	expect(ls?.type === 'tool_result' && ls.isError).toBe(false);
	expect(ls?.type === 'tool_result' && String(ls.output)).toContain('nuovo.txt');
	// write_file non ha uscita: niente `null` mostrato come testo
	expect(risultati[1]?.type === 'tool_result' && risultati[1].output).toBe('');
});

test("uno strumento in ERRORE → risultato d'errore col messaggio di agy", () => {
	const p = new AntigravityCliParser('provvisorio', 't1');
	p.push(TURNO[0]!);
	p.push(
		'{"event":"step_update","step_update":{"step_index":2,"state":"ACTIVE","step_type":"tool","tool_name":"read_file","tool_info":{"name":"read_file","parameters":{"Path":"/x"}}}}'
	);
	const [r] = p.push(
		'{"event":"step_update","step_update":{"step_index":2,"state":"ERROR","step_type":"tool","tool_name":"read_file","tool_info":{"name":"read_file","error":{"message":"file not found"}}}}'
	);
	expect(r).toMatchObject({
		type: 'tool_result',
		toolUseId: 't1s2',
		isError: true,
		output: 'file not found'
	});
});

test("i token del turno sono la somma dei passi; il contesto è l'ultima chiamata (result.usage è cumulativo)", () => {
	const usage = run(TURNO).find((e) => e.type === 'usage');
	// tre chiamate al modello da 1200 + 27: il `result` dice 3600/81, ma su una conversazione ripresa direbbe il totale
	expect(usage).toMatchObject({ inputTokens: 3600, outputTokens: 81, contextTokens: 1227 });
	expect(usage && 'contextWindow' in usage).toBe(false);
	// su una ripresa il `result` è cumulativo: non conta, contano i passi di QUESTO turno
	const ripresa = TURNO.map((l) =>
		l.startsWith('{"event":"result"') ? l.replace('"input_tokens":3600', '"input_tokens":99999') : l
	);
	expect(run(ripresa).find((e) => e.type === 'usage')).toMatchObject({ inputTokens: 3600 });
});

test('la fine del turno: done ok, e il parser lo sa', () => {
	const p = new AntigravityCliParser('provvisorio', 't1');
	const eventi = run(TURNO, p);
	expect(eventi.at(-1)).toMatchObject({ type: 'done', status: 'ok', sessionId: ID });
	expect(p.isTurnDone()).toBe(true);
});

test('senza accesso: errore con le parole di agy, done error, e nessun id catturato', () => {
	const p = new AntigravityCliParser('provvisorio', 't1');
	const eventi = run([SENZA_ACCESSO], p);
	expect(eventi.map((e) => e.type)).toEqual(['error', 'done']);
	expect(eventi[0]?.type === 'error' && eventi[0].message).toBe(
		'authentication failed or timed out'
	);
	expect(eventi[1]).toMatchObject({ status: 'error', sessionId: 'provvisorio' });
	expect(p.threadId()).toBeNull();
});

test('interrotto (Ctrl+C): il testo già scritto resta, il turno finisce «cancelled» senza errore', () => {
	const eventi = run(INTERROTTO);
	expect(eventi.map((e) => e.type)).toEqual(['text', 'text', 'done']);
	expect(eventi.at(-1)).toMatchObject({ type: 'done', status: 'cancelled' });
});

test('righe non-JSON (avvisi di agy) → in plainOutput, non eventi', () => {
	const p = new AntigravityCliParser('provvisorio', 't1');
	expect(p.push('warning: conversation "x" not found')).toEqual([]);
	expect(p.plainOutput()).toBe('warning: conversation "x" not found');
});

test('passi muti (eco della domanda) e sconosciuti: niente o uno stato, mai un crash', () => {
	const p = new AntigravityCliParser('provvisorio', 't1');
	expect(p.push(TURNO[1]!)).toEqual([]); // user_input
	expect(
		p.push(
			'{"event":"step_update","step_update":{"step_index":9,"state":"DONE","step_type":"subagent"}}'
		)
	).toMatchObject([{ type: 'status' }]);
	expect(p.push('{"event":"qualcosa_di_nuovo"}')).toMatchObject([{ type: 'status' }]);
	expect(p.push('{rotto')).toEqual([]);
});

test("un passo error_message diventa uno stato (serve a riconoscere l'accesso perso), il fallimento lo dice il result", () => {
	const p = new AntigravityCliParser('provvisorio', 't1');
	expect(
		p.push(
			'{"event":"step_update","step_update":{"step_index":3,"state":"DONE","step_type":"error_message","message":"authentication required"}}'
		)
	).toMatchObject([{ type: 'status', message: 'authentication required' }]);
});

test('i turni diversi della stessa conversazione non mescolano blocchi e strumenti (prefisso)', () => {
	const a = run(TURNO, new AntigravityCliParser('provvisorio', 't1'));
	const b = run(TURNO, new AntigravityCliParser(ID, 't2'));
	const ids = (ev: AgentEvent[]) =>
		new Set(
			ev.flatMap((e) =>
				e.type === 'text' ? [e.blockId] : e.type === 'tool_use' ? [e.toolUseId] : []
			)
		);
	const comuni = [...ids(a)].filter((x) => ids(b).has(x));
	expect(comuni).toEqual([]);
});
