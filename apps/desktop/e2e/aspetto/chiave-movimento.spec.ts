import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { computer, type ChiaviFinte } from '../personas/computer';
import { campo } from '../aiuti';

// Il movimento della chiave che l'AI chiede (#398, `percorso-v1.8.49`; progetto «movimento-pieno» di playwright.config.ts). Si guarda ciò che si vede, a ogni fotogramma,
// sulla pagina vera, dal gesto:
// - la carta arriva al posto del passo, che sfuma sopra di lei, fuori dal flusso: nessun fotogramma con il turno vuoto, e la lista non salta in fondo;
// - la carta si chiude in un movimento solo (I2 e n3 del secondo giudizio): un contenitore alto quanto lei si stringe fino alla riga mentre lei sfuma dentro; la lista scende
//   in un verso solo (mai un passo indietro), la carta non è tagliata al primo fotogramma, e al suo posto non resta un vuoto. Con «Salva», «Non ora» e «Ferma»;
// - al telefono, col dito (390×844), e al testo al 200% dove la carta non ci sta (320×568).
// Le misure vanno in `screenshot-app-test/chiavi-398/movimento/`; il video del gesto accanto, per `movimento-visibile.mjs`.

const DOVE = resolve(import.meta.dirname, '../../../../screenshot-app-test/chiavi-398/movimento');
const salva = (nome: string, dati: unknown) => {
	mkdirSync(DOVE, { recursive: true });
	writeFileSync(resolve(DOVE, `${nome}.json`), JSON.stringify(dati, null, 1));
};

const CHIAVE = 'sk_test_finta_398_AbCdEf0123456789';

interface Fotogramma {
	t: number;
	/** quanto scorre chi scorre (la lista, o la colonna intera) */
	scorre: number;
	/** la cima dell'ultimo turno in pixel dello schermo, e il suo fondo */
	cima: number;
	fondo: number;
	/** il contenitore che si stringe (se c'è), la carta e la riga */
	posto: number | null;
	carta: number | null;
	cartaAlta: number | null;
	cartaTagliata: boolean;
	riga: number | null;
	passo: number | null;
}

async function apri(page: Page, chiavi: ChiaviFinte = {}, testo200 = false): Promise<void> {
	await page.addInitScript((t200) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		if (t200) localStorage.setItem('reasonance-font-size', 'double');
	}, testo200);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 700,
		chiavi
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
}

async function chiedi(page: Page): Promise<void> {
	await campo(page).fill('PROVA-CHIAVE: fai pagare la riparazione con la carta');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
}

/** Campiona a ogni fotogramma, finché `window.__fermaCampioni` non è vero. */
async function campiona(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as {
			__campioni: unknown[];
			__t0: number;
			__fermaCampioni: boolean;
		};
		w.__campioni = [];
		w.__t0 = 0;
		w.__fermaCampioni = false;
		addEventListener('pointerdown', () => (w.__t0 ||= performance.now()), true);
		addEventListener('keydown', () => (w.__t0 ||= performance.now()), true);
		const passo = () => {
			const lista = document.querySelector('#turni') as HTMLElement | null;
			const colonna = lista ? getComputedStyle(lista).overflowY === 'visible' : false;
			const scroller = (colonna ? lista?.closest('.app__corpo') : lista) as HTMLElement | null;
			const turno = lista?.lastElementChild as HTMLElement | null;
			const r = turno?.getBoundingClientRect();
			const posto = turno?.querySelector('.chiave-chiude') as HTMLElement | null;
			const carta = turno?.querySelector('.chiave') as HTMLElement | null;
			const riga = turno?.querySelector('.chiave-riga') as HTMLElement | null;
			const passoEl = turno?.querySelector('.passo') as HTMLElement | null;
			const op = (e: HTMLElement | null) => (e ? Number(getComputedStyle(e).opacity) : null);
			let tagliata = false;
			if (posto && carta) {
				const pr = posto.getBoundingClientRect();
				const cr = carta.getBoundingClientRect();
				tagliata = cr.bottom > pr.bottom + 1;
			}
			(w.__campioni as unknown[]).push({
				t: performance.now(),
				scorre: scroller?.scrollTop ?? 0,
				cima: r?.top ?? 0,
				fondo: r?.bottom ?? 0,
				posto: posto ? posto.getBoundingClientRect().height : null,
				carta: op(carta),
				cartaAlta: carta ? carta.getBoundingClientRect().height : null,
				cartaTagliata: tagliata,
				riga: op(riga),
				passo: op(passoEl)
			});
			if (!w.__fermaCampioni) requestAnimationFrame(passo);
		};
		requestAnimationFrame(passo);
	});
}
async function leggi(page: Page): Promise<{ t0: number; campioni: Fotogramma[] }> {
	return page.evaluate(() => {
		const w = window as unknown as {
			__campioni: Fotogramma[];
			__t0: number;
			__fermaCampioni: boolean;
		};
		w.__fermaCampioni = true;
		return { t0: w.__t0, campioni: w.__campioni };
	});
}
const carta = (page: Page) => page.locator('#turni .chiave:not(.chiave--via)');

/** Il gesto e i fotogrammi dopo: i salti della cima dell'ultimo turno e di ciò che scorre, e quando ha finito la carta di chiudersi. */
function esamina(d: { t0: number; campioni: Fotogramma[] }) {
	const dopo = d.campioni.filter((c) => c.t >= d.t0);
	const chiuso = dopo.findIndex((c) => c.posto !== null);
	const tratto = chiuso < 0 ? [] : dopo.slice(chiuso);
	const fine = tratto.findIndex((c) => c.posto === null);
	const durante = fine < 0 ? tratto : tratto.slice(0, fine);
	// i passi in su e in giù del fondo del turno: la lista non sale per poi scendere
	const passiFondo = dopo.slice(1).map((c, i) => c.fondo - dopo[i]!.fondo);
	const passiScorre = dopo.slice(1).map((c, i) => c.scorre - dopo[i]!.scorre);
	// ciò che si vede: la cima dell'ultimo turno sullo schermo. Quando la carta si stringe e la lista è in fondo, `scorre` cala (il contenuto scende): è il verso giusto.
	// Il difetto è la cima che sale, per poi scendere (su e giù)
	const passiCima = dopo.slice(1).map((c, i) => c.cima - dopo[i]!.cima);
	const postoAlto = durante.map((c) => c.posto!);
	return {
		fotogrammi: dopo.length,
		durataChiusura: durante.length ? durante.at(-1)!.t - durante[0]!.t : 0,
		primoPosto: postoAlto[0] ?? null,
		primaCarta: durante[0]?.cartaAlta ?? null,
		tagliataAlPrimo: durante[0]?.cartaTagliata ?? false,
		postoMonotono: postoAlto.every((h, i) => i === 0 || h <= postoAlto[i - 1]! + 0.5),
		saliSeguiti: passiScorre.filter((p) => p < -1).length,
		sale: Math.min(0, ...passiScorre),
		saliCima: Math.min(0, ...passiCima),
		scendeCima: Math.max(0, ...passiCima),
		scende: Math.max(0, ...passiScorre),
		passiFondoMin: Math.min(0, ...passiFondo),
		passiFondoMax: Math.max(0, ...passiFondo)
	};
}

/** Una pagina per questa misura, con il dito dove si tocca e il video del gesto accanto alle misure (per `movimento-visibile.mjs`). */
async function nuovaPagina(
	browser: Browser,
	m: { nome: string; width: number; height: number; touch: boolean },
	baseURL: string | undefined,
	gesto: string
) {
	mkdirSync(`${DOVE}/video`, { recursive: true });
	const ctx = await browser.newContext({
		...(baseURL ? { baseURL } : {}),
		viewport: { width: m.width, height: m.height },
		reducedMotion: 'no-preference',
		hasTouch: m.touch,
		isMobile: m.touch,
		recordVideo: {
			dir: `${DOVE}/video`,
			size: { width: Math.min(m.width, 1280), height: Math.min(m.height, 720) }
		}
	});
	const page = await ctx.newPage();
	void gesto;
	return { page, chiudi: () => ctx.close() };
}

const MISURE = [
	{ nome: '1440x900-mouse', width: 1440, height: 900, touch: false, t200: false },
	{ nome: '390x844-dito', width: 390, height: 844, touch: true, t200: false },
	{ nome: '320x568-200', width: 320, height: 568, touch: true, t200: true }
] as const;

for (const m of MISURE) {
	test.describe(`il movimento della chiave a ${m.nome}`, () => {
		test(`la carta arriva al posto del passo e se ne va con «Non ora» in un movimento solo`, async ({
			browser
		}, info) => {
			test.setTimeout(90_000);
			const { page, chiudi } = await nuovaPagina(browser, m, info.project.use.baseURL, 'non-ora');
			await apri(page, {}, m.t200);
			await campiona(page);
			await chiedi(page);
			await expect(carta(page)).toBeVisible({ timeout: 20_000 });
			await page.waitForTimeout(900);
			// arrivo: il fotogramma in cui il passo non c'è più e la carta non c'è ancora non esiste
			const arrivo = (await leggi(page)).campioni;
			const vuoti = arrivo.filter(
				(c) => c.passo === null && c.carta === null && c.fondo > 0 && c.cima > 0
			).length;
			salva(`arrivo-${m.nome}`, { campioni: arrivo.length, vuoti });
			// B1 del giudizio dell'app: la carta entra da trasparente (non compare intera in un fotogramma), sfuma e sale in un verso solo, e il passo che se ne va non resta
			// leggibile sopra la carta quando lei è già piena
			const conCarta = arrivo.filter((c) => c.carta !== null);
			expect(conCarta[0]?.carta, 'la carta compare intera al primo fotogramma').toBeLessThan(0.5);
			expect(
				conCarta.every((c, i) => i === 0 || c.carta! >= conCarta[i - 1]!.carta! - 0.02),
				'l’opacità della carta non scende mentre entra'
			).toBe(true);
			expect(
				conCarta.filter((c) => c.carta! > 0.8 && (c.passo ?? 0) > 0.3).length,
				'il passo resta leggibile sopra la carta già piena'
			).toBe(0);
			// la carta intera, o almeno il suo campo, è in vista e il fuoco è lì (I1)
			await expect(carta(page).locator('input')).toBeFocused();
			await campiona(page);
			const nonOra = carta(page).getByRole('button', { name: 'Non ora' });
			if (m.touch) await nonOra.tap();
			else await nonOra.click();
			await expect(page.locator('#turni .chiave-riga')).toHaveCount(1, { timeout: 5000 });
			await page.waitForTimeout(1200);
			const d = await leggi(page);
			const e = esamina(d);
			salva(`non-ora-${m.nome}`, { ...e, campioni: d.campioni.slice(0, 80) });
			// la carta non è tagliata al primo fotogramma (n3): il contenitore parte alto quanto lei
			expect(e.tagliataAlPrimo, 'carta tagliata in basso al primo fotogramma').toBe(false);
			if (e.primoPosto !== null && e.primaCarta !== null)
				expect(e.primoPosto, 'il contenitore parte alto quanto la carta').toBeGreaterThanOrEqual(
					e.primaCarta - 1
				);
			// si stringe in un verso solo e non resta a metà
			expect(e.postoMonotono, 'il contenitore si stringe senza risalire').toBe(true);
			// ciò che si vede non sale mai (I2): solo giù, o fermo
			expect(e.saliCima, 'il turno è salito durante la chiusura').toBeGreaterThanOrEqual(-4);
			// un movimento solo, breve (`--t-uscita` più un soffio)
			expect(e.durataChiusura).toBeLessThan(520);
			await chiudi();
		});

		test(`«Salva» chiude la carta senza un passo indietro`, async ({ browser }, info) => {
			test.setTimeout(120_000);
			const { page, chiudi } = await nuovaPagina(browser, m, info.project.use.baseURL, 'salva');
			await apri(page, {}, m.t200);
			await chiedi(page);
			await expect(carta(page)).toBeVisible({ timeout: 20_000 });
			await carta(page).getByLabel('La chiave STRIPE_SECRET_KEY').fill(CHIAVE);
			await page.waitForTimeout(500);
			await campiona(page);
			const s = carta(page).getByRole('button', { name: 'Salva' });
			if (m.touch) await s.tap();
			else await s.click();
			await expect(page.locator('#turni .chiave-riga')).toHaveCount(1, { timeout: 5000 });
			await page.waitForTimeout(1200);
			const d = await leggi(page);
			const e = esamina(d);
			salva(`salva-${m.nome}`, { ...e, campioni: d.campioni.slice(0, 80) });
			expect(e.tagliataAlPrimo).toBe(false);
			expect(e.postoMonotono).toBe(true);
			expect(e.saliCima, 'il turno è salito durante la chiusura').toBeGreaterThanOrEqual(-4);
			expect(e.durataChiusura).toBeLessThan(520);
			await chiudi();
		});

		test(`la risposta arriva senza un salto della lista (n2): «Fatto» dopo la chiave`, async ({
			browser
		}, info) => {
			test.setTimeout(120_000);
			const { page, chiudi } = await nuovaPagina(browser, m, info.project.use.baseURL, 'fatto');
			await apri(page, {}, m.t200);
			await chiedi(page);
			await expect(carta(page)).toBeVisible({ timeout: 20_000 });
			await carta(page).getByRole('button', { name: 'Non ora' }).click();
			await expect(page.locator('#turni .chiave-riga')).toHaveCount(1, { timeout: 5000 });
			await page.waitForTimeout(600);
			await campiona(page);
			await expect(page.locator('#turni .turno__esito .fatto')).toBeVisible({ timeout: 20_000 });
			await page.waitForTimeout(900);
			const d = await leggi(page);
			const passiFondo = d.campioni.slice(1).map((c, i) => c.fondo - d.campioni[i]!.fondo);
			const passiScorre = d.campioni.slice(1).map((c, i) => c.scorre - d.campioni[i]!.scorre);
			salva(`fatto-${m.nome}`, {
				passiFondo: passiFondo.filter((p) => Math.abs(p) > 0.5),
				passiScorre: passiScorre.filter((p) => Math.abs(p) > 0.5)
			});
			// nessun fotogramma in cui la lista salta di più di quanto sia alto il turno nuovo in un colpo solo
			const salto = Math.max(...passiScorre.map((p) => Math.abs(p)), 0);
			expect(salto, `salto massimo della lista all'arrivo di «Fatto»: ${salto}px`).toBeLessThan(
				m.t200 ? 140 : 90
			);
			await chiudi();
		});
	});
}
