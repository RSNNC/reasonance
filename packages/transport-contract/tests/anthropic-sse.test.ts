import { test, expect } from 'vitest';
import { AnthropicSseParser, type AgentEvent } from '../src/index';

/** Spinge tutte le righe nel parser e appiattisce gli eventi prodotti. */
function run(lines: string[], sessionId = 'api-1'): AgentEvent[] {
	const p = new AnthropicSseParser(sessionId);
	return lines.flatMap((l) => p.push(l));
}

// ── Payload `data:` REALI dello streaming SSE di POST /v1/messages (stream:true).
//    Il lato Rust inoltra al frontend SOLO il JSON di ogni evento, una riga per evento. ──
const SSE_TEXT_TURN: string[] = [
	'{"type":"message_start","message":{"id":"msg_014p7gG3wDgGV9EUtLvnow3U","type":"message","role":"assistant","content":[],"model":"claude-opus-4-8","stop_reason":null,"usage":{"input_tokens":25,"output_tokens":1}}}',
	'{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
	'{"type":"ping"}',
	'{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Ciao"}}',
	'{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":", mondo!"}}',
	'{"type":"content_block_stop","index":0}',
	'{"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":15}}',
	'{"type":"message_stop"}'
];

const SSE_THINKING_TURN: string[] = [
	'{"type":"message_start","message":{"id":"msg_th1","type":"message","role":"assistant","content":[],"usage":{"input_tokens":40,"output_tokens":2}}}',
	'{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}',
	'{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Rifletto sul problema…"}}',
	'{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"EqQBCgIYAhIM1gbc"}}',
	'{"type":"content_block_stop","index":0}',
	'{"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}',
	'{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Risposta."}}',
	'{"type":"content_block_stop","index":1}',
	'{"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":60}}',
	'{"type":"message_stop"}'
];

const texts = (es: AgentEvent[]) =>
	es.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text');
const thinkings = (es: AgentEvent[]) =>
	es.filter((e): e is Extract<AgentEvent, { type: 'thinking' }> => e.type === 'thinking');

test('turno testo: i text_delta si concatenano sullo stesso blockId e chiudono con done', () => {
	const es = run(SSE_TEXT_TURN);
	const t = texts(es);
	expect(new Set(t.map((e) => e.blockId)).size).toBe(1);
	expect(t[0]?.blockId).toBe('msg_014p7gG3wDgGV9EUtLvnow3U#0');
	expect(t.map((e) => e.text).join('')).toBe('Ciao, mondo!');
	expect(t.at(-1)?.done).toBe(true);
	expect(t.slice(0, -1).every((e) => e.done === false)).toBe(true);
	expect(t.every((e) => e.role === 'assistant')).toBe(true);
});

test('turno testo: message_stop emette usage (input da message_start, output da message_delta) + done(ok)', () => {
	const es = run(SSE_TEXT_TURN);
	const usage = es.find((e) => e.type === 'usage');
	expect(usage).toMatchObject({ type: 'usage', inputTokens: 25, outputTokens: 15 });
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
	expect(es.every((e) => e.sessionId === 'api-1'));
});

test('#61 usage: contextTokens = input + cache_read + cache_creation', () => {
	const es = run([
		'{"type":"message_start","message":{"id":"msg_c","usage":{"input_tokens":5973,"cache_read_input_tokens":15084,"cache_creation_input_tokens":2030,"output_tokens":1}}}',
		'{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":4}}',
		'{"type":"message_stop"}'
	]);
	const usage = es.find((e) => e.type === 'usage');
	expect(usage).toMatchObject({ type: 'usage', inputTokens: 5973, contextTokens: 23087 });
});

test('ping e signature_delta sono rumore: nessun evento', () => {
	const es = run(['{"type":"ping"}']);
	expect(es).toHaveLength(0);
	const th = run(SSE_THINKING_TURN);
	// nessun evento vuoto generato dalla signature: i thinking portano solo testo o done.
	expect(thinkings(th).every((e) => e.done || e.text.length > 0)).toBe(true);
});

test('turno con thinking: eventi thinking separati dal testo, stessi blockId per blocco', () => {
	const es = run(SSE_THINKING_TURN);
	const th = thinkings(es);
	expect(th.map((e) => e.text).join('')).toBe('Rifletto sul problema…');
	expect(th.at(-1)?.done).toBe(true);
	expect(
		texts(es)
			.map((e) => e.text)
			.join('')
	).toBe('Risposta.');
});

test('errore SSE (es. overloaded): error con code + done(error)', () => {
	const es = run(['{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}']);
	expect(es[0]).toMatchObject({ type: 'error', message: 'Overloaded', code: 'overloaded_error' });
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

test('stop_reason refusal: errore comprensibile + done(error)', () => {
	const es = run([
		'{"type":"message_start","message":{"id":"msg_r","type":"message","role":"assistant","content":[],"usage":{"input_tokens":10,"output_tokens":1}}}',
		'{"type":"message_delta","delta":{"stop_reason":"refusal","stop_sequence":null},"usage":{"output_tokens":2}}',
		'{"type":"message_stop"}'
	]);
	const err = es.find((e) => e.type === 'error');
	expect(err).toBeDefined();
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

test('stop_reason max_tokens: status che avvisa + done(ok)', () => {
	const es = run([
		'{"type":"message_start","message":{"id":"msg_m","type":"message","role":"assistant","content":[],"usage":{"input_tokens":10,"output_tokens":1}}}',
		'{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
		'{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"tronca"}}',
		'{"type":"content_block_stop","index":0}',
		'{"type":"message_delta","delta":{"stop_reason":"max_tokens","stop_sequence":null},"usage":{"output_tokens":9}}',
		'{"type":"message_stop"}'
	]);
	expect(es.some((e) => e.type === 'status')).toBe(true);
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('tool_use (pronto per la Fetta B): input_json_delta accumulato ed emesso a fine blocco', () => {
	const es = run([
		'{"type":"message_start","message":{"id":"msg_t","type":"message","role":"assistant","content":[],"usage":{"input_tokens":5,"output_tokens":1}}}',
		'{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_01","name":"bash"}}',
		'{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"command\\":"}}',
		'{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\\"ls\\"}"}}',
		'{"type":"content_block_stop","index":0}'
	]);
	const tu = es.find((e) => e.type === 'tool_use');
	expect(tu).toMatchObject({
		type: 'tool_use',
		toolUseId: 'toolu_01',
		toolName: 'bash',
		input: { command: 'ls' }
	});
});

test('stop_reason tool_use: usage ma NIENTE done (il turno continua nel loop agentico)', () => {
	const es = run([
		'{"type":"message_start","message":{"id":"msg_tu","usage":{"input_tokens":6,"output_tokens":1}}}',
		'{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_9","name":"write_file"}}',
		'{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"a.txt\\",\\"content\\":\\"x\\"}"}}',
		'{"type":"content_block_stop","index":0}',
		'{"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":7}}',
		'{"type":"message_stop"}'
	]);
	// Il tool_use è emesso e il consumo è riportato…
	expect(es.find((e) => e.type === 'tool_use')).toMatchObject({ toolName: 'write_file' });
	expect(es.find((e) => e.type === 'usage')).toMatchObject({ inputTokens: 6, outputTokens: 7 });
	// …ma NESSUN done: lo emetterà l'orchestratore a fine giro (o come control-line).
	expect(es.some((e) => e.type === 'done')).toBe(false);
});

test('resilienza: righe non-JSON, JSON troncato, eventi sconosciuti → ignorati, push non lancia mai', () => {
	const es = run([
		'',
		'event: message_start',
		'data: non-json',
		'{"type":"content_block_delta"', // troncato
		'{"type":"evento_del_futuro","x":1}',
		'{"type":"content_block_delta","index":9,"delta":{"type":"text_delta","text":"orfano"}}' // blocco mai aperto
	]);
	expect(es).toHaveLength(0);
});

test('due turni sulla stessa sessione: gli id evento restano univoci e i blocchi non si mischiano', () => {
	const p = new AnthropicSseParser('s');
	const first = SSE_TEXT_TURN.flatMap((l) => p.push(l));
	const second = SSE_TEXT_TURN.flatMap((l) => p.push(l));
	const ids = [...first, ...second].map((e) => e.id);
	expect(new Set(ids).size).toBe(ids.length);
	expect(second.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});
