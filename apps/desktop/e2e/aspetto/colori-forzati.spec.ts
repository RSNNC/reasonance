import { test, expect, type Page } from '@playwright/test';
import { colonna, impostazioni } from '../aiuti';
import { computer } from '../personas/computer';
import { campo, conversazione, erroriDellaPagina } from '../personas/percorsi';

/**
 * Ciò che `percorso-v1.8.11` ha portato con i soli fogli (revisione estetica del 07/12/2026, B1, B2, B6 e B8 del porto), guardato
 * sull'app vera, nel suo DOM e non nel disegno: i selettori dei fogli nuovi devono trovare i pezzi dell'app.
 *
 * B1 · colori forzati (chi usa uno schema ad alto contrasto del sistema; d10, bloccante). Il sistema toglie fondi e ombre: la voce
 *      scelta, la sezione aperta, la scheda aperta del risultato, il comando acceso, il file aperto
 *      nell'albero e la chat aperta nell'elenco si riempiono del colore d'evidenza (`Highlight`, testo `HighlightText`); l'interruttore
 *      si dice con la forma (pallino a sinistra o a destra, pieno o vuoto); i suggerimenti, le figurine dei progetti e la riga del
 *      ritorno hanno un bordo vero.
 * B2 · di notte la voce scelta di un gruppo ha un filetto chiaro (≥ 3:1 sul fondo del gruppo), anche con «Più contrasto» (d11).
 * B8 · di notte la finestra dice al sistema che è scura (`color-scheme: dark`): le barre di scorrimento e i controlli sono scuri (d9).
 * B6 · a testo grande dare il fuoco al campo non fa scorrere la Casa se il campo è già in vista (a G2-6).
 *
 * `E2E_PORTA=<porta> pnpm exec playwright test aspetto/colori-forzati --workers=1`
 */

type Tema = 'notte' | 'giorno';
const TEMI: Tema[] = ['notte', 'giorno'];

async function apri(page: Page, tema: Tema, forzati: boolean, piuContrasto = false) {
	const errori = erroriDellaPagina(page);
	await page.emulateMedia({
		colorScheme: tema === 'notte' ? 'dark' : 'light',
		forcedColors: forzati ? 'active' : 'none',
		reducedMotion: 'reduce'
	});
	await page.addInitScript(
		([t, piu]) => {
			localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
			if (piu) localStorage.setItem('reasonance-contrast', 'more');
		},
		[tema, piuContrasto] as const
	);
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	return errori;
}

async function chiedi(page: Page, testo: string) {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

/** I colori di sistema come li rende il browser adesso (con i colori forzati sono quelli della palette del sistema). */
const sistema = (page: Page) =>
	page.evaluate(() => {
		const sonda = document.createElement('div');
		document.body.append(sonda);
		const leggi = (c: string) => {
			sonda.style.backgroundColor = c;
			return getComputedStyle(sonda).backgroundColor;
		};
		const r = {
			evidenza: leggi('Highlight'),
			testoEvidenza: ((): string => {
				sonda.style.color = 'HighlightText';
				return getComputedStyle(sonda).color;
			})(),
			fondo: leggi('Canvas'),
			testo: ((): string => {
				sonda.style.color = 'CanvasText';
				return getComputedStyle(sonda).color;
			})()
		};
		sonda.remove();
		return r;
	});

/** Le transizioni in corso (il fondo che passa al colore nuovo) hanno finito: si legge lo stato posato, non un fotogramma. */
const assestato = (page: Page) =>
	page.evaluate(() =>
		Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))
	);

/** Gli stili che contano per riconoscere uno stato, di ogni elemento che il selettore trova. */
const stili = async (page: Page, selettore: string) => {
	await assestato(page);
	return page.locator(selettore).evaluateAll((els) =>
		els.map((el) => {
			const cs = getComputedStyle(el);
			return {
				testo: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40),
				sfondo: cs.backgroundColor,
				colore: cs.color,
				bordoLarghezza: parseFloat(cs.borderTopWidth),
				bordoColore: cs.borderTopColor,
				sottolineato: cs.textDecorationLine.includes('underline')
			};
		})
	);
};

/** Il pezzo scelto è pieno del colore d'evidenza col suo testo, e ciò che non è scelto no. */
async function pienoSoloSeScelto(page: Page, scelto: string, nonScelto: string, nome: string) {
	const c = await sistema(page);
	const a = await stili(page, scelto);
	expect(a.length, `${nome}: nessun pezzo scelto trovato (${scelto})`).toBeGreaterThan(0);
	for (const e of a) {
		expect(e.sfondo, `${nome}: «${e.testo}» è pieno del colore d'evidenza`).toBe(c.evidenza);
		expect(e.colore, `${nome}: «${e.testo}» ha il testo del colore d'evidenza`).toBe(
			c.testoEvidenza
		);
	}
	for (const e of await stili(page, nonScelto))
		expect(e.sfondo, `${nome}: «${e.testo}» non è pieno, non è scelto`).not.toBe(c.evidenza);
}

/** Ha un bordo vero, di colore del testo del sistema. */
async function haUnBordo(page: Page, selettore: string, nome: string) {
	const c = await sistema(page);
	const a = await stili(page, selettore);
	expect(a.length, `${nome}: nessun pezzo trovato (${selettore})`).toBeGreaterThan(0);
	for (const e of a) {
		expect(e.bordoLarghezza, `${nome}: «${e.testo}» ha un bordo`).toBeGreaterThanOrEqual(1);
		expect(
			e.bordoColore,
			`${nome}: il bordo di «${e.testo}» è il colore del testo del sistema`
		).toBe(c.testo);
	}
}

for (const tema of TEMI)
	test.describe(`colori forzati, ${tema}`, () => {
		test.use({ viewport: { width: 1440, height: 900 } });

		test('la Casa: i suggerimenti e «Apri una cartella» hanno un bordo vero (a G2-4)', async ({
			page
		}) => {
			const errori = await apri(page, tema, true);
			await haUnBordo(page, '.casa .esempio, .esempio', 'suggerimenti');
			await haUnBordo(page, '.tessera__figura--apri', '«Apri una cartella»');
			expect(errori).toEqual([]);
		});

		test('le Impostazioni: voce scelta, interruttori, sezione aperta (d10)', async ({ page }) => {
			await apri(page, tema, true);
			const c = await sistema(page);
			await impostazioni(page, 'Aspetto');
			// la sezione aperta si riempie; le altre no
			await pienoSoloSeScelto(
				page,
				'.impostazioni__sezioni button[aria-current="true"]',
				'.impostazioni__sezioni button:not([aria-current="true"])',
				'sezione aperta'
			);
			// la voce scelta di ogni gruppo (il tema, la misura del testo…) si riempie; il gruppo ha il suo contorno
			await pienoSoloSeScelto(
				page,
				'.imp-pannello:not([hidden]) .segmenti > button[aria-checked="true"], .impostazioni__corpo .segmenti > button[aria-checked="true"]',
				'.impostazioni__corpo .segmenti > button[aria-checked="false"]',
				'voce scelta del gruppo'
			);
			await haUnBordo(page, '.impostazioni__corpo .segmenti', 'il gruppo');
			// gli interruttori (in «Voce e lettura» ce n'è di accesi e di spenti): pieni se accesi, vuoti se spenti, e il pallino cambia lato
			// (la forma, non il solo colore)
			await page
				.getByRole('navigation', { name: 'Sezioni' })
				.getByRole('button', { name: 'Voce e lettura' })
				.click();
			await assestato(page);
			const interruttori = await page
				.locator('.impostazioni__corpo .interruttore')
				.evaluateAll((els) =>
					els.map((el) => {
						const cs = getComputedStyle(el);
						const dopo = getComputedStyle(el, '::after');
						const r = el.getBoundingClientRect();
						return {
							acceso: el.getAttribute('aria-checked') === 'true',
							sfondo: cs.backgroundColor,
							pallino: `${dopo.transform}|${dopo.translate}|${dopo.insetInlineStart}|${dopo.left}`,
							larghezza: r.width
						};
					})
				);
			const accesi = interruttori.filter((i) => i.acceso);
			const spenti = interruttori.filter((i) => !i.acceso);
			expect(accesi.length, 'serve un interruttore acceso').toBeGreaterThan(0);
			expect(spenti.length, 'serve un interruttore spento').toBeGreaterThan(0);
			for (const i of accesi) expect(i.sfondo, 'acceso: pieno').toBe(c.evidenza);
			for (const i of spenti) expect(i.sfondo, 'spento: vuoto').not.toBe(c.evidenza);
			expect(
				new Set(accesi.map((i) => i.pallino)).size === 1 &&
					new Set(spenti.map((i) => i.pallino)).size === 1 &&
					accesi[0]!.pallino !== spenti[0]!.pallino,
				`il pallino sta da un lato da acceso e dall'altro da spento: ${accesi[0]!.pallino} contro ${spenti[0]!.pallino}`
			).toBe(true);
			// il pacchetto voce non ha più la scheda scelta (08/12/2026: un pacchetto solo, nessuna qualità da scegliere)
			await expect(page.locator('.pacchetto__scelta')).toHaveCount(0);
		});

		test('il lavoro: scheda aperta del risultato, file aperto, chat aperta, riga del ritorno (d10, c P6)', async ({
			page
		}) => {
			await apri(page, tema, true);
			await chiedi(page, 'Fammi una pagina per il mio ristorante');
			await chiedi(page, 'Fai tutto rosso');
			const c = await sistema(page);
			// la scheda aperta del risultato: sottolineata, le altre no
			const viste = await stili(page, '.viste__vista');
			expect(viste.filter((v) => v.sottolineato).length, 'una sola scheda sottolineata').toBe(1);
			// il file aperto nell'albero si riempie
			await page.locator('#palco').getByRole('tab', { name: 'La cartella' }).click();
			await page
				.locator('#vista-cartella .albero__voce', { hasText: 'index.html' })
				.first()
				.click();
			await pienoSoloSeScelto(
				page,
				'.albero__voce[aria-current="true"]',
				'.albero__voce:not([aria-current="true"])',
				'file aperto'
			);
			// la chat aperta nell'elenco si riempie
			await colonna(page);
			await pienoSoloSeScelto(
				page,
				'.elenco__chat[aria-current="true"]',
				'.elenco__chat:not([aria-current="true"])',
				'chat aperta'
			);
			await page.keyboard.press('Escape');
			// il ritorno: la riga ha un bordo vero
			const risposte = conversazione(page).locator('li.turno[data-risposta]');
			await risposte.nth(1).hover();
			await risposte
				.nth(1)
				.getByRole('button', { name: 'Torna a prima di questa risposta' })
				.click();
			await page
				.locator('#scheda[data-aperta]')
				.getByRole('button', { name: /^Sì, torna alle \d\d:\d\d$/ })
				.click();
			await expect(page.locator('.evento-riga[data-ritorno-di]')).toBeVisible();
			await haUnBordo(page, '.evento-riga:not(.evento-riga--modello)', 'riga del ritorno');
			expect(c.evidenza).not.toBe(c.fondo);
		});

		test('senza colori forzati non cambia niente: la voce scelta non è un riquadro pieno del sistema', async ({
			page
		}) => {
			await apri(page, tema, false);
			const c = await sistema(page);
			await impostazioni(page, 'Aspetto');
			for (const e of await stili(
				page,
				'.impostazioni__corpo .segmenti > button[aria-checked="true"]'
			))
				expect(e.sfondo, 'senza colori forzati la voce scelta tiene i colori del disegno').not.toBe(
					c.evidenza
				);
		});
	});

// ---------------------------------------------------------------------------------------------------------------------------------

/** Luminanza relativa e rapporto di contrasto (WCAG 2) di due colori `rgb(…)` / `rgba(…)`. */
const luce = (rgb: string) => {
	const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
		const x = Number(v) / 255;
		return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrasto = (a: string, b: string) => {
	const [x, y] = [luce(a), luce(b)].sort((p, q) => q - p) as [number, number];
	return (x + 0.05) / (y + 0.05);
};

test.describe('di notte la voce scelta si stacca dal fondo del gruppo (d11)', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	for (const piu of [false, true])
		test(`il filetto sta a 3:1 o più sul fondo del gruppo${piu ? ', con «Più contrasto»' : ''}`, async ({
			page
		}) => {
			await apri(page, 'notte', false, piu);
			if (piu) await expect(page.locator('html')).toHaveAttribute('data-contrasto', 'alto');
			await impostazioni(page, 'Aspetto');
			const m = await page.evaluate(() => {
				const scelta = document.querySelector<HTMLElement>(
					'.impostazioni__corpo .segmenti > button[aria-checked="true"]'
				)!;
				const gruppo = scelta.closest<HTMLElement>('.segmenti')!;
				const cs = getComputedStyle(scelta);
				const filetto = getComputedStyle(document.documentElement)
					.getPropertyValue('--segmento-scelto-filetto')
					.trim();
				// il colore che il filetto rende: lo si legge dal token, risolto
				const sonda = document.createElement('i');
				sonda.style.color = filetto;
				document.body.append(sonda);
				const colore = getComputedStyle(sonda).color;
				sonda.remove();
				return {
					ombra: cs.boxShadow,
					filetto: colore,
					fondoGruppo: getComputedStyle(gruppo).backgroundColor
				};
			});
			// il filetto di 1 px fa parte dell'ombra della voce scelta
			expect(m.ombra, 'la voce scelta ha il filetto').toContain(m.filetto);
			const c = contrasto(m.filetto, m.fondoGruppo);
			expect(
				c,
				`filetto ${m.filetto} sul fondo del gruppo ${m.fondoGruppo}: ${c.toFixed(2)}:1`
			).toBeGreaterThanOrEqual(3);
		});

	test('di giorno il filetto è trasparente: la carta bianca sul grigio si vedeva già', async ({
		page
	}) => {
		await apri(page, 'giorno', false);
		const f = await page.evaluate(() =>
			getComputedStyle(document.documentElement)
				.getPropertyValue('--segmento-scelto-filetto')
				.trim()
		);
		expect(f).toBe('transparent');
	});
});

test.describe('di notte la finestra è scura anche per il sistema (d9)', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('`color-scheme` dice dark di notte (scelta e computer scuro) e light di giorno', async ({
		page
	}) => {
		await apri(page, 'notte', false);
		expect(
			await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
			'notte scelta'
		).toBe('dark');
		await impostazioni(page, 'Aspetto');
		// la finestra delle Impostazioni (che non ha una barra sua) eredita: la sua guida di scorrimento è scura
		expect(
			await page.evaluate(
				() => getComputedStyle(document.querySelector('.impostazioni__corpo')!).colorScheme
			),
			'il corpo delle Impostazioni'
		).toBe('dark');
	});

	test('con «Come il computer» e il computer scuro: dark; con il computer chiaro: light', async ({
		page
	}) => {
		// chiaro è il modo di serie: il disegno non scrive `color-scheme: light`, e `normal` rende chiaro
		for (const [schema, atteso] of [
			['dark', 'dark'],
			['light', 'normal']
		] as const) {
			const p = await page.context().newPage();
			await p.emulateMedia({ colorScheme: schema, reducedMotion: 'reduce' });
			await p.addInitScript(() => {
				localStorage.setItem('reasonance.benvenuto', 'si');
				localStorage.removeItem('reasonance-theme');
			});
			await computer(p, { cli: { claude: { installata: true, collegata: true } } });
			await p.goto('/');
			await expect(campo(p)).toBeVisible({ timeout: 20_000 });
			expect(
				await p.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
				`il computer è ${schema}`
			).toBe(atteso);
			await p.close();
		}
	});

	test('con «Giorno» scelto e il computer scuro: light (la scelta vince)', async ({ page }) => {
		await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
		await page.addInitScript(() => {
			localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-theme', 'light');
		});
		await computer(page, { cli: { claude: { installata: true, collegata: true } } });
		await page.goto('/');
		await expect(campo(page)).toBeVisible({ timeout: 20_000 });
		expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe(
			'light'
		);
	});
});

// ---------------------------------------------------------------------------------------------------------------------------------

test.describe('al 200% dare il fuoco al campo non fa scorrere la Casa (a G2-6)', () => {
	for (const v of [
		{ nome: '1366×768', width: 1366, height: 768, tocco: false },
		{ nome: '390×844 al telefono', width: 390, height: 844, tocco: true }
	])
		test(`${v.nome}: il saluto resta in vista, il corpo non scorre`, async ({ browser }) => {
			const ctx = await browser.newContext({
				viewport: { width: v.width, height: v.height },
				hasTouch: v.tocco,
				isMobile: v.tocco,
				reducedMotion: 'reduce'
			});
			const page = await ctx.newPage();
			await page.addInitScript(() => {
				localStorage.setItem('reasonance.benvenuto', 'si');
				localStorage.setItem('reasonance-font-size', 'double');
			});
			await computer(page, { cli: { claude: { installata: true, collegata: true } } });
			await page.goto('/');
			await expect(campo(page)).toBeVisible({ timeout: 20_000 });
			// il fuoco può essere già nel campo (P12): lo si toglie, e lo si dà di nuovo come fa Ctrl N, un esempio o il Tab
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await page.waitForTimeout(300);
			const prima = await page.evaluate(() => {
				const c = document.querySelector('.app__corpo')!;
				return {
					su: c.scrollTop,
					saluto: document.querySelector('.casa__saluto')?.getBoundingClientRect().top ?? 0
				};
			});
			await campo(page).focus();
			await page.waitForTimeout(400);
			const dopo = await page.evaluate(() => {
				const c = document.querySelector('.app__corpo')!;
				return {
					su: c.scrollTop,
					saluto: document.querySelector('.casa__saluto')?.getBoundingClientRect().top ?? 0
				};
			});
			expect(dopo.su - prima.su, 'quanto ha scorso il corpo con il fuoco nel campo (px)').toBe(0);
			expect(dopo.saluto, 'il saluto non è uscito dallo schermo').toBeGreaterThanOrEqual(0);
			expect(dopo.saluto).toBeCloseTo(prima.saluto, 0);
			await ctx.close();
		});
});
