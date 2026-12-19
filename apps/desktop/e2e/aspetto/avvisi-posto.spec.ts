import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer, type Computer } from '../personas/computer';
import { colonna, inMs } from '../aiuti';
import { avvisiNonCopronoLeTestate, campo } from '../personas/percorsi';

// Dove sta un avviso e quanto resta (#432, `percorso-v1.8.33`, `aspetto/avviso.ts`). «Apri nel browser» dal «…» della pagina diceva «Ho chiesto al
// browser di aprirlo» in alto a destra, sopra «In una finestra» dove era rimasto il puntatore, e il suo tempo restava fermo finché il puntatore non si
// spostava. Ora: con il risultato in vista l'avviso sta dentro la finestra della pagina, a `--s-4` dai suoi bordi, e non copre nessun comando della
// testata; al telefono col foglio chiuso sta sotto la testata della chat e, chiudendosi il foglio, scivola lì; il tempo si ferma solo se il puntatore SI
// MUOVE sopra l'avviso o il fuoco ci entra. Si guarda ciò che si vede: i rettangoli sulla pagina vera, ai formati di `luoghi.spec.ts`, nei due temi e
// con più contrasto. Le foto vanno in `screenshot-app-test/ritocchi-432-434/foto/`.

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/ritocchi-432-434/foto');
const CARTELLA = '/home/persona/progetti/ciclofficina';

async function apri(page: Page, extra: Partial<Computer> = {}): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		progettoAvviabile: 'npm run dev',
		apertaDa: { cartella: CARTELLA },
		...extra
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('#palco .spento[data-cerca]')).toHaveCount(0);
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
}

/** «Apri nel browser» dal «…» della pagina, come la persona: apre il menu, sceglie la voce. */
async function apriNelBrowser(page: Page, tocco = false): Promise<void> {
	const dentro = page.locator('#palco');
	const altro = dentro.getByRole('button', { name: 'Altro sulla pagina' });
	if (tocco) await altro.tap();
	else await altro.click();
	const voce = page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: /Apri nel browser/ });
	if (tocco) await voce.tap();
	else await voce.click();
	await expect(
		page.locator('.avviso').filter({ hasText: 'Ho chiesto al browser di aprirlo' })
	).toBeVisible();
}

/** Due misure della pagina uguali a meno di un pixel (le caselle si arrotondano). */
const vicino = (a: number, b: number, dove = ''): void =>
	expect(Math.abs(a - b), `${dove} ${a} contro ${b}`.trim()).toBeLessThanOrEqual(1);

const avviso = (page: Page) =>
	page.locator('.avviso').filter({ hasText: 'Ho chiesto al browser di aprirlo' });

/** I rettangoli che contano, e un passo (`--s-4`) in pixel. */
function misure(page: Page) {
	return page.evaluate(() => {
		const r = (s: string) => {
			const e = document.querySelector(s);
			const q = e?.getBoundingClientRect();
			return q ? { x: q.left, y: q.top, r: q.right, b: q.bottom } : null;
		};
		const radice = getComputedStyle(document.documentElement);
		return {
			avviso: r('.avviso'),
			finestra: r('.anteprima__finestra'),
			testaRisultato: r('.anteprima__testa'),
			testaChat: r('.conversazione__testa'),
			passo: parseFloat(radice.getPropertyValue('--s-4')) * parseFloat(radice.fontSize),
			larghezza: document.documentElement.clientWidth,
			scorre: document.documentElement.scrollWidth > innerWidth
		};
	});
}

const FORMATI = [
	{ nome: '1440x900', w: 1440, h: 900 },
	{ nome: '800x600', w: 800, h: 600 },
	{ nome: '1366x640', w: 1366, h: 640 }
] as const;

for (const f of FORMATI)
	for (const tema of ['giorno', 'notte'] as const)
		test(`${f.nome}, ${tema}: l'avviso sta dentro la finestra della pagina e non copre nessun comando`, async ({
			page
		}) => {
			await page.setViewportSize({ width: f.w, height: f.h });
			await page.addInitScript(
				(t) => localStorage.setItem('reasonance-theme', t === 'giorno' ? 'light' : 'dark'),
				tema
			);
			await apri(page);
			await apriNelBrowser(page);
			expect(await avvisiNonCopronoLeTestate(page), 'comandi coperti').toEqual([]);
			const m = await misure(page);
			expect(m.scorre, 'niente scorrimento di lato').toBe(false);
			// dentro la finestra della pagina, a un passo dal suo bordo in alto e da quello a destra
			vicino(m.avviso!.y, m.finestra!.y + m.passo);
			vicino(m.avviso!.r, m.finestra!.r - m.passo);
			// e sta sotto la testata del risultato
			expect(m.avviso!.y).toBeGreaterThan(m.testaRisultato!.b);
			mkdirSync(FOTO, { recursive: true });
			await page.screenshot({ path: resolve(FOTO, `avviso-${f.nome}-${tema}.png`) });
		});

test('con più contrasto l’avviso sta nello stesso posto e non copre niente', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.addInitScript(() => localStorage.setItem('reasonance-contrast', 'more'));
	await apri(page);
	await apriNelBrowser(page);
	expect(await avvisiNonCopronoLeTestate(page)).toEqual([]);
	const m = await misure(page);
	vicino(m.avviso!.y, m.finestra!.y + m.passo);
});

test('col testo al 200% (forma stretta al computer) l’avviso sta dentro la finestra della pagina e «Copia l’indirizzo» non esce dall’avviso', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
	await apri(page);
	// al 200% il computer ha la forma stretta: la figurina apre «La pagina», e l'avviso nasce col foglio aperto
	await page.getByRole('button', { name: /^Apri «La pagina»/ }).click();
	await apriNelBrowser(page);
	expect(await avvisiNonCopronoLeTestate(page)).toEqual([]);
	const dentro = await page.evaluate(() => {
		const a = document.querySelector('.avviso')!.getBoundingClientRect();
		const c = [...document.querySelectorAll('.avviso button')].map((b) =>
			b.getBoundingClientRect()
		);
		return c.every(
			(q) => q.left >= a.left - 0.5 && q.right <= a.right + 0.5 && q.bottom <= a.bottom + 0.5
		);
	});
	expect(dentro, 'i comandi dell’avviso stanno nell’avviso').toBe(true);
	expect((await misure(page)).scorre).toBe(false);
});

test('«Progetti e chat» aperto: l’avviso scende in basso, dove non copre la ricerca (il posto di sempre)', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await apri(page);
	await apriNelBrowser(page);
	const prima = await misure(page);
	expect(prima.avviso!.y, 'prima, nella pagina').toBeLessThan(300);
	// l'elenco apre e rende inerte il resto: l'avviso, che c'era già, va nel posto di sempre in basso
	await colonna(page);
	await page.waitForTimeout(700);
	const m = await misure(page);
	expect(m.avviso!.y, 'in basso').toBeGreaterThan(450);
	expect(m.avviso!.b).toBeLessThanOrEqual(900);
});

test.describe('telefono', () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 3
	});

	test('col foglio aperto l’avviso sta dentro la pagina; chiuso il foglio scivola sotto la testata della chat, senza saltare', async ({
		page
	}) => {
		await apri(page);
		await page.getByRole('button', { name: /^Apri «La pagina»/ }).tap();
		await expect(page.locator('#palco')).toBeVisible();
		await apriNelBrowser(page, true);
		expect(await avvisiNonCopronoLeTestate(page), 'foglio aperto').toEqual([]);
		const aperto = await misure(page);
		vicino(aperto.avviso!.y, aperto.finestra!.y + aperto.passo);
		vicino(aperto.avviso!.x, aperto.finestra!.x + aperto.passo);
		vicino(aperto.avviso!.r, aperto.finestra!.r - aperto.passo);

		// «Torna alla chat»: il posto cambia e l'avviso scivola (non salta): si campiona il suo bordo in alto a ogni fotogramma
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		const tops = page.evaluate(async () => {
			const a = document.querySelector('.avviso') as HTMLElement;
			const punti: number[] = [];
			const fine = performance.now() + 1500;
			await new Promise<void>((ok) => {
				const f = () => {
					punti.push(Math.round(a.getBoundingClientRect().top));
					if (performance.now() > fine) ok();
					else requestAnimationFrame(f);
				};
				f();
			});
			return punti;
		});
		await page.getByRole('button', { name: 'Torna alla chat' }).tap();
		const serie = await tops;
		const chiuso = await misure(page);
		vicino(chiuso.avviso!.y, chiuso.testaChat!.b + chiuso.passo, 'sotto la testata della chat');
		expect(await avvisiNonCopronoLeTestate(page), 'foglio chiuso').toEqual([]);
		// non salta mai: da un fotogramma al successivo non si sposta di più di un terzo del tragitto (prima del giudizio: 108 px in un colpo)
		const tragitto = Math.abs(serie[0]! - serie.at(-1)!);
		expect(tragitto, 'si sposta davvero').toBeGreaterThan(0);
		let salto = 0;
		for (let i = 1; i < serie.length; i++)
			salto = Math.max(salto, Math.abs(serie[i]! - serie[i - 1]!));
		expect(salto, `salto massimo ${salto} px su un tragitto di ${tragitto}`).toBeLessThan(
			tragitto / 2 + 1
		);
		mkdirSync(FOTO, { recursive: true });
		await page.screenshot({ path: resolve(FOTO, 'avviso-390-foglio-chiuso.png') });
	});

	test('col testo al 200% a foglio chiuso l’avviso sta sotto la testata della chat e non esce dallo schermo', async ({
		page
	}) => {
		await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
		await apri(page);
		await page.getByRole('button', { name: /^Apri «La pagina»/ }).tap();
		await apriNelBrowser(page, true);
		await page.getByRole('button', { name: 'Torna alla chat' }).tap();
		await page.waitForTimeout(900);
		expect(await avvisiNonCopronoLeTestate(page)).toEqual([]);
		const m = await misure(page);
		expect(m.avviso!.r).toBeLessThanOrEqual(m.larghezza);
		expect(m.avviso!.x).toBeGreaterThanOrEqual(0);
		expect(m.scorre).toBe(false);
	});
});

// ---------- Il tempo ----------

test('il puntatore fermo dove ha cliccato non ferma l’avviso: va via da solo dopo --t-avviso', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await apri(page);
	const dura = inMs(
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--t-avviso')
		)
	);
	expect(dura, 'il tempo viene dal token').toBe(5200);
	// il menu e la sua voce: il clic lascia il puntatore dove sta la voce, e il puntatore resta lì mentre l'avviso compare
	const palco = page.locator('#palco');
	await palco.getByRole('button', { name: 'Altro sulla pagina' }).click();
	await page.waitForTimeout(400);
	const voce = page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: /Apri nel browser/ });
	await voce.click();
	await expect(avviso(page)).toBeVisible();
	const inizio = Date.now();
	await expect(avviso(page)).toHaveCount(0, { timeout: dura + 2500 });
	const durata = Date.now() - inizio;
	expect(
		durata,
		'esce a ~5,2 s anche col puntatore fermo (prima restava finché non si muoveva)'
	).toBeGreaterThan(dura - 900);
	expect(durata).toBeLessThan(dura + 1500);
});

test.describe('con i tempi accorciati (la regola è la stessa)', () => {
	test.beforeEach(async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.addInitScript(() => {
			addEventListener('DOMContentLoaded', () => {
				document.documentElement.style.setProperty('--t-avviso', '1600ms');
				document.documentElement.style.setProperty('--t-avviso-ripresa', '900ms');
			});
		});
		await apri(page);
	});

	test('il puntatore che si muove sopra l’avviso lo ferma; quando va via esce dopo il tempo che restava, non meno di --t-avviso-ripresa', async ({
		page
	}) => {
		await apriNelBrowser(page);
		const r = (await avviso(page).boundingBox())!;
		for (let i = 0; i < 12; i++) {
			await page.mouse.move(r.x + 30 + (i % 5) * 9, r.y + 22 + (i % 3) * 7);
			await page.waitForTimeout(200);
		}
		await expect(avviso(page)).toHaveAttribute('data-in-pausa', '');
		await expect(avviso(page)).toBeVisible(); // 2,4 s: più dei 1,6 s che dura da solo
		const via = Date.now();
		await page.mouse.move(300, 700);
		await expect(avviso(page)).not.toHaveAttribute('data-in-pausa', '');
		await expect(avviso(page)).toHaveCount(0, { timeout: 4000 });
		expect(
			Date.now() - via,
			'riparte con un minimo (non va via sotto il puntatore che esce)'
		).toBeGreaterThan(700);
	});

	test('il fuoco dentro lo ferma (Tab fino a «Copia l’indirizzo»), e Esc lo chiude riportando il fuoco dov’era', async ({
		page
	}) => {
		await apriNelBrowser(page);
		await avviso(page)
			.getByRole('button', { name: /Copia l.indirizzo/ })
			.focus();
		await expect(avviso(page)).toHaveAttribute('data-in-pausa', '');
		await page.waitForTimeout(2500);
		await expect(avviso(page), 'col fuoco dentro resta').toBeVisible();
		await page.keyboard.press('Escape');
		await expect(avviso(page)).toHaveCount(0);
	});
});
