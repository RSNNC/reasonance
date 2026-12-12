import { test, expect, type Page } from '@playwright/test';
import { computer } from './personas/computer';

/**
 * Esc chiude una cosa sola, in quest'ordine (percorso-v1.3, NOTE.md «Regola della tastiera: Esc»): una conferma o una
 * finestra con il velo; un menu, «Progetti e chat», la scheda del punto; solo se non c'è niente di tutto questo, l'avviso
 * più nuovo. Con il fuoco dentro un avviso Esc chiude quello, e il fuoco torna dov'era. Una prova per caso.
 */

const campo = (page: Page) => page.getByRole('textbox', { name: 'La tua domanda' });
const conversazione = (page: Page) => page.getByRole('list', { name: 'La conversazione' });
const avvisi = (page: Page) => page.locator('.avvisi .avviso:not([data-esce])');

async function apri(page: Page): Promise<void> {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await campo(page).fill('Scrivimi una relazione sui cani, con due immagini');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
}

/** Due avvisi: il documento che si apre col programma del computer e il programma che non parte. */
async function dueAvvisi(page: Page): Promise<void> {
	const relazione = conversazione(page).locator('li.turno').last();
	for (const nome of ['Disputatio_Canina.docx', 'installa.AppImage'])
		await relazione.locator('.md a', { hasText: nome }).click();
	await expect(avvisi(page)).toHaveCount(2);
	await campo(page).focus();
}

test('senza niente aperto, Esc chiude l’avviso più nuovo, uno per volta', async ({ page }) => {
	await apri(page);
	await dueAvvisi(page);
	const piuNuovo = avvisi(page).filter({ hasText: 'installa.AppImage' });
	await page.keyboard.press('Escape');
	await expect(avvisi(page)).toHaveCount(1);
	await expect(piuNuovo).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(avvisi(page)).toHaveCount(0);
});

test('con un menu aperto, Esc chiude il menu e non l’avviso', async ({ page }) => {
	await apri(page);
	await dueAvvisi(page);
	await page.locator('.testata__progetto').click();
	const menu = page.getByRole('dialog', { name: 'Il progetto' });
	await expect(menu).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(menu).toHaveCount(0);
	await expect(avvisi(page)).toHaveCount(2);
});

test('con «Progetti e chat» aperto, Esc chiude l’elenco e non l’avviso', async ({ page }) => {
	await apri(page);
	await dueAvvisi(page);
	await page.locator('.testata__progetto').click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^Tutte le chat/ })
		.click();
	const elenco = page.getByRole('complementary', { name: 'Progetti e chat' });
	await expect(elenco).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(elenco).toBeHidden();
	await expect(avvisi(page)).toHaveCount(2);
});

test('con la scheda del punto aperta, Esc chiude la scheda; il secondo Esc l’avviso', async ({
	page
}) => {
	await apri(page);
	await dueAvvisi(page);
	await page.locator('.linea .segno').first().focus();
	const scheda = page.locator('#scheda[data-aperta]');
	await expect(scheda).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(scheda).toHaveCount(0);
	await expect(avvisi(page)).toHaveCount(2);
	// il fuoco è tornato al punto, che non riapre la scheda
	await expect(page.locator('.linea .segno').first()).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(avvisi(page)).toHaveCount(1);
});

test('con una conferma aperta, Esc chiude la conferma e non l’avviso', async ({ page }) => {
	await apri(page);
	await dueAvvisi(page);
	// «Torna a prima» dal margine apre la conferma nella scheda; l'annullamento di un ritorno chiede la conferma al centro.
	// Qui la conferma con il velo più semplice: Elimina, da «Progetti e chat»
	await page.locator('.testata__progetto').click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^Tutte le chat/ })
		.click();
	const elenco = page.getByRole('complementary', { name: 'Progetti e chat' });
	await elenco
		.getByRole('button', { name: /^Azioni su/ })
		.first()
		.click();
	await page
		.getByRole('dialog', { name: 'Azioni sulla chat' })
		.getByRole('button', { name: /^Elimina/ })
		.click();
	const conferma = page.getByRole('dialog', { name: /^Elimina «/ });
	await expect(conferma).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(conferma).toBeHidden();
	await expect(elenco).toBeVisible();
	await expect(avvisi(page)).toHaveCount(2);
});

test('con il fuoco dentro un avviso, Esc chiude quello e il fuoco torna nel campo', async ({
	page
}) => {
	await apri(page);
	await dueAvvisi(page);
	const vecchio = avvisi(page).filter({ hasText: 'Disputatio_Canina.docx' });
	await vecchio.getByRole('button', { name: "Chiudi l'avviso" }).focus();
	await page.keyboard.press('Escape');
	await expect(vecchio).toHaveCount(0);
	await expect(avvisi(page)).toHaveCount(1);
	await expect(campo(page)).toBeFocused();
});

test('la × dell’avviso sta nell’angolo, accanto al titolo, e non in una riga sua', async ({
	page
}) => {
	await apri(page);
	await dueAvvisi(page);
	const a = avvisi(page).first();
	const titolo = await a.locator('.avviso__titolo').boundingBox();
	const x = await a.locator('.avviso__chiudi').boundingBox();
	expect(titolo && x).toBeTruthy();
	// sulla stessa riga del titolo, a destra
	expect(Math.abs(x!.y - titolo!.y)).toBeLessThan(titolo!.height);
	expect(x!.x).toBeGreaterThan(titolo!.x + titolo!.width - 1);
});
