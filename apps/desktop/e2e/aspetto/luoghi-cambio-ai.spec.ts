import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer, type Computer } from '../personas/computer';
import { controllaIlDisegno } from './controlli-skill';

/**
 * I luoghi di «un'altra AI nella stessa chat» (#345, `percorso-v1.8.45`): la riga nel punto del cambio (fatta, con «Apri la chat salvata»), il
 * passaggio non riuscito, il limite raggiunto prima e dopo «Continua con un'altra AI», e la voce nella storia. Con il computer finto
 * (Claude e Antigravity, il file della chat fra i file del progetto), alle quattro misure del percorso e nei due temi. In ogni stato: niente
 * scorrimento di lato, nessun pezzo fuori dallo schermo; a 1440×900 di giorno anche axe; i controlli della skill. Le foto in
 * `screenshot-app-test/cambio-ai-345/luoghi/`.
 *
 * `pnpm exec playwright test aspetto/luoghi-cambio-ai --workers=1 --project=chromium`.
 */

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/cambio-ai-345/luoghi');
const MISURE = [
	{ nome: '1440x900', width: 1440, height: 900 },
	{ nome: '800x600', width: 800, height: 600 },
	{ nome: '1366x640', width: 1366, height: 640 },
	{ nome: '390x844', width: 390, height: 844 }
] as const;
const TEMI = ['giorno', 'notte'] as const;
type Misura = (typeof MISURE)[number];
type Tema = (typeof TEMI)[number];

const DUE_AI: Computer = {
	cli: {
		claude: { installata: true, collegata: true },
		antigravity: { installata: true, collegata: true }
	},
	ritmo: 30
};

async function apri(page: Page, tema: Tema, m: Misura, extra: Partial<Computer> = {}) {
	const errori: string[] = [];
	page.on('pageerror', (e) => errori.push(e.message));
	await page.addInitScript(
		(t) => {
			localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance.tema', t);
		},
		tema === 'notte' ? 'notte' : 'giorno'
	);
	await computer(page, { ...DUE_AI, ...extra });
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.goto('/');
	await page.evaluate((t) => document.documentElement.setAttribute('data-tema', t), tema);
	return errori;
}
const aspettaFine = (page: Page) =>
	expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 20_000 }
	);
async function invia(page: Page, testo: string) {
	await page.getByRole('textbox', { name: /^La tua (domanda|risposta ad? .+)$/ }).fill(testo);
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await aspettaFine(page);
}
const sceltaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const menuAi = (page: Page) => page.locator('#menu-ai');
async function passaAdAntigravity(page: Page) {
	await sceltaAi(page).click();
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
}

/** Ciò che vale in ogni luogo: nessuno scorrimento di lato, nessun pezzo della riga o della scheda fuori dallo schermo; axe; la skill; la foto. */
async function controlla(page: Page, stato: string, tema: Tema, m: Misura, errori: string[]) {
	await page.waitForTimeout(900); // la riga sale e il menu esce: si misura dove si fermano
	const misure = await page.evaluate(() => {
		const el = document.documentElement;
		const fuori = [
			...document.querySelectorAll(
				'[data-cambio-ai] *, .errore-scheda button, .avviso-chat button, [data-voce-cambio] *'
			)
		]
			.filter((x) => {
				const r = x.getBoundingClientRect();
				return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1);
			})
			.map((x) => x.textContent?.trim().slice(0, 30) ?? '');
		return { sfora: el.scrollWidth > el.clientWidth, fuori };
	});
	expect(misure, `${stato} a ${m.nome} (${tema})`).toEqual({ sfora: false, fuori: [] });
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${stato}-${tema}-${m.nome}.png`) });
	if (tema === 'giorno' && m.nome === '1440x900') await expectNoPageA11yViolations(page);
	await controllaIlDisegno(page, stato, tema, m.nome);
	expect(errori, 'errori della pagina').toEqual([]);
}

for (const tema of TEMI)
	for (const m of MISURE) {
		test(`i luoghi di «un'altra AI»: la riga fatta, con «Apri la chat salvata» (${tema}, ${m.nome})`, async ({
			page
		}) => {
			const errori = await apri(page, tema, m);
			await invia(page, 'Fammi una pagina per il mio ristorante');
			await passaAdAntigravity(page);
			await expect(page.locator('[data-cambio-ai][data-stato="fatto"]')).toBeVisible();
			await controlla(page, 'cambio-ai', tema, m, errori);
		});

		test(`i luoghi di «un'altra AI»: il passaggio non riuscito (${tema}, ${m.nome})`, async ({
			page
		}) => {
			const errori = await apri(page, tema, m);
			await invia(page, 'Fammi una pagina per il mio ristorante');
			await page.evaluate(() => sessionStorage.setItem('finto.chatFileNonSiScrive', '1'));
			await passaAdAntigravity(page);
			await expect(page.locator('[data-cambio-ai][data-stato="non-riuscito"]')).toBeVisible();
			await controlla(page, 'cambio-ai-fallisce', tema, m, errori);
		});

		test(`i luoghi di «un'altra AI»: il limite, prima e dopo «Continua con un'altra AI» (${tema}, ${m.nome})`, async ({
			page
		}) => {
			const errori = await apri(page, tema, m, { limiteDUso: true });
			await invia(page, 'Fammi una pagina per il mio ristorante');
			await expect(page.locator('#turni .errore-scheda')).toBeVisible();
			await controlla(page, 'cambio-ai-limite', tema, m, errori);
			await page.getByRole('button', { name: 'Continua con un’altra AI' }).click();
			await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
			await expect(page.locator('#turni .errore-scheda .comando--primario').first()).toHaveText(
				'Riprova la stessa domanda'
			);
			await controlla(page, 'cambio-ai-limite-dopo', tema, m, errori);
		});

		test(`i luoghi di «un'altra AI»: la voce nella storia (${tema}, ${m.nome})`, async ({
			page
		}) => {
			const errori = await apri(page, tema, m);
			await invia(page, 'Fammi una pagina per il mio ristorante');
			await passaAdAntigravity(page);
			await invia(page, 'Aggiungi il prezzo');
			if (m.width < 800) await page.getByRole('button', { name: 'La pagina' }).first().click();
			await page.getByRole('tab', { name: 'La storia' }).click();
			await expect(page.locator('[data-voce-cambio]')).toBeVisible();
			await controlla(page, 'cambio-ai-storia', tema, m, errori);
		});
	}

// colori forzati e più contrasto (`percorso-v1.8.45`): la riga resta quieta, il passaggio non riuscito ha il suo bordo di sistema, i comandi si vedono
test('colori forzati: la riga fatta e il passaggio non riuscito si leggono, e quello non riuscito ha il bordo', async ({
	page
}) => {
	const m = MISURE[0];
	const errori = await apri(page, 'giorno', m);
	await page.emulateMedia({ forcedColors: 'active' });
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await page.evaluate(() => sessionStorage.setItem('finto.chatFileNonSiScrive', '1'));
	await passaAdAntigravity(page);
	const r = page.locator('[data-cambio-ai][data-stato="non-riuscito"]');
	await expect(r).toBeVisible();
	await page.waitForTimeout(900);
	const bordo = await r.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
	expect(bordo).toBeGreaterThan(0);
	await expect(r.getByRole('button', { name: 'Riprova' })).toBeVisible();
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, 'cambio-ai-fallisce-colori-forzati-1440x900.png') });
	expect(errori, 'errori della pagina').toEqual([]);
});

test('più contrasto: la riga e i suoi comandi si vedono', async ({ page }) => {
	const m = MISURE[0];
	const errori = await apri(page, 'giorno', m);
	await page.evaluate(() => document.documentElement.setAttribute('data-contrasto', 'alto'));
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await passaAdAntigravity(page);
	await expect(page.locator('[data-cambio-ai][data-stato="fatto"]')).toBeVisible();
	await page.waitForTimeout(900);
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, 'cambio-ai-contrasto-alto-1440x900.png') });
	await expectNoPageA11yViolations(page);
	expect(errori, 'errori della pagina').toEqual([]);
});
