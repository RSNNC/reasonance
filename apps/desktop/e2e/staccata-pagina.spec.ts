import { test, expect, type Page } from '@playwright/test';
import { computer } from './personas/computer';
import { campo, conversazione } from './personas/percorsi';

// Dopo il giudizio dell'app su #428 e #430 (18/12/2026): B1 (con la pagina in una finestra il «…» resta, e la barra non cambia forma), M1 (il
// titolo dice «com'è adesso» anche con la pagina in una finestra), «Spegni il sito» con la pagina staccata, e M8 (riportando la pagina nel
// risultato torna quella che era aperta, non la prima del sito). Nel browser delle prove la finestra staccata non esiste (non c'è Tauri): la
// pagina resta «staccata» e il comando al suo posto la riporta; le due finestre vere, e gli eventi fra l'una e l'altra, li provano
// `tests/staccata-finestre.test.ts` (le due metà nella stessa pagina) e l'app vera (`e2e-tauri/specs/giornata-tipo.e2e.js`).

test.use({ viewport: { width: 1440, height: 900 } });

async function apri(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		progettoAvviabile: 'pnpm run dev'
	});
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(
		page.frameLocator('iframe[title="La pagina, com\'è adesso"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
}

const palco = (page: Page) => page.locator('#palco');
const stacca = (page: Page) => palco(page).getByRole('button', { name: 'In una finestra' });
const altro = (page: Page) => palco(page).getByRole('button', { name: 'Altro sulla pagina' });
const titolo = (page: Page) => palco(page).locator('[data-anteprima-titolo]');

test('B1 e M1: con la pagina in una finestra la barra non cambia forma: «In una finestra» sta dov’era, il «…» c’è e il titolo dice «com’è adesso»', async ({
	page
}) => {
	await apri(page);
	const prima = {
		stacca: await stacca(page).boundingBox(),
		altro: await altro(page).boundingBox()
	};
	await expect(titolo(page)).toHaveText("com'è adesso");
	await stacca(page).click();
	await expect(palco(page).getByText('La pagina è in una finestra sua')).toBeVisible();
	await expect(stacca(page)).toHaveAttribute('aria-pressed', 'true');
	// il comando appena premuto non si sposta (è anche quello che si ripreme per riportare la pagina), il «…» c'è e funziona
	for (const [nome, c, era] of [
		['«In una finestra»', stacca(page), prima.stacca],
		['«…»', altro(page), prima.altro]
	] as const) {
		const dopo = (await c.boundingBox())!;
		for (const lato of ['x', 'y', 'width', 'height'] as const)
			expect(Math.abs(dopo[lato] - era![lato]), `${nome}.${lato}`).toBeLessThanOrEqual(1);
	}
	await expect(altro(page)).not.toHaveAttribute('aria-disabled', 'true');
	await expect(titolo(page)).toHaveText("com'è adesso");
	await altro(page).click();
	const menu = page.getByRole('dialog', { name: 'Altro sulla pagina' });
	await expect(menu.getByRole('button')).toHaveText([
		'Ricarica la pagina',
		'Apri nel browser',
		'Spegni il sito'
	]);
	await menu.getByRole('button', { name: 'Ricarica la pagina' }).click();
	await expect(page.locator('[data-annunciatore]')).toContainText('Pagina ricaricata.');
	await expect(menu).toHaveCount(0);
});

test('«Spegni il sito» con la pagina in una finestra: il «…» si spegne, il titolo dice «spenta», e «In una finestra» resta premuto e riporta la pagina spenta', async ({
	page
}) => {
	await apri(page);
	await stacca(page).click();
	await expect(palco(page).getByText('La pagina è in una finestra sua')).toBeVisible();
	await altro(page).click();
	await page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: 'Spegni il sito' })
		.click();
	await expect(titolo(page)).toHaveText('spenta');
	// la pagina è ancora nella sua finestra (che mostra «Il sito è spento»): il risultato tiene il riquadro, il comando premuto resta attivo
	await expect(palco(page).getByText('La pagina è in una finestra sua')).toBeVisible();
	await expect(stacca(page)).toHaveAttribute('aria-pressed', 'true');
	await expect(stacca(page)).not.toHaveAttribute('aria-disabled', 'true');
	await expect(altro(page)).toHaveAttribute('aria-disabled', 'true');
	await expect(altro(page)).toHaveAttribute('title', 'Altro sulla pagina, quando il sito è acceso');
	// riportata, il risultato mostra la pagina spenta, e i tre comandi sono spenti come sempre
	await stacca(page).click();
	await expect(palco(page).getByText('Il sito è spento')).toBeVisible();
	await expect(stacca(page)).toHaveAttribute('aria-disabled', 'true');
	await expect(titolo(page)).toHaveText('spenta');
});

test('M8: riportando la pagina torna quella che era aperta nella finestra, non la prima del sito', async ({
	page
}) => {
	await apri(page);
	const cornice = page.locator('iframe[title="La pagina, com\'è adesso"]');
	const sito = page.frameLocator('iframe[title="La pagina, com\'è adesso"]');
	await expect(sito.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
	const prima = await cornice.getAttribute('src');
	// la persona va a un'altra pagina del sito (un sito a pagina sola cambia indirizzo senza ricaricare: il ponte lo dice)
	await sito.locator('body').evaluate(() => history.pushState({}, '', '#orari'));
	await stacca(page).click();
	await expect(palco(page).getByText('La pagina è in una finestra sua')).toBeVisible();
	await palco(page).getByRole('button', { name: 'Riportala nel risultato' }).click();
	await expect(sito.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
	// la pagina tornata si carica sull'indirizzo aperto, non sulla prima pagina
	// (lo store tiene l'indirizzo per intero: `http://…/dev/preview-fixture#orari`)
	expect(await cornice.getAttribute('src')).toBe(new URL(`${prima}#orari`, page.url()).href);
	// e il ponte dice «pronta» di nuovo: «Indica una parte» si può usare
	await expect(palco(page).getByRole('button', { name: 'Indica una parte' })).not.toHaveAttribute(
		'aria-disabled',
		'true'
	);
});

test('M8: «Ricarica la pagina» ricarica la pagina che si guarda, non la prima del sito', async ({
	page
}) => {
	await apri(page);
	const sito = page.frameLocator('iframe[title="La pagina, com\'è adesso"]');
	await sito.locator('body').evaluate(() => history.pushState({}, '', '#prezzi'));
	await altro(page).click();
	await page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: 'Ricarica la pagina' })
		.click();
	// la pagina nuova si carica dietro, sul suo indirizzo: l'indirizzo con l'ancora
	await expect(page.locator('iframe[data-dietro]')).toHaveAttribute('src', /#prezzi$/);
});

test('«Spegni il sito»: il fuoco va su «Avvia il progetto» della pagina spenta e lo si annuncia, non resta sul «…» spento (#432)', async ({
	page
}) => {
	await apri(page);
	await altro(page).focus();
	await page.keyboard.press('Enter');
	const spegni = page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: 'Spegni il sito' });
	await spegni.focus();
	await page.keyboard.press('Enter');
	await expect(titolo(page)).toHaveText('spenta');
	await expect(palco(page).getByRole('button', { name: /^Avvia il progetto/ })).toBeFocused();
	await expect(page.locator('[data-annunciatore]')).toContainText('Il sito è spento');
	// Invio da lì riaccende il progetto, senza un clic
	await page.keyboard.press('Enter');
	await expect(titolo(page)).toHaveText("com'è adesso", { timeout: 10_000 });
});
