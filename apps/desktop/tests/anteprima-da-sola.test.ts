import { test, expect, beforeEach, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { Adapter, AgentEvent } from '@reasonance/transport-contract';

/**
 * L'anteprima che si apre da sola (App, «serverLocale»; zero token). L'agente avvia un server e ne scrive l'indirizzo:
 * prima si prova a fargli da proxy (un progetto vite/next lo sa servire solo il suo server); se è già morto — il caso
 * tipico: Claude Code spegne i suoi processi a fine turno — si serve la cartella del progetto con il nostro server.
 * L'app è quella vera dentro Tauri finto: `invoke` risponde come il Rust, l'agente è scritto a mano.
 */
const rust = vi.hoisted(() => ({
	upstreamVivo: false,
	/** L'indirizzo del nostro proxy: un server nuovo ne ha uno nuovo (un'altra porta), come nel lato Rust vero. */
	upstreamUrl: 'http://127.0.0.1:7001/',
	/** Il server del progetto riconosciuto dalla cartella (`dev_server_find`): il processo e la porta, o niente. */
	devServer: null as { pid: number; port: number; url: string } | null,
	chiamate: [] as Array<{ cmd: string; args?: Record<string, unknown> }>
}));

// Il Rust finto, al livello più basso: ogni API di Tauri passa da `__TAURI_INTERNALS__.invoke`.
async function invoke(cmd: string, args?: Record<string, unknown>) {
	rust.chiamate.push({ cmd, args });
	if (cmd === 'preview_serve') {
		if (args?.upstream) {
			if (!rust.upstreamVivo) throw new Error('Connection refused');
			return rust.upstreamUrl;
		}
		return 'http://127.0.0.1:7002/';
	}
	if (cmd === 'project_create') return '/progetti/negozio';
	if (cmd === 'dev_server_find') return rust.devServer;
	if (cmd === 'provider_key_status') return false;
	if (cmd === 'files_list') return [];
	if (cmd === 'plugin:app|version') return '2.0.0';
	if (cmd.startsWith('plugin:event|')) return 1;
	return null;
}
(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
	invoke,
	transformCallback: () => 1,
	unregisterCallback: () => {},
	convertFileSrc: (p: string) => p,
	metadata: {
		currentWindow: { label: 'main' },
		currentWebview: { windowLabel: 'main', label: 'main' }
	}
};
(
	window as unknown as { __TAURI_EVENT_PLUGIN_INTERNALS__: unknown }
).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
	unregisterListener: () => {}
};
// `inTauri()` è vero perché `__TAURI_INTERNALS__` c'è (qui sopra): niente `vi.mock` di `transport/cli`, che nel giro intero
// sotto carico non si applicava a tutti i file insieme (#409, vedi `panel-races.test.ts`).
const agente = vi.hoisted(() => ({ eventi: [] as unknown[] }));
vi.mock('../src/lib/transport/adapter', () => ({
	createAdapter: (): Adapter => {
		let ascolta: ((e: AgentEvent) => void) | undefined;
		return {
			send: async () => {
				queueMicrotask(() => {
					for (const e of agente.eventi) ascolta?.(e as AgentEvent);
				});
				return 'sess-1';
			},
			interrupt: async () => {},
			stop: async () => {},
			onEvent: (l) => {
				ascolta = l as (e: AgentEvent) => void;
				return () => {};
			}
		};
	}
}));

import App from '../src/lib/interfaccia/App.svelte';
import { cadenzaServer } from '../src/lib/lavoro/finestra.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { startupState } from '../src/lib/transport/startupState.svelte';

// Sotto il collaudo intero la pagina ci mette più dei 5 s di prima ad agganciarsi (15/12/2026): attese da 15 s,
// e la prova intera ne ha abbastanza per due.
vi.setConfig({ testTimeout: 40_000 });

const testo = (text: string): AgentEvent =>
	({
		type: 'text',
		id: 'e1',
		sessionId: 'sess-1',
		role: 'assistant',
		blockId: 'b1',
		text,
		done: true
	}) as AgentEvent;
const fine: AgentEvent = {
	type: 'done',
	id: 'e9',
	sessionId: 'sess-1',
	status: 'ok'
} as AgentEvent;

beforeEach(async () => {
	await page.viewport(1280, 800);
	localStorage.clear();
	preferences.init();
	preferences.setPanelOpen(false);
	rust.chiamate.length = 0;
	rust.upstreamUrl = 'http://127.0.0.1:7001/';
	rust.devServer = null;
	cadenzaServer.cerca = 4000;
	cadenzaServer.trovato = 10_000;
	startupState.setCliProbe({
		cli: 'claude',
		detect: { installed: true, path: '/x/claude', version: '2.1.195' },
		ready: true
	});
});

async function chiedi(screen: Awaited<ReturnType<typeof render>>) {
	await screen.getByRole('textbox', { name: 'La tua domanda' }).fill('fammi la pagina del negozio');
	await screen.getByRole('button', { name: 'Invia' }).click();
	// al primo messaggio la cartella: il nome proposto si accetta
	await screen.getByRole('button', { name: 'Crea e comincia' }).click();
}

test('il server dell’agente è già morto: si serve la cartella del progetto e l’anteprima si apre', async () => {
	rust.upstreamVivo = false;
	agente.eventi = [testo('Fatto! Aprila qui: http://localhost:8000'), fine];
	const screen = await render(App);
	await chiedi(screen);

	await expect
		.element(screen.getByRole('tab', { name: 'La pagina' }), { timeout: 15_000 })
		.toHaveAttribute('aria-selected', 'true');
	const serve = rust.chiamate.filter((c) => c.cmd === 'preview_serve').map((c) => c.args);
	expect(serve[0]).toMatchObject({ upstream: 'http://127.0.0.1:8000' });
	expect(serve[1]).toMatchObject({ folder: '/progetti/negozio' });
	await expect
		.element(screen.getByTitle("La pagina, com'è adesso"))
		.toHaveAttribute('src', 'http://127.0.0.1:7002/');
});

test('il server dell’agente è vivo: gli si fa da proxy (un progetto vite lo sa servire solo lui)', async () => {
	rust.upstreamVivo = true;
	agente.eventi = [testo('Aprila qui: http://localhost:5173'), fine];
	const screen = await render(App);
	await chiedi(screen);

	await expect
		.element(screen.getByTitle("La pagina, com'è adesso"), { timeout: 15_000 })
		.toHaveAttribute('src', 'http://127.0.0.1:7001/');
	const serve = rust.chiamate.filter((c) => c.cmd === 'preview_serve');
	expect(serve.length, 'niente cartella servita se il proxy va').toBe(1);
});

/** Una domanda in più nella chat che c'è già (la cartella e il suo nome ci sono dal primo invio). */
async function domanda(screen: Awaited<ReturnType<typeof render>>, testo: string) {
	await screen.getByRole('textbox', { name: 'La tua domanda' }).fill(testo);
	await screen.getByRole('button', { name: 'Invia' }).click();
}

// #286 — il server muore a fine turno (Claude Code spegne i suoi processi), l'agente lo riavvia al turno dopo e lo riannuncia:
// l'anteprima non resta sulla pagina vecchia, morta, finché non si riavvia l'app
test('#286 il server riparte e l’agente lo riannuncia al turno dopo: l’anteprima lo ritrova da sola', async () => {
	rust.upstreamVivo = true;
	agente.eventi = [testo('Aprila qui: http://localhost:5173'), fine];
	const screen = await render(App);
	await chiedi(screen);
	const cornice = () => screen.getByTitle("La pagina, com'è adesso");
	await expect
		.element(cornice(), { timeout: 15_000 })
		.toHaveAttribute('src', 'http://127.0.0.1:7001/');

	// fine turno: il server è morto. Il turno dopo l'agente lo riavvia e lo riannuncia; il nostro proxy è un altro
	rust.upstreamUrl = 'http://127.0.0.1:7003/';
	agente.eventi = [
		testo('Il server si era fermato: l’ho riavviato, è su http://localhost:5173'),
		fine
	];
	await domanda(screen, 'riavvialo');
	await expect
		.element(cornice(), { timeout: 15_000 })
		.toHaveAttribute('src', 'http://127.0.0.1:7003/');
	const serve = rust.chiamate.filter((c) => c.cmd === 'preview_serve' && c.args?.upstream);
	expect(serve.length, 'il riannuncio è stato ascoltato').toBe(2);
});

test('#286 il riannuncio con lo stesso proxy ricarica la pagina: la cornice nuova si carica dietro, come un taglio', async () => {
	rust.upstreamVivo = true;
	agente.eventi = [testo('Aprila qui: http://localhost:5173'), fine];
	const screen = await render(App);
	await chiedi(screen);
	await expect
		.element(screen.getByTitle("La pagina, com'è adesso"), { timeout: 15_000 })
		.toHaveAttribute('src', 'http://127.0.0.1:7001/');
	expect(screen.getByTitle('La pagina nuova, mentre si carica').query()).toBeNull();
	agente.eventi = [testo('Riavviato: http://localhost:5173'), fine];
	await domanda(screen, 'riavvialo');
	// lo stesso indirizzo, ma la pagina si ricarica: la cornice dietro prende lo stesso indirizzo
	await expect
		.element(screen.getByTitle('La pagina nuova, mentre si carica'), { timeout: 15_000 })
		.toHaveAttribute('src', 'http://127.0.0.1:7001/');
});

test('#286 il server del progetto riparte (un altro processo): l’anteprima agganciata a quello di prima si riaggancia', async () => {
	cadenzaServer.cerca = 40;
	cadenzaServer.trovato = 60;
	rust.upstreamVivo = true;
	agente.eventi = [fine];
	const screen = await render(App);
	await chiedi(screen);
	// il progetto ha un server acceso: l'anteprima si apre da sola (zero token)
	rust.devServer = { pid: 111, port: 5173, url: 'http://127.0.0.1:5173/' };
	const cornice = () => screen.getByTitle("La pagina, com'è adesso");
	await expect
		.element(cornice(), { timeout: 15_000 })
		.toHaveAttribute('src', 'http://127.0.0.1:7001/');
	// muore e riparte: un altro processo, e il nostro proxy è un altro
	rust.upstreamUrl = 'http://127.0.0.1:7004/';
	rust.devServer = { pid: 222, port: 5173, url: 'http://127.0.0.1:5173/' };
	await expect
		.element(cornice(), { timeout: 15_000 })
		.toHaveAttribute('src', 'http://127.0.0.1:7004/');
});

test('#286 il server del progetto sparisce: la pagina resta com’è, e non si riapre da sola', async () => {
	cadenzaServer.cerca = 40;
	cadenzaServer.trovato = 60;
	rust.upstreamVivo = true;
	agente.eventi = [fine];
	const screen = await render(App);
	await chiedi(screen);
	rust.devServer = { pid: 111, port: 5173, url: 'http://127.0.0.1:5173/' };
	const cornice = () => screen.getByTitle("La pagina, com'è adesso");
	await expect
		.element(cornice(), { timeout: 15_000 })
		.toHaveAttribute('src', 'http://127.0.0.1:7001/');
	const prima = rust.chiamate.filter((c) => c.cmd === 'preview_serve').length;
	rust.devServer = null;
	await new Promise((r) => setTimeout(r, 400));
	await expect.element(cornice()).toHaveAttribute('src', 'http://127.0.0.1:7001/');
	expect(rust.chiamate.filter((c) => c.cmd === 'preview_serve').length).toBe(prima);
});
