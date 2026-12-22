import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer, type Computer } from '../personas/computer';
import { campo } from '../personas/percorsi';

// I movimenti toccati da #441 registrati in un video, da misurare con `movimento-visibile.mjs` accanto a quelli di prima (la 2.2.6, `af6280a`):
//  - l'arrivo della casa a 360×640 col tocco, senza e con l'avviso (B1: i progetti non lampeggiano sotto il campo che entra);
//  - la riga dell'avviso che entra e si chiude nella casa a 360×640 (i progetti scendono sotto il campo e tornano) e a 390×844 nella cartella di documenti;
//  - l'avviso fermo nel lavoro a 1440×900 al 200% (punto 7): prima la chat sale e poi la carta entra, alla chiusura la carta esce e il posto si richiude.
// Non è una prova che passa o cade: scrive i video in `screenshot-app-test/testo-grande-441/mv/<sigla>/` ed è spenta se non si chiede
// (`E2E_MOVIMENTO_441=<sigla>`):
//   E2E_MOVIMENTO_441=dopo E2E_SVILUPPO=1 E2E_PORTA=1860 pnpm exec playwright test e2e/aspetto/movimento-441.spec.ts --project=movimento-pieno
const SIGLA = process.env.E2E_MOVIMENTO_441 ?? '';
const USCITA = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/testo-grande-441/mv',
	SIGLA || 'nessuna'
);
const CARTELLA = '/home/persona/progetti/ciclofficina';
const DISCO = 'Error: database or disk is full (SQLITE_FULL)';

test.skip(!SIGLA, 'si accende con E2E_MOVIMENTO_441=<sigla>');

async function apri(page: Page, extra: Partial<Computer>, misura = ''): Promise<void> {
	await page.addInitScript((m) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		if (m) localStorage.setItem('reasonance-font-size', m);
	}, misura);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		...extra
	});
	await page.goto('/');
	await campo(page).waitFor({ timeout: 20_000 });
}

const TELEFONO = (w: number, h: number) => ({
	viewport: { width: w, height: h },
	hasTouch: true,
	isMobile: true,
	reducedMotion: 'no-preference' as const,
	recordVideo: { dir: USCITA, size: { width: w, height: h } }
});

/** Un video per prova: lo si salva col suo nome quando il contesto si chiude. */
async function chiudi(page: Page, nome: string): Promise<void> {
	const v = page.video();
	await page.context().close();
	await v?.saveAs(resolve(USCITA, `${nome}.webm`));
}

test('l’arrivo della casa a 360×640 col tocco, senza l’avviso', async ({ browser }) => {
	mkdirSync(USCITA, { recursive: true });
	const page = await (await browser.newContext(TELEFONO(360, 640))).newPage();
	await apri(page, {});
	await page.waitForTimeout(3000);
	await chiudi(page, 'casa-360-arrivo');
});

test('l’arrivo della casa a 360×640 col tocco, con l’avviso: entra la riga, i progetti scendono sotto il campo; poi la × la chiude e tornano', async ({
	browser
}) => {
	mkdirSync(USCITA, { recursive: true });
	const page = await (await browser.newContext(TELEFONO(360, 640))).newPage();
	await apri(page, { archivioRotto: DISCO });
	await page.locator('.avviso[data-fermo]').waitFor({ timeout: 10_000 });
	await page.waitForTimeout(2200);
	await page.getByRole('button', { name: "Chiudi l'avviso" }).tap();
	await page.waitForTimeout(2200);
	await chiudi(page, 'casa-archivio-360');
});

test('la cartella di documenti a 390×844 con l’avviso: la riga entra, poi si chiude', async ({
	browser
}) => {
	mkdirSync(USCITA, { recursive: true });
	const page = await (await browser.newContext(TELEFONO(390, 844))).newPage();
	await apri(page, {
		apertaDa: {
			cartella: CARTELLA,
			file: { 'lettera.docx': '', 'preventivo.pdf': '', 'verbale.pdf': '' }
		},
		archivioRotto: DISCO
	});
	await page.locator('.avviso[data-fermo]').waitFor({ timeout: 10_000 });
	await page.waitForTimeout(2200);
	await page.getByRole('button', { name: "Chiudi l'avviso" }).tap();
	await page.waitForTimeout(2200);
	await chiudi(page, 'documenti-archivio-390');
});

test('nel lavoro a 1440×900 al 200% l’avviso fermo arriva e si chiude (punto 7): prima la chat fa posto, poi entra la carta', async ({
	browser
}) => {
	mkdirSync(USCITA, { recursive: true });
	const contesto = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		reducedMotion: 'no-preference',
		recordVideo: { dir: USCITA, size: { width: 1440, height: 900 } }
	});
	const page = await contesto.newPage();
	// il disco è buono finché non si dice (`window.__archivioRotto`): l'avviso arriva nel lavoro, non nella casa
	await page.addInitScript(() => {
		(window as unknown as { __archivioRotto: boolean }).__archivioRotto = false;
	});
	await apri(
		page,
		{ progettoAvviabile: 'npm run dev', apertaDa: { cartella: CARTELLA }, archivioRotto: DISCO },
		'double'
	);
	await campo(page).fill('Scrivimi una relazione sui cani, con due immagini');
	await campo(page).press('Enter');
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 15_000 }
	);
	await page.waitForTimeout(1500);
	// il disco si rompe: il prossimo salvataggio dà l'errore e l'avviso fermo arriva sopra il campo
	await page.evaluate(() => {
		(window as unknown as { __archivioRotto: boolean }).__archivioRotto = true;
	});
	await campo(page).fill('Grazie, va bene così');
	await campo(page).press('Enter');
	await page.locator('.avviso[data-fermo]').waitFor({ timeout: 15_000 });
	await page.waitForTimeout(2500);
	await page.getByRole('button', { name: "Chiudi l'avviso" }).click();
	await page.waitForTimeout(2200);
	await chiudi(page, 'lavoro-1440-200-avviso');
});

test('scorrendo nel lavoro a 1440×900 al 200% con l’avviso fermo la carta resta dov’è e cambia lato a scorrimento finito, sfumando (giudizio dell’app, m-app2)', async ({
	browser
}) => {
	mkdirSync(USCITA, { recursive: true });
	const contesto = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		reducedMotion: 'no-preference',
		recordVideo: { dir: USCITA, size: { width: 1440, height: 900 } }
	});
	const page = await contesto.newPage();
	await apri(
		page,
		{ progettoAvviabile: 'npm run dev', apertaDa: { cartella: CARTELLA }, archivioRotto: DISCO },
		'double'
	);
	await page.locator('.avviso[data-fermo]').waitFor({ timeout: 10_000 });
	await page.waitForTimeout(1500);
	await campo(page).fill('Fammi una pagina di benvenuto');
	await campo(page).press('Enter');
	await expect(page.locator('#turni > li.turno').last()).toBeVisible({ timeout: 15_000 });
	await page.waitForTimeout(3500);
	await page.mouse.move(400, 400);
	for (let i = 0; i < 6; i++) {
		await page.mouse.wheel(0, -60);
		await page.waitForTimeout(120);
	}
	await page.waitForTimeout(1800);
	for (let i = 0; i < 12; i++) {
		await page.mouse.wheel(0, 60);
		await page.waitForTimeout(120);
	}
	await page.waitForTimeout(1800);
	await chiudi(page, 'scorre-pila-1440-200');
});
