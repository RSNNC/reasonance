import { test, expect } from 'vitest';
import { ChatCompletionsSseParser, type AgentEvent } from '../src/index';

/** Spinge tutte le righe nel parser e appiattisce gli eventi prodotti. */
function run(lines: string[], sessionId = 'cc-1'): AgentEvent[] {
	const p = new ChatCompletionsSseParser(sessionId);
	return lines.flatMap((l) => p.push(l));
}

// ── Payload `data:` del formato Chat Completions (comune a Cerebras/Groq/OpenRouter/
//    Kimi/Qwen/GLM…): chunk con choices[0].delta, poi eventuale chunk usage, poi [DONE]. ──
const SSE_TURN: string[] = [
	'{"id":"cmpl-1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}',
	'{"id":"cmpl-1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":"Uno"},"finish_reason":null}]}',
	'{"id":"cmpl-1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":" e due"},"finish_reason":null}]}',
	'{"id":"cmpl-1","object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
	'{"id":"cmpl-1","object":"chat.completion.chunk","choices":[],"usage":{"prompt_tokens":11,"completion_tokens":6,"total_tokens":17}}',
	'[DONE]'
];

const texts = (es: AgentEvent[]) =>
	es.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text');

test('turno testo: i delta si concatenano sullo stesso blockId e chiudono al finish_reason', () => {
	const es = run(SSE_TURN);
	const t = texts(es);
	expect(new Set(t.map((e) => e.blockId)).size).toBe(1);
	expect(t.map((e) => e.text).join('')).toBe('Uno e due');
	expect(t.at(-1)?.done).toBe(true);
	expect(t.every((e) => e.role === 'assistant')).toBe(true);
});

test('[DONE]: usage (dal chunk finale) + done(ok); un secondo [DONE] non emette nulla', () => {
	const p = new ChatCompletionsSseParser('cc-1');
	const es = SSE_TURN.flatMap((l) => p.push(l));
	expect(es.find((e) => e.type === 'usage')).toMatchObject({
		inputTokens: 11,
		outputTokens: 6
	});
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
	expect(p.push('[DONE]')).toHaveLength(0);
});

test('usage attaccata all ultimo chunk di contenuto (provider senza chunk dedicato)', () => {
	const es = run([
		'{"choices":[{"delta":{"content":"ciao"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}',
		'[DONE]'
	]);
	expect(es.find((e) => e.type === 'usage')).toMatchObject({ inputTokens: 3, outputTokens: 2 });
});

test('reasoning_content (convenzione DeepSeek/Kimi/Qwen/GLM) e reasoning (OpenRouter) → thinking', () => {
	const es = run([
		'{"choices":[{"delta":{"reasoning_content":"Sto ragionando…"},"finish_reason":null}]}',
		'{"choices":[{"delta":{"reasoning":" ancora"},"finish_reason":null}]}',
		'{"choices":[{"delta":{"content":"Risposta"},"finish_reason":"stop"}]}',
		'[DONE]'
	]);
	const th = es.filter(
		(e): e is Extract<AgentEvent, { type: 'thinking' }> => e.type === 'thinking'
	);
	expect(th.map((e) => e.text).join('')).toBe('Sto ragionando… ancora');
	expect(
		texts(es)
			.map((e) => e.text)
			.join('')
	).toBe('Risposta');
});

test('finish_reason length: status che avvisa + done(ok)', () => {
	const es = run([
		'{"choices":[{"delta":{"content":"tronca"},"finish_reason":"length"}]}',
		'[DONE]'
	]);
	expect(es.some((e) => e.type === 'status')).toBe(true);
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('finish_reason content_filter: errore comprensibile + done(error)', () => {
	const es = run(['{"choices":[{"delta":{},"finish_reason":"content_filter"}]}', '[DONE]']);
	expect(es.find((e) => e.type === 'error')).toBeDefined();
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

test('errore in stream (nativo OpenAI-style) e riga sintetica del backend: entrambi capiti', () => {
	const nativo = run([
		'{"error":{"message":"Rate limit reached","type":"rate_limit_error","code":"rate_limit_exceeded"}}'
	]);
	expect(nativo.find((e) => e.type === 'error')).toMatchObject({
		message: 'Rate limit reached',
		code: 'rate_limit_exceeded'
	});
	expect(nativo.at(-1)).toMatchObject({ type: 'done', status: 'error' });

	const sintetico = run([
		'{"type":"error","error":{"type":"authentication_error","message":"chiave non valida"}}'
	]);
	expect(sintetico.find((e) => e.type === 'error')).toMatchObject({
		code: 'authentication_error'
	});
});

test('resilienza: non-JSON, chunk senza choices, forme ignote → nessun crash', () => {
	const es = run(['', 'event: x', '{"object":"chat.completion.chunk"}', '{"choices":[{']);
	expect(es).toHaveLength(0);
});

test('due turni sulla stessa sessione: blockId diversi per turno e id univoci', () => {
	const p = new ChatCompletionsSseParser('s');
	const first = SSE_TURN.flatMap((l) => p.push(l));
	const second = SSE_TURN.flatMap((l) => p.push(l));
	expect(texts(first)[0]?.blockId).not.toBe(texts(second)[0]?.blockId);
	const ids = [...first, ...second].map((e) => e.id);
	expect(new Set(ids).size).toBe(ids.length);
	expect(second.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('tool_calls: arguments a frammenti accumulati, tool_use emesso, done SOPPRESSO', () => {
	// Groq/OpenAI streaming: id+nome sul primo frammento, arguments spezzati.
	const es = run([
		'{"choices":[{"index":0,"delta":{"role":"assistant","content":null,"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"write_file","arguments":"{\\"path\\":\\"a."}}]},"finish_reason":null}]}',
		'{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"txt\\",\\"content\\":\\"x\\"}"}}]},"finish_reason":null}]}',
		'{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}',
		'{"choices":[],"usage":{"prompt_tokens":9,"completion_tokens":5}}',
		'[DONE]'
	]);
	const tu = es.find((e) => e.type === 'tool_use');
	expect(tu).toMatchObject({
		type: 'tool_use',
		toolUseId: 'call_1',
		toolName: 'write_file',
		input: { path: 'a.txt', content: 'x' }
	});
	// usage sì, ma NIENTE done: il turno continua nel loop agentico.
	expect(es.find((e) => e.type === 'usage')).toMatchObject({ inputTokens: 9, outputTokens: 5 });
	expect(es.some((e) => e.type === 'done')).toBe(false);
});

test('tool_calls in un colpo solo (Cerebras/GLM non spezzano gli arguments)', () => {
	const es = run([
		'{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c2","function":{"name":"bash","arguments":"{\\"command\\":\\"ls\\"}"}}]},"finish_reason":"tool_calls"}]}',
		'[DONE]'
	]);
	expect(es.find((e) => e.type === 'tool_use')).toMatchObject({
		toolUseId: 'c2',
		toolName: 'bash',
		input: { command: 'ls' }
	});
	expect(es.some((e) => e.type === 'done')).toBe(false);
});

// ── #354: il costo vero, dove il fornitore lo dice (OpenRouter: `usage.cost`, dollari). Gli altri compatibili non lo dicono:
//    niente costo, mai uno calcolato. ──
const conCosto = (cost: unknown) => [
	'{"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}',
	`{"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":6,"total_tokens":17,"cost":${JSON.stringify(cost)}}}`,
	'[DONE]'
];

test('#354 il costo in dollari che il fornitore dice arriva con l’uso della richiesta', () => {
	const u = run(conCosto(0.00123)).find((e) => e.type === 'usage');
	expect(u).toMatchObject({ inputTokens: 11, outputTokens: 6, costUsd: 0.00123 });
});

test('#354 senza `cost` (gli altri compatibili) l’uso non ha costo; un costo che non è un numero non si inventa', () => {
	expect('costUsd' in (run(SSE_TURN).find((e) => e.type === 'usage') ?? {})).toBe(false);
	for (const cattivo of ['0.5', null, -1, 'x']) {
		expect('costUsd' in (run(conCosto(cattivo)).find((e) => e.type === 'usage') ?? {})).toBe(false);
	}
});

test('#354 con gli strumenti il costo è quello di ogni giro, e non passa al giro dopo', () => {
	const p = new ChatCompletionsSseParser('cc-1');
	const giro1 = [
		'{"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"f","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}',
		'{"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2,"cost":0.01}}',
		'[DONE]'
	].flatMap((l) => p.push(l));
	const giro2 = conCosto(0.02).flatMap((l) => p.push(l));
	expect(giro1.find((e) => e.type === 'usage')).toMatchObject({ costUsd: 0.01 });
	expect(giro2.find((e) => e.type === 'usage')).toMatchObject({ costUsd: 0.02 });
});
