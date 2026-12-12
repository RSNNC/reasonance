import { test, expect, type Page } from '@playwright/test';
import { benvenutoVisto, campo, colonna, invia, log, rigaChat } from './aiuti';
import { chiamate, computer, type Computer } from './personas/computer';

// Ricaricare l'app, o riaprirla dopo un aggiornamento o un crash, non butta via dov'eri (#287): la chat aperta, la vista
// del risultato e, nell'app, la cartella che il risultato mostrava. Prima ci si ritrovava nella chat più recente, con
// il risultato di nuovo sulla pagina, e l'indirizzo da incollare a mano.

const palco = (page: Page) => page.getByRole('region', { name: 'Il risultato' });
const CLAUDE: Computer['cli'] = { claude: { installata: true, collegata: true } };

test('ricaricando, torna la chat in cui eri, non la più recente', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'Prima chat del giorno');
	await page.keyboard.press('Control+n');
	await invia(page, 'Seconda chat');
	await colonna(page);
	await rigaChat(page, 'Prima chat del giorno').click();
	await expect(log(page).getByText('Prima chat del giorno', { exact: true })).toBeVisible();

	await page.reload();
	await expect(log(page).getByText('Prima chat del giorno', { exact: true })).toBeVisible();
	await expect(log(page).getByText('Seconda chat', { exact: true })).toHaveCount(0);
});

test('una chat eliminata o che non c’è più non rompe l’avvio: si riparte dalla più recente', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'Una chat che resta');
	await page.evaluate(() =>
		localStorage.setItem('reasonance-ultima-chat', 'una-chat-che-non-esiste')
	);
	await page.reload();
	await expect(log(page).getByText('Una chat che resta', { exact: true })).toBeVisible();
});

test('ricaricando, il risultato resta sulla vista in cui era', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'Leggi il progetto');
	await palco(page).getByRole('tab', { name: 'La storia' }).click();
	await expect(palco(page).getByRole('tab', { name: 'La storia' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await page.reload();
	await expect(palco(page).getByRole('tab', { name: 'La storia' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
});

test('al telefono, ricaricando, il risultato a tutto schermo resta aperto; chiuso, resta chiuso', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 800 });
	await page.goto('/');
	await invia(page, 'Leggi il progetto');
	await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).click();
	await expect(palco(page)).toBeVisible();
	await page.reload();
	await expect(palco(page)).toBeVisible();

	await page.getByRole('button', { name: 'Torna alla chat' }).click();
	await expect(palco(page)).toBeHidden();
	await page.reload();
	await expect(log(page)).toBeVisible();
	await expect(palco(page)).toBeHidden();
});

/** Nell'app, con l'AI che scrive la pagina e il suo server già morto: la pagina si serve dai file della cartella. */
async function conUnaPaginaServitaDaiFile(page: Page): Promise<void> {
	await page.addInitScript(benvenutoVisto);
	await computer(page, { cli: CLAUDE, ritmo: 40, serverMorto: true });
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect
		.poll(async () => (await chiamate(page, 'preview_serve')).filter((c) => c.args?.folder).length)
		.toBe(1);
}

test('nell’app, ricaricando, la cartella che il risultato mostrava si serve di nuovo', async ({
	page
}) => {
	await conUnaPaginaServitaDaiFile(page);
	const cartella = String(
		(await chiamate(page, 'preview_serve')).find((c) => c.args?.folder)!.args!.folder
	);
	await expect(palco(page).locator('iframe')).toHaveCount(1);

	await page.reload();
	// niente da incollare: la cartella torna da sola, con una porta nuova (qui l'indirizzo di prova)
	await expect(palco(page).locator('iframe')).toHaveCount(1);
	const dopo = (await chiamate(page, 'preview_serve')).filter((c) => c.args?.folder);
	expect(dopo.map((c) => c.args?.folder)).toEqual([cartella]);
});

test('nell’app, se la cartella non c’è più la pagina non torna, senza avvisi né errori', async ({
	page
}) => {
	await conUnaPaginaServitaDaiFile(page);
	await page.evaluate(() => sessionStorage.setItem('finto.cartellaSparita', '1'));
	await page.reload();
	await expect(campo(page)).toBeVisible();
	await expect
		.poll(async () => (await chiamate(page, 'preview_serve')).filter((c) => c.args?.folder).length)
		.toBe(1);
	await expect(palco(page).locator('iframe')).toHaveCount(0);
	await expect(page.locator('.avviso')).toHaveCount(0);
});
