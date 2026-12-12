import { test, devices } from '@playwright/test';
import { expect } from '@playwright/test';
import { primaRisposta, proveDelTelefono } from './telefono';

// Pixel 7 in Chromium (il motore di Android), più il pieghevole aperto. Le prove sono in telefono.ts.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- il motore lo sceglie il progetto
const { defaultBrowserType, ...pixel } = devices['Pixel 7'];
test.use({ ...pixel, reducedMotion: 'reduce' });

proveDelTelefono(test, 'Pixel 7');

test.describe('pieghevole aperto (750 × 832)', () => {
	test.use({
		viewport: { width: 750, height: 832 },
		hasTouch: true,
		isMobile: true,
		reducedMotion: 'reduce'
	});
	// 750 px è sotto i 48rem del disegno: il pieghevole aperto prende la forma del telefono (porting, passo 2; prima,
	// con la soglia di 700 px, il palco gli stava accanto)
	test('il risultato non sta accanto: si apre sopra a tutto schermo, e «Torna alla chat» lo chiude', async ({
		page
	}) => {
		await primaRisposta(page);
		const palco = page.locator('#palco');
		await expect(palco).toBeHidden();
		await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).tap();
		await expect(palco).toBeVisible();
		expect((await palco.boundingBox())!.width).toBeGreaterThan(740);
		await palco.getByRole('button', { name: 'Torna alla chat' }).tap();
		await expect(palco).toBeHidden();
	});
});
