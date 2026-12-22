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
	const starts: Array<{
		sessionId: string;
		resume: boolean;
		cli?: string;
		effort?: string;
		effortDiSerie?: string;
	}> = [];
	const stops: string[] = [];
	const interrupts: string[] = [];
	let onLine: ((l: AgentLine) => void) | undefined;
	const bridge: TauriBridge = {
		async start(args, cb) {
			starts.push({
				sessionId: args.sessionId,
				resume: args.resume,
				...(args.cli !== undefined ? { cli: args.cli } : {}),
				...(args.effort !== undefined ? { effort: args.effort } : {}),
				...(args.effortDiSerie !== undefined ? { effortDiSerie: args.effortDiSerie } : {})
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
		// #421: «Ferma» va al lato Rust (l'attore della chat; col ripiego su exec il lato Rust spegne il processo)
		async interrupt(sid) {
			interrupts.push(sid);
		},
		async stop(sid) {
			stops.push(sid);
		}
	};
	return { bridge, starts, stops, interrupts, line: (l: AgentLine) => onLine?.(l) };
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
	const { bridge, interrupts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	const pending = adapter.send({ prompt: 'lavora' });
	line({ kind: 'stdout', line: THREAD });
	const sid = await pending;

	await adapter.interrupt(sid); // l'UI conosce solo il thread id
	expect(interrupts).toEqual(['prov-1']); // …ma «Ferma» va alla chiave del processo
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

// ── #421: Codex col processo della chat. Per la pagina ogni turno è come con exec: le righe tradotte, poi UN'uscita, che
// l'attore della chat manda mezzo secondo dopo la fine del turno con il thread (`chat: true`). Le righe sono quelle VERE delle
// trascrizioni di `registra-codex-app-server.mjs`. ──

import { vi } from 'vitest';
import conversazione from '../../../packages/transport-contract/tests/fixtures/codex-app-server/conversazione.jsonl?raw';
import senzaAccesso from '../../../packages/transport-contract/tests/fixtures/codex-app-server/senza-accesso.jsonl?raw';

const TRASCRIZIONI: Record<string, string> = {
	'conversazione.jsonl': conversazione,
	'senza-accesso.jsonl': senzaAccesso
};
const registrate = (nome: string) =>
	TRASCRIZIONI[nome]!.split('\n')
		.filter((r) => r.trim())
		.map(
			(r) =>
				JSON.parse(r) as {
					dir: string;
					msg: { method?: string; params?: { input?: { text: string }[] } };
				}
		);

/** Le notifiche che l'attore inoltra per il turno che comincia col messaggio `testo`. */
function notificheDel(nome: string, testo: string): string[] {
	const righe = registrate(nome);
	const i = righe.findIndex(
		(r) =>
			r.dir === '>' && r.msg.method === 'turn/start' && r.msg.params?.input?.[0]?.text === testo
	);
	const out: string[] = [];
	for (const r of righe.slice(i + 1)) {
		if (r.dir === '>' && r.msg.method !== 'turn/steer' && r.msg.method !== 'turn/interrupt') break;
		if (r.dir === '<' && r.msg.method) out.push(JSON.stringify(r.msg));
	}
	return out;
}
const THREAD_VERO = (
	registrate('conversazione.jsonl').find((r) => r.msg.method === 'thread/started')!.msg
		.params as unknown as { thread: { id: string } }
).thread.id;
const uscitaDellaChat = (thread: string | null): AgentLine =>
	({
		kind: 'exit',
		code: thread ? 0 : null,
		chat: true,
		...(thread ? { thread } : {})
	}) as AgentLine;

test('#421 due messaggi, le azioni e la fine come con exec, poi l’uscita della chat col thread', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	const primo = adapter.send({ prompt: 'ciao' });
	for (const l of notificheDel('conversazione.jsonl', 'ciao')) line({ kind: 'stdout', line: l });
	const sid = await primo;
	expect(sid).toBe(THREAD_VERO);
	line(uscitaDellaChat(THREAD_VERO));
	const secondo = adapter.send({ prompt: 'PROVA-AZIONI', sessionId: sid });
	expect(starts[1]).toMatchObject({ sessionId: sid, resume: true });
	for (const l of notificheDel('conversazione.jsonl', 'PROVA-AZIONI'))
		line({ kind: 'stdout', line: l });
	line(uscitaDellaChat(THREAD_VERO));
	expect(await secondo).toBe(sid);
	const azioni = events
		.filter((e): e is Extract<AgentEvent, { type: 'tool_use' }> => e.type === 'tool_use')
		.map((e) => e.action);
	expect(azioni).toEqual([
		expect.objectContaining({ kind: 'edit-file', paths: [expect.stringContaining('nota.txt')] }),
		expect.objectContaining({ kind: 'run-command', command: "/bin/bash -lc 'echo ciao'" })
	]);
	expect(events.filter((e) => e.type === 'done').map((e) => e.status)).toEqual(['ok', 'ok']);
	expect(events.some((e) => e.type === 'error')).toBe(false);
});

test('#421 «Ferma» va al lato Rust (interrupt), e il turno finisce cancellato', async () => {
	const { bridge, interrupts, stops, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	void adapter.send({ prompt: 'PROVA-LENTO 20', sessionId: THREAD_VERO });
	await adapter.interrupt(THREAD_VERO);
	expect(new Set(interrupts)).toEqual(new Set([THREAD_VERO]));
	expect(stops).toEqual([]);
	for (const l of notificheDel('conversazione.jsonl', 'PROVA-LENTO 20'))
		line({ kind: 'stdout', line: l });
	line(uscitaDellaChat(THREAD_VERO));
	expect(events.filter((e) => e.type === 'done').map((e) => e.status)).toEqual(['cancelled']);
	expect(events.some((e) => e.type === 'error')).toBe(false);
});

test('#421 senza accesso: al primo avviso «accesso perso» e il processo si spegne', async () => {
	const { bridge, stops, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	void adapter.send({ prompt: 'ciao' });
	for (const l of notificheDel('senza-accesso.jsonl', 'ciao')) line({ kind: 'stdout', line: l });
	expect(events.filter((e) => e.type === 'error')).toEqual([
		expect.objectContaining({ code: 'access_lost' })
	]);
	expect(stops).toEqual(['prov-1']);
});

test('#421 il ripiego su exec e la riga per il registro vanno nel registro (il ripiego una volta per motivo)', async () => {
	const registro = await import('../src/lib/registro.svelte');
	const spia = vi.spyOn(console, 'info').mockImplementation(() => {});
	const { bridge, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const prima = registro.registro.length;
	void adapter.send({ prompt: 'ciao' });
	line({ kind: 'ripiego', motivo: 'codex 0.150.0 è più vecchia di 0.179.0' });
	line({ kind: 'stdout', line: THREAD });
	line({ kind: 'stdout', line: TURN_DONE });
	line({ kind: 'exit', code: 0 });
	void adapter.send({ prompt: 'ancora', sessionId: '019f5277-a599-7512-9bb4-808609af998a' });
	line({ kind: 'ripiego', motivo: 'codex 0.150.0 è più vecchia di 0.179.0' });
	line({ kind: 'registro', testo: 'Codex non dice il suo livello di serie.' });
	const nuove = registro.registro.slice(prima);
	expect(nuove).toHaveLength(2);
	expect(nuove[0]).toMatchObject({
		area: 'Codex',
		dettaglio: 'codex 0.150.0 è più vecchia di 0.179.0'
	});
	expect(nuove[1]).toMatchObject({
		area: 'Codex',
		testo: 'Codex non dice il suo livello di serie.'
	});
	spia.mockRestore();
});

test('#421 il livello di serie del modello passa al lato Rust', () => {
	const { bridge, starts } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	void adapter.send({ prompt: 'ciao', effort: 'default', effortDiSerie: 'low' });
	expect(starts[0]).toMatchObject({ effortDiSerie: 'low' });
	expect(starts[0]?.effort).toBeUndefined();
});

// ── i casi della quarta revisione che stanno nella pagina ──

test('#421 (a) un messaggio nuovo con la stessa chiave: nessun «fermato» finto, e il nuovo finisce bene', async () => {
	const { bridge, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	void adapter.send({ prompt: 'PROVA-LENTO 20', sessionId: THREAD_VERO });
	void adapter.send({ prompt: 'ciao', sessionId: THREAD_VERO });
	for (const l of notificheDel('conversazione.jsonl', 'ciao')) line({ kind: 'stdout', line: l });
	line(uscitaDellaChat(THREAD_VERO));
	expect(events.filter((e) => e.type === 'done').map((e) => e.status)).toEqual(['ok']);
});

test('#421 (b) il send() di un turno sostituito non resta appeso: si risolve con la sua uscita', async () => {
	const linee: Array<(l: AgentLine) => void> = [];
	const { bridge } = fakeBridge();
	const ponte: TauriBridge = {
		...bridge,
		async start(_a, cb) {
			linee.push(cb);
		}
	};
	const adapter = new CodexCliAdapter({ bridge: ponte, newSessionId: () => 'prov-1' });
	const primo = adapter.send({ prompt: 'PROVA-LENTO 20', sessionId: THREAD_VERO });
	await Promise.resolve();
	void adapter.send({ prompt: 'ciao', sessionId: THREAD_VERO });
	await Promise.resolve();
	linee[0]!(uscitaDellaChat(THREAD_VERO));
	await expect(primo).resolves.toBe(THREAD_VERO);
});

test('#421 (d) l’uscita della chat senza thread vale anche se il flusso ne ha nominato uno: conversazione nuova', async () => {
	const { bridge, starts, line } = fakeBridge();
	let n = 0;
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => `prov-${++n}` });
	const p = adapter.send({ prompt: 'ciao' });
	// una notifica del thread arrivata prima, poi l'attore dice che il thread non esiste (il primo turno non è partito)
	line({ kind: 'stdout', line: notificheDel('conversazione.jsonl', 'ciao')[0]! });
	line(uscitaDellaChat(null));
	const k = await p;
	void adapter.send({ prompt: 'riprovo', sessionId: k });
	expect(starts[1]).toMatchObject({ sessionId: 'prov-2', resume: false });
});

test('#421 (h) l’uscita della chat col thread vero, senza righe prima: la pagina adotta il thread', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const p = adapter.send({ prompt: 'ciao' });
	line({
		kind: 'stdout',
		line: 'Codex non ha cominciato il turno: nessuna risposta a turn/start in 60 s'
	});
	line(uscitaDellaChat(THREAD_VERO));
	expect(await p).toBe(THREAD_VERO);
	void adapter.send({ prompt: 'riprovo', sessionId: THREAD_VERO });
	expect(starts[1]).toMatchObject({ sessionId: THREAD_VERO, resume: true });
});

test('#421 exec come su main: una conversazione ripresa che la CLI non conosce più fa aprire una nuova', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-nuova' });
	const morta = '019f5277-a599-7512-9bb4-808609af998a';
	const p = adapter.send({ prompt: 'ancora', sessionId: morta });
	line({ kind: 'stdout', line: 'Error: no rollout found for thread id ' + morta });
	line({ kind: 'exit', code: 1 });
	await p;
	void adapter.send({ prompt: 'riprovo', sessionId: morta });
	expect(starts[1]).toMatchObject({ sessionId: 'prov-nuova', resume: false });
});

test('#421 exec come su main: lo stderr con l’accesso perso dopo la fine del turno fa ancora «Collega»', () => {
	const { bridge, stops, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	void adapter.send({ prompt: 'ciao' });
	line({ kind: 'stdout', line: THREAD });
	line({ kind: 'stdout', line: MSG });
	line({ kind: 'stdout', line: TURN_DONE });
	line({ kind: 'stderr', line: 'ERROR: access token could not be refreshed' });
	line({ kind: 'exit', code: 1 });
	expect(events.filter((e) => e.type === 'error')).toEqual([
		expect.objectContaining({ code: 'access_lost' })
	]);
	expect(stops).toEqual(['prov-1']);
});
