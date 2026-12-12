import { beforeEach, expect, test } from 'vitest';

// «Guarda com'era» (#387): lo stato di ciò che si guarda. Il lato Rust (`ripristino_albero`, `preview_serve_punto`) qui è
// un finto che risponde a mano; che cosa fa davvero lo provano `ripristino.rs`, `static-server` e la prova dell'app vera.

const chiamate: { cmd: string; args?: Record<string, unknown> }[] = [];
type Risposta = (args: Record<string, unknown>) => unknown | Promise<unknown>;
const risposte: Record<string, Risposta> = {};
// Il finto Tauri è `window.__TAURI_INTERNALS__`, non un `vi.mock` di moduli (#409): vedi `panel-races.test.ts`. Nel giro intero sotto carico
// il mock di moduli non si applicava a tutti i file insieme (qui: «I file del progetto si sfogliano nell'app desktop», `invoke` vero)
// e il finto sulla finestra no.
type Interni = { __TAURI_INTERNALS__?: unknown };
const w = window as unknown as Interni;
const invoke = (cmd: string, args?: Record<string, unknown>) => {
	chiamate.push({ cmd, ...(args ? { args } : {}) });
	const r = risposte[cmd];
	return r ? Promise.resolve().then(() => r(args ?? {})) : Promise.resolve(null);
};
w.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke };

import { passato } from '../src/lib/lavoro/passato.svelte';

const albero = (...file: string[]) => ({
	creato: 1_700_000_000_000,
	file: file.map((percorso) => ({ percorso, byte: 5, modificato: 0, siLegge: true })),
	cartelle: []
});
const G = (punto: string) => ({
	id: `d-${punto}`,
	punto,
	cartella: '/p/sito',
	at: 1_700_000_000_000
});

beforeEach(() => {
	chiamate.length = 0;
	for (const k of Object.keys(risposte)) delete risposte[k];
	passato.torna({ silenzio: true });
});

test('un sito statico: la sua pagina di allora la serve il lato Rust, in sola lettura', async () => {
	risposte['ripristino_albero'] = () => albero('index.html', 'stile.css');
	risposte['preview_serve_punto'] = () => '/dev/com-era/p1/';
	await passato.guarda(G('p1'));
	expect(passato.pagina).toBe('si');
	expect(passato.url).toBe('/dev/com-era/p1/');
	expect(passato.guardato?.id).toBe('d-p1');
	expect(chiamate.map((c) => c.cmd)).toEqual(['ripristino_albero', 'preview_serve_punto']);
	expect(chiamate[1]!.args).toEqual({ cartella: '/p/sito', punto: 'p1' });
});

test('senza una pagina da ridisegnare si dice perché, e non si serve niente', async () => {
	for (const [file, perche] of [
		[[], 'vuota'],
		[['index.html', 'package.json'], 'da-costruire'],
		[['note.md'], 'nessuna']
	] as const) {
		risposte['ripristino_albero'] = () => albero(...file);
		await passato.guarda(G('p2'));
		expect(passato.pagina).toBe(perche);
		expect(passato.url).toBe('');
	}
	expect(chiamate.some((c) => c.cmd === 'preview_serve_punto')).toBe(false);
});

test('il punto che non c’è più lo dice con le parole del lato Rust, e si può tornare ad adesso', async () => {
	risposte['ripristino_albero'] = () => {
		throw "Questo punto di ripristino non c'è più: Reasonance tiene gli ultimi 100 punti di questa cartella.";
	};
	await passato.guarda(G('vecchio'));
	expect(passato.pagina).toBe('errore');
	expect(passato.errore).toMatch(/non c'è più/);
	expect(passato.guardato).not.toBeNull();
	passato.torna();
	expect(passato.guardato).toBeNull();
	expect(passato.errore).toBe('');
});

test('guardare un altro punto prima che il primo sia arrivato: vale l’ultimo', async () => {
	let sblocca = () => {};
	risposte['ripristino_albero'] = (a) =>
		a.punto === 'lento'
			? new Promise((ok) => (sblocca = () => ok(albero('index.html'))))
			: albero('note.md');
	const primo = passato.guarda(G('lento'));
	await passato.guarda(G('veloce'));
	sblocca();
	await primo;
	expect(passato.guardato?.punto).toBe('veloce');
	expect(passato.pagina).toBe('nessuna'); // non quella del punto lento, arrivato dopo
	expect(passato.url).toBe('');
});

test('tornare ad adesso spegne il server di allora e lo dimentica', async () => {
	risposte['ripristino_albero'] = () => albero('index.html');
	risposte['preview_serve_punto'] = () => '/dev/com-era/p1/';
	await passato.guarda(G('p1'));
	chiamate.length = 0;
	passato.torna();
	expect(passato.guardato).toBeNull();
	expect(passato.url).toBe('');
	expect(chiamate.map((c) => c.cmd)).toEqual(['preview_serve_punto_stop']);
	// tornare di nuovo non fa niente
	chiamate.length = 0;
	passato.torna();
	expect(chiamate).toEqual([]);
});

test('tornando ad adesso si ricorda quale punto si guardava e se lo si è detto (il fuoco torna lì)', async () => {
	risposte['ripristino_albero'] = () => albero('index.html');
	risposte['preview_serve_punto'] = () => '/dev/com-era/p1/';
	await passato.guarda(G('p1'));
	const prima = passato.ritorno?.giro ?? 0;
	passato.torna();
	expect(passato.ritorno).toMatchObject({ id: 'd-p1', silenzio: false });
	expect(passato.ritorno!.giro).toBeGreaterThan(prima);
	await passato.guarda(G('p2'));
	passato.torna({ silenzio: true });
	expect(passato.ritorno).toMatchObject({ id: 'd-p2', silenzio: true });
	// senza niente da guardare non si ritorna da nessuna parte
	const giro = passato.ritorno!.giro;
	passato.torna();
	expect(passato.ritorno!.giro).toBe(giro);
});
