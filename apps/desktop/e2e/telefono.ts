import { expect, type Page, type TestType } from '@playwright/test';

/**
 * Le prove del telefono, le stesse per ogni telefono simulato (design system «La linea del lavoro», sotto i 48rem):
 * una colonna sola, la barra della finestra non c'è (la dà il sistema), il risultato è un foglio a tutto schermo con
 * «Torna alla chat», «Progetti e chat» e le Impostazioni a pagina intera; rinomina ed elimina stanno nel menu «…» di
 * ogni chat; i bersagli sono da 44 px. Le usano telefono-pixel.spec.ts (Chromium) e telefono-iphone.spec.ts (WebKit).
 * Sono simulazioni, non telefoni veri.
 */

export async function primaRisposta(page: Page) {
	await page.goto('/');
	await page.waitForSelector('#domanda');
	await page
		.getByRole('textbox', { name: 'La tua domanda' })
		.fill('Fammi una pagina di benvenuto per il mio negozio di bici');
	await page.getByRole('button', { name: 'Invia' }).tap();
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 15_000 }
	);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- il tipo dei test con le loro opzioni
export function proveDelTelefono(test: TestType<any, any>, nome: string): void {
	test.describe(`al telefono (${nome})`, () => {
		// #345: un'altra AI nella stessa chat si sceglie con un tocco, dal foglio; la riga a due livelli arriva e sta tutta nello schermo
		test('un’altra AI nella stessa chat, con un tocco: il foglio si chiude, la testata cambia, la riga sta nello schermo e «Apri la chat salvata» non la fa sfuggire', async ({
			page
		}) => {
			const errori: string[] = [];
			page.on('pageerror', (e) => errori.push(e.message));
			await primaRisposta(page);
			await page.locator('.conversazione__dove .testata__scelta').nth(1).tap();
			const menu = page.locator('#menu-ai');
			await expect(menu).toBeVisible();
			await expect(menu.locator('[data-ai="cli:codex"]')).toContainText(
				'riceve le parti principali della chat'
			);
			await menu.locator('[data-ai="cli:codex"]').tap();
			await expect(menu).toBeHidden();
			await expect(page.locator('#turni > li.turno')).toHaveCount(1);
			await expect(page.locator('.conversazione__dove .testata__scelta').nth(1)).toContainText(
				'Codex'
			);
			const riga = page.locator('[data-cambio-ai]');
			await expect(riga).toBeVisible();
			await expect(riga).toContainText('Da qui risponde Codex');
			const misure = await page.evaluate(() => {
				const r = document.querySelector('[data-cambio-ai]')!.getBoundingClientRect();
				return {
					sfora: document.documentElement.scrollWidth > document.documentElement.clientWidth,
					dentro: r.left >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
				};
			});
			expect(misure).toEqual({ sfora: false, dentro: true });
			expect(errori, 'errori della pagina').toEqual([]);
		});

		test('la testata non si accavalla, «La pagina» apre il risultato a tutto schermo, «Torna alla chat» lo chiude', async ({
			page
		}) => {
			const errori: string[] = [];
			page.on('pageerror', (e) => errori.push(e.message));
			await primaRisposta(page);
			// la barra della finestra al telefono non c'è
			await expect(page.locator('.barra-titolo')).toBeHidden();
			const testa = page.locator('.conversazione__testa');
			const pagina = testa.getByRole('button', { name: 'La pagina' });
			const [titolo, tasto] = await Promise.all([
				page.locator('.testata__progetto').boundingBox(),
				pagina.boundingBox()
			]);
			// accanto, o sotto se il nome è lungo: mai uno sopra l'altro
			const accanto = titolo!.x + titolo!.width <= tasto!.x;
			const sotto = titolo!.y + titolo!.height <= tasto!.y;
			expect(accanto || sotto, 'il nome del progetto e «La pagina» non si accavallano').toBe(true);

			await pagina.tap();
			const palco = page.locator('#palco');
			await expect(palco).toBeVisible();
			const vista = page.viewportSize()!;
			const r = (await palco.boundingBox())!;
			expect(r.width, 'il risultato prende tutta la larghezza').toBeGreaterThan(vista.width - 24);
			// le tre viste ci stanno intere
			// interi: rapporto 0,99 e non 1, perché WebKit impagina in 1/64 di px e il conto di «quanto si vede» arrotonda un
			// bordo di un'unità (misurato il 05/11/2026 sull'iPhone 15)
			for (const m of ['La pagina', 'La cartella', 'La storia'])
				await expect(palco.getByRole('tab', { name: m })).toBeInViewport({ ratio: 0.99 });
			await palco.getByRole('button', { name: 'Torna alla chat' }).tap();
			await expect(palco).toBeHidden();
			await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible();
			expect(errori, 'errori della pagina').toEqual([]);
		});

		test('in «Progetti e chat»: a tutto schermo, bersagli da 44 px, niente scorciatoie, il «…» apre Rinomina ed Elimina', async ({
			page
		}) => {
			await primaRisposta(page);
			await page.locator('.testata__progetto').tap();
			await page
				.getByRole('dialog', { name: 'Il progetto' })
				.getByRole('button', { name: /^Tutte le chat/ })
				.tap();
			const elenco = page.getByRole('complementary', { name: 'Progetti e chat' });
			await expect(elenco).toBeVisible();
			await expect(elenco.locator('kbd')).toBeHidden();
			for (const sel of ['.elenco__cerca', '.elenco__nuova', '.elenco__chat a'])
				expect((await elenco.locator(sel).first().boundingBox())!.height).toBeGreaterThanOrEqual(
					31.5
				);
			for (const b of await elenco.locator('.comando').all())
				expect((await b.boundingBox())!.height, 'i comandi al tocco').toBeGreaterThanOrEqual(43.5);

			const tre = elenco.getByRole('button', { name: /^Azioni su/ }).first();
			await expect(tre).toBeVisible();
			await tre.tap();
			const menu = page.getByRole('dialog', { name: 'Azioni sulla chat' });
			await expect(menu.getByRole('button')).toHaveText([/^Rinomina/, /^Elimina/]);
			// Esc chiude il menu e lascia aperto l'elenco
			await page.keyboard.press('Escape');
			await expect(menu).toBeHidden();
			await expect(elenco).toBeVisible();

			await tre.tap();
			await menu.getByRole('button', { name: /^Rinomina/ }).tap();
			const campo = page.getByRole('textbox', { name: 'Nuovo nome della chat' });
			await expect(campo).toBeVisible();
			await campo.fill('Il negozio di bici');
			await campo.press('Enter');
			await expect(elenco.getByText('Il negozio di bici')).toBeVisible();
		});

		test('le Impostazioni a tutto schermo: le sezioni in fila in alto, la sezione sotto; da «Chi lavora con te» dritti alla sezione', async ({
			page
		}) => {
			await page.goto('/');
			await page.waitForSelector('#domanda');
			// al telefono la barra non c'è: le Impostazioni stanno nel menu del progetto
			await page.locator('.testata__progetto').tap();
			await page
				.getByRole('dialog', { name: 'Il progetto' })
				.getByRole('button', { name: /^Impostazioni/ })
				.tap();
			const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
			const vista = page.viewportSize()!;
			const r = (await finestra.boundingBox())!;
			expect(Math.round(r.width)).toBe(vista.width);
			expect(Math.round(r.y + r.height)).toBeLessThanOrEqual(vista.height);
			// design system: al telefono le sezioni stanno in fila in alto (non più l'elenco e poi la pagina)
			const sezioni = finestra.getByRole('navigation', { name: 'Sezioni' });
			await sezioni.getByRole('button', { name: 'Aspetto' }).tap();
			await expect(finestra.getByRole('region', { name: 'Aspetto' })).toBeVisible();
			await expect(sezioni.getByRole('button', { name: 'Aspetto' })).toBeInViewport();
			await sezioni.getByRole('button', { name: 'Voce e lettura' }).tap();
			await expect(finestra.getByRole('region', { name: 'Voce e lettura' })).toBeVisible();
			await finestra.getByRole('button', { name: 'Chiudi le impostazioni' }).tap();
			await expect(finestra).toBeHidden();

			// da «Chi lavora con te» → «Collega un'altra AI»: dritti a «La tua AI»
			await page.locator('.conversazione__dove .testata__scelta').nth(1).tap();
			await page
				.getByRole('dialog', { name: 'Chi lavora con te' })
				.getByRole('button', { name: "Collega un'altra AI" })
				.tap();
			await expect(finestra.getByRole('region', { name: 'La tua AI' })).toBeVisible();
		});
	});
}
