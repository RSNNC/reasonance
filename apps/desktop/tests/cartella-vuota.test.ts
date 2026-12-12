import { test, expect, beforeEach, afterEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

// Revisione estetica, secondo sguardo, c N1: la cartella vuota (per esempio dopo il ritorno a prima del lavoro) non invita a
// «toccare un file a sinistra», perché a sinistra non c'è niente. Dice com'è: la riga quieta della cartella vuota.
let listFor: (base: string) => { name: string; is_dir: boolean }[] = () => [];

// Il finto Tauri è `window.__TAURI_INTERNALS__`, non un `vi.mock` di moduli (#409): vedi `panel-races.test.ts`. Nel giro intero sotto carico
// il mock di moduli non si applicava a tutti i file insieme (qui: «I file del progetto si sfogliano nell'app desktop», `invoke` vero)
// e il finto sulla finestra no.
type Interni = { __TAURI_INTERNALS__?: unknown };
const w = window as unknown as Interni;
const invoke = (cmd: string, args: { base: string; rel: string; percorsi?: string[] }) => {
	if (cmd === 'files_list') return Promise.resolve(listFor(args.base));
	if (cmd === 'files_trova')
		return Promise.resolve(
			(args.percorsi ?? []).map((rel) => ({ stato: 'dentro', rel, natura: 'testo' }))
		);
	return Promise.resolve(undefined);
};

import Cartella from '../src/lib/interfaccia/risultato/Cartella.svelte';

beforeEach(async () => {
	w.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke };
	await page.viewport(1100, 700);
});

afterEach(() => {
	delete w.__TAURI_INTERNALS__;
});

test('c N1: la cartella vuota dice che è vuota e non invita a toccare un file', async () => {
	listFor = () => [];
	const screen = await render(Cartella, { base: '/vuota' });
	await expect.element(screen.getByText('La cartella è ancora vuota.')).toBeVisible();
	await expect.element(screen.getByText(/Tocca un file/)).not.toBeInTheDocument();
	// niente invito nemmeno nella testata del lettore
	expect(document.querySelector('.lettore__invito')).toBeNull();
});

test('c N1: con dei file l’invito resta, e la cartella non si dice vuota', async () => {
	listFor = () => [{ name: 'a.txt', is_dir: false }];
	const screen = await render(Cartella, { base: '/piena' });
	await expect.element(screen.getByRole('treeitem', { name: 'a.txt' })).toBeVisible();
	await expect.element(screen.getByText('Tocca un file a sinistra per guardarlo.')).toBeVisible();
	await expect.element(screen.getByText('Tocca un file per guardarlo')).toBeVisible();
	await expect.element(screen.getByText('La cartella è ancora vuota.')).not.toBeInTheDocument();
});
