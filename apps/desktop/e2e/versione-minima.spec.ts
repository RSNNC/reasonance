import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chiamate, computer } from './personas/computer';
import { erroriDellaPagina } from './personas/percorsi';
import { impostazioni } from './aiuti';

// #378: un'AI più vecchia della versione minima della sua ricetta non si lancia. Prima partiva e la chat falliva alla
// prima domanda con un errore oscuro (opencode sotto la 1.17.12 non conosce `--auto` e si ferma). Ora l'interfaccia
// lo dice a parole, nel primo avvio, nel menu di chi lavora con te e nelle Impostazioni, con «Come si aggiorna».

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/378');
async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.waitForTimeout(400);
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

const FRASE =
	'La versione 1.0.3 di opencode è troppo vecchia per Reasonance: serve almeno la 1.17.12.';
const pillolaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);

test('nel menu è «da aggiornare»: non si sceglie, e un avviso dice perché e come', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			opencode: { installata: true, collegata: true, versione: '1.0.3' }
		}
	});
	await page.goto('/');
	await expect(pillolaAi(page)).toHaveText(/Claude/);
	await pillolaAi(page).click();
	const menu = page.getByRole('dialog', { name: 'Chi lavora con te' });
	const opencode = menu.getByRole('button', { name: /^opencode/ });
	await expect(opencode).toContainText('da aggiornare');
	await expect(opencode).toContainText('Come si aggiorna');
	// i modelli di un'AI che non parte non si offrono
	await expect(menu.getByRole('radiogroup', { name: 'Modelli di opencode' })).toHaveCount(0);
	await foto(page, '01-menu-da-aggiornare');
	await expectNoPageA11yViolations(page);

	await opencode.click();
	const avviso = page.locator('.avviso').filter({ hasText: 'opencode è da aggiornare' });
	await expect(avviso).toContainText(FRASE);
	await expect(menu).toBeHidden();
	await expect(pillolaAi(page), 'la chat resta con Claude').toHaveText(/Claude/);
	await foto(page, '02-avviso');
	await avviso.getByRole('button', { name: 'Come si aggiorna' }).click();
	await expect(avviso).toHaveCount(0);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('nelle Impostazioni: «da aggiornare», la frase e «Come si aggiorna»', async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			opencode: { installata: true, collegata: true, versione: '1.0.3' }
		}
	});
	await page.goto('/');
	await impostazioni(page, 'La tua AI');
	const riga = page.locator('.ai-riga').filter({ hasText: 'opencode' });
	await expect(riga).toHaveAttribute('data-stato', 'vecchia');
	await expect(riga).toContainText(FRASE);
	await expect(riga.getByRole('button', { name: 'Come si aggiorna opencode' })).toBeVisible();
	await expect(riga.getByRole('switch')).toHaveCount(0);
	await riga.scrollIntoViewIfNeeded();
	await foto(page, '03-impostazioni');
	await expectNoPageA11yViolations(page);
	// il controllo dell'accesso non lancia un'AI troppo vecchia
	expect((await chiamate(page, 'cli_access')).map((c) => c.args?.cli)).not.toContain('opencode');
});

test('al primo avvio, con la sola AI troppo vecchia: lo dice, e porta a come si aggiorna', async ({
	page
}) => {
	await computer(page, {
		cli: { opencode: { installata: true, collegata: true, versione: '1.0.3' } }
	});
	await page.goto('/');
	await expect(
		page.getByRole('heading', { level: 1, name: 'Benvenuto in Reasonance' })
	).toBeVisible();
	const riga = page.locator('.primo .ai-riga').filter({ hasText: 'opencode' });
	await expect(riga).toHaveAttribute('data-stato', 'vecchia');
	await expect(riga).toContainText('troppo vecchia per Reasonance: serve la versione 1.17.12');
	// è l'azione che fa andare avanti: il comando primario
	await expect(riga.getByRole('button', { name: 'Come si aggiorna opencode' })).toHaveClass(
		/comando--primario/
	);
	await foto(page, '04-primo-avvio');
	await expectNoPageA11yViolations(page);
});
