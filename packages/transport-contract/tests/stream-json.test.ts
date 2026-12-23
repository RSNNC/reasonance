import { test, expect } from 'vitest';
import { StreamJsonParser, type AgentEvent } from '../src/index';

/** Spinge tutte le righe nel parser e appiattisce gli eventi prodotti. */
function run(lines: string[], sessionId = 'sess-1'): AgentEvent[] {
	const p = new StreamJsonParser(sessionId);
	return lines.flatMap((l) => p.push(l));
}

// ── Righe REALI catturate da `claude … --output-format stream-json --verbose
//    --include-partial-messages --safe-mode --strict-mcp-config --tools ""` (prompt: conta 1-3). ──
const REAL_STREAMING: string[] = [
	'{"type":"system","subtype":"init","session_id":"16e025f8","model":"claude-opus-4-8[1m]"}',
	'{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1782739200}}',
	'{"type":"stream_event","event":{"type":"message_start","message":{"id":"msg_01Y4x3NQRgZsrhbUMNiK5gPs","type":"message","role":"assistant","content":[]}}}',
	'{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}}',
	'{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"U"}}}',
	'{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"no\\nDue\\nTre"}}}',
	'{"type":"stream_event","event":{"type":"content_block_stop","index":0}}',
	'{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}}',
	'{"type":"stream_event","event":{"type":"message_stop"}}',
	'{"type":"result","subtype":"success","is_error":false,"api_error_status":null,"usage":{"input_tokens":2,"output_tokens":12}}'
];

const texts = (es: AgentEvent[]) =>
	es.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text');

test('streaming reale: i text_delta si concatenano sullo stesso blockId e finiscono con done', () => {
	const es = run(REAL_STREAMING);
	const t = texts(es);
	// stesso blockId per tutti i delta del blocco (msgId#index).
	expect(new Set(t.map((e) => e.blockId)).size).toBe(1);
	expect(t[0]?.blockId).toBe('msg_01Y4x3NQRgZsrhbUMNiK5gPs#0');
	// il testo ricostruito = la risposta reale.
	expect(t.map((e) => e.text).join('')).toBe('Uno\nDue\nTre');
	// i delta sono done:false, la chiusura del blocco è un done:true.
	expect(t.at(-1)?.done).toBe(true);
	expect(t.slice(0, -1).every((e) => e.done === false)).toBe(true);
	// ruolo assistant.
	expect(t.every((e) => e.role === 'assistant')).toBe(true);
});

test('streaming reale: termina con usage + done(ok), e gli eventi portano il sessionId', () => {
	const es = run(REAL_STREAMING);
	const usage = es.find((e) => e.type === 'usage');
	expect(usage).toMatchObject({ type: 'usage', inputTokens: 2, outputTokens: 12 });
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
	expect(es.every((e) => e.sessionId === 'sess-1')).toBe(true);
});

test('#61 result: contesto pieno = input+cache, finestra dal modelUsage (gratis)', () => {
	// Riga result REALE (catturata dal vivo): la somma coincide col totalTokens di get_context_usage.
	const line =
		'{"type":"result","subtype":"success","is_error":false,' +
		'"usage":{"input_tokens":5973,"output_tokens":4,"cache_read_input_tokens":15084,"cache_creation_input_tokens":2030},' +
		'"modelUsage":{"claude-opus-4-8[1m]":{"contextWindow":1000000}}}';
	const usage = run([line]).find((e) => e.type === 'usage');
	expect(usage).toMatchObject({
		type: 'usage',
		inputTokens: 5973,
		outputTokens: 4,
		contextTokens: 5973 + 15084 + 2030, // 23087, non i soli 5973 di input
		contextWindow: 1000000
	});
});

test('#61 result senza cache/modelUsage: nessuna finestra, contesto = solo input', () => {
	const usage = run(REAL_STREAMING).find((e) => e.type === 'usage');
	// input_tokens 2, niente cache/modelUsage → contextWindow assente.
	expect(usage).toMatchObject({ type: 'usage', contextTokens: 2 });
	expect((usage as { contextWindow?: number }).contextWindow).toBeUndefined();
});

test('contesto in un turno AGENTICO: l’ultima chiamata, NON la somma del result', () => {
	// Numeri REALI misurati con la CLI (3 tool call): il `result` riporta l'usage CUMULATIVO su
	// tutte le chiamate API del turno (cache_read 15171+23349+23593 = 62113), mentre il contesto
	// occupato è il prompt dell'ULTIMA chiamata (24721). Sommare il result gonfiava di 2.9×.
	const es = run([
		'{"type":"assistant","message":{"id":"m1","content":[],"usage":{"input_tokens":2,"cache_read_input_tokens":15171,"cache_creation_input_tokens":8178}}}',
		'{"type":"assistant","message":{"id":"m2","content":[],"usage":{"input_tokens":2,"cache_read_input_tokens":23349,"cache_creation_input_tokens":244}}}',
		'{"type":"assistant","message":{"id":"m3","content":[],"usage":{"input_tokens":2,"cache_read_input_tokens":23593,"cache_creation_input_tokens":1126}}}',
		'{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":6,"output_tokens":368,"cache_read_input_tokens":62113,"cache_creation_input_tokens":9548},"modelUsage":{"claude-opus-4-8[1m]":{"contextWindow":1000000}}}'
	]);
	const usage = es.find((e) => e.type === 'usage');
	expect(usage).toMatchObject({
		type: 'usage',
		contextTokens: 2 + 23593 + 1126, // 24721 = ULTIMA chiamata (contesto reale)
		contextWindow: 1000000,
		outputTokens: 368 // il consumo del TURNO resta cumulativo: è giusto così
	});
	// la vecchia formula (somma del result) avrebbe dato 71667: 2.9× di troppo
	expect((usage as { contextTokens?: number }).contextTokens).not.toBe(6 + 62113 + 9548);
});

test('#61 compact_boundary → status «Contesto compattato.»', () => {
	const es = run(['{"type":"system","subtype":"compact_boundary"}']);
	expect(es).toHaveLength(1);
	expect(es[0]).toMatchObject({ type: 'status', message: 'Contesto compattato.' });
});

test('rate_limit "allowed" è rumore → nessun evento; message_delta/stop ignorati', () => {
	const es = run(REAL_STREAMING);
	expect(es.some((e) => e.type === 'status')).toBe(false);
});

test('rate_limit reale rate_limited → un evento status', () => {
	const es = run(['{"type":"rate_limit_event","rate_limit_info":{"status":"rate_limited"}}']);
	expect(es).toHaveLength(1);
	expect(es[0]).toMatchObject({ type: 'status' });
});

// ── #354: il `rate_limit_event` com'è davvero (Claude Code 2.1.355, verificato il 23/12/2026 con un abbonamento; i valori qui sono
//    finti, la forma no): chiavi in camelCase, `unifiedWindows` è una mappa, `utilization` una frazione 0-1, `resetsAt` in secondi. ──
const limiteVero = (finestre: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
	JSON.stringify({
		type: 'rate_limit_event',
		rate_limit_info: {
			status: 'allowed',
			resetsAt: 1798081200,
			rateLimitType: 'seven_day',
			overageStatus: 'rejected',
			overageDisabledReason: 'out_of_credits',
			isUsingOverage: false,
			unifiedWindows: finestre,
			usageScopes: {
				others: { 'scope-0': { utilization: 0, resets_at: 1798081200, at_limit: false } }
			},
			...extra
		},
		uuid: 'u-1',
		session_id: 's-1',
		written_at: '2026-12-23T00:18:20.171Z'
	});
const limiti = (es: AgentEvent[]) =>
	es.filter((e): e is Extract<AgentEvent, { type: 'rate_limits' }> => e.type === 'rate_limits');

test('#354 rate_limit_event vero: la finestra settimanale arriva con quanto è usato, l’ora del rinnovo in secondi e lo stato', () => {
	const es = run([
		limiteVero({ seven_day: { utilization: 0.03, resetsAt: 1798081200, status: 'allowed' } })
	]);
	expect(limiti(es)).toEqual([
		expect.objectContaining({
			type: 'rate_limits',
			complete: false,
			windows: [{ kind: 'seven_day', usedPercent: 3, resetsAt: 1798081200, status: 'allowed' }]
		})
	]);
	// «allowed» non è una notizia da dire: nessuno stato
	expect(es.some((e) => e.type === 'status')).toBe(false);
});

test('#354 le finestre sono una mappa: due finestre arrivano tutte e due, ciascuna col suo stato', () => {
	const es = run([
		limiteVero(
			{
				seven_day: { utilization: 0.52, resetsAt: 1798081200, status: 'allowed' },
				five_hour: { utilization: 0.82, resetsAt: 1797990000, status: 'allowed_warning' }
			},
			{ status: 'allowed_warning', rateLimitType: 'five_hour' }
		)
	]);
	const [e] = limiti(es);
	expect(e!.windows.map((w) => [w.kind, w.usedPercent, w.status])).toEqual([
		['seven_day', 52, 'allowed'],
		['five_hour', 82, 'allowed_warning']
	]);
	// uno stato che non è «allowed» si dice anche come stato di sempre (il registro)
	expect(es.filter((x) => x.type === 'status')).toHaveLength(1);
});

test('#354 il limite raggiunto: rejected, e la finestra dice quando torna', () => {
	const es = run([
		limiteVero(
			{ five_hour: { utilization: 1, resetsAt: 1797990000, status: 'rejected' } },
			{ status: 'rejected', rateLimitType: 'five_hour' }
		)
	]);
	expect(limiti(es)[0]!.windows).toEqual([
		{ kind: 'five_hour', usedPercent: 100, resetsAt: 1797990000, status: 'rejected' }
	]);
});

test('#354 vicino al limite senza un numero (allowed_warning senza utilization): la finestra c’è, senza percentuale', () => {
	const es = run([
		limiteVero(
			{ seven_day: { resetsAt: 1798081200, status: 'allowed_warning' } },
			{ status: 'allowed_warning' }
		)
	]);
	const w = limiti(es)[0]!.windows[0]!;
	expect(w).toEqual({ kind: 'seven_day', resetsAt: 1798081200, status: 'allowed_warning' });
	expect('usedPercent' in w).toBe(false);
});

test('#354 un’utilizzazione fuori scala non esce dalla scala (0-100) e una finestra vuota non dice niente', () => {
	const es = run([
		limiteVero({ seven_day: { utilization: 1.4, resetsAt: 1798081200 }, vuota: {}, nulla: null })
	]);
	expect(limiti(es)[0]!.windows).toEqual([
		{ kind: 'seven_day', usedPercent: 100, resetsAt: 1798081200 }
	]);
});

test('#354 senza la mappa (una CLI più vecchia) la finestra del livello alto: vicino, raggiunto, e anche `allowed` (toglie quella di prima)', () => {
	const vecchia = (info: Record<string, unknown>) =>
		JSON.stringify({ type: 'rate_limit_event', rate_limit_info: info });
	// `allowed` si dice: nell'app una finestra senza cifre non si mostra, ma sostituisce quella «vicina» o «finita» di prima. Senza, «resta
	// poco» non si toglieva più (e senza `resetsAt` mai)
	expect(
		limiti(
			run([vecchia({ status: 'allowed', resetsAt: 1798081200, rateLimitType: 'five_hour' })])
		)[0]!.windows
	).toEqual([{ kind: 'five_hour', status: 'allowed', resetsAt: 1798081200 }]);
	expect(
		limiti(run([vecchia({ status: 'allowed', rateLimitType: 'seven_day' })]))[0]!.windows
	).toEqual([{ kind: 'seven_day', status: 'allowed' }]);
	// senza il tipo non si sa di quale finestra si parla: niente, nemmeno con `allowed`
	expect(limiti(run([vecchia({ status: 'allowed', resetsAt: 1798081200 })]))).toEqual([]);
	expect(
		limiti(
			run([vecchia({ status: 'rejected', resetsAt: 1798081200, rateLimitType: 'five_hour' })])
		)[0]!.windows
	).toEqual([{ kind: 'five_hour', status: 'rejected', resetsAt: 1798081200 }]);
	// senza nemmeno il tipo non si sa di quale finestra si parla: niente
	expect(limiti(run([vecchia({ status: 'rejected', resetsAt: 1798081200 })]))).toEqual([]);
});

test('tool_use via delta: input_json_delta accumulato e parsato a content_block_stop', () => {
	const es = run([
		'{"type":"stream_event","event":{"type":"message_start","message":{"id":"m1","content":[]}}}',
		'{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_9","name":"Read"}}}',
		'{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":"}}}',
		'{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"\\"README.md\\"}"}}}',
		'{"type":"stream_event","event":{"type":"content_block_stop","index":0}}'
	]);
	expect(es).toHaveLength(1);
	expect(es[0]).toMatchObject({
		type: 'tool_use',
		toolUseId: 'toolu_9',
		toolName: 'Read',
		input: { path: 'README.md' }
	});
});

test('FALLBACK blocco-livello: senza delta, l’`assistant` produce gli eventi; tool_result da user', () => {
	const es = run([
		'{"type":"assistant","message":{"id":"m2","content":[{"type":"text","text":"Ecco la risposta."}]}}',
		'{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_9","content":"# Progetto","is_error":false}]}}',
		'{"type":"result","subtype":"success","is_error":false,"usage":{"input_tokens":5,"output_tokens":7}}'
	]);
	expect(es.find((e) => e.type === 'text')).toMatchObject({
		text: 'Ecco la risposta.',
		done: true
	});
	expect(es.find((e) => e.type === 'tool_result')).toMatchObject({
		type: 'tool_result',
		toolUseId: 'toolu_9',
		isError: false
	});
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
});

test('niente doppioni: se i delta hanno già streammato un messaggio, l’`assistant` con lo stesso id è ignorato', () => {
	const es = run([
		'{"type":"stream_event","event":{"type":"message_start","message":{"id":"dup","content":[]}}}',
		'{"type":"stream_event","event":{"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}}',
		'{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ciao"}}}',
		'{"type":"stream_event","event":{"type":"content_block_stop","index":0}}',
		'{"type":"assistant","message":{"id":"dup","content":[{"type":"text","text":"ciao"}]}}'
	]);
	// "ciao" (delta) + done; l'assistant duplicato NON aggiunge un secondo testo "ciao".
	expect(texts(es).filter((e) => e.text === 'ciao')).toHaveLength(1);
});

test('errore: result is_error → error + done(error) con il codice HTTP', () => {
	const es = run([
		'{"type":"result","subtype":"rate_limit","is_error":true,"api_error_status":429,"usage":{}}'
	]);
	expect(es.find((e) => e.type === 'error')).toMatchObject({ message: 'rate_limit', code: '429' });
	expect(es.at(-1)).toMatchObject({ type: 'done', status: 'error' });
});

test('resilienza: righe non-JSON, evento sconosciuto e delta orfano non lanciano e non emettono', () => {
	expect(run(['non una riga json', '', '   ', '[]', '{"type":"misterioso","x":1}'])).toEqual([]);
	// content_block_delta senza un block aperto → ignorato.
	expect(
		run([
			'{"type":"stream_event","event":{"type":"content_block_delta","index":3,"delta":{"type":"text_delta","text":"x"}}}'
		])
	).toEqual([]);
});

// ── #209 fetta 2: Qwen Code parla lo STESSO stream-json di claude — righe REALI
//    catturate da `qwen 0.19.9 --input-format stream-json -o stream-json --yolo`
//    contro un mock OpenAI locale (probe 2026-07-11, ripetibile senza account).
//    Il parser è UNO: questo blocco inchioda il riuso. ──

const QWEN_REAL: string[] = [
	'{"type":"system","subtype":"init","uuid":"ef40359d","session_id":"ef40359d-f2a8-41c8-b458-343d6ed7e94d","cwd":"/tmp/qwen-probe","tools":["list_directory","read_file","run_shell_command"],"mcp_servers":[],"model":"test-model","permission_mode":"yolo","qwen_code_version":"0.19.9"}',
	'{"type":"assistant","uuid":"537ed307","session_id":"ef40359d-f2a8-41c8-b458-343d6ed7e94d","parent_tool_use_id":null,"message":{"id":"537ed307","type":"message","role":"assistant","model":"test-model","content":[{"type":"tool_use","id":"call_mock_1","name":"list_directory","input":{"path":"/tmp/qwen-probe"}}],"stop_reason":"tool_use","usage":{"input_tokens":0,"output_tokens":0}}}',
	'{"type":"user","uuid":"d2836784","session_id":"ef40359d-f2a8-41c8-b458-343d6ed7e94d","parent_tool_use_id":null,"message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"call_mock_1","is_error":false,"content":"Listed 4 item(s)"}]}}',
	'{"type":"assistant","uuid":"354a4588","session_id":"ef40359d-f2a8-41c8-b458-343d6ed7e94d","parent_tool_use_id":null,"message":{"id":"354a4588","type":"message","role":"assistant","model":"test-model","content":[{"type":"text","text":"Ecco fatto: ho letto la cartella."}],"stop_reason":null,"usage":{"input_tokens":0,"output_tokens":0}}}',
	'{"type":"result","subtype":"success","uuid":"d24281af","session_id":"ef40359d-f2a8-41c8-b458-343d6ed7e94d","is_error":false,"duration_ms":240,"duration_api_ms":104,"num_turns":2,"result":"Ecco fatto: ho letto la cartella.","usage":{"input_tokens":120,"output_tokens":18,"cache_read_input_tokens":30},"permission_denials":[]}'
];

test('#209 Qwen (righe reali): turno agentico completo col parser CONDIVISO di claude', () => {
	const events = run(QWEN_REAL, 'q-sess');
	expect(events.map((e) => e.type)).toEqual([
		'model',
		'tool_use',
		'tool_result',
		'text',
		'usage',
		'done'
	]);
	// anche Qwen dice il suo modello in `system/init` (#350)
	expect(events[0]).toMatchObject({ type: 'model', model: 'test-model' });
	const tu = events.find((e) => e.type === 'tool_use');
	expect(tu && tu.toolName).toBe('list_directory');
	expect(tu && tu.toolUseId).toBe('call_mock_1');
	const tr = events.find((e) => e.type === 'tool_result');
	expect(tr && tr.toolUseId).toBe('call_mock_1');
	expect(tr && tr.isError).toBe(false);
	const txt = events.find((e) => e.type === 'text');
	expect(txt && txt.text).toBe('Ecco fatto: ho letto la cartella.');
	const usage = events.find((e) => e.type === 'usage');
	expect(usage && usage.inputTokens).toBe(120);
	expect(usage && usage.contextTokens).toBe(150); // input + cache letta (regola claude, vale pure qui)
	expect(events.at(-1)?.type === 'done' && events.at(-1)).toMatchObject({ status: 'ok' });
});

test('#209 Qwen (riga reale): errore auth nel result → messaggio UTILE da error.message', () => {
	// Riga REALE emessa da qwen 0.19.9 senza credenziali (probe 2026-07-11).
	const events = run([
		'{"type":"result","subtype":"error_during_execution","uuid":"bb60333f","session_id":"0576cb5d","is_error":true,"duration_ms":0,"duration_api_ms":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0},"permission_denials":[],"error":{"message":"No auth type is selected. Please configure an auth type (e.g. via settings or `--auth-type`) before running in non-interactive mode."}}'
	]);
	const err = events.find((e) => e.type === 'error');
	expect(err && err.message).toContain('No auth type is selected');
	expect(err && err.message).not.toBe('error_during_execution');
	expect(events.at(-1)?.type === 'done' && events.at(-1)).toMatchObject({ status: 'error' });
});

test('#350 il modello del turno si legge da system/init', () => {
	const events = run([
		'{"type":"system","subtype":"init","session_id":"s1","model":"claude-sonnet-5-5","tools":[]}'
	]);
	expect(events).toEqual([
		expect.objectContaining({ type: 'model', model: 'claude-sonnet-5-5', sessionId: 'sess-1' })
	]);
	// senza modello, o vuoto, non si inventa niente
	expect(run(['{"type":"system","subtype":"init","session_id":"s1"}'])).toEqual([]);
	expect(run(['{"type":"system","subtype":"init","session_id":"s1","model":""}'])).toEqual([]);
});

test('#350 il cambio di modello rifiutato diventa un errore detto a parole', () => {
	// Riga REALE di claude 2.1.318 (04/11/2026) a un `set_model` con un nome che non esiste.
	const events = run([
		'{"type":"control_response","response":{"subtype":"error","request_id":"req-model-3","error":"Model \'x\' not found","error_code":"not_found","model":"claude-opus-5-5"}}'
	]);
	expect(events).toHaveLength(1);
	expect(events[0]?.type).toBe('error');
	expect(events[0]?.type === 'error' && events[0].message).toContain(
		'risponde ancora quello di prima'
	);
	expect(events[0]?.type === 'error' && events[0].message).toContain("Model 'x' not found");
	// le altre risposte di controllo restano mute: l'interruzione riuscita, il cambio riuscito, altri errori
	expect(
		run([
			'{"type":"control_response","response":{"subtype":"success","request_id":"req-model-4","response":{"model":"claude-sonnet-5-5"}}}',
			'{"type":"control_response","response":{"subtype":"success","request_id":"req-interrupt-1"}}',
			'{"type":"control_response","response":{"subtype":"error","request_id":"req-interrupt-2","error":"no turn"}}'
		])
	).toEqual([]);
});
