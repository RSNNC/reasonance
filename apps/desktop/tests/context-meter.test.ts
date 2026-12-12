import { test, expect, beforeEach, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import { animazioniFinite, cheRegistra, invia } from './aiuti/chat';
import { contestoInParole, tokenInParole } from '../src/lib/chat/contestoInParole';
import type { ModelSelection } from '../src/lib/chat/modelSelection';

// #61 · #309 meccanismo 4 — lo spazio della chat detto in parole: che cosa succede e che cosa fare, secondo ciò che
// fa DAVVERO il canale quando lo spazio finisce; i numeri a un clic. Nel design system lo spazio sta in fondo a «Chi lavora
// con te» (la frase e i numeri); quando è quasi piena, un avviso nella conversazione con «Apri una chat nuova».

beforeEach(async () => {
	await page.viewport(1280, 800);
});

const claude: ModelSelection = { channel: 'subscription', model: 'default' };
const qwen: ModelSelection = { channel: 'cli', cli: 'qwen', model: 'default' };
const antigravity: ModelSelection = { channel: 'cli', cli: 'antigravity', model: 'default' };
const api: ModelSelection = { channel: 'api', provider: 'anthropic', modelId: 'claude-opus-5-5' };

test('i token in parole italiane', () => {
	expect(tokenInParole(950)).toBe('950');
	expect(tokenInParole(23_087)).toBe('23 mila');
	expect(tokenInParole(1_000_000)).toBe('1 milione');
	expect(tokenInParole(1_250_000)).toBe('1,3 milioni');
});

test('poco usato: una frase rassicurante, niente numeri in vista', () => {
	const c = contestoInParole(23_087, 1_000_000, claude);
	expect(c.livello).toBe('ampio');
	expect(c.frase).toBe('C’è ancora molto spazio in questa chat.');
	expect(c.numeri).toBe('23 mila token su 1 milione (2%). Claude riassume l’inizio verso il 95%.');
});

test('vicino al riassunto: dice CHI riassume, cosa si perde e cosa fare', () => {
	const c = contestoInParole(880_000, 1_000_000, claude);
	expect(c.livello).toBe('vicino');
	expect(c.frase).toMatch(/^Fra poco Claude riassumerà l’inizio della chat/);
	expect(c.frase).toMatch(/apri una chat nuova\.$/);
});

test('la soglia è quella del canale: Qwen riassume già all’85%', () => {
	// 75% della finestra: per Claude (95%) è oltre metà, per Qwen (85%) è vicino.
	expect(contestoInParole(750_000, 1_000_000, claude).livello).toBe('meta');
	expect(contestoInParole(750_000, 1_000_000, qwen).livello).toBe('vicino');
});

test('Antigravity non dice quando riassume (#359): non si inventa chi riassume', () => {
	const c = contestoInParole(880_000, 1_000_000, antigravity);
	expect(c.livello).toBe('vicino');
	expect(c.frase).not.toMatch(/riassumerà/);
});

test('una chat salvata con Gemini CLI (ritirata, #359) si legge ancora: niente eccezioni', () => {
	const vecchia = { channel: 'cli', cli: 'gemini', model: 'default' } as unknown as ModelSelection;
	expect(() => contestoInParole(450_000, 1_000_000, vecchia)).not.toThrow();
	expect(contestoInParole(450_000, 1_000_000, vecchia).numeri).toBe(
		'450 mila token su 1 milione (45%).'
	);
});

test('il canale API non riassume: lo dice, e dice che a spazio pieno non risponderà più', () => {
	const c = contestoInParole(190_000, 200_000, api);
	expect(c.livello).toBe('vicino');
	expect(c.frase).toMatch(/non potrà più rispondere/);
	expect(c.numeri).toMatch(/non riassume/);
});

test('finestra ignota: non inventa percentuali', () => {
	const c = contestoInParole(128_400, undefined, api);
	expect(c.livello).toBe('ignoto');
	expect(c.percentuale).toBeUndefined();
	expect(c.numeri).toBe('Finora la chat ha usato 128 mila token.');
});

/** Il consumo di un turno, come lo manda il canale. */
function consumo(contextTokens: number, contextWindow?: number) {
	return {
		type: 'usage' as const,
		id: `u${contextTokens}`,
		sessionId: 'cap-1',
		inputTokens: 1,
		outputTokens: 1,
		contextTokens,
		contextWindow
	};
}

test('in «Chi lavora con te»: la frase dello spazio e i numeri, a un clic', async () => {
	const { adapter, emetti } = cheRegistra();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	emetti(consumo(23_087, 1_000_000));
	await screen.getByRole('button', { name: 'Claude', exact: true }).click();
	const menu = screen.getByRole('dialog', { name: 'Chi lavora con te' });
	await expect.element(menu.getByText(/C’è ancora molto spazio in questa chat\./)).toBeVisible();
	await expect.element(menu.getByText(/23 mila token su 1 milione/)).toBeVisible();
	// il menu entra sfumando: si misura il contrasto a entrata finita
	await animazioniFinite();
	await expectNoA11yViolations(document.body);
});

test('finestra ignota: niente percentuale inventata; nella casa niente spazio', async () => {
	const { adapter, emetti } = cheRegistra();
	const screen = await render(Conversazione, { adapter });
	await screen.getByRole('button', { name: 'Claude', exact: true }).click();
	await expect
		.element(screen.getByRole('dialog', { name: 'Chi lavora con te' }).getByText(/token/))
		.not.toBeInTheDocument();
	await screen.getByRole('button', { name: 'Claude', exact: true }).click();
	await invia(screen, 'ciao');
	emetti(consumo(128_400));
	await screen.getByRole('button', { name: 'Claude', exact: true }).click();
	const menu = screen.getByRole('dialog', { name: 'Chi lavora con te' });
	await expect.element(menu.getByText(/Finora la chat ha usato 128 mila token\./)).toBeVisible();
	expect(menu.element().textContent).not.toMatch(/%/);
});

test('nella conversazione, quasi piena: l’avviso dice che cosa succede e porta a una chat nuova', async () => {
	const { adapter, emetti } = cheRegistra();
	const onNuovaChat = vi.fn();
	const screen = await render(Conversazione, { adapter, onNuovaChat });
	await invia(screen, 'ciao');
	await expect.element(screen.getByText('La chat è quasi piena')).not.toBeInTheDocument();

	// il consumo del turno: 88% di un milione con Claude, che riassume verso il 95%
	emetti({
		type: 'usage',
		id: 'u1',
		sessionId: 'cap-1',
		inputTokens: 1,
		outputTokens: 1,
		contextTokens: 880_000,
		contextWindow: 1_000_000
	});
	await expect.element(screen.getByText('La chat è quasi piena')).toBeVisible();
	await expect.element(screen.getByText(/Fra poco Claude riassumerà/)).toBeVisible();
	// la carta neutra del disegno (percorso-v1.2, #chat-quasi-piena), con i numeri a richiesta
	await screen.getByRole('button', { name: 'Mostra i numeri' }).click();
	await expect.element(screen.getByRole('button', { name: 'Nascondi i numeri' })).toBeVisible();
	await page.screenshot({
		path: '../../../screenshot-app-test/luoghi/chat-quasi-piena-vitest.png'
	});
	await screen.getByRole('button', { name: 'Apri una chat nuova' }).click();
	expect(onNuovaChat).toHaveBeenCalledTimes(1);
});
