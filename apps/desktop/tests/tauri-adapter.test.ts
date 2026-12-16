import { test, expect } from 'vitest';
import type { AgentEvent } from '@reasonance/transport-contract';
import { TauriAdapter, type AgentLine, type TauriBridge } from '../src/lib/transport/tauri-adapter';
import { preferences } from '../src/lib/preferences.svelte';

// Righe REALI dello streaming (sottoinsieme, dalle catture della CLI — vedi parser test).
const REAL_STREAMING: string[] = [
	'{"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_A","content":[]}}}',
	'{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}}',
	'{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"U"}}}',
	'{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"no\\nDue\\nTre"}}}',
	'{"type":"stream_event","event":{"type":"content_block_stop","index":0}}',
	'{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":2,"output_tokens":12}}'
];

function harness() {
	let onLine: ((l: AgentLine) => void) | undefined;
	const calls = {
		started: [] as Array<{
			sessionId: string;
			prompt: string;
			resume: boolean;
			cli?: string;
			model?: string;
			cwd?: string;
			coautore?: boolean;
		}>,
		sends: [] as Array<[string, string]>,
		stops: [] as string[],
		interrupts: [] as string[]
	};
	const bridge: TauriBridge = {
		start: async (args, cb) => {
			onLine = cb;
			calls.started.push({
				sessionId: args.sessionId,
				prompt: args.prompt,
				resume: args.resume,
				cli: args.cli,
				model: args.model,
				cwd: args.cwd,
				coautore: args.coautore
			});
		},
		send: async (sessionId, text) => {
			calls.sends.push([sessionId, text]);
		},
		interrupt: async (sessionId) => {
			calls.interrupts.push(sessionId);
		},
		setModel: async () => true,
		setEffort: async () => true,
		stop: async (sessionId) => {
			calls.stops.push(sessionId);
		}
	};
	const events: AgentEvent[] = [];
	const adapter = new TauriAdapter({
		bridge,
		newSessionId: () => 'sess-1',
		cli: 'claude',
		displayName: 'Claude'
	});
	adapter.onEvent((e) => events.push(e));
	return {
		adapter,
		calls,
		events,
		emitStdout: (line: string) => onLine?.({ kind: 'stdout', line }),
		emit: (l: AgentLine) => onLine?.(l)
	};
}

test('send avvia la sessione e le righe stdout diventano AgentEvent (testo reale + done)', async () => {
	const h = harness();
	const sid = await h.adapter.send({ prompt: 'ciao' });
	expect(sid).toBe('sess-1');
	expect(h.calls.started).toHaveLength(1);
	for (const line of REAL_STREAMING) h.emitStdout(line);
	const text = h.events
		.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text')
		.map((e) => e.text)
		.join('');
	expect(text).toBe('Uno\nDue\nTre');
	expect(h.events.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('il modello scelto arriva al bridge (--model) all avvio di una sessione nuova', async () => {
	const h = harness();
	await h.adapter.send({ prompt: 'ciao', model: 'opus' });
	expect(h.calls.started[0]).toMatchObject({ model: 'opus' });
	// Senza modello → nessuno passato (default dell'account).
	const h2 = harness();
	await h2.adapter.send({ prompt: 'ciao' });
	expect(h2.calls.started[0]?.model).toBeUndefined();
});

test('la cartella di progetto (cwd) arriva al bridge → la CLI ci gira dentro', async () => {
	const h = harness();
	await h.adapter.send({ prompt: 'ciao', cwd: '/dati/projects/sito' });
	expect(h.calls.started[0]).toMatchObject({ cwd: '/dati/projects/sito' });
	// Senza cartella → nessuna cwd (comportamento storico, retrocompatibile).
	const h2 = harness();
	await h2.adapter.send({ prompt: 'ciao' });
	expect(h2.calls.started[0]?.cwd).toBeUndefined();
});

test('multi-turn: il secondo send sulla stessa sessione scrive su stdin (non riavvia)', async () => {
	const h = harness();
	await h.adapter.send({ prompt: 'primo' });
	const sid2 = await h.adapter.send({ prompt: 'secondo', sessionId: 'sess-1' });
	expect(sid2).toBe('sess-1');
	expect(h.calls.started).toHaveLength(1); // avviato una sola volta
	expect(h.calls.sends).toEqual([['sess-1', 'secondo']]);
});

test('exit inatteso durante un turno → error + done(error)', async () => {
	const h = harness();
	await h.adapter.send({ prompt: 'x' });
	h.emit({ kind: 'exit', code: 1 });
	expect(h.events.some((e) => e.type === 'error')).toBe(true);
	expect(h.events.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

test('niente done doppio: dopo un result normale, l’exit non emette altro', async () => {
	const h = harness();
	await h.adapter.send({ prompt: 'x' });
	for (const line of REAL_STREAMING) h.emitStdout(line); // emette done(ok)
	const n = h.events.length;
	h.emit({ kind: 'exit', code: 0 });
	expect(h.events.length).toBe(n);
});

test('stop chiama il bridge e dimentica la sessione', async () => {
	const h = harness();
	const sid = await h.adapter.send({ prompt: 'x' });
	await h.adapter.stop(sid);
	expect(h.calls.stops).toEqual(['sess-1']);
});

test('interrupt (#78): chiama il bridge SENZA dimenticare la sessione → si continua', async () => {
	const h = harness();
	const sid = await h.adapter.send({ prompt: 'x' });
	await h.adapter.interrupt(sid);
	expect(h.calls.interrupts).toEqual(['sess-1']);
	// La sessione resta viva: un send successivo scrive su stdin (non riavvia il processo).
	await h.adapter.send({ prompt: 'ancora', sessionId: sid });
	expect(h.calls.started).toHaveLength(1);
	expect(h.calls.sends).toEqual([['sess-1', 'ancora']]);
});

test('nuova chat (senza sessionId) → start con resume=false', async () => {
	const h = harness();
	await h.adapter.send({ prompt: 'ciao' });
	expect(h.calls.started[0]).toMatchObject({ resume: false });
});

test('chat ripresa (sessionId fornito, non attiva) → start con resume=true e quel sessionId', async () => {
	const h = harness();
	const sid = await h.adapter.send({ prompt: 'continua', sessionId: 'abc-123' });
	expect(sid).toBe('abc-123');
	expect(h.calls.started[0]).toMatchObject({ sessionId: 'abc-123', resume: true });
});

// ── #209 fetta 2: lo stesso adapter guida Qwen Code (protocollo claude-compatibile,
//    verificato dal vivo su qwen 0.19.9 col mock OpenAI locale). ──

function qwenHarness() {
	let onLine: ((l: AgentLine) => void) | undefined;
	const started: Array<{ sessionId: string; resume: boolean; cli?: string }> = [];
	const stops: string[] = [];
	const interrupts: string[] = [];
	const bridge: TauriBridge = {
		start: async (args, cb) => {
			onLine = cb;
			started.push({
				sessionId: args.sessionId,
				resume: args.resume,
				...(args.cli !== undefined ? { cli: args.cli } : {})
			});
		},
		send: async () => {},
		interrupt: async (sid) => {
			interrupts.push(sid);
		},
		setModel: async () => true,
		setEffort: async () => true,
		stop: async (sid) => {
			stops.push(sid);
		}
	};
	const events: AgentEvent[] = [];
	const adapter = new TauriAdapter({
		bridge,
		newSessionId: () => 'q-1',
		cli: 'qwen',
		displayName: 'Qwen Code',
		interruptStyle: 'kill'
	});
	adapter.onEvent((e) => events.push(e));
	return { adapter, started, stops, interrupts, events, emit: (l: AgentLine) => onLine?.(l) };
}

// #296: il bridge riceve la CLI SEMPRE esplicita — anche per claude. Il vecchio
// contratto («per claude il campo resta assente») era il default silenzioso che
// teneva Claude privilegiato su entrambi i lati del filo.
test('#209/#296: il bridge riceve cli esplicita per qwen E per claude', async () => {
	const q = qwenHarness();
	await q.adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'qwen' });
	expect(q.started[0]).toMatchObject({ sessionId: 'q-1', resume: false, cli: 'qwen' });

	const c = harness();
	await c.adapter.send({ prompt: 'ciao' });
	expect(c.calls.started[0]).toMatchObject({ sessionId: 'sess-1', cli: 'claude' });
});

test('#209 qwen: «Ferma» = kill (non control-line) → done cancelled, mai errore', async () => {
	const q = qwenHarness();
	await q.adapter.send({ prompt: 'lavora' });
	await q.adapter.interrupt('q-1');
	expect(q.stops).toEqual(['q-1']);
	expect(q.interrupts).toEqual([]); // niente control_request claude verso qwen
	q.emit({ kind: 'exit', code: null });

	const done = q.events.find((e) => e.type === 'done');
	expect(done?.type === 'done' && done.status).toBe('cancelled');
	expect(q.events.some((e) => e.type === 'error')).toBe(false);
});

test('#209 qwen: crash reale (exit senza done, senza interrupt) → errore col NOME giusto', async () => {
	const q = qwenHarness();
	await q.adapter.send({ prompt: 'ciao' });
	q.emit({ kind: 'exit', code: 137 });

	const err = q.events.find((e) => e.type === 'error');
	expect(err?.type === 'error' && err.message).toContain('Qwen Code');
	expect(err?.type === 'error' && err.message).not.toContain('Claude');
});

// ── #350: cambiare modello nella stessa conversazione ──

const RESULT_OK =
	'{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":2,"output_tokens":3}}';

/** Un bridge che ricorda tutto, con un `onLine` per ogni processo avviato (i vecchi possono ancora parlare). */
function bancoModelli(opts: { modelSwitch?: 'control' | 'riavvio'; processoVivo?: boolean } = {}) {
	const righe: Array<(l: AgentLine) => void> = [];
	const log: string[] = [];
	const bridge: TauriBridge = {
		start: async (args, cb) => {
			righe.push(cb);
			log.push(
				`start resume=${args.resume} model=${args.model ?? '-'}${args.effort ? ` effort=${args.effort}` : ''}`
			);
		},
		send: async (_sid, text) => {
			log.push(`send ${text}`);
		},
		interrupt: async () => {},
		setModel: async (_sid, model) => {
			log.push(`setModel ${model}`);
			return opts.processoVivo ?? true;
		},
		setEffort: async (_sid, effort) => {
			log.push(`setEffort ${effort}`);
			return opts.processoVivo ?? true;
		},
		stop: async () => {
			log.push('stop');
		}
	};
	const events: AgentEvent[] = [];
	const adapter = new TauriAdapter({
		bridge,
		newSessionId: () => 's',
		cli: opts.modelSwitch === 'riavvio' ? 'qwen' : 'claude',
		displayName: 'X',
		...(opts.modelSwitch ? { modelSwitch: opts.modelSwitch } : {})
	});
	adapter.onEvent((e) => events.push(e));
	return { adapter, log, events, righe };
}

test('#350 claude: il modello nuovo va al processo vivo (set_model) PRIMA del turno, niente riavvio', async () => {
	const b = bancoModelli();
	await b.adapter.send({ prompt: 'uno', model: 'opus' });
	b.righe[0]?.({ kind: 'stdout', line: RESULT_OK });
	await b.adapter.send({ prompt: 'due', sessionId: 's', model: 'sonnet' });
	// stesso modello di prima: nessuna richiesta in più
	await b.adapter.send({ prompt: 'tre', sessionId: 's', model: 'sonnet' });
	// modello omesso: resta quello che c'è
	await b.adapter.send({ prompt: 'quattro', sessionId: 's' });
	expect(b.log).toEqual([
		'start resume=false model=opus',
		'setModel sonnet',
		'send due',
		'send tre',
		'send quattro'
	]);
});

test('#350 Automatico si scrive in due modi: niente modello e «default» sono lo stesso', async () => {
	const b = bancoModelli();
	await b.adapter.send({ prompt: 'uno' });
	await b.adapter.send({ prompt: 'due', sessionId: 's', model: 'default' });
	expect(b.log).toEqual(['start resume=false model=-', 'send due']);
	// e da un modello si torna ad Automatico con la richiesta `default`
	const c = bancoModelli();
	await c.adapter.send({ prompt: 'uno', model: 'haiku' });
	await c.adapter.send({ prompt: 'due', sessionId: 's', model: 'default' });
	expect(c.log).toEqual(['start resume=false model=haiku', 'setModel default', 'send due']);
});

test("#350 claude: se il processo non c'è più, si riprende la sessione con il modello nuovo", async () => {
	const b = bancoModelli({ processoVivo: false });
	await b.adapter.send({ prompt: 'uno', model: 'opus' });
	await b.adapter.send({ prompt: 'due', sessionId: 's', model: 'sonnet' });
	expect(b.log).toEqual([
		'start resume=false model=opus',
		'setModel sonnet',
		'start resume=true model=sonnet'
	]);
});

test("#350 chat ripresa dopo il riavvio dell'app: --resume CON il modello della chat", async () => {
	const b = bancoModelli();
	await b.adapter.send({ prompt: 'di nuovo', sessionId: 'vecchia', model: 'sonnet' });
	expect(b.log).toEqual(['start resume=true model=sonnet']);
});

test('#350 qwen: il cambio è un processo nuovo con -r e -m; il vecchio che muore non sporca il turno', async () => {
	const b = bancoModelli({ modelSwitch: 'riavvio' });
	await b.adapter.send({ prompt: 'uno', model: 'qwen3-coder-plus' });
	b.righe[0]?.({ kind: 'stdout', line: RESULT_OK });
	await b.adapter.send({ prompt: 'due', sessionId: 's', model: 'qwen3-max' });
	expect(b.log).toEqual([
		'start resume=false model=qwen3-coder-plus',
		'stop',
		'start resume=true model=qwen3-max'
	]);
	// l'uscita del processo vecchio arriva dopo: tace (non è un crash del turno nuovo)
	b.righe[0]?.({ kind: 'exit', code: null });
	expect(b.events.some((e) => e.type === 'error')).toBe(false);
	// il processo nuovo invece parla e chiude il suo turno
	b.righe[1]?.({ kind: 'stdout', line: RESULT_OK });
	expect(b.events.filter((e) => e.type === 'done')).toHaveLength(2);
	// e un crash vero del nuovo si vede ancora
	await b.adapter.send({ prompt: 'tre', sessionId: 's' });
	b.righe[1]?.({ kind: 'exit', code: 1 });
	expect(b.events.some((e) => e.type === 'error')).toBe(true);
});

// Reasonance coautore dei commit (10/12/2026): la scelta delle Impostazioni arriva al lancio; acceso di serie.
test('al lancio passa la scelta «Reasonance coautore»: accesa di serie, spenta se la persona la spegne', async () => {
	const h = harness();
	preferences.setCoautore(true);
	await h.adapter.send({ prompt: 'ciao' });
	expect(h.calls.started[0]?.coautore).toBe(true);
	preferences.setCoautore(false);
	const h2 = harness();
	await h2.adapter.send({ prompt: 'ciao' });
	expect(h2.calls.started[0]?.coautore).toBe(false);
	preferences.setCoautore(true);
});

// ── #417: il livello di ragionamento nella stessa conversazione ──

test('#417 claude: il livello parte con il processo, poi cambia nel processo vivo; Automatico non va su argv', async () => {
	const b = bancoModelli();
	await b.adapter.send({ prompt: 'uno', model: 'opus', effort: 'high' });
	b.righe[0]?.({ kind: 'stdout', line: RESULT_OK });
	await b.adapter.send({ prompt: 'due', sessionId: 's', model: 'opus', effort: 'high' });
	await b.adapter.send({ prompt: 'tre', sessionId: 's', model: 'opus', effort: 'max' });
	// di nuovo Automatico: la richiesta va, così il livello torna quello di serie
	await b.adapter.send({ prompt: 'quattro', sessionId: 's', model: 'opus', effort: 'default' });
	// modello e livello insieme: prima il modello, poi il livello
	await b.adapter.send({ prompt: 'cinque', sessionId: 's', model: 'sonnet', effort: 'low' });
	expect(b.log).toEqual([
		'start resume=false model=opus effort=high',
		'send due',
		'setEffort max',
		'send tre',
		'setEffort default',
		'send quattro',
		'setModel sonnet',
		'setEffort low',
		'send cinque'
	]);
	const c = bancoModelli();
	await c.adapter.send({ prompt: 'uno', effort: 'default' });
	expect(c.log).toEqual(['start resume=false model=-']);
});

test("#417 se il processo non c'è più, o la CLI cambia per riavvio, si riprende la sessione con il livello nuovo", async () => {
	const b = bancoModelli({ processoVivo: false });
	await b.adapter.send({ prompt: 'uno', effort: 'low' });
	await b.adapter.send({ prompt: 'due', sessionId: 's', effort: 'high' });
	expect(b.log).toEqual([
		'start resume=false model=- effort=low',
		'setEffort high',
		'start resume=true model=- effort=high'
	]);
	const r = bancoModelli({ modelSwitch: 'riavvio' });
	await r.adapter.send({ prompt: 'uno', effort: 'low' });
	await r.adapter.send({ prompt: 'due', sessionId: 's', effort: 'high' });
	expect(r.log).toEqual([
		'start resume=false model=- effort=low',
		'stop',
		'start resume=true model=- effort=high'
	]);
});
