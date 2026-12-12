import { test, expect } from 'vitest';
import { OpenAiSseParser, type AgentEvent } from '../src/index';

/** Spinge tutte le righe nel parser e appiattisce gli eventi prodotti. */
function run(lines: string[], sessionId = 'oa-1'): AgentEvent[] {
	const p = new OpenAiSseParser(sessionId);
	return lines.flatMap((l) => p.push(l));
}

// ── Payload `data:` della Responses API in streaming (eventi tipizzati; il campo
//    `type` nel JSON coincide col nome evento SSE — il lato Rust inoltra solo i data). ──
const SSE_TURN: string[] = [
	'{"type":"response.created","sequence_number":0,"response":{"id":"resp_1","status":"in_progress"}}',
	'{"type":"response.output_item.added","sequence_number":1,"output_index":0,"item":{"id":"msg_1","type":"message"}}',
	'{"type":"response.output_text.delta","sequence_number":2,"item_id":"msg_1","output_index":0,"content_index":0,"delta":"Uno"}',
	'{"type":"response.output_text.delta","sequence_number":3,"item_id":"msg_1","output_index":0,"content_index":0,"delta":" e due"}',
	'{"type":"response.output_text.done","sequence_number":4,"item_id":"msg_1","output_index":0,"content_index":0,"text":"Uno e due"}',
	'{"type":"response.completed","sequence_number":5,"response":{"id":"resp_1","status":"completed","usage":{"input_tokens":9,"output_tokens":4,"total_tokens":13}}}'
];

const texts = (es: AgentEvent[]) =>
	es.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text');

test('turno testo: i delta si concatenano sullo stesso blockId e chiudono con done', () => {
	const es = run(SSE_TURN);
	const t = texts(es);
	expect(new Set(t.map((e) => e.blockId)).size).toBe(1);
	expect(t.map((e) => e.text).join('')).toBe('Uno e due');
	expect(t.at(-1)?.done).toBe(true);
	expect(t.every((e) => e.role === 'assistant')).toBe(true);
});

test('response.completed emette usage + done(ok)', () => {
	const es = run(SSE_TURN);
	expect(es.find((e) => e.type === 'usage')).toMatchObject({
		inputTokens: 9,
		outputTokens: 4
	});
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
	expect(es.every((e) => e.sessionId === 'oa-1')).toBe(true);
});

test('response.incomplete: status che avvisa + done(ok)', () => {
	const es = run([
		'{"type":"response.output_text.delta","item_id":"m","delta":"tronca"}',
		'{"type":"response.incomplete","response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"usage":{"input_tokens":5,"output_tokens":9}}}'
	]);
	expect(es.some((e) => e.type === 'status')).toBe(true);
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('sommari di reasoning (se mai attivati) → eventi thinking', () => {
	const es = run([
		'{"type":"response.reasoning_summary_text.delta","item_id":"rs_1","summary_index":0,"delta":"Sto ragionando…"}',
		'{"type":"response.reasoning_summary_text.done","item_id":"rs_1","summary_index":0,"text":"Sto ragionando…"}'
	]);
	const th = es.filter(
		(e): e is Extract<AgentEvent, { type: 'thinking' }> => e.type === 'thinking'
	);
	expect(th.map((e) => e.text).join('')).toBe('Sto ragionando…');
	expect(th.at(-1)?.done).toBe(true);
});

test('response.failed: error dal payload + done(error)', () => {
	const es = run([
		'{"type":"response.failed","response":{"status":"failed","error":{"code":"server_error","message":"Boom"}}}'
	]);
	expect(es.find((e) => e.type === 'error')).toMatchObject({
		message: 'Boom',
		code: 'server_error'
	});
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

test('errore stream nativo E riga sintetica del backend: entrambe capite', () => {
	// Evento `error` nativo della Responses API (campi piatti).
	const nativo = run([
		'{"type":"error","code":"rate_limit_exceeded","message":"Too many","param":null}'
	]);
	expect(nativo.find((e) => e.type === 'error')).toMatchObject({
		message: 'Too many',
		code: 'rate_limit_exceeded'
	});
	expect(nativo.at(-1)).toMatchObject({ type: 'done', status: 'error' });

	// Riga sintetica del nostro backend (forma evento-error annidata, uguale per tutti).
	const sintetico = run([
		'{"type":"error","error":{"type":"invalid_api_key","message":"Incorrect API key provided"}}'
	]);
	expect(sintetico.find((e) => e.type === 'error')).toMatchObject({ code: 'invalid_api_key' });
	expect(sintetico.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

test('resilienza: non-JSON, eventi ignoti, delta orfani → nessun crash, push non lancia mai', () => {
	const es = run([
		'',
		'event: response.created',
		'{"type":"evento.del.futuro","x":1}',
		'{"type":"response.output_text.delta"' // troncato
	]);
	expect(es).toHaveLength(0);
});

test('due turni sulla stessa sessione: id evento univoci', () => {
	const p = new OpenAiSseParser('s');
	const first = SSE_TURN.flatMap((l) => p.push(l));
	const second = SSE_TURN.flatMap((l) => p.push(l));
	const ids = [...first, ...second].map((e) => e.id);
	expect(new Set(ids).size).toBe(ids.length);
	expect(second.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('function_call: output_item.done → tool_use; response.completed NON emette done', () => {
	const es = run([
		'{"type":"response.created","response":{"id":"resp_1"}}',
		'{"type":"response.output_item.done","output_index":0,"item":{"type":"function_call","id":"fc_1","call_id":"call_1","name":"write_file","arguments":"{\\"path\\":\\"a.txt\\",\\"content\\":\\"x\\"}"}}',
		'{"type":"response.completed","response":{"usage":{"input_tokens":8,"output_tokens":5}}}'
	]);
	expect(es.find((e) => e.type === 'tool_use')).toMatchObject({
		toolUseId: 'call_1',
		toolName: 'write_file',
		input: { path: 'a.txt', content: 'x' }
	});
	expect(es.find((e) => e.type === 'usage')).toMatchObject({ inputTokens: 8, outputTokens: 5 });
	// Il turno chiama un tool → nessun done (il loop continua).
	expect(es.some((e) => e.type === 'done')).toBe(false);
});

test('dopo un turno-tool, un turno di testo normale chiude col done', () => {
	const p = new OpenAiSseParser('s');
	// Turno 1: tool → niente done.
	const t1 = [
		'{"type":"response.output_item.done","output_index":0,"item":{"type":"function_call","call_id":"c1","name":"bash","arguments":"{}"}}',
		'{"type":"response.completed","response":{}}'
	].flatMap((l) => p.push(l));
	expect(t1.some((e) => e.type === 'done')).toBe(false);
	// Turno 2: solo testo → done regolare (lo stato tool si è resettato).
	const t2 = [
		'{"type":"response.output_text.delta","item_id":"m","delta":"Fatto."}',
		'{"type":"response.completed","response":{}}'
	].flatMap((l) => p.push(l));
	expect(t2.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});
