import { test, expect, type Page } from '@playwright/test';
import { computer } from './personas/computer';
import { campo, conversazione } from './personas/percorsi';

// Revisione estetica del 07/12/2026, c P16: «Il sito è spento». Il comando è scritto come il codice in riga del percorso (13 px,
// il carattere dei file), non in un campo di conferma a 17 px; la testata tiene «In una finestra» e «…» (spenti, come «Indica una
// parte»); nel menu c'è «Apri nel browser», sia col sito acceso sia spento.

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

test('il sito spento: il comando è codice in riga a 13 px, la testata tiene i suoi comandi, il menu ha «Apri nel browser»', async ({
	page
}) => {
	await sitoSpento(page);
	// col sito acceso il menu ha «Apri nel browser»
	await altro(page).click();
	await expect(menu(page).getByRole('button', { name: /Apri nel browser/ })).toBeVisible();
	await menu(page)
		.getByRole('button', { name: /Spegni il sito/ })
		.click();
	await expect(page.getByText('Il sito è spento')).toBeVisible();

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

	// la testata tiene «Indica una parte», «In una finestra» e «…», spenti
	const palco = page.locator('#palco');
	await expect(palco.getByRole('button', { name: 'Indica una parte' })).toHaveAttribute(
		'aria-disabled',
		'true'
	);
	await expect(palco.getByRole('button', { name: 'In una finestra' })).toHaveAttribute(
		'aria-disabled',
		'true'
	);
	await expect(altro(page)).toBeVisible();
	// e il menu, da spento, dice «Apri nel browser» (non c'è un indirizzo: spento)
	await altro(page).click();
	const apri = menu(page).getByRole('button', { name: /Apri nel browser/ });
	await expect(apri).toHaveAttribute('aria-disabled', 'true');
});
