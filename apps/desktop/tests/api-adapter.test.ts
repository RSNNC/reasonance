import { test, expect } from 'vitest';
import type { AgentEvent } from '@reasonance/transport-contract';
import { ApiAdapter, type ApiBridge } from '../src/lib/transport/api-adapter';
import { SwitchingAdapter } from '../src/lib/transport/switching-adapter';
import type { AgentLine } from '../src/lib/transport/tauri-adapter';
import type { ApiProviderId } from '../src/lib/preferences.svelte';

// Payload SSE reali dell'API Anthropic (il lato Rust inoltra solo i `data:`).
const ANTHROPIC_TURN: string[] = [
	'{"type":"message_start","message":{"id":"msg_A","usage":{"input_tokens":7,"output_tokens":1}}}',
	'{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
	'{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Uno"}}',
	'{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" e due"}}',
	'{"type":"content_block_stop","index":0}',
	'{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}',
	'{"type":"message_stop"}'
];

// Chunk dello streaming Gemini: forma completamente diversa → parser diverso.
const GEMINI_TURN: string[] = [
	'{"candidates":[{"content":{"role":"model","parts":[{"text":"Ciao da"}]}}]}',
	'{"candidates":[{"content":{"role":"model","parts":[{"text":" Gemini"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":4,"candidatesTokenCount":2}}'
];

function harness(provider: ApiProviderId = 'anthropic') {
	let onLine: ((l: AgentLine) => void) | undefined;
	const calls = {
		started: [] as Array<{
			provider: ApiProviderId;
			sessionId: string;
			prompt: string;
			model?: string;
		}>,
		sends: [] as Array<[string, string]>,
		stops: [] as string[]
	};
	const bridge: ApiBridge = {
		start: async (args, cb) => {
			onLine = cb;
			calls.started.push(args);
		},
		send: async (sessionId, text) => {
			calls.sends.push([sessionId, text]);
		},
		stop: async (sessionId) => {
			calls.stops.push(sessionId);
		}
	};
	const events: AgentEvent[] = [];
	const adapter = new ApiAdapter({ bridge, newSessionId: () => 'api-sess-1' });
	adapter.onEvent((e) => events.push(e));
	return {
		adapter,
		calls,
		events,
		// Il provider ora arriva dalle SendOptions (selezione della chat): lo iniettiamo
		// di default per i turni nuovi; le riprese (con sessionId) non ne hanno bisogno.
		send: (o: Parameters<typeof adapter.send>[0]) =>
			adapter.send(o.sessionId ? o : { channel: 'api', provider, ...o }),
		emitStdout: (line: string) => onLine?.({ kind: 'stdout', line })
	};
}

test('send avvia la sessione col provider attivo e i payload diventano AgentEvent', async () => {
	const h = harness('anthropic');
	const sid = await h.send({ prompt: 'ciao', model: 'claude-opus-4-8' });
	expect(sid).toBe('api-sess-1');
	expect(h.calls.started[0]).toMatchObject({
		provider: 'anthropic',
		sessionId: 'api-sess-1',
		prompt: 'ciao',
		model: 'claude-opus-4-8'
	});
	for (const line of ANTHROPIC_TURN) h.emitStdout(line);
	const text = h.events
		.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text')
		.map((e) => e.text)
		.join('');
	expect(text).toBe('Uno e due');
	expect(h.events.find((e) => e.type === 'usage')).toMatchObject({
		inputTokens: 7,
		outputTokens: 5
	});
	expect(h.events.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('send inoltra la cartella di progetto (cwd) al bridge come base dei tool', async () => {
	const h = harness('anthropic');
	await h.send({ prompt: 'ciao', cwd: '/dati/progetti/chat-1' });
	expect(h.calls.started[0]).toMatchObject({ cwd: '/dati/progetti/chat-1' });
});

test('provider compatibile (groq): il parser è quello Chat Completions', async () => {
	const h = harness('groq');
	await h.send({ prompt: 'ciao' });
	expect(h.calls.started[0]).toMatchObject({ provider: 'groq' });
	const chunks = [
		'{"object":"chat.completion.chunk","choices":[{"delta":{"content":"Veloce"},"finish_reason":null}]}',
		'{"object":"chat.completion.chunk","choices":[{"delta":{"content":"!"},"finish_reason":"stop"}]}',
		'{"object":"chat.completion.chunk","choices":[],"usage":{"prompt_tokens":2,"completion_tokens":1}}',
		'[DONE]'
	];
	for (const line of chunks) h.emitStdout(line);
	const text = h.events
		.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text')
		.map((e) => e.text)
		.join('');
	expect(text).toBe('Veloce!');
	expect(h.events.find((e) => e.type === 'usage')).toMatchObject({
		inputTokens: 2,
		outputTokens: 1
	});
	expect(h.events.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('provider google: il parser della sessione è quello di Gemini', async () => {
	const h = harness('google');
	await h.send({ prompt: 'ciao' });
	expect(h.calls.started[0]).toMatchObject({ provider: 'google' });
	for (const line of GEMINI_TURN) h.emitStdout(line);
	const text = h.events
		.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text')
		.map((e) => e.text)
		.join('');
	expect(text).toBe('Ciao da Gemini');
	expect(h.events.find((e) => e.type === 'usage')).toMatchObject({
		inputTokens: 4,
		outputTokens: 2
	});
	expect(h.events.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('loop agentico: tool_use → tool_result (control-line) → testo, con UN solo done alla fine', async () => {
	const h = harness('anthropic');
	await h.send({ prompt: 'scrivi nota.txt', cwd: '/dati/chat-1' });

	// Turno 1: il modello chiama write_file, stop_reason tool_use (nessun done qui).
	const turn1 = [
		'{"type":"message_start","message":{"id":"m1","usage":{"input_tokens":5,"output_tokens":1}}}',
		'{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"write_file"}}',
		'{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"nota.txt\\",\\"content\\":\\"ciao\\"}"}}',
		'{"type":"content_block_stop","index":0}',
		'{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":8}}',
		'{"type":"message_stop"}'
	];
	for (const l of turn1) h.emitStdout(l);
	// Dopo il turno 1 NON deve esserci nessun done (il loop continua lato Rust).
	expect(h.events.some((e) => e.type === 'done')).toBe(false);

	// Riga di controllo emessa da Rust: risultato del tool eseguito da noi.
	h.emitStdout(
		'{"__reasonance":"tool_result","toolUseId":"tu_1","output":"scritto «nota.txt» (4 byte)","isError":false}'
	);

	// Turno 2: visto il risultato, il modello conclude (end_turn → done).
	const turn2 = [
		'{"type":"message_start","message":{"id":"m2","usage":{"input_tokens":20,"output_tokens":1}}}',
		'{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
		'{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Fatto."}}',
		'{"type":"content_block_stop","index":0}',
		'{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}',
		'{"type":"message_stop"}'
	];
	for (const l of turn2) h.emitStdout(l);

	// Un tool_use, un tool_result, il testo finale.
	expect(h.events.find((e) => e.type === 'tool_use')).toMatchObject({ toolName: 'write_file' });
	expect(h.events.find((e) => e.type === 'tool_result')).toMatchObject({
		toolUseId: 'tu_1',
		isError: false
	});
	const text = h.events
		.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text')
		.map((e) => e.text)
		.join('');
	expect(text).toBe('Fatto.');
	// Esattamente UN done, alla fine, ok.
	expect(h.events.filter((e) => e.type === 'done')).toHaveLength(1);
	expect(h.events.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('multi-turn: il secondo send sulla stessa sessione passa da api_agent_send', async () => {
	const h = harness();
	const sid = await h.send({ prompt: 'primo' });
	await h.send({ prompt: 'secondo', sessionId: sid });
	expect(h.calls.started).toHaveLength(1);
	expect(h.calls.sends).toEqual([[sid, 'secondo']]);
});

test('#350 col modello cambiato la sessione riparte sullo stesso provider con la trascrizione', async () => {
	const h = harness('google');
	const sid = await h.send({ prompt: 'primo', model: 'gemini-3-pro' });
	await h.send({ prompt: 'secondo', sessionId: sid, model: 'gemini-3-pro' });
	expect(h.calls.started).toHaveLength(1); // stesso modello: turno sulla sessione viva
	const history = [
		{ role: 'user', text: 'primo' },
		{ role: 'assistant', text: 'ok' }
	] as const;
	await h.send({ prompt: 'terzo', sessionId: sid, model: 'gemini-3-flash', history });
	expect(h.calls.started).toHaveLength(2);
	expect(h.calls.started[1]).toMatchObject({
		provider: 'google', // il provider resta quello della sessione, anche senza riscriverlo
		sessionId: sid,
		model: 'gemini-3-flash',
		history
	});
	// omesso = quello di prima: niente ripartenza
	await h.send({ prompt: 'quarto', sessionId: sid });
	expect(h.calls.started).toHaveLength(2);
	expect(h.calls.sends.map(([, t]) => t)).toEqual(['secondo', 'quarto']);
});

test('#195 ripresa: la trascrizione re-iniettata arriva a start; il turno vivo NON la ri-passa', async () => {
	const h = harness('anthropic');
	const history = [
		{ role: 'user', text: 'ciao' },
		{ role: 'assistant', text: 'ehi!' }
	] as const;
	// Sessione nuova per questo processo (= chat ripresa dopo un riavvio): la history
	// va a bridge.start → il lato Rust semina la cronologia prima del turno.
	const sid = await h.send({ prompt: 'e ora?', history, model: 'claude-opus-4-8' });
	expect(h.calls.started[0]).toMatchObject({ history });
	// Turno successivo sulla stessa sessione VIVA: passa da send, senza ri-seminare.
	await h.send({ prompt: 'ancora', sessionId: sid, history });
	expect(h.calls.started).toHaveLength(1);
	expect(h.calls.sends).toEqual([[sid, 'ancora']]);
});

test('stop interrompe il turno ma NON butta la sessione: si può continuare', async () => {
	const h = harness();
	const sid = await h.send({ prompt: 'primo' });
	await h.adapter.stop(sid);
	expect(h.calls.stops).toEqual([sid]);
	// La sessione è ancora sua: il turno dopo è un send, non un nuovo start.
	await h.send({ prompt: 'continuo', sessionId: sid });
	expect(h.calls.started).toHaveLength(1);
	expect(h.calls.sends).toEqual([[sid, 'continuo']]);
});

test('errore sintetico dal backend (401) → error con code + done(error)', async () => {
	const h = harness();
	await h.send({ prompt: 'ciao' });
	h.emitStdout(
		'{"type":"error","error":{"type":"authentication_error","message":"chiave API non valida o revocata"}}'
	);
	expect(h.events.find((e) => e.type === 'error')).toMatchObject({
		code: 'authentication_error'
	});
	expect(h.events.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

// ── SwitchingAdapter: smistamento per-sessione fra i due trasporti ──

function fakeAdapter(prefix: string) {
	const log: string[] = [];
	let n = 0;
	return {
		log,
		adapter: {
			send: async (o: { sessionId?: string }) => {
				const sid = o.sessionId ?? `${prefix}-${++n}`;
				log.push(`send:${sid}`);
				return sid;
			},
			interrupt: async (sid: string) => {
				log.push(`interrupt:${sid}`);
			},
			stop: async (sid: string) => {
				log.push(`stop:${sid}`);
			},
			onEvent: () => () => {}
		}
	};
}

test('switching: il canale del turno decide il trasporto, le sessioni avviate restano dove sono nate', async () => {
	const cli = fakeAdapter('cli');
	const api = fakeAdapter('api');
	const sw = new SwitchingAdapter({ subscription: cli.adapter, api: api.adapter });

	// Canale 'subscription' → CLI; assenza di channel = default CLI.
	const cliSid = await sw.send({ prompt: 'a', channel: 'subscription' });
	expect(cliSid).toBe('cli-1');

	// Canale 'api' → trasporto API.
	const apiSid = await sw.send({ prompt: 'b', channel: 'api' });
	expect(apiSid).toBe('api-1');

	// La sessione CLI continua sulla CLI in base al sessionId quando il turno non dice dove vuole andare…
	await sw.send({ prompt: 'c', sessionId: cliSid });
	expect(cli.log).toEqual(['send:cli-1', 'send:cli-1']);
	expect(api.log).toEqual(['send:api-1']);
	// …ma se chiede un altro trasporto l'id non è di chi lo riceve (#345): la sessione parte nuova là, e l'id resta alla CLI.
	await sw.send({ prompt: 'd', sessionId: cliSid, channel: 'api' });
	expect(cli.log).toEqual(['send:cli-1', 'send:cli-1']);
	expect(api.log).toEqual(['send:api-1', 'send:api-2']);

	// interrupt e stop instradati al trasporto della sessione.
	await sw.interrupt(cliSid);
	expect(cli.log.at(-1)).toBe('interrupt:cli-1');
	await sw.stop(cliSid);
	await sw.stop(apiSid);
	expect(cli.log.at(-1)).toBe('stop:cli-1');
	expect(api.log.at(-1)).toBe('stop:api-1');
});

test('#195 switching: una chat API ripresa (routes fredde) va all’API se porta channel:api', async () => {
	const cli = fakeAdapter('cli');
	const api = fakeAdapter('api');
	const sw = new SwitchingAdapter({ subscription: cli.adapter, api: api.adapter });

	// `routes` VUOTE (come dopo un riavvio/rimontaggio): senza il channel il router
	// ripiegherebbe sulla CLI e chiamerebbe `claude --resume <uuid-api>` (Bug A). Col
	// channel esplicito, la ripresa va sul trasporto API dove è nata.
	await sw.send({
		prompt: 'riprendo',
		sessionId: 'api-sess-1',
		channel: 'api',
		provider: 'anthropic'
	});
	expect(api.log).toEqual(['send:api-sess-1']);
	expect(cli.log).toEqual([]);
});

test('#345 switching: l’id di una sessione non va mai a un altro trasporto, nemmeno se il turno lo porta', async () => {
	const claude = fakeAdapter('cli');
	const api = fakeAdapter('api');
	const codex = fakeAdapter('cdx');
	const sw = new SwitchingAdapter({
		subscription: claude.adapter,
		api: api.adapter,
		clis: { codex: codex.adapter }
	});
	const visti: Array<string | undefined> = [];
	const spia = (a: { send: (o: { sessionId?: string }) => Promise<string> }) => {
		const originale = a.send;
		a.send = async (o) => {
			visti.push(o.sessionId);
			return originale(o);
		};
	};
	spia(codex.adapter);

	// Claude lavora: la sua sessione nasce sul suo trasporto
	const sidClaude = await sw.send({ prompt: 'uno', channel: 'subscription' });
	// la persona passa a Codex e il turno, per errore, porta ancora l'id di Claude: Codex non lo riceve come `--resume`
	const sidCodex = await sw.send({
		prompt: 'due',
		channel: 'cli',
		cli: 'codex',
		sessionId: sidClaude
	});
	expect(visti).toEqual([undefined]);
	expect(sidCodex).toBe('cdx-1');
	expect(claude.log).toEqual(['send:cli-1']);

	// e il ritorno a Claude con l'id di Claude continua la sua sessione, mai quella di Codex
	await sw.send({ prompt: 'tre', channel: 'subscription', sessionId: sidClaude });
	expect(claude.log).toEqual(['send:cli-1', 'send:cli-1']);
	// l'id di Codex a Claude: stessa cosa all'inverso
	await sw.send({ prompt: 'quattro', channel: 'subscription', sessionId: sidCodex });
	expect(claude.log.at(-1)).not.toBe('send:cdx-1');
});

test('#209 switching: channel cli → trasporto della CLI per id; id ignoto = errore chiaro', async () => {
	const claude = fakeAdapter('cli');
	const api = fakeAdapter('api');
	const gemini = fakeAdapter('gem');
	const sw = new SwitchingAdapter({
		subscription: claude.adapter,
		api: api.adapter,
		clis: { gemini: gemini.adapter }
	});

	const sid = await sw.send({ prompt: 'a', channel: 'cli', cli: 'gemini' });
	expect(sid).toBe('gem-1');
	// La sessione resta sul suo trasporto anche senza channel nei turni seguenti.
	await sw.send({ prompt: 'b', sessionId: sid });
	expect(gemini.log).toEqual(['send:gem-1', 'send:gem-1']);
	expect(claude.log).toEqual([]);
	await sw.interrupt(sid);
	expect(gemini.log.at(-1)).toBe('interrupt:gem-1');

	// CLI sconosciuta: MAI ripiegare in silenzio su claude (chat sul trasporto sbagliato).
	await expect(sw.send({ prompt: 'x', channel: 'cli', cli: 'boh' })).rejects.toThrow(
		/Collegamento al programma non disponibile/
	);
});
