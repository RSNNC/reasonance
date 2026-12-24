import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer, type Computer } from '../personas/computer';
import { controllaIlDisegno } from './controlli-skill';
import { elenco, fissaLOra, rigaChat } from '../aiuti';

/**
 * I luoghi di «quanto resta» (#354, `percorso-v1.8.39`): la misura nel menu «Chi lavora con te» (una finestra, due, quando resta poco, al
 * limite, senza numero), Codex nella casa con i crediti, più account (e uno fermo), le Impostazioni con «Aggiornato…», l'avviso nella chat,
 * il costo con la chiave nella riga che chiude la risposta e il totale nella storia. Con il computer finto che dice ciò che dicono le CLI
 * vere (`rate_limit_event`, `account/rateLimits/read`), alle quattro misure del percorso e nei due temi. In ogni stato: niente
 * scorrimento di lato; a 1440×900 di giorno anche axe; i controlli della skill. Le foto in `screenshot-app-test/luoghi/`, e accanto a
 * quelle del percorso in `screenshot-app-test/fianco-a-fianco/` se la pagina viva risponde (`E2E_PERCORSO`).
 *
 * `pnpm exec playwright test aspetto/luoghi-quanto-resta --workers=1 --project=chromium`.
 */

const RADICE = resolve(import.meta.dirname, '../../../../screenshot-app-test');
const LUOGHI = resolve(RADICE, 'luoghi');
const FIANCO = resolve(RADICE, 'fianco-a-fianco');
const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4310/percorso/index.html';
const VERSIONE = (
	JSON.parse(
		readFileSync(resolve(import.meta.dirname, '../../src/lib/aspetto/ORIGINE.json'), 'utf8')
	) as { versione: string }
).versione;

const MISURE = [
	{ nome: '1440x900', width: 1440, height: 900 },
	{ nome: '800x600', width: 800, height: 600 },
	{ nome: '1366x640', width: 1366, height: 640 },
	{ nome: '390x844', width: 390, height: 844 }
] as const;
const TEMI = ['giorno', 'notte'] as const;
type Misura = (typeof MISURE)[number];
type Tema = (typeof TEMI)[number];

/** Gli stati: il nome della foto e l'indirizzo dello stesso stato nel percorso. */
const STATI = {
	'quanto-resta': '#quanto-resta',
	'quanto-resta-due': '#quanto-resta-due',
	'quanto-resta-poco': '#quanto-resta-poco',
	'quanto-resta-senza-numero': '#quanto-resta-senza-numero',
	'quanto-resta-limite': '#quanto-resta-limite',
	'quanto-resta-avviso': '#quanto-resta-avviso',
	'casa-quanto-resta-codex': '#casa-quanto-resta-codex',
	'account-quanto-resta': '#account-quanto-resta',
	'account-quanto-resta-limite': '#account-quanto-resta-limite',
	'imp-account-quanto-resta': '#imp-account-quanto-resta',
	costo: '#costo',
	'costo-storia': '#costo-storia'
} as const;
type Stato = keyof typeof STATI;

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ mode: 'serial' });

let conPercorso = false;
test.beforeAll(async ({ request }) => {
	mkdirSync(LUOGHI, { recursive: true });
	mkdirSync(FIANCO, { recursive: true });
	conPercorso = await request
		.get(PERCORSO, { timeout: 2000 })
		.then((r) => r.ok())
		.catch(() => false);
});

const nomeFoto = (stato: Stato, tema: Tema, m: Misura) => `${stato}-${tema}-${m.nome}.png`;

async function guarda(page: Page, stato: Stato, tema: Tema, m: Misura): Promise<void> {
	await page.evaluate(async () => {
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const inCorsa = document
				.getAnimations()
				.filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
			if (!inCorsa.length) return;
			await Promise.race([
				Promise.all(inCorsa.map((a) => a.finished.catch(() => undefined))),
				new Promise((r) => setTimeout(r, 1000))
			]);
		}
	});
	await page.waitForTimeout(100);
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, `${stato} a ${m.nome}: scorre di lato`).toBe(false);
	// nessuna riga della misura esce dal suo contenitore, e nessuna parola è tagliata
	const tagliato = await page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('.quota *, .storia__costo, .costo')]
			.filter(
				(e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible'
			)
			.map((e) => e.className)
	);
	expect(tagliato, `${stato} a ${m.nome}: parole tagliate`).toEqual([]);
	if (tema === 'giorno' && m.nome === '1440x900') await expectNoPageA11yViolations(page);
	await controllaIlDisegno(page, stato, tema, m.nome);
	await page.screenshot({ path: resolve(LUOGHI, nomeFoto(stato, tema, m)) });
}

const LAVORO = 'p-2f9a1c00';
const SENZA = 'p-8d03be00';

/** La misura che l'app ricorda (`reasonance-quota`): un'ora «fra N minuti» è calcolata nella pagina, all'apertura. */
type Ricordata = Record<
	string,
	{
		fonte: 'lettura' | 'risposta';
		/** quanti minuti fa è stata fatta */
		fa?: number;
		finestre: { id: string; tipo: string; resta?: number; tornaTraMin: number; stato?: string }[];
		crediti?: { saldo?: string; illimitati: boolean };
	}
>;

async function apri(
	page: Page,
	tema: Tema,
	m: Misura,
	opz: Partial<Computer> = {},
	ricordata?: Ricordata
) {
	await fissaLOra(page);
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.addInitScript(
		({ t, r }) => {
			localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
			if (r) {
				const adesso = Date.now();
				localStorage.setItem(
					'reasonance-quota',
					JSON.stringify(
						Object.fromEntries(
							Object.entries(r).map(([k, v]) => [
								k,
								{
									finestre: v.finestre.map(({ tornaTraMin, ...f }) => ({
										...f,
										rinnovo: adesso + tornaTraMin * 60_000
									})),
									...(v.crediti ? { crediti: v.crediti } : {}),
									quando: adesso - (v.fa ?? 0) * 60_000,
									fonte: v.fonte
								}
							])
						)
					)
				);
			}
		},
		{ t: tema, r: ricordata }
	);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 400,
		...opz
	});
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	await expect(page.locator('form.campo .campo__nota')).not.toHaveText(/^Controllo/);
}

const campo = (page: Page) => page.getByRole('textbox', { name: 'La tua domanda' });
const sceltaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const conversazione = (page: Page) => page.getByRole('list', { name: 'La conversazione' });
const menu = (page: Page) => page.getByRole('dialog', { name: 'Chi lavora con te' });

/** Scrive la prima domanda, dà il nome alla cartella e aspetta la fine della risposta. */
async function rispondi(page: Page, domanda = 'Fammi una pagina per il mio ristorante') {
	await campo(page).fill(domanda);
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const nome = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await nome.isVisible({ timeout: 1500 }).catch(() => false))
		await nome.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
}

async function apriIlMenu(page: Page) {
	await sceltaAi(page).click();
	await expect(menu(page)).toBeVisible();
}

const SETTIMANA = { seven_day: { usata: 0.23, tornaTraMin: 3000 } };
const DUE = {
	seven_day: { usata: 0.23, tornaTraMin: 3000 },
	five_hour: { usata: 0.4, tornaTraMin: 120 }
};

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi di «quanto resta»: il menu (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			// una finestra: dopo la prima risposta (prima, la riga è quella di sempre)
			await apri(page, tema, m, { limitiClaude: { base: [{ finestre: SETTIMANA }] } });
			await rispondi(page);
			await apriIlMenu(page);
			await guarda(page, 'quanto-resta', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE) {
		test(`i luoghi di «quanto resta»: due finestre, poco, senza numero (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(180_000);
			await apri(page, tema, m, { limitiClaude: { base: [{ finestre: DUE }] } });
			await rispondi(page);
			await apriIlMenu(page);
			await guarda(page, 'quanto-resta-due', tema, m);
		});
		test(`i luoghi di «quanto resta»: resta poco, con l'avviso nella chat (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(180_000);
			await apri(page, tema, m, {
				limitiClaude: {
					base: [
						{
							finestre: {
								seven_day: { usata: 0.48, tornaTraMin: 3000 },
								five_hour: { usata: 0.82, tornaTraMin: 120, stato: 'allowed_warning' }
							},
							stato: 'allowed_warning'
						}
					]
				}
			});
			await rispondi(page);
			await expect(page.locator('[data-avviso-quota]')).toBeVisible();
			await guarda(page, 'quanto-resta-avviso', tema, m);
			await apriIlMenu(page);
			await guarda(page, 'quanto-resta-poco', tema, m);
		});
		test(`i luoghi di «quanto resta»: la CLI dice solo «vicino» (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(180_000);
			await apri(page, tema, m, {
				limitiClaude: {
					base: [
						{
							finestre: { seven_day: { tornaTraMin: 3000, stato: 'allowed_warning' } },
							stato: 'allowed_warning'
						}
					]
				}
			});
			await rispondi(page);
			await apriIlMenu(page);
			await guarda(page, 'quanto-resta-senza-numero', tema, m);
		});
		test(`i luoghi di «quanto resta»: il limite raggiunto (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(180_000);
			await apri(page, tema, m, {
				limitiClaude: {
					base: [
						{
							finestre: {
								seven_day: { usata: 0.52, tornaTraMin: 3000 },
								five_hour: { usata: 1, tornaTraMin: 90, stato: 'rejected' }
							},
							stato: 'rejected',
							finisceConErrore: true
						}
					]
				}
			});
			await rispondi(page);
			await apriIlMenu(page);
			await guarda(page, 'quanto-resta-limite', tema, m);
		});
	}

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi di «quanto resta»: Codex nella casa, più account, le Impostazioni (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(180_000);
			// Codex dice i limiti prima di scrivere: la casa, scelto Codex, ha già le sue due finestre
			await apri(page, tema, m, {
				cli: {
					claude: { installata: true, collegata: true },
					codex: { installata: true, collegata: true }
				},
				limitiCodex: {
					base: {
						primary: { usata: 9, minuti: 300, tornaTraMin: 240 },
						secondary: { usata: 23, minuti: 10080, tornaTraMin: 4000 }
					}
				}
			});
			await sceltaAi(page).click();
			await menu(page)
				.getByRole('button', { name: /^Codex/ })
				.click();
			await expect(sceltaAi(page)).toContainText('Codex');
			await apriIlMenu(page);
			await expect(menu(page).locator('.quota__finestra')).toHaveCount(2, { timeout: 10_000 });
			await guarda(page, 'casa-quanto-resta-codex', tema, m);
		});

const TRE: Partial<Computer> = {
	cli: {
		claude: { installata: true, collegata: true },
		codex: { installata: true, collegata: true }
	},
	account: {
		claude: {
			base: { email: 'marta@casa.it', piano: 'pro' },
			aggiunti: [
				{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' },
				{ id: SENZA, collegato: false }
			]
		}
	}
};

for (const tema of TEMI)
	for (const m of MISURE) {
		test(`i luoghi di «quanto resta»: più account (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await apri(
				page,
				tema,
				m,
				{
					...TRE,
					limitiCodex: { base: { secondary: { usata: 23, minuti: 10080, tornaTraMin: 4000 } } }
				},
				{
					[`claude|${LAVORO}`]: {
						fonte: 'risposta',
						fa: 3,
						finestre: [
							{ id: 'seven_day', tipo: 'settimana', resta: 77, tornaTraMin: 3000 },
							{ id: 'five_hour', tipo: 'cinque-ore', resta: 60, tornaTraMin: 120 }
						]
					},
					'claude|base': {
						fonte: 'risposta',
						fa: 600,
						finestre: [{ id: 'seven_day', tipo: 'settimana', resta: 40, tornaTraMin: 2000 }]
					}
				}
			);
			// la chat con l'account di lavoro: la sua riga va in cima, con la sua misura; quello di sempre sotto, con la sua
			await sceltaAi(page).click();
			await menu(page)
				.getByRole('button', { name: /pronta · lavoro@studio\.it/ })
				.click();
			await apriIlMenu(page);
			await guarda(page, 'account-quanto-resta', tema, m);
			await page.keyboard.press('Escape');
		});
		test(`i luoghi di «quanto resta»: un altro account fermo (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(180_000);
			await apri(page, tema, m, TRE, {
				[`claude|${LAVORO}`]: {
					fonte: 'risposta',
					fa: 3,
					finestre: [{ id: 'seven_day', tipo: 'settimana', resta: 77, tornaTraMin: 3000 }]
				},
				'claude|base': {
					fonte: 'risposta',
					fa: 5,
					finestre: [
						{ id: 'seven_day', tipo: 'settimana', resta: 40, tornaTraMin: 2000 },
						{ id: 'five_hour', tipo: 'cinque-ore', resta: 0, tornaTraMin: 100, stato: 'rejected' }
					]
				}
			});
			await sceltaAi(page).click();
			await menu(page)
				.getByRole('button', { name: /pronta · lavoro@studio\.it/ })
				.click();
			await apriIlMenu(page);
			await expect(menu(page)).toContainText('ferma fino alle');
			await guarda(page, 'account-quanto-resta-limite', tema, m);
			await page.keyboard.press('Escape');
		});
		test(`i luoghi di «quanto resta»: le Impostazioni (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await apri(
				page,
				tema,
				m,
				{
					...TRE,
					limitiCodex: {
						base: {
							secondary: { usata: 23, minuti: 10080, tornaTraMin: 4000 },
							crediti: { saldo: '120' }
						}
					}
				},
				{
					'claude|base': {
						fonte: 'risposta',
						fa: 24 * 60 + 5,
						finestre: [{ id: 'seven_day', tipo: 'settimana', resta: 40, tornaTraMin: 2000 }]
					},
					[`claude|${LAVORO}`]: {
						fonte: 'risposta',
						fa: 40,
						finestre: [
							{ id: 'seven_day', tipo: 'settimana', resta: 77, tornaTraMin: 3000 },
							{
								id: 'five_hour',
								tipo: 'cinque-ore',
								resta: 18,
								tornaTraMin: 120,
								stato: 'allowed_warning'
							}
						]
					}
				}
			);
			await page.keyboard.press('Control+,');
			const imp = page.getByRole('dialog', { name: 'Impostazioni' });
			await expect(imp).toBeVisible();
			await imp
				.getByRole('navigation', { name: 'Sezioni' })
				.getByRole('button', { name: 'La tua AI' })
				.click();
			await expect(imp.locator('.quota__finestra').first()).toBeVisible();
			await expect(imp.locator('.quota-nota').first()).toBeVisible();
			await guarda(page, 'imp-account-quanto-resta', tema, m);
		});
	}

const CHAT_CON_LA_CHIAVE = {
	id: 'costo-1',
	title: 'Pagina per il ristorante',
	progetto: 'Pagina per il ristorante',
	projectDir: '/home/persona/progetti/pagina-per-il-ristorante',
	modelSel: { channel: 'api', provider: 'openrouter', modelId: 'anthropic/claude-sonnet-5' },
	createdAt: Date.now() - 3_600_000,
	updatedAt: Date.now() - 600_000,
	messages: [1, 2, 3].flatMap((k) => [
		{
			id: `u${k}`,
			role: 'user',
			at: Date.now() - 3_600_000 + k * 60_000,
			blocks: [
				{
					kind: 'text',
					id: `ub${k}`,
					role: 'user',
					sentences: [
						['Fammi una pagina', 'Aggiungi il menù del giorno', 'Metti gli orari'][k - 1]
					],
					draft: ''
				}
			]
		},
		{
			id: `a${k}`,
			role: 'assistant',
			at: Date.now() - 3_600_000 + k * 60_000 + 20_000,
			durata: [84_000, 11_000, 43_000][k - 1],
			costo: [0.12, 0.05, 0.03][k - 1],
			blocks: [
				{
					kind: 'tool_use',
					id: `t${k}`,
					toolName: 'Write',
					toolUseId: `tu${k}`,
					input: {
						file_path: '/home/persona/progetti/pagina-per-il-ristorante/index.html',
						content: '<h1>Ciao</h1>'
					},
					at: Date.now() - 3_600_000 + k * 60_000 + 5000
				},
				{ kind: 'tool_result', id: `tr${k}`, toolUseId: `tu${k}`, output: 'ok', isError: false },
				{
					kind: 'text',
					id: `ab${k}`,
					role: 'assistant',
					sentences: ['Fatto: la pagina è pronta.'],
					draft: ''
				}
			]
		}
	])
};

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi di «quanto resta»: il costo con la chiave (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(180_000);
			await page.setViewportSize({ width: m.width, height: m.height });
			await page.addInitScript((t) => {
				localStorage.setItem('reasonance.benvenuto', 'si');
				localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
			}, tema);
			await computer(page, {
				cli: { claude: { installata: true, collegata: true } },
				ritmo: 400,
				chatSalvate: [CHAT_CON_LA_CHIAVE]
			});
			await page.goto('/');
			await expect(campo(page)).toBeVisible({ timeout: 20_000 });
			// la chat salvata si apre dall'elenco, come una persona che ci torna
			await page.locator('.testata__progetto').click();
			await page
				.getByRole('dialog', { name: 'Il progetto' })
				.getByRole('button', { name: /^Tutte le chat/ })
				.click();
			await rigaChat(page, 'Pagina per il ristorante').click();
			// l'elenco delle chat si chiude da sé, o con Esc se la chat è già quella aperta
			if (
				!(await elenco(page)
					.isHidden({ timeout: 3000 })
					.catch(() => false))
			)
				await page.keyboard.press('Escape');
			await expect(elenco(page)).toBeHidden();
			const secondo = page.locator('#turni > li.turno').nth(1);
			await secondo.getByRole('button', { name: 'Che cosa ha fatto' }).click();
			await expect(secondo.locator('.costo')).toBeVisible({ timeout: 10_000 });
			await page.waitForTimeout(350);
			await secondo.scrollIntoViewIfNeeded();
			await guarda(page, 'costo', tema, m);
			// la storia: il totale in cima (0,12 + 0,05 + 0,03 = 0,20)
			// al telefono il risultato è un foglio: lo apre «Guarda la pagina» (nel disegno, `costo-storia` fa lo stesso)
			if (m.width < 768) await page.locator('[data-apri-anteprima]:visible').first().click();
			await page.locator('#palco').getByRole('tab', { name: 'La storia' }).click();
			await expect(page.locator('.storia__costo')).toContainText('circa 0,20 $');
			// la riga che chiude le azioni di ogni risposta, nella storia, dice anche quanto è costata (come nel disegno)
			await expect(page.locator('.storia__azioni .costo')).toHaveText([
				'· circa 0,12 $',
				'· circa 0,05 $',
				'· circa 0,03 $'
			]);
			await guarda(page, 'costo-storia', tema, m);
		});

/** Le foto dello stesso stato nella pagina viva del percorso, e le due insieme, fianco a fianco. */
test('fianco a fianco con il percorso', async ({ browser }) => {
	test.skip(!conPercorso, `la pagina viva del percorso (${PERCORSO}) non risponde`);
	test.setTimeout(900_000);
	for (const tema of TEMI)
		for (const m of MISURE) {
			// `E2E_FIANCO=giorno:1440x900,notte:390x844`: solo queste coppie (ogni stato del percorso aspetta ~7 s)
			const solo = process.env.E2E_FIANCO?.split(',');
			if (solo && !solo.includes(`${tema}:${m.nome}`)) continue;
			const ctx = await browser.newContext({
				viewport: { width: m.width, height: m.height },
				reducedMotion: 'reduce'
			});
			await ctx.addInitScript((t) => {
				localStorage.setItem('reasonance-tema', t);
				localStorage.setItem('reasonance-movimento', 'ridotto');
			}, tema);
			const p = await ctx.newPage();
			for (const [stato, indirizzo] of Object.entries(STATI) as [Stato, string][]) {
				await p.goto('about:blank');
				await p.goto(`${PERCORSO}${indirizzo}`);
				await p.waitForTimeout(stato === 'quanto-resta-limite' ? 9000 : 7500);
				const percorso = await p.screenshot();
				let app: Buffer;
				try {
					app = readFileSync(resolve(LUOGHI, nomeFoto(stato, tema, m)));
				} catch {
					continue;
				}
				const doppia = await ctx.newPage();
				await doppia.setViewportSize({ width: m.width * 2 + 48, height: m.height + 72 });
				await doppia.setContent(`<!doctype html><meta charset="utf-8">
					<body style="margin:0;padding:12px;display:flex;gap:24px;background:#777;font:600 15px system-ui;color:#fff">
					<figure style="margin:0"><figcaption style="padding:0 0 8px">App · ${stato} · ${tema} · ${m.nome}</figcaption>
					<img src="data:image/png;base64,${app.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
					<figure style="margin:0"><figcaption style="padding:0 0 8px">${VERSIONE} · ${STATI[stato]}</figcaption>
					<img src="data:image/png;base64,${percorso.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
					</body>`);
				await doppia.screenshot({ path: resolve(FIANCO, nomeFoto(stato, tema, m)) });
				await doppia.close();
			}
			await ctx.close();
		}
});
