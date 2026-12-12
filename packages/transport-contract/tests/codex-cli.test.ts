import { test, expect } from 'vitest';
import { CodexCliParser, type AgentEvent } from '../src/index';

function run(lines: string[], provisional = 'prov-1'): AgentEvent[] {
	const p = new CodexCliParser(provisional, 't1');
	return lines.flatMap((l) => p.push(l));
}

// ── Righe REALI catturate da `codex exec --json` (codex-cli 0.144.1) contro il mock
//    Responses locale (probe 2026-07-11, scratchpad/codex-probe, ripetibile). ──
const REAL_THREAD = '{"type":"thread.started","thread_id":"019f5277-a599-7512-9bb4-808609af998a"}';
const REAL_WARNING_ITEM =
	'{"type":"item.completed","item":{"id":"item_0","type":"error","message":"Model metadata for `test-model` not found. Defaulting to fallback metadata; this can degrade performance and cause issues."}}';
const REAL_TURN_STARTED = '{"type":"turn.started"}';
const REAL_CMD_STARTED =
	'{"type":"item.started","item":{"id":"item_1","type":"command_execution","command":"/bin/bash -lc \'echo ciao-dal-mock\'","aggregated_output":"","exit_code":null,"status":"in_progress"}}';
const REAL_CMD_DONE =
	'{"type":"item.completed","item":{"id":"item_1","type":"command_execution","command":"/bin/bash -lc \'echo ciao-dal-mock\'","aggregated_output":"ciao-dal-mock\\n","exit_code":0,"status":"completed"}}';
const REAL_MSG =
	'{"type":"item.completed","item":{"id":"item_2","type":"agent_message","text":"Fatto: ho eseguito il comando."}}';
const REAL_TURN_DONE =
	'{"type":"turn.completed","usage":{"input_tokens":240,"cached_input_tokens":0,"output_tokens":22,"reasoning_output_tokens":0}}';
const REAL_RETRY =
	'{"type":"error","message":"Reconnecting... 2/5 (unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: wss://api.openai.com/v1/responses)"}';
const REAL_TURN_FAILED =
	'{"type":"turn.failed","error":{"message":"stream disconnected before completion: failed to parse ResponseCompleted: missing field `total_tokens`"}}';

test('turno REALE completo: thread id catturato, comando come tool, testo, usage e done', () => {
	const p = new CodexCliParser('prov-1', 't1');
	const events = [
		REAL_THREAD,
		REAL_WARNING_ITEM,
		REAL_TURN_STARTED,
		REAL_CMD_STARTED,
		REAL_CMD_DONE,
		REAL_MSG,
		REAL_TURN_DONE
	].flatMap((l) => p.push(l));

	// Il thread id di codex è catturato e TIMBRA tutti gli eventi (id vero, non provvisorio).
	expect(p.threadId()).toBe('019f5277-a599-7512-9bb4-808609af998a');
	expect(new Set(events.map((e) => e.sessionId))).toEqual(
		new Set(['019f5277-a599-7512-9bb4-808609af998a'])
	);

	expect(events.map((e) => e.type)).toEqual([
		'status', // item error = avviso (metadati): il turno prosegue, non è un errore
		'tool_use',
		'tool_result',
		'text',
		'usage',
		'done'
	]);
	const tu = events.find((e) => e.type === 'tool_use');
	expect(tu && tu.toolName).toBe('command_execution');
	expect(tu && String(tu.input)).toContain('echo ciao-dal-mock');
	const tr = events.find((e) => e.type === 'tool_result');
	expect(tr && tr.toolUseId).toBe(tu && tu.toolUseId); // started↔completed accoppiati
	expect(tr && tr.isError).toBe(false);
	expect(tr && String(tr.output)).toContain('ciao-dal-mock');
	const txt = events.find((e) => e.type === 'text');
	expect(txt && txt.text).toBe('Fatto: ho eseguito il comando.');
	const usage = events.find((e) => e.type === 'usage');
	expect(usage && usage.inputTokens).toBe(240);
	// #272: Codex non dice quanto è pieno il contesto → non lo si inventa (vedi il test sotto).
	expect(usage && usage.contextTokens).toBeUndefined();
	const done = events.at(-1);
	expect(done?.type === 'done' && done.status).toBe('ok');
	expect(p.isTurnDone()).toBe(true);
});

test('retry transitori (riga REALE) → status, non errore; turn.failed → errore + done error', () => {
	const events = run([REAL_THREAD, REAL_TURN_STARTED, REAL_RETRY, REAL_TURN_FAILED]);
	expect(events.map((e) => e.type)).toEqual(['status', 'error', 'done']);
	const status = events[0];
	expect(status?.type === 'status' && status.message).toContain('Reconnecting');
	const done = events.at(-1);
	expect(done?.type === 'done' && done.status).toBe('error');
});

test('prima del thread.started gli eventi portano l’id provvisorio; poi quello vero', () => {
	const p = new CodexCliParser('prov-9', 't1');
	// riga non-JSON prima del thread (diagnostica) → solo buffer
	expect(p.push('Reading prompt from stdin...')).toEqual([]);
	expect(p.plainOutput()).toContain('stdin');
	p.push(REAL_THREAD);
	const after = p.push(REAL_MSG);
	expect(after[0]?.sessionId).toBe('019f5277-a599-7512-9bb4-808609af998a');
});

test('evento sconosciuto → status generico (resilienza)', () => {
	const events = run(['{"type":"boh.nuovo"}']);
	expect(events[0]?.type).toBe('status');
});

/**
 * ⚠️ REGRESSIONE #272 (collaudo del 2026-07-16: «con Codex il contesto è calcolato male e la barra
 * non si vede»).
 *
 * Il fixture del turno reale qui sopra ha `cached_input_tokens: 0` — ed è per questo che il bug
 * gli è passato accanto: con la cache a zero, `input + cached` dà lo stesso numero di `input` e il
 * doppio conteggio è invisibile. Qui la cache è piena, come in una sessione vera dal secondo turno
 * in poi.
 *
 * Perché `cached_input_tokens` NON si somma: è un sottoinsieme di `input_tokens`. La prova è nel
 * sorgente di Codex, che per ottenere la parte non-cached fa `input_tokens - cached_input_tokens`
 * (`protocol.rs`, `TokenUsage::non_cached_input`).
 */
test('#272 i token in cache NON si sommano all’input: sono già dentro', () => {
	const p = new CodexCliParser('prov-1', 't1');
	const events = [
		REAL_THREAD,
		REAL_TURN_STARTED,
		'{"type":"turn.completed","usage":{"input_tokens":12000,"cached_input_tokens":9000,"output_tokens":300,"reasoning_output_tokens":0}}'
	].flatMap((l) => p.push(l));

	const usage = events.find((e) => e.type === 'usage');
	expect(usage, 'nessun evento usage').toBeDefined();
	expect(usage && usage.inputTokens, 'l’input è quello dichiarato, cache inclusa').toBe(12000);
	expect(usage && usage.outputTokens).toBe(300);
});

test('#272 il contesto non si inventa: Codex non lo dice, quindi il misuratore si nasconde', () => {
	const p = new CodexCliParser('prov-1', 't1');
	const events = [
		REAL_THREAD,
		REAL_TURN_STARTED,
		'{"type":"turn.completed","usage":{"input_tokens":12000,"cached_input_tokens":9000,"output_tokens":300,"reasoning_output_tokens":0}}'
	].flatMap((l) => p.push(l));

	const usage = events.find((e) => e.type === 'usage');
	// Il vecchio codice emetteva 21000 (12000+9000): un numero che non esiste da nessuna parte.
	expect(usage && usage.contextTokens, 'contesto inventato da un usage cumulativo').toBeUndefined();
	// E senza finestra non c'è percentuale da mostrare: `model_context_window` resta dentro Codex
	// (la notifica che lo porta non viene mai stampata in `--json`).
	expect(usage && usage.contextWindow).toBeUndefined();
});

test('#350 il modello cambiato alla ripresa: l’avviso di codex non è un errore, la risposta arriva', () => {
	// Righe VERE di codex-cli 0.166.0 (04/11/2026): `exec resume <id> -m gpt-6-luna` su una sessione di gpt-6.1-sol.
	const events = run([
		'{"type":"thread.started","thread_id":"01a1a6b1-1710-7093-b097-a96101d5debc"}',
		'{"type":"item.completed","item":{"id":"item_0","type":"error","message":"This session was recorded with model `gpt-6.1-sol` but is resuming with `gpt-6-luna`. Consider switching back to `gpt-6.1-sol` as it may affect Codex performance."}}',
		'{"type":"turn.started"}',
		'{"type":"item.completed","item":{"id":"item_1","type":"agent_message","text":"OK"}}',
		'{"type":"turn.completed","usage":{"input_tokens":60373,"cached_input_tokens":19328,"cache_write_input_tokens":0,"output_tokens":18,"reasoning_output_tokens":0}}'
	]);
	expect(events.some((e) => e.type === 'error')).toBe(false);
	expect(events.find((e) => e.type === 'status')).toMatchObject({
		message: expect.stringContaining('resuming with `gpt-6-luna`')
	});
	expect(events.find((e) => e.type === 'text')).toMatchObject({ text: 'OK' });
	expect(events.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});
