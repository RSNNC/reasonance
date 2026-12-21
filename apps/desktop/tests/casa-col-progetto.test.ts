import { test, expect, beforeEach, afterEach } from 'vitest';

/**
 * La casa col progetto (#426): una chat nuova che ha già la sua cartella mostra a destra il risultato del progetto, non «I tuoi
 * progetti». La logica, senza interfaccia: che cosa c'è da mostrare (valori stabili), quali esempi della casa, e che «Nuova chat»,
 * Ctrl N e una seconda `reasonance .` nello stesso progetto non spengono il sito che si sta guardando.
 */
import { cadenzaServer, Finestra } from '../src/lib/lavoro/finestra.svelte';
import {
	documentiDellaCartella,
	eUnDocumento,
	esempiDellaCasa,
	haLaPagina,
	statoDelProgetto,
	type FattiDelProgetto
} from '../src/lib/lavoro/progetto';
import type { UiMessage } from '../src/lib/chat/types';
import { ui } from '../src/lib/lavoro/stato.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { inUnaRadice } from './radice-effetti.svelte';

type Interni = { __TAURI_INTERNALS__?: unknown; __TAURI_EVENT_PLUGIN_INTERNALS__?: unknown };
const w = window as unknown as Interni;

const rust = {
	devServer: null as { pid: number; port: number; url: string } | null,
	comando: null as { manager: string; script: string; commandLine: string } | null,
	voci: [] as { name: string; is_dir: boolean }[],
	/** Quanto ci mette `dev_server_find` a rispondere: finché non risponde, il progetto non si sa dire. */
	lentoFind: null as Promise<void> | null,
	chiamate: [] as string[]
};

beforeEach(() => {
	rust.devServer = null;
	rust.comando = null;
	rust.voci = [];
	rust.lentoFind = null;
	rust.chiamate.length = 0;
	localStorage.clear();
	w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
	w.__TAURI_INTERNALS__ = {
		transformCallback: () => 1,
		unregisterCallback: () => {},
		invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
			rust.chiamate.push(cmd);
			if (cmd === 'dev_server_find') {
				await rust.lentoFind;
				return rust.devServer;
			}
			if (cmd === 'dev_server_suggest') return rust.comando;
			if (cmd === 'files_list') return rust.voci;
			if (cmd.startsWith('plugin:event|')) return 1;
			if (cmd === 'preview_serve')
				return args.upstream ? 'http://127.0.0.1:7001/' : 'http://127.0.0.1:7002/';
			return null;
		}
	};
	cadenzaServer.cerca = 60_000; // la ricerca gira una volta sola: la prova non aspetta il giro dopo
	cadenzaServer.trovato = 60_000;
});
afterEach(() => {
	delete w.__TAURI_INTERNALS__;
	delete w.__TAURI_EVENT_PLUGIN_INTERNALS__;
	cadenzaServer.cerca = 4000;
	cadenzaServer.trovato = 10_000;
});

const unMessaggio: UiMessage[] = [{ id: 'm1', role: 'user', blocks: [], at: 1 }];
const finito = () => new Promise((ok) => setTimeout(ok, 30));

/** La finestra aperta come con `reasonance .`: la chat vuota ha già la cartella, e la ricerca del progetto parte. */
async function aperta(cartella = '/progetti/ciclofficina') {
	const { valore: f, ferma } = inUnaRadice(() => {
		const f = new Finestra();
		f.collega();
		return f;
	});
	f.store.setProjectDir(f.store.currentId ?? '', cartella);
	await finito();
	return { f, ferma };
}

// ---------- i conti ----------

test('lo stato del progetto: un sito in vista vince, poi la ricerca, poi il comando, poi la pagina, poi niente', () => {
	const tutto: FattiDelProgetto = {
		sito: false,
		cercato: true,
		avviabile: false,
		conPagina: false,
		documenti: 0
	};
	expect(statoDelProgetto({ ...tutto, sito: true, cercato: false })).toBe('sito');
	expect(statoDelProgetto({ ...tutto, cercato: false, avviabile: true })).toBe('cerca');
	expect(statoDelProgetto({ ...tutto, avviabile: true, conPagina: true })).toBe('avviabile');
	expect(statoDelProgetto({ ...tutto, conPagina: true })).toBe('pagina');
	expect(statoDelProgetto(tutto)).toBe('vuota');
});

test('una cartella di documenti viene dopo la pagina e il sito: con una pagina o un comando il progetto è quello (#436)', () => {
	const tutto: FattiDelProgetto = {
		sito: false,
		cercato: true,
		avviabile: false,
		conPagina: false,
		documenti: 4
	};
	expect(statoDelProgetto(tutto)).toBe('documenti');
	expect(statoDelProgetto({ ...tutto, cercato: false })).toBe('cerca');
	expect(statoDelProgetto({ ...tutto, sito: true })).toBe('sito');
	expect(statoDelProgetto({ ...tutto, avviabile: true })).toBe('avviabile');
	expect(statoDelProgetto({ ...tutto, conPagina: true })).toBe('pagina');
});

test('che cosa conta come documento, e quando una cartella è «di documenti» (#436)', () => {
	for (const n of [
		'a.docx',
		'A.DOC',
		'b.odt',
		'c.rtf',
		'd.pdf',
		'e.xlsx',
		'f.ods',
		'g.pptx',
		'h.odp'
	])
		expect(eUnDocumento(n), n).toBe(true);
	// il testo semplice e i dati non sono documenti: un README ce l'ha ogni progetto di codice, un CSV ha i suoi esempi (i conti dalla banca)
	for (const n of [
		'README.md',
		'note.txt',
		'banca.csv',
		'dati.tsv',
		'foto.png',
		'docx',
		'a.docx.bak'
	])
		expect(eUnDocumento(n), n).toBe(false);
	const f = (name: string) => ({ name, is_dir: false });
	// tutti documenti: il primo dell'elenco è quello che «La cartella» apre
	expect(documentiDellaCartella([f('lettera.docx'), f('verbale.pdf')])).toEqual({
		documenti: 2,
		primo: 'lettera.docx'
	});
	// la casa di carte (Word, PDF, un foglio e il CSV della banca): tre documenti su quattro file
	expect(
		documentiDellaCartella([
			f('curriculum-2019.pdf'),
			f('curriculum.docx'),
			f('movimenti-2026.csv'),
			f('totali-per-mese.xlsx')
		])
	).toEqual({ documenti: 3, primo: 'curriculum-2019.pdf' });
	// meno della metà: una cartella di foto con un biglietto in PDF resta una cartella di foto
	expect(documentiDellaCartella([f('a.jpg'), f('b.jpg'), f('c.jpg'), f('biglietto.pdf')])).toEqual({
		documenti: 0,
		primo: null
	});
	// le cartelle e i file nascosti non contano; un progetto di codice non è una cartella di documenti
	expect(
		documentiDellaCartella([{ name: 'src', is_dir: true }, f('.DS_Store'), f('relazione.docx')])
	).toEqual({ documenti: 1, primo: 'relazione.docx' });
	expect(documentiDellaCartella([f('README.md'), f('package.json'), f('Cargo.toml')])).toEqual({
		documenti: 0,
		primo: null
	});
	expect(documentiDellaCartella([])).toEqual({ documenti: 0, primo: null });
});

test('gli esempi della casa: sul progetto se ha una pagina o un sito, di sempre se no, nessuno finché non si sa', () => {
	expect(esempiDellaCasa(null), 'senza cartella').toBe('generici');
	expect(esempiDellaCasa('vuota'), 'cartella vuota').toBe('generici');
	expect(esempiDellaCasa('cerca')).toBe('attesa');
	for (const s of ['sito', 'avviabile', 'pagina'] as const)
		expect(esempiDellaCasa(s), s).toBe('progetto');
	// una cartella di documenti ha i suoi, sui documenti (#436)
	expect(esempiDellaCasa('documenti')).toBe('documenti');
});

test('la pagina della cartella è un file index.html, non una cartella con quel nome', () => {
	expect(haLaPagina([{ name: 'index.html', is_dir: false }])).toBe(true);
	expect(haLaPagina([{ name: 'index.html', is_dir: true }])).toBe(false);
	expect(
		haLaPagina([
			{ name: 'Index.html', is_dir: false },
			{ name: 'a.txt', is_dir: false }
		])
	).toBe(false);
	expect(haLaPagina([])).toBe(false);
});

// ---------- che cosa mostra la finestra ----------

test('una chat vuota con la cartella ha il risultato; senza cartella no; con messaggi sì', async () => {
	const { f, ferma } = await aperta();
	expect(f.primaDomanda).toBe(true);
	expect(f.conRisultato).toBe(true);
	f.store.setProjectDir(f.store.currentId ?? '', undefined);
	expect(f.primaDomanda, 'senza cartella è la casa di sempre').toBe(false);
	expect(f.conRisultato).toBe(false);
	f.store.setMessages(f.store.currentId ?? '', unMessaggio);
	expect(f.primaDomanda).toBe(false);
	expect(f.conRisultato, 'a chat cominciata il risultato c’è, con o senza cartella').toBe(true);
	ferma();
});

test('il progetto si sa dire solo a ricerca finita: `cerca` prima, poi il sito acceso trovato nella cartella', async () => {
	let sblocca: () => void = () => {};
	rust.lentoFind = new Promise<void>((ok) => (sblocca = ok));
	rust.devServer = { pid: 7, port: 5173, url: 'http://127.0.0.1:5173/' };
	const { f, ferma } = await aperta();
	expect(f.statoProgetto).toBe('cerca');
	expect(f.esempi, 'finché non si sa, la lista non sceglie').toBe('attesa');
	sblocca();
	await finito();
	expect(f.statoProgetto).toBe('sito');
	expect(f.esempi).toBe('progetto');
	ferma();
});

test('un progetto che si avvia: «avviabile», con gli esempi sul progetto', async () => {
	rust.comando = { manager: 'npm', script: 'dev', commandLine: 'npm run dev' };
	const { f, ferma } = await aperta('/progetti/bottega');
	expect(f.statoProgetto).toBe('avviabile');
	expect(f.esempi).toBe('progetto');
	ferma();
});

test('una cartella con un index.html e nessun sito: «pagina», con gli esempi sul progetto', async () => {
	rust.voci = [
		{ name: 'css', is_dir: true },
		{ name: 'index.html', is_dir: false }
	];
	const { f, ferma } = await aperta('/progetti/sito-statico');
	expect(f.statoProgetto).toBe('pagina');
	expect(f.paginaNellaCartella).toBe(true);
	expect(f.esempi).toBe('progetto');
	ferma();
});

test('una cartella vuota: «vuota», con gli esempi di sempre', async () => {
	const { f, ferma } = await aperta('/progetti/orto');
	expect(f.statoProgetto).toBe('vuota');
	expect(f.esempi).toBe('generici');
	ferma();
});

test('una cartella di soli documenti, senza pagina né sito: «documenti», con i suoi esempi, e a destra si apre «La cartella» col primo documento (#436)', async () => {
	rust.voci = [
		{ name: 'lettera-amministratore.docx', is_dir: false },
		{ name: 'preventivo-bianchi.pdf', is_dir: false },
		{ name: 'verbale-assemblea-marzo.pdf', is_dir: false }
	];
	ui.fileScelto = null;
	const { f, ferma } = await aperta('/progetti/condominio');
	expect(f.statoProgetto).toBe('documenti');
	expect(f.documentiNellaCartella).toBe(3);
	expect(f.esempi).toBe('documenti');
	// «La cartella» è la vista aperta, senza scrivere la scelta ricordata della persona, e il primo documento è quello scelto
	expect(preferences.panelTab).toBe('code');
	expect(
		localStorage.getItem('reasonance-panel-tab'),
		'la scelta della persona non si tocca'
	).toBeNull();
	expect(ui.fileScelto).toEqual({ percorso: 'lettera-amministratore.docx' });
	ferma();
});

test('una cartella di documenti con una pagina, o col comando per avviarla, è il suo progetto: non «documenti» (#436)', async () => {
	rust.voci = [
		{ name: 'index.html', is_dir: false },
		{ name: 'relazione.docx', is_dir: false }
	];
	const a = await aperta('/progetti/relazione-e-pagina');
	expect(a.f.statoProgetto).toBe('pagina');
	expect(a.f.esempi).toBe('progetto');
	a.ferma();
	rust.voci = [{ name: 'relazione.docx', is_dir: false }];
	rust.comando = { manager: 'npm', script: 'dev', commandLine: 'npm run dev' };
	const b = await aperta('/progetti/relazione-e-comando');
	expect(b.f.statoProgetto).toBe('avviabile');
	b.ferma();
});

test('la cartella di documenti resta tale dopo la prima domanda, anche se l’agente ci scrive altri file (#436)', async () => {
	rust.voci = [
		{ name: 'a.docx', is_dir: false },
		{ name: 'b.pdf', is_dir: false }
	];
	const { f, ferma } = await aperta('/progetti/pratiche');
	expect(f.statoProgetto).toBe('documenti');
	f.store.setMessages(f.store.currentId ?? '', unMessaggio);
	// l'agente scrive tre CSV: i documenti non sono più la metà dei file, ma le viste e le parole non cambiano sotto le mani della persona
	rust.voci = [
		...rust.voci,
		{ name: 'x.csv', is_dir: false },
		{ name: 'y.csv', is_dir: false },
		{ name: 'z.csv', is_dir: false }
	];
	await f.fermaServer();
	await finito();
	expect(f.statoProgetto).toBe('documenti');
	ferma();
});

test('senza cartella la casa ha gli esempi di sempre', async () => {
	const { valore: f, ferma } = inUnaRadice(() => {
		const f = new Finestra();
		f.collega();
		return f;
	});
	await finito();
	expect(f.primaDomanda).toBe(false);
	expect(f.esempi).toBe('generici');
	ferma();
});

test('cambiando cartella la ricerca ricomincia: lo stato di una non resta all’altra', async () => {
	rust.voci = [{ name: 'index.html', is_dir: false }];
	const { f, ferma } = await aperta('/progetti/sito-statico');
	expect(f.statoProgetto).toBe('pagina');
	rust.voci = [];
	f.store.setProjectDir(f.store.currentId ?? '', '/progetti/orto');
	await finito();
	expect(f.statoProgetto).toBe('vuota');
	ferma();
});

// ---------- «Nuova chat» e Ctrl N non spengono il sito ----------

const sito = {
	kind: 'url',
	value: 'http://127.0.0.1:7001/',
	label: 'http://127.0.0.1:5173'
} as const;

test('#426 Ctrl N dalla casa col progetto: la cartella resta e il sito che si guarda non si spegne', async () => {
	const { f, ferma } = await aperta();
	f.previewStore.setSource(sito);
	const chat = f.store.currentId;
	f.nuova();
	expect(f.store.currentId, 'riusa la chat vuota').toBe(chat);
	expect(f.store.current?.projectDir).toBe('/progetti/ciclofficina');
	expect(f.previewStore.source, 'il sito resta').toEqual(sito);
	expect(f.primaDomanda).toBe(true);
	ferma();
});

test('#426 una chat nuova da una chat cominciata nello stesso progetto: il sito resta (è di quel progetto)', async () => {
	const { f, ferma } = await aperta();
	const prima = f.store.currentId ?? '';
	f.store.setMessages(prima, unMessaggio);
	f.previewStore.setSource(sito);
	f.nuova();
	expect(f.store.currentId).not.toBe(prima);
	expect(f.store.current?.projectDir).toBe('/progetti/ciclofficina');
	expect(f.previewStore.source).toEqual(sito);
	ferma();
});

test('#426 dalla casa senza cartella «Nuova chat» non ha un sito da tenere: il risultato si svuota come prima', async () => {
	const { f, ferma } = await aperta();
	f.casa();
	await finito();
	f.previewStore.setSource(sito);
	f.nuova();
	expect(f.store.current?.projectDir).toBeUndefined();
	expect(f.previewStore.source).toBeNull();
	ferma();
});

test('#426 il sito spento dalla persona resta spento con Ctrl N, e una pagina scritta dopo non lo riaccende', async () => {
	const { f, ferma } = await aperta();
	f.previewStore.setSource(sito);
	await f.fermaServer(); // «Spegni il sito»
	expect(f.previewStore.source).toBeNull();
	f.nuova();
	expect(f.previewStore.source).toBeNull();
	await f.paginaScritta('/progetti/ciclofficina');
	expect(f.previewStore.source, 'la persona l’aveva spento: non torna da sola').toBeNull();
	ferma();
});

test('#426 la stessa cartella chiesta di nuovo dal terminale non spegne il sito; un’altra sì', async () => {
	const { f, ferma } = await aperta();
	f.previewStore.setSource(sito);
	f.apriDaFuori({ cartella: '/progetti/ciclofficina', chiesto: '.', problema: null });
	expect(f.previewStore.source).toEqual(sito);
	f.apriDaFuori({ cartella: '/progetti/altro', chiesto: '/progetti/altro', problema: null });
	expect(f.previewStore.source).toBeNull();
	expect(f.store.current?.projectDir).toBe('/progetti/altro');
	ferma();
});

test('#426 un’altra cartella scelta alla chat vuota («Dove lavoriamo»): il sito che si guardava era dell’altra, e la ricerca ricomincia', async () => {
	const { f, ferma } = await aperta();
	f.previewStore.setSource(sito);
	f.store.setProjectDir(f.store.currentId ?? '', '/progetti/altro');
	await finito();
	expect(f.previewStore.source, 'il sito di prima non resta sotto la cartella nuova').toBeNull();
	expect(f.statoProgetto).toBe('vuota');
	ferma();
});

test('#426 la stessa cartella riscritta (nessun cambio) non tocca il sito', async () => {
	const { f, ferma } = await aperta();
	f.previewStore.setSource(sito);
	f.store.setProjectDir(f.store.currentId ?? '', '/progetti/ciclofficina');
	await finito();
	expect(f.previewStore.source).toEqual(sito);
	ferma();
});

// ---------- «I tuoi progetti» ----------

test('#426 «I tuoi progetti» del menu porta alla casa senza cartella, con il risultato vuoto', async () => {
	const { f, ferma } = await aperta();
	const chat = f.store.currentId;
	f.previewStore.setSource(sito);
	f.casa();
	await finito();
	expect(f.store.currentId, 'riusa la chat vuota').toBe(chat);
	expect(f.store.current?.projectDir, 'una cartella nuova').toBeUndefined();
	expect(f.primaDomanda).toBe(false);
	expect(f.previewStore.source).toBeNull();
	// già nella casa: non cambia niente
	f.previewStore.setSource(sito);
	f.casa();
	expect(f.previewStore.source).toEqual(sito);
	ferma();
});

test('#426 «I tuoi progetti» con la casa col progetto in vista: il risultato esce com’è (sito, cartella, stato) e si azzera a uscita finita', async () => {
	rust.comando = { manager: 'npm', script: 'dev', commandLine: 'npm run dev' };
	const { f, ferma } = await aperta('/progetti/bottega');
	expect(f.statoProgetto).toBe('avviabile');
	ui.primaVista = true; // la casa col progetto è quella che si vede: il passaggio fa sfumare il risultato
	try {
		f.casa();
		await finito();
		expect(f.store.current?.projectDir, 'la chat è già senza cartella').toBeUndefined();
		expect(f.risultatoCartella, 'il risultato che esce è ancora del suo progetto').toBe(
			'/progetti/bottega'
		);
		expect(f.statoProgetto, 'non diventa «niente da mostrare» mentre sfuma').toBe('avviabile');
		expect(f.devSuggestion).not.toBeNull();
		ui.primaVista = false; // l'uscita è finita
		await finito();
		expect(f.risultatoCartella).toBeUndefined();
		expect(f.devSuggestion).toBeNull();
	} finally {
		ui.primaVista = false;
		ferma();
	}
});

test('#426 «I tuoi progetti» col sito in vista: la pagina resta finché il risultato esce, poi si svuota', async () => {
	const { f, ferma } = await aperta();
	f.previewStore.setSource(sito);
	ui.primaVista = true;
	try {
		f.casa();
		await finito();
		expect(f.previewStore.source, 'la pagina esce com’era').toEqual(sito);
		ui.primaVista = false;
		await finito();
		expect(f.previewStore.source).toBeNull();
	} finally {
		ui.primaVista = false;
		ferma();
	}
});

test('#426 «I tuoi progetti» da una chat cominciata apre una chat vuota senza cartella; la chat di prima resta com’è', async () => {
	const { f, ferma } = await aperta();
	const prima = f.store.currentId ?? '';
	f.store.setMessages(prima, unMessaggio);
	f.casa();
	expect(f.store.currentId).not.toBe(prima);
	expect(f.store.current?.messages).toHaveLength(0);
	expect(f.store.current?.projectDir).toBeUndefined();
	expect(f.store.chats.find((c) => c.id === prima)?.projectDir).toBe('/progetti/ciclofficina');
	ferma();
});
