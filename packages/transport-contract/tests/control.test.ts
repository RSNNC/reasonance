import { test, expect } from 'vitest';
import { parseControlLine, type AgentEvent } from '../src/index';

let seq = 0;
const nextId = () => `sess-ctrl-${++seq}`;
const parse = (line: string): AgentEvent[] | null => parseControlLine(line, 'sess', nextId);

test('tool_result: envelope __reasonance → evento tool_result tipizzato', () => {
	const out = parse(
		'{"__reasonance":"tool_result","toolUseId":"tu_1","output":"scritto nota.txt","isError":false}'
	);
	expect(out).toEqual([
		{
			type: 'tool_result',
			id: expect.any(String),
			sessionId: 'sess',
			toolUseId: 'tu_1',
			output: 'scritto nota.txt',
			isError: false
		}
	]);
});

test('status e done di controllo diventano gli eventi giusti', () => {
	expect(parse('{"__reasonance":"status","message":"mi fermo"}')).toMatchObject([
		{ type: 'status', message: 'mi fermo' }
	]);
	expect(parse('{"__reasonance":"done","status":"ok"}')).toMatchObject([
		{ type: 'done', status: 'ok' }
	]);
	// status non ammessi ricadono su 'ok' (mai un done senza status valido).
	expect(parse('{"__reasonance":"done","status":"boh"}')).toMatchObject([
		{ type: 'done', status: 'ok' }
	]);
});

test('#61 context_window: envelope → usage con la finestra (token a 0, non tocca l’usato)', () => {
	expect(parse('{"__reasonance":"context_window","contextWindow":1000000}')).toMatchObject([
		{ type: 'usage', contextWindow: 1_000_000, inputTokens: 0, outputTokens: 0 }
	]);
	// Finestra assente o 0 → nessun evento (non alteriamo l'indicatore).
	expect(parse('{"__reasonance":"context_window"}')).toBeNull();
	expect(parse('{"__reasonance":"context_window","contextWindow":0}')).toBeNull();
});

test('righe NON di controllo → null (proseguono verso il parser del provider)', () => {
	// SSE reale del provider: nessun __reasonance.
	expect(parse('{"type":"message_stop"}')).toBeNull();
	// Envelope sconosciuto → null (ignorato).
	expect(parse('{"__reasonance":"boh"}')).toBeNull();
	// Non-JSON e vuoto → null, mai un'eccezione.
	expect(parse('non-json')).toBeNull();
	expect(parse('')).toBeNull();
	expect(parse('[1,2,3]')).toBeNull();
});
