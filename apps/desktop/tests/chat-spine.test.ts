import { test, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { Adapter, AgentEvent, SendOptions } from '@reasonance/transport-contract';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import type { UiMessage } from '../src/lib/chat/types';
import { campo, invia } from './aiuti/chat';
import { registro } from '../src/lib/registro.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';

// La spina della chat: l'errore all'avvio (#98), lo spegnimento della CLI lasciando la chat (#99, #308 P-01) e la
// ripresa sul canale API (#195).

test('#98 invio fallito → l’errore detto in parole, quello vero nel registro («Vedi i dettagli», D23), e la domanda sbloccata', async () => {
	const adapter: Adapter = {
		send: () => Promise.reject(new Error('claude non trovato nel PATH')),
		stop: async () => {},
		interrupt: async () => {},
		onEvent: () => () => {}
	};
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');

	const errore = screen.getByRole('alert');
	await expect.element(errore).toMatchTextContent('Claude si è fermato');
	// l'errore vero non sta sulla scheda: è nel registro, e «Vedi i dettagli» apre la sua riga
	expect(errore.element().textContent).not.toContain('claude non trovato nel PATH');
	expect(
		registro.some((v) => v.livello === 'errore' && v.dettaglio === 'claude non trovato nel PATH')
	).toBe(true);
	await screen.getByRole('button', { name: 'Vedi i dettagli' }).click();
	expect(ui.impostazioni).toMatchObject({ aperta: true, sezione: 'registro' });
	expect(registro.find((v) => v.id === ui.registroVerso)?.dettaglio).toBe(
		'claude non trovato nel PATH'
	);
	ui.impostazioni = { aperta: false, sezione: 'ai' };
	ui.registroVerso = null;
	await expect
		.element(screen.getByRole('list', { name: 'La conversazione' }))
		.toHaveAttribute('aria-busy', 'false');
	await expect.element(campo(screen)).toBeEnabled();
	await expect.element(screen.getByRole('button', { name: 'Invia' })).toBeInTheDocument();
});

test('#99 cambio chat durante lo streaming ferma la sessione (niente processo orfano)', async () => {
	const SID = 'sess-123';
	let fermata: string | undefined;
	const adapter: Adapter = {
		send: () => Promise.resolve(SID),
		stop: async (id) => {
			fermata = id;
		},
		interrupt: async () => {},
		onEvent: () => () => {}
	};
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await expect
		.element(screen.getByRole('list', { name: 'La conversazione' }))
		.toHaveAttribute('aria-busy', 'true');

	await screen.unmount();
	expect(fermata).toBe(SID);
});

test('#308 P-01 lasciando una chat FERMA la sua CLI si spegne (non verrebbe mai riusata)', async () => {
	const SID = 'sess-ferma';
	const fermate: string[] = [];
	let emetti: ((e: AgentEvent) => void) | undefined;
	const adapter: Adapter = {
		send: () => Promise.resolve(SID),
		stop: async (id) => {
			fermate.push(id);
		},
		interrupt: async () => {},
		onEvent: (l) => {
			emetti = l;
			return () => {};
		}
	};
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	emetti?.({ type: 'done', id: 'd1', sessionId: SID, status: 'ok' });
	await expect
		.element(screen.getByRole('list', { name: 'La conversazione' }))
		.toHaveAttribute('aria-busy', 'false');

	await screen.unmount();
	expect(fermate).toEqual([SID]);
});

test('#308 P-01 una chat ripresa e lasciata senza scrivere spegne la CLI della sua sessione', async () => {
	const fermate: string[] = [];
	const adapter: Adapter = {
		send: () => Promise.reject(new Error('non deve partire nessun turno')),
		stop: async (id) => {
			fermate.push(id);
		},
		interrupt: async () => {},
		onEvent: () => () => {}
	};
	const screen = await render(Conversazione, { adapter, sessionId: 'sess-di-ieri' });
	await screen.unmount();
	expect(fermate).toEqual(['sess-di-ieri']);
});

test('#195 ripresa API: il turno porta canale, fornitore e modello + sessionId + la storia re-iniettata', async () => {
	let opts: SendOptions | undefined;
	const adapter: Adapter = {
		send: async (o) => {
			opts = o;
			return 'api-sess-1';
		},
		stop: async () => {},
		interrupt: async () => {},
		onEvent: () => () => {}
	};
	const initialMessages: UiMessage[] = [
		{
			id: 'u1',
			role: 'user',
			blocks: [{ kind: 'text', id: 'a', role: 'user', sentences: ['ricorda 17'], draft: '' }]
		},
		{
			id: 'a1',
			role: 'assistant',
			blocks: [{ kind: 'text', id: 'b', role: 'assistant', sentences: ['ok, 17'], draft: '' }]
		}
	];
	const screen = await render(Conversazione, {
		adapter,
		initialMessages,
		sessionId: 'api-sess-1',
		modelSel: { channel: 'api', provider: 'anthropic', modelId: 'claude-opus-4-8' }
	});
	await invia(screen, 'che numero?');

	await expect.poll(() => opts?.sessionId).toBe('api-sess-1');
	expect(opts).toMatchObject({
		prompt: 'che numero?',
		sessionId: 'api-sess-1',
		channel: 'api',
		provider: 'anthropic',
		model: 'claude-opus-4-8'
	});
	expect(opts?.history).toEqual([
		{ role: 'user', text: 'ricorda 17' },
		{ role: 'assistant', text: 'ok, 17' }
	]);
});
