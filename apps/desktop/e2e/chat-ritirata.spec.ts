import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { resolve } from 'node:path';
import { benvenutoVisto, colonna, rigaChat } from './aiuti';

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/359');

// #359 — Gemini CLI è uscita da Reasonance (Google serve gli abbonamenti personali solo con Antigravity CLI dal
// 18/06/2026). Le chat salvate con lei restano da leggere: si presentano ancora come Gemini e, al posto del campo per
// scrivere, dicono perché non si può continuare e con chi farlo. Qui un IPC Tauri finto carica dall'archivio una chat
// di Gemini e fa rispondere le sonde come si vuole.

const CHAT_GEMINI = {
	id: 'vecchia',
	title: 'Pagina del ristorante',
	createdAt: Date.parse('2026-10-20T10:00:00Z'),
	updatedAt: Date.parse('2026-10-20T10:05:00Z'),
	sessionId: '6f1c0e1e-0000-4000-8000-000000000001',
	projectDir: '/dati/progetti/ristorante',
	modelSel: { channel: 'cli', cli: 'gemini', model: 'default' },
	messages: [
		{
			id: 'm1',
			role: 'user',
			at: Date.parse('2026-10-20T10:00:00Z'),
			scelta: 'cli:gemini:default',
			blocks: [
				{
					kind: 'text',
					id: 'b1',
					role: 'user',
					sentences: ['Fammi la pagina del menù.'],
					draft: ''
				}
			]
		},
		{
			id: 'm2',
			role: 'assistant',
			at: Date.parse('2026-10-20T10:01:00Z'),
			scelta: 'cli:gemini:default',
			blocks: [
				{
					kind: 'text',
					id: 'b2',
					role: 'assistant',
					sentences: ['Ho scritto menu.html con i piatti del giorno.'],
					draft: ''
				}
			]
		}
	]
};

/** Antigravity: pronta (installata e collegata), da collegare (installata senza accesso), o assente. */
type Stato = 'pronta' | 'da-collegare' | 'assente';

function tauri(page: Page, antigravity: Stato) {
	return page.addInitScript(
		({ chat, antigravity }: { chat: unknown; antigravity: Stato }) => {
			const w = window as unknown as {
				__calls: { cmd: string; args?: Record<string, unknown> }[];
				__TAURI_INTERNALS__: unknown;
			};
			w.__calls = [];
			let cbId = 0;
			w.__TAURI_INTERNALS__ = {
				transformCallback: () => ++cbId,
				invoke: (cmd: string, args?: Record<string, unknown>) => {
					w.__calls.push({ cmd, args: args ? { ...args, onEvent: undefined } : args });
					const cli = String(args?.cli);
					const installata =
						cli === 'claude' || (cli === 'antigravity' && antigravity !== 'assente');
					if (cmd === 'cli_detect')
						return Promise.resolve(
							installata
								? { installed: true, path: `/usr/bin/${cli}`, version: '1.5.0' }
								: { installed: false, path: null, version: null }
						);
					if (cmd === 'cli_access') {
						const pronta = cli === 'claude' || antigravity === 'pronta';
						return Promise.resolve({
							ready: pronta,
							detail: pronta ? null : 'Please sign in to view available models.'
						});
					}
					if (cmd === 'archivio_carica')
						return Promise.resolve({ chats: [chat], bozze: {}, illeggibili: [] });
					return Promise.resolve(null);
				}
			};
		},
		{ chat: CHAT_GEMINI, antigravity }
	);
}

const avviso = (page: Page) =>
	page.getByRole('status').filter({
		hasText: 'Gemini CLI non funziona più con gli abbonamenti Google dal 18 giugno 2026.'
	});

async function apriLaChatVecchia(page: Page): Promise<void> {
	await page.goto('/');
	await colonna(page);
	await rigaChat(page, 'Pagina del ristorante').click();
	await expect(
		page.getByText('Ho scritto menu.html con i piatti del giorno.').first()
	).toBeVisible();
}

test.beforeEach(async ({ page }) => {
	await page.addInitScript(benvenutoVisto);
	await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('la chat di Gemini si rilegge, dice perché non si continua, e non lancia niente', async ({
	page
}) => {
	await tauri(page, 'pronta');
	await apriLaChatVecchia(page);
	// la conversazione è ancora quella di Gemini: la frase della testata lo dice
	await expect(page.locator('.conversazione__dove .testata__scelta').nth(1)).toHaveText(/^Gemini/);
	await expect(avviso(page)).toContainText(
		'Questa chat resta qui da rileggere. Per andare avanti, continua con Antigravity in una chat nuova.'
	);
	// niente campo per scrivere a una CLI che non c'è più, e niente «Rifai» che le rimanderebbe la domanda
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^Rifai/ })).toHaveCount(0);
	// la foto quando «Progetti e chat» e il menu del progetto sono usciti del tutto (prima la prendeva a metà uscita)
	await expect(page.getByRole('complementary', { name: 'Progetti e chat' })).toHaveCount(0);
	await page.evaluate(() =>
		Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))
	);
	await page.screenshot({ path: `${FOTO}/chat-gemini-ritirata.png` });
	await expectNoPageA11yViolations(page);
	const lanci = await page.evaluate(() =>
		(window as unknown as { __calls: { cmd: string }[] }).__calls.filter(
			(c) => c.cmd === 'agent_start'
		)
	);
	expect(lanci).toEqual([]);
});

test('Antigravity pronta: «Continua con Antigravity» apre una chat nuova già con lei', async ({
	page
}) => {
	await tauri(page, 'pronta');
	await apriLaChatVecchia(page);
	await avviso(page).getByRole('button', { name: 'Continua con Antigravity' }).click();
	await expect(
		page.locator('.conversazione__dove .testata__scelta').filter({ hasText: /^Antigravity$/ })
	).toBeVisible();
	await expect(page.getByText('Ho scritto menu.html con i piatti del giorno.').first()).toHaveCount(
		0
	);
	await page.screenshot({ path: `${FOTO}/chat-nuova-con-antigravity.png` });
});

test('Antigravity senza accesso: il pulsante la collega', async ({ page }) => {
	await tauri(page, 'da-collegare');
	await apriLaChatVecchia(page);
	await avviso(page).getByRole('button', { name: 'Collega Antigravity' }).click();
	await expect(page.getByRole('dialog', { name: /^Collega Antigravity/ })).toBeVisible();
});

test('Antigravity non installata: il pulsante apre una chat nuova, come nel percorso (C23)', async ({
	page
}) => {
	await tauri(page, 'assente');
	await apriLaChatVecchia(page);
	// la frase è quella del percorso, e il comando è «Apri una chat nuova» (prima apriva le Impostazioni)
	await expect(avviso(page)).toContainText(
		'Puoi rileggere questa chat; per continuare apri una chat nuova con un’altra AI.'.replace(
			'’',
			"'"
		)
	);
	await expect(
		avviso(page).getByRole('button', { name: 'Apri le Impostazioni delle AI' })
	).toHaveCount(0);
	await avviso(page).getByRole('button', { name: 'Apri una chat nuova' }).click();
	await expect(page.getByText('Che cosa facciamo?')).toBeVisible();
});
