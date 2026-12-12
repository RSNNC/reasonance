import { test, expect, type Page } from '@playwright/test';
import { chiamate, computer } from './personas/computer';
import {
	avvisiNonCopronoLaDomanda,
	campo,
	conversazione,
	erroriDellaPagina
} from './personas/percorsi';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/376');
async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	// gli avvisi salgono e compaiono: la foto aspetta che abbiano finito
	await page.waitForTimeout(400);
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

// #376: i file nominati nelle risposte si aprono, ognuno dove va (deciso col proprietario il 06/11/2026): il testo e il
// codice nella cartella del risultato (alla riga), le immagini in anteprima, i programmi mai, tutto il resto col programma del computer.
// Le risposte sono quelle delle CLI vere: Antigravity mette link `file://` assoluti (prova del 05/11/2026 col suo
// account, dove toccandoli non succedeva niente), Claude scrive i percorsi relativi in codice inline, con la riga.

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

async function invia(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

const avviso = (page: Page, testo: string) => page.locator('.avviso').filter({ hasText: testo });
const palco = (page: Page) => page.getByRole('region', { name: 'Il risultato' });

test('Antigravity: i link file:// della risposta si aprono, ognuno dove va', async ({ page }) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { antigravity: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await invia(page, 'Scrivimi una relazione sui cani, con due immagini');
	const risposta = page.locator('#turni > li.turno').last();

	// i file della risposta: le immagini con la figurina letta davvero, gli altri nomi che dicono dove si aprono (D11);
	// quanti file, in «Che cosa ha fatto»
	await expect(risposta.locator('.dettaglio')).toContainText('4 file');
	// le immagini anche in miniatura, sotto la riga dei file (design system, `percorso-v1.2`, #foto-miniature)
	const miniature = risposta.getByRole('list', { name: 'Le immagini della risposta' });
	const cane = miniature.getByRole('button', { name: 'Miniatura: cane.png, si apre qui' });
	await expect(cane.locator('img')).toHaveAttribute('src', /^blob:/);
	await expect(
		miniature.getByRole('button', { name: 'Miniatura: gatto.png, si apre qui' })
	).toBeVisible();
	await expect(
		risposta.getByRole('button', {
			name: /^Disputatio_Canina\.docx( \+\d+)?, con il programma del computer$/
		})
	).toBeVisible();
	await expect(
		risposta.getByRole('button', { name: /^appunti\.md( \+\d+)?, si apre qui$/ })
	).toBeVisible();
	await foto(page, '01-antigravity-risposta');

	// il documento: col programma del computer, e un avviso lo dice
	await risposta.locator('.md a', { hasText: 'Disputatio_Canina.docx' }).click();
	await expect(avviso(page, 'Apro Disputatio_Canina.docx')).toBeVisible();
	await avvisiNonCopronoLaDomanda(page);
	await foto(page, '02-avviso-apro');
	expect((await chiamate(page, 'files_apri_fuori')).at(-1)?.args).toMatchObject({
		rel: 'Disputatio_Canina.docx'
	});

	// un'immagine: si guarda nella cartella del risultato
	await risposta.locator('.md a', { hasText: 'gatto.png' }).click();
	await expect(palco(page).getByRole('img', { name: 'gatto.png' })).toBeVisible();
	await expect(palco(page).getByText('320 × 200')).toBeVisible();
	await foto(page, '03-immagine-nel-codice');

	// un markdown: si legge nella cartella del risultato
	await risposta.locator('.md a', { hasText: 'appunti.md' }).click();
	await expect(palco(page).getByRole('heading', { name: 'Appunti' })).toBeVisible();

	// fuori dal progetto: non si apre, si dice perché, e il percorso si può copiare
	await risposta.locator('.md a', { hasText: 'modello.docx' }).click();
	const fuori = avviso(page, 'modello.docx è fuori dalla cartella del progetto');
	await expect(fuori).toBeVisible();
	await expect(fuori.getByRole('button', { name: 'Copia il percorso' })).toBeVisible();
	await avvisiNonCopronoLaDomanda(page);
	await foto(page, '04-avviso-fuori');
	expect(await chiamate(page, 'files_apri_fuori')).toHaveLength(1);

	// la miniatura riapre la sua immagine
	await cane.click();
	await expect(palco(page).getByRole('img', { name: 'cane.png' })).toBeVisible();
	expect(errori).toEqual([]);
});

test('Claude: i percorsi in codice inline sono link solo se il file c’è; la riga; i programmi non partono', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await invia(page, 'Scrivimi una relazione sui cani, con due immagini');
	const risposta = page.locator('#turni > li.turno').last();
	const testo = risposta.locator('.md');

	// diventano link i file che ci sono; `manca.txt` resta codice
	await expect(testo.locator('a.file', { hasText: 'appunti.md' })).toBeVisible();
	await expect(testo.locator('a.file', { hasText: 'rigenera.sh:3' })).toBeVisible();
	await expect(testo.locator('code', { hasText: 'manca.txt' })).toBeVisible();
	await expect(testo.locator('a', { hasText: 'manca.txt' })).toHaveCount(0);
	// l'aspetto del disegno (percorso-v1.3): i nomi di file nel testo come quelli della riga sotto, con dove si aprono nel
	// suggerimento; un indirizzo è un collegamento nell'accento
	const appunti = testo.locator('a.file-nome.file-nome--testo', { hasText: 'appunti.md' });
	await expect(appunti).toHaveAttribute('title', 'si apre qui');
	await expect(appunti.locator('b')).toHaveText('appunti.md');
	// il nome è un <b> col filetto puntinato del disegno, non un <code> (#401: la prova dell'app vera cercava il vecchio
	// markup); la stessa lettura la fa `e2e-tauri/specs/file-nelle-risposte.e2e.js` in WebKitGTK
	await expect(appunti.locator('code')).toHaveCount(0);
	expect(
		await appunti.locator('b').evaluate((b) => {
			const s = getComputedStyle(b);
			return { linea: s.textDecorationLine, stile: s.textDecorationStyle };
		})
	).toEqual({ linea: 'underline', stile: 'dotted' });
	await expect(testo.locator('a.collegamento', { hasText: 'sito della FCI' })).toBeVisible();

	// l'immagine scritta nella risposta si vede, letta dal progetto
	await expect(testo.locator('img[alt="Il cane"]')).toHaveAttribute('src', /^blob:/);

	// la riga: il file si apre lì, segnata e detta in testa
	await testo.locator('a.file', { hasText: 'rigenera.sh:3' }).click();
	await expect(palco(page).getByText('riga 3')).toBeVisible();
	await expect(palco(page).locator('.sorgente__riga--citata')).toContainText(
		'python3 disegna.py cane'
	);
	await foto(page, '05-claude-riga');

	// un programma: non parte; si può mostrare nella cartella
	await testo.locator('a.file', { hasText: 'installa.AppImage' }).click();
	const programma = avviso(page, 'installa.AppImage è un programma');
	await expect(programma).toBeVisible();
	await avvisiNonCopronoLaDomanda(page);
	await foto(page, '06-avviso-programma');
	await programma.getByRole('button', { name: 'Mostra nella cartella' }).click();
	expect((await chiamate(page, 'files_mostra_nella_cartella')).at(-1)?.args).toMatchObject({
		rel: 'installa.AppImage'
	});
	expect(await chiamate(page, 'files_apri_fuori')).toHaveLength(0);

	// le pillole dei file nominati (non cambiati): appunti.md e rigenera.sh, ognuno con la sua destinazione
	await expect(risposta.getByRole('button', { name: 'appunti.md, si apre qui' })).toBeVisible();
	await expect(
		risposta.getByRole('button', { name: 'rigenera.sh, riga 3, si apre qui' })
	).toBeVisible();
	await expect(
		risposta.getByRole('button', { name: 'installa.AppImage, nella cartella' })
	).toBeVisible();
	expect(errori).toEqual([]);
});
