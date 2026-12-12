import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { benvenutoVisto, campo } from './aiuti';

// #200, passo 4: la chat quando l'AI perde l'accesso. Un IPC Tauri finto recita Claude: la prima risposta è quella
// vera di una CLI senza accesso («Not logged in · Please run /login», vista il 04/11/2026), poi il login di «Collega»
// e, ricollegata, una risposta normale.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/da-capo/collega');

function tauri(page: Page, opz: { zitta?: boolean } = {}) {
	return page.addInitScript((zitta: boolean) => {
		type Canale = { onmessage: (m: unknown) => void };
		const w = window as unknown as {
			__calls: { cmd: string; args?: Record<string, unknown> }[];
			__TAURI_INTERNALS__: unknown;
			[k: string]: unknown;
		};
		w.__calls = [];
		let cb = 0;
		let collegata = true; // all'avvio Claude risulta collegata: l'accesso si perde durante la chat
		let risposte = 0;
		let login: Canale | undefined;
		const dopo = (f: () => void) => setTimeout(f, 30);
		w.__TAURI_INTERNALS__ = {
			transformCallback: (f: unknown) => {
				cb += 1;
				w[`_${cb}`] = f;
				return cb;
			},
			unregisterCallback: () => {},
			invoke: (cmd: string, args?: Record<string, unknown>) => {
				w.__calls.push({ cmd, args: args ? { ...args, onEvent: undefined } : args });
				if (cmd === 'cli_detect')
					return Promise.resolve(
						args?.cli === 'claude'
							? { installed: true, path: '/usr/bin/claude', version: '2.1.318' }
							: { installed: false, path: null, version: null }
					);
				if (cmd === 'cli_access')
					return Promise.resolve({ ready: collegata, detail: collegata ? null : 'Not logged in' });
				if (cmd === 'agent_start' && zitta) return Promise.resolve(null); // non risponde mai
				if (cmd === 'agent_start') {
					const canale = args?.onEvent as Canale;
					risposte += 1;
					const sid = String(args?.sessionId);
					if (risposte === 1) {
						// l'accesso è scaduto: la CLI risponde come una CLI senza accesso
						collegata = false;
						dopo(() =>
							canale.onmessage({
								kind: 'stdout',
								line: JSON.stringify({
									type: 'result',
									subtype: 'success',
									is_error: true,
									num_turns: 1,
									result: 'Not logged in · Please run /login',
									session_id: sid
								})
							})
						);
					} else {
						dopo(() => {
							canale.onmessage({
								kind: 'stdout',
								line: JSON.stringify({
									type: 'assistant',
									message: {
										id: 'm2',
										role: 'assistant',
										content: [{ type: 'text', text: 'Eccomi di nuovo. Pronta.' }]
									}
								})
							});
							canale.onmessage({
								kind: 'stdout',
								line: JSON.stringify({
									type: 'result',
									subtype: 'success',
									is_error: false,
									num_turns: 1,
									result: 'Eccomi di nuovo. Pronta.',
									session_id: sid
								})
							});
						});
					}
					return Promise.resolve(null);
				}
				if (cmd === 'agent_stop') return Promise.resolve(null);
				// il login di «Collega» (#200, passi 1-3)
				if (cmd === 'cli_login_start') {
					login = args?.onEvent as Canale;
					dopo(() => {
						login?.onmessage({ kind: 'link', url: 'https://accesso.example/claude' });
						login?.onmessage({ kind: 'codeRequested' });
					});
					return Promise.resolve('login-1');
				}
				if (cmd === 'cli_login_answer') {
					collegata = true;
					dopo(() => login?.onmessage({ kind: 'exit', code: 0 }));
					return Promise.resolve(null);
				}
				if (cmd === 'project_create') return Promise.resolve('/dati/progetti/prova');
				if (cmd === 'archivio_carica')
					return Promise.resolve({ chats: [], bozze: {}, illeggibili: [] });
				return Promise.resolve(null);
			}
		};
	}, opz.zitta ?? false);
}

const avvii = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as { __calls: { cmd: string; args?: Record<string, unknown> }[] }).__calls
			.filter((c) => c.cmd === 'agent_start')
			.map((c) => ({ sessionId: c.args?.sessionId, resume: c.args?.resume }))
	);

test.beforeEach(async ({ page }) => {
	await page.addInitScript(benvenutoVisto);
	await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('Claude perde l’accesso: la chat lo dice, «Collega» la ricollega, «Riprova» riparte', async ({
	page
}) => {
	await tauri(page);
	await page.goto('/');
	await campo(page).fill('Fammi una pagina di benvenuto');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();

	// la scheda dell'accesso perso, non «si è fermato»
	const scheda = page.locator('.errore-scheda');
	await expect(scheda).toContainText("Claude ha perso l'accesso.");
	await expect(scheda).toContainText('Collegala di nuovo e riprova la stessa domanda.');
	await expect(page.getByText('Claude si è fermato')).toHaveCount(0);
	const collega = scheda.getByRole('button', { name: 'Collega Claude' });
	await expect(collega).toHaveClass(/comando--primario/);
	// b16: la frase dice «riprova la stessa domanda», e il comando c'è accanto a «Collega» (come nel percorso); il fuoco è su «Collega»
	await expect(scheda.getByRole('button', { name: 'Riprova la stessa domanda' })).toBeVisible();
	await expect(collega).toBeFocused();
	await page.screenshot({ path: `${FOTO}/chat-accesso-perso.png` });

	// «Collega» apre la finestra; il codice; collegata
	await collega.click();
	const f = page.getByRole('dialog', { name: 'Collega Claude Code' });
	await f.getByRole('button', { name: 'Apri la pagina' }).click();
	await f
		.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
		.fill('codice-di-prova');
	await f.getByRole('button', { name: 'Collega', exact: true }).click();
	await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
	await page.screenshot({ path: `${FOTO}/chat-ricollegata.png` });
	// aperta dalla scheda d'errore, in fondo a Collega c'è «Riprova la stessa domanda» (design system, `percorso-v1.3`)
	await f.getByRole('button', { name: 'Riprova la stessa domanda' }).click();
	await expect(f).toBeHidden();
	await expect(page.getByText('Eccomi di nuovo. Pronta.').first()).toBeVisible();

	// la conversazione caduta al primo turno non si riprende: ne parte una nuova
	const a = await avvii(page);
	expect(a).toHaveLength(2);
	expect(a[1]?.resume).toBe(false);
	expect(a[1]?.sessionId).not.toBe(a[0]?.sessionId);
});

test('due minuti senza notizie: la frase d’attesa lo dice, e si può fermare (#193)', async ({
	page
}) => {
	await page.clock.install();
	await tauri(page, { zitta: true });
	await page.goto('/');
	await campo(page).fill('Fammi una pagina di benvenuto');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
	await expect(page.getByText('non dà notizie')).toHaveCount(0);
	// dopo un minuto ancora niente: il silenzio si dice a due minuti (C15), «Puoi aspettare, o fermarlo.»
	await page.clock.runFor(64_000);
	await expect(page.getByText('non dà notizie')).toHaveCount(0);
	await page.clock.runFor(60_000);
	await expect(
		page.getByText('Claude non dà notizie da 2 minuti. Puoi aspettare, o fermarlo.').first()
	).toBeVisible();
	await expect(page.getByRole('button', { name: 'Ferma', exact: true })).toBeVisible();
});
