import { test, expect, type Page } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo, log } from '../aiuti';

// Quarta parte di #354 (giudizio dell'app, 23/12/2026): con i colori forzati (uno schema ad alto contrasto del sistema) la carta «Resta poco»
// perdeva il bordo, perché lo disegna un'ombra interna e il sistema toglie le ombre. `.avviso-chat__carta` è la stessa classe della carta
// «La chat è quasi piena»: il rimedio (`aspetto.css`, da riportare nel disegno) vale per tutte e due. Qui: la carta «Resta poco» ha un
// bordo vero con i colori forzati, e nessun bordo in più senza.

async function conAvviso(page: Page, forzati: boolean): Promise<void> {
	await page.emulateMedia({ forcedColors: forzati ? 'active' : 'none', reducedMotion: 'reduce' });
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		limitiClaude: {
			base: [
				{
					finestre: { five_hour: { usata: 0.82, tornaTraMin: 100, stato: 'allowed_warning' } },
					stato: 'allowed_warning'
				}
			]
		}
	});
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per la trattoria');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(page.locator('[data-avviso-quota]')).toHaveCount(1);
}

const bordo = (page: Page) =>
	page.locator('[data-avviso-quota] .avviso-chat__carta').evaluate((c) => {
		const s = getComputedStyle(c);
		return {
			larghezza: parseFloat(s.borderTopWidth),
			stile: s.borderTopStyle,
			ombra: s.boxShadow
		};
	});

for (const tema of ['giorno', 'notte'] as const)
	test.describe(`la carta «Resta poco» e i colori forzati (${tema})`, () => {
		test.use({
			viewport: { width: 1280, height: 800 },
			colorScheme: tema === 'notte' ? 'dark' : 'light'
		});

		test('con i colori forzati ha un bordo vero (il sistema toglie l’ombra che lo disegnava)', async ({
			page
		}) => {
			await conAvviso(page, true);
			const b = await bordo(page);
			expect(b.larghezza, 'larghezza del bordo').toBeGreaterThan(0);
			expect(b.stile).toBe('solid');
		});

		test('senza colori forzati il bordo è quello di sempre: l’ombra interna, nessun bordo vero', async ({
			page
		}) => {
			await conAvviso(page, false);
			const b = await bordo(page);
			expect(b.larghezza).toBe(0);
			expect(b.ombra).not.toBe('none');
		});
	});
