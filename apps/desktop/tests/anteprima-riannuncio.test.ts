import { test, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * Il server del sito si spegne e riparte (#286). Claude Code spegne i suoi processi a fine turno: l'agente, al turno dopo, lo
 * riavvia e lo riannuncia («il server è su localhost:5173»). Prima l'annuncio si ignorava per sempre (un URL già visto, e una
 * pagina già in vista), e l'anteprima restava sulla pagina vecchia, morta, finché non si riavviava l'app. Ora: se la pagina in
 * vista è quella che quello stesso annuncio aveva aperto, il riannuncio la riaggancia al server nuovo e la ricarica; la scelta
 * della persona (un'altra pagina, il sito spento a mano) non si tocca mai.
 */
import { cadenzaServer, Finestra } from '../src/lib/lavoro/finestra.svelte';
import { avvisi, togli } from '../src/lib/avvisi.svelte';
import { inUnaRadice } from './radice-effetti.svelte';

type Interni = { __TAURI_INTERNALS__?: unknown; __TAURI_EVENT_PLUGIN_INTERNALS__?: unknown };
const w = window as unknown as Interni;

const rust = {
	/** Chi risponde a `preview_serve` con `upstream`: l'URL del nostro proxy, o rifiuta (il server è morto). */
	upstream: (_u: string): string | Error => 'http://127.0.0.1:7001/',
	/** Il server del progetto riconosciuto dalla cartella (`dev_server_find`), o niente. */
	devServer: null as { pid: number; port: number; url: string } | null,
	chiamate: [] as Array<{ cmd: string; args: Record<string, unknown> }>
};

beforeEach(() => {
	rust.chiamate.length = 0;
	rust.upstream = () => 'http://127.0.0.1:7001/';
	rust.devServer = null;
	w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
	w.__TAURI_INTERNALS__ = {
		transformCallback: () => 1,
		unregisterCallback: () => {},
		invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
			rust.chiamate.push({ cmd, args });
			if (cmd === 'dev_server_find') return rust.devServer;
			if (cmd.startsWith('plugin:event|')) return 1;
			if (cmd === 'preview_serve') {
				if (args.upstream) {
					const r = rust.upstream(String(args.upstream));
					if (r instanceof Error) throw r;
					return r;
				}
				return 'http://127.0.0.1:7002/';
			}
			return null;
		}
	};
});
afterEach(() => {
	delete w.__TAURI_INTERNALS__;
	delete w.__TAURI_EVENT_PLUGIN_INTERNALS__;
	for (const a of [...avvisi]) togli(a.id);
});

const serveUpstream = () =>
	rust.chiamate.filter((c) => c.cmd === 'preview_serve' && c.args.upstream).length;
const ANNUNCIO = 'http://127.0.0.1:5173';

async function conLaChat() {
	const f = new Finestra();
	f.store.setProjectDir(f.store.currentId ?? '', '/progetti/negozio');
	return f;
}

test('#286 il primo annuncio apre l’anteprima sul server dell’agente', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	expect(f.previewStore.source).toMatchObject({
		kind: 'url',
		value: 'http://127.0.0.1:7001/',
		label: ANNUNCIO
	});
});

test('#286 il riannuncio: il server è ripartito (un altro proxy), la pagina si riaggancia al nuovo', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	rust.upstream = () => 'http://127.0.0.1:7003/'; // il server riparte: un proxy nuovo, un'altra porta
	await f.serverLocale(ANNUNCIO);
	expect(serveUpstream(), 'il riannuncio non si ignora più').toBe(2);
	expect(f.previewStore.source?.value).toBe('http://127.0.0.1:7003/');
});

test('#286 il riannuncio con lo stesso indirizzo ricarica comunque la pagina (il server è lo stesso, la pagina era morta)', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	const giro = f.previewStore.giroRicarica;
	await f.serverLocale(ANNUNCIO);
	expect(f.previewStore.source?.value).toBe('http://127.0.0.1:7001/');
	expect(f.previewStore.giroRicarica, 'chi mostra la pagina la ricarica').toBe(giro + 1);
});

test('#286 le parti indicate dalla persona restano dopo che la pagina si riaggancia', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	f.previewStore.applySelection({ selector: 'h1.titolo', tag: 'h1', text: 'Ciao' } as never, true);
	await f.serverLocale(ANNUNCIO);
	expect(f.previewStore.selected.map((s) => s.selector)).toEqual(['h1.titolo']);
	expect(f.previewStore.ready, 'la pagina nuova deve dire di essere pronta').toBe(false);
});

test('#286 il server riannunciato è morto: si servono i file della cartella, al posto della pagina morta', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	rust.upstream = () => new Error('Connection refused');
	await f.serverLocale(ANNUNCIO);
	expect(f.previewStore.source).toMatchObject({
		kind: 'folder',
		value: 'http://127.0.0.1:7002/',
		path: '/progetti/negozio'
	});
});

test('#286 una pagina scelta dalla persona non si tocca: il riannuncio non la sostituisce', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	// la persona apre un’altra pagina (un indirizzo suo)
	f.previewStore.setSource({
		kind: 'url',
		value: 'http://127.0.0.1:7009/',
		label: 'http://127.0.0.1:9000'
	});
	const prima = serveUpstream();
	await f.serverLocale(ANNUNCIO);
	expect(serveUpstream()).toBe(prima);
	expect(f.previewStore.source?.value).toBe('http://127.0.0.1:7009/');
});

test('#286 il sito spento dalla persona non torna da solo con un riannuncio', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	f.previewStore.setSource(null); // «Spegni il sito»
	const prima = serveUpstream();
	await f.serverLocale(ANNUNCIO);
	expect(serveUpstream()).toBe(prima);
	expect(f.previewStore.source).toBeNull();
});

test('#286 un altro server annunciato mentre quello di prima è in vista non lo scavalca', async () => {
	// un frontend e un’API: la seconda porta annunciata non prende il posto della prima (come prima)
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	await f.serverLocale('http://127.0.0.1:3000');
	expect(f.previewStore.source?.label).toBe(ANNUNCIO);
});

test('#286 una pagina chiusa mentre il server del progetto è già noto non si riapre da sola a ogni giro di ricerca', async () => {
	// la ricerca del server del progetto gira ogni pochi secondi anche dopo che l'ha trovato (per ritrovarlo se riparte): la
	// prima volta apre la pagina da sola, ma se poi la persona l'ha chiusa (o l'indirizzo che ha scritto non si apre) non
	// gliela rimette davanti ogni 10 secondi. È la guardia `if (prima) return;` di `#cercaServer`.
	cadenzaServer.cerca = 30;
	cadenzaServer.trovato = 30;
	rust.devServer = { pid: 111, port: 5173, url: 'http://127.0.0.1:5173/' };
	const { valore: f, ferma } = inUnaRadice(() => {
		const f = new Finestra();
		f.store.setProjectDir(f.store.currentId ?? '', '/progetti/negozio');
		f.collega();
		return f;
	});
	try {
		await vi.waitFor(() => expect(f.previewStore.source).not.toBeNull(), { timeout: 3000 });
		expect(f.devServer?.pid).toBe(111);
		f.previewStore.setSource(null); // la persona la chiude
		const prima = serveUpstream();
		await new Promise((r) => setTimeout(r, 400)); // una dozzina di giri
		expect(serveUpstream(), 'nessuna riapertura').toBe(prima);
		expect(f.previewStore.source).toBeNull();
	} finally {
		ferma();
		cadenzaServer.cerca = 4000;
		cadenzaServer.trovato = 10_000;
	}
});

test('#425 il sito acceso dall’agente prende il posto della pagina che la ricerca del progetto aveva aperto da sola', async () => {
	// aperta dal terminale nel progetto, la ricerca trova un server con la cwd del progetto e apre la sua pagina da sola; poi la
	// persona chiede il sito, l'agente lo accende e lo dice: è quello che lei vuole vedere, non la pagina trovata prima
	cadenzaServer.cerca = 30;
	cadenzaServer.trovato = 30;
	rust.devServer = { pid: 111, port: 38169, url: 'http://127.0.0.1:38169' };
	rust.upstream = (u) =>
		u.includes('38169') ? 'http://127.0.0.1:7004/' : 'http://127.0.0.1:7001/';
	const { valore: f, ferma } = inUnaRadice(() => {
		const f = new Finestra();
		f.store.setProjectDir(f.store.currentId ?? '', '/progetti/negozio');
		f.collega();
		return f;
	});
	try {
		await vi.waitFor(() => expect(f.previewStore.source?.value).toBe('http://127.0.0.1:7004/'), {
			timeout: 3000
		});
		await f.serverLocale('http://127.0.0.1:8765');
		expect(f.previewStore.source).toMatchObject({
			kind: 'url',
			value: 'http://127.0.0.1:7001/',
			label: 'http://127.0.0.1:8765'
		});
		// e la ricerca, che continua a girare, non la rimette com'era
		await new Promise((r) => setTimeout(r, 200));
		expect(f.previewStore.source?.label).toBe('http://127.0.0.1:8765');
	} finally {
		ferma();
		cadenzaServer.cerca = 4000;
		cadenzaServer.trovato = 10_000;
	}
});

test('#425 il sito dell’agente con lo stesso indirizzo della pagina trovata dalla ricerca la ricarica (se no resta «non pronta»)', async () => {
	// il proxy dà lo stesso indirizzo per la pagina della ricerca e per il sito annunciato: la cornice non si ricaricherebbe da
	// sola, il ponte non direbbe più «pronta» e «Indica una parte» resterebbe spento (luoghi.spec «i luoghi della pagina»)
	cadenzaServer.cerca = 30;
	cadenzaServer.trovato = 30;
	rust.devServer = { pid: 111, port: 5173, url: 'http://127.0.0.1:5173/' };
	rust.upstream = () => 'http://127.0.0.1:7001/';
	const { valore: f, ferma } = inUnaRadice(() => {
		const f = new Finestra();
		f.store.setProjectDir(f.store.currentId ?? '', '/progetti/ristorante');
		f.collega();
		return f;
	});
	try {
		await vi.waitFor(() => expect(f.previewStore.source?.value).toBe('http://127.0.0.1:7001/'), {
			timeout: 3000
		});
		f.previewStore.setReady();
		const giro = f.previewStore.giroRicarica;
		await f.serverLocale('http://127.0.0.1:5173');
		expect(f.previewStore.source?.label).toBe('http://127.0.0.1:5173');
		expect(f.previewStore.giroRicarica, 'chi mostra la pagina la ricarica').toBe(giro + 1);
	} finally {
		ferma();
		cadenzaServer.cerca = 4000;
		cadenzaServer.trovato = 10_000;
	}
});

test('#425 il link a un sito del computer in una risposta lo apre nell’anteprima e la ricerca non lo scalza', async () => {
	const f = await conLaChat();
	await f.apriSito('http://localhost:8765/');
	expect(f.previewStore.source).toMatchObject({ kind: 'url', label: 'http://localhost:8765/' });
	// un annuncio dopo non prende il posto della scelta della persona
	await f.serverLocale('http://127.0.0.1:3000');
	expect(f.previewStore.source?.label).toBe('http://localhost:8765/');
});

// #429: «Apri il collegamento in una nuova finestra» (menu di WebKit), `window.open`, `target="_blank"`: il lato Rust passa l'indirizzo
const staccate = () =>
	rust.chiamate.filter((c) => c.cmd === 'preview_detach').map((c) => c.args.url);
const nelBrowser = () =>
	rust.chiamate.filter((c) => c.cmd === 'plugin:opener|open_url').map((c) => c.args.url);

test('#429 un link del sito in anteprima, aperto in una nuova finestra, va «In una finestra» così com’è', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO); // la pagina in vista: il nostro server dell'anteprima su 7001
	await f.apriInUnaFinestra('http://127.0.0.1:7001/orari.html');
	expect(staccate()).toEqual(['http://127.0.0.1:7001/orari.html']);
	expect(f.staccata).toBe(true);
	expect(nelBrowser()).toEqual([]);
});

test('#429 un sito di questo computer che non è in anteprima passa dal server dell’anteprima', async () => {
	const f = await conLaChat();
	rust.upstream = () => 'http://127.0.0.1:7005/';
	await f.apriInUnaFinestra('http://localhost:8765/');
	expect(staccate()).toEqual(['http://127.0.0.1:7005/']);
	expect(nelBrowser()).toEqual([]);
});

test('#429 un sito di fuori va al browser del sistema, non in una finestra di Reasonance', async () => {
	const f = await conLaChat();
	await f.apriInUnaFinestra('https://reasonance.build/');
	expect(staccate()).toEqual([]);
	expect(nelBrowser()).toEqual(['https://reasonance.build/']);
});

// #426 (la giornata tipo in una cartella vuota, 18/12/2026): «Se Claude fa una pagina, compare qui da sola», lo promette il pannello. Prima
// compariva solo un sito annunciato col suo indirizzo: la pagina scritta nella cartella non la guardava nessuno.
const servite = () =>
	rust.chiamate.filter((c) => c.cmd === 'preview_serve' && c.args.folder).map((c) => c.args.folder);

test('#426 la pagina scritta dal turno compare da sola, se il risultato non ne ha una', async () => {
	const f = await conLaChat();
	await f.paginaScritta('/progetti/negozio');
	expect(servite()).toEqual(['/progetti/negozio']);
	expect(f.previewStore.source).toMatchObject({ kind: 'folder', path: '/progetti/negozio' });
});

test('#426 una pagina già in vista non si tocca, né una cartella di un’altra chat', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	await f.paginaScritta('/progetti/negozio');
	expect(f.previewStore.source?.value).toBe('http://127.0.0.1:7001/');
	const g = await conLaChat();
	await g.paginaScritta('/progetti/un-altro');
	expect(g.previewStore.source).toBeNull();
	expect(servite()).toEqual([]);
});

test('#426 il sito spento dalla persona non si riaccende da solo con la pagina del turno dopo', async () => {
	const f = await conLaChat();
	await f.serverLocale(ANNUNCIO);
	await f.fermaServer();
	await f.paginaScritta('/progetti/negozio');
	expect(f.previewStore.source).toBeNull();
});

test('#426 il sito che l’agente annuncia dopo prende il posto della pagina comparsa da sola', async () => {
	const f = await conLaChat();
	await f.paginaScritta('/progetti/negozio');
	await f.serverLocale(ANNUNCIO);
	expect(f.previewStore.source).toMatchObject({ kind: 'url', label: ANNUNCIO });
});
