import { test, expect, beforeEach, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { CliId, CliProbe } from '../src/lib/transport/cli';

/**
 * Il cancello d'avvio (`interfaccia/Cancello.svelte`, #296): sonda tutte le AI alla pari e lascia entrare appena una è
 * pronta. La finestra c'è sempre e la sua barra del titolo resta viva; il corpo dell'app è fermo (`ui.cancello`, che
 * l'app mette come `inert` sul corpo) finché il primo avvio sta sopra.
 * Al primissimo avvio il benvenuto si mostra anche con un'AI pronta: si entra scegliendola, e la volta dopo non si
 * ferma più. «Ho una chiave API» entra e apre le Impostazioni (#209). Fuori da Tauri si entra subito.
 */
const stato = vi.hoisted(() => ({
	tauri: true,
	attese: new Map<string, (p: unknown) => void>()
}));
const attese = stato.attese as Map<CliId, (p: CliProbe) => void>;
vi.mock('../src/lib/transport/cli', async (originale) => ({
	...(await originale<typeof import('../src/lib/transport/cli')>()),
	inTauri: () => stato.tauri,
	probeChannel: (cli: string) => new Promise((r) => stato.attese.set(cli, r))
}));

import CancelloHost from './fixtures/CancelloHost.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';

const TUTTE: CliId[] = ['claude', 'antigravity', 'qwen', 'codex', 'opencode', 'qoder'];
const sonda = (cli: CliId, installed: boolean, ready: boolean) =>
	attese.get(cli)!({ cli, detect: { installed, path: null, version: null }, ready });
const tutteRisposte = () => vi.waitFor(() => expect(attese.size).toBe(TUTTE.length));
const dentro = () => !ui.cancello;

beforeEach(async () => {
	await page.viewport(1280, 900);
	attese.clear();
	stato.tauri = true;
	localStorage.clear();
	ui.impostazioni = { aperta: false, sezione: 'ai' };
	ui.cancello = false;
});

test('fuori da Tauri si entra subito, senza benvenuto', async () => {
	stato.tauri = false;
	const screen = await render(CancelloHost);
	await expect.element(screen.getByText("Dentro l'app")).toBeVisible();
	expect(screen.getByRole('heading', { name: /Benvenuto in Reasonance/ }).query()).toBeNull();
});

test('primo avvio: il benvenuto resta anche con Claude pronta, l’app sotto è ferma; «Usa Claude» entra e si ricorda', async () => {
	const screen = await render(CancelloHost);
	await expect
		.element(screen.getByRole('heading', { name: /Benvenuto in Reasonance/ }))
		.toBeVisible();
	expect(dentro(), 'l’app sotto è inerte').toBe(false);
	await tutteRisposte();
	sonda('claude', true, true);
	for (const c of TUTTE.slice(1)) sonda(c, false, false);

	await screen.getByRole('button', { name: 'Usa Claude' }).click();
	await expect
		.element(screen.getByRole('heading', { name: /Benvenuto in Reasonance/ }))
		.not.toBeInTheDocument();
	expect(dentro()).toBe(true);
	expect(document.documentElement.hasAttribute('data-benvenuto')).toBe(false);
	expect(localStorage.getItem('reasonance.benvenuto')).toBe('si');
});

test('avvii dopo il primo: appena un’AI è pronta si entra da soli, senza aspettare le altre', async () => {
	localStorage.setItem('reasonance.benvenuto', 'si');
	const screen = await render(CancelloHost);
	await expect
		.element(screen.getByRole('heading', { name: /Benvenuto in Reasonance/ }))
		.toBeVisible();
	await tutteRisposte();
	sonda('codex', true, true); // le altre ancora in corso
	await expect
		.element(screen.getByRole('heading', { name: /Benvenuto in Reasonance/ }))
		.not.toBeInTheDocument();
	expect(dentro()).toBe(true);
});

test('nessuna AI: resta il primo avvio; «Ricontrolla» rifà le sonde; «Ho una chiave API» entra e apre le Impostazioni', async () => {
	localStorage.setItem('reasonance.benvenuto', 'si');
	const screen = await render(CancelloHost);
	await tutteRisposte();
	for (const c of TUTTE) sonda(c, false, false);
	await expect
		.element(screen.getByText(/Su questo computer non ho trovato nessuna AI/))
		.toBeVisible();

	attese.clear();
	await screen.getByRole('button', { name: 'Ricontrolla' }).click();
	await tutteRisposte();
	for (const c of TUTTE) sonda(c, false, false);

	await screen.getByRole('button', { name: 'Ho una chiave API' }).click();
	expect(dentro()).toBe(true);
	// «Ho una chiave API» apre proprio la pagina «Aggiungi una chiave» (design system, B6: «entra e apre qui»)
	expect(ui.impostazioni).toMatchObject({ aperta: true, sezione: 'chiave', diretta: true });
	expect(ui.impostazioni.chiave).toBeUndefined();
});

test('Claude installata senza accesso: lo stato lo dice', async () => {
	localStorage.setItem('reasonance.benvenuto', 'si');
	const screen = await render(CancelloHost);
	await tutteRisposte();
	sonda('claude', true, false);
	for (const c of TUTTE.slice(1)) sonda(c, false, false);
	await expect.element(screen.getByText("Trovata. Serve l'accesso.")).toBeVisible();
	expect(dentro()).toBe(false);
	// il benvenuto sta al posto del corpo: la radice lo dice, e il foglio nasconde la casa dietro (il difetto di prima)
	expect(document.documentElement.hasAttribute('data-benvenuto')).toBe(true);
});
