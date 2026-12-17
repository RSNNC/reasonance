import { test, expect } from '@playwright/test';
import { campo, inMs, invia } from '../aiuti';

// Il movimento pieno (porting, passo 1; progetto «movimento-pieno» di playwright.config.ts): i tempi vengono dai token del
// design system (il dettaglio della risposta che si apre, i menu che entrano). Con meno movimento (il progetto di serie)
// restano dissolvenze brevi.

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
});

test('i tempi del disegno valgono pieni: «Che cosa ha fatto» si apre in --t-medio', async ({
	page
}) => {
	const tempo = await page.evaluate(() =>
		getComputedStyle(document.documentElement).getPropertyValue('--t-entrata').trim()
	);
	expect(inMs(tempo)).toBe(500);
	await invia(page, 'Fammi una pagina di benvenuto');
	const crea = page.getByRole('button', { name: 'Crea e comincia' });
	if (await crea.isVisible().catch(() => false)) await crea.click();
	const turno = page.locator('#turni > li.turno').last();
	await turno.getByRole('button', { name: 'Che cosa ha fatto' }).click();
	const animazioni = await turno
		.locator('.dettaglio')
		.evaluate((d) =>
			d.getAnimations().map((a) => Number((a.effect as KeyframeEffect).getTiming().duration))
		);
	expect(animazioni).toContain(300); // --t-medio
});

test('con «Ridotto» nelle Impostazioni il movimento torna breve, senza spostamento', async ({
	page
}) => {
	await page.evaluate(() => {
		localStorage.setItem('reasonance-motion', 'reduce');
	});
	await page.reload();
	await expect(campo(page)).toBeVisible();
	await expect(page.locator('html')).toHaveAttribute('data-movimento', 'ridotto');
	const t = await page.evaluate(() => {
		const s = getComputedStyle(document.documentElement);
		return [
			s.getPropertyValue('--t-entrata').trim(),
			s.getPropertyValue('--spostamento-entrata').trim()
		];
	});
	expect([inMs(t[0]!), t[1]]).toEqual([200, '0rem']);
});
