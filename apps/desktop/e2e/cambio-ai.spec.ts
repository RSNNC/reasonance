import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/cambio-ai-345/playwright');

// #345 — un'altra AI nella stessa chat, sull'interfaccia: la scelta dal menu non apre una chat nuova, la riga a due livelli nel punto del cambio,
// il file della chat, la voce nella storia, «Apri la chat salvata», il passaggio non riuscito con «Riprova», «Continua con un'altra AI» dalla carta
// «Resta poco» e dal limite, da mouse, da tastiera e a quattro misure. Il computer finto recita Claude e Antigravity e tiene i file del progetto.

const DUE_AI = {
	claude: { installata: true, collegata: true },
	antigravity: { installata: true, collegata: true }
};

async function apri(page: Page, extra: Parameters<typeof computer>[1] = { cli: DUE_AI }) {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { ritmo: 40, ...extra });
	await page.goto('/');
	return errori;
}
const aspettaFine = (page: Page) =>
	expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
async function invia(page: Page, testo: string) {
	await campo(page).fill(testo);
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await aspettaFine(page);
}
const sceltaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const menuAi = (page: Page) => page.locator('#menu-ai');
const riga = (page: Page) => page.locator('[data-cambio-ai]');
async function foto(page: Page, nome: string) {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}
async function passaAdAntigravity(page: Page, con: 'clic' | 'tastiera' = 'clic') {
	await sceltaAi(page).click();
	const antigravity = menuAi(page).locator('[data-ai="cli:antigravity"]');
	await expect(antigravity).toBeVisible();
	if (con === 'clic') await antigravity.click();
	else {
		await antigravity.focus();
		await page.keyboard.press('Enter');
	}
}

test('un’altra AI nella stessa chat: la chat continua, la riga a due livelli, il file, la storia, e il comando che apre il file lascia la riga dov’è', async ({
	page
}) => {
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await expect(page.locator('#turni > li.turno')).toHaveCount(1);
	await sceltaAi(page).click();
	const menu = menuAi(page);
	// le altre AI dicono che cosa succede, senza chiedere conferme
	await expect(menu.locator('[data-ai="cli:antigravity"]')).toContainText(
		'riceve le parti principali della chat'
	);
	await foto(page, '01-menu');
	await menu.locator('[data-ai="cli:antigravity"]').click();
	await expect(menu).toBeHidden();

	// la chat è la stessa; la testata dice la nuova AI; la riga è nel punto del cambio
	await expect(page.locator('#turni > li.turno')).toHaveCount(1);
	await expect(sceltaAi(page)).toContainText('Antigravity');
	const r = riga(page);
	await expect(r).toBeVisible();
	await expect(r.locator('.evento-riga__chi b')).toHaveText('Antigravity');
	await expect(r).toContainText(
		'Riceve le parti principali della chat. Può rileggerla per intero.'
	);
	await expect(r.getByRole('button', { name: 'Apri la chat salvata' })).toBeVisible();
	// la riga ha l'ora in fondo a destra e non è una carta
	await expect(r.locator('time.ora')).toHaveCount(1);
	// il lettore di schermo sente una frase sola
	await expect(page.locator('.annunci')).toContainText(
		/Da qui risponde Antigravity, .+\. Riceve le parti principali della chat\. Può rileggerla per intero\./
	);
	await foto(page, '02-riga');

	// la richiesta con l'AI nuova: la riga resta (quella della domanda, la stessa), e Antigravity risponde
	await invia(page, 'Aggiungi il prezzo');
	await expect(page.locator('#turni > li.turno')).toHaveCount(2);
	await expect(riga(page)).toHaveCount(1);
	await expect(riga(page)).toContainText('Da qui risponde Antigravity');

	// «Apri la chat salvata» apre il file e le righe restano nella chat (il guasto del giudizio: la riga spariva)
	await riga(page).getByRole('button', { name: 'Apri la chat salvata' }).click();
	await expect(page.locator('#palco')).toContainText(
		/\.reasonance\/chat\/.+\.md|pagina-per-il-mio-ristorante/i
	);
	await expect(riga(page)).toBeVisible();
	await expect(
		page.getByRole('list', { name: 'La conversazione' }).locator('li.turno')
	).toHaveCount(2);

	// la voce nella storia: nel grigio della riga, con ciò che ha ricevuto, e la storia sta a destra (non dentro la chat)
	await page.getByRole('tab', { name: 'La storia' }).click();
	const storia = page.locator('#palco [data-voce-cambio]');
	await expect(storia).toHaveCount(1);
	await expect(storia).toContainText('Da qui risponde Antigravity');
	await expect(storia.locator('small')).toContainText('Riceve le parti principali della chat');
	await expect(page.locator('#turni [data-voce-cambio]')).toHaveCount(0);
	await foto(page, '03-storia');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('da tastiera: Invio sull’AI, la riga arriva e il fuoco torna al nome dell’AI nella testata', async ({
	page
}) => {
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await passaAdAntigravity(page, 'tastiera');
	await expect(riga(page)).toBeVisible();
	await expect(sceltaAi(page)).toBeFocused();
	expect(errori, 'errori della pagina').toEqual([]);
});

test('il file non si scrive: la chat resta com’era, la riga dice perché con «Riprova» e «Vedi i dettagli»; riuscito, la riga è fatta', async ({
	page
}) => {
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await page.evaluate(() => sessionStorage.setItem('finto.chatFileNonSiScrive', '1'));
	await passaAdAntigravity(page);
	const r = riga(page);
	await expect(r).toHaveAttribute('data-stato', 'non-riuscito');
	await expect(r).toContainText(
		'Non ho potuto passare la chat ad Antigravity. La chat resta con Claude.'
	);
	await expect(r).toContainText(
		'Non riesco a salvare la chat nel progetto'.replace(
			'nel progetto',
			'nella cartella del progetto'
		)
	);
	// testata e menu restano all'AI di prima
	await expect(sceltaAi(page)).toContainText('Claude');
	await foto(page, '04-non-riuscito');
	// «Vedi i dettagli» apre il registro con l'errore vero
	await r.getByRole('button', { name: 'Vedi i dettagli' }).click();
	await expect(page.getByRole('dialog').filter({ hasText: /Permission denied/ })).toBeVisible();
	await page.keyboard.press('Escape');
	// riprovando, con il file che ora si scrive, la riga diventa «fatto» e la testata passa
	await page.evaluate(() => sessionStorage.removeItem('finto.chatFileNonSiScrive'));
	await r.getByRole('button', { name: 'Riprova', exact: true }).click();
	await expect(r).toHaveAttribute('data-stato', 'fatto');
	await expect(sceltaAi(page)).toContainText('Antigravity');
	await expect(r.getByRole('button', { name: 'Apri la chat salvata' })).toBeVisible();
	expect(errori, 'errori della pagina').toEqual([]);
});

test('durante un turno la scelta vale dopo: la riga lo dice subito, la testata cambia a turno finito', async ({
	page
}) => {
	const errori = await apri(page, { cli: DUE_AI, ritmo: 400 });
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await passaAdAntigravity(page);
	const r = riga(page);
	await expect(r).toHaveAttribute('data-stato', 'dopo-turno');
	await expect(r).toContainText(
		'Dopo il turno di Claude, riceve la chat con la prossima richiesta.'
	);
	await expect(sceltaAi(page)).toContainText('Claude');
	await aspettaFine(page);
	await expect(r).toHaveAttribute('data-stato', 'fatto');
	await expect(sceltaAi(page)).toContainText('Antigravity');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('il limite: «Continua con un’altra AI» è il primo comando e apre il menu sulle AI; Esc torna al comando; scelta l’AI, «Riprova la stessa domanda» è il primo', async ({
	page
}) => {
	const errori = await apri(page, { cli: DUE_AI, limiteDUso: true });
	await invia(page, 'Fammi una pagina per il mio ristorante');
	const scheda = page.locator('#turni .errore-scheda');
	await expect(scheda).toBeVisible();
	const comandi = scheda.locator('.errore-scheda__comandi button');
	await expect(comandi.nth(0)).toHaveText('Continua con un’altra AI');
	await expect(comandi.nth(0)).toHaveClass(/comando--primario/);
	await expect(comandi.nth(1)).toHaveText('Apri una chat nuova');
	await expect(comandi.nth(2)).toHaveText('Riprova la stessa domanda');
	await expect(comandi.nth(2)).toHaveClass(/comando--discreto/);
	await foto(page, '05-limite');

	// il menu si apre con il fuoco sulla prima AI dopo quella in uso (non sul modello scelto)
	await comandi.nth(0).click();
	await expect(menuAi(page)).toBeVisible();
	await expect(menuAi(page).locator('[data-ai="cli:antigravity"]')).toBeFocused();
	// Esc torna al comando da cui si è partiti, non al nome dell'AI in testata
	await page.keyboard.press('Escape');
	await expect(menuAi(page)).toBeHidden();
	await expect(comandi.nth(0)).toBeFocused();

	// scelta Antigravity: «Continua…» non c'è più e «Riprova la stessa domanda» è il primo, col fuoco
	await comandi.nth(0).click();
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
	const dopo = scheda.locator('.errore-scheda__comandi button');
	await expect(dopo.nth(0)).toHaveText('Riprova la stessa domanda');
	await expect(dopo.nth(0)).toHaveClass(/comando--primario/);
	await expect(scheda.getByRole('button', { name: 'Continua con un’altra AI' })).toHaveCount(0);
	await expect(dopo.nth(0)).toBeFocused();
	await foto(page, '06-limite-dopo');
	// rimanda la domanda all'AI nuova
	await dopo.nth(0).click();
	await aspettaFine(page);
	await expect(page.locator('#turni > li.turno')).toHaveCount(2);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('«Resta poco»: «Continua con un’altra AI» è il comando normale e apre il menu sulle AI; a cambio fatto la carta esce e il fuoco non cade nel vuoto', async ({
	page
}) => {
	const errori = await apri(page, {
		cli: DUE_AI,
		limitiClaude: {
			base: [
				{
					finestre: { five_hour: { usata: 0.82, tornaTraMin: 100, stato: 'allowed_warning' } },
					stato: 'allowed_warning'
				}
			]
		}
	});
	await invia(page, 'Fammi una pagina per la trattoria');
	const avviso = page.locator('[data-avviso-quota]');
	await expect(avviso).toHaveCount(1);
	await expect(avviso.getByRole('button', { name: 'Continua con un’altra AI' })).not.toHaveClass(
		/comando--discreto/
	);
	await expect(avviso.getByRole('button', { name: 'Apri una chat nuova' })).toHaveClass(
		/comando--discreto/
	);
	await foto(page, '08-resta-poco');
	await avviso.getByRole('button', { name: 'Continua con un’altra AI' }).click();
	await expect(menuAi(page)).toBeVisible();
	await expect(menuAi(page).locator('[data-ai="cli:antigravity"]')).toBeFocused();
	// Esc: il fuoco torna al comando da cui si è partiti
	await page.keyboard.press('Escape');
	await expect(avviso.getByRole('button', { name: 'Continua con un’altra AI' })).toBeFocused();
	await avviso.getByRole('button', { name: 'Continua con un’altra AI' }).click();
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
	// la carta parlava di Claude: a cambio fatto esce, la riga di Antigravity c'è, e il fuoco non è caduto sul corpo della pagina
	await expect(avviso).toHaveCount(0);
	await expect(riga(page)).toBeVisible();
	expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
	expect(errori, 'errori della pagina').toEqual([]);
});

for (const [larghezza, altezza, scala] of [
	[1440, 900, 1],
	[1024, 768, 1],
	[390, 844, 1],
	[360, 640, 2]
] as const) {
	for (const tema of ['giorno', 'notte'] as const) {
		test(`a ${larghezza}×${altezza}${scala > 1 ? ' col testo al 200%' : ''}, di ${tema}: la riga e il passaggio non riuscito stanno nello schermo, senza scorrere di lato né tagliare`, async ({
			page
		}) => {
			// il tema è una scelta della persona (`reasonance-theme`), non un attributo che la pagina può riscrivere
			await page.addInitScript(
				(t) => localStorage.setItem('reasonance-theme', t),
				tema === 'notte' ? 'dark' : 'light'
			);
			const errori = await apri(page);
			await page.setViewportSize({ width: larghezza, height: altezza });
			await page.evaluate(
				([t, s]) => {
					document.documentElement.setAttribute('data-tema', t as string);
					if (s === 2) document.documentElement.setAttribute('data-misura', '200');
				},
				[tema, scala]
			);
			await invia(page, 'Fammi una pagina per il mio ristorante');
			await passaAdAntigravity(page);
			const r = riga(page);
			await expect(r).toBeVisible();
			const fuori = await page.evaluate(() => {
				const sfora = document.documentElement.scrollWidth > document.documentElement.clientWidth;
				const el = document.querySelector('[data-cambio-ai]')!;
				const rr = el.getBoundingClientRect();
				const tagliati = [...el.querySelectorAll('button, b, time, span')].filter((x) => {
					const b = x.getBoundingClientRect();
					return b.width && (b.right > innerWidth + 1 || b.left < -1);
				}).length;
				return { sfora, tagliati, dentro: rr.right <= innerWidth + 1 && rr.left >= -1 };
			});
			expect(fuori).toEqual({ sfora: false, tagliati: 0, dentro: true });
			await foto(page, `07-riga-${larghezza}-${tema}${scala > 1 ? '-200' : ''}`);
			expect(errori, 'errori della pagina').toEqual([]);
		});
	}
}
