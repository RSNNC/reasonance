import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer, type Computer } from '../personas/computer';
import { avvisiNonCopronoLeTestate, campo } from '../personas/percorsi';

// I minori degli avvisi sulla pagina vera (#436, `percorso-v1.8.35`): l'avviso fermo dell'archivio («Le chat non si salvano sul disco») ha la sua ×, nella casa al
// telefono è una riga della casa che non copre la tessera del progetto (punto 3), nel lavoro è corto (titolo, ×, «Vedi i dettagli»; la frase resta per il lettore di
// schermo) e non copre la testata della chat col testo grande (punto 5, M3); al tablet è largo come al computer (punto 8, M6); il tocco sulla × non apre la tastiera
// (I3). Si guardano i rettangoli, ai formati di `luoghi.spec.ts`. Foto in `screenshot-app-test/minori-436/foto/`.

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/minori-436/foto');
const CARTELLA = '/home/persona/progetti/ciclofficina';
const DISCO = 'Error: database or disk is full (SQLITE_FULL)';

async function apri(page: Page, extra: Partial<Computer> = {}): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		progettoAvviabile: 'npm run dev',
		apertaDa: { cartella: CARTELLA },
		archivioRotto: DISCO,
		...extra
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
}

const fermo = (page: Page) => page.locator('.avviso[data-fermo][data-errore]');
async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}
/** Rettangoli che contano, in pixel della pagina. */
const rettangoli = (page: Page) =>
	page.evaluate(() => {
		const r = (s: string) => {
			const e = document.querySelector(s);
			const q = e?.getBoundingClientRect();
			return q ? { x: q.left, y: q.top, r: q.right, b: q.bottom, w: q.width, h: q.height } : null;
		};
		const radice = getComputedStyle(document.documentElement);
		const fs = parseFloat(radice.fontSize);
		return {
			avviso: r('.avviso[data-fermo]'),
			testo: r('.avviso[data-fermo] .avviso__testo'),
			titolo: r('.avviso[data-fermo] .avviso__titolo'),
			tessera: r('[data-tessera-progetto]'),
			testataChat: r('.conversazione__testa'),
			campo: r('.conversazione__campo'),
			schedaLarghezza: parseFloat(radice.getPropertyValue('--scheda-larghezza')) * fs,
			passo: parseFloat(radice.getPropertyValue('--s-4')) * fs
		};
	});

test.describe('telefono (390×844, col tocco)', () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 3
	});

	test('nella casa col progetto l’avviso fermo è una riga in cima alla colonna, corta, con la ×: non copre la tessera; il tocco sulla × manda il fuoco alla tessera, senza anello', async ({
		page
	}) => {
		await apri(page);
		await expect(fermo(page)).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(900); // entra dopo che la casa gli ha fatto posto
		// la riga è la prima cosa della colonna della casa, non sta nella pila
		await expect(page.locator('#casa-inizio > .avviso[data-in-riga]')).toHaveCount(1);
		expect(
			await page.evaluate(() =>
				document.querySelector('#casa-inizio')!.firstElementChild!.matches('.avviso')
			)
		).toBe(true);
		await expect(page.locator('.avvisi .avviso')).toHaveCount(0);
		const m = await rettangoli(page);
		expect(m.avviso!.b, 'la riga sta sopra la tessera').toBeLessThanOrEqual(m.tessera!.y + 1);
		// la frase non si vede (la legge il lettore di schermo), il titolo e «Vedi i dettagli» sì
		expect(m.testo!.h, 'la frase è nascosta').toBeLessThanOrEqual(2);
		await expect(fermo(page).getByRole('button', { name: 'Vedi i dettagli' })).toBeVisible();
		await expect(fermo(page).locator('.avviso__testo')).toContainText('Riprovo automaticamente');
		// niente fascia vuota fra il titolo e il comando, né sotto il comando (giudizio 2, m-n1): il comando comincia subito dopo il titolo
		const spazi = await page.evaluate(() => {
			const a = document.querySelector('.avviso[data-fermo]')!.getBoundingClientRect();
			const t = document
				.querySelector('.avviso[data-fermo] .avviso__titolo')!
				.getBoundingClientRect();
			const c = document
				.querySelector('.avviso[data-fermo] .avviso__comandi button')!
				.getBoundingClientRect();
			return { fraTitoloEComando: c.top - t.bottom, sottoIlComando: a.bottom - c.bottom };
		});
		const passo = (await rettangoli(page)).passo;
		expect(spazi.fraTitoloEComando, 'fra il titolo e «Vedi i dettagli»').toBeLessThanOrEqual(
			passo / 2
		);
		expect(spazi.sottoIlComando, 'sotto il comando').toBeLessThanOrEqual(passo);
		await foto(page, 'riga-archivio-casa-390');
		// la × col tocco: la riga se ne va, il fuoco va alla tessera, senza anello (la tastiera del telefono non si apre)
		await fermo(page).getByRole('button', { name: "Chiudi l'avviso" }).tap();
		await expect(fermo(page)).toHaveCount(0);
		const fuoco = await page.evaluate(() => ({
			tessera: document.activeElement?.matches('[data-tessera-progetto]') ?? false,
			anello: document.activeElement?.matches(':focus-visible') ?? false,
			campo: document.activeElement?.id === 'domanda'
		}));
		expect(fuoco.campo, 'non nel campo: aprirebbe la tastiera').toBe(false);
		expect(fuoco.tessera, 'sulla tessera').toBe(true);
		expect(fuoco.anello, 'senza anello').toBe(false);
		// chiuso, non torna fino al prossimo avvio
		await page.waitForTimeout(2500);
		await expect(fermo(page)).toHaveCount(0);
	});

	test('giudizio 2, m-n1: col testo al 200% la riga corta non ha un vuoto sotto il comando né fra il titolo e il comando', async ({
		page
	}) => {
		await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
		await apri(page);
		await expect(fermo(page)).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(900);
		const spazi = await page.evaluate(() => {
			const a = document.querySelector('.avviso[data-fermo]')!.getBoundingClientRect();
			const t = document
				.querySelector('.avviso[data-fermo] .avviso__titolo')!
				.getBoundingClientRect();
			const c = document
				.querySelector('.avviso[data-fermo] .avviso__comandi button')!
				.getBoundingClientRect();
			const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
			return {
				fraTitoloEComando: c.top - t.bottom,
				sottoIlComando: a.bottom - c.bottom,
				passo: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s-4')) * fs
			};
		});
		expect(spazi.fraTitoloEComando, 'fra il titolo e «Vedi i dettagli»').toBeLessThanOrEqual(
			spazi.passo / 2
		);
		expect(spazi.sottoIlComando, 'sotto il comando').toBeLessThanOrEqual(spazi.passo);
		await foto(page, 'riga-archivio-casa-390-200');
	});

	test('nel lavoro l’avviso è corto e sta nella pila sotto la testata della chat: non copre «La pagina» né «Nuova chat»', async ({
		page
	}) => {
		await apri(page);
		await expect(fermo(page)).toBeVisible({ timeout: 10_000 });
		await campo(page).fill('Fammi una pagina di benvenuto');
		await campo(page).press('Enter');
		await expect(page.locator('#turni > li.turno').last()).toBeVisible();
		// passa dalla riga della casa alla pila, senza entrare di nuovo
		await expect(page.locator('.avvisi .avviso[data-fermo]')).toHaveCount(1);
		await expect(page.locator('#casa-inizio .avviso')).toHaveCount(0);
		expect(await avvisiNonCopronoLeTestate(page)).toEqual([]);
		const m = await rettangoli(page);
		expect(m.testo!.h, 'la frase è nascosta').toBeLessThanOrEqual(2);
		await expect(page.locator('.avvisi .avviso[data-fermo] .avviso__chiudi')).toBeVisible();
		await foto(page, 'archivio-lavoro-390');
	});

	for (const [nome, w, h] of [
		['390×844', 390, 844],
		['360×640', 360, 640]
	] as const)
		test(`M3: nel lavoro al 200% col foglio chiuso (${nome}) l’avviso non copre né la testata della chat né la cima del campo`, async ({
			page
		}) => {
			await page.setViewportSize({ width: w, height: h });
			await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
			await apri(page);
			await campo(page).fill('Fammi una pagina di benvenuto');
			await campo(page).press('Enter');
			await expect(page.locator('#turni > li.turno').last()).toBeVisible();
			await expect(page.locator('.avvisi .avviso[data-fermo]')).toBeVisible({ timeout: 10_000 });
			await page.waitForTimeout(1200);
			expect(await avvisiNonCopronoLeTestate(page), 'copre un comando della testata').toEqual([]);
			const m = await rettangoli(page);
			expect(m.avviso!.y, 'non esce sopra lo schermo').toBeGreaterThanOrEqual(-1);
			expect(m.avviso!.b, 'non copre la cima del campo').toBeLessThanOrEqual(m.campo!.y + 1);
			const testata = m.testataChat!;
			// la testata della chat, se è in vista, non è coperta: l'avviso sta sotto di lei o sopra il campo, e non la attraversa mai
			if (testata.b > 0 && testata.y < h)
				expect(
					m.avviso!.y >= testata.b - 1 || m.avviso!.b <= testata.y + 1,
					`l'avviso (${m.avviso!.y}-${m.avviso!.b}) attraversa la testata (${testata.y}-${testata.b})`
				).toBe(true);
			await foto(page, `m3-lavoro-200-${nome}`);
		});
});

test.describe('tablet (768×1024)', () => {
	test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true });

	test('M6: l’avviso è largo come al computer, non una fascia di tutto lo schermo, e sta a destra del suo posto', async ({
		page
	}) => {
		await apri(page);
		await expect(fermo(page)).toBeVisible({ timeout: 10_000 });
		await campo(page).fill('Fammi una pagina di benvenuto');
		await campo(page).press('Enter');
		await expect(page.locator('#turni > li.turno').last()).toBeVisible();
		await expect(page.locator('.avvisi .avviso[data-fermo]')).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(1200);
		const m = await rettangoli(page);
		expect(m.avviso!.w, 'largo quanto al computer').toBeLessThanOrEqual(m.schedaLarghezza + 1);
		expect(m.avviso!.w).toBeGreaterThan(m.schedaLarghezza / 2);
		// a destra: sta contro il bordo destro della sua colonna (un passo), non al centro
		expect(
			Math.abs(m.avviso!.r - (m.testataChat!.r - m.passo)),
			'contro il bordo destro della sua colonna, a un passo'
		).toBeLessThanOrEqual(1);
		await foto(page, 'm6-tablet-768');
	});
});

test.describe('computer (1440×900)', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('l’avviso dell’archivio ha la ×: la chiude, la tastiera ne riporta il fuoco nel campo, Esc non la chiude', async ({
		page
	}) => {
		await apri(page);
		await expect(fermo(page)).toBeVisible({ timeout: 10_000 });
		const x = fermo(page).getByRole('button', { name: "Chiudi l'avviso" });
		await expect(x).toBeVisible();
		// non è una riga della casa: al computer sta nella pila
		await expect(page.locator('#casa-inizio .avviso')).toHaveCount(0);
		await x.focus();
		await page.keyboard.press('Escape');
		await page.waitForTimeout(500);
		await expect(fermo(page)).toBeVisible();
		await page.keyboard.press('Enter');
		await expect(fermo(page)).toHaveCount(0);
		expect(
			await page.evaluate(() => document.activeElement?.id),
			'dal Tab il fuoco va nel campo, non sul corpo della pagina'
		).toBe('domanda');
	});
});
