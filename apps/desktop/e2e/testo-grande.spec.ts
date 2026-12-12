import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer } from './personas/computer';
import { campo, conversazione } from './personas/percorsi';

// Il testo grande (#346): la persona sceglie «Misura del testo: Grande» nelle Impostazioni, e
// niente si accavalla. Trovati con l'esame del testo grande nei tre motori (07/11/2026), uguali in Chromium, WebKit e
// Firefox: il campo della home restava dov'era e copriva la frase; nella barra del titolo il marchio finiva sopra il
// progetto e i comandi della finestra coprivano il titolo; «L'anteprima è pronta.» usciva dalla colonna; la scheda di
// un'AI non andava a capo (la sua soglia era in px). Girano anche in WebKit con E2E_WEBKIT=1.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/testo-grande');
test.use({ reducedMotion: 'reduce' });

async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

async function apri(page: Page, larghezza: number, altezza: number): Promise<void> {
	await page.setViewportSize({ width: larghezza, height: altezza });
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 40 });
	await page.goto('/');
	await campo(page).waitFor();
}

/** «Misura del testo» dalle Impostazioni, come la persona: Ctrl+, → Aspetto → «Più grande» due volte (125%), poi Esc. */
async function testoGrande(page: Page): Promise<void> {
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	// le sezioni, al computer in colonna e al telefono in fila
	await imp
		.getByRole('navigation', { name: 'Sezioni' })
		.getByRole('button', { name: 'Aspetto' })
		.click();
	const misura = imp.getByRole('group', { name: 'Misura del testo' });
	await misura.getByRole('button', { name: 'Più grande' }).click();
	await misura.getByRole('button', { name: 'Più grande' }).click();
	await expect(page.locator('html')).toHaveCSS('font-size', '20px');
	await page.keyboard.press('Escape');
	await expect(imp).toBeHidden();
}

async function chiedi(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

const rett = (page: Page, sel: string) =>
	page
		.locator(sel)
		.first()
		.evaluate((el) => {
			const r = el.getBoundingClientRect();
			return { l: r.left, r: r.right, t: r.top, b: r.bottom };
		});

test('la casa: cambiata la misura del testo, il campo della domanda resta sotto la frase', async ({
	page
}) => {
	await apri(page, 360, 760);
	await testoGrande(page);
	await expect
		.poll(async () => (await rett(page, 'form.campo')).t - (await rett(page, '.casa__domanda')).b)
		.toBeGreaterThanOrEqual(0);
	await foto(page, 'casa-360-grande');
});

test('la barra e la testata: col testo grande niente si accavalla, il nome del progetto va a capo', async ({
	page
}) => {
	await apri(page, 820, 1180);
	await testoGrande(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	const marchio = await rett(page, '.barra-titolo__marchio');
	const imp = await rett(page, '.barra-titolo__impostazioni');
	expect(marchio.r, 'il marchio finisce prima delle Impostazioni').toBeLessThanOrEqual(imp.l);
	const testa = await rett(page, '.conversazione__testa');
	const nome = await rett(page, '.testata__progetto');
	expect(nome.r, 'il nome del progetto resta nella testata').toBeLessThanOrEqual(testa.r + 1);
	await foto(page, 'barra-e-testata-820-grande');
});

test('l’esito e i nomi dei file vanno a capo dentro la colonna della conversazione', async ({
	page
}) => {
	await apri(page, 820, 1180);
	await testoGrande(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	const turno = conversazione(page).locator('li.turno').last();
	await expect(turno.locator('.turno__esito .fatto')).toHaveText('Fatto');
	const fuori = await turno.evaluate((t) => {
		const destra = t.getBoundingClientRect().right;
		return Math.max(
			...[...t.querySelectorAll('.turno__esito > *, .turno__file > *')].map(
				(e) => e.getBoundingClientRect().right - destra
			)
		);
	});
	expect(fuori).toBeLessThanOrEqual(1);
});
