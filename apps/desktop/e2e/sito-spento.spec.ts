import { test, expect, type Page } from '@playwright/test';
import { computer } from './personas/computer';
import { campo, conversazione } from './personas/percorsi';

// Revisione estetica del 07/12/2026, c P16: «Il sito è spento». Il comando è scritto come il codice in riga del percorso (13 px,
// il carattere dei file), non in un campo di conferma a 17 px; la testata tiene «Indica una parte», «In una finestra» e «…», spenti, e
// ciascuno dice quando serviranno (#428/#430: col sito spento il «…» non apre un menu vuoto dove la tastiera non entra).

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

async function sitoSpento(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		progettoAvviabile: 'npm run dev'
	});
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}
const altro = (page: Page) => page.getByRole('button', { name: 'Altro sulla pagina' });
const menu = (page: Page) => page.getByRole('dialog', { name: 'Altro sulla pagina' });

test('il sito spento: il comando è codice in riga a 13 px, la testata tiene i suoi comandi spenti e col perché', async ({
	page
}) => {
	await sitoSpento(page);
	// col sito acceso il menu ha «Apri nel browser»
	await altro(page).click();
	await expect(menu(page).getByRole('button', { name: /Apri nel browser/ })).toBeVisible();
	await menu(page)
		.getByRole('button', { name: /Spegni il sito/ })
		.click();
	await expect(page.locator('#palco').getByText('Il sito è spento')).toBeVisible();

	// il comando: il carattere dei file, la misura piccola del disegno, non quella dei campi di conferma
	await page.getByText('Il comando', { exact: true }).click();
	const comando = page.getByLabel('Il comando che avvia il progetto');
	await expect(comando).toHaveValue('npm run dev');
	const stile = await comando.evaluate((e) => {
		const s = getComputedStyle(e);
		return {
			misura: parseFloat(s.fontSize),
			carattere: s.fontFamily,
			riquadro: parseFloat(s.borderTopWidth)
		};
	});
	expect(stile.misura).toBeLessThanOrEqual(14);
	expect(stile.carattere).toContain('Azeret Mono');
	expect(stile.riquadro).toBe(0);
	// si corregge ancora
	await comando.fill('pnpm dev --port 5174');
	await expect(comando).toHaveValue('pnpm dev --port 5174');

	// la testata tiene «Indica una parte», «In una finestra» e «…», spenti, e ognuno dice quando serviranno
	const palco = page.locator('#palco');
	for (const [nome, titolo] of [
		['Indica una parte', 'Indica una parte, quando il sito è acceso'],
		['In una finestra', 'In una finestra, quando il sito è acceso'],
		['Altro sulla pagina', 'Altro sulla pagina, quando il sito è acceso']
	]) {
		const c = palco.getByRole('button', { name: nome });
		await expect(c).toHaveAttribute('aria-disabled', 'true');
		await expect(c).toHaveAttribute('title', titolo);
	}
	// il «…» spento non apre un menu (prima ne apriva uno con una voce spenta, e la tastiera non ci entrava)
	await altro(page).focus();
	await page.keyboard.press('Enter');
	await altro(page).click({ force: true });
	await expect(menu(page)).toHaveCount(0);
	await expect(altro(page)).toHaveAttribute('aria-expanded', 'false');
});
