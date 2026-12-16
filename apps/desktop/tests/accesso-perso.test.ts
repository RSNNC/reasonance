import { test, expect } from 'vitest';
import type { AgentEvent } from '@reasonance/transport-contract';
import { TauriAdapter, type AgentLine, type TauriBridge } from '../src/lib/transport/tauri-adapter';
import { CodexCliAdapter } from '../src/lib/transport/codex-adapter';
import { AntigravityCliAdapter } from '../src/lib/transport/antigravity-adapter';
import { ACCESSO_PERSO, dice, segniDi } from '../src/lib/transport/accesso-perso';

// #200, passo 4: la chat non resta appesa quando una CLI perde l'accesso. Le righe sono quelle vere, viste il
// 04/11/2026 lanciando ogni CLI come la lancia Reasonance, in una casa vuota.

const CLAUDE_NON_COLLEGATA =
	'{"type":"result","subtype":"success","is_error":true,"duration_ms":104,"num_turns":1,"result":"Not logged in · Please run /login","session_id":"sess-1"}';
const CODEX_RIPROVA_401 =
	'{"type":"error","message":"Reconnecting... 3/5 (unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: wss://api.openai.com/v1/responses)"}';
// agy 1.5.0 senza accesso (05/11/2026): esce in 1 secondo con questo `result` sullo stdout e la riga sullo stderr
const AGY_SENZA_ACCESSO =
	'{"event":"result","result":{"conversation_id":"","status":"ERROR","response":"","error":"authentication failed or timed out","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"error"}}';
const AGY_STDERR = "Error: authentication required. Run 'agy' to log in, then retry.";

function ponte() {
	let onLine: ((l: AgentLine) => void) | undefined;
	const avvii: Array<{ sessionId: string; resume: boolean }> = [];
	const fermati: string[] = [];
	const bridge: TauriBridge = {
		start: async (args, cb) => {
			onLine = cb;
			avvii.push({ sessionId: args.sessionId, resume: args.resume });
		},
		send: async () => {},
		interrupt: async () => {},
		setModel: async () => true,
		setEffort: async () => true,
		stop: async (sid) => {
			fermati.push(sid);
		}
	};
	return { bridge, avvii, fermati, riga: (l: AgentLine) => onLine?.(l) };
}

const persi = (ev: AgentEvent[]) =>
	ev.filter((e) => e.type === 'error' && e.code === ACCESSO_PERSO);

test('i segni vengono dalla ricetta; il testo del modello che parla di login non li tocca', () => {
	expect(dice(segniDi('claude'), 'Not logged in · Please run /login')).toBe(true);
	expect(dice(segniDi('codex'), CODEX_RIPROVA_401)).toBe(true);
	expect(dice(segniDi('antigravity'), 'authentication failed or timed out')).toBe(true);
	expect(dice(segniDi('antigravity'), AGY_STDERR)).toBe(true);
	expect(dice(segniDi('qwen'), 'No auth type is selected. Please configure an auth type')).toBe(
		true
	);
	expect(dice(segniDi('claude'), 'La pagina è pronta.')).toBe(false);
	// opencode non dichiara segni: niente falsi allarmi
	expect(segniDi('opencode')).toEqual([]);
});

test('Claude: «Not logged in» chiude il turno con l’errore riconoscibile e ferma il processo', async () => {
	const { bridge, fermati, riga } = ponte();
	const adapter = new TauriAdapter({
		bridge,
		newSessionId: () => 'sess-1',
		cli: 'claude',
		displayName: 'Claude'
	});
	const ev: AgentEvent[] = [];
	adapter.onEvent((e) => ev.push(e));
	await adapter.send({ prompt: 'ciao' });
	riga({ kind: 'stdout', line: CLAUDE_NON_COLLEGATA });
	expect(persi(ev)).toHaveLength(1);
	expect(persi(ev)[0]).toMatchObject({ message: 'Not logged in · Please run /login' });
	expect(ev.filter((e) => e.type === 'done')).toEqual([
		expect.objectContaining({ status: 'error' })
	]);
	expect(fermati).toEqual(['sess-1']);
	// l'uscita che segue non aggiunge un secondo errore
	riga({ kind: 'exit', code: 143 });
	expect(ev.filter((e) => e.type === 'error')).toHaveLength(1);
});

test('il testo del modello che nomina /login non è un accesso perso', async () => {
	const { bridge, fermati, riga } = ponte();
	const adapter = new TauriAdapter({
		bridge,
		newSessionId: () => 'sess-1',
		cli: 'claude',
		displayName: 'Claude'
	});
	const ev: AgentEvent[] = [];
	adapter.onEvent((e) => ev.push(e));
	await adapter.send({ prompt: 'come faccio il login?' });
	riga({
		kind: 'stdout',
		line: '{"type":"assistant","message":{"id":"m1","role":"assistant","content":[{"type":"text","text":"Scrivi claude e poi Please run /login."}]}}'
	});
	expect(persi(ev)).toHaveLength(0);
	expect(fermati).toEqual([]);
});

test('Codex: il 401 dei tentativi di ricollegarsi ferma subito il turno (prima restava appeso per minuti)', async () => {
	const { bridge, fermati, riga } = ponte();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const ev: AgentEvent[] = [];
	adapter.onEvent((e) => ev.push(e));
	const id = adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'codex' });
	riga({
		kind: 'stdout',
		line: '{"type":"error","message":"Reconnecting... 1/5 (request timed out)"}'
	});
	expect(persi(ev)).toHaveLength(0); // un ritardo di rete non è un accesso perso
	riga({ kind: 'stdout', line: CODEX_RIPROVA_401 });
	expect(persi(ev)).toHaveLength(1);
	expect(fermati).toEqual(['prov-1']);
	riga({ kind: 'exit', code: null });
	expect(await id).toBe('prov-1');
	expect(ev.filter((e) => e.type === 'error')).toHaveLength(1);
});

test('Codex: ricollegata, «Riprova» apre una conversazione nuova (Codex non ne aveva assegnata una)', async () => {
	const { bridge, avvii, riga } = ponte();
	let n = 0;
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => `prov-${++n}` });
	const id = adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'codex' });
	riga({ kind: 'stdout', line: CODEX_RIPROVA_401 });
	riga({ kind: 'exit', code: null });
	const prima = await id;
	void adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'codex', sessionId: prima });
	expect(avvii[1]).toEqual({ sessionId: 'prov-2', resume: false });
});

test('Antigravity: il `result` senza accesso è un accesso perso; «Riprova» non riprende il vuoto', async () => {
	const { bridge, avvii, fermati, riga } = ponte();
	let n = 0;
	const adapter = new AntigravityCliAdapter({ bridge, newSessionId: () => `a-${++n}` });
	const ev: AgentEvent[] = [];
	adapter.onEvent((e) => ev.push(e));
	const id = adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'antigravity' });
	riga({ kind: 'stderr', line: AGY_STDERR });
	riga({ kind: 'stdout', line: AGY_SENZA_ACCESSO });
	riga({ kind: 'exit', code: 1 });
	expect(persi(ev)).toHaveLength(1);
	expect(ev.filter((e) => e.type === 'error')).toHaveLength(1);
	expect(ev.filter((e) => e.type === 'done')).toHaveLength(1);
	expect(fermati).toEqual(['a-1']);
	// agy non aveva assegnato nessun id: il turno dopo apre una conversazione nuova invece di `--conversation`
	const sid = await id;
	void adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'antigravity', sessionId: sid });
	expect(avvii[1]).toEqual({ sessionId: 'a-2', resume: false });
});

test('Antigravity: basta il solo `result` (senza la riga sullo stderr)', async () => {
	const { bridge, riga } = ponte();
	const adapter = new AntigravityCliAdapter({ bridge, newSessionId: () => 'a-1' });
	const ev: AgentEvent[] = [];
	adapter.onEvent((e) => ev.push(e));
	void adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'antigravity' });
	riga({ kind: 'stdout', line: AGY_SENZA_ACCESSO });
	expect(persi(ev)).toHaveLength(1);
	expect(persi(ev)[0]).toMatchObject({ message: 'authentication failed or timed out' });
});

test('Qwen (stesso trasporto di Claude): la sessione caduta al primo turno non si riprende', async () => {
	const { bridge, avvii, riga } = ponte();
	let n = 0;
	const adapter = new TauriAdapter({
		bridge,
		newSessionId: () => `q-${++n}`,
		cli: 'qwen',
		displayName: 'Qwen Code',
		interruptStyle: 'kill'
	});
	const sid = await adapter.send({ prompt: 'ciao' });
	riga({
		kind: 'stdout',
		line: '{"type":"result","subtype":"error_during_execution","is_error":true,"session_id":"q-1","error":{"message":"No auth type is selected. Please configure an auth type (e.g. via settings or `--auth-type`) before running in non-interactive mode."}}'
	});
	riga({ kind: 'exit', code: 1 });
	await adapter.send({ prompt: 'ciao', sessionId: sid });
	expect(avvii[1]).toEqual({ sessionId: 'q-2', resume: false });
});
