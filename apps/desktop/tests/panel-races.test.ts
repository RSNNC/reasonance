import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

// Le corse del Codice (#126): risposte che arrivano fuori ordine non sovrascrivono lo stato corrente. `invoke` finto
// con promesse governate a mano per forzare l'ordine; `inTauri` vero, così il Codice monta davvero (nel browser
// direbbe «si sfogliano nell'app desktop»).
//
// Il finto Tauri è `window.__TAURI_INTERNALS__`, non un `vi.mock` di `@tauri-apps/api/core` e di `transport/cli` (#409):
// con `vi.mock` il browser di vitest serve i moduli finti con una regola di rete (`page.context().route`) registrata per
// ogni file di prova, e nei giri interi, con tanti file in parallelo, il Codice si montava con l'`inTauri()` vero: «I file
// del progetto si sfogliano nell'app desktop», niente albero, e tutte e due le prove del file cadevano. Il finto sulla
// finestra non passa dalla rete: è di questa pagina e basta. `inTauri()` e `invoke()` veri lo leggono.
const reads = new Map<string, (v: string) => void>();
let listFor: (base: string) => { name: string; is_dir: boolean }[] = () => [];

type Interni = { __TAURI_INTERNALS__?: unknown };
const w = window as unknown as Interni;
const invoke = (cmd: string, args: { base: string; rel: string; percorsi?: string[] }) => {
	if (cmd === 'files_list') return Promise.resolve(listFor(args.base));
	// che cosa è un file (#376): qui tutti testo, il Codice poi li legge
	if (cmd === 'files_trova')
		return Promise.resolve(
			(args.percorsi ?? []).map((rel) => ({ stato: 'dentro', rel, natura: 'testo' }))
		);
	if (cmd === 'files_read')
		return new Promise<string>((resolve) => reads.set(`${args.base}:${args.rel}`, resolve));
	return Promise.resolve(undefined);
};

import PalcoCodice from '../src/lib/interfaccia/risultato/Cartella.svelte';

beforeEach(async () => {
	w.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke };
	// alla finestra piccola il file aperto prende tutto il posto e l'albero si nasconde: qui serve largo
	await page.viewport(1100, 700);
	reads.clear();
	listFor = () => [
		{ name: 'a.txt', is_dir: false },
		{ name: 'b.txt', is_dir: false }
	];
});

afterEach(() => {
	delete w.__TAURI_INTERNALS__;
});

test('Codice: una lettura che arriva tardi non sovrascrive il file aperto dopo (#126)', async () => {
	const screen = await render(PalcoCodice, { base: '/proj' });

	const a = screen.getByRole('treeitem', { name: 'a.txt' });
	const b = screen.getByRole('treeitem', { name: 'b.txt' });
	await expect.element(a).toBeVisible();

	// Apri A (lento), poi B (veloce).
	await a.click();
	await b.click();
	await vi.waitFor(() => {
		if (!reads.has('/proj:a.txt') || !reads.has('/proj:b.txt'))
			throw new Error('letture non partite');
	});

	// B risponde PRIMA, poi A (tardiva): deve restare B.
	reads.get('/proj:b.txt')!('CONTENUTO B');
	reads.get('/proj:a.txt')!('CONTENUTO A');

	await expect.element(screen.getByText(/CONTENUTO B/).first()).toBeVisible();
	await expect.element(screen.getByText(/CONTENUTO A/)).not.toBeInTheDocument();
	await expect.element(b).toHaveAttribute('aria-current', 'true');
});

test('Codice: cambiando progetto, la lettura in volo del progetto di prima si butta via (#126)', async () => {
	const screen = await render(PalcoCodice, { base: '/vecchio' });
	await screen.getByRole('treeitem', { name: 'a.txt' }).click();
	await vi.waitFor(() => {
		if (!reads.has('/vecchio:a.txt')) throw new Error('lettura non partita');
	});

	listFor = () => [{ name: 'nuovo.txt', is_dir: false }];
	await screen.rerender({ base: '/nuovo' });
	await expect.element(screen.getByRole('treeitem', { name: 'nuovo.txt' })).toBeVisible();

	// la risposta tardiva del progetto vecchio non si mostra nel nuovo
	reads.get('/vecchio:a.txt')!('DEL PROGETTO VECCHIO');
	await new Promise((r) => setTimeout(r, 50));
	await expect.element(screen.getByText(/DEL PROGETTO VECCHIO/)).not.toBeInTheDocument();
	await expect.element(screen.getByText('Tocca un file a sinistra per guardarlo.')).toBeVisible();
});
