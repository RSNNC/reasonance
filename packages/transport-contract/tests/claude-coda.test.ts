import { test, expect } from 'vitest';
import {
	CAPACITA_CODA,
	StreamJsonParser,
	codaDisponibile,
	type AgentEvent,
	type MessageEvent
} from '../src/index';

// La coda dei messaggi di Claude Code (#396). Le righe hanno la forma di quelle che la CLI ha scritto nelle prove dal vivo del
// 24/12/2026 (Claude Code 2.1.357), con valori inventati: nessuna riga viene dalle trascrizioni private.

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const U3 = '33333333-3333-4333-8333-333333333333';

const ciclo = (uuid: string, state: string) =>
	JSON.stringify({ type: 'command_lifecycle', command_uuid: uuid, state, session_id: 's' });
const richiesta = (...uuid: string[]) =>
	JSON.stringify({
		type: 'system',
		subtype: 'status',
		status: 'requesting',
		user_message_uuids: uuid
	});
const init = (capabilities: string[]) =>
	JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-haiku-5', capabilities });
const risultato = JSON.stringify({
	type: 'result',
	subtype: 'success',
	is_error: false,
	queued_turn_count: 0,
	usage: { input_tokens: 1, output_tokens: 1 }
});
const strumento = JSON.stringify({
	type: 'user',
	message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok', is_error: false }] }
});

const run = (lines: string[]): AgentEvent[] => {
	const p = new StreamJsonParser('sess');
	return lines.flatMap((l) => p.push(l));
};
const messaggi = (es: AgentEvent[]): MessageEvent[] =>
	es.filter((e): e is MessageEvent => e.type === 'message');
const stati = (es: AgentEvent[]) =>
	messaggi(es).map((e) => `${e.messageId.slice(0, 1)}:${e.state}`);

test('il messaggio mandato a metà turno: in fila, poi preso dopo il risultato dello strumento', () => {
	// la forma di `claude-tool-uuid`: queued appena scritto, started dopo il tool_result, completed prima del result
	const es = run([
		ciclo(U1, 'queued'),
		ciclo(U1, 'started'),
		richiesta(U1),
		ciclo(U2, 'queued'),
		strumento,
		ciclo(U2, 'started'),
		richiesta(U1, U2),
		richiesta(U1, U2),
		ciclo(U2, 'completed'),
		risultato,
		ciclo(U1, 'completed')
	]);
	expect(stati(es)).toEqual([
		'1:queued',
		'1:started',
		'2:queued',
		'2:started',
		'2:completed',
		'1:completed'
	]);
	// il turno ha un solo done: la fine arriva una volta
	expect(es.filter((e) => e.type === 'done')).toHaveLength(1);
});

test('«started» si dice una volta sola per messaggio, da `command_lifecycle` o da `requesting`', () => {
	// ogni richiesta al modello del turno elenca ancora gli stessi messaggi: non sono messaggi presi di nuovo
	const es = run([ciclo(U2, 'started'), richiesta(U2), richiesta(U1, U2), richiesta(U1, U2)]);
	expect(stati(es)).toEqual(['2:started', '1:started']);
	// senza `command_lifecycle` (una versione che lo togliesse) la richiesta basta a sapere che il messaggio è stato letto
	expect(stati(run([richiesta(U1, U3)]))).toEqual(['1:started', '3:started']);
});

test('il turno finisce senza altri passi: il messaggio in fila parte da solo, dopo il `done` del primo', () => {
	// la forma di `claude-textonly`: il result del primo turno, poi started del secondo
	const es = run([
		ciclo(U1, 'queued'),
		ciclo(U1, 'started'),
		ciclo(U2, 'queued'),
		risultato,
		ciclo(U1, 'completed'),
		ciclo(U2, 'started'),
		richiesta(U2)
	]);
	const tipi = es.map((e) =>
		e.type === 'message' ? `${e.messageId.slice(0, 1)}:${e.state}` : e.type
	);
	// il done del primo turno viene prima del started del secondo: è così che la chat li distingue
	expect(tipi.indexOf('done')).toBeLessThan(tipi.indexOf('2:started'));
	expect(tipi.filter((t) => t === 'done')).toHaveLength(1);
});

test('ritirato: cancelled, e il messaggio non parte', () => {
	const es = run([ciclo(U2, 'queued'), ciclo(U2, 'cancelled'), risultato]);
	expect(stati(es)).toEqual(['2:queued', '2:cancelled']);
});

test('i messaggi fermati con «Ferma» (cancel_queued) arrivano come cancelled', () => {
	const interrotto = JSON.stringify({
		type: 'result',
		subtype: 'error_during_execution',
		is_error: true,
		terminal_reason: 'aborted_streaming'
	});
	const es = run([ciclo(U2, 'queued'), ciclo(U2, 'cancelled'), interrotto]);
	expect(stati(es)).toEqual(['2:queued', '2:cancelled']);
	expect(es.filter((e) => e.type === 'done')).toHaveLength(1);
});

test('una riga che non è ciò che ci si aspetta non rompe e non dice niente', () => {
	expect(
		run([ciclo('', 'queued'), ciclo(U1, 'strano'), '{"type":"command_lifecycle"}', richiesta()])
	).toEqual([]);
	expect(
		run([
			JSON.stringify({
				type: 'system',
				subtype: 'status',
				status: 'idle',
				user_message_uuids: [U1]
			})
		])
	).toEqual([]);
	expect(
		run([
			JSON.stringify({
				type: 'system',
				subtype: 'status',
				status: 'requesting',
				user_message_uuids: 'no'
			})
		])
	).toEqual([]);
});

test('le capacità di `system/init` dicono se la coda c’è', () => {
	const p = new StreamJsonParser('sess');
	expect(p.haLaCoda()).toBe(false); // prima di `init` non si sa
	p.push(
		init(['msg_lifecycle_v1', 'interrupt_cancel_queued_v1', 'interrupt_send_now_v1', 'altro_v1'])
	);
	expect(p.haLaCoda()).toBe(true);
	expect(p.capabilities().has('altro_v1')).toBe(true);
	// una versione che togliesse una delle tre: la chat non si fida e tiene la fila da sé, mai un misto
	const q = new StreamJsonParser('sess');
	q.push(init(['msg_lifecycle_v1']));
	expect(q.haLaCoda()).toBe(false);
	const senzaManda = new StreamJsonParser('sess');
	senzaManda.push(init(['msg_lifecycle_v1', 'interrupt_cancel_queued_v1']));
	expect(senzaManda.haLaCoda()).toBe(false);
	const senza = new StreamJsonParser('sess');
	senza.push(JSON.stringify({ type: 'system', subtype: 'init', model: 'm' })); // qwen: nessun elenco
	expect(senza.haLaCoda()).toBe(false);
	expect(codaDisponibile(new Set(CAPACITA_CODA))).toBe(true);
	expect(codaDisponibile(new Set())).toBe(false);
});

test('`system/init` dice sempre il modello, con o senza le capacità', () => {
	const es = run([init(['msg_lifecycle_v1'])]);
	expect(es).toMatchObject([{ type: 'model', model: 'claude-haiku-5' }]);
});
