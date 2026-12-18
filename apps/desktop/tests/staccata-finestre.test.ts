import { test, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import { Finestra } from '../src/lib/lavoro/finestra.svelte';
import Rotta from '../src/routes/anteprima/+page.svelte';
import Pagina from '../src/lib/interfaccia/risultato/Pagina.svelte';
import { PREVIEW_EVT, PREVIEW_DOVE_EVENT, PREVIEW_AZIONE_EVENT } from '../src/lib/preview';
import { preferences } from '../src/lib/preferences.svelte';
import { inUnaRadice } from './radice-effetti.svelte';

/**
 * Le due finestre di «In una finestra», una contro l'altra (giudizio dell'app, B1, M3, M8). La finestra principale (`Finestra`) e la
 * rotta della finestra staccata (`routes/anteprima`) girano nella stessa pagina e si parlano sul bus degli eventi di Tauri, che qui è
 * finto a livello di `invoke`: stesso codice dei due lati, nessun mock delle due parti. Provato: «Ricarica la pagina» che arriva alla
 * finestra staccata; il sito che si spegne e la finestra che mostra la pagina spenta, con le sue tre scelte che chiedono alla principale;
 * il sito che riparte; e la pagina aperta nella finestra che torna nel risultato (M8). Nell'app vera lo stesso, con due finestre vere:
 * `e2e-tauri/specs/giornata-tipo.e2e.js`.
 */

// la finestra staccata «esiste»: `WebviewWindow.getByLabel` la trova e si può ascoltare la sua chiusura
vi.mock('@tauri-apps/api/webviewWindow', () => ({
	WebviewWindow: { getByLabel: async () => ({ once: async () => () => {} }) }
}));

type Interni = { __TAURI_INTERNALS__?: unknown; __TAURI_EVENT_PLUGIN_INTERNALS__?: unknown };
const w = window as unknown as Interni;
const SITO = 'http://127.0.0.1:7001/';

const rust = {
	chiamate: [] as Array<{ cmd: string; args: Record<string, unknown> }>,
	upstream: (_u: string) => 'http://127.0.0.1:7010/'
};
/** Il bus: chi ascolta cosa (tutte le finestre insieme: l'indirizzo `emit_to` qui non distingue, basta che il lato giusto ascolti). */
let ascolti: Array<{ id: number; event: string; handler: number }> = [];
let callback = new Map<number, (e: { event: string; id: number; payload: unknown }) => void>();
let prossimo = 1;
/** Gli eventi emessi, per vedere che cosa ha detto chi. */
let emessi: Array<{ event: string; payload: unknown }> = [];

function consegna(event: string, payload: unknown): void {
	emessi.push({ event, payload });
	// come nel bus vero, la consegna è asincrona
	queueMicrotask(() => {
		for (const a of ascolti.filter((x) => x.event === event))
			callback.get(a.handler)?.({ event, id: a.id, payload });
	});
}

beforeEach(() => {
	rust.chiamate.length = 0;
	rust.upstream = () => 'http://127.0.0.1:7010/';
	ascolti = [];
	callback = new Map();
	emessi = [];
	w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
		unregisterListener: (_event: string, id: number) => {
			ascolti = ascolti.filter((a) => a.id !== id);
		}
	};
	w.__TAURI_INTERNALS__ = {
		transformCallback: (cb: (e: { event: string; id: number; payload: unknown }) => void) => {
			const id = prossimo++;
			callback.set(id, cb);
			return id;
		},
		unregisterCallback: () => {},
		invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
			rust.chiamate.push({ cmd, args });
			if (cmd === 'plugin:event|listen') {
				const id = prossimo++;
				ascolti.push({ id, event: String(args.event), handler: Number(args.handler) });
				return id;
			}
			if (cmd === 'plugin:event|unlisten') {
				ascolti = ascolti.filter((a) => a.id !== args.eventId);
				return null;
			}
			if (cmd === 'plugin:event|emit' || cmd === 'plugin:event|emit_to') {
				consegna(String(args.event), args.payload);
				return null;
			}
			if (cmd === 'dev_server_suggest')
				return { manager: 'npm', script: 'dev', commandLine: 'npm run dev' };
			if (cmd === 'dev_server_start')
				return { pid: 4242, port: 5173, url: 'http://localhost:5173' };
			if (cmd === 'preview_serve')
				return args.upstream ? rust.upstream(String(args.upstream)) : 'http://127.0.0.1:7020/';
			return null;
		}
	};
	preferences.setPanelOpen(false);
});
afterEach(() => {
	// prima si smontano le pagine (che smettono di ascoltare sul bus), poi il bus finto se ne va
	cleanup();
	delete w.__TAURI_INTERNALS__;
	delete w.__TAURI_EVENT_PLUGIN_INTERNALS__;
	history.replaceState(null, '', '/');
});

const chiamate = (cmd: string) => rust.chiamate.filter((c) => c.cmd === cmd);
const detti = (event: string) => emessi.filter((e) => e.event === event);

/** La finestra principale col sito acceso e la pagina staccata, e la finestra staccata aperta sul suo indirizzo. */
async function conLaPaginaStaccata() {
	const { valore: f, ferma } = inUnaRadice(() => {
		const f = new Finestra();
		f.store.setProjectDir(f.store.currentId ?? '', '/progetti/negozio');
		f.collega();
		f.previewStore.setSource({ kind: 'url', value: SITO, label: 'http://localhost:5173' });
		return f;
	});
	await f.stacca();
	expect(f.staccata, 'la pagina è staccata').toBe(true);
	const url = String(chiamate('preview_detach').at(-1)?.args.url);
	history.replaceState(null, '', `/anteprima/?src=${encodeURIComponent(url)}&nome=Ciclofficina`);
	const s = await render(Rotta);
	// la finestra dice «ci sono» e la principale risponde con lo stato
	await vi.waitFor(() => expect(detti('reasonance://preview-pronta').length).toBe(1));
	await vi.waitFor(() => expect(detti('reasonance://preview-stato').length).toBeGreaterThan(0));
	return { f, s, ferma, url };
}

/** Un messaggio del ponte dentro il sito della finestra (un'altra origine nell'app: qui la cornice è quella). */
function dalSito(dati: unknown, origine = 'http://127.0.0.1:7001') {
	const cornice = document.querySelector('iframe')!;
	window.dispatchEvent(
		new MessageEvent('message', { data: dati, origin: origine, source: cornice.contentWindow })
	);
}

test('B1: «Ricarica la pagina» dalla finestra principale arriva alla finestra staccata, che ricarica la sua pagina', async () => {
	const { f, ferma } = await conLaPaginaStaccata();
	try {
		await vi.waitFor(() => expect(document.querySelectorAll('iframe').length).toBe(1));
		await f.ricaricaStaccata();
		expect(detti('reasonance://preview-ricarica').length).toBe(1);
		// ricaricare è caricare la pagina dietro a quella in vista: per un momento le cornici sono due
		await vi.waitFor(() => expect(document.querySelectorAll('iframe').length).toBe(2));
	} finally {
		ferma();
	}
});

test('B1: senza la pagina staccata «Ricarica» non manda niente a nessuno', async () => {
	const { valore: f, ferma } = inUnaRadice(() => {
		const f = new Finestra();
		f.collega();
		return f;
	});
	try {
		await f.ricaricaStaccata();
		expect(detti('reasonance://preview-ricarica')).toEqual([]);
	} finally {
		ferma();
	}
});

test('M3 e «Spegni il sito»: la finestra staccata mostra la pagina spenta, e riaccesa il sito nuovo', async () => {
	const { f, s, ferma } = await conLaPaginaStaccata();
	try {
		const indica = s.getByRole('button', { name: 'Indica una parte' });
		await expect.element(indica).toHaveAttribute('title', 'Quando c’è una pagina');
		await f.fermaServer(); // «Spegni il sito» del menu «…»
		await expect.element(s.getByText('Il sito è spento')).toBeVisible();
		expect(document.querySelectorAll('iframe').length, 'la pagina non c’è più').toBe(0);
		await expect
			.element(indica)
			.toHaveAttribute('title', 'Indica una parte, quando il sito è acceso');
		// la finestra principale tiene la pagina staccata: non la riporta da sola
		expect(f.staccata).toBe(true);

		// «Avvia il progetto» dalla finestra staccata: lo fa la principale, e senza toccare il suo risultato
		preferences.setPanelOpen(false);
		await s.getByRole('button', { name: /Avvia il progetto/ }).click();
		await vi.waitFor(() => expect(chiamate('dev_server_start').length).toBe(1));
		expect(chiamate('dev_server_start')[0]!.args).toMatchObject({
			projectDir: '/progetti/negozio',
			command: 'npm run dev'
		});
		await vi.waitFor(() => expect(f.previewStore.source?.value).toBe('http://127.0.0.1:7010/'));
		expect(preferences.panelOpen, 'il risultato della principale non si è aperto').toBe(false);
		// … e la finestra carica il sito nuovo
		await vi.waitFor(() =>
			expect(document.querySelector('iframe')?.getAttribute('src')).toBe('http://127.0.0.1:7010/')
		);
		await expect.element(indica).toHaveAttribute('title', 'Quando c’è una pagina');
	} finally {
		ferma();
	}
});

test('la pagina spenta della finestra staccata: «Apri un indirizzo» e «Mostra il sito della cartella» sono gesti della finestra principale', async () => {
	const { f, s, ferma } = await conLaPaginaStaccata();
	try {
		await f.fermaServer();
		await expect.element(s.getByText('Il sito è spento')).toBeVisible();
		await s.getByRole('button', { name: /Mostra il sito della cartella/ }).click();
		// la cartella è quella della chat, non una che la finestra staccata dice
		await vi.waitFor(() =>
			expect(chiamate('preview_serve').some((c) => c.args.folder === '/progetti/negozio')).toBe(
				true
			)
		);
		const azioni = detti(PREVIEW_AZIONE_EVENT).map((e) => e.payload);
		expect(azioni).toEqual([{ tipo: 'cartella' }]);
	} finally {
		ferma();
	}
});

test('la finestra principale non esegue ciò che la finestra staccata non dovrebbe poter chiedere', async () => {
	const { f, ferma } = await conLaPaginaStaccata();
	try {
		// N3 del secondo giudizio: con il sito acceso la pagina spenta non c'è, e nessuno dei suoi gesti si esegue
		const accesa = rust.chiamate.length;
		consegna(PREVIEW_AZIONE_EVENT, { tipo: 'avvia', comando: 'npm run dev' });
		consegna(PREVIEW_AZIONE_EVENT, { tipo: 'cartella' });
		consegna(PREVIEW_AZIONE_EVENT, { tipo: 'indirizzo', url: 'http://127.0.0.1:9999/' });
		await new Promise((r) => setTimeout(r, 100));
		expect(
			rust.chiamate
				.slice(accesa)
				.filter((c) => !c.cmd.startsWith('plugin:event|'))
				.map((c) => c.cmd)
		).toEqual([]);
		await f.fermaServer();
		const prima = rust.chiamate.length;
		// un comando lunghissimo, un tipo che non c'è, una cartella a scelta, un indirizzo che non è una stringa: niente
		consegna(PREVIEW_AZIONE_EVENT, { tipo: 'avvia', comando: 'x'.repeat(5000) });
		consegna(PREVIEW_AZIONE_EVENT, { tipo: 'altro' });
		consegna(PREVIEW_AZIONE_EVENT, { tipo: 'indirizzo', url: 42 });
		consegna(PREVIEW_AZIONE_EVENT, null);
		await new Promise((r) => setTimeout(r, 100));
		const nuove = rust.chiamate.slice(prima).filter((c) => !c.cmd.startsWith('plugin:event|'));
		expect(nuove.map((c) => c.cmd)).toEqual([]);
		// una cartella chiesta dalla finestra staccata è sempre quella della chat: un percorso nel messaggio non conta
		consegna(PREVIEW_AZIONE_EVENT, { tipo: 'cartella', percorso: '/etc' });
		await vi.waitFor(() =>
			expect(chiamate('preview_serve').some((c) => c.args.folder === '/progetti/negozio')).toBe(
				true
			)
		);
		expect(chiamate('preview_serve').some((c) => c.args.folder === '/etc')).toBe(false);
		// e con la pagina non staccata, niente di tutto questo si ascolta
		await f.riporta();
		const dopo = rust.chiamate.length;
		consegna(PREVIEW_AZIONE_EVENT, { tipo: 'avvia', comando: 'npm run dev' });
		await new Promise((r) => setTimeout(r, 100));
		expect(rust.chiamate.slice(dopo).some((c) => c.cmd === 'dev_server_start')).toBe(false);
	} finally {
		ferma();
	}
});

test('M8: la pagina aperta nella finestra staccata è quella che torna nel risultato, non la prima del sito', async () => {
	const { f, ferma } = await conLaPaginaStaccata();
	try {
		await vi.waitFor(() => expect(document.querySelectorAll('iframe').length).toBe(1));
		// la persona segue un link dentro il sito, nella finestra staccata: il ponte dice dov'è
		dalSito({ source: PREVIEW_EVT, type: 'preview:ready', href: `${SITO}orari.html` });
		await vi.waitFor(() => expect(f.previewStore.aperta).toBe(`${SITO}orari.html`));
		expect(detti(PREVIEW_DOVE_EVENT).map((e) => e.payload)).toEqual([{ url: `${SITO}orari.html` }]);
		// … e con una pagina che cambia senza ricaricare (pushState)
		dalSito({ source: PREVIEW_EVT, type: 'preview:dove', href: `${SITO}orari.html#sera` });
		await vi.waitFor(() => expect(f.previewStore.aperta).toBe(`${SITO}orari.html#sera`));
		// un indirizzo di un altro sito, detto dalla pagina non fidata, non la sposta
		dalSito({ source: PREVIEW_EVT, type: 'preview:dove', href: 'http://evil.example/' });
		await new Promise((r) => setTimeout(r, 50));
		expect(f.previewStore.aperta).toBe(`${SITO}orari.html#sera`);

		// riportata nel risultato: la pagina che si carica è quella aperta nella finestra
		await f.riporta();
		expect(f.staccata).toBe(false);
		expect(f.previewStore.indirizzo).toBe(`${SITO}orari.html#sera`);
		const principale = await render(Pagina, { store: f.previewStore });
		await vi.waitFor(() =>
			expect(principale.container.querySelector('iframe')?.getAttribute('src')).toBe(
				`${SITO}orari.html#sera`
			)
		);
	} finally {
		ferma();
	}
});

test('M8, nell’altro verso: «In una finestra» apre la finestra sulla pagina che si guardava, non sulla prima del sito', async () => {
	const { valore: f, ferma } = inUnaRadice(() => {
		const f = new Finestra();
		f.store.setProjectDir(f.store.currentId ?? '', '/progetti/negozio');
		f.collega();
		f.previewStore.setSource({ kind: 'url', value: SITO, label: 'http://localhost:5173' });
		return f;
	});
	try {
		expect(f.previewStore.dove(`${SITO}prezzi.html`)).toBe(true);
		await f.stacca();
		expect(chiamate('preview_detach').at(-1)!.args).toMatchObject({ url: `${SITO}prezzi.html` });
	} finally {
		ferma();
	}
});

test('il sito che riparte (#286) fa ricaricare la pagina della finestra staccata; un’altra sorgente della principale non la sposta', async () => {
	const { f, ferma } = await conLaPaginaStaccata();
	try {
		await vi.waitFor(() => expect(document.querySelectorAll('iframe').length).toBe(1));
		const src = () => document.querySelector('iframe')?.getAttribute('src');
		const prima = src();
		// la persona cambia chat o indirizzo nella principale: la finestra tiene la sua pagina
		f.previewStore.setSource({ kind: 'url', value: 'http://127.0.0.1:7777/', label: 'altro' });
		await new Promise((r) => setTimeout(r, 100));
		expect(src()).toBe(prima);
		// il sito ripartito (un server nuovo, un altro indirizzo): la finestra va al sito nuovo
		f.previewStore.riaggancia({ kind: 'url', value: 'http://127.0.0.1:7030/', label: 'altro' });
		await vi.waitFor(() => expect(document.querySelectorAll('iframe').length).toBeGreaterThan(0));
		await vi.waitFor(() =>
			expect(
				[...document.querySelectorAll('iframe')].some(
					(i) => i.getAttribute('src') === 'http://127.0.0.1:7030/'
				)
			).toBe(true)
		);
	} finally {
		ferma();
	}
});
