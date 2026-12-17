import { test, expect } from '@playwright/test';
import { computer } from './personas/computer';

// Porting, passo 1 (PIANO §2.3): chi usa già l'app ritrova le sue scelte. Si seminano le chiavi di localStorage come le
// scriveva l'app prima del design system, e l'app si apre con gli attributi del disegno, con i caratteri e i colori del
// disegno (token.css). Gli attributi di prima (data-theme, data-motion, data-contrast, data-calm) sono usciti al passo 6.

const html = (page: import('@playwright/test').Page) => page.locator('html');

test('un profilo di oggi (notte, meno movimento, più contrasto, tranquilla, testo al 150%) si apre con le stesse scelte', async ({
	page
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-theme', 'dark');
		localStorage.setItem('reasonance-motion', 'reduce');
		localStorage.setItem('reasonance-contrast', 'more');
		localStorage.setItem('reasonance-calm', 'on');
		localStorage.setItem('reasonance-font-size', 'xlarge');
	});
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	// gli attributi di prima non si scrivono più (passo 6)
	for (const a of ['data-theme', 'data-motion', 'data-contrast', 'data-calm'])
		await expect(html(page)).not.toHaveAttribute(a, /.*/);
	// quelli del disegno
	await expect(html(page)).toHaveAttribute('data-tema', 'notte');
	await expect(html(page)).toHaveAttribute('data-movimento', 'ridotto');
	await expect(html(page)).toHaveAttribute('data-contrasto', 'alto');
	await expect(html(page)).toHaveAttribute('data-tranquilla', '');
	await expect(html(page)).toHaveAttribute('data-misura', '150');
	// la misura vale davvero: la radice è a 150% (24 px)
	expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(
		'24px'
	);
	// il fondo della notte del disegno (--c-fondo #121212) e il carattere DM Sans
	const corpo = await page.evaluate(() => {
		const s = getComputedStyle(document.body);
		return { fondo: s.backgroundColor, carattere: s.fontFamily };
	});
	expect(corpo.fondo).toBe('rgb(18, 18, 18)');
	expect(corpo.carattere).toContain('DM Sans');
});

test('senza scelte il disegno segue il computer: nessun attributo del disegno, il giorno col sistema chiaro', async ({
	page
}) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	for (const a of [
		'data-tema',
		'data-movimento',
		'data-contrasto',
		'data-tranquilla',
		'data-misura'
	])
		await expect(html(page)).not.toHaveAttribute(a, /.*/);
	expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
		'rgb(245, 243, 241)'
	);
	// i caratteri arrivano dall'app, senza rete
	await page.evaluate(() => document.fonts.ready);
	expect(await page.evaluate(() => document.fonts.check('16px "DM Sans"'))).toBe(true);
});

// D21, percorso-v1.1: con l'accelerazione grafica spenta (Linux, la preferenza che c'è già) la radice ha
// data-grafica="leggera" e le ombre del disegno diventano il filetto; accesa, le ombre restano quelle di sempre.
for (const accelerazione of [false, true]) {
	test(`l’accelerazione grafica ${accelerazione ? 'accesa: le ombre di sempre' : 'spenta: data-grafica="leggera", le ombre al filetto'}`, async ({
		page
	}) => {
		await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			grafica: { accelerazione }
		});
		await page.goto('/');
		await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
			timeout: 20_000
		});
		const ombra = () =>
			page.evaluate(() =>
				getComputedStyle(document.documentElement).getPropertyValue('--ombra-sopra').trim()
			);
		const filetto = await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--ombra-sopra-filetto').trim()
		);
		if (accelerazione) {
			await expect(page.locator('html')).not.toHaveAttribute('data-grafica', /.*/);
			expect(await ombra()).not.toBe(filetto);
		} else {
			await expect(page.locator('html')).toHaveAttribute('data-grafica', 'leggera');
			await expect.poll(ombra).toBe(filetto);
		}
	});
}

test('«Normale»: il contrasto resta normale anche quando il computer chiede di più (D19), e resta dopo un reload', async ({
	page
}) => {
	await page.emulateMedia({ contrast: 'more', colorScheme: 'light' });
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	// il colore risolto dal browser, non come è scritto: la build minifica `#444444` in `#444`
	const secondario = () =>
		page.evaluate(() => {
			const s = document.createElement('span');
			s.style.color = 'var(--c-testo-2)';
			document.body.append(s);
			const c = getComputedStyle(s).color;
			s.remove();
			return c;
		});
	// il computer chiede più contrasto: il testo secondario è pieno come il testo
	expect(await secondario()).toBe('rgb(18, 18, 18)');
	await page.keyboard.press('Control+,');
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	await finestra
		.getByRole('navigation', { name: 'Sezioni' })
		.getByRole('button', { name: 'Aspetto' })
		.click();
	await finestra
		.getByRole('radiogroup', { name: 'Contrasto' })
		.getByRole('radio', { name: 'Normale', exact: true })
		.click();
	await expect(page.locator('html')).toHaveAttribute('data-contrasto', 'normale');
	await expect.poll(secondario).toBe('rgb(68, 68, 68)');
	await page.reload();
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	await expect(page.locator('html')).toHaveAttribute('data-contrasto', 'normale');
	await expect.poll(secondario).toBe('rgb(68, 68, 68)');
});
