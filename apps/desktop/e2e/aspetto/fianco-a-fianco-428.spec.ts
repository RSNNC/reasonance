import { test, expect, type Page, type Browser } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer } from '../personas/computer';
import { campo, conversazione } from '../personas/percorsi';

// Le foto «fianco a fianco» della pagina staccata e del sito spento (#428, #430), rifatte dopo il giudizio dell'app (M7): le due metà nello
// STESSO stato. Le foto di prima confrontavano l'app con la scena del disegno appena partita (la pagina al lavoro: la scena `#finestra` parte
// qualche secondo dopo l'arrivo, il sito spento dopo circa 4 s); qui si aspetta la fine della scena, e si verifica che lo stato ci sia
// (la finestra disegnata aperta, «Il sito è spento» visibile) prima di fotografare.
//
// Per ogni stato due coppie: la finestra principale (l'app contro il disegno: nel disegno la finestra staccata è disegnata sopra) e la
// finestra staccata (il banco `/dev/preview`, che è la stessa componente della finestra vera, alla misura della finestra disegnata del
// percorso e senza la sua barra, contro di lei).
//
// È una misura, non una prova: gira solo con `E2E_PERCORSO=<indirizzo della pagina viva del percorso>` (per esempio
// `http://127.0.0.1:4481/percorso/index.html`) e scrive in `E2E_FOTO_DIR` (di serie `screenshot-app-test/fianco-a-fianco-428`).

const PERCORSO = process.env.E2E_PERCORSO;
const USCITA = resolve(
	process.env.E2E_FOTO_DIR ??
		resolve(import.meta.dirname, '../../../../screenshot-app-test/fianco-a-fianco-428')
);
/** L'altezza della barra disegnata della finestra staccata nel percorso: nell'app la barra è del sistema. */
const BARRA = 40;

test.use({
	viewport: { width: 1440, height: 900 },
	colorScheme: 'light',
	reducedMotion: 'no-preference'
});

async function appInizio(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		progettoAvviabile: 'pnpm run dev'
	});
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(
		page.frameLocator('iframe[title="La pagina, com\'è adesso"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
	await page.waitForTimeout(1500);
}

async function disegno(
	browser: Browser,
	hash: string,
	scena: (p: Page) => Promise<void>
): Promise<{ p: Page; chiudi: () => Promise<void> }> {
	const ctx = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		colorScheme: 'light',
		reducedMotion: 'no-preference'
	});
	const p = await ctx.newPage();
	await p.goto('about:blank');
	await p.goto(`${PERCORSO}#${hash}`);
	await scena(p);
	return { p, chiudi: () => ctx.close() };
}

/** Le due foto una accanto all'altra, con la didascalia. */
async function coppia(
	browser: Browser,
	nome: string,
	sinistra: Buffer,
	destra: Buffer,
	didascalie: [string, string],
	larghezza: number,
	altezza: number
): Promise<void> {
	const ctx = await browser.newContext({
		viewport: { width: larghezza * 2 + 48, height: altezza + 72 }
	});
	const p = await ctx.newPage();
	await p.setContent(`<!doctype html><meta charset="utf-8">
		<body style="margin:0;padding:12px;display:flex;gap:24px;background:#777;font:600 15px system-ui;color:#fff">
		<figure style="margin:0"><figcaption style="padding:0 0 8px">${didascalie[0]}</figcaption>
		<img src="data:image/png;base64,${sinistra.toString('base64')}" width="${larghezza}" height="${altezza}"></figure>
		<figure style="margin:0"><figcaption style="padding:0 0 8px">${didascalie[1]}</figcaption>
		<img src="data:image/png;base64,${destra.toString('base64')}" width="${larghezza}" height="${altezza}"></figure>
		</body>`);
	await p.screenshot({ path: resolve(USCITA, `${nome}.png`) });
	await ctx.close();
}

/** La finestra disegnata del percorso, senza la sua barra: la foto e la misura. */
async function finestraDisegnata(p: Page): Promise<{ foto: Buffer; l: number; a: number }> {
	const r = (await p.locator('[data-staccata]').boundingBox())!;
	const foto = await p.screenshot({
		clip: { x: r.x, y: r.y + BARRA, width: r.width, height: r.height - BARRA }
	});
	return { foto, l: Math.round(r.width), a: Math.round(r.height - BARRA) };
}

/** La finestra staccata dell'app (il banco `/dev/preview`) alla stessa misura, senza scalare. */
async function bancoAllaMisura(
	browser: Browser,
	l: number,
	a: number,
	percorso: string
): Promise<Buffer> {
	const ctx = await browser.newContext({
		viewport: { width: l, height: a + 400 },
		colorScheme: 'light',
		reducedMotion: 'no-preference'
	});
	const b = await ctx.newPage();
	await b.goto(percorso);
	await b.waitForTimeout(1200);
	// il banco ha un riquadro sotto (il campo finto della chat): la finestra è `.schermo`, e prende l'altezza che resta
	const aside = (await b.locator('aside').boundingBox())!;
	await b.setViewportSize({ width: l, height: Math.round(a + aside.height) });
	await b.waitForTimeout(600);
	const foto = await b.locator('.schermo').screenshot();
	await ctx.close();
	return foto;
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
	mkdirSync(USCITA, { recursive: true });
});

test('la pagina in una finestra: la principale e la finestra staccata, l’app contro il disegno finito', async ({
	page,
	browser
}) => {
	test.skip(!PERCORSO, 'serve E2E_PERCORSO: è una misura, non una prova');
	test.setTimeout(180_000);
	await appInizio(page);
	await page.locator('#palco').getByRole('button', { name: 'In una finestra' }).click();
	await expect(page.getByText('La pagina è in una finestra sua')).toBeVisible();
	await page.mouse.move(2, 2);
	await page.waitForTimeout(900);
	const appPrincipale = await page.screenshot();

	// il disegno, a scena finita: la pagina staccata, la finestra disegnata aperta, «In una finestra» premuto
	const d = await disegno(browser, 'finestra', async (p) => {
		await p.waitForSelector('[data-staccata]:not([hidden])', { timeout: 30_000 });
		await p.waitForTimeout(2500);
	});
	try {
		expect(await d.p.locator('[data-stacca]').getAttribute('aria-pressed')).toBe('true');
		await d.p.mouse.move(2, 2);
		await coppia(
			browser,
			'finestra-principale-giorno-1440x900',
			appPrincipale,
			await d.p.screenshot(),
			[
				'App · la pagina in una finestra (la principale)',
				'percorso-v1.8.28 · #finestra, a scena finita'
			],
			1440,
			900
		);
		const { foto, l, a } = await finestraDisegnata(d.p);
		await coppia(
			browser,
			'finestra-staccata-giorno',
			await bancoAllaMisura(browser, l, a, '/dev/preview'),
			foto,
			[
				'App · la finestra staccata (senza la barra del sistema)',
				'percorso-v1.8.28 · la finestra disegnata (senza la sua barra)'
			],
			l,
			a
		);
	} finally {
		await d.chiudi();
	}
});

test('il sito spento nel risultato: l’app contro il disegno finito', async ({ page, browser }) => {
	test.skip(!PERCORSO, 'serve E2E_PERCORSO: è una misura, non una prova');
	test.setTimeout(180_000);
	await appInizio(page);
	await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
	await page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: 'Spegni il sito' })
		.click();
	await expect(page.locator('#palco').getByText('Il sito è spento')).toBeVisible();
	await page.mouse.move(2, 2);
	await page.waitForTimeout(900);
	const appSpento = await page.screenshot();
	const d = await disegno(browser, 'sito-spento', async (p) => {
		await p.waitForSelector('[data-spento]:not([hidden])', { timeout: 30_000 });
		await p.waitForTimeout(2000);
	});
	try {
		await d.p.mouse.move(2, 2);
		await coppia(
			browser,
			'sito-spento-giorno-1440x900',
			appSpento,
			await d.p.screenshot(),
			['App · il sito spento', 'percorso-v1.8.28 · #sito-spento, a scena finita'],
			1440,
			900
		);
	} finally {
		await d.chiudi();
	}
});

test('il sito spento con la pagina in una finestra: la principale e la finestra staccata, l’app contro il disegno finito', async ({
	page,
	browser
}) => {
	test.skip(!PERCORSO, 'serve E2E_PERCORSO: è una misura, non una prova');
	test.setTimeout(180_000);
	await appInizio(page);
	await page.locator('#palco').getByRole('button', { name: 'In una finestra' }).click();
	await expect(page.getByText('La pagina è in una finestra sua')).toBeVisible();
	await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
	await page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: 'Spegni il sito' })
		.click();
	await expect(page.locator('#palco [data-anteprima-titolo]')).toHaveText('spenta');
	await page.mouse.move(2, 2);
	await page.waitForTimeout(900);
	const appPrincipale = await page.screenshot();
	const d = await disegno(browser, 'finestra', async (p) => {
		await p.waitForSelector('[data-staccata]:not([hidden])', { timeout: 30_000 });
		await p.waitForTimeout(2500);
		await p.evaluate(() =>
			(window as unknown as { __direzione: { spegniSito: () => void } }).__direzione.spegniSito()
		);
		await p.waitForSelector('[data-staccata] [data-spento]:not([hidden])', { timeout: 10_000 });
		await p.waitForTimeout(1500);
	});
	try {
		await d.p.mouse.move(2, 2);
		await coppia(
			browser,
			'finestra-sito-spento-principale-giorno-1440x900',
			appPrincipale,
			await d.p.screenshot(),
			[
				'App · la pagina in una finestra, sito spento (la principale)',
				'percorso-v1.8.28 · #finestra + «Spegni il sito»'
			],
			1440,
			900
		);
		const { foto, l, a } = await finestraDisegnata(d.p);
		await coppia(
			browser,
			'finestra-staccata-sito-spento-giorno',
			await bancoAllaMisura(browser, l, a, '/dev/preview?sito=spento'),
			foto,
			[
				'App · la finestra staccata col sito spento',
				'percorso-v1.8.28 · la finestra disegnata col sito spento'
			],
			l,
			a
		);
	} finally {
		await d.chiudi();
	}
});
