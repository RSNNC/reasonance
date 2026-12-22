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
	const interrupts: string[] = [];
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
		// #421: «Ferma» va al lato Rust, che ferma il turno nel processo della chat (`turn/interrupt`) o, col ripiego su
		// `exec`, spegne il processo del turno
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
	const { bridge, stops, interrupts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	const pending = adapter.send({ prompt: 'lavora' });
	line({ kind: 'stdout', line: THREAD });
	const sid = await pending;

	await adapter.interrupt(sid); // l'UI conosce solo il thread id
	expect(interrupts).toEqual(['prov-1']); // …ma «Ferma» va alla chiave del processo
	expect(stops).toEqual([]); // e non lo spegne: col ripiego su exec lo spegne il lato Rust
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

// ── #421: `codex app-server`, le righe VERE di Codex 0.179.0 (le trascrizioni di `registra-codex-app-server.mjs`) ──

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

/** Le notifiche che il lato Rust inoltra per il turno che comincia col messaggio `testo`. */
function notificheDel(nome: string, testo: string): string[] {
	const righe = registrate(nome);
	const i = righe.findIndex(
		(r) =>
			r.dir === '>' && r.msg.method === 'turn/start' && r.msg.params?.input?.[0]?.text === testo
	);
	const out: string[] = [];
	for (const r of righe.slice(i + 1)) {
		if (r.dir === '>' && r.msg.method === 'turn/start') break;
		if (r.dir === '<' && r.msg.method) out.push(JSON.stringify(r.msg));
	}
	return out;
}

test('#421 app-server: due messaggi nello stesso processo, senza uscite; azioni, testo e fine come con exec', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));

	const primo = adapter.send({ prompt: 'ciao', channel: 'cli', cli: 'codex' });
	for (const l of notificheDel('conversazione.jsonl', 'ciao')) line({ kind: 'stdout', line: l });
	const sid = await primo;
	expect(sid).not.toBe('prov-1');
	expect(events.filter((e) => e.type === 'done').map((e) => e.status)).toEqual(['ok']);

	// il secondo messaggio: nessuna uscita in mezzo (il processo resta acceso), la chiave è il thread
	const secondo = adapter.send({ prompt: 'PROVA-AZIONI', sessionId: sid });
	expect(starts[1]).toMatchObject({ sessionId: sid, resume: true });
	for (const l of notificheDel('conversazione.jsonl', 'PROVA-AZIONI'))
		line({ kind: 'stdout', line: l });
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
	expect(events.every((e) => e.sessionId === sid)).toBe(true);
});

test('#421 app-server: «Ferma» chiede di fermare il turno, che finisce cancellato senza errori', async () => {
	const { bridge, interrupts, stops, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	const sid = '01a29d22-0000-7000-8000-000000000000';
	void adapter.send({ prompt: 'PROVA-LENTO 20', sessionId: sid });
	// «Ferma» mentre il turno parte: lo chiede subito, e di nuovo appena il lato Rust ha il turno (il lato Rust lo ricorda)
	await adapter.interrupt(sid);
	expect(new Set(interrupts)).toEqual(new Set([sid]));
	expect(stops).toEqual([]);
	for (const l of notificheDel('conversazione.jsonl', 'PROVA-LENTO 20'))
		line({ kind: 'stdout', line: l });
	expect(events.filter((e) => e.type === 'done').map((e) => e.status)).toEqual(['cancelled']);
	expect(events.some((e) => e.type === 'error')).toBe(false);
});

test('#421 app-server senza accesso: al primo avviso la chat dice «accesso perso» e il processo si spegne', async () => {
	const { bridge, stops, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	void adapter.send({ prompt: 'ciao' });
	for (const l of notificheDel('senza-accesso.jsonl', 'ciao')) line({ kind: 'stdout', line: l });
	const errori = events.filter((e) => e.type === 'error');
	expect(errori).toHaveLength(1);
	expect(errori[0]).toMatchObject({ code: 'access_lost' });
	expect(stops).toEqual(['prov-1']);
});

test('#421 il ripiego su exec si scrive nel registro, una volta per motivo', async () => {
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
	const nuove = registro.registro.slice(prima);
	expect(nuove).toHaveLength(1);
	expect(nuove[0]).toMatchObject({
		area: 'Codex',
		dettaglio: 'codex 0.150.0 è più vecchia di 0.179.0'
	});
	expect(nuove[0]!.testo).toContain('Codex');
	spia.mockRestore();
});

// ── #421, revisione del 22/12 ──

test('#421 «Ferma» mentre parte il secondo messaggio ferma il secondo, non il primo già finito', async () => {
	const avvii: Array<{ ok: () => void }> = [];
	const interrupts: string[] = [];
	let onLine: ((l: AgentLine) => void) | undefined;
	const bridge: TauriBridge = {
		start(_args, cb) {
			onLine = cb;
			// il lato Rust risponde quando Codex ha accettato il turno: qui lo decide la prova
			return new Promise<void>((ok) => avvii.push({ ok }));
		},
		async send() {},
		async setModel() {
			return false;
		},
		async setEffort() {
			return false;
		},
		async interrupt(sid) {
			interrupts.push(sid);
		},
		async stop() {}
	};
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	const primo = adapter.send({ prompt: 'ciao' });
	avvii[0]!.ok();
	for (const l of notificheDel('conversazione.jsonl', 'ciao')) onLine!({ kind: 'stdout', line: l });
	const sid = await primo;
	// il secondo messaggio parte; «Ferma» arriva prima che il lato Rust l'abbia accettato
	void adapter.send({ prompt: 'PROVA-LENTO 20', sessionId: sid });
	await adapter.interrupt(sid);
	avvii[1]!.ok();
	await new Promise((r) => setTimeout(r, 0));
	// arrivato il turno, il lato Rust riceve «Ferma» per QUESTO turno (la chiave del secondo messaggio è il thread)
	expect(interrupts.filter((k) => k === sid).length).toBeGreaterThanOrEqual(2);
	expect(interrupts).not.toContain('prov-1');
});

test('#421 un messaggio ripreso che non parte non fa aprire un thread nuovo al messaggio dopo', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-nuova' });
	const sid = '019f5277-a599-7512-9bb4-808609af998a';
	const p = adapter.send({ prompt: 'ancora', sessionId: sid });
	// il lato Rust: il turno non è partito (una riga in chiaro, poi la fine col thread, che esiste), prima di ogni notifica
	line({
		kind: 'stdout',
		line: 'Codex non ha cominciato il turno: nessuna risposta a turn/start in 60 s'
	});
	line({ kind: 'fine', thread: sid });
	await p;
	void adapter.send({ prompt: 'riprovo', sessionId: sid });
	expect(starts[1]).toMatchObject({ sessionId: sid, resume: true });
});

// ── #421, seconda revisione: il ciclo di vita del turno ──

test('#421 una conversazione ripresa che la CLI non conosce più: il messaggio dopo ne apre una nuova (exec)', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-nuova' });
	const morta = '019f5277-a599-7512-9bb4-808609af998a';
	const p = adapter.send({ prompt: 'ancora', sessionId: morta });
	// `codex exec resume <id>` di un thread che non c'è più: esce senza thread.started
	line({
		kind: 'stdout',
		line: 'Error: thread/resume failed: no rollout found for thread id ' + morta
	});
	line({ kind: 'exit', code: 1 });
	await p;
	void adapter.send({ prompt: 'riprovo', sessionId: morta });
	expect(starts[1]).toMatchObject({ sessionId: 'prov-nuova', resume: false });
});

test('#421 exec: lo stderr con l’accesso perso che arriva dopo la fine del turno e prima dell’uscita fa ancora «Collega»', async () => {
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

test('#421 app-server: la fine del turno (`fine`) chiude il turno; se la CLI conosce ancora il thread il messaggio dopo lo riprende', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-nuova' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	const sid = '019f5277-a599-7512-9bb4-808609af998a';
	const p = adapter.send({ prompt: 'ancora', sessionId: sid });
	// il turno non è partito (turn/start rifiutato), il thread c'è: una riga in chiaro e la fine col thread
	line({
		kind: 'stdout',
		line: 'Codex non ha cominciato il turno: nessuna risposta a turn/start in 60 s'
	});
	line({ kind: 'fine', thread: sid });
	await p;
	expect(events.filter((e) => e.type === 'error')).toHaveLength(1);
	expect(events.at(-1)).toMatchObject({ type: 'done', status: 'error' });
	void adapter.send({ prompt: 'riprovo', sessionId: sid });
	expect(starts[1]).toMatchObject({ sessionId: sid, resume: true });
});

test('#421 app-server: la fine senza thread (il primo messaggio non è partito) fa aprire una conversazione nuova', async () => {
	const { bridge, starts, line } = fakeBridge();
	let n = 0;
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => `prov-${++n}` });
	const p = adapter.send({ prompt: 'ciao' });
	line({ kind: 'stdout', line: 'Codex non ha cominciato il turno: errore' });
	line({ kind: 'fine', thread: null });
	const k = await p;
	void adapter.send({ prompt: 'riprovo', sessionId: k });
	expect(starts[1]).toMatchObject({ sessionId: 'prov-2', resume: false });
});

// ── #421, terza revisione ──

test('#421 Automatico dopo un livello scelto manda il livello di serie del modello (Codex lo terrebbe sul thread)', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const primo = adapter.send({ prompt: 'ciao', effort: 'high', effortDiSerie: 'low' });
	line({ kind: 'stdout', line: THREAD });
	const sid = await primo;
	line({ kind: 'stdout', line: TURN_DONE });
	line({ kind: 'exit', code: 0 });
	void adapter.send({ prompt: 'e poi', sessionId: sid, effort: 'default', effortDiSerie: 'low' });
	expect(starts[0]?.effort).toBe('high');
	expect(starts[1]?.effort).toBe('low');
});

test('#421 Automatico in una conversazione nuova non manda livelli; in una ripresa dopo il riavvio sì', async () => {
	const { bridge, starts } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	void adapter.send({ prompt: 'ciao', effort: 'default', effortDiSerie: 'low' });
	expect(starts[0]?.effort).toBeUndefined();
	// una chat di prima del riavvio: questo adattatore non sa che cosa ha avuto il thread
	void adapter.send({
		prompt: 'ancora',
		sessionId: 'thread-di-ieri',
		effort: 'default',
		effortDiSerie: 'low'
	});
	expect(starts[1]?.effort).toBe('low');
});

test('#421 app-server: l’uscita del processo col thread (un turno ripreso) non fa aprire una conversazione nuova', async () => {
	const { bridge, starts, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-nuova' });
	const sid = '019f5277-a599-7512-9bb4-808609af998a';
	const p = adapter.send({ prompt: 'ancora', sessionId: sid });
	// il processo della chat muore prima di ogni notifica: il lato Rust dice il thread nell'uscita
	line({ kind: 'exit', code: null, thread: sid } as AgentLine);
	await p;
	void adapter.send({ prompt: 'riprovo', sessionId: sid });
	expect(starts[1]).toMatchObject({ sessionId: sid, resume: true });
});

test('#421 un messaggio nuovo con la stessa chiave chiude il turno ancora in volo (cancellato) prima di partire', async () => {
	const { bridge, line } = fakeBridge();
	const adapter = new CodexCliAdapter({ bridge, newSessionId: () => 'prov-1' });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	const sid = '019f5277-a599-7512-9bb4-808609af998a';
	void adapter.send({ prompt: 'PROVA-LENTO 20', sessionId: sid });
	line({ kind: 'stdout', line: THREAD });
	void adapter.send({ prompt: 'un altro', sessionId: sid });
	expect(events.filter((e) => e.type === 'done')).toEqual([
		expect.objectContaining({ status: 'cancelled', sessionId: sid })
	]);
});
