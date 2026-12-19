import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer } from '../personas/computer';
import { inMs } from '../aiuti';
import { campo, premi, type Gesto } from '../personas/percorsi';

// L'avviso che nasce da un menu che si chiude (#432, giudizio dell'app, B1 · M1 · M2 e l'entrata dall'alto; progetto «movimento-pieno» di
// playwright.config.ts; `percorso-v1.8.33`, `app.js`: «Apri nel browser»). «Altro sulla pagina» → «Apri nel browser» diceva «Ho chiesto al browser
// di aprirlo» mentre il menu stava ancora uscendo (per ~115 ms due scritte una sull'altra, 7 fotogrammi con menu e avviso sopra il 30%); il disegno
// lo fa entrare dopo l'uscita del menu (`--t-uscita`), scendendo dall'alto, alto 103 px (l'app 116: lo spazio fra titolo e indirizzo), e rimette il
// fuoco sul «…» (l'app lo lasciava sul corpo della pagina col mouse e col tocco). Si guarda ciò che si vede, fotogramma per fotogramma, sulla pagina
// vera; i numeri del disegno sono quelli misurati dal giudice e da `screenshot-app-test/correzioni-432-434/strumenti/menu-avviso.mjs`.
// Le foto vanno in `screenshot-app-test/ritocchi-432-434/foto/`.
// Secondo giudizio dell'app (B2 e m1): da quell'avviso, «Copia l'indirizzo» lo chiude e dice «Indirizzo copiato» nello stesso posto: i due si leggevano
// una sull'altra per ~120 ms (7 fotogrammi con tutti e due sopra il 30%). L'avviso nuovo resta (il proprietario vuole un riscontro a ogni gesto) ed
// entra quando quello che esce ha finito (`--t-uscita`); e l'avviso esce sfumando soltanto, senza scendere di 4 px (come `chiudiAvviso` del disegno).

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/ritocchi-432-434/foto');
const CARTELLA = '/home/persona/progetti/ciclofficina';

async function apri(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		progettoAvviabile: 'npm run dev',
		apertaDa: { cartella: CARTELLA }
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('#palco .spento[data-cerca]')).toHaveCount(0);
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
}

type Fotogramma = { t: number; menu: number; avviso: number; y: number };
interface Misure {
	fotogrammi: Fotogramma[];
	fuoco: string;
	avviso: { altezza: number; titoloTesta: number; testoTesta: number; titoloFondo: number };
	uscita: string;
}

/**
 * «Apri nel browser» dal «…» della pagina, come la persona (`gesto`): apre il menu, aspetta che sia entrato, comincia a guardare a ogni
 * fotogramma l'opacità del menu e dell'avviso (come si vede: il prodotto di quella degli antenati) e dove sta l'avviso rispetto al suo posto, poi
 * sceglie la voce.
 */
async function apriNelBrowser(page: Page, gesto: Gesto): Promise<Misure> {
	const altro = page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' });
	await premi(altro, gesto);
	const menu = page.getByRole('dialog', { name: 'Altro sulla pagina' });
	await expect(menu).toBeVisible();
	await page.waitForTimeout(700); // il menu ha finito di entrare
	await page.evaluate(() => {
		const w = window as unknown as { __fotogrammi: Fotogramma[] };
		w.__fotogrammi = [];
		const opacita = (el: Element | null | undefined): number => {
			if (!el || el.getBoundingClientRect().width === 0) return 0;
			let o = 1;
			for (let n: Element | null = el; n; n = n.parentElement) o *= +getComputedStyle(n).opacity;
			return +o.toFixed(3);
		};
		// si comincia a guardare nel momento del clic sulla voce: il tempo è dal clic
		document.addEventListener(
			'click',
			() => {
				const clic = performance.now();
				const f = (): void => {
					const a = document.querySelector('.avviso');
					const tr = a ? getComputedStyle(a).transform : 'none';
					w.__fotogrammi.push({
						t: Math.round(performance.now() - clic),
						menu: opacita(document.querySelector('.menu')),
						avviso: opacita(a),
						y: tr && tr !== 'none' ? +new DOMMatrixReadOnly(tr).m42.toFixed(2) : 0
					});
					if (performance.now() - clic < 1800) requestAnimationFrame(f);
				};
				requestAnimationFrame(f);
			},
			{ capture: true, once: true }
		);
	});
	await premi(menu.getByRole('button', { name: /Apri nel browser/ }), gesto);
	await page.waitForTimeout(2000);
	return page.evaluate(() => {
		const a = document.querySelector('.avviso')!;
		const r = a.getBoundingClientRect();
		const titolo = a.querySelector('.avviso__titolo')!.getBoundingClientRect();
		const testo = a.querySelector('.avviso__testo')!.getBoundingClientRect();
		const att = document.activeElement;
		return {
			fotogrammi: (window as unknown as { __fotogrammi: Fotogramma[] }).__fotogrammi,
			fuoco: att?.getAttribute('aria-label') ?? att?.tagName.toLowerCase() ?? '',
			avviso: {
				altezza: Math.round(r.height * 10) / 10,
				titoloTesta: Math.round(titolo.top - r.top),
				testoTesta: Math.round(testo.top - r.top),
				titoloFondo: Math.round(titolo.bottom - r.top)
			},
			uscita: getComputedStyle(document.documentElement).getPropertyValue('--t-uscita').trim()
		};
	});
}

interface VistoAvviso {
	titolo: string;
	op: number;
	top: number;
	y: number;
}
interface MisureCopia {
	fotogrammi: { t: number; visti: VistoAvviso[] }[];
	/** I titoli degli avvisi che entrano nella zona che si legge, dal clic in poi. */
	annunci: string[];
	/** Quelli che restano alla fine. */
	alla_fine: string[];
	uscita: string;
}

/**
 * «Copia l'indirizzo» dentro l'avviso «Ho chiesto al browser di aprirlo» (dopo `apriNelBrowser`), come la persona (`gesto`): da subito guarda a ogni
 * fotogramma ogni avviso (titolo, opacità come si vede, dove sta, di quanto è spostato) e registra quali avvisi entrano nella zona che il lettore di
 * schermo legge.
 */
async function copiaLIndirizzo(page: Page, gesto: Gesto): Promise<MisureCopia> {
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	const avviso = page.locator('.avviso').filter({ hasText: 'Ho chiesto al browser' });
	await expect(avviso).toBeVisible();
	await page.evaluate(() => {
		const w = window as unknown as { __copia: MisureCopia };
		w.__copia = { fotogrammi: [], annunci: [], alla_fine: [], uscita: '' };
		const opacita = (el: Element | null | undefined): number => {
			if (!el || el.getBoundingClientRect().width === 0) return 0;
			let o = 1;
			for (let n: Element | null = el; n; n = n.parentElement) o *= +getComputedStyle(n).opacity;
			return +o.toFixed(3);
		};
		const zona = document.querySelector('.avvisi')!;
		new MutationObserver((voci) => {
			for (const v of voci)
				for (const n of v.addedNodes)
					if (n instanceof HTMLElement && n.matches('.avviso'))
						w.__copia.annunci.push(n.querySelector('.avviso__titolo')?.textContent?.trim() ?? '');
		}).observe(zona, { childList: true, subtree: true });
		document.addEventListener(
			'click',
			() => {
				const clic = performance.now();
				const f = (): void => {
					w.__copia.fotogrammi.push({
						t: Math.round(performance.now() - clic),
						visti: [...document.querySelectorAll<HTMLElement>('.avviso')].map((a) => {
							const tr = getComputedStyle(a).transform;
							return {
								titolo: a.querySelector('.avviso__titolo')?.textContent?.trim() ?? '',
								op: opacita(a),
								top: Math.round(a.getBoundingClientRect().top * 10) / 10,
								y: tr && tr !== 'none' ? +new DOMMatrixReadOnly(tr).m42.toFixed(2) : 0
							};
						})
					});
					if (performance.now() - clic < 1500) requestAnimationFrame(f);
				};
				requestAnimationFrame(f);
			},
			{ capture: true, once: true }
		);
	});
	await premi(avviso.getByRole('button', { name: /Copia l.indirizzo/ }), gesto);
	await page.waitForTimeout(1700);
	return page.evaluate(() => {
		const m = (window as unknown as { __copia: MisureCopia }).__copia;
		m.alla_fine = [...document.querySelectorAll('.avviso .avviso__titolo')].map(
			(t) => t.textContent?.trim() ?? ''
		);
		m.uscita = getComputedStyle(document.documentElement).getPropertyValue('--t-uscita').trim();
		return m;
	});
}

function controllaLaCopia(m: MisureCopia): void {
	const VECCHIO = 'Ho chiesto al browser di aprirlo';
	const NUOVO = 'Indirizzo copiato';
	const f = m.fotogrammi;
	const op = (r: MisureCopia['fotogrammi'][number], titolo: string): number =>
		r.visti.find((x) => x.titolo === titolo)?.op ?? 0;
	expect(inMs(m.uscita), 'il tempo viene dal token').toBe(300);
	// B2: mai i due avvisi leggibili insieme (prima: 7 fotogrammi, per esempio a 186 ms «Indirizzo copiato» 0,50 e «Ho chiesto…» 0,56)
	const insieme = f.filter((r) => r.visti.filter((v) => v.op > 0.3).length >= 2);
	expect(insieme, 'fotogrammi con due avvisi sopra il 30%').toEqual([]);
	// il riscontro c'è: «Indirizzo copiato» compare, dopo che il vecchio se n'è andato, e resta
	const nuovoSi = f.find((r) => op(r, NUOVO) > 0.05);
	expect(nuovoSi, '«Indirizzo copiato» compare').toBeTruthy();
	const vecchioVia = f.find((r) => r.visti.every((x) => x.titolo !== VECCHIO || x.op < 0.05))!;
	expect(nuovoSi!.t, 'non prima che il vecchio sia andato').toBeGreaterThanOrEqual(
		vecchioVia.t - 20
	);
	expect(nuovoSi!.t, 'e subito dopo (il vecchio esce in 300 ms)').toBeLessThan(300 + 250);
	expect(
		f.some((r) => op(r, NUOVO) > 0.95),
		'arriva del tutto'
	).toBe(true);
	// m1: il vecchio sfuma sul posto, senza spostarsi
	const uscendo = f.filter((r) => r.visti.some((x) => x.titolo === VECCHIO && x.op < 0.99));
	expect(uscendo.length, 'si vede uscire').toBeGreaterThan(2);
	expect(
		uscendo.filter((r) => r.visti.some((x) => x.titolo === VECCHIO && x.y !== 0)),
		'fotogrammi in cui il vecchio è spostato'
	).toEqual([]);
	// l'annuncio al lettore: «Indirizzo copiato» una volta sola, e il vecchio non rientra
	expect(m.annunci, 'avvisi entrati nella zona che si legge dal clic in poi').toEqual([NUOVO]);
	expect(m.alla_fine, 'alla fine resta soltanto il nuovo').toEqual([NUOVO]);
}

function controlla(m: Misure): void {
	const f = m.fotogrammi;
	const uscita = inMs(m.uscita); // --t-uscita
	expect(uscita, 'il tempo viene dal token').toBe(300);
	// B1: mai il menu e l'avviso leggibili insieme (prima: 7 fotogrammi, per esempio a 195 ms menu 0,50 e avviso 0,58)
	const insieme = f.filter((r) => r.menu > 0.3 && r.avviso > 0.3);
	expect(insieme, 'fotogrammi con il menu e l’avviso sopra il 30%').toEqual([]);
	// l'avviso compare quando il menu ha finito (il disegno: a ~345 ms dal clic, l'app di prima a ~60)
	const compare = f.find((r) => r.avviso > 0.05)!;
	expect(compare, 'l’avviso compare').toBeTruthy();
	expect(compare.t, 'quando compare l’avviso').toBeGreaterThanOrEqual(uscita - 40);
	expect(compare.t, 'quando compare l’avviso').toBeLessThan(uscita + 150);
	const menuVia = f.find((r) => r.menu < 0.05)!;
	expect(compare.t, 'non prima che il menu sia sparito').toBeGreaterThanOrEqual(menuVia.t - 20);
	// l'entrata dall'alto: l'avviso sta in cima, scende (il disegno: -6,83 px al primo fotogramma che si vede, l'app di prima +6,83)
	const iniziale = f.find((r) => r.avviso > 0 && r.avviso < 0.5)!;
	expect(iniziale.y, 'sopra il suo posto: scende').toBeLessThan(0);
	expect(f.at(-1)!.y, 'arriva al suo posto').toBe(0);
	// M2: il fuoco è sul «…» che ha aperto il menu, non sul corpo della pagina
	expect(m.fuoco, 'dove sta il fuoco').toBe('Altro sulla pagina');
	// M1: titolo e testo sono un blocco (nessuno spazio fra le due righe): l'avviso del disegno è alto 103 px a 1440 e 115 al telefono, non 116 e 139
	expect(
		m.avviso.testoTesta - m.avviso.titoloFondo,
		'spazio fra titolo e indirizzo'
	).toBeLessThanOrEqual(1);
}

test.describe('computer, col mouse', () => {
	test.use({ viewport: { width: 1440, height: 900 } });
	test('«Apri nel browser»: l’avviso entra dopo l’uscita del menu, dall’alto; il fuoco torna al «…»; l’avviso è alto come nel disegno (103 px)', async ({
		page
	}) => {
		await apri(page);
		const m = await apriNelBrowser(page, 'clic');
		controlla(m);
		expect(m.avviso.altezza, 'l’avviso del disegno è alto 103 px a 1440').toBeGreaterThan(102);
		expect(m.avviso.altezza).toBeLessThan(104.5);
		mkdirSync(FOTO, { recursive: true });
		await page.screenshot({ path: resolve(FOTO, 'avviso-dal-menu-1440.png') });
	});

	test('«Copia l’indirizzo» nell’avviso: «Indirizzo copiato» entra dopo che «Ho chiesto…» è uscito, sfumando sul posto; mai due avvisi insieme (B2, m1)', async ({
		page
	}) => {
		await apri(page);
		await apriNelBrowser(page, 'clic');
		const m = await copiaLIndirizzo(page, 'clic');
		controllaLaCopia(m);
		mkdirSync(FOTO, { recursive: true });
		await page.screenshot({ path: resolve(FOTO, 'indirizzo-copiato-1440.png') });
	});

	test('con la tastiera il fuoco torna al «…» come col mouse, e l’avviso entra allo stesso modo', async ({
		page
	}) => {
		await apri(page);
		const altro = page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' });
		await altro.focus();
		await page.keyboard.press('Enter');
		const menu = page.getByRole('dialog', { name: 'Altro sulla pagina' });
		await page.keyboard.press('ArrowDown');
		await expect(menu.getByRole('button', { name: /Apri nel browser/ })).toBeFocused();
		await page.waitForTimeout(700);
		await page.keyboard.press('Enter');
		await expect(page.locator('.avviso').filter({ hasText: 'Ho chiesto al browser' })).toBeVisible({
			timeout: 2000
		});
		await expect(altro).toBeFocused();
	});
});

test.describe('telefono, col tocco', () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 3
	});
	test('«Apri nel browser»: stessa entrata e stesso fuoco; l’avviso è alto come nel disegno (115 px)', async ({
		page
	}) => {
		await apri(page);
		await page.getByRole('button', { name: /^Apri «La pagina»/ }).tap();
		await expect(page.locator('#palco')).toBeVisible();
		await page.waitForTimeout(700);
		const m = await apriNelBrowser(page, 'tocco');
		controlla(m);
		expect(m.avviso.altezza, 'l’avviso del disegno è alto 115 px a 390').toBeGreaterThan(114);
		expect(m.avviso.altezza).toBeLessThan(116.5);
		mkdirSync(FOTO, { recursive: true });
		await page.screenshot({ path: resolve(FOTO, 'avviso-dal-menu-390.png') });
	});
});

test.describe('telefono, col tocco: «Copia l’indirizzo»', () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 3
	});
	test('«Indirizzo copiato» entra dopo che «Ho chiesto…» è uscito, con il tocco; mai due avvisi insieme (B2, m1)', async ({
		page
	}) => {
		await apri(page);
		await page.getByRole('button', { name: /^Apri «La pagina»/ }).tap();
		await expect(page.locator('#palco')).toBeVisible();
		await page.waitForTimeout(700);
		await apriNelBrowser(page, 'tocco');
		const m = await copiaLIndirizzo(page, 'tocco');
		controllaLaCopia(m);
		mkdirSync(FOTO, { recursive: true });
		await page.screenshot({ path: resolve(FOTO, 'indirizzo-copiato-390.png') });
	});
});

test('il tempo dell’avviso nato dal menu parte quando compare, non quando è stato chiesto', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.addInitScript(() => {
		addEventListener('DOMContentLoaded', () => {
			document.documentElement.style.setProperty('--t-avviso', '1600ms');
		});
	});
	await apri(page);
	await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
	await page.waitForTimeout(700);
	// quando il gesto, quando l'avviso entra nel documento, quando ne esce (l'uscita compresa), tutto dal suo orologio
	await page.evaluate(() => {
		const w = window as unknown as { __orari: { clic?: number; dentro?: number; fuori?: number } };
		w.__orari = {};
		addEventListener('click', () => (w.__orari.clic ??= performance.now()), { capture: true });
		new MutationObserver((voci) => {
			for (const v of voci) {
				for (const n of v.addedNodes)
					if (n instanceof HTMLElement && n.matches('.avviso'))
						w.__orari.dentro ??= performance.now();
				for (const n of v.removedNodes)
					if (n instanceof HTMLElement && n.matches('.avviso'))
						w.__orari.fuori ??= performance.now();
			}
		}).observe(document.body, { childList: true, subtree: true });
	});
	await page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: /Apri nel browser/ })
		.click();
	await page.waitForFunction(
		() => (window as unknown as { __orari: { fuori?: number } }).__orari.fuori !== undefined,
		undefined,
		{ timeout: 6000 }
	);
	const o = await page.evaluate(
		() =>
			(window as unknown as { __orari: { clic: number; dentro: number; fuori: number } }).__orari
	);
	const uscita = inMs(
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--t-uscita')
		)
	);
	expect(
		o.dentro - o.clic,
		'l’avviso entra nel documento quando il menu ha finito'
	).toBeGreaterThan(uscita - 60);
	expect(o.dentro - o.clic).toBeLessThan(uscita + 120);
	// resta --t-avviso da quando c'è (poi la sua uscita, --t-uscita); prima restava anche quei 300 ms in meno
	const resta = o.fuori - o.dentro;
	expect(resta, 'da quando compare').toBeGreaterThan(1600 + uscita - 80);
	expect(resta).toBeLessThan(1600 + uscita + 200);
});
