import { test, expect, type Browser, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer, type Computer } from '../personas/computer';

/**
 * Ovunque (porting, passo 5; il luogo 19 e 20 del percorso): i luoghi principali dell'app con le scelte che cambiano
 * tutto, nei due temi:
 * - il testo al 200% («Misura del testo», `reasonance-font-size` = `double`) alle quattro misure del percorso;
 * - più contrasto, i colori forzati del sistema, la modalità tranquilla e meno movimento, al computer (1440×900) e al
 *   telefono (390×844).
 * In ogni luogo: niente scorrimento di lato, il campo della domanda raggiungibile, e le regole di ciascuna scelta (axe con
 * più contrasto; i bordi delle finestre con i colori forzati; ombre al filetto nella tranquilla; nessun respiro con meno
 * movimento). Le foto in `screenshot-app-test/ovunque/`; se la pagina viva del percorso risponde, lo stesso luogo con la
 * stessa scelta le sta accanto in `screenshot-app-test/fianco-a-fianco-ovunque/`.
 *
 * `pnpm exec playwright test aspetto/luoghi-ovunque --workers=1`
 */

const RADICE = resolve(import.meta.dirname, '../../../../screenshot-app-test');
const FOTO = resolve(RADICE, 'ovunque');
const FIANCO = resolve(RADICE, 'fianco-a-fianco-ovunque');
const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4310/percorso/index.html';
const VERSIONE = (
	JSON.parse(
		readFileSync(resolve(import.meta.dirname, '../../src/lib/aspetto/ORIGINE.json'), 'utf8')
	) as { versione: string }
).versione;

const MISURE = {
	'1440x900': { width: 1440, height: 900 },
	'800x600': { width: 800, height: 600 },
	'1366x640': { width: 1366, height: 640 },
	'390x844': { width: 390, height: 844 }
} as const;
type NomeMisura = keyof typeof MISURE;
const TEMI = ['giorno', 'notte'] as const;
type Tema = (typeof TEMI)[number];

/** Le scelte, con le chiavi dell'app e quelle del percorso, e le misure a cui si provano. */
const MODI = {
	'testo-200': {
		app: { 'reasonance-font-size': 'double' },
		percorso: { 'reasonance-misura': '200' },
		misure: ['1440x900', '800x600', '1366x640', '390x844']
	},
	contrasto: {
		app: { 'reasonance-contrast': 'more' },
		percorso: { 'reasonance-contrasto': 'alto' },
		misure: ['1440x900', '390x844']
	},
	'colori-forzati': { app: {}, percorso: {}, misure: ['1440x900', '390x844'] },
	tranquilla: {
		app: { 'reasonance-calm': 'on' },
		percorso: { 'reasonance-tranquilla': 'si' },
		misure: ['1440x900', '390x844']
	},
	'meno-movimento': {
		app: { 'reasonance-motion': 'reduce' },
		percorso: { 'reasonance-movimento': 'ridotto' },
		misure: ['1440x900', '390x844']
	}
} as const satisfies Record<
	string,
	{ app: Record<string, string>; percorso: Record<string, string>; misure: NomeMisura[] }
>;
type Modo = keyof typeof MODI;

/** I luoghi fotografati, con l'indirizzo dello stesso luogo nel percorso. */
const LUOGHI = {
	casa: '#casa-vuota',
	'casa-chi': '#casa-chi',
	lavoro: '#lavoro',
	fatto: '#fatto',
	pagina: '#fatto',
	chat: '#chat',
	'imp-aspetto': '#imp-aspetto',
	'imp-progetti': '#imp-progetti',
	errore: '#errore',
	'primo-avvio': '#primo-avvio',
	collega: '#collega'
} as const;
type Luogo = keyof typeof LUOGHI;

/** La forma stretta dell'app (percorso-v1.6, P12): il telefono, o lo spazio vero ≤ 48rem (al 200% anche 800×600). */
const stretta = (page: Page) =>
	page.evaluate(() => document.documentElement.hasAttribute('data-stretta'));
const nomeFoto = (modo: Modo, luogo: Luogo, tema: Tema, m: NomeMisura) =>
	`${modo}-${luogo}-${tema}-${m}.png`;

test.describe.configure({ mode: 'serial' });

let conPercorso = false;
test.beforeAll(async ({ request }) => {
	mkdirSync(FOTO, { recursive: true });
	mkdirSync(FIANCO, { recursive: true });
	conPercorso = await request
		.get(PERCORSO, { timeout: 2000 })
		.then((r) => r.ok())
		.catch(() => false);
});

const campo = (page: Page) => page.getByRole('textbox', { name: 'La tua domanda' });
const conversazione = (page: Page) => page.getByRole('list', { name: 'La conversazione' });

/** Finché qualcosa entra o esce (le animazioni che finiscono: il respiro no). */
async function fermo(page: Page): Promise<void> {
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
}

/** Le regole di ogni luogo, quelle della scelta, e la foto. */
async function guarda(page: Page, modo: Modo, luogo: Luogo, tema: Tema, m: NomeMisura) {
	await fermo(page);
	const dove = `${luogo} (${modo}, ${tema}, ${m})`;
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, `${dove}: scorre di lato`).toBe(false);

	// le finestre col velo e i menu: dentro lo schermo, in larghezza
	const fuori = await page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('dialog[open], .menu:not([hidden])')]
			.filter((d) => d.getClientRects().length)
			.map((d) => d.getBoundingClientRect())
			.some((r) => r.left < -1 || r.right > innerWidth + 1)
	);
	expect(fuori, `${dove}: una finestra esce dallo schermo`).toBe(false);

	if (modo === 'contrasto' && m === '1440x900') await expectNoPageA11yViolations(page);
	if (modo === 'colori-forzati') {
		// le finestre disegnate con le ombre riprendono un bordo (le ombre, i colori forzati le tolgono)
		const senzaBordo = await page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'.menu, .impostazioni, .collega, .conferma, .elenco, .avviso, .scheda'
				)
			]
				.filter((d) => d.getClientRects().length && getComputedStyle(d).visibility !== 'hidden')
				.filter((d) => {
					const s = getComputedStyle(d);
					return s.borderTopStyle === 'none' || parseFloat(s.borderTopWidth) < 1;
				})
				.map((d) => d.className)
		);
		expect(senzaBordo, `${dove}: finestre senza bordo nei colori forzati`).toEqual([]);
	}
	if (modo === 'tranquilla') {
		// le ombre al filetto: nessuna ombra sfocata sui pezzi del disegno
		const sfocate = await page.evaluate(() =>
			[
				...document.querySelectorAll<HTMLElement>(
					'form.campo, .menu, .impostazioni, .collega, .conferma, .elenco, .tessera, .avviso'
				)
			]
				.filter((d) => d.getClientRects().length)
				.filter((d) => {
					const o = getComputedStyle(d).boxShadow;
					if (!o || o === 'none') return false;
					// ogni ombra «colore x y sfocatura diffusione»: la sfocatura deve essere 0
					return o.split(/,(?![^(]*\))/).some((parte) => {
						const px = [...parte.matchAll(/(-?[\d.]+)px/g)].map((x) => parseFloat(x[1]));
						return px.length >= 3 && px[2] > 0;
					});
				})
				.map((d) => d.className)
		);
		expect(sfocate, `${dove}: ombre sfocate nella modalità tranquilla`).toEqual([]);
	}
	await page.screenshot({ path: resolve(FOTO, nomeFoto(modo, luogo, tema, m)) });
}

/** Un contesto nuovo (memoria del browser vuota) con la scelta, il tema e la misura, e l'app con il computer finto. */
async function apri(
	browser: Browser,
	modo: Modo,
	tema: Tema,
	m: NomeMisura,
	opz: { benvenuto?: boolean; cli?: Computer['cli'] } & Partial<Omit<Computer, 'cli'>> = {}
): Promise<Page> {
	const ctx = await browser.newContext({
		viewport: MISURE[m],
		reducedMotion: modo === 'meno-movimento' ? 'no-preference' : 'reduce',
		forcedColors: modo === 'colori-forzati' ? 'active' : 'none'
	});
	const page = await ctx.newPage();
	await page.addInitScript(
		([t, visto, chiavi]) => {
			if (visto) localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
			for (const [k, v] of Object.entries(chiavi)) localStorage.setItem(k, v);
		},
		[tema, !opz.benvenuto, MODI[modo].app as Record<string, string>] as const
	);
	const { benvenuto: _b, cli, ...resto } = opz;
	await computer(page, {
		...resto,
		cli: cli ?? {
			claude: { installata: true, collegata: true },
			antigravity: { installata: true, collegata: false }
		},
		ritmo: 400
	});
	await page.goto('/');
	return page;
}

/** Ciò che ogni scelta scrive sulla radice (le chiavi di sempre diventano gli attributi del disegno). */
async function scelta(page: Page, modo: Modo) {
	const html = page.locator('html');
	if (modo === 'testo-200') {
		await expect(html).toHaveAttribute('data-misura', '200');
		await expect(html).toHaveCSS('font-size', '32px');
	}
	if (modo === 'contrasto') await expect(html).toHaveAttribute('data-contrasto', 'alto');
	if (modo === 'tranquilla') await expect(html).toHaveAttribute('data-tranquilla', '');
	if (modo === 'meno-movimento') await expect(html).toHaveAttribute('data-movimento', 'ridotto');
}

for (const [modo, d] of Object.entries(MODI) as [Modo, (typeof MODI)[Modo]][])
	for (const tema of TEMI)
		for (const m of d.misure as readonly NomeMisura[])
			test(`ovunque: ${modo} (${tema}, ${m})`, async ({ browser }) => {
				test.setTimeout(180_000);
				const errori: string[] = [];
				const segui = (p: Page) => p.on('pageerror', (e) => errori.push(e.message));

				// la casa e «Chi lavora con te»
				let page = await apri(browser, modo, tema, m);
				segui(page);
				await expect(campo(page)).toBeVisible();
				await scelta(page, modo);
				await expect(page.locator('form.campo .campo__nota')).not.toHaveText(/^Controllo/);
				await guarda(page, modo, 'casa', tema, m);

				await page.locator('.conversazione__dove .testata__scelta').nth(1).click();
				const chi = page.getByRole('dialog', { name: 'Chi lavora con te' });
				await expect(chi).toBeVisible();
				await guarda(page, modo, 'casa-chi', tema, m);
				if (await stretta(page)) {
					// al telefono i menu salgono dal basso, larghi quanto lo schermo
					const r = (await page.locator('.menu:not([hidden])').last().boundingBox())!;
					expect(MISURE[m].height - (r.y + r.height), 'il menu sta in basso').toBeLessThan(24);
					expect(r.width, 'il menu è largo quanto lo schermo').toBeGreaterThan(
						MISURE[m].width - 40
					);
				}
				await page.keyboard.press('Escape');
				await expect(chi).toBeHidden();

				// un turno: in corso, finito
				await campo(page).fill(
					'Fammi una pagina per il mio ristorante: orari, menù e come prenotare'
				);
				await page.getByRole('button', { name: 'Invia', exact: true }).click();
				await page
					.getByRole('dialog', { name: 'Come chiamo la cartella?' })
					.getByRole('button', { name: 'Crea e comincia' })
					.click();
				await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
				await expect(page.locator('.turno[data-vivo] .passo__frase')).toContainText(/\S/);
				if (modo === 'meno-movimento' || modo === 'tranquilla') {
					// il respiro si ferma: lo stato «in corso» resta detto a parole
					const infinite = await page.evaluate(
						() =>
							document
								.getAnimations()
								.filter(
									(a) => a.playState === 'running' && a.effect?.getTiming().iterations === Infinity
								).length
					);
					expect(infinite, 'nessun respiro con meno movimento').toBe(0);
				}
				await guarda(page, modo, 'lavoro', tema, m);
				await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', {
					timeout: 20_000
				});
				await guarda(page, modo, 'fatto', tema, m);
				if ((await stretta(page)) && modo !== 'testo-200') {
					// al telefono la linea sta sopra il campo
					const linea = (await page.locator('section.linea').boundingBox())!;
					const f = (await page.locator('form.campo').boundingBox())!;
					expect(linea.y + linea.height, 'la linea sopra il campo').toBeLessThanOrEqual(f.y + 1);
				}
				// la finestra che scorre tutta insieme (al 200% al telefono) arriva sull'ultima richiesta, non resta in cima (P7)
				if (await conversazione(page).evaluate((l) => getComputedStyle(l).overflowY === 'visible'))
					await expect(
						conversazione(page).locator('li.turno').last().locator('.turno__domanda')
					).toBeInViewport();
				// la conversazione mostra almeno due righe, anche al 200% nelle finestre basse (800×600, 1366×640): lì la
				// finestra prende la forma stretta con la misura vera del testo (percorso-v1.6, P12; prima, con la v1.5.1, la
				// conversazione restava a zero righe: porting/passo-5.md, difetto 5)
				const righe = await conversazione(page).evaluate((l) => {
					const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
					return getComputedStyle(l).overflowY === 'visible'
						? Infinity
						: l.getBoundingClientRect().height / (fs * 1.5);
				});
				expect(righe, 'la conversazione mostra almeno due righe').toBeGreaterThanOrEqual(2);
				if (modo === 'testo-200')
					expect(
						await stretta(page),
						'al 200% lo spazio vero è al più 48rem: la forma stretta'
					).toBe(true);
				// il campo si raggiunge sempre (al 200% scorre con la finestra, ma resta attaccato in basso)
				await expect(campo(page)).toBeInViewport();

				// la pagina: nella forma stretta (il telefono, il testo grande) a tutto schermo, con «Torna alla chat»
				if (await stretta(page)) {
					await page
						.locator('.conversazione__testa')
						.getByRole('button', { name: 'La pagina' })
						.click();
					const palco = page.locator('#palco');
					await expect(palco).toBeVisible();
					expect((await palco.boundingBox())!.width).toBeGreaterThan(MISURE[m].width - 24);
					await guarda(page, modo, 'pagina', tema, m);
					await palco.getByRole('button', { name: 'Torna alla chat' }).click();
					await expect(palco).toBeHidden();
					await expect(campo(page)).toBeFocused();
				} else {
					await page
						.getByRole('tablist', { name: 'Che cosa guardare' })
						.getByRole('tab', { name: 'La pagina' })
						.click();
					await guarda(page, modo, 'pagina', tema, m);
				}

				// Progetti e chat
				await page.locator('.testata__progetto').click();
				await page
					.getByRole('dialog', { name: 'Il progetto' })
					.getByRole('button', { name: /^Tutte le chat/ })
					.click();
				const elenco = page.getByRole('complementary', { name: 'Progetti e chat' });
				await expect(elenco).toBeVisible();
				await guarda(page, modo, 'chat', tema, m);
				await page.keyboard.press('Escape');
				await expect(elenco).toBeHidden();

				// le Impostazioni, l'Aspetto
				await campo(page).focus();
				await page.keyboard.press('Control+,');
				const imp = page.getByRole('dialog', { name: 'Impostazioni' });
				await expect(imp).toBeVisible();
				await imp
					.getByRole('navigation', { name: 'Sezioni' })
					.getByRole('button', { name: 'Aspetto' })
					.click();
				await expect(imp.getByRole('region', { name: 'Aspetto' })).toBeVisible();
				await guarda(page, modo, 'imp-aspetto', tema, m);
				// il fondo della sezione si raggiunge (al telefono, al 200%)
				const ultima = imp.getByRole('region', { name: 'Aspetto' }).locator('.imp-riga').last();
				await ultima.scrollIntoViewIfNeeded();
				await expect(ultima).toBeInViewport();
				// Progetti, con la riga «Reasonance fra gli autori dei commit» (percorso-v1.8.19): si guarda e si raggiunge, anche al telefono e al 200%
				await imp
					.getByRole('navigation', { name: 'Sezioni' })
					.getByRole('button', { name: 'Progetti' })
					.click();
				await expect(imp.getByRole('region', { name: 'Progetti' })).toBeVisible();
				await guarda(page, modo, 'imp-progetti', tema, m);
				const coautore = imp.getByRole('switch', { name: 'Reasonance fra gli autori dei commit' });
				await coautore.scrollIntoViewIfNeeded();
				await expect(coautore).toBeInViewport();
				await page.keyboard.press('Escape');
				await expect(imp).toBeHidden();

				// la scheda d'errore
				await page.context().close();
				page = await apri(browser, modo, tema, m, {
					avvioRotto: 'spawn /usr/bin/claude: EACCES (permesso negato)'
				});
				segui(page);
				await campo(page).fill('Fammi una pagina per il mio ristorante');
				await page.getByRole('button', { name: 'Invia', exact: true }).click();
				await page
					.getByRole('dialog', { name: 'Come chiamo la cartella?' })
					.getByRole('button', { name: 'Crea e comincia' })
					.click();
				const scheda = page.locator('.errore-scheda');
				await expect(scheda).toBeVisible();
				await scheda.scrollIntoViewIfNeeded();
				// i comandi della scheda restano nella colonna (vanno a capo)
				const [s, comandi] = await Promise.all([
					scheda.boundingBox(),
					scheda.locator('.errore-scheda__comandi').boundingBox()
				]);
				expect(
					comandi!.x + comandi!.width,
					'i comandi della scheda nella colonna'
				).toBeLessThanOrEqual(s!.x + s!.width + 1);
				await guarda(page, modo, 'errore', tema, m);

				// il primo avvio e Collega (al telefono sale dal basso)
				await page.context().close();
				page = await apri(browser, modo, tema, m, { benvenuto: true });
				segui(page);
				await expect(
					page.getByRole('heading', { level: 1, name: 'Benvenuto in Reasonance' })
				).toBeVisible();
				await expect(page.locator('.ai-riga[data-stato="cerca"]')).toHaveCount(0);
				await guarda(page, modo, 'primo-avvio', tema, m);
				await page.getByRole('button', { name: 'Collega Antigravity CLI' }).click();
				const collega = page.getByRole('dialog', { name: 'Collega Antigravity CLI' });
				await expect(collega).toBeVisible();
				if (await stretta(page)) {
					const r = (await collega.boundingBox())!;
					expect(MISURE[m].height - (r.y + r.height), 'Collega sta in basso').toBeLessThan(2);
				}
				await guarda(page, modo, 'collega', tema, m);

				await page.context().close();
				expect(errori, 'errori della pagina').toEqual([]);
			});

/** Lo stesso luogo nel percorso, con la stessa scelta, accanto alla foto dell'app. */
test('ovunque: fianco a fianco con il percorso', async ({ browser }) => {
	test.skip(!conPercorso, 'la pagina viva del percorso (http://127.0.0.1:4310) non risponde');
	test.setTimeout(900_000);
	const attesa: Partial<Record<Luogo, number>> = { lavoro: 1500, fatto: 2500, pagina: 2500 };
	for (const [modo, d] of Object.entries(MODI) as [Modo, (typeof MODI)[Modo]][])
		for (const tema of TEMI)
			for (const m of d.misure as readonly NomeMisura[]) {
				const ctx = await browser.newContext({
					viewport: MISURE[m],
					reducedMotion: 'reduce',
					forcedColors: modo === 'colori-forzati' ? 'active' : 'none'
				});
				await ctx.addInitScript(
					([t, chiavi]) => {
						localStorage.setItem('reasonance-tema', t);
						localStorage.setItem('reasonance-movimento', 'ridotto');
						for (const [k, v] of Object.entries(chiavi)) localStorage.setItem(k, v);
					},
					[tema, d.percorso as Record<string, string>] as const
				);
				const p = await ctx.newPage();
				for (const [luogo, indirizzo] of Object.entries(LUOGHI) as [Luogo, string][]) {
					let app: Buffer;
					try {
						app = readFileSync(resolve(FOTO, nomeFoto(modo, luogo, tema, m)));
					} catch {
						continue;
					}
					await p.goto('about:blank');
					await p.goto(`${PERCORSO}${indirizzo}`);
					await p.waitForTimeout(attesa[luogo] ?? 1200);
					if (luogo === 'pagina' && (await stretta(p)))
						await p
							.locator(
								'.conversazione__testa [data-apri-anteprima], .conversazione__testa button',
								{
									hasText: 'La pagina'
								}
							)
							.first()
							.click()
							.then(() => p.waitForTimeout(900))
							.catch(() => {});
					const percorso = await p.screenshot();
					const { width: w, height: h } = MISURE[m];
					const doppia = await ctx.newPage();
					await doppia.setViewportSize({ width: w * 2 + 48, height: h + 72 });
					await doppia.setContent(`<!doctype html><meta charset="utf-8">
						<body style="margin:0;padding:12px;display:flex;gap:24px;background:#777;font:600 15px system-ui;color:#fff">
						<figure style="margin:0"><figcaption style="padding:0 0 8px">App · ${luogo} · ${modo} · ${tema} · ${m}</figcaption>
						<img src="data:image/png;base64,${app.toString('base64')}" width="${w}" height="${h}"></figure>
						<figure style="margin:0"><figcaption style="padding:0 0 8px">${VERSIONE} · ${indirizzo}</figcaption>
						<img src="data:image/png;base64,${percorso.toString('base64')}" width="${w}" height="${h}"></figure>
						</body>`);
					await doppia.screenshot({ path: resolve(FIANCO, nomeFoto(modo, luogo, tema, m)) });
					await doppia.close();
				}
				await ctx.close();
			}
});
