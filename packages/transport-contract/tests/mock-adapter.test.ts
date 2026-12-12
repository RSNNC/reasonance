import { test, expect } from 'vitest';
import { MockAdapter, type AgentEvent } from '../src/index';

function sync(): { events: AgentEvent[]; adapter: MockAdapter } {
	const adapter = new MockAdapter({ schedule: (fn) => fn() });
	const events: AgentEvent[] = [];
	adapter.onEvent((e) => events.push(e));
	return { events, adapter };
}

test('emette una sequenza tipizzata che termina con "done"', async () => {
	const { events, adapter } = sync();
	const sessionId = await adapter.send({ prompt: 'ciao' });
	expect(sessionId).toMatch(/^mock-/);
	expect(events.at(-1)?.type).toBe('done');
	const types = new Set(events.map((e) => e.type));
	expect(types).toContain('thinking');
	expect(types).toContain('text');
	expect(types).toContain('tool_use');
	expect(types).toContain('tool_result');
});

test('lo streaming di testo arriva a più chunk e si chiude con done=true', async () => {
	const { events, adapter } = sync();
	await adapter.send({ prompt: 'spiegami' });
	const chunks = events.filter(
		(e): e is Extract<AgentEvent, { type: 'text' }> => e.type === 'text' && e.blockId === 'text-1'
	);
	expect(chunks.length).toBeGreaterThan(1);
	expect(chunks.at(-1)?.done).toBe(true);
	expect(chunks.slice(0, -1).every((c) => c.done === false)).toBe(true);
});

test('riprende la sessione passata in sessionId', async () => {
	const { adapter } = sync();
	expect(await adapter.send({ prompt: 'x', sessionId: 'mock-42' })).toBe('mock-42');
});

test('onEvent ritorna una funzione di unsubscribe', async () => {
	const adapter = new MockAdapter({ schedule: (fn) => fn() });
	const seen: AgentEvent[] = [];
	const off = adapter.onEvent((e) => seen.push(e));
	off();
	await adapter.send({ prompt: 'x' });
	expect(seen).toHaveLength(0);
});
