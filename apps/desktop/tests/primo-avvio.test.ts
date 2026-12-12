import { test, expect, beforeEach, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import PrimoAvvio from '../src/lib/interfaccia/primo/PrimoAvvio.svelte';
import { startupState } from '../src/lib/transport/startupState.svelte';
import type { CliId } from '../src/lib/transport/cli';
import { ui } from '../src/lib/lavoro/stato.svelte';

/**
 * Il primo avvio (`interfaccia/primo/PrimoAvvio.svelte`, design system `percorso-v1.3`, #primo-avvio): «Benvenuto in
 * Reasonance», le AI del computer una per riga (pronta «Usa Claude», da collegare «Collega», troppo vecchia «Come si
 * aggiorna», mancante «Come si installa»), che si mettono in ordine di stato a ricerca finita; «Ricontrolla», «Ho una
 * chiave API» e le due frasi di D16. Il cancello in tests/cancello.test.ts.
 */
const TUTTE: CliId[] = ['claude', 'antigravity', 'qwen', 'codex', 'opencode', 'qoder'];
function sonde(claude: 'pronta' | 'senza-accesso' | 'manca', codex = false) {
	for (const cli of TUTTE) {
		const installed = cli === 'claude' ? claude !== 'manca' : cli === 'codex' ? codex : false;
		startupState.setCliProbe({
			cli,
			detect: {
				installed,
				path: installed ? `/x/${cli}` : null,
				version: installed ? '2.1.195' : null
			},
			ready: cli === 'claude' && claude === 'pronta'
		});
	}
}

beforeEach(async () => {
	await page.viewport(1280, 900);
	document.documentElement.setAttribute('data-tema', 'notte');
	document.documentElement.setAttribute('data-benvenuto', '');
	document.documentElement.dataset.movimento = 'ridotto';
	return () => {
		delete document.documentElement.dataset.movimento;
		document.documentElement.removeAttribute('data-benvenuto');
	};
});

const props = (status: 'loading' | 'not-installed' | 'not-logged-in' | 'ready', over = {}) => ({
	status,
	onRicontrolla: () => {},
	onEntra: () => {},
	onChiave: () => {},
	...over
});
/** Le entrate (animazioni del browser) finite: a metà il contrasto misurato non è quello vero. */
async function entrateFinite() {
	await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
	await Promise.all(
		document
			.getAnimations()
			.filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
			.map((a) => a.finished.catch(() => {}))
	);
}
const nomi = () => [...document.querySelectorAll<HTMLElement>('.ai-riga')].map((r) => r.dataset.ai);

test('mentre cerco: ogni riga «La cerco…», il titolo h1, la regione occupata, zero violazioni', async () => {
	startupState.clis = {};
	const screen = await render(PrimoAvvio, props('loading', { busy: true }));
	await expect
		.element(screen.getByRole('heading', { level: 1, name: 'Benvenuto in Reasonance' }))
		.toBeVisible();
	expect(screen.getByText('La cerco…').all().length).toBe(6);
	await expect
		.element(screen.getByRole('region', { name: 'Benvenuto in Reasonance' }))
		.toHaveAttribute('aria-busy', 'true');
	await entrateFinite();
	await expectNoA11yViolations(document.body);
});

test('le righe restano al loro posto mentre cerco, e si mettono in ordine di stato quando tutte hanno risposto', async () => {
	startupState.clis = {};
	await render(PrimoAvvio, props('loading', { busy: true }));
	const prima = nomi();
	// risponde prima opencode (mancante), poi le altre: finché una cerca, l'ordine non cambia
	startupState.setCliProbe({
		cli: 'opencode',
		detect: { installed: false, path: null, version: null },
		ready: false
	});
	await expect
		.poll(() => document.querySelector('[data-ai="opencode"]')?.getAttribute('data-stato'))
		.toBe('manca');
	expect(nomi()).toEqual(prima);
	sonde('senza-accesso', true);
	startupState.setCliProbe({
		cli: 'codex',
		detect: { installed: true, path: '/x/codex', version: '1.0.0' },
		ready: true
	});
	// pronte, da collegare, mancanti
	await expect.poll(() => nomi()[0]).toBe('Codex');
	expect(nomi()[1]).toBe('Claude Code');
});

test('nessuna AI: lo dice, «Come si installa» su ogni riga, la chiave diventa il comando primario', async () => {
	sonde('manca');
	const onRicontrolla = vi.fn();
	const onChiave = vi.fn();
	const screen = await render(PrimoAvvio, props('not-installed', { onRicontrolla, onChiave }));
	await expect
		.element(screen.getByText(/Su questo computer non ho trovato nessuna AI/))
		.toBeVisible();
	expect(screen.getByRole('button', { name: /Come si installa/ }).all().length).toBe(6);
	await expect
		.element(screen.getByRole('button', { name: 'Ho una chiave API' }))
		.toHaveClass(/comando--primario/);
	await entrateFinite();
	await expectNoA11yViolations(document.body);

	await screen.getByRole('button', { name: 'Ricontrolla' }).click();
	expect(onRicontrolla).toHaveBeenCalledTimes(1);
	await screen.getByRole('button', { name: 'Ho una chiave API' }).click();
	expect(onChiave).toHaveBeenCalledTimes(1);
});

test('nessuna AI: zero violazioni anche di giorno', async () => {
	sonde('manca');
	document.documentElement.setAttribute('data-tema', 'giorno');
	await render(PrimoAvvio, props('not-installed'));
	await entrateFinite();
	await expectNoA11yViolations(document.body);
});

test('Claude senza accesso: «Collega» apre «Collega» con «Usa Claude» in fondo; chiusa senza esito, «usala lo stesso»', async () => {
	sonde('senza-accesso');
	const onEntra = vi.fn();
	const screen = await render(PrimoAvvio, props('not-logged-in', { onEntra }));
	await expect.element(screen.getByText("Trovata. Serve l'accesso.")).toBeVisible();
	await screen.getByRole('button', { name: 'Collega Claude Code' }).click();
	expect(ui.collega).toBe('claude');
	expect(ui.collegaPoi?.nome).toBe('Usa Claude');
	ui.collegaPoi?.fa();
	expect(onEntra).toHaveBeenCalledWith('claude');
	// chiusa la finestra senza esito: «usala lo stesso», se il controllo sbaglia
	ui.collega = null;
	await expect
		.element(screen.getByRole('button', { name: "L'ho già collegata: usala lo stesso" }))
		.toBeVisible();
	await entrateFinite();
	await expectNoA11yViolations(document.body);
});

test('Claude pronta: «Usa Claude» è il primario ed entra; Codex da collegare resta secondario; le due frasi di D16', async () => {
	sonde('pronta', true);
	const onEntra = vi.fn();
	const screen = await render(PrimoAvvio, props('ready', { onEntra }));
	const usa = screen.getByRole('button', { name: 'Usa Claude' });
	await expect.element(usa).toHaveClass(/comando--primario/);
	await expect
		.element(screen.getByRole('button', { name: 'Collega Codex' }))
		.not.toHaveClass(/comando--primario/);
	await expect
		.element(
			screen.getByText(
				/Quando c'è un punto di ripristino, puoi tornare a prima della risposta\.\s+Le chat e i file restano sul tuo\s+computer\./
			)
		)
		.toBeVisible();
	await usa.click();
	expect(onEntra).toHaveBeenCalledWith('claude');
});

test('P13: a parità di stato le AI stanno in ordine alfabetico, qualunque sia l’ordine in cui sono arrivate le sonde', async () => {
	// nessuna AI trovata: sono tutte «manca». Le sonde arrivano in un ordine qualunque (qui rovesciato): l'elenco non cambia
	startupState.clis = {};
	for (const cli of [...TUTTE].reverse())
		startupState.setCliProbe({
			cli,
			detect: { installed: false, path: null, version: null },
			ready: false
		});
	await render(PrimoAvvio, props('not-installed'));
	const nomiVisti = nomi().map((n) => n ?? '');
	const ordinati = [...nomiVisti].sort((a, b) => a.localeCompare(b, 'it', { sensitivity: 'base' }));
	expect(nomiVisti.length).toBe(6);
	expect(nomiVisti, 'in ordine alfabetico').toEqual(ordinati);
});
