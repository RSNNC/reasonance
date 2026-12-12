import { test, expect } from '@playwright/test';
import { campo, invia, log } from './aiuti';

/**
 * Guardia. Una prima versione della regola 10 metteva a schermo tutto ciò che arriva
 * al fotogramma dopo: il palco, che allora si apriva da solo alla prima azione, si apriva dentro un fotogramma, e la domanda
 * finiva al suo posto con un giro di troppo dell'osservatore delle misure («ResizeObserver loop completed with
 * undelivered notifications», solo in WebKit e a 1440×900: con quella versione la prova era rossa due volte su due).
 * Nella finestra del design system il risultato sta accanto dalla prima richiesta e il campo sta nella sua fascia: la
 * guardia resta sul momento in cui il risultato compare mentre la risposta arriva.
 */
// in WebKit, il motore dell'app su Linux: in Chromium quel giro di troppo non dà errore, e la prova non vedrebbe niente
test.use({ browserName: 'webkit', viewport: { width: 1440, height: 900 } });

test('il risultato accanto mentre la risposta arriva: nessun errore della pagina, il campo al suo posto', async ({
	page
}) => {
	const errori: string[] = [];
	page.on('pageerror', (e) => errori.push(e.message));
	await page.goto('/');
	// il risultato compare con la prima richiesta, mentre l'agente risponde, e la persona guarda «La storia»
	await invia(page, 'Fammi una pagina di benvenuto per il mio negozio di bici', { aspetta: false });
	await expect(page.locator('#palco')).toBeVisible();
	await page.locator('#palco').getByRole('tab', { name: 'La storia' }).click();
	expect(errori, 'errori della pagina durante la risposta').toEqual([]);

	// il campo sta nella sua fascia in fondo alla colonna della conversazione, largo quanto la colonna
	await page.waitForTimeout(800);
	const [campoBox, colonna] = await Promise.all([
		page.locator('form.campo').boundingBox(),
		page.locator('.conversazione__campo').boundingBox()
	]);
	expect(campoBox && colonna).toBeTruthy();
	expect(campoBox!.x).toBeGreaterThanOrEqual(colonna!.x);
	expect(campoBox!.x + campoBox!.width).toBeLessThanOrEqual(colonna!.x + colonna!.width + 1);
	await expect(log(page)).toHaveAttribute('aria-busy', 'false');
	await expect(campo(page)).toBeVisible();
	expect(errori, 'errori della pagina').toEqual([]);
});
