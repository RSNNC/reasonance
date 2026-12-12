import { test, expect, type Browser, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer } from '../personas/computer';

/**
 * La forma stretta con la misura vera del testo (percorso-v1.6, P12; porting, passo 5b). Le media query misurano in rem
 * del browser, non con la «Misura del testo»: a 800×600 col testo al 200% lo spazio vero è di 25rem, e la finestra deve
 * prendere la forma del telefono invece di lasciare la conversazione a zero righe e il risultato in una striscia.
 *
 * Testo al 100, 150 e 200% alle quattro misure del percorso, nei due temi, in quattro luoghi (il lavoro finito, la casa,
 * le Impostazioni, il primo avvio): la forma attesa (scritta qui a mano dalla regola, non letta dall'app), niente di
 * lato, nessuna parte sotto la misura leggibile. Poi il cambio di forma, senza salti: già giusta al primo disegno, la
 * misura cambiata nelle Impostazioni e con Ctrl + −, la finestra che cambia, il fuoco nel risultato e nella chat.
 * Le foto in `screenshot-app-test/forma-stretta/`.
 *
 * `pnpm exec playwright test aspetto/forma-stretta --workers=1`
 */

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/forma-stretta');
const MISURE = {
	'800x600': { width: 800, height: 600 },
	'1366x640': { width: 1366, height: 640 },
	'1440x900': { width: 1440, height: 900 },
	'390x844': { width: 390, height: 844 }
} as const;
type NomeMisura = keyof typeof MISURE;
const TESTO = { '100': 'normal', '125': 'large', '150': 'xlarge', '200': 'double' } as const;
type Testo = keyof typeof TESTO;
const TEMI = ['giorno', 'notte'] as const;
type Tema = (typeof TEMI)[number];

/** La regola, scritta a mano: larghezza vera ≤ 48rem o altezza vera ≤ 28rem (e al telefono sempre). */
const attesa = (m: NomeMisura, t: Testo) => {
	const { width: w, height: h } = MISURE[m];
	const px = (16 * Number(t)) / 100;
	return w <= 768 || w / px <= 48 || h / px <= 28;
};

/** L'etichetta del disegno nell'app (src/lib/aspetto/ORIGINE.json), per la didascalia delle foto fianco a fianco. */
const VERSIONE = (
	JSON.parse(
		readFileSync(resolve(import.meta.dirname, '../../src/lib/aspetto/ORIGINE.json'), 'utf8')
	) as { versione: string }
).versione;

const RIGHE_MIN = 4;
const RISULTATO_REM = 20;
const RISULTATO_RIGHE = 8;

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => mkdirSync(FOTO, { recursive: true }));

const campo = (page: Page) => page.getByRole('textbox', { name: 'La tua domanda' });
const conversazione = (page: Page) => page.getByRole('list', { name: 'La conversazione' });

async function apri(
	browser: Browser,
	m: NomeMisura,
	t: Testo,
	tema: Tema = 'giorno',
	opz: { benvenuto?: boolean; prima?: () => void } = {}
): Promise<Page> {
	const ctx = await browser.newContext({ viewport: MISURE[m] });
	const page = await ctx.newPage();
	await page.addInitScript(
		([tema, visto, misura]) => {
			if (visto) localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-theme', tema === 'notte' ? 'dark' : 'light');
			localStorage.setItem('reasonance-font-size', misura);
		},
		[tema, !opz.benvenuto, TESTO[t]] as const
	);
	if (opz.prima) await page.addInitScript(opz.prima);
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			antigravity: { installata: true, collegata: false }
		},
		ritmo: 150
	});
	await page.goto('/');
	return page;
}

/** Un turno fino in fondo (la cartella nuova, il lavoro, «Fatto»). */
async function turno(page: Page): Promise<void> {
	await campo(page).fill('Fammi una pagina per il mio ristorante: orari, menù e come prenotare');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await page.waitForTimeout(300);
	// Il puntatore resta dov'è stato l'ultimo clic, in mezzo alla finestra. Quando la forma cambia, sotto di lui c'è un'altra
	// cosa (la conversazione, poi il risultato, poi di nuovo la conversazione): `:hover` passa da un elemento all'altro e la
	// barra di scorrimento della conversazione si colora con la sua dissolvenza (`scrollbar-color`, composizione.css). Era
	// quella la «transizione al cambio di forma» che la prova a volte vedeva e a volte no, secondo quando il browser rifaceva il
	// conto di `:hover` (#380, `forma-stretta:372`: 4 su 6 rosse). Un passaggio di puntatore non è un salto di forma: il
	// puntatore si parcheggia nella barra della finestra, che a nessuna misura sta sotto una barra di scorrimento.
	await page.mouse.move(40, 12);
}

/** Quanto si legge di ogni parte, nella pagina. */
function misure() {
	const r = document.documentElement;
	const px = parseFloat(getComputedStyle(r).fontSize);
	const lh = px * 1.5;
	const visibile = (e: Element | null): e is HTMLElement =>
		!!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
	const campo = document.querySelector('form.campo');
	const imp = document.querySelector<HTMLElement>('dialog.impostazioni[open], .impostazioni[open]');
	const alto = visibile(campo) && !imp ? campo.getBoundingClientRect().top : innerHeight;
	const righe = (e: Element | null) => {
		if (!visibile(e)) return 0;
		const b = e.getBoundingClientRect();
		return Math.max(0, Math.min(alto, b.bottom, innerHeight) - Math.max(0, b.top)) / lh;
	};
	const palco = document.querySelector('#palco');
	const pb = palco?.getBoundingClientRect();
	const ib = imp?.getBoundingClientRect();
	return {
		px,
		stretta: r.hasAttribute('data-stretta'),
		lato: r.scrollWidth > r.clientWidth + 1,
		turni: +righe(document.querySelector('ol.conversazione__turni, .conversazione__turni')).toFixed(
			1
		),
		casa: +righe(document.querySelector('.casa__inizio')).toFixed(1),
		palco: {
			visibile: visibile(palco),
			largaRem: pb ? +(pb.width / px).toFixed(1) : 0,
			altaRighe: pb ? +(pb.height / lh).toFixed(1) : 0,
			tutto: !!pb && pb.width >= innerWidth - 1 && pb.height >= innerHeight - 1 && pb.top <= 1
		},
		imp: ib
			? {
					dentro:
						ib.top >= -1 &&
						ib.left >= -1 &&
						ib.right <= innerWidth + 1 &&
						ib.bottom <= innerHeight + 1,
					piena: ib.width >= innerWidth - 1,
					corpo: +righe(imp!.querySelector('.impostazioni__corpo')).toFixed(1)
				}
			: null
	};
}

/** Le transizioni in corsa due fotogrammi dopo un cambio (devono essere zero: la forma cambia in un colpo). */
const transizioni = (page: Page) =>
	page.evaluate(
		() =>
			new Promise<string[]>((ok) =>
				requestAnimationFrame(() =>
					requestAnimationFrame(() =>
						ok(
							document
								.getAnimations()
								.filter((a) => a instanceof CSSTransition && a.playState === 'running')
								.map(
									(a) =>
										`${((a as CSSTransition).effect as KeyframeEffect | null)?.target?.className}:${(a as CSSTransition).transitionProperty}`
								)
						)
					)
				)
			)
	);

/** Il nome e la forma attesa, per i messaggi. */
const nome = (luogo: string, m: NomeMisura, t: Testo, tema: Tema) =>
	`${luogo} al ${t}% a ${m} (${tema}): ${attesa(m, t) ? 'stretta' : 'due colonne'}`;

for (const tema of TEMI)
	for (const t of ['100', '150', '200'] as const)
		for (const m of Object.keys(MISURE) as NomeMisura[])
			test(`forma stretta: testo al ${t}% a ${m} (${tema})`, async ({ browser }) => {
				test.setTimeout(120_000);
				const deve = attesa(m, t);
				const errori: string[] = [];

				// la casa
				let page = await apri(browser, m, t, tema);
				page.on('pageerror', (e) => errori.push(e.message));
				await expect(campo(page)).toBeVisible();
				await expect(page.locator('html')).toHaveCSS('font-size', `${(16 * Number(t)) / 100}px`);
				let r = await page.evaluate(misure);
				expect(r.stretta, nome('la casa', m, t, tema)).toBe(deve);
				expect(r.lato, 'scorre di lato').toBe(false);
				expect(r.casa, 'la casa si legge').toBeGreaterThanOrEqual(RIGHE_MIN);
				await page.screenshot({ path: resolve(FOTO, `casa-${t}-${m}-${tema}.png`) });

				// il lavoro finito
				await turno(page);
				r = await page.evaluate(misure);
				const dove = nome('il lavoro finito', m, t, tema);
				expect(r.stretta, dove).toBe(deve);
				expect(r.lato, `${dove}: scorre di lato`).toBe(false);
				expect(r.turni, `${dove}: la conversazione si legge`).toBeGreaterThanOrEqual(RIGHE_MIN);
				await expect(campo(page)).toBeInViewport();
				await page.screenshot({ path: resolve(FOTO, `fatto-${t}-${m}-${tema}.png`) });
				if (!deve) {
					expect(r.palco.visibile, `${dove}: il risultato accanto`).toBe(true);
					expect(r.palco.largaRem, `${dove}: il risultato largo`).toBeGreaterThanOrEqual(
						RISULTATO_REM
					);
					expect(r.palco.altaRighe, `${dove}: il risultato alto`).toBeGreaterThanOrEqual(
						RISULTATO_RIGHE
					);
				} else {
					// nella forma stretta il risultato è chiuso finché non lo si apre; poi a tutto schermo con «Torna alla chat»
					expect(r.palco.visibile, `${dove}: il risultato chiuso`).toBe(false);
					await page
						.locator('.conversazione__testa')
						.getByRole('button', { name: 'La pagina' })
						.click();
					const palco = page.locator('#palco');
					await expect(palco).toBeVisible();
					await page.waitForTimeout(300);
					const a = await page.evaluate(misure);
					expect(a.palco.tutto, `${dove}: il risultato a tutto schermo`).toBe(true);
					const torna = palco.getByRole('button', { name: 'Torna alla chat' });
					await expect(torna).toBeInViewport();
					await expect(torna, '«Torna alla chat» ha il fuoco').toBeFocused();
					await page.screenshot({ path: resolve(FOTO, `pagina-${t}-${m}-${tema}.png`) });
					await torna.click();
					await expect(palco).toBeHidden();
					await expect(campo(page)).toBeFocused();
				}

				// le Impostazioni
				await campo(page).focus();
				await page.keyboard.press('Control+,');
				const imp = page.getByRole('dialog', { name: 'Impostazioni' });
				await expect(imp).toBeVisible();
				await page.waitForTimeout(300);
				r = await page.evaluate(misure);
				expect(r.imp, 'le Impostazioni').not.toBeNull();
				expect(r.imp!.dentro, `${nome('le Impostazioni', m, t, tema)}: dentro la finestra`).toBe(
					true
				);
				expect(r.imp!.corpo, 'le Impostazioni si leggono').toBeGreaterThanOrEqual(RIGHE_MIN);
				if (deve) expect(r.imp!.piena, 'nella forma stretta a pagina intera').toBe(true);
				expect(r.lato).toBe(false);
				await page.screenshot({ path: resolve(FOTO, `impostazioni-${t}-${m}-${tema}.png`) });
				await page.context().close();

				// il primo avvio
				page = await apri(browser, m, t, tema, { benvenuto: true });
				page.on('pageerror', (e) => errori.push(e.message));
				const titolo = page.getByRole('heading', { level: 1, name: 'Benvenuto in Reasonance' });
				await expect(titolo).toBeVisible();
				r = await page.evaluate(misure);
				expect(r.stretta, nome('il primo avvio', m, t, tema)).toBe(deve);
				expect(r.lato, 'il primo avvio scorre di lato').toBe(false);
				expect(
					(await titolo.boundingBox())!.x + (await titolo.boundingBox())!.width
				).toBeLessThanOrEqual(MISURE[m].width + 1);
				await page.screenshot({ path: resolve(FOTO, `primo-avvio-${t}-${m}-${tema}.png`) });
				await page.context().close();
				expect(errori, 'errori della pagina').toEqual([]);
			});

test.describe('il cambio di forma, senza salti', () => {
	for (const [t, deve] of [
		['200', true],
		['100', false]
	] as const)
		test(`già giusta al primo disegno (${t}% a 800×600: ${deve ? 'stretta' : 'due colonne'})`, async ({
			browser
		}) => {
			const page = await apri(browser, '800x600', t, 'giorno', {
				prima: () => {
					const w = window as unknown as { __primo?: boolean; __cambi: boolean[] };
					w.__cambi = [];
					// al primo fotogramma in cui l'app c'è: la forma che si disegna; poi, ogni volta che cambia
					const giro = () => {
						if (!document.querySelector('.app')) return void requestAnimationFrame(giro);
						const r = document.documentElement;
						w.__primo = r.hasAttribute('data-stretta');
						new MutationObserver(() => w.__cambi.push(r.hasAttribute('data-stretta'))).observe(r, {
							attributes: true,
							attributeFilter: ['data-stretta']
						});
					};
					requestAnimationFrame(giro);
				}
			});
			await expect(campo(page)).toBeVisible();
			await page.waitForTimeout(500);
			const r = await page.evaluate(() => {
				const w = window as unknown as { __primo?: boolean; __cambi: boolean[] };
				return {
					primo: w.__primo,
					cambi: w.__cambi,
					ora: document.documentElement.hasAttribute('data-stretta')
				};
			});
			expect(r).toEqual({ primo: deve, cambi: [], ora: deve });
			await page.context().close();
		});

	test('la misura del testo cambiata nelle Impostazioni (125 → 150% a 1366×640): stretta in un colpo, il fuoco resta sul comando', async ({
		browser
	}) => {
		const page = await apri(browser, '1366x640', '125');
		await expect(campo(page)).toBeVisible();
		expect((await page.evaluate(misure)).stretta).toBe(false);
		await campo(page).focus();
		await page.keyboard.press('Control+,');
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		await imp
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'Aspetto' })
			.click();
		const piu = imp.getByRole('button', { name: 'Più grande' });
		await piu.focus();
		await page.evaluate(() => {
			const r = document.documentElement;
			const w = window as unknown as { __cambi: string[] };
			w.__cambi = [];
			new MutationObserver((ms) =>
				ms.forEach((x) => w.__cambi.push(`${x.attributeName}:${r.hasAttribute(x.attributeName!)}`))
			).observe(r, { attributes: true, attributeFilter: ['data-stretta', 'data-cambia-forma'] });
		});
		await page.keyboard.press('Enter');
		const tr = await transizioni(page);
		const dopo = await page.evaluate(() => ({
			cambi: (window as unknown as { __cambi: string[] }).__cambi,
			misura: document.documentElement.dataset.misura,
			cambia: document.documentElement.hasAttribute('data-cambia-forma')
		}));
		expect(dopo.misura).toBe('150');
		expect(dopo.cambi.slice(0, 3)).toEqual([
			'data-stretta:true',
			'data-cambia-forma:true',
			'data-cambia-forma:false'
		]);
		expect(dopo.cambia).toBe(false);
		expect(tr, 'nessuna transizione al cambio di forma').toEqual([]);
		await expect(piu).toBeFocused();
		await expect(piu).toBeInViewport();
		const r = await page.evaluate(misure);
		expect(r.imp?.piena, 'le Impostazioni a pagina intera').toBe(true);
		// indietro: due colonne, il fuoco sul comando
		const meno = imp.getByRole('button', { name: 'Più piccolo' });
		await meno.focus();
		await page.keyboard.press('Enter');
		expect(await transizioni(page)).toEqual([]);
		expect((await page.evaluate(misure)).stretta).toBe(false);
		await expect(meno).toBeFocused();
		await expect(meno).toBeInViewport();
		await page.context().close();
	});

	test('Ctrl + − e Ctrl + dal campo (1366×640): la forma cambia, il fuoco resta nel campo', async ({
		browser
	}) => {
		const page = await apri(browser, '1366x640', '150');
		await expect(campo(page)).toBeVisible();
		expect((await page.evaluate(misure)).stretta).toBe(true);
		await campo(page).focus();
		await page.keyboard.press('Control+-');
		expect(await transizioni(page)).toEqual([]);
		await expect(page.locator('html')).toHaveAttribute('data-misura', '125');
		expect((await page.evaluate(misure)).stretta).toBe(false);
		await expect(campo(page)).toBeFocused();
		await page.keyboard.press('Control+=');
		expect(await transizioni(page)).toEqual([]);
		expect((await page.evaluate(misure)).stretta).toBe(true);
		await expect(campo(page)).toBeFocused();
		await expect(campo(page)).toBeInViewport();
		await page.context().close();
	});

	test('la finestra da 1366×640 a 1440×900 e indietro, al 150%: stretta, due colonne, stretta', async ({
		browser
	}) => {
		test.setTimeout(60_000);
		const page = await apri(browser, '1366x640', '150');
		await turno(page);
		const a = await page.evaluate(misure);
		await page.setViewportSize(MISURE['1440x900']);
		const trA = await transizioni(page);
		const b = await page.evaluate(misure);
		await page.setViewportSize(MISURE['1366x640']);
		const trB = await transizioni(page);
		await page.waitForTimeout(300);
		const c = await page.evaluate(misure);
		expect([a.stretta, b.stretta, c.stretta]).toEqual([true, false, true]);
		expect(b.palco.visibile && b.palco.largaRem >= RISULTATO_REM, 'il risultato accanto').toBe(
			true
		);
		expect(b.turni).toBeGreaterThanOrEqual(RIGHE_MIN);
		// tornata stretta: chi era nella chat resta nella chat (il risultato chiuso), la conversazione si legge
		expect(c.palco.visibile, 'il risultato chiuso').toBe(false);
		expect(c.turni).toBeGreaterThanOrEqual(RIGHE_MIN);
		expect([...trA, ...trB], 'nessuna transizione al cambio di forma').toEqual([]);
		await page.context().close();
	});

	test('il fuoco nel risultato quando la finestra diventa stretta: il risultato resta, a tutto schermo', async ({
		browser
	}) => {
		test.setTimeout(60_000);
		const page = await apri(browser, '1440x900', '150');
		await turno(page);
		const vista = page
			.getByRole('tablist', { name: 'Che cosa guardare' })
			.getByRole('tab', { name: 'La cartella' });
		await vista.focus();
		await page.setViewportSize(MISURE['1366x640']);
		expect(await transizioni(page)).toEqual([]);
		const r = await page.evaluate(misure);
		expect(r.stretta).toBe(true);
		expect(r.palco.tutto, 'il risultato a tutto schermo').toBe(true);
		await expect(vista).toBeFocused();
		await expect(page.locator('#palco')).toHaveAttribute('data-aperta');
		await page.locator('#palco').getByRole('button', { name: 'Torna alla chat' }).click();
		await expect(page.locator('#palco')).toBeHidden();
		await expect(campo(page)).toBeFocused();
		await page.context().close();
	});

	test('il fuoco nella chat quando la finestra diventa stretta: resta nella chat', async ({
		browser
	}) => {
		test.setTimeout(60_000);
		const page = await apri(browser, '1440x900', '150');
		await turno(page);
		await expect(page.locator('#palco')).toBeVisible();
		await campo(page).focus();
		await page.setViewportSize(MISURE['800x600']);
		expect(await transizioni(page)).toEqual([]);
		expect((await page.evaluate(misure)).stretta).toBe(true);
		await expect(page.locator('#palco')).toBeHidden();
		await expect(campo(page)).toBeFocused();
		await page.context().close();
	});
});

/**
 * Le foto della forma stretta accanto alla pagina viva del percorso (passo 7, per il giudice): lo stesso luogo, nello stesso
 * tema, alla stessa misura e col testo alla stessa grandezza (`?misura=` dell'indirizzo del percorso). Serve la pagina viva
 * (`E2E_PERCORSO`, di serie `http://127.0.0.1:4310/percorso/index.html`); senza, la prova salta. Le foto dell'app sono quelle
 * fatte dalle prove qui sopra (`screenshot-app-test/forma-stretta/`): vanno prima.
 */
const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4310/percorso/index.html';
const FIANCO = resolve(FOTO, '../fianco-a-fianco-forma-stretta');
const LUOGHI_DEL_PERCORSO = {
	casa: '#casa-vuota',
	fatto: '#fatto',
	pagina: '#fatto',
	impostazioni: '#imp-aspetto',
	'primo-avvio': '#primo-avvio'
} as const;

test('forma stretta: fianco a fianco con il percorso', async ({ browser, request }) => {
	const conPercorso = await request
		.get(PERCORSO, { timeout: 2000 })
		.then((r) => r.ok())
		.catch(() => false);
	test.skip(!conPercorso, 'la pagina viva del percorso non risponde');
	test.setTimeout(1_800_000);
	mkdirSync(FIANCO, { recursive: true });
	for (const tema of TEMI)
		for (const t of ['100', '150', '200'] as const)
			for (const m of Object.keys(MISURE) as NomeMisura[]) {
				const { width: w, height: h } = MISURE[m];
				const ctx = await browser.newContext({ viewport: MISURE[m], reducedMotion: 'reduce' });
				await ctx.addInitScript(
					([tm]) => {
						localStorage.setItem('reasonance-tema', tm);
						localStorage.setItem('reasonance-movimento', 'ridotto');
					},
					[tema] as const
				);
				const p = await ctx.newPage();
				for (const [luogo, indirizzo] of Object.entries(LUOGHI_DEL_PERCORSO)) {
					const file = resolve(FOTO, `${luogo}-${t}-${m}-${tema}.png`);
					if (!existsSync(file)) continue;
					const app = readFileSync(file);
					await p.goto('about:blank');
					await p.goto(`${PERCORSO}${indirizzo}?misura=${t}`);
					await p.waitForTimeout(luogo === 'casa' ? 1500 : 2800);
					if (
						luogo === 'pagina' &&
						(await p.evaluate(() => document.documentElement.hasAttribute('data-stretta')))
					)
						await p
							.locator('.conversazione__testa button', { hasText: 'La pagina' })
							.first()
							.click()
							.then(() => p.waitForTimeout(900))
							.catch(() => {});
					const percorso = await p.screenshot();
					const doppia = await ctx.newPage();
					await doppia.setViewportSize({ width: w * 2 + 48, height: h + 72 });
					await doppia.setContent(`<!doctype html><meta charset="utf-8">
						<body style="margin:0;padding:12px;display:flex;gap:24px;background:#777;font:600 15px system-ui;color:#fff">
						<figure style="margin:0"><figcaption style="padding:0 0 8px">App · ${luogo} · testo ${t}% · ${tema} · ${m}</figcaption>
						<img src="data:image/png;base64,${app.toString('base64')}" width="${w}" height="${h}"></figure>
						<figure style="margin:0"><figcaption style="padding:0 0 8px">${VERSIONE} · ${indirizzo}?misura=${t}</figcaption>
						<img src="data:image/png;base64,${percorso.toString('base64')}" width="${w}" height="${h}"></figure>
						</body>`);
					await doppia.screenshot({ path: resolve(FIANCO, `${luogo}-${t}-${m}-${tema}.png`) });
					await doppia.close();
				}
				await ctx.close();
			}
});
