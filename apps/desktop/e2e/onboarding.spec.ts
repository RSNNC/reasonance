import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { benvenutoVisto, campo } from './aiuti';

// Il primo avvio (FR1.1, #103, #296): un IPC Tauri finto rende vero `inTauri()` e guida le sonde
// delle AI del computer senza le CLI vere — come la persona che apre l'app.

type Rilevate = Partial<Record<string, { installed: boolean; version?: string; ready?: boolean }>>;
function tauri(page: Page, rilevate: Rilevate, opz: { loginDopo?: number } = {}) {
	return page.addInitScript(
		([rilevate, loginDopo]) => {
			let controlli = 0;
			let collegata = false;
			let richiamo = 0;
			const w = window as unknown as {
				__TAURI_INTERNALS__: unknown;
				__comandi: string[];
				[k: string]: unknown;
			};
			w.__comandi = [];
			w.__TAURI_INTERNALS__ = {
				// la finestra corrente, per i comandi della barra del titolo (getCurrentWindow)
				metadata: {
					currentWindow: { label: 'main' },
					currentWebview: { windowLabel: 'main', label: 'main' }
				},
				// i canali di Tauri (il login di «Collega» manda i suoi eventi così)
				transformCallback: (cb: unknown) => {
					richiamo += 1;
					w[`_${richiamo}`] = cb;
					return richiamo;
				},
				unregisterCallback: () => {},
				invoke: (cmd: string, args?: Record<string, unknown>) => {
					w.__comandi.push(cmd);
					// il login di Claude recitato (#200): il link, la richiesta del codice, poi «fatto»
					const canale = args?.onEvent as { onmessage: (e: unknown) => void } | undefined;
					if (cmd === 'cli_login_start' && canale) {
						setTimeout(() => {
							canale.onmessage({ kind: 'link', url: 'https://accesso.example/claude' });
							canale.onmessage({ kind: 'codeRequested' });
						}, 10);
						w.__canale = canale;
						return Promise.resolve('login-1');
					}
					if (cmd === 'cli_login_answer') {
						collegata = true;
						setTimeout(
							() => (w.__canale as typeof canale)?.onmessage({ kind: 'exit', code: 0 }),
							10
						);
						return Promise.resolve(null);
					}
					if (cmd === 'cli_detect') {
						const r = (rilevate as Rilevate)[String(args?.cli)];
						return Promise.resolve(
							r?.installed
								? {
										installed: true,
										path: `/usr/local/bin/${String(args?.cli)}`,
										version: r.version ?? '1.0.0'
									}
								: { installed: false, path: null, version: null }
						);
					}
					if (cmd === 'cli_access') {
						const cli = String(args?.cli);
						if (cli === 'claude') {
							controlli += 1;
							return Promise.resolve({
								ready: collegata || controlli > (loginDopo as number),
								detail: null
							});
						}
						const r = (rilevate as Rilevate)[cli];
						return Promise.resolve({ ready: r?.ready ?? true, detail: null });
					}
					if (cmd === 'archivio_carica')
						return Promise.resolve({ chats: [], bozze: {}, illeggibili: [] });
					return Promise.resolve(null);
				}
			};
		},
		[rilevate, opz.loginDopo ?? 0] as const
	);
}

const titolo = (page: Page) =>
	page.getByRole('heading', { level: 1, name: 'Benvenuto in Reasonance' });

test('primo avvio: nessuna AI sul computer → lo dice, «Come si installa» e «Ricontrolla»', async ({
	page
}) => {
	await tauri(page, {});
	await page.goto('/');
	await expect(titolo(page)).toBeVisible();
	await expect(page.locator('.primo__nessuna')).toContainText(
		'Su questo computer non ho trovato nessuna AI.'
	);
	await expect(page.getByRole('button', { name: 'Ricontrolla' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Come si installa' }).first()).toBeVisible();
	// l'app dietro non si tocca finché il primo avvio è sopra, e non si vede: il benvenuto sta al posto del corpo
	await expect(page.locator('.app__corpo')).toHaveAttribute('inert', '');
	await expect(page.locator('.app__corpo')).toBeHidden();
	await expect(page.locator('html')).toHaveAttribute('data-benvenuto', '');
	await expectNoPageA11yViolations(page);
});

// …ma la finestra sì: dal benvenuto si riduce, si ingrandisce, si chiude e si trascina (prima anche la barra del
// titolo era `inert` e Chiudi non rispondeva, 03/11/2026). Le Impostazioni lì non servono: il loro comando è spento.
test('primo avvio: la barra del titolo resta viva sopra il benvenuto', async ({ page }) => {
	await tauri(page, {});
	await page.goto('/');
	await expect(titolo(page)).toBeVisible();
	const barra = page.getByRole('banner');
	expect(await barra.evaluate((el) => el.closest('[inert]') === null)).toBe(true);
	await expect(barra.getByRole('button', { name: 'Impostazioni' })).toBeDisabled();
	await barra.getByRole('button', { name: 'Riduci' }).click();
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __comandi: string[] }).__comandi))
		.toContain('plugin:window|minimize');
	// il pulsante Chiudi prende il tocco fin nell'angolo (#125), anche col benvenuto sopra
	const chiudi = await barra.getByRole('button', { name: 'Chiudi' }).boundingBox();
	expect(
		await page.evaluate(
			([x, y]) => !!document.elementFromPoint(x, y)?.closest('[aria-label="Chiudi"]'),
			[chiudi!.x + chiudi!.width - 3, chiudi!.y + 3]
		)
	).toBe(true);
});

// #103: chi ha solo un'altra AI (era Gemini, oggi Antigravity, #359) non deve restare chiuso fuori da una schermata
// che parla di Claude.
test('primo avvio: senza Claude ma con Antigravity si entra, e chi risponde è Antigravity (#103, #271, #359)', async ({
	page
}) => {
	await page.addInitScript(benvenutoVisto);
	await tauri(page, { antigravity: { installed: true } });
	await page.goto('/');
	await expect(titolo(page)).toHaveCount(0);
	await expect(page.locator('.conversazione__dove')).toContainText('Antigravity');
	await expect(
		page.locator('.conversazione__dove .testata__scelta').filter({ hasText: /^Antigravity$/ })
	).toBeVisible();
});

test('primo avvio: Claude senza accesso → «Collega» apre la finestra, il codice, collegata → si entra (#200)', async ({
	page
}) => {
	await page.addInitScript(benvenutoVisto);
	await tauri(page, { claude: { installed: true, version: '2.1.195' } }, { loginDopo: 99 });
	await page.goto('/');
	await expect(titolo(page)).toBeVisible();
	await expect(page.getByText("Trovata. Serve l'accesso.")).toBeVisible();

	await page.getByRole('button', { name: 'Collega Claude Code' }).click();
	const f = page.getByRole('dialog', { name: 'Collega Claude Code' });
	await f.getByRole('button', { name: 'Apri la pagina' }).click();
	await f
		.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
		.fill('codice-di-prova');
	await f.getByRole('button', { name: 'Collega', exact: true }).click();
	await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
	// dal benvenuto, in fondo c'è «Usa Claude»: entra con lei
	await f.getByRole('button', { name: 'Usa Claude' }).click();
	await expect(f).toBeHidden();
	await expect(titolo(page)).toHaveCount(0);
	await expect(campo(page)).toBeVisible();
	await expect(page.locator('.app__corpo')).not.toHaveAttribute('inert', '');
});

test('primissimo avvio: anche con Claude pronta si sceglie dal benvenuto, una volta sola', async ({
	page
}) => {
	await tauri(page, { claude: { installed: true } });
	await page.goto('/');
	await expect(titolo(page)).toBeVisible();
	await expect(page.getByText('Trovata e collegata.')).toBeVisible();
	await page.getByRole('button', { name: 'Usa Claude' }).click();
	await expect(titolo(page)).toHaveCount(0);
	await expect(campo(page)).toBeVisible();
	expect(await page.evaluate(() => localStorage.getItem('reasonance.benvenuto'))).toBe('si');
	// riaprendo l'app si entra senza fermarsi
	await page.reload();
	await expect(campo(page)).toBeVisible();
	await expect(titolo(page)).toHaveCount(0);
});

test('primo avvio: «Ho una chiave API» entra e apre la pagina «Aggiungi una chiave» (La tua AI)', async ({
	page
}) => {
	await tauri(page, {});
	await page.goto('/');
	await page.getByRole('button', { name: 'Ho una chiave API' }).click();
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(finestra).toBeVisible();
	await expect(
		finestra.getByRole('navigation', { name: 'Sezioni' }).getByRole('button', { name: 'La tua AI' })
	).toHaveAttribute('aria-current', 'true');
	await expect(finestra.getByRole('region', { name: 'Aggiungi una chiave' })).toBeVisible();
	await expect(finestra.getByRole('radiogroup', { name: 'Fornitore' })).toBeVisible();
	await expect(titolo(page)).toHaveCount(0);
});

for (const stato of ['ready', 'not-logged-in', 'not-installed', 'loading']) {
	test(`primo avvio (banco /dev/avvio, ${stato}): nessuna violazione a11y, niente esce dalla finestra`, async ({
		page
	}) => {
		await page.goto(`/dev/avvio?stato=${stato}`);
		await expect(titolo(page)).toBeVisible();
		await expectNoPageA11yViolations(page);
		// i pulsanti in fondo si raggiungono anche su un portatile basso (il centro del grid tagliava la cima)
		await page.setViewportSize({ width: 1280, height: 640 });
		const chiave = page.getByRole('button', { name: 'Ho una chiave API' });
		await chiave.scrollIntoViewIfNeeded();
		await expect(chiave).toBeInViewport();
		await page.locator('.primo').evaluate((el) => {
			el.scrollTop = 0;
			scrollTo(0, 0);
		});
		await expect(page.getByText('Benvenuto in Reasonance')).toBeInViewport();
	});
}
