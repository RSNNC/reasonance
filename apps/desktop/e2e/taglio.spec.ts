import { test, expect, type Page } from '@playwright/test';
import { computer } from './personas/computer';

/**
 * Il cambio di versione della pagina è un taglio (porting, passo 3; N2 del disegno): la pagina nuova si carica dietro
 * quella di adesso e prende il suo posto di colpo quando è pronta. Fra le due versioni non deve mai vedersi una cornice
 * vuota (il lampo bianco del caricamento): a ogni fotogramma, la cornice davanti ha la sua pagina con il titolo.
 */

const campo = (page: Page) => page.getByRole('textbox', { name: 'La tua domanda' });
const conversazione = (page: Page) => page.getByRole('list', { name: 'La conversazione' });
const PAGINA = 'iframe[title="La pagina, com\'è adesso"]';

test('«Ricarica la pagina»: la versione nuova prende il posto di colpo, senza lampo bianco', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	const titolo = page.frameLocator(PAGINA).getByRole('heading', { name: 'Benvenuto nel sito' });
	await expect(titolo).toBeVisible();

	// un segno sulla versione di adesso: la versione nuova non lo avrà
	await page
		.frameLocator(PAGINA)
		.locator('body')
		.evaluate((b) => b.setAttribute('data-segno', 'prima'));

	// a ogni fotogramma, per tre secondi: la cornice davanti (visibile) ha una pagina con il suo titolo?
	const guardia = page.evaluate(
		() =>
			new Promise<{ fotogrammi: number; vuoti: number; cambi: number }>((risolvi) => {
				let fotogrammi = 0;
				let vuoti = 0;
				let cambi = 0;
				let prima: Element | null = null;
				const fine = performance.now() + 3000;
				const giro = () => {
					fotogrammi++;
					const davanti = [
						...document.querySelectorAll<HTMLIFrameElement>('iframe.pagina__cornice')
					].filter((f) => getComputedStyle(f).visibility !== 'hidden');
					const f = davanti[0];
					if (davanti.length !== 1 || !f?.contentDocument?.querySelector('h1')) vuoti++;
					if (f && f !== prima) {
						if (prima) cambi++;
						prima = f;
					}
					if (performance.now() < fine) requestAnimationFrame(giro);
					else risolvi({ fotogrammi, vuoti, cambi });
				};
				requestAnimationFrame(giro);
			})
	);
	await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
	await page.getByRole('button', { name: 'Ricarica la pagina' }).click();
	const esito = await guardia;

	expect(esito.fotogrammi).toBeGreaterThan(30);
	// la versione nuova ha preso il posto (un cambio di cornice) e nessun fotogramma è rimasto senza pagina
	expect(esito.cambi).toBe(1);
	expect(esito.vuoti).toBe(0);
	await expect(page.frameLocator(PAGINA).locator('body[data-segno]')).toHaveCount(0);
	await expect(titolo).toBeVisible();
	await expect(page.locator('iframe.pagina__cornice')).toHaveCount(1);
});
