import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer, type Computer } from '../personas/computer';
import { avvisiNonCopronoLeTestate, campo } from '../personas/percorsi';
import { colonna } from '../aiuti';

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

// Giudizio dell'app (B-app1): a 360×640 col testo al 200% la riga dell'archivio era alta 48 px di 222 (titolo e × tagliati, «Vedi i dettagli» fuori, scorreva dentro di
// sé) nella casa col progetto, nella cartella di documenti e nel passaggio al lavoro. La riga e la carta non si restringono mai: tutta l'altezza di cui hanno bisogno.
const DOCUMENTI = { 'lettera.docx': '', 'verbale.pdf': '' };
const MISURE_B_APP1 = [
	{ nome: '360x640-200', w: 360, h: 640, testo: 'double' },
	{ nome: '360x640-175', w: 360, h: 640, testo: 'xxlarge' },
	{ nome: '390x844-200', w: 390, h: 844, testo: 'double' },
	{ nome: '800x600-200', w: 800, h: 600, testo: 'double' }
] as const;

/** L'avviso fermo come lo vede la persona: la sua altezza contro ciò che contiene, e se titolo, × e comando stanno dentro. */
const intero = (page: Page) =>
	page.evaluate(() => {
		const a = document.querySelector<HTMLElement>('.avviso[data-fermo]');
		if (!a) return null;
		const r = a.getBoundingClientRect();
		const dentro = (el: Element | null) => {
			const q = el?.getBoundingClientRect();
			return !!q && q.top >= r.top - 1 && q.bottom <= r.bottom + 1 && q.height > 0;
		};
		return {
			alto: Math.round(r.height),
			contenuto: a.scrollHeight,
			schiacciato: a.clientHeight < a.scrollHeight - 1,
			titolo: dentro(a.querySelector('.avviso__titolo')),
			chiudi: dentro(a.querySelector('.avviso__chiudi')),
			comando: dentro(a.querySelector('.avviso__comandi button')),
			riga: a.hasAttribute('data-in-riga')
		};
	});

for (const mis of MISURE_B_APP1)
	for (const scena of ['progetto', 'documenti'] as const)
		test(`B-app1: la riga dell'archivio non si schiaccia (${scena}, ${mis.nome}, col tocco)`, async ({
			browser
		}) => {
			const contesto = await browser.newContext({
				viewport: { width: mis.w, height: mis.h },
				hasTouch: true,
				isMobile: true,
				deviceScaleFactor: 2,
				reducedMotion: 'reduce'
			});
			const page = await contesto.newPage();
			await page.addInitScript((m) => localStorage.setItem('reasonance-font-size', m), mis.testo);
			await apri(
				page,
				scena === 'documenti' ? { apertaDa: { cartella: CARTELLA, file: DOCUMENTI } } : {}
			);
			await expect(fermo(page)).toBeVisible({ timeout: 10_000 });
			await page.waitForTimeout(1200);
			const dopo = await intero(page);
			expect(dopo, `la riga di ${scena} a ${mis.nome}`).toMatchObject({
				riga: scena === 'progetto' || mis.w <= 800 ? true : false,
				schiacciato: false,
				titolo: true,
				chiudi: true,
				comando: true
			});
			await foto(page, `b-app1-${scena}-${mis.nome}`);
			await contesto.close();
		});

for (const mis of MISURE_B_APP1)
	test(`B-app1: passando dalla casa al lavoro la carta non si schiaccia mai, nemmeno per un fotogramma (${mis.nome})`, async ({
		browser
	}) => {
		const contesto = await browser.newContext({
			viewport: { width: mis.w, height: mis.h },
			hasTouch: true,
			isMobile: true,
			deviceScaleFactor: 2,
			reducedMotion: 'no-preference'
		});
		const page = await contesto.newPage();
		await page.addInitScript((m) => localStorage.setItem('reasonance-font-size', m), mis.testo);
		await apri(page);
		await expect(fermo(page)).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(1200);
		// a ogni fotogramma, dall'invio in poi: la carta, quando c'è e si vede, ha l'altezza di ciò che contiene. Non mentre «Ferma» sta nel campo (#396,
		// `percorso-v1.8.47`): a 360×640 al 200% la riga dei comandi va a capo e il campo è alto 104 px di più; la carta (222 px) non ci sta più sopra e scorre
		// dentro di sé, l'ultima regola del #441 («se nemmeno così ci sta»). Finito il turno il campo torna com'era e la carta con lui (qui sotto, a fine prova)
		await page.evaluate(() => {
			const w = window as unknown as { __schiacciata: string[]; __fine: boolean };
			w.__schiacciata = [];
			w.__fine = false;
			const t0 = performance.now();
			const f = (): void => {
				const a = document.querySelector<HTMLElement>('.avviso[data-fermo]');
				if (
					a &&
					!a.hasAttribute('data-in-arrivo') &&
					getComputedStyle(a).visibility !== 'hidden' &&
					!document.querySelector('.campo__ferma')
				) {
					const op = +getComputedStyle(a).opacity;
					if (op > 0.05 && a.clientHeight < a.scrollHeight - 1)
						w.__schiacciata.push(
							`${Math.round(performance.now() - t0)} ms: alta ${a.clientHeight} di ${a.scrollHeight}`
						);
				}
				if (!w.__fine) requestAnimationFrame(f);
			};
			requestAnimationFrame(f);
		});
		await campo(page).fill('Fammi una pagina di benvenuto');
		await campo(page).press('Enter');
		await expect(page.locator('#turni > li.turno').last()).toBeVisible();
		await expect(page.locator('.avvisi .avviso[data-fermo]')).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(2500);
		const schiacciata = await page.evaluate(() => {
			const w = window as unknown as { __schiacciata: string[]; __fine: boolean };
			w.__fine = true;
			return w.__schiacciata;
		});
		expect(schiacciata, 'fotogrammi con la carta schiacciata').toEqual([]);
		const m = await rettangoli(page);
		// alla fine: tutta, e non sul campo
		expect((await intero(page))!.schiacciato).toBe(false);
		expect(m.avviso!.b, 'non copre la cima del campo').toBeLessThanOrEqual(m.campo!.y + 1);
		expect(m.avviso!.y, 'non esce sopra la finestra').toBeGreaterThanOrEqual(-1);
		await foto(page, `b-app1-lavoro-${mis.nome}`);
		await contesto.close();
	});

test('I-app1: chiuso l’avviso dell’archivio, «Progetti e chat» lo ricorda, e la riga se ne va quando il disco torna', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await apri(page);
	await expect(fermo(page)).toBeVisible({ timeout: 10_000 });
	// l'elenco lo dice anche con l'avviso in vista (il disegno: la riga c'è finché l'archivio non salva)
	await colonna(page);
	const riga = page.locator('.elenco .elenco__archivio');
	await expect(riga).toBeVisible();
	await expect(riga).toContainText('Le chat non si salvano sul disco.');
	await expect(riga).toContainText('Riprovo automaticamente');
	expect(await riga.getAttribute('role')).toBe('alert');
	await page.keyboard.press('Escape');
	await expect(page.locator('.elenco')).toHaveCount(0);
	// chiuso l'avviso con la ×, non torna: ma la cosa resta detta nell'elenco
	await fermo(page).getByRole('button', { name: "Chiudi l'avviso" }).click();
	await expect(fermo(page)).toHaveCount(0);
	await page.waitForTimeout(2500);
	await expect(fermo(page)).toHaveCount(0);
	await colonna(page);
	await expect(riga).toBeVisible();
	await foto(page, 'i-app1-elenco-1440');
	// il disco torna: la riga se ne va da sola
	await page.evaluate(() => {
		(window as unknown as Record<string, unknown>).__archivioRotto = false;
	});
	await expect(riga).toHaveCount(0, { timeout: 40_000 });
});
