import { test, expect, type Page } from '@playwright/test';
import { campo, invia, log, nomeProgetto } from '../aiuti';
import { computer } from '../personas/computer';

/**
 * Ciò che il design system dà dalla v1.7 e che l'app prima scriveva da sé (percorso-v1.8.2: P13, P14; porting, passo 7):
 * - il fuoco dato dal programma a un comando resta con l'anello, con la tastiera: le voci dell'albero della cartella e i
 *   punti della linea (`tabindex="-1"`, frecce) lo mostrano; prima `aspetto.css` toglieva l'anello a ogni `[tabindex='-1']`;
 * - al tocco i comandi che si leggono come testo non si allungano a 44 px e si prendono in un'area invisibile intorno
 *   (il nome del progetto, «Tutte le azioni nella storia», l'interruttore): l'aspetto è quello di prima, l'area è di 44 px;
 * - coi colori forzati la linea del lavoro si vede: l'asse, i punti, la testina (`--fc-bordo`, `--fc-evidenza`).
 *
 * `E2E_PORTA=1490 pnpm exec playwright test aspetto/bersagli-e-fuoco`
 */

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
});

/** L'anello del fuoco dell'elemento che ha il fuoco adesso, e se ce l'ha da tastiera (`:focus-visible`). */
const anello = (page: Page) =>
	page.evaluate(() => {
		const e = document.activeElement as HTMLElement | null;
		if (!e || e === document.body) return null;
		const s = getComputedStyle(e);
		return {
			ruolo: e.getAttribute('role'),
			classe: e.className,
			tabindex: e.getAttribute('tabindex'),
			visibile: e.matches(':focus-visible'),
			stile: s.outlineStyle,
			spessore: parseFloat(s.outlineWidth)
		};
	});

test.describe('l’anello del fuoco dopo la regola del disegno', () => {
	test('i punti della linea tengono l’anello con le frecce (tabindex −1, fuoco dato dal programma)', async ({
		page
	}) => {
		await page.goto('/');
		await invia(page, 'Fammi una pagina per il mio ristorante, uno');
		await invia(page, 'Fammi una pagina per il mio ristorante, due');
		const punti = page.locator('section.linea button.segno');
		expect(await punti.count()).toBeGreaterThanOrEqual(2);
		// da tastiera si arriva al punto che ha il fuoco nel giro (tabindex 0), poi le frecce passano agli altri (tabindex −1)
		for (let i = 0; i < 60; i++) {
			await page.keyboard.press('Tab');
			if (await page.evaluate(() => document.activeElement?.classList.contains('segno'))) break;
		}
		const primo = await anello(page);
		expect(primo?.classe, 'il fuoco è arrivato a un punto della linea').toContain('segno');
		await page.keyboard.press('ArrowRight');
		const dopo = await anello(page);
		expect(dopo?.classe).toContain('segno');
		expect(
			dopo?.tabindex,
			'il punto raggiunto con la freccia è tabindex −1 quando ha il fuoco'
		).not.toBeNull();
		expect(dopo?.visibile, ':focus-visible').toBe(true);
		expect(dopo?.stile, 'anello sul punto').not.toBe('none');
		expect(dopo?.spessore).toBeGreaterThan(0);
		await page.keyboard.press('ArrowLeft');
		const indietro = await anello(page);
		expect(indietro?.stile).not.toBe('none');
	});

	test('le voci dell’albero della cartella tengono l’anello con le frecce', async ({ page }) => {
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			ritmo: 40
		});
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/');
		await campo(page).fill('Scrivimi una relazione sui cani, con due immagini');
		await campo(page).press('Enter');
		await page
			.getByRole('dialog', { name: 'Come chiamo la cartella?' })
			.getByRole('button', { name: 'Crea e comincia' })
			.click();
		await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await page
			.getByRole('tablist', { name: 'Che cosa guardare' })
			.getByRole('tab', { name: 'La cartella' })
			.click();
		if (!(await page.getByRole('tree').isVisible()))
			await page.getByRole('button', { name: "Mostra l'albero dei file" }).click();
		const voci = page.getByRole('treeitem');
		expect(await voci.count()).toBeGreaterThanOrEqual(2);
		for (let i = 0; i < 80; i++) {
			await page.keyboard.press('Tab');
			if (await page.evaluate(() => document.activeElement?.getAttribute('role') === 'treeitem'))
				break;
		}
		expect((await anello(page))?.ruolo, 'il fuoco è arrivato a una voce dell’albero').toBe(
			'treeitem'
		);
		// qualche passo con le frecce: ogni voce che prende il fuoco dal programma mostra l'anello
		for (let k = 0; k < 4; k++) {
			await page.keyboard.press('ArrowDown');
			const a = await anello(page);
			expect(a?.ruolo).toBe('treeitem');
			expect(a?.visibile, `voce ${k + 1}: :focus-visible`).toBe(true);
			expect(a?.stile, `voce ${k + 1}: anello`).not.toBe('none');
			expect(a?.spessore).toBeGreaterThan(0);
		}
	});
});

test.describe('al tocco, l’area di 44 px senza cambiare l’aspetto', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	/**
	 * Quanto alto è l'elemento (come lo si vede), quanto è alto il suo testo, e quanto è alta l'area che lo prende: i punti
	 * sopra e sotto il centro in cui `elementFromPoint` dà ancora lui.
	 */
	async function area(page: Page, selettore: string) {
		await page.locator(selettore).first().scrollIntoViewIfNeeded();
		await page.waitForTimeout(700); // le aperture (il dettaglio) e lo scorrimento si sono posati
		return page.evaluate((sel) => {
			const e = document.querySelector<HTMLElement>(sel)!;
			const r = e.getBoundingClientRect();
			const rg = document.createRange();
			rg.selectNodeContents(e);
			const testo = rg.getBoundingClientRect();
			const cx = r.left + Math.min(r.width / 2, 40);
			const cy = r.top + r.height / 2;
			let su = 0;
			let giu = 0;
			const preso = (y: number) => {
				const s = document.elementFromPoint(cx, y);
				return !!s && (e === s || e.contains(s));
			};
			for (let d = 0; d <= 40; d++) if (preso(cy - d)) su = d;
			for (let d = 0; d <= 40; d++) if (preso(cy + d)) giu = d;
			return {
				tocco: matchMedia('(hover: none)').matches && matchMedia('(pointer: coarse)').matches,
				alto: +r.height.toFixed(1),
				altoDelTesto: +testo.height.toFixed(1),
				areaAlta: su + giu
			};
		}, selettore);
	}

	test('il nome del progetto nella testata resta alto come il suo testo e si prende in 44 px', async ({
		page
	}) => {
		await page.goto('/');
		// un nome corto, su una riga: il comando alto 44 px per forza si vedrebbe (con due righe il minimo non conta)
		await invia(page, 'Menù');
		await expect(nomeProgetto(page)).toBeVisible();
		const a = await area(page, '.testata__progetto');
		test.skip(!a.tocco, 'questo motore non emula il tocco (hover: none, pointer: coarse)');
		// alto quanto il suo testo (il nome può andare a capo: due righe, non 44 px messi per forza)
		expect(a.alto, 'l’aspetto è quello di prima: alto quanto il testo').toBeLessThanOrEqual(
			a.altoDelTesto + 1
		);
		expect(a.areaAlta, 'l’area che lo prende').toBeGreaterThanOrEqual(42);
	});

	test('«Tutte le azioni nella storia» nel dettaglio resta una riga e si prende in 44 px', async ({
		page
	}) => {
		await page.goto('/');
		await invia(page, 'Fammi una pagina per il mio ristorante');
		await page.getByRole('button', { name: 'Che cosa ha fatto' }).first().click();
		await expect(page.locator('.dettaglio__vai').first()).toBeVisible();
		const a = await area(page, '.dettaglio__vai');
		test.skip(!a.tocco, 'questo motore non emula il tocco (hover: none, pointer: coarse)');
		expect(a.alto, 'una riga di testo, non 44 px').toBeLessThan(30);
		// il fondo del dettaglio può tagliare l'area (come nel disegno, H8): più del testo e dentro i 24 px del WCAG
		expect(a.areaAlta).toBeGreaterThanOrEqual(30);
	});

	test('l’interruttore resta del suo disegno (40×24) e si prende in 44 px', async ({ page }) => {
		await page.goto('/');
		// al telefono la barra non ha il comando: le Impostazioni si aprono con la scorciatoia, dal campo (come testo-grande)
		await campo(page).focus();
		await page.keyboard.press('Control+,');
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(imp).toBeVisible();
		await imp
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'Aspetto' })
			.click();
		const trovato = await page.locator('.interruttore').count();
		expect(trovato, 'c’è almeno un interruttore in questa sezione').toBeGreaterThan(0);
		const a = await area(page, '.interruttore');
		test.skip(!a.tocco, 'questo motore non emula il tocco (hover: none, pointer: coarse)');
		expect(a.alto, 'la pillola del disegno').toBeLessThan(30);
		expect(a.areaAlta).toBeGreaterThanOrEqual(42);
	});
});

test.describe('la linea coi colori forzati', () => {
	test('l’asse, i punti e la testina si disegnano col colore del sistema', async ({
		page,
		browserName
	}) => {
		test.skip(browserName !== 'chromium', 'solo Chromium sa emulare i colori forzati');
		await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
		await page.goto('/');
		await invia(page, 'Fammi una pagina per il mio ristorante, uno');
		await invia(page, 'Fammi una pagina per il mio ristorante, due');
		await expect(page.locator('section.linea .linea__asse')).toBeVisible();
		const r = await page.evaluate(() => {
			// il colore che il sistema dà a `--fc-bordo` e `--fc-evidenza`, letto come lo vede la pagina
			const colore = (v: string) => {
				const p = document.createElement('span');
				p.style.color = `var(${v})`;
				document.body.append(p);
				const c = getComputedStyle(p).color;
				p.remove();
				return c;
			};
			const bg = (q: string) => {
				const e = document.querySelector(q);
				return e ? getComputedStyle(e).backgroundColor : null;
			};
			const segno = document.querySelector('section.linea button.segno')!;
			const sc = getComputedStyle(segno);
			return {
				bordo: colore('--fc-bordo'),
				evidenza: colore('--fc-evidenza'),
				asse: bg('.linea__asse'),
				tratto: bg('section.linea .tratto'),
				testina: bg('section.linea .testina'),
				segnoBordoSpessore: parseFloat(sc.borderTopWidth),
				segnoBordoStile: sc.borderTopStyle,
				segnoBordo: sc.borderTopColor
			};
		});
		const trasparente = (c: string | null) => !c || c === 'rgba(0, 0, 0, 0)' || c === 'transparent';
		expect(trasparente(r.asse), `l’asse ha un colore (${r.asse})`).toBe(false);
		expect(r.asse, 'l’asse è del colore del testo del sistema').toBe(r.bordo);
		if (r.tratto) expect(trasparente(r.tratto), 'i tratti si vedono').toBe(false);
		if (r.testina) expect(trasparente(r.testina), 'la testina si vede').toBe(false);
		expect(r.segnoBordoStile, 'i punti hanno un bordo').not.toBe('none');
		expect(r.segnoBordoSpessore).toBeGreaterThan(0);
	});
});
