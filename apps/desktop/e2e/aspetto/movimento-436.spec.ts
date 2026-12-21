import { test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer } from '../personas/computer';
import { campo } from '../personas/percorsi';

// I movimenti degli avvisi (#436) registrati in un video, da misurare con `movimento-visibile.mjs` accanto a quelli di prima: la pila con un avviso che arriva
// (m3: prima scende quella che c'era, poi entra il nuovo), la stessa con meno movimento (la pila non scivola), la riga dell'archivio che entra nella casa al telefono.
// Non è una prova che passa o cade: scrive i video in `screenshot-app-test/minori-436/mv/<sigla>/` ed è spenta se non si chiede (`E2E_MOVIMENTO_436=<sigla>`).
//   E2E_MOVIMENTO_436=dopo E2E_SVILUPPO=1 E2E_PORTA=1800 pnpm exec playwright test e2e/aspetto/movimento-436.spec.ts --project=movimento-pieno
const SIGLA = process.env.E2E_MOVIMENTO_436 ?? '';
const USCITA = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/minori-436/mv',
	SIGLA || 'nessuna'
);
const CARTELLA = '/home/persona/progetti/ciclofficina';

test.skip(!SIGLA, 'si accende con E2E_MOVIMENTO_436=<sigla>');

async function apri(page: Page): Promise<void> {
	// meno movimento è quello del contesto (`prefers-reduced-motion`), come lo chiede il sistema
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		progettoAvviabile: 'npm run dev',
		apertaDa: { cartella: CARTELLA },
		archivioRotto: 'Error: database or disk is full (SQLITE_FULL)'
	});
	await page.goto('/');
	await campo(page).waitFor({ timeout: 20_000 });
}

for (const ridotto of [false, true])
	test(`la pila: un avviso arriva mentre ne c'è già uno (${ridotto ? 'meno movimento' : 'movimento pieno'})`, async ({
		browser
	}) => {
		mkdirSync(USCITA, { recursive: true });
		const contesto = await browser.newContext({
			viewport: { width: 1440, height: 900 },
			reducedMotion: ridotto ? 'reduce' : 'no-preference',
			recordVideo: { dir: USCITA, size: { width: 1440, height: 900 } }
		});
		const page = await contesto.newPage();
		await apri(page);
		await page.locator('.avviso[data-fermo]').waitFor({ timeout: 10_000 });
		await page.waitForTimeout(1500);
		// «Apri nel browser» dal «…» della pagina: arriva il secondo avviso
		await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
		await page
			.getByRole('dialog', { name: 'Altro sulla pagina' })
			.getByRole('button', { name: /Apri nel browser/ })
			.click();
		await page
			.locator('.avviso')
			.filter({ hasText: 'Ho chiesto al browser' })
			.waitFor({ timeout: 10_000 });
		await page.waitForTimeout(2500);
		const v = page.video();
		await contesto.close();
		await v?.saveAs(resolve(USCITA, `pila-${ridotto ? 'ridotto' : 'pieno'}.webm`));
	});

test('la riga dell’archivio entra nella casa al telefono (390×844, col tocco)', async ({
	browser
}) => {
	test.skip(!!process.env.E2E_SENZA_RIGA, 'la riga della casa non c’era');
	mkdirSync(USCITA, { recursive: true });
	const contesto = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		reducedMotion: 'no-preference',
		recordVideo: { dir: USCITA, size: { width: 390, height: 844 } }
	});
	const page = await contesto.newPage();
	await apri(page);
	await page.locator('.avviso[data-fermo]').waitFor({ timeout: 10_000 });
	await page.waitForTimeout(3000);
	const v = page.video();
	await contesto.close();
	await v?.saveAs(resolve(USCITA, 'riga-390.webm'));
});
