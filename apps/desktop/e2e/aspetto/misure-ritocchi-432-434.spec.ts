import { test, expect, type Browser, type Page } from '@playwright/test';
import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { computer } from '../personas/computer';
import { campo, conversazione } from '../personas/percorsi';

// Le misure dei ritocchi #432 e #434 (avvisi, ritorno della pagina, pagina dopo «Avvia il progetto», arrivo di un turno): non sono prove,
// sono registrazioni. Con `E2E_VIDEO_DIR=<cartella nuova>` ogni gesto si registra a velocità vera (movimento pieno) in un video, che si
// dà a `movimento-visibile.mjs` della skill del design system (quanto dura davvero, quanto sfuma, dove): `prima` e `dopo` si confrontano
// sulla stessa scena. Senza la variabile non fa niente. `E2E_PORTA=1780 E2E_PORTA_APP=1790 E2E_VIDEO_DIR=… pnpm exec playwright test
// aspetto/misure-ritocchi-432-434 --project=movimento-pieno` (per questo il file sta nell'elenco di `playwright.config.ts`).

const DIR = process.env.E2E_VIDEO_DIR;
test.skip(!DIR, 'serve E2E_VIDEO_DIR: è una misura, non una prova');
test.use({ reducedMotion: 'no-preference' });

interface Scena {
	larghezza: number;
	altezza: number;
	tocco?: boolean;
}

/** Dove, nel video, è successo qualcosa (millisecondi dall'apertura della pagina, o il `valore` dato: una misura): `<nome>.marche.json` accanto al video. */
type Marca = (nome: string, valore?: number) => void;

/** Registra `corpo` in un video con questo nome (webm, 25 fotogrammi al secondo) e le sue marche. */
async function registra(
	browser: Browser,
	nome: string,
	{ larghezza, altezza, tocco = false }: Scena,
	corpo: (page: Page, marca: Marca) => Promise<void>
): Promise<void> {
	const contesto = await browser.newContext({
		viewport: { width: larghezza, height: altezza },
		reducedMotion: 'no-preference',
		hasTouch: tocco,
		isMobile: tocco,
		deviceScaleFactor: tocco ? 3 : 1,
		recordVideo: { dir: DIR!, size: { width: larghezza, height: altezza } }
	});
	const page = await contesto.newPage();
	const t0 = Date.now();
	const marche: Record<string, number> = {};
	const video = page.video()!;
	await corpo(page, (n, valore) => (marche[n] = valore ?? Date.now() - t0));
	await contesto.close(); // il video si scrive alla chiusura
	renameSync(await video.path(), join(DIR!, `${nome}.webm`));
	writeFileSync(join(DIR!, `${nome}.marche.json`), JSON.stringify(marche));
}

/** Una pagina fatta, con il progetto che si avvia (`pnpm run dev`): il sito è acceso. */
async function apri(page: Page, { paginaInVista = true } = {}): Promise<void> {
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
	if (paginaInVista) {
		await expect(
			page.frameLocator('iframe[title="La pagina, com\'è adesso"]').getByRole('heading', {
				name: 'Benvenuto nel sito'
			})
		).toBeVisible();
		await page.mouse.move(700, 450);
	}
}

const GRANDE: Scena = { larghezza: 1440, altezza: 900 };
const TELEFONO: Scena = { larghezza: 390, altezza: 844, tocco: true };

test('avviso-fermo-1440: «Apri nel browser» con il puntatore fermo dove ha cliccato (5,2 s, poi esce da solo)', async ({
	browser
}) => {
	await registra(browser, 'avviso-fermo-1440', GRANDE, async (page, marca) => {
		await apri(page);
		await page.waitForTimeout(1500);
		await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
		await page.waitForTimeout(1200);
		marca('gesto');
		await page
			.getByRole('dialog', { name: 'Altro sulla pagina' })
			.getByRole('button', { name: /Apri nel browser/ })
			.click();
		await page.waitForTimeout(7500);
	});
});

test('avviso-mosso-1440: il puntatore si muove sopra l’avviso (resta), poi va via (esce dopo il tempo che restava)', async ({
	browser
}) => {
	await registra(browser, 'avviso-mosso-1440', GRANDE, async (page, marca) => {
		await apri(page);
		await page.waitForTimeout(1500);
		await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
		await page.waitForTimeout(1200);
		marca('gesto');
		await page
			.getByRole('dialog', { name: 'Altro sulla pagina' })
			.getByRole('button', { name: /Apri nel browser/ })
			.click();
		await page.waitForTimeout(1200);
		const a = page.locator('.avviso').first();
		const r = (await a.boundingBox())!;
		// si muove sopra l'avviso per sei secondi (più dei 5,2 che dura da solo)
		for (let i = 0; i < 24; i++) {
			await page.mouse.move(r.x + 40 + (i % 6) * 12, r.y + 24 + (i % 3) * 8);
			await page.waitForTimeout(250);
		}
		marca('via');
		await page.mouse.move(300, 600); // va via
		await page.waitForTimeout(4500);
	});
});

test('avviso-telefono-390: il foglio del risultato si chiude e l’avviso scivola sotto la testata della chat', async ({
	browser
}) => {
	await registra(browser, 'avviso-telefono-390', TELEFONO, async (page, marca) => {
		await apri(page, { paginaInVista: false });
		await page.waitForTimeout(1500);
		await page
			.getByRole('button', { name: /^La pagina/ })
			.first()
			.tap();
		await page.waitForTimeout(1500);
		await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).tap();
		await page.waitForTimeout(1200);
		marca('gesto');
		await page
			.getByRole('dialog', { name: 'Altro sulla pagina' })
			.getByRole('button', { name: /Apri nel browser/ })
			.tap();
		await page.waitForTimeout(1500);
		marca('chiudi');
		await page.getByRole('button', { name: 'Torna alla chat' }).tap();
		await page.waitForTimeout(4500);
	});
});

test('ritorno-1440: «In una finestra», poi «Riportala nel risultato»', async ({ browser }) => {
	await registra(browser, 'ritorno-1440', GRANDE, async (page, marca) => {
		await apri(page);
		await page.waitForTimeout(1200);
		await page.locator('#palco').getByRole('button', { name: 'In una finestra' }).click();
		await page.waitForTimeout(1800);
		marca('gesto');
		await page
			.locator('#palco')
			.getByRole('button', { name: /^Riportala/ })
			.click();
		await page.waitForTimeout(2000);
	});
});

test('avvia-1440: «Spegni il sito», poi «Avvia il progetto»', async ({ browser }) => {
	await registra(browser, 'avvia-1440', GRANDE, async (page, marca) => {
		await apri(page);
		await page.waitForTimeout(1200);
		await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
		await page.waitForTimeout(800);
		await page
			.getByRole('dialog', { name: 'Altro sulla pagina' })
			.getByRole('button', { name: /Spegni il sito/ })
			.click();
		await expect(page.locator('#palco').getByText('Il sito è spento')).toBeVisible();
		await page.waitForTimeout(1800);
		marca('gesto');
		await page
			.locator('#palco')
			.getByRole('button', { name: /Avvia il progetto/ })
			.click();
		await expect(
			page.frameLocator('iframe[title="La pagina, com\'è adesso"]').getByRole('heading', {
				name: 'Benvenuto nel sito'
			})
		).toBeVisible();
		await page.waitForTimeout(2500);
	});
});

test('turno-1440: una richiesta nuova, il turno arriva', async ({ browser }) => {
	await registra(browser, 'turno-1440', GRANDE, async (page, marca) => {
		await apri(page);
		await page.waitForTimeout(1500);
		await campo(page).fill('Aggiungi gli orari del sabato');
		await page.waitForTimeout(500);
		marca('gesto');
		await campo(page).press('Enter');
		await page.waitForTimeout(3500);
	});
});

const CARTELLA = '/home/persona/progetti/ciclofficina';

test('casa-verso-progetto-1440: dalla casa («Apri una cartella») alla casa col progetto', async ({
	browser
}) => {
	await registra(browser, 'casa-verso-progetto-1440', GRANDE, async (page, marca) => {
		await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			ritmo: 150,
			radiceProgetti: { scelta: CARTELLA },
			progettoAvviabile: 'npm run dev'
		});
		await page.goto('/');
		await expect(campo(page)).toBeVisible({ timeout: 20_000 });
		await page.waitForTimeout(1800);
		marca('gesto');
		await page
			.getByRole('region', { name: 'I tuoi progetti' })
			.getByRole('button', { name: /Apri una cartella/ })
			.click();
		await page.waitForTimeout(3000);
	});
});

test('arrivo-senza-foto-390: l’app si apre dentro il progetto, al telefono (l’arrivo della casa col progetto)', async ({
	browser
}) => {
	await registra(browser, 'arrivo-senza-foto-390', TELEFONO, async (page, marca) => {
		await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			ritmo: 150,
			radiceProgetti: { scelta: CARTELLA },
			progettoAvviabile: 'npm run dev',
			apertaDa: { cartella: CARTELLA }
		});
		await page.waitForTimeout(500);
		marca('gesto');
		await page.goto('/');
		await expect(campo(page)).toBeVisible({ timeout: 20_000 });
		await page.waitForTimeout(2500);
	});
});

test('scheda-errore-1440: la scheda d’errore arriva (arriva(), senza altro che si muova intorno)', async ({
	browser
}) => {
	await registra(browser, 'scheda-errore-1440', GRANDE, async (page, marca) => {
		await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			limiteDUso: true
		});
		await page.goto('/');
		await campo(page).fill('Metti gli orari in alto');
		await page.waitForTimeout(800);
		await campo(page).press('Enter');
		await page.getByRole('button', { name: 'Crea e comincia' }).click();
		marca('gesto');
		const scheda = page.locator('.errore-scheda');
		await expect(scheda).toBeVisible();
		await page.waitForTimeout(1500);
		const r = (await scheda.boundingBox())!;
		marca('x', Math.round(r.x));
		marca('y', Math.round(r.y));
		marca('l', Math.round(r.width));
		marca('a', Math.round(Math.min(r.height, 120)));
		await page.waitForTimeout(800);
	});
});
