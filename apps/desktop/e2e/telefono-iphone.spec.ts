import { test, devices } from '@playwright/test';
import { expect } from '@playwright/test';
import { primaRisposta, proveDelTelefono } from './telefono';

// iPhone 15 in WebKit (il motore di Safari: sul telefono è l'unico ammesso). Le prove sono in telefono.ts.
test.use({ ...devices['iPhone 15'], browserName: 'webkit', reducedMotion: 'reduce' });

proveDelTelefono(test, 'iPhone 15');

test.describe('telefono girato (852 × 393, al tocco)', () => {
	test.use({ viewport: devices['iPhone 15 landscape'].viewport });
	test('è un telefono: una colonna, il risultato a tutto schermo, niente barra della finestra', async ({
		page,
		browserName
	}) => {
		expect(browserName, 'l’iPhone si prova in WebKit').toBe('webkit');
		await primaRisposta(page);
		await expect(page.locator('.barra-titolo')).toBeHidden();
		await expect(page.locator('#palco')).toBeHidden();
		await expect(
			page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' })
		).toBeVisible();
	});
});
