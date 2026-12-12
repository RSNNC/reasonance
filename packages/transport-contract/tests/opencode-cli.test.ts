import { test, expect } from 'vitest';
import { OpencodeCliParser } from '../src/index';

// ── Righe REALI catturate da `opencode run --format json -m mock/test-model` su
//    opencode 1.17.13 (probe 2026-07-11 col mock chat-completions locale). ──
const REAL_STEP_START =
	'{"type":"step_start","timestamp":1783797296170,"sessionID":"ses_0ad65573fffeAXG7RFbTBLTGM8","part":{"id":"prt_f529aac14001giigHl5Ok5KiET","messageID":"msg_f529aa9e4001DTy7FErQsLVxbe","sessionID":"ses_0ad65573fffeAXG7RFbTBLTGM8","type":"step-start"}}';
const REAL_TEXT =
	'{"type":"text","timestamp":1783797296170,"sessionID":"ses_0ad65573fffeAXG7RFbTBLTGM8","part":{"id":"prt_f529aac17001QbgaHzHa6JmhDo","messageID":"msg_f529aa9e4001DTy7FErQsLVxbe","sessionID":"ses_0ad65573fffeAXG7RFbTBLTGM8","type":"text","text":"Ciao! Sono il mock.","time":{"start":1783797296151,"end":1783797296154}}}';
const REAL_STEP_FINISH =
	'{"type":"step_finish","timestamp":1783797296170,"sessionID":"ses_0ad65573fffeAXG7RFbTBLTGM8","part":{"id":"prt_f529aac1e001dYf1ybI3sw8eEU","reason":"stop","messageID":"msg_f529aa9e4001DTy7FErQsLVxbe","sessionID":"ses_0ad65573fffeAXG7RFbTBLTGM8","type":"step-finish","tokens":{"input":120,"output":15,"reasoning":0,"cache":{"write":0,"read":30}},"cost":0.0021}}';

// Da schema documentato (cheatsheet; tool events non catturati di prima mano nel
// sandbox — CANARINO: confermare al collaudo reale).
const DOC_TOOL_RUNNING =
	'{"type":"tool_use","sessionID":"ses_0ad65573fffeAXG7RFbTBLTGM8","part":{"id":"prt_tool1","type":"tool","tool":"bash","state":{"status":"running","input":{"command":"echo ciao"}}}}';
const DOC_TOOL_DONE =
	'{"type":"tool_use","sessionID":"ses_0ad65573fffeAXG7RFbTBLTGM8","part":{"id":"prt_tool1","type":"tool","tool":"bash","state":{"status":"completed","input":{"command":"echo ciao"},"output":"ciao\\n"}}}';
const DOC_STEP_TOOLCALLS =
	'{"type":"step_finish","sessionID":"ses_0ad65573fffeAXG7RFbTBLTGM8","part":{"reason":"tool-calls","type":"step-finish","tokens":{"input":100,"output":5,"cache":{"read":0,"write":0}}}}';

test('turno REALE: session id ses_… catturato, testo, usage (input+cache) e done', () => {
	const p = new OpencodeCliParser('prov-1', 't1');
	const events = [REAL_STEP_START, REAL_TEXT, REAL_STEP_FINISH].flatMap((l) => p.push(l));

	expect(p.threadId()).toBe('ses_0ad65573fffeAXG7RFbTBLTGM8');
	expect(new Set(events.map((e) => e.sessionId))).toEqual(
		new Set(['ses_0ad65573fffeAXG7RFbTBLTGM8'])
	);
	expect(events.map((e) => e.type)).toEqual(['text', 'text', 'usage', 'done']);
	const [chunk, close] = events;
	expect(chunk?.type === 'text' && chunk.text).toBe('Ciao! Sono il mock.');
	expect(close?.type === 'text' && close.done).toBe(true);
	expect(chunk?.type === 'text' && close?.type === 'text' && chunk.blockId).toBe(
		close?.type === 'text' ? close.blockId : ''
	);
	const usage = events.find((e) => e.type === 'usage');
	expect(usage && usage.inputTokens).toBe(120);
	expect(usage && usage.contextTokens).toBe(150); // input + cache letta+scritta
	expect(events.at(-1)?.type === 'done' && events.at(-1)).toMatchObject({ status: 'ok' });
	expect(p.isTurnDone()).toBe(true);
});

test('testo CUMULATIVO sullo stesso part → si emette solo il suffisso, stesso blocco', () => {
	const p = new OpencodeCliParser('prov-1');
	const mk = (text: string) =>
		`{"type":"text","sessionID":"ses_X","part":{"id":"prt_1","type":"text","text":${JSON.stringify(text)}}}`;
	const a = p.push(mk('Ciao'));
	const b = p.push(mk('Ciao mondo'));
	expect(a[0]?.type === 'text' && a[0].text).toBe('Ciao');
	expect(b[0]?.type === 'text' && b[0].text).toBe(' mondo');
	expect(a[0]?.type === 'text' && b[0]?.type === 'text' && a[0].blockId === b[0].blockId).toBe(
		true
	);
});

test('tool (schema documentato): running→tool_use una volta, completed→tool_result accoppiato', () => {
	const p = new OpencodeCliParser('prov-1', 't1');
	const events = [DOC_TOOL_RUNNING, DOC_TOOL_DONE, DOC_STEP_TOOLCALLS].flatMap((l) => p.push(l));
	expect(events.map((e) => e.type)).toEqual(['tool_use', 'tool_result']); // tool-calls NON chiude il turno
	const tu = events[0];
	const tr = events[1];
	expect(tu?.type === 'tool_use' && tu.toolName).toBe('bash');
	expect(
		tu?.type === 'tool_use' && tr?.type === 'tool_result' && tu.toolUseId === tr.toolUseId
	).toBe(true);
	expect(tr?.type === 'tool_result' && String(tr.output)).toContain('ciao');
	expect(p.isTurnDone()).toBe(false);
});

test('righe non-JSON → plainOutput; evento sconosciuto → status (resilienza)', () => {
	const p = new OpencodeCliParser('prov-1');
	expect(p.push('warning qualunque della CLI')).toEqual([]);
	expect(p.plainOutput()).toContain('warning');
	const unknown = p.push('{"type":"boh"}');
	expect(unknown[0]?.type).toBe('status');
});
