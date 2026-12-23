import { test, expect, type Page } from '@playwright/test';
import { benvenutoVisto, campo, invia, log, turno } from './aiuti';
import { computer } from './personas/computer';

// «Chi lavora con te» (design system): sale dall'AI nella frase della testata («Lavoriamo … con Claude»).
// Regressione storica: il menu era APERTO ma INVISIBILE, ritagliato da un antenato con `overflow: hidden`, e le prove
// guardavano solo che le voci esistessero nel DOM. Qui si controlla che si VEDANO e si possano toccare.

const sceltaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const menuAi = (page: Page) => page.getByRole('dialog', { name: 'Chi lavora con te' });

test('menu: le voci sono visibili sullo schermo, non solo presenti nel DOM, e la scelta si applica', async ({
	page
}) => {
	await page.goto('/');
	const scelta = sceltaAi(page);
	await expect(scelta).toHaveText('Claude');
	await scelta.click();
	await expect(scelta).toHaveAttribute('aria-expanded', 'true');

	const menu = menuAi(page);
	await expect(menu).toBeVisible();
	const voci = menu.locator('button.menu__voce, button.menu__modello');
	expect(await voci.count()).toBeGreaterThan(1);

	// nessun antenato ritaglia il menu
	const ritaglio = await menu.evaluate((m: Element) => {
		const r = m.getBoundingClientRect();
		if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth)
			return 'fuori dalla finestra';
		let p = m.parentElement;
		while (p && p !== document.body) {
			const cs = getComputedStyle(p);
			if (cs.overflow !== 'visible') {
				const pr = p.getBoundingClientRect();
				if (
					r.top < pr.top - 1 ||
					r.bottom > pr.bottom + 1 ||
					r.left < pr.left - 1 ||
					r.right > pr.right + 1
				)
					return `${p.className} (overflow:${cs.overflow})`;
			}
			p = p.parentElement;
		}
		return null;
	});
	expect(ritaglio, `il menu è tagliato: ${ritaglio}`).toBeNull();

	// la prima voce si raggiunge dal puntatore: nel punto dove sta, sopra c'è lei e non altro
	const raggiungibile = await voci.first().evaluate((o: Element) => {
		const r = o.getBoundingClientRect();
		return (
			document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === o
		);
	});
	expect(raggiungibile, 'la prima voce non è raggiungibile dal puntatore').toBe(true);

	// scegliere un'altra AI la applica: la frase dice il suo nome, il menu si chiude
	await menu.getByRole('button', { name: /^Codex/ }).click();
	await expect(menu).toBeHidden();
	await expect(scelta).toHaveText('Codex');
});

test('menu: i modelli di Claude sono scelte dentro la sua riga, e «Che cosa ha fatto» dice quale ha lavorato', async ({
	page
}) => {
	await page.goto('/');
	await sceltaAi(page).click();
	const modelli = menuAi(page).getByRole('radiogroup', { name: 'Modelli di Claude' });
	await expect(modelli.getByRole('radio')).toHaveText(['Automatico', 'Opus', 'Sonnet', 'Haiku']);
	await expect(modelli.getByRole('radio', { name: 'Automatico' })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	await modelli.getByRole('radio', { name: 'Opus' }).click();
	await expect(menuAi(page)).toBeHidden();

	await invia(page, 'Chi mi risponde?');
	await expect(turno(page).locator('.dettaglio')).toContainText('Claude · Opus');

	// #350: nella conversazione l'AI della testata apre ancora il menu, e si passa a Sonnet restando nella chat
	const scelta = sceltaAi(page);
	await expect(scelta).toHaveAttribute('aria-haspopup', 'dialog');
	await scelta.click();
	const aperto = menuAi(page);
	await expect(aperto).toBeVisible();
	// le altre AI ci sono e dicono che cosa succede: la chat continua con loro, e ricevono la chat fin qui (#345)
	await expect(aperto.getByRole('button', { name: /^Codex/ })).toContainText(
		'riceve le parti principali della chat'
	);
	await aperto
		.getByRole('radiogroup', { name: 'Modelli di Claude' })
		.getByRole('radio', { name: 'Sonnet' })
		.click();
	await expect(aperto).toBeHidden();

	await invia(page, 'E adesso?');
	// l'ora chiude la riga, a destra (#354, v1.8.41): «Da qui risponde Sonnet» e poi «14:42»
	await expect(page.locator('.evento-riga--modello')).toHaveText(
		/^Da qui risponde Sonnet\s*\d\d:\d\d$/
	);
	await expect(turno(page, 'first').locator('.dettaglio')).toContainText('Claude · Opus');
	await expect(turno(page).locator('.dettaglio')).toContainText('Claude · Sonnet');
	await expect(page.getByText('Questa chat resta con il modello')).toHaveCount(0);
});

test('menu: in una chat cominciata un’altra AI non apre una chat nuova: la chat continua con lei, e la riga lo dice', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'Una chat con Claude');
	await sceltaAi(page).click();
	await menuAi(page)
		.getByRole('button', { name: /^Codex/ })
		.click();
	// la chat è la stessa (il suo turno c'è ancora), la testata dice Codex e nel punto del cambio c'è la riga
	await expect(page.locator('#turni > li.turno')).toHaveCount(1);
	await expect(page.getByRole('heading', { level: 1, name: 'Nuova chat' })).toHaveCount(0);
	await expect(sceltaAi(page)).toHaveText('Codex');
	const riga = page.locator('[data-cambio-ai]');
	await expect(riga).toBeVisible();
	await expect(riga).toContainText('Da qui risponde Codex');
	await expect(riga).toContainText('Riceve le parti principali della chat fin qui.');
	// niente conferme, niente file (nel browser non c'è la cartella di un progetto): nessun «Apri la chat salvata»
	await expect(riga.getByRole('button', { name: 'Apri la chat salvata' })).toHaveCount(0);
});

test('menu: Esc chiude e il fuoco torna all’AI della frase; le frecce scorrono le voci', async ({
	page
}) => {
	await page.goto('/');
	const scelta = sceltaAi(page);
	await scelta.click();
	const menu = menuAi(page);
	// all'apertura il fuoco è sulla scelta attuale
	await expect(menu.getByRole('radio', { name: 'Automatico' })).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(menu.getByRole('radio', { name: 'Opus' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await expect(scelta).toBeFocused();
});

test("menu: «Collega un'altra AI» porta alle Impostazioni, sezione La tua AI", async ({ page }) => {
	await page.goto('/');
	await sceltaAi(page).click();
	await menuAi(page).getByRole('button', { name: "Collega un'altra AI" }).click();
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(finestra).toBeVisible();
	await expect(
		finestra.getByRole('navigation', { name: 'Sezioni' }).getByRole('button', { name: 'La tua AI' })
	).toHaveAttribute('aria-current', 'true');
});

test('testata: il nome lungo di un progetto va a capo senza sforare la colonna', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'una chat per guardare la testata');
	const esito = await page.locator('.testata__progetto').evaluate((t: Element) => {
		const nome = t.querySelector('span') as HTMLElement;
		nome.textContent =
			'Un nome di progetto assurdamente lungo che non ci sta mai nello spazio disponibile';
		const testa = t.closest('.conversazione__testa') as HTMLElement;
		return t.getBoundingClientRect().right > testa.getBoundingClientRect().right + 1;
	});
	expect(esito, 'il nome del progetto sfora la testata').toBe(false);
});

// #202: con «Automatico» sceglie la CLI, e fin qui il modello vero si vedeva solo dopo la risposta, dentro «Che cosa ha
// fatto». La CLI lo dice appena comincia il turno: il menu «Chi lavora con te» lo scrive subito, sulla riga dell'AI.
test('«Automatico»: il menu dice quale modello risponde davvero, appena la CLI lo dice e finché la chat dura', async ({
	page
}) => {
	await page.addInitScript(benvenutoVisto);
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 300 });
	await page.goto('/');

	// prima di cominciare non c'è niente da dire
	await sceltaAi(page).click();
	await expect(menuAi(page).getByText('ora risponde')).toHaveCount(0);
	await page.keyboard.press('Escape');

	await campo(page).fill('Chi mi risponde?');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
	// mentre lavora, e prima di qualunque risposta finita
	await expect(page.getByText('Preparo la pagina del ristorante.').first()).toBeVisible();
	await expect(log(page)).toHaveAttribute('aria-busy', 'true');
	await sceltaAi(page).click();
	const riga = menuAi(page).locator('.menu__voce--ai');
	await expect(riga).toContainText('pronta');
	await expect(riga).toContainText('ora risponde Sonnet 5.5');
	await page.keyboard.press('Escape');

	// finito il turno, e dopo un ricaricamento, lo dice ancora (l'ultimo modello che ha risposto)
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await sceltaAi(page).click();
	await expect(menuAi(page).locator('.menu__voce--ai')).toContainText('ora risponde Sonnet 5.5');
	await page.keyboard.press('Escape');
	await page.reload();
	await sceltaAi(page).click();
	await expect(menuAi(page).locator('.menu__voce--ai')).toContainText('ora risponde Sonnet 5.5');
});

test('un modello scelto a mano non ha bisogno di dirlo: la riga non dice «ora risponde»', async ({
	page
}) => {
	await page.goto('/');
	await sceltaAi(page).click();
	await menuAi(page)
		.getByRole('radiogroup', { name: 'Modelli di Claude' })
		.getByRole('radio', { name: 'Opus' })
		.click();
	await invia(page, 'Chi mi risponde?');
	await sceltaAi(page).click();
	await expect(menuAi(page).getByText('ora risponde')).toHaveCount(0);
});
