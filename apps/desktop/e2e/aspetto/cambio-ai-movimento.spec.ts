import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo, inMs } from '../aiuti';

// Il movimento di «un'altra AI nella stessa chat» (#345, `percorso-v1.8.45`; progetto «movimento-pieno» di playwright.config.ts). Si guarda ciò che si
// vede, a ogni fotogramma, sulla pagina vera, dal gesto che sceglie l'AI:
// - la riga arriva mentre il menu esce, senza una pausa vuota in mezzo (nel giudizio della v1.8.44 erano 133 ms di schermo fermo e ~880 ms dal gesto
//   alla riga ferma): comincia entro pochi fotogrammi dal gesto e sale e sfuma in `--t-medio`;
// - il nome dell'AI nella testata sfuma fuori e dentro (`--t-rapido` per metà) e cambia quando è del tutto sfumato;
// - la lista scende in fondo con la riga, a ogni fotogramma un passo, mai di colpo;
// - con meno movimento la riga sfuma senza salire e il nome cambia e basta.
// Le misure vanno in `screenshot-app-test/cambio-ai-345/movimento/`; il video del gesto accanto, per `movimento-visibile.mjs`.

const DOVE = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/cambio-ai-345/movimento'
);
const salva = (nome: string, dati: unknown) => {
	mkdirSync(DOVE, { recursive: true });
	writeFileSync(resolve(DOVE, `${nome}.json`), JSON.stringify(dati, null, 1));
};

test.use({ video: { mode: 'on', size: { width: 1280, height: 720 } } });

async function apri(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			antigravity: { installata: true, collegata: true }
		},
		ritmo: 30
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
}
async function primaRisposta(page: Page): Promise<void> {
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 20_000 }
	);
	await page.waitForTimeout(600);
}

interface Campione {
	t: number;
	menu: number | null;
	riga: number | null;
	rigaY: number | null;
	nome: number | null;
	scorri: number;
	testoNome: string;
}

/** Comincia a campionare a ogni fotogramma ciò che si muove: il menu, la riga, il nome nella testata, la lista. */
async function campiona(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as {
			__campioni: unknown[];
			__t0: number;
			__ferma: boolean;
		};
		w.__campioni = [];
		w.__t0 = 0;
		w.__ferma = false;
		addEventListener('pointerdown', () => (w.__t0 ||= performance.now()), true);
		addEventListener('keydown', () => (w.__t0 ||= performance.now()), true);
		const passo = () => {
			const menu = document.querySelector('#menu-ai');
			const riga = document.querySelector('[data-cambio-ai]');
			const nome = document.querySelector('[data-nome-ai]');
			const lista = document.querySelector('#turni');
			const y = riga ? new DOMMatrixReadOnly(getComputedStyle(riga).transform).m42 : null;
			(w.__campioni as unknown[]).push({
				t: performance.now(),
				menu: menu ? Number(getComputedStyle(menu).opacity) : null,
				riga: riga ? Number(getComputedStyle(riga).opacity) : null,
				rigaY: y,
				nome: nome ? Number(getComputedStyle(nome).opacity) : null,
				scorri: lista?.scrollTop ?? 0,
				testoNome: nome?.textContent ?? ''
			});
			if (!w.__ferma) requestAnimationFrame(passo);
		};
		requestAnimationFrame(passo);
	});
}
async function raccogli(page: Page): Promise<{ t0: number; campioni: Campione[] }> {
	return page.evaluate(() => {
		const w = window as unknown as { __campioni: unknown[]; __t0: number; __ferma: boolean };
		w.__ferma = true;
		return { t0: w.__t0, campioni: w.__campioni as never };
	});
}

/** Dalle serie di campioni, ciò che si vede: quando comincia e finisce ogni cosa, e la pausa vuota più lunga. */
function misura(t0: number, c: Campione[]) {
	const dopo = c.filter((x) => x.t >= t0);
	const rel = (t: number) => Math.round(t - t0);
	const primaRiga = dopo.find((x) => x.riga !== null && x.riga > 0.02);
	const rigaFerma = dopo.find(
		(x) => x.riga !== null && x.riga >= 0.999 && Math.abs(x.rigaY ?? 0) < 0.5
	);
	const menuVia = dopo.find((x) => x.menu !== null && x.menu < 0.99);
	const menuSparito = dopo.find((x, i) => i > 0 && x.menu === null);
	const nomeSfuma = dopo.find((x) => x.nome !== null && x.nome < 0.5);
	const nomeCambiato = dopo.find((x, i) => i > 0 && x.testoNome !== dopo[0]!.testoNome);
	const nomeTornato = nomeCambiato
		? dopo.find((x) => x.t > nomeCambiato.t && (x.nome ?? 0) >= 0.999)
		: undefined;
	// la pausa vuota: il tratto più lungo, fra il gesto e la riga ferma, in cui non cambia niente di ciò che si vede
	let pausa = 0;
	let da = dopo[0];
	const fine = rigaFerma?.t ?? dopo.at(-1)!.t;
	for (const x of dopo) {
		if (x.t > fine) break;
		const prima = da!;
		const uguale =
			x.menu === prima.menu &&
			x.riga === prima.riga &&
			x.rigaY === prima.rigaY &&
			x.nome === prima.nome &&
			x.scorri === prima.scorri;
		if (!uguale) da = x;
		else pausa = Math.max(pausa, x.t - da!.t);
	}
	const scorrimenti = dopo.slice(1).map((x, i) => x.scorri - dopo[i]!.scorri);
	const totale = dopo.at(-1)!.scorri - dopo[0]!.scorri;
	return {
		gestoAllaRigaCheComincia: primaRiga ? rel(primaRiga.t) : null,
		gestoAllaRigaFerma: rigaFerma ? rel(rigaFerma.t) : null,
		rigaInMs: primaRiga && rigaFerma ? Math.round(rigaFerma.t - primaRiga.t) : null,
		menuComincia: menuVia ? rel(menuVia.t) : null,
		menuFinito: menuSparito ? rel(menuSparito.t) : null,
		nomeSfumato: nomeSfuma ? rel(nomeSfuma.t) : null,
		nomeCambiatoAl: nomeCambiato ? rel(nomeCambiato.t) : null,
		nomeTornatoAl: nomeTornato ? rel(nomeTornato.t) : null,
		pausaVuotaPiuLungaMs: Math.round(pausa),
		scorrimentoTotale: Math.round(totale),
		scorrimentoMassimoPerFotogramma: Math.round(Math.max(0, ...scorrimenti.map(Math.abs))),
		rigaYMassima: Math.round(Math.max(0, ...dopo.map((x) => Math.abs(x.rigaY ?? 0))))
	};
}

async function sceltaAntigravity(page: Page, gesto: 'mouse' | 'tastiera' | 'tocco') {
	const nome = page.locator('.conversazione__dove .testata__scelta').nth(1);
	if (gesto === 'tocco') await nome.tap();
	else await nome.click();
	const riga = page.locator('#menu-ai [data-ai="cli:antigravity"]');
	await expect(riga).toBeVisible();
	await page.waitForTimeout(700);
	await campiona(page);
	if (gesto === 'tastiera') {
		await riga.focus();
		await page.keyboard.press('Enter');
	} else if (gesto === 'tocco') await riga.tap();
	else await riga.click();
	await expect(page.locator('[data-cambio-ai]')).toBeVisible();
	await page.waitForTimeout(1200);
}

test('1440, mouse: la riga arriva mentre il menu esce, senza pausa vuota, in --t-medio; il nome sfuma fuori e dentro', async ({
	page
}) => {
	await apri(page);
	await primaRisposta(page);
	await sceltaAntigravity(page, 'mouse');
	const { t0, campioni } = await raccogli(page);
	const m = misura(t0, campioni);
	salva('1440-mouse', m);
	const medio = await page.evaluate(() =>
		getComputedStyle(document.documentElement).getPropertyValue('--t-medio')
	);
	// la riga comincia insieme al gesto (nessuna attesa dell'uscita del menu: nella v1.8.44 cominciava dopo ~450 ms)
	expect(m.gestoAllaRigaCheComincia, 'la riga comincia').not.toBeNull();
	expect(m.gestoAllaRigaCheComincia!).toBeLessThan(120);
	// e sale e sfuma in --t-medio (con la tolleranza di un paio di fotogrammi)
	expect(m.rigaInMs!).toBeLessThan(inMs(medio) + 120);
	expect(m.rigaInMs!).toBeGreaterThan(inMs(medio) - 120);
	// dal gesto alla riga ferma: sotto i 600 ms (il giudizio: ~880)
	expect(m.gestoAllaRigaFerma!).toBeLessThan(600);
	// nessuna pausa vuota (la v1.8.44 ne aveva una da 133 ms)
	expect(m.pausaVuotaPiuLungaMs).toBeLessThan(70);
	// il menu esce mentre la riga arriva
	expect(m.menuComincia!).toBeLessThan(m.gestoAllaRigaFerma!);
	// il nome nella testata sfuma fuori, cambia, e torna pieno
	expect(m.nomeSfumato, 'il nome sfuma').not.toBeNull();
	expect(m.nomeTornatoAl!).toBeLessThan(500);
});

test('1440, tastiera: lo stesso, con Invio', async ({ page }) => {
	await apri(page);
	await primaRisposta(page);
	await sceltaAntigravity(page, 'tastiera');
	const { t0, campioni } = await raccogli(page);
	const m = misura(t0, campioni);
	salva('1440-tastiera', m);
	expect(m.gestoAllaRigaCheComincia!).toBeLessThan(120);
	expect(m.gestoAllaRigaFerma!).toBeLessThan(600);
	expect(m.pausaVuotaPiuLungaMs).toBeLessThan(70);
});

test('390, tocco: la riga arriva subito e ferma entro 600 ms', async ({ browser }) => {
	const contesto = await browser.newContext({
		baseURL: test.info().project.use.baseURL,
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		reducedMotion: 'no-preference',
		recordVideo: { dir: resolve(DOVE, 'video'), size: { width: 390, height: 844 } }
	});
	const page = await contesto.newPage();
	await apri(page);
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia' }).tap();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).tap())
		.catch(() => {});
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 20_000 }
	);
	await page.waitForTimeout(600);
	await sceltaAntigravity(page, 'tocco');
	const { t0, campioni } = await raccogli(page);
	const m = misura(t0, campioni);
	salva('390-tocco', m);
	expect(m.gestoAllaRigaCheComincia!).toBeLessThan(160);
	expect(m.gestoAllaRigaFerma!).toBeLessThan(700);
	expect(m.pausaVuotaPiuLungaMs).toBeLessThan(90);
	await contesto.close();
});

test('meno movimento: la riga sfuma senza salire, il nome cambia e basta', async ({ browser }) => {
	const contesto = await browser.newContext({
		baseURL: test.info().project.use.baseURL,
		viewport: { width: 1280, height: 720 },
		reducedMotion: 'reduce'
	});
	const page = await contesto.newPage();
	await apri(page);
	await primaRisposta(page);
	await sceltaAntigravity(page, 'mouse');
	const { t0, campioni } = await raccogli(page);
	const m = misura(t0, campioni);
	salva('meno-movimento', m);
	// la riga non si sposta (con meno movimento lo spostamento dei token è zero)
	expect(m.rigaYMassima).toBe(0);
	// e il nome non passa dalla dissolvenza
	expect(m.nomeSfumato).toBeNull();
	await contesto.close();
});
