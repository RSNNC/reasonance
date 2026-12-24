import { test, expect, type Page } from '@playwright/test';
import { computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';

// #345, le correzioni dal giudizio dell'app (`porting/cambio-ai-345/giudizio-app.md`): ciò che la persona vede e sente, sull'interfaccia, con il computer finto
// (Claude e Antigravity). Ogni prova qui cade sul codice di prima delle correzioni. I movimenti (la riga che esce, «Riprova» che sfuma, i comandi del limite) sono
// in `aspetto/cambio-ai-movimento-correzioni.spec.ts`.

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
async function apriIlMenu(page: Page) {
	await sceltaAi(page).click();
	await expect(menuAi(page)).toBeVisible();
}
async function passaAdAntigravity(page: Page) {
	await apriIlMenu(page);
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
}

test('tornare a Claude senza mandare niente: la riga esce, chi ascolta sente chi risponde, e il menu non promette «intanto»', async ({
	page
}) => {
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await passaAdAntigravity(page);
	await expect(riga(page)).toBeVisible();
	await expect(sceltaAi(page)).toContainText('Antigravity');
	// Antigravity non ha ancora risposto: a Claude, tornando, non manca niente, e il menu non dice «intanto»
	await apriIlMenu(page);
	const claude = menuAi(page).locator('[data-ai="sub"]');
	await expect(claude).toBeVisible();
	await expect(claude).not.toContainText(/intanto/);
	await expect(menuAi(page).locator('[data-nota-chat]', { hasText: /intanto/ })).toHaveCount(0);
	await claude.click();
	await expect(riga(page)).toHaveCount(0);
	await expect(sceltaAi(page)).toContainText('Claude');
	// il lettore di schermo lo sente, con le parole del cambio di modello
	await expect(page.locator('.annunci')).toContainText(/Da qui risponde Claude, /);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('dopo che Antigravity ha risposto, il menu dice a Claude «intanto» (c’è davvero qualcosa che non ha visto)', async ({
	page
}) => {
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await passaAdAntigravity(page);
	await invia(page, 'Aggiungi il prezzo');
	await apriIlMenu(page);
	await expect(menuAi(page).locator('[data-ai="sub"]')).toContainText(/intanto/);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('il menu non attribuisce all’AI nuova il modello dell’AI di prima: «Antigravity … ora risponde Sonnet 5.5» non c’è più', async ({
	page
}) => {
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	// la premessa: Claude, che ha risposto, dice il suo modello nel menu
	await apriIlMenu(page);
	await expect(menuAi(page)).toContainText(/ora risponde/);
	await page.keyboard.press('Escape');
	await expect(menuAi(page)).toBeHidden();
	await passaAdAntigravity(page);
	await expect(riga(page)).toBeVisible();
	await expect(sceltaAi(page)).toContainText('Antigravity');
	// Antigravity non ha detto nessun modello: la sua voce non nomina quello di Claude
	await apriIlMenu(page);
	await expect(menuAi(page)).not.toContainText(/ora risponde/);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('il passaggio non riuscito: il fuoco va su «Riprova», col mouse e con la tastiera', async ({
	page
}) => {
	for (const gesto of ['mouse', 'tastiera'] as const) {
		const errori = await apri(page);
		await invia(page, 'Fammi una pagina per il mio ristorante');
		await page.evaluate(() => sessionStorage.setItem('finto.chatFileNonSiScrive', '1'));
		await apriIlMenu(page);
		const antigravity = menuAi(page).locator('[data-ai="cli:antigravity"]');
		if (gesto === 'mouse') await antigravity.click();
		else {
			await antigravity.focus();
			await page.keyboard.press('Enter');
		}
		await expect(riga(page)).toHaveAttribute('data-stato', 'non-riuscito');
		await expect(riga(page).locator('[data-riprova-cambio]'), gesto).toBeFocused();
		expect(errori, 'errori della pagina').toEqual([]);
		await page.evaluate(() => sessionStorage.clear());
		await page.goto('about:blank');
	}
});

test('il riquadro della pagina nomina l’AI che ha lavorato sui file, non quella che è stata scelta dopo', async ({
	page
}) => {
	const errori = await apri(page, { cli: DUE_AI, limiteDUso: true });
	await invia(page, 'Fammi una pagina per il mio ristorante');
	const scheda = page.locator('#turni .errore-scheda');
	await expect(scheda).toBeVisible();
	const frase = page.locator('.spento__frase').first();
	await expect(frase).toContainText('Claude');
	await scheda.getByRole('button', { name: 'Continua con un’altra AI' }).click();
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
	await expect(sceltaAi(page)).toContainText('Antigravity');
	// sui file ha lavorato Claude: lo dice il riquadro, mentre la testata già dice Antigravity
	await expect(frase).toContainText('Claude');
	await expect(frase).not.toContainText('Antigravity');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('il menu: lo stato di ogni AI sta in due righe al massimo, anche con la nota del passaggio', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await apriIlMenu(page);
	const righe = await menuAi(page).evaluate((menu) =>
		[...menu.querySelectorAll<HTMLElement>('.menu__voce[data-ai]')].map((voce) => {
			const stato = voce.querySelector<HTMLElement>('span');
			const alto = stato?.getBoundingClientRect().height ?? 0;
			const passo = parseFloat(getComputedStyle(stato ?? voce).lineHeight) || 20;
			return { ai: voce.getAttribute('data-ai'), righe: Math.round(alto / passo) };
		})
	);
	expect(righe.length).toBeGreaterThan(0);
	for (const r of righe) expect(r.righe, `lo stato di ${r.ai}`).toBeLessThanOrEqual(2);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('Opus per Claude, un’altra AI, e di nuovo Claude: risponde con Opus, non con «Automatico»', async ({
	page
}) => {
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await apriIlMenu(page);
	await menuAi(page).getByRole('radio', { name: 'Opus' }).click();
	await page.keyboard.press('Escape');
	await invia(page, 'Aggiungi la lista dei piatti');
	await passaAdAntigravity(page);
	await invia(page, 'Aggiungi il prezzo');
	await apriIlMenu(page);
	await menuAi(page).locator('[data-ai="sub"]').click();
	// l'ultima riga è quella del ritorno
	const ritorno = riga(page).last();
	await expect(ritorno).toContainText('di nuovo');
	await expect(ritorno).toContainText('Claude');
	await expect(ritorno).toContainText('Opus');
	await expect(ritorno).not.toContainText('Automatico');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('la cartella del progetto non c’è più: passando a un’altra AI la riga non dice «non riuscito», e la richiesta dice che la cartella non c’è', async ({
	page
}) => {
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await page.evaluate(() => sessionStorage.setItem('finto.cartellaSparita', '1'));
	await passaAdAntigravity(page);
	// il file della chat non si scrive e non c'è un «Riprova» che non potrebbe riuscire
	await expect(riga(page)).toHaveAttribute('data-stato', 'fatto');
	await expect(riga(page).getByRole('button', { name: 'Riprova', exact: true })).toHaveCount(0);
	await campo(page).fill('Aggiungi il prezzo');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await expect(page.getByText('Non trovo la cartella di questa chat.')).toBeVisible();
	await expect(page.getByText('Non riesco a salvare la chat')).toHaveCount(0);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('l’AI nuova non parte: nel campo tornano il testo e il documento allegato', async ({
	page
}) => {
	const errori = await apri(page);
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await page.evaluate(() => sessionStorage.setItem('finto.avvioRotto', '1'));
	await passaAdAntigravity(page);
	await expect(riga(page)).toHaveAttribute('data-stato', 'fatto');
	await page
		.locator('form.campo input[type=file]')
		.setInputFiles([
			{ name: 'prezzi.txt', mimeType: 'text/plain', buffer: Buffer.from('pizza 8 euro') }
		]);
	const allegati = page.getByRole('list', { name: 'Allegati' }).getByRole('listitem');
	await expect(allegati).toHaveCount(1);
	await campo(page).fill('Metti i prezzi');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await expect(riga(page).last()).toHaveAttribute('data-stato', 'non-riuscito');
	// la richiesta torna nel campo con tutto ciò che portava
	await expect(campo(page)).toHaveValue('Metti i prezzi');
	await expect(allegati).toHaveCount(1);
	await expect(allegati.first()).toContainText('prezzi.txt');
	expect(errori, 'errori della pagina').toEqual([]);
});
