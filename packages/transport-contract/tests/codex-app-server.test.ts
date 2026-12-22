import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CodexCliParser, type AgentEvent } from '../src/index';

// #421 — le notifiche di `codex app-server` lette dallo stesso lettore di `codex exec --json`. Le righe NON sono inventate:
// sono le trascrizioni vere di Codex 0.179.0 col finto modello, in una casa di prova
// (`apps/desktop/e2e-tauri/strumenti/registra-codex-app-server.mjs`). Ogni turno ha il suo lettore, come nell'adapter
// (`CapturedIdCliAdapter`: un parser per `send`), e riceve ciò che il lato Rust inoltra: le righe che arrivano da Codex.

interface Riga {
	dir: '>' | '<';
	msg: Record<string, unknown> & { method?: string; params?: Record<string, unknown> };
}

const FIXTURE = resolve(import.meta.dirname, 'fixtures/codex-app-server');
const leggi = (nome: string): Riga[] =>
	readFileSync(resolve(FIXTURE, nome), 'utf8')
		.split('\n')
		.filter((r) => r.trim())
		.map((r) => JSON.parse(r) as Riga);

/** I turni della trascrizione: per ogni `turn/start` mandato, il suo testo e le righe arrivate fino al prossimo. */
function turni(righe: Riga[]): { testo: string; righe: string[] }[] {
	const out: { testo: string; righe: string[] }[] = [];
	let dentro = false;
	for (const r of righe) {
		if (r.dir === '>' && r.msg.method === 'turn/start') {
			const input = (r.msg.params?.input as { text?: string }[] | undefined) ?? [];
			out.push({ testo: input[0]?.text ?? '', righe: [] });
			dentro = true;
		} else if (
			r.dir === '>' &&
			r.msg.method !== 'turn/steer' &&
			r.msg.method !== 'turn/interrupt'
		) {
			// un'altra richiesta (i limiti, la copia del thread): ciò che arriva dopo non è del turno
			dentro = false;
		} else if (r.dir === '<' && dentro && r.msg.method) {
			// il lato Rust inoltra notifiche e richieste del server, non le risposte alle sue richieste
			out.at(-1)!.righe.push(JSON.stringify(r.msg));
		}
	}
	return out;
}

function leggiTurno(righe: string[], provvisorio: string, n: number): AgentEvent[] {
	const p = new CodexCliParser(provvisorio, `t${n}`);
	return righe.flatMap((r) => p.push(r));
}

const testoDi = (ev: AgentEvent[]) =>
	ev
		.filter((e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text')
		.map((e) => e.text)
		.join('');

const conversazione = leggi('conversazione.jsonl');
const THREAD = (
	conversazione.find((r) => r.msg.method === 'thread/started')!.msg.params!.thread as { id: string }
).id;
const perTesto = (t: string) => {
	const i = turni(conversazione).findIndex((x) => x.testo === t);
	return leggiTurno(turni(conversazione)[i]!.righe, i === 0 ? 'provvisorio' : THREAD, i + 1);
};

describe('codex app-server: la conversazione vera', () => {
	test('il primo turno: l’id della sessione è il thread, il testo arriva a pezzi e si chiude, poi la fine', () => {
		const ev = perTesto('ciao');
		const p = new CodexCliParser('provvisorio', 't1');
		turni(conversazione)[0]!.righe.forEach((r) => p.push(r));
		expect(p.threadId()).toBe(THREAD);
		expect(p.isTurnDone()).toBe(true);
		expect(new Set(ev.map((e) => e.sessionId))).toEqual(new Set([THREAD]));
		const testi = ev.filter((e) => e.type === 'text') as Extract<AgentEvent, { type: 'text' }>[];
		expect(testi.some((t) => !t.done && t.text === 'ok')).toBe(true);
		expect(testi.at(-1)).toMatchObject({ done: true, text: '' });
		expect(new Set(testi.map((t) => t.blockId)).size).toBe(1);
		expect(testoDi(ev)).toBe('ok');
		const fine = ev.filter((e) => e.type === 'done');
		expect(fine).toHaveLength(1);
		expect(fine[0]).toMatchObject({ status: 'ok' });
		expect(ev.some((e) => e.type === 'error')).toBe(false);
	});

	test('gli strumenti hanno i nomi e gli input di `exec`: il file scritto e il comando, col suo risultato', () => {
		const ev = perTesto('PROVA-AZIONI');
		const usi = ev.filter((e) => e.type === 'tool_use') as Extract<
			AgentEvent,
			{ type: 'tool_use' }
		>[];
		expect(usi.map((u) => u.toolName)).toEqual(['file_change', 'command_execution']);
		expect(JSON.stringify(usi[0]!.input)).toContain('nota.txt');
		expect(usi[1]!.input).toBe("/bin/bash -lc 'echo ciao'");
		const risultati = ev.filter((e) => e.type === 'tool_result') as Extract<
			AgentEvent,
			{ type: 'tool_result' }
		>[];
		expect(risultati.map((r) => r.toolUseId)).toEqual(usi.map((u) => u.toolUseId));
		expect(risultati[1]).toMatchObject({ output: 'ciao\n', isError: false });
		expect(testoDi(ev)).toBe('ok');
	});

	test('il ragionamento è un blocco di pensiero, separato dal testo', () => {
		const ev = perTesto('PROVA-RAGIONA');
		const pensiero = ev
			.filter((e) => e.type === 'thinking')
			.map((e) => (e as Extract<AgentEvent, { type: 'thinking' }>).text)
			.join('');
		expect(pensiero).toContain('SPIA-PENSIERO');
		expect(testoDi(ev)).toBe('ok');
		expect(testoDi(ev)).not.toContain('SPIA-PENSIERO');
	});

	test('lo strumento MCP dell’anteprima: il nome dello strumento e il risultato del server', () => {
		const ev = perTesto('PROVA-STRUMENTO');
		const uso = ev.find((e) => e.type === 'tool_use') as Extract<AgentEvent, { type: 'tool_use' }>;
		expect(uso.toolName).toBe('mcp_tool_call');
		expect(uso.input).toMatchObject({ server: 'reasonance_browser', tool: 'browser_snapshot' });
		const r = ev.find((e) => e.type === 'tool_result') as Extract<
			AgentEvent,
			{ type: 'tool_result' }
		>;
		expect(JSON.stringify(r.output)).toContain('The page says: Hello.');
		expect(r.isError).toBe(false);
	});

	test('la ricerca sul web porta la sua domanda', () => {
		const ev = perTesto('PROVA-CERCA');
		const uso = ev.find((e) => e.type === 'tool_use') as Extract<AgentEvent, { type: 'tool_use' }>;
		expect(uso.toolName).toBe('web_search');
		expect(uso.input).toMatchObject({ query: 'orari biblioteca' });
	});

	test('«Ferma»: il turno finisce cancellato, senza errori', () => {
		const ev = perTesto('PROVA-LENTO 20');
		expect(ev.filter((e) => e.type === 'done')).toEqual([
			expect.objectContaining({ status: 'cancelled' })
		]);
		expect(ev.some((e) => e.type === 'error')).toBe(false);
	});

	test('dopo «Ferma» lo stesso thread risponde ancora', () => {
		const ev = perTesto('dopo il ferma');
		expect(testoDi(ev)).toBe('ok');
		expect(ev.at(-1)).toMatchObject({ type: 'done', status: 'ok', sessionId: THREAD });
	});

	test('i dati nuovi (#354): consumo del thread e limiti, come eventi loro; `usage` a fine turno è il totale, come con exec', () => {
		const ev = perTesto('PROVA-AZIONI');
		const consumi = ev.filter((e) => e.type === 'token_usage') as Extract<
			AgentEvent,
			{ type: 'token_usage' }
		>[];
		expect(consumi.length).toBeGreaterThan(0);
		const ultimo = consumi.at(-1)!;
		expect(ultimo.total.inputTokens).toBeGreaterThan(ultimo.last.inputTokens);
		expect(ultimo.last).toMatchObject({ inputTokens: 10, outputTokens: 1 });
		expect(ev.some((e) => e.type === 'rate_limits')).toBe(true);
		const usage = ev.find((e) => e.type === 'usage') as Extract<AgentEvent, { type: 'usage' }>;
		expect(usage).toMatchObject({
			inputTokens: ultimo.total.inputTokens,
			outputTokens: ultimo.total.outputTokens
		});
		// il misuratore del contesto resta com'era con exec (#272): nessun riempimento inventato
		expect(usage.contextTokens).toBeUndefined();
	});

	test('la copia del thread (`thread/fork`) non parla nella chat', () => {
		const dopoIlFork = conversazione.slice(
			conversazione.findIndex((r) => r.msg.method === 'thread/fork')
		);
		const p = new CodexCliParser(THREAD, 't9');
		p.push(
			JSON.stringify({
				method: 'turn/started',
				params: { threadId: THREAD, turn: { id: 'x', status: 'inProgress' } }
			})
		);
		const ev = dopoIlFork
			.filter((r) => r.dir === '<' && r.msg.method)
			.flatMap((r) => p.push(JSON.stringify(r.msg)));
		expect(ev).toEqual([]);
		expect(p.threadId()).toBe(THREAD);
	});
});

describe('codex app-server: la ripresa e l’accesso', () => {
	test('dopo un riavvio (`thread/resume`, nessun `thread/started`) l’id della sessione resta il thread', () => {
		const ripresa = leggi('ripresa.jsonl');
		const t = turni(ripresa)[0]!;
		const id = (
			ripresa.find((r) => r.msg.method === 'thread/resume')!.msg.params as { threadId: string }
		).threadId;
		const p = new CodexCliParser(id, 't1');
		const ev = t.righe.flatMap((r) => p.push(r));
		expect(p.threadId()).toBe(id);
		expect(ev.every((e) => e.sessionId === id)).toBe(true);
		expect(ev.at(-1)).toMatchObject({ type: 'done', status: 'ok' });
	});

	test('senza accesso: gli avvisi portano le parole che la ricetta riconosce, poi l’errore e la fine', () => {
		const senza = leggi('senza-accesso.jsonl');
		const ev = leggiTurno(turni(senza)[0]!.righe, 'provvisorio', 1);
		const ricetta = JSON.parse(
			readFileSync(
				resolve(import.meta.dirname, '../../../apps/desktop/src/lib/transport/recipes/codex.json'),
				'utf8'
			)
		) as { access: { lostSigns: string[] } };
		const segni = ricetta.access.lostSigns.map((s) => new RegExp(s, 'i'));
		const stati = ev.filter((e) => e.type === 'status') as Extract<
			AgentEvent,
			{ type: 'status' }
		>[];
		// il primo avviso basta all'adapter per dire «ha perso l'accesso» e fermare Codex, che riproverebbe per minuti
		expect(stati[0]!.message).toContain('Reconnecting');
		expect(segni.some((s) => s.test(stati[0]!.message))).toBe(true);
		const errore = ev.find((e) => e.type === 'error') as Extract<AgentEvent, { type: 'error' }>;
		expect(segni.some((s) => s.test(errore.message))).toBe(true);
		expect(ev.at(-1)).toMatchObject({ type: 'done', status: 'error' });
	});

	test('i limiti letti a inizio chat (`account/rateLimits/read`) arrivano come quelli aggiornati', () => {
		const p = new CodexCliParser('t', 't1');
		const ev = p.push(
			JSON.stringify({
				risposta: 'account/rateLimits/read',
				result: {
					rateLimits: {
						limitId: 'codex',
						primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1797932000 },
						secondary: null,
						planType: 'plus',
						rateLimitReachedType: null
					}
				}
			})
		);
		expect(ev).toEqual([
			expect.objectContaining({
				type: 'rate_limits',
				limitId: 'codex',
				primary: { usedPercent: 12, windowMinutes: 300, resetsAt: 1797932000 },
				planType: 'plus'
			})
		]);
	});

	test('una riga in chiaro del nucleo (il turno non è partito) resta testo da mostrare, come con exec', () => {
		const p = new CodexCliParser('t', 't1');
		expect(p.push('nessuna risposta a turn/start in 60 s')).toEqual([]);
		expect(p.plainOutput()).toBe('nessuna risposta a turn/start in 60 s');
	});
});
