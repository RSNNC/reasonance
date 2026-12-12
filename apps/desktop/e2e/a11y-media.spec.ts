import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { impostazioni } from './aiuti';

// Movimento, contrasto e modalità tranquilla scelti nell'app (Impostazioni → Aspetto): attributi su <html>, che restano
// dopo un reload senza lampi (no-FOUC), e nessuna regressione a11y in alto contrasto.

async function apriAspetto(page: Page) {
	await page.goto('/');
	await impostazioni(page, 'Aspetto');
	await expect(page.getByRole('region', { name: 'Aspetto' })).toBeVisible();
}

test('Aspetto espone Movimento, Contrasto e Modalità tranquilla', async ({ page }) => {
	await apriAspetto(page);
	await expect(
		page
			.getByRole('radiogroup', { name: 'Movimento' })
			.getByRole('radio', { name: 'Meno movimento' })
	).toBeVisible();
	await expect(
		page
			.getByRole('radiogroup', { name: 'Contrasto' })
			.getByRole('radio', { name: 'Più contrasto' })
	).toBeVisible();
	await expect(page.getByRole('switch', { name: 'Modalità tranquilla' })).toBeVisible();
});

test('Contrasto «Più contrasto» imposta data-contrasto e resta dopo un reload', async ({
	page
}) => {
	await apriAspetto(page);
	const html = page.locator('html');
	await expect(html).not.toHaveAttribute('data-contrasto', 'alto');
	await page.getByRole('radio', { name: 'Più contrasto' }).click();
	await expect(html).toHaveAttribute('data-contrasto', 'alto');
	await page.reload();
	await expect(html).toHaveAttribute('data-contrasto', 'alto');
});

test('Movimento «Meno movimento» imposta data-movimento e resta dopo un reload', async ({
	page
}) => {
	await apriAspetto(page);
	const html = page.locator('html');
	await expect(html).not.toHaveAttribute('data-movimento', 'ridotto');
	await page.getByRole('radio', { name: 'Meno movimento' }).click();
	await expect(html).toHaveAttribute('data-movimento', 'ridotto');
	await page.reload();
	await expect(html).toHaveAttribute('data-movimento', 'ridotto');
});

test("alto contrasto nell'app: nessuna violazione a11y (WCAG 2.2 AA)", async ({ page }) => {
	// senza movimento ridotto axe misura i colori a metà della transizione del segno scelto
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await apriAspetto(page);
	await page.getByRole('radio', { name: 'Più contrasto' }).click();
	await expect(page.locator('html')).toHaveAttribute('data-contrasto', 'alto');
	await expectNoPageA11yViolations(page);
});

test('Modalità tranquilla: data-tranquilla, resta dopo un reload; nessuna violazione', async ({
	page
}) => {
	await apriAspetto(page);
	const html = page.locator('html');
	await expect(html).not.toHaveAttribute('data-tranquilla', '');

	await page.getByRole('switch', { name: 'Modalità tranquilla' }).check();
	await expect(html).toHaveAttribute('data-tranquilla', '');
	await expectNoPageA11yViolations(page);

	await page.reload();
	await expect(html).toHaveAttribute('data-tranquilla', '');
});
