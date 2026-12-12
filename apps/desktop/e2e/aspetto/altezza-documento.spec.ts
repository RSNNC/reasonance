import { test, expect, type Page } from '@playwright/test';
import { campo, invia } from '../aiuti';

/**
 * La pagina è alta quanto la finestra (porting, passo 6b, difetto 11 del giudice): in una finestra di 900 px il documento
 * era alto 901, e compariva la barra di scorrimento (15 px di larghezza in meno). Era il testo per il lettore di schermo
 * (`.solo-lettore`: `position: absolute`, 1 px) che cade in fondo alla finestra senza antenato posizionato: il suo
 * spigolo basso stava a 901. L'`.sr-only` di prima aveva `margin: -1px`, il foglio del disegno no.
 *
 * Qui in ogni luogo che ha il testo per il lettore: la casa, la chat con una risposta, le Impostazioni aperte; alle misure
 * del percorso (1440×900, 1366×768, 800×600) e al telefono (390×844). Il documento non scorre: l'altezza è quella della
 * finestra, la larghezza anche. Le foto di Playwright non vedono le barre: l'altezza sì.
 *
 * `E2E_PORTA=1466 pnpm exec playwright test aspetto/altezza-documento --workers=1`
 */

const MISURE = [
	{ width: 1440, height: 900 },
	{ width: 1366, height: 768 },
	{ width: 800, height: 600 },
	{ width: 390, height: 844 }
] as const;

/** Quanto è alto e largo il documento contro la finestra, e chi sporge in basso (per dirlo nel messaggio). */
async function misure(page: Page) {
	return page.evaluate(() => {
		const d = document.documentElement;
		const sporgono = [...document.querySelectorAll<HTMLElement>('body *')]
			.filter((el) => {
				const r = el.getBoundingClientRect();
				return (
					r.height > 0 &&
					r.bottom > innerHeight + 0.5 &&
					getComputedStyle(el).position === 'absolute'
				);
			})
			.map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`);
		return {
			alto: d.scrollHeight,
			finestra: innerHeight,
			largo: d.scrollWidth,
			larghezza: innerWidth,
			sporgono
		};
	});
}

async function senzaScorrimento(page: Page, dove: string) {
	const m = await misure(page);
	expect(
		m.alto,
		`${dove}: il documento è alto ${m.alto} in una finestra di ${m.finestra} (sporgono: ${m.sporgono.join(', ') || '—'})`
	).toBe(m.finestra);
	expect(
		m.largo,
		`${dove}: il documento è largo ${m.largo} in una finestra di ${m.larghezza}`
	).toBe(m.larghezza);
}

for (const v of MISURE)
	test(`la pagina è alta quanto la finestra (${v.width}×${v.height})`, async ({ page }) => {
		await page.setViewportSize(v);
		await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
		await page.goto('/');
		await expect(campo(page)).toBeVisible();
		await senzaScorrimento(page, 'la casa');

		await invia(page, 'Fammi una pagina di benvenuto');
		const crea = page.getByRole('button', { name: 'Crea e comincia' });
		if (await crea.isVisible().catch(() => false)) await crea.click();
		await expect(page.locator('#turni > li.turno').last()).toBeVisible();
		await senzaScorrimento(page, 'la chat con una risposta');

		await campo(page).focus();
		await page.keyboard.press('Control+,');
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(imp).toBeVisible();
		await senzaScorrimento(page, 'le Impostazioni aperte');
		await page.keyboard.press('Escape');
		await expect(imp).toBeHidden();
		await senzaScorrimento(page, 'le Impostazioni chiuse');
	});
