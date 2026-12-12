import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { chiudiImpostazioni, impostazioni } from './aiuti';

// Impostazioni → La tua AI (FR1.1, #102, #209): una riga per ogni AI del computer, con l'interruttore che la accende
// nel menu della domanda; le chiavi API solo nell'app desktop. Il menu della chat segue lo stato.

const pillolaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const menu = (page: Page) => page.getByRole('dialog', { name: 'Chi lavora con te' });
/** Le AI e i modelli che si scelgono nel menu: le righe e le scelte dentro la riga dell'AI di adesso. */
const voci = (page: Page) => menu(page).locator('button.menu__voce, button.menu__modello');

async function apriMenu(page: Page) {
	await pillolaAi(page).click();
	await expect(menu(page)).toBeVisible();
}

test('la tua AI: le AI del computer accese, le chiavi solo-desktop, e il menu della chat segue lo stato', async ({
	page
}) => {
	await page.goto('/');
	await impostazioni(page, 'La tua AI');
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	const claude = finestra.getByRole('switch', { name: 'Claude Code nel menu «Chi lavora con te»' });
	await expect(claude).toBeChecked();
	await expect(
		finestra.getByText("La gestione delle chiavi è disponibile solo nell'app desktop.")
	).toBeVisible();
	await expectNoPageA11yViolations(page);
	await chiudiImpostazioni(page);

	// nel menu i quattro modelli di Claude
	await apriMenu(page);
	await expect(
		menu(page).getByRole('radiogroup', { name: 'Modelli di Claude' }).getByRole('radio')
	).toHaveCount(4);
	await page.keyboard.press('Escape');

	// spenta Claude: nel menu non c'è più (le altre restano), e la pillola passa alla prima accesa
	await impostazioni(page, 'La tua AI');
	await finestra
		.getByRole('switch', { name: 'Claude Code nel menu «Chi lavora con te»' })
		.uncheck();
	await chiudiImpostazioni(page);
	await expect(pillolaAi(page)).not.toHaveText(/Claude/);
	await apriMenu(page);
	await expect(menu(page).locator('.menu__voce b', { hasText: /^Claude$/ })).toHaveCount(0);
	expect(await voci(page).count()).toBeGreaterThan(0);
	await page.keyboard.press('Escape');

	// spente tutte: l'avviso «nessuna sorgente», e il menu dice che non c'è nessuna AI
	await impostazioni(page, 'La tua AI');
	for (const s of await finestra.getByRole('switch').all())
		if (await s.isChecked()) await s.uncheck();
	await expect(finestra.getByText(/Nessuna sorgente attiva/)).toBeVisible();
	await chiudiImpostazioni(page);
	// senza nessuna AI la frase non deve promettere Claude: dice che manca
	await expect(pillolaAi(page)).toHaveText(/un'AI da collegare/);
	await apriMenu(page);
	await expect(menu(page)).toContainText('Nessuna AI collegata. Collegane una per cominciare.');
	await expect(voci(page)).toHaveCount(0);
	await page.keyboard.press('Escape');

	// la scelta resta dopo un reload
	await page.reload();
	await impostazioni(page, 'La tua AI');
	await expect(
		finestra.getByRole('switch', { name: 'Claude Code nel menu «Chi lavora con te»' })
	).not.toBeChecked();
});
