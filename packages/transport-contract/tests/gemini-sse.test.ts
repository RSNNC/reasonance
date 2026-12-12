import { test, expect } from 'vitest';
import { GeminiSseParser, type AgentEvent } from '../src/index';

/** Spinge tutte le righe nel parser e appiattisce gli eventi prodotti. */
function run(lines: string[], sessionId = 'gm-1'): AgentEvent[] {
	const p = new GeminiSseParser(sessionId);
	return lines.flatMap((l) => p.push(l));
}

// ── Payload `data:` dello streaming Gemini (ogni chunk è una GenerateContentResponse
//    completa; niente [DONE]: l'ultimo chunk porta finishReason). ──
const SSE_TURN: string[] = [
	'{"candidates":[{"content":{"role":"model","parts":[{"text":"Uno"}]},"index":0}]}',
	'{"candidates":[{"content":{"role":"model","parts":[{"text":" e due"}]},"index":0}]}',
	'{"candidates":[{"content":{"role":"model","parts":[{"text":"."}]},"finishReason":"STOP","index":0}],"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":5,"totalTokenCount":12}}'
];

const texts = (es: AgentEvent[]) =>
	es.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text');

test('turno testo: i chunk si concatenano sullo stesso blockId e chiudono con done', () => {
	const es = run(SSE_TURN);
	const t = texts(es);
	expect(new Set(t.map((e) => e.blockId)).size).toBe(1);
	expect(t.map((e) => e.text).join('')).toBe('Uno e due.');
	expect(t.at(-1)?.done).toBe(true);
	expect(t.every((e) => e.role === 'assistant')).toBe(true);
});

test('finishReason STOP: usage (dall ultimo usageMetadata) + done(ok)', () => {
	const es = run(SSE_TURN);
	expect(es.find((e) => e.type === 'usage')).toMatchObject({
		inputTokens: 7,
		outputTokens: 5
	});
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
	expect(es.every((e) => e.sessionId === 'gm-1')).toBe(true);
});

test('part con thought:true → eventi thinking separati dal testo', () => {
	const es = run([
		'{"candidates":[{"content":{"parts":[{"text":"Rifletto…","thought":true}]}}]}',
		'{"candidates":[{"content":{"parts":[{"text":"Risposta"}]},"finishReason":"STOP"}]}'
	]);
	const th = es.filter(
		(e): e is Extract<AgentEvent, { type: 'thinking' }> => e.type === 'thinking'
	);
	expect(th.map((e) => e.text).join('')).toBe('Rifletto…');
	expect(
		texts(es)
			.map((e) => e.text)
			.join('')
	).toBe('Risposta');
});

test('finishReason MAX_TOKENS: status che avvisa + done(ok)', () => {
	const es = run([
		'{"candidates":[{"content":{"parts":[{"text":"tronca"}]},"finishReason":"MAX_TOKENS"}]}'
	]);
	expect(es.some((e) => e.type === 'status')).toBe(true);
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('finishReason SAFETY: errore comprensibile + done(error)', () => {
	const es = run(['{"candidates":[{"content":{"parts":[]},"finishReason":"SAFETY"}]}']);
	expect(es.find((e) => e.type === 'error')).toBeDefined();
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

test('promptFeedback.blockReason (prompt bloccato, zero candidati): errore + done(error)', () => {
	const es = run(['{"promptFeedback":{"blockReason":"SAFETY"}}']);
	expect(es.find((e) => e.type === 'error')).toBeDefined();
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

test('riga sintetica del backend e error-envelope nativo: entrambi capiti', () => {
	const sintetico = run([
		'{"type":"error","error":{"type":"API_KEY_INVALID","message":"API key not valid."}}'
	]);
	expect(sintetico.find((e) => e.type === 'error')).toMatchObject({ code: 'API_KEY_INVALID' });
	expect(sintetico.at(-1)).toMatchObject({ type: 'done', status: 'error' });

	const nativo = run([
		'{"error":{"code":429,"message":"Quota exceeded","status":"RESOURCE_EXHAUSTED"}}'
	]);
	expect(nativo.find((e) => e.type === 'error')).toMatchObject({
		message: 'Quota exceeded',
		code: 'RESOURCE_EXHAUSTED'
	});
});

test('resilienza: non-JSON, chunk vuoti, forme ignote → nessun crash', () => {
	const es = run(['', 'event: x', '{"candidates":[]}', '{"boh":1}', '{"candidates":[{']);
	expect(es).toHaveLength(0);
});

test('due turni sulla stessa sessione: blockId diversi per turno e id univoci', () => {
	const p = new GeminiSseParser('s');
	const first = SSE_TURN.flatMap((l) => p.push(l));
	const second = SSE_TURN.flatMap((l) => p.push(l));
	const b1 = texts(first)[0]?.blockId;
	const b2 = texts(second)[0]?.blockId;
	expect(b1).not.toBe(b2);
	const ids = [...first, ...second].map((e) => e.id);
	expect(new Set(ids).size).toBe(ids.length);
});

test('functionCall: part → tool_use; finishReason NON emette done (loop continua)', () => {
	const es = run([
		'{"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"write_file","args":{"path":"a.txt","content":"x"}},"thoughtSignature":"SIG"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":5}}'
	]);
	expect(es.find((e) => e.type === 'tool_use')).toMatchObject({
		toolUseId: 'write_file',
		toolName: 'write_file',
		input: { path: 'a.txt', content: 'x' }
	});
	expect(es.find((e) => e.type === 'usage')).toMatchObject({ inputTokens: 7, outputTokens: 5 });
	expect(es.some((e) => e.type === 'done')).toBe(false);
});

test('dopo un turno-tool, un turno di solo testo chiude col done', () => {
	const p = new GeminiSseParser('s');
	const t1 = p.push(
		'{"candidates":[{"content":{"parts":[{"functionCall":{"name":"bash","args":{}}}]},"finishReason":"STOP"}]}'
	);
	expect(t1.some((e) => e.type === 'done')).toBe(false);
	const t2 = p.push(
		'{"candidates":[{"content":{"parts":[{"text":"Fatto."}]},"finishReason":"STOP"}]}'
	);
	expect(t2.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});
