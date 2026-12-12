import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer, chiamate } from './personas/computer';

/**
 * «Indica una parte» (porting, passo 3; D4, D14, D18): il comando sta nella testata del risultato; le parti toccate nella
 * pagina vanno nel campo della domanda, fino a sei, e si tolgono; Esc (anche dentro la pagina) smette di indicare; la
 * domanda mandata porta le parti in parole, e all'AI arriva il loro contesto davanti alla domanda.
 */

const campo = (page: Page) => page.getByRole('textbox', { name: 'La tua domanda' });
const conversazione = (page: Page) => page.getByRole('list', { name: 'La conversazione' });
const PAGINA = 'iframe[title="La pagina, com\'è adesso"]';
const indica = (page: Page) =>
	page.locator('#palco').getByRole('button', { name: 'Indica una parte' });
const parti = (page: Page) =>
	page.getByRole('list', { name: 'Le parti che hai indicato' }).getByRole('listitem');

async function apri(page: Page): Promise<void> {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(
		page.frameLocator(PAGINA).getByRole('heading', { name: 'Benvenuto nel sito' })
	).toBeVisible();
	await expect(indica(page)).not.toHaveAttribute('aria-disabled', 'true');
}

test('le parti indicate vanno nel campo, si tolgono, ed Esc nella pagina smette di indicare', async ({
	page
}) => {
	await apri(page);
	await expect(indica(page)).toHaveAttribute('aria-pressed', 'false');
	await indica(page).click();
	await expect(indica(page)).toHaveAttribute('aria-pressed', 'true');
	const pagina = page.frameLocator(PAGINA);
	await pagina.locator('#title').click();
	await pagina.locator('#buy').click();
	await expect(parti(page)).toHaveCount(2);
	await expect(parti(page).first()).toContainText('Il titolo «Benvenuto nel sito»');
	await expect(campo(page)).toHaveAttribute('placeholder', 'Che cosa cambio in queste 2 parti?');
	// la cornice nella pagina è piena, nell'accento del disegno, con il nome della parte in una linguetta (percorso `#indica`);
	// dentro il sito non c'è altro: niente fumetto «Commento», niente campo (la domanda si scrive nel campo dell'app: c P1)
	const cornici = pagina.locator('[data-reasonance-cornici] .rzp-cornice');
	await expect(cornici).toHaveCount(2);
	await expect(cornici.first().locator('.rzp-nome')).toHaveText('Il titolo');
	await expect(cornici.nth(1).locator('.rzp-nome')).toHaveText('Il pulsante');
	expect(await cornici.first().evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('solid');
	await expect(pagina.locator('[data-reasonance-pin], textarea')).toHaveCount(0);
	await expect(pagina.locator('body')).not.toContainText('Commento');
	// e la pagina non scorre di lato per colpa della scelta
	expect(await pagina.locator('html').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
	await expectNoPageA11yViolations(page);

	// una parte si toglie dal campo, e anche il suo segno nella pagina
	await page.getByRole('button', { name: /^Togli il pulsante/ }).click();
	await expect(parti(page)).toHaveCount(1);
	await expect(campo(page)).toHaveAttribute('placeholder', 'Che cosa cambio in questa parte?');
	await expect(cornici).toHaveCount(1);

	// Esc dentro la pagina (che ha il fuoco) smette di indicare; la parte resta nel campo
	await pagina.locator('#title').focus();
	await page.keyboard.press('Escape');
	await expect(indica(page)).toHaveAttribute('aria-pressed', 'false');
	await expect(parti(page)).toHaveCount(1);

	// la domanda mandata: le parti in parole nella domanda, il contesto all'AI davanti alla domanda
	await campo(page).fill('Fallo più grande');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const domanda = conversazione(page).locator('li.turno').last().locator('.turno__domanda');
	await expect(domanda.locator('.parte')).toContainText('il titolo «Benvenuto nel sito»');
	await expect(domanda).toContainText('Fallo più grande');
	await expect(parti(page)).toHaveCount(0);
	const mandato = String((await chiamate(page, 'agent_send')).at(-1)?.args?.text);
	expect(mandato).toContain('#title');
	expect(mandato.endsWith('Fallo più grande')).toBe(true);
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
});

test('fino a sei parti insieme', async ({ page }) => {
	await apri(page);
	await indica(page).click();
	const pagina = page.frameLocator(PAGINA);
	// sette parti nella pagina d'esempio
	await pagina.locator('body').evaluate((b) => {
		for (let i = 1; i <= 7; i++) {
			const p = document.createElement('p');
			p.id = `parte-${i}`;
			p.textContent = `Parte ${i}`;
			b.append(p);
		}
	});
	for (let i = 1; i <= 7; i++) await pagina.locator(`#parte-${i}`).click();
	// la settima non entra
	await expect(parti(page)).toHaveCount(6);
});

test('la foto della parte che non si prende lo dice l’app, non la pagina', async ({ page }) => {
	await apri(page);
	await indica(page).click();
	const pagina = page.frameLocator(PAGINA);
	// il motore di cattura che fallisce (il canvas «sporco» di immagini di altre origini, #280)
	await pagina.locator('body').evaluate(() => {
		(window as unknown as { snapdom: unknown }).snapdom = {
			toCanvas: () =>
				Promise.resolve({
					toDataURL: () => {
						throw new Error('Tainted canvases may not be exported');
					}
				})
		};
	});
	await pagina.locator('#title').click();
	const avviso = page
		.locator('.avviso')
		.filter({ hasText: 'Non ho potuto fotografare la parte indicata' });
	await expect(avviso).toContainText('Tainted canvases may not be exported');
	await expect(avviso).toContainText('La domanda parte lo stesso, solo con le parole.');
	await expect(parti(page)).toHaveCount(1);
	// dentro il sito non è comparso niente
	await expect(pagina.locator('[data-reasonance-pin]')).toHaveCount(0);
});

test('la foto della parte va all’AI e non entra nel turno come un riquadro vuoto', async ({
	page
}) => {
	await apri(page);
	await indica(page).click();
	const pagina = page.frameLocator(PAGINA);
	// una foto della parte che si prende davvero (qui un punto trasparente, come quella del titolo: c P2)
	await pagina.locator('body').evaluate(() => {
		(window as unknown as { snapdom: unknown }).snapdom = {
			toCanvas: () =>
				Promise.resolve({
					toDataURL: () =>
						'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
				})
		};
	});
	await pagina.locator('#title').click();
	await expect(parti(page)).toHaveCount(1);
	await expect
		.poll(() => page.evaluate(() => document.querySelectorAll('.campo__parti').length))
		.toBeGreaterThan(0);
	await page.waitForTimeout(500);
	await campo(page).fill('Fallo più grande');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const turno = conversazione(page).locator('li.turno').last();
	await expect(turno.locator('.turno__domanda')).toContainText('Fallo più grande');
	// la parte è il suo nome in parole; nessun riquadro con la foto
	await expect(turno.getByRole('img', { name: /Immagine allegata/ })).toHaveCount(0);
	await expect(turno.locator('.turno__immagini-domanda, .turno__allegati')).toHaveCount(0);
	// all'AI la foto arriva lo stesso
	const mandato = (await chiamate(page, 'agent_send')).at(-1);
	expect((mandato?.args?.images as unknown[] | undefined)?.length).toBe(1);
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
});
