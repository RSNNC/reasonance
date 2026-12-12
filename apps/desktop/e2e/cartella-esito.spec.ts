import { test, expect, type Page } from '@playwright/test';
import { computer, type Computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';

// Revisione estetica del 07/12/2026, area c (file e risultati): «La cartella» del risultato. Il sito mostra il file toccato e
// basta (P9); dopo un ritorno descrive la cartella com'è, non i file tolti (P19); l'albero porta il nome del progetto (P11), accorcia
// i nomi lunghi senza scorrere di lato (P12) e a finestra piccola parte chiuso (P17).

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

async function apri(page: Page, c: Partial<Computer> = {}): Promise<string[]> {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60, ...c });
	await page.goto('/');
	return errori;
}

async function chiedi(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

const laCartella = (page: Page) => page.locator('#palco').getByRole('tab', { name: 'La cartella' });
const vista = (page: Page) => page.locator('#vista-cartella');

test('un sito: «La cartella» mostra il file toccato e basta, una volta sola (P9)', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await laCartella(page).click();
	await expect(vista(page).locator('.esito__grande .esito__nome')).toContainText('index.html');
	// niente colonna «L'ultima richiesta» con lo stesso nome una seconda volta
	await expect(vista(page).locator('.esito__lato')).toHaveCount(0);
	await expect(vista(page).locator('.esito__carta')).toHaveCount(0);
	await expect(vista(page).locator('.esito__nome', { hasText: 'index.html' })).toHaveCount(1);
	// la carta grande è il file (il codice), non la foto della pagina
	await expect(vista(page).locator('.esito__grande img')).toHaveCount(0);
});

test('un sito riaperto, con la pagina ancora non aperta in questa sessione: «La cartella» mostra comunque il file toccato e basta (P9)', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await page.reload();
	await expect(conversazione(page)).toBeVisible();
	await laCartella(page).click();
	await expect(vista(page).locator('.esito__grande .esito__nome')).toContainText('index.html');
	await expect(vista(page).locator('.esito__lato')).toHaveCount(0);
	await expect(vista(page).locator('.esito__nome', { hasText: 'index.html' })).toHaveCount(1);
});

test('l’albero porta il nome del progetto, non quello della cartella (P11)', async ({ page }) => {
	await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await laCartella(page).click();
	const radice = vista(page).locator('.albero__radice');
	await expect(radice).toHaveText('Pagina per il mio ristorante');
	await expect(radice).not.toContainText('pagina-per-il-mio-ristorante');
});

test('un nome lungo si accorcia con i puntini e l’albero non scorre di lato (P12)', async ({
	page
}) => {
	await apri(page, {
		documenti: {
			'rovinato-con-un-nome-molto-lungo-che-non-sta-in-una-riga-sola.pdf': {
				errore: 'il file è rovinato: non riesco a leggerlo'
			}
		}
	});
	await chiedi(page, 'Mostrami le anteprime dei documenti');
	await laCartella(page).click();
	const albero = vista(page).locator('.albero');
	const voce = vista(page).locator('.albero__voce', { hasText: 'rovinato-con-un-nome' });
	await expect(voce).toBeVisible();
	const m = await albero.evaluate((a) => ({ scroll: a.scrollWidth, client: a.clientWidth }));
	expect(m.scroll, 'l’albero scorre di lato').toBeLessThanOrEqual(m.client);
	const nome = voce.locator('.albero__nome');
	const n = await nome.evaluate((e) => ({
		scroll: e.scrollWidth,
		client: e.clientWidth,
		puntini: getComputedStyle(e).textOverflow
	}));
	expect(n.puntini).toBe('ellipsis');
	expect(n.scroll, 'il nome intero non entra: si accorcia').toBeGreaterThan(n.client);
	// la voce sta dentro l'albero
	const rv = await voce.boundingBox();
	const ra = await albero.boundingBox();
	expect(rv!.x + rv!.width).toBeLessThanOrEqual(ra!.x + ra!.width + 1);
});

test('a 800×600 «La cartella» apre con l’albero chiuso; al computer largo, aperto (P17)', async ({
	page
}) => {
	await page.setViewportSize({ width: 800, height: 600 });
	await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await laCartella(page).click();
	await expect(vista(page)).toHaveAttribute('data-senza-albero', 'true');
	await expect(vista(page).locator('.albero')).toBeHidden();
	// il suo pulsante lo riapre
	await vista(page).getByRole('button', { name: "Mostra l'albero dei file" }).click();
	await expect(vista(page)).not.toHaveAttribute('data-senza-albero');
});

test('al computer largo «La cartella» apre con l’albero aperto', async ({ page }) => {
	await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await laCartella(page).click();
	await expect(vista(page)).not.toHaveAttribute('data-senza-albero');
	await expect(vista(page).locator('.albero')).toBeVisible();
});

test('dopo un ritorno «Il lavoro com’è adesso» descrive la cartella com’è, non i file tolti (P19)', async ({
	page
}) => {
	// senza un sito l'esito ha la colonna «L'ultima richiesta» con i file che ha cambiato
	await apri(page, {
		documenti: { 'curriculum.docx': { byte: '' }, 'totali-per-mese.xlsx': { byte: '' } }
	});
	await chiedi(page, 'Scrivimi una relazione sui cani e sui gatti, con due immagini');
	await chiedi(page, 'Mostrami le anteprime dei documenti');
	await laCartella(page).click();
	const lato = vista(page).locator('.esito__lato');
	await expect(lato).toContainText('Mostrami le anteprime dei documenti');
	await expect(lato.locator('.esito__carta', { hasText: 'curriculum.docx' })).toBeVisible();
	await expect(vista(page).locator('.albero__voce', { hasText: 'curriculum.docx' })).toBeVisible();

	// si torna a prima delle anteprime
	const risposte = conversazione(page).locator('li.turno[data-risposta]');
	await risposte.nth(1).hover();
	await risposte.nth(1).getByRole('button', { name: 'Torna a prima di questa risposta' }).click();
	await page
		.locator('#scheda[data-aperta]')
		.getByRole('button', { name: /^Sì, torna alle/ })
		.click();
	await expect(conversazione(page).locator('li.evento-riga[data-ritorno-di]')).toContainText(
		"Sei tornato a com'era alle"
	);
	await expect(vista(page).locator('.albero__voce', { hasText: 'curriculum.docx' })).toHaveCount(0);

	// la cartella com'è: la richiesta di prima e i suoi file, non quelli che non ci sono più
	await expect(lato).toContainText('Scrivimi una relazione');
	await expect(lato).not.toContainText('Mostrami le anteprime dei documenti');
	await expect(lato.locator('.esito__carta', { hasText: 'Disputatio_Canina.docx' })).toBeVisible();
	await expect(lato.locator('.esito__carta', { hasText: 'curriculum.docx' })).toHaveCount(0);
	await expect(vista(page).getByText('totali-per-mese.xlsx')).toHaveCount(0);
});
