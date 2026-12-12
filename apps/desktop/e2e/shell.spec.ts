import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations, withForcedColors } from '@reasonance/a11y/playwright';
import {
	campo,
	chiudiImpostazioni,
	colonna,
	elenco,
	impostazioni,
	invia,
	log,
	rigaChat
} from './aiuti';

const scorreDiLato = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
const palco = (page: Page) => page.getByRole('region', { name: 'Il risultato' });
const home = (page: Page) => page.getByRole('heading', { level: 1, name: 'Nuova chat' });

test('home: nessuna violazione a11y (WCAG 2.2 AA)', async ({ page }) => {
	await page.goto('/');
	await expect(home(page)).toBeVisible();
	await expectNoPageA11yViolations(page);
});

test('«Vai alla domanda»: Tab → Invio porta il fuoco nel campo della domanda', async ({ page }) => {
	await page.goto('/');
	await expect(home(page)).toBeVisible();
	// aprendo l'app il fuoco è già nel campo (a P12); per provare il collegamento si riparte dal principio della pagina
	await expect(campo(page)).toBeFocused();
	await page.evaluate(() => {
		document.body.tabIndex = -1;
		document.body.focus();
		document.body.removeAttribute('tabindex');
	});
	await page.keyboard.press('Tab');
	const salta = page.getByRole('link', { name: 'Vai alla domanda' });
	await expect(salta).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(campo(page)).toBeFocused();
});

test('Impostazioni: dalla barra, con Ctrl+, e da «Collega un’altra AI»; Esc torna alla chat', async ({
	page
}) => {
	await page.goto('/');
	await impostazioni(page);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeHidden();
	// il fuoco torna a chi le ha aperte
	await expect(
		page.getByRole('banner').getByRole('button', { name: 'Impostazioni' })
	).toBeFocused();

	await page.keyboard.press('Control+,');
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	await chiudiImpostazioni(page);

	// «Chi lavora con te» porta alla sezione delle AI
	await page.locator('.conversazione__dove .testata__scelta').nth(1).click();
	await page
		.getByRole('dialog', { name: 'Chi lavora con te' })
		.getByRole('button', { name: "Collega un'altra AI" })
		.click();
	await expect(
		page
			.getByRole('dialog', { name: 'Impostazioni' })
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'La tua AI' })
	).toHaveAttribute('aria-current', 'true');
});

test('tema: da Impostazioni → Aspetto si sceglie Notte o Giorno, e la finestra lo segue', async ({
	page
}) => {
	await page.goto('/');
	await impostazioni(page, 'Aspetto');
	const tema = page.getByRole('radiogroup', { name: 'Tema' });
	const html = page.locator('html');
	await tema.getByRole('radio', { name: 'Giorno' }).click();
	await expect(html).toHaveAttribute('data-tema', 'giorno');
	await tema.getByRole('radio', { name: 'Notte' }).click();
	await expect(html).toHaveAttribute('data-tema', 'notte');
	await chiudiImpostazioni(page);
	await expect(html).toHaveAttribute('data-tema', 'notte');
});

test('«Progetti e chat» sale dal nome del progetto, da tastiera; Esc lo chiude e il fuoco torna al nome', async ({
	page
}) => {
	await page.goto('/');
	const nome = page.locator('.testata__progetto');
	await nome.focus();
	await page.keyboard.press('Enter');
	const menu = page.getByRole('dialog', { name: 'Il progetto' });
	await expect(menu).toBeVisible();
	await menu.getByRole('button', { name: /^Tutte le chat/ }).focus();
	await page.keyboard.press('Enter');
	await expect(elenco(page).getByRole('searchbox')).toBeFocused();
	expect(await scorreDiLato(page)).toBe(false);
	await page.keyboard.press('Escape');
	await expect(elenco(page)).toBeHidden();
	await expect(nome).toBeFocused();
});

test('Ctrl+N: una chat nuova da ovunque, e il campo pronto per scrivere', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'Una chat che lascio');
	await page.keyboard.press('Control+n');
	await expect(home(page)).toBeVisible();
	await expect(campo(page)).toBeFocused();
	await colonna(page);
	await expect(rigaChat(page, 'Una chat che lascio')).toBeVisible();
});

test('il risultato: nella casa non c’è; con la prima richiesta sta accanto, con le tre viste', async ({
	page
}) => {
	await page.goto('/');
	// nella casa al posto del risultato ci sono i tuoi progetti
	await expect(palco(page)).toHaveCount(0);
	await expect(page.getByText('I tuoi progetti')).toBeVisible();

	await invia(page, 'Leggi il progetto');
	await expect(palco(page)).toBeVisible();
	await expect(palco(page).getByRole('tab')).toHaveText(['La pagina', 'La cartella', 'La storia']);
	const storia = palco(page).getByRole('tab', { name: 'La storia' });
	await storia.click();
	await expect(
		palco(page)
			.locator('.storia__azioni')
			.getByText(/README\.md/)
			.first()
	).toBeVisible();

	await palco(page).getByRole('tab', { name: 'La cartella' }).click();
	await expect(palco(page).getByRole('tab', { name: 'La cartella' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect(palco(page).getByRole('tabpanel')).toContainText(
		"I file del progetto si sfogliano nell'app desktop."
	);
	await palco(page).getByRole('tab', { name: 'La pagina' }).click();
	await expect(palco(page).getByRole('tabpanel')).toContainText(
		'Questa cartella non ha una pagina'
	);

	// «Tutte le azioni nella storia» dal dettaglio della risposta
	await log(page)
		.locator('li.turno')
		.last()
		.getByRole('button', { name: 'Che cosa ha fatto' })
		.click();
	await page.getByRole('button', { name: 'Tutte le azioni nella storia' }).click();
	await expect(storia).toHaveAttribute('aria-selected', 'true');
});

test('la vista del risultato non cambia da sola nemmeno dopo più turni con azioni (scelta A, 05/11/2026)', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'Primo turno');
	await invia(page, 'Secondo turno');
	await expect(palco(page).getByRole('tab', { name: 'La pagina' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
});

test('reflow: a 320 px nessuno scorrimento di lato, nella home e nella conversazione', async ({
	page
}) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await page.goto('/');
	await expect(home(page)).toBeVisible();
	expect(await scorreDiLato(page)).toBe(false);
	await invia(page, 'Messaggio di prova per il reflow a larghezza stretta.');
	expect(await scorreDiLato(page)).toBe(false);
	// la domanda ha una larghezza da leggere (col difetto di una volta il testo andava a capo lettera per lettera)
	const bolla = log(page).locator('.turno__domanda').first();
	const box = await bolla.boundingBox();
	expect(box!.width).toBeGreaterThan(150);
});

// il telefono (sotto i 48rem del disegno)
test('al telefono «Progetti e chat» prende tutto lo schermo; Esc chiude e il fuoco torna al nome del progetto', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 700 });
	await page.goto('/');
	await expect(home(page)).toBeVisible();
	await colonna(page);
	const box = await elenco(page).boundingBox();
	expect(box!.width).toBeGreaterThan(380);
	// il resto non si tocca mentre l'elenco è aperto
	await expect(page.locator('.app__corpo')).toHaveAttribute('inert', '');
	await page.keyboard.press('Escape');
	await expect(elenco(page)).toBeHidden();
	await expect(page.locator('.testata__progetto')).toBeFocused();
	// «Chiudi» lo chiude anche lui
	await colonna(page);
	await elenco(page).getByRole('button', { name: 'Chiudi', exact: true }).click();
	await expect(elenco(page)).toBeHidden();
});

test('al telefono il risultato non si apre da solo (coprirebbe la conversazione); «La pagina» lo apre sopra, «Torna alla chat» lo chiude', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 700 });
	await page.goto('/');
	await invia(page, 'Una domanda dal telefono');
	await expect(palco(page)).toBeHidden();
	await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).click();
	await expect(palco(page)).toBeVisible();
	await page.getByRole('button', { name: 'Torna alla chat' }).click();
	await expect(palco(page)).toBeHidden();
	await expect(campo(page)).toBeVisible();
});

// la soglia del disegno è 48rem (768 px; prima 700): fino a 768 px una colonna sola, da 769 il risultato accanto
for (const [larghezza, telefono] of [
	[768, true],
	[769, false]
] as const)
	test(`la soglia di 48rem: a ${larghezza} px ${telefono ? 'una colonna sola' : 'il risultato accanto alla conversazione'}`, async ({
		page
	}) => {
		await page.setViewportSize({ width: larghezza, height: 800 });
		await page.goto('/');
		await invia(page, 'Una domanda alla soglia');
		// la barra della finestra c'è solo fuori dalla forma del telefono
		await expect(page.locator('.barra-titolo')).toBeVisible({ visible: !telefono });
		if (telefono) {
			await expect(palco(page)).toBeHidden();
			return;
		}
		await expect(palco(page)).toBeVisible();
		const [c, r] = await Promise.all([log(page).boundingBox(), palco(page).boundingBox()]);
		expect(r!.x, 'il risultato sta a destra della conversazione').toBeGreaterThanOrEqual(
			c!.x + c!.width - 1
		);
	});

test('chat: una conversazione resta in «Progetti e chat» dopo un reload', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'La mia prima domanda');
	await colonna(page);
	await expect(rigaChat(page, 'La mia prima domanda')).toBeVisible();
	await page.reload();
	await colonna(page);
	await expect(rigaChat(page, 'La mia prima domanda')).toBeVisible();
	await page.keyboard.press('Escape');
	// riaprendo, la chat aperta è quella: la sua trascrizione c'è
	await expect(log(page).getByText('La mia prima domanda', { exact: true })).toBeVisible();
});

test('forced-colors: la pagina resta senza violazioni a11y', async ({ page, browserName }) => {
	test.skip(browserName === 'webkit', 'forced-colors non emulabile su WebKit');
	await withForcedColors(page);
	await page.goto('/');
	await expectNoPageA11yViolations(page);
});
