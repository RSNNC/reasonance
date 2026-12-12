import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chiamate, computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';

// #379: i link delle risposte non si raggiungevano da tastiera. Il testo di una risposta viveva in due strati: quello
// che si vede, nascosto allo screen reader (e i suoi link fuori dal Tab), e una copia di frasi per lo screen reader.
// Ora lo strato è uno: mentre arriva è nascosto (lo screen reader sente le frasi dall'annunciatore), finito è il testo
// vero per tutti, coi link raggiungibili e l'anello del fuoco.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/379');
test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

/** Che cosa ha il fuoco: il nome (come lo calcola chi naviga) e se l'anello si vede. */
const fuoco = (page: Page) =>
	page.evaluate(() => {
		const el = document.activeElement as HTMLElement | null;
		return {
			nome: (el?.getAttribute('aria-label') ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim(),
			anello: !!el?.matches(':focus-visible')
		};
	});

async function indietroFino(page: Page, nome: string): Promise<void> {
	for (let i = 0; i < 25; i++) {
		await page.keyboard.press('Shift+Tab');
		const f = await fuoco(page);
		if (f.nome === nome) {
			expect(f.anello, `l'anello del fuoco su «${nome}» si vede`).toBe(true);
			return;
		}
	}
	throw new Error(`con Maiusc+Tab il fuoco non arriva mai a «${nome}»`);
}

test('i link della risposta si raggiungono e si aprono con la tastiera; mentre arriva no', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 300 });
	await page.goto('/');
	await campo(page).fill('Scrivimi una relazione sui cani, con due immagini');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');

	// mentre arriva: il testo è nascosto allo screen reader, che sente le frasi intere dall'annunciatore
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	const primo = conversazione(page).locator('.turno .md').first();
	await expect(primo).toHaveAttribute('aria-hidden', 'true');
	await expect(page.locator('.annunci')).toContainText('Preparo la relazione e le immagini.');

	// finita: il testo vero, coi link fuori dall'ombra
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	for (const md of await conversazione(page).locator('.turno .md').all())
		await expect(md).not.toHaveAttribute('aria-hidden', 'true');
	await expect(conversazione(page).locator('.turno .md a[tabindex="-1"]')).toHaveCount(0);

	// il link web: Maiusc+Tab dal campo, Invio, si apre nel browser
	await campo(page).focus();
	await indietroFino(page, 'sito della FCI');
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, '01-link-col-fuoco.png') });
	await page.keyboard.press('Enter');
	await expect
		.poll(async () => (await chiamate(page, 'plugin:opener|open_url')).map((c) => c.args?.url))
		.toEqual(['https://www.fci.be/it/']);

	// e un file scritto in codice: Invio, e si apre col programma del computer
	await campo(page).focus();
	await indietroFino(page, 'Disputatio_Canina.docx');
	await page.keyboard.press('Enter');
	await expect(
		page.locator('.avviso').filter({ hasText: 'Apro Disputatio_Canina.docx' })
	).toBeVisible();

	await expectNoPageA11yViolations(page);
	expect(errori, 'errori della pagina').toEqual([]);
});
