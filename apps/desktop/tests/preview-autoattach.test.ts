import { test, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { Adapter, AgentEvent } from '@reasonance/transport-contract';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';

/**
 * (La conversazione è `interfaccia/Conversazione.svelte`; il cablaggio è lo stesso di prima.)
 * Aggancio automatico dell'anteprima al dev-server dell'agente (costo ZERO token).
 * Qui si verifica il CABLAGGIO: gli eventi che già riceviamo (testo dell'assistente e comando
 * del tool) devono far scattare `onLocalServer` con l'URL normalizzato — una sola volta.
 * (Il rilevatore puro è in `detect-server.test.ts`; la sonda loopback nei test Rust.)
 */
function scriptedAdapter(events: AgentEvent[]): Adapter {
	let listener: ((e: AgentEvent) => void) | undefined;
	return {
		send: async () => {
			for (const e of events) listener?.(e);
			return 'sess-1';
		},
		interrupt: async () => {},
		stop: async () => {},
		onEvent: (l) => {
			listener = l as (e: AgentEvent) => void;
			return () => {};
		}
	};
}

const txt = (text: string): AgentEvent =>
	({ type: 'text', id: 'e1', sessionId: 's', blockId: 'b1', text, done: true }) as AgentEvent;
const bash = (command: string): AgentEvent =>
	({
		type: 'tool_use',
		id: 'e2',
		sessionId: 's',
		toolUseId: 't1',
		toolName: 'Bash',
		input: { command }
	}) as AgentEvent;

async function sendAndCapture(events: AgentEvent[]) {
	const onLocalServer = vi.fn();
	const screen = await render(Conversazione, { adapter: scriptedAdapter(events), onLocalServer });
	await screen.getByRole('textbox', { name: 'La tua domanda' }).fill('fammi una pagina');
	await screen.getByRole('button', { name: 'Invia' }).click();
	return onLocalServer;
}

test('l’assistente scrive l’URL → l’anteprima viene segnalata', async () => {
	const onLocalServer = await sendAndCapture([txt('Fatto! Aprila qui: http://localhost:8000')]);
	await vi.waitFor(() => expect(onLocalServer).toHaveBeenCalledWith('http://127.0.0.1:8000'));
});

test('il server si vede dal COMANDO, anche se l’URL non viene scritto', async () => {
	const onLocalServer = await sendAndCapture([bash('cd /p && python3 -m http.server 4321 &')]);
	await vi.waitFor(() => expect(onLocalServer).toHaveBeenCalledWith('http://127.0.0.1:4321'));
});

test('lo stesso URL non viene segnalato due volte (comando + testo)', async () => {
	const onLocalServer = await sendAndCapture([
		bash('python3 -m http.server 8000 &'),
		txt('Aprila qui: http://localhost:8000')
	]);
	await vi.waitFor(() => expect(onLocalServer).toHaveBeenCalledTimes(1));
});

test('una risposta senza server non aggancia niente', async () => {
	const onLocalServer = await sendAndCapture([txt('Ho creato index.html, dimmi se va bene.')]);
	expect(onLocalServer).not.toHaveBeenCalled();
});
