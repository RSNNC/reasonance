import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo, inMs } from '../aiuti';

// Il movimento di «scrivere mentre l'AI lavora» (#396, `percorso-v1.8.47`; progetto «movimento-pieno» di playwright.config.ts). Si guarda ciò che si vede, a ogni
// fotogramma, sulla pagina vera, dal gesto:
// - il messaggio in attesa sale e sfuma in `--t-medio` (la lista scende con lui);
// - la presa: la riga e il messaggio in attesa sfumano via e si chiudono in `--t-rapido`, il messaggio sale al suo posto in `--t-breve`: tutto il gesto entro ~400 ms
//   (nel disegno 399 ms; nella v1.8.46 erano 934);
// - «Ritira»: il messaggio si chiude in `--t-breve` e il testo arriva nel campo sfumando, non prima che il messaggio sia andato via (due copie piene per un fotogramma);
// - «Ferma» nel campo sfuma dentro in `--t-dissolvenza` e fuori in `--t-uscita`.
// Le misure vanno in `screenshot-app-test/mentre-lavora-396/movimento/`; il video del gesto accanto, per `movimento-visibile.mjs`.

const DOVE = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/mentre-lavora-396/movimento'
);
const salva = (nome: string, dati: unknown) => {
	mkdirSync(DOVE, { recursive: true });
	writeFileSync(resolve(DOVE, `${nome}.json`), JSON.stringify(dati, null, 1));
};

test.use({
	video: { mode: 'on', size: { width: 1280, height: 720 } },
	viewport: { width: 1280, height: 720 }
});

async function apri(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 2000 });
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
	await expect(page.locator('.campo__riga .campo__ferma')).toBeVisible({ timeout: 15_000 });
	await page.waitForTimeout(1500);
}

interface Campione {
	t: number;
	attesa: number | null;
	attesaAlto: number | null;
	preso: number | null;
	presoAlto: number | null;
	ferma: number | null;
	campoOpacita: number;
	lista: number;
}

/** Campiona a ogni fotogramma: il messaggio in attesa, quello preso, «Ferma» nel campo, il campo di testo e lo scorrimento della lista. */
async function campiona(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as { __campioni: unknown[]; __t0: number; __ferma: boolean };
		w.__campioni = [];
		w.__t0 = 0;
		w.__ferma = false;
		addEventListener('pointerdown', () => (w.__t0 ||= performance.now()), true);
		addEventListener('keydown', () => (w.__t0 ||= performance.now()), true);
		const passo = () => {
			const a = document.querySelector('#turni .attesa:not(.attesa--presa)');
			const p = document.querySelector('#turni .attesa--presa');
			const f = document.querySelector('.campo__ferma');
			const c = document.querySelector('#domanda') as HTMLElement | null;
			(w.__campioni as unknown[]).push({
				t: performance.now(),
				attesa: a ? Number(getComputedStyle(a).opacity) : null,
				attesaAlto: a ? a.getBoundingClientRect().height : null,
				preso: p ? Number(getComputedStyle(p).opacity) : null,
				presoAlto: p ? p.getBoundingClientRect().height : null,
				ferma: f ? Number(getComputedStyle(f).opacity) : null,
				campoOpacita: c ? Number(getComputedStyle(c).opacity) : 1,
				lista: document.querySelector('#turni')?.scrollTop ?? 0
			});
			if (!w.__ferma) requestAnimationFrame(passo);
		};
		requestAnimationFrame(passo);
	});
}
async function leggi(page: Page): Promise<{ t0: number; campioni: Campione[] }> {
	return page.evaluate(() => {
		const w = window as unknown as { __campioni: Campione[]; __t0: number; __ferma: boolean };
		w.__ferma = true;
		return { t0: w.__t0, campioni: w.__campioni };
	});
}
/** Da quando (ms dal gesto) a quando una serie cambia: il primo e l'ultimo campione diverso da quello di prima. */
function durata(
	campioni: Campione[],
	t0: number,
	chiave: keyof Campione
): { da: number; a: number } | null {
	const v = campioni.map((c) => c[chiave] as number | null);
	let da = -1;
	let a = -1;
	for (let i = 1; i < v.length; i++) {
		if (v[i] !== v[i - 1] && !(v[i] == null && v[i - 1] == null)) {
			if (da < 0) da = campioni[i]!.t;
			a = campioni[i]!.t;
		}
	}
	return da < 0 ? null : { da: Math.round(da - t0), a: Math.round(a - t0) };
}
/**
 * Un'uscita: dal primo campione in cui la serie scende sotto 1 (da 1) a quello in cui non c'è più (o arriva a 0). Un'entrata: dal primo in cui compare al primo in cui è a 1.
 * Le sole parti che il gesto muove, senza ciò che la serie fa dopo (altri messaggi, il lavoro che va avanti).
 */
function uscita(
	campioni: Campione[],
	t0: number,
	chiave: keyof Campione
): { da: number; a: number } | null {
	const v = campioni.map((c) => c[chiave] as number | null);
	const i = v.findIndex((x, k) => k > 0 && v[k - 1] === 1 && x !== null && x < 1);
	if (i < 0) return null;
	const j = v.findIndex((x, k) => k > i && (x === null || x === 0));
	return j < 0 ? null : { da: Math.round(campioni[i]!.t - t0), a: Math.round(campioni[j]!.t - t0) };
}
function entrata(
	campioni: Campione[],
	t0: number,
	chiave: keyof Campione
): { da: number; a: number } | null {
	const v = campioni.map((c) => c[chiave] as number | null);
	const i = v.findIndex((x) => x !== null);
	if (i < 0) return null;
	const j = v.findIndex((x, k) => k >= i && x === 1);
	return j < 0 ? null : { da: Math.round(campioni[i]!.t - t0), a: Math.round(campioni[j]!.t - t0) };
}

test('il messaggio in attesa sale e sfuma in --t-medio; la lista scende con lui', async ({
	page
}) => {
	await apri(page);
	await campiona(page);
	await campo(page).fill('Già che ci sei, metti anche il numero di telefono in alto.');
	await campo(page).press('Enter');
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(1);
	await page.waitForTimeout(800);
	const { t0, campioni } = await leggi(page);
	const medio = await page.evaluate(() =>
		getComputedStyle(document.documentElement).getPropertyValue('--t-medio')
	);
	const d = entrata(campioni, t0, 'attesa')!;
	salva('invio', {
		medio: inMs(medio),
		attesa: d,
		campioni: campioni
			.filter((c) => c.attesa !== null)
			.map((c) => [
				Math.round(c.t - t0),
				c.attesa,
				Math.round(c.attesaAlto ?? 0),
				Math.round(c.lista)
			])
	});
	expect(d, 'il messaggio arriva').not.toBeNull();
	// entra dal gesto in pochi fotogrammi e finisce entro --t-medio (più due fotogrammi)
	expect(d.da).toBeLessThan(120);
	expect(d.a - d.da).toBeLessThanOrEqual(inMs(medio) + 100);
	expect(d.a - d.da).toBeGreaterThanOrEqual(inMs(medio) - 100);
});

test('la presa: il messaggio in attesa sfuma via e quello preso sale al suo posto, tutto entro ~400 ms', async ({
	page
}) => {
	await apri(page);
	await campo(page).fill('Già che ci sei, metti anche il numero di telefono in alto.');
	await campo(page).press('Enter');
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(1);
	// si campiona un attimo prima della presa (il computer finto legge la fila al risultato dello strumento: 8 s dall'invio della domanda)
	await campiona(page);
	await expect(page.locator('#turni .attesa--presa')).toHaveCount(1, { timeout: 20_000 });
	await page.waitForTimeout(600);
	const { campioni } = await leggi(page);
	const rapido = inMs(
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--t-rapido')
		)
	);
	const breve = inMs(
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--t-breve')
		)
	);
	// l'attesa se ne va (da 1 verso 0), il preso arriva (da niente a 1): ognuno col suo tempo, e tutto il gesto insieme
	const base = campioni[0]!.t;
	const esce = uscita(campioni, base, 'attesa');
	const sale = entrata(campioni, base, 'preso');
	salva('presa', {
		rapido,
		breve,
		esce,
		sale,
		campioni: campioni
			.filter((c) => c.attesa !== null || c.preso !== null)
			.map((c) => [
				Math.round(c.t - base),
				c.attesa,
				Math.round(c.attesaAlto ?? 0),
				c.preso,
				Math.round(c.presoAlto ?? 0)
			])
	});
	expect(esce, 'l’attesa se ne va').not.toBeNull();
	expect(sale, 'il messaggio preso arriva').not.toBeNull();
	// l'attesa si chiude in --t-rapido (più un paio di fotogrammi), il preso entra in --t-breve; tutto il gesto in meno di ~mezzo secondo
	expect(esce!.a - esce!.da).toBeLessThanOrEqual(rapido + 80);
	expect(sale!.a - sale!.da).toBeLessThanOrEqual(breve + 80);
	expect(Math.max(esce!.a, sale!.a) - Math.min(esce!.da, sale!.da)).toBeLessThanOrEqual(450);
});

test('«Ritira»: il messaggio si chiude in --t-breve e il testo arriva nel campo sfumando, dopo', async ({
	page
}) => {
	await apri(page);
	await campo(page).fill('Già che ci sei, metti anche il numero di telefono in alto.');
	await campo(page).press('Enter');
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(1);
	await page.waitForTimeout(700);
	await campiona(page);
	await page.locator('#turni .attesa').getByRole('button', { name: 'Ritira', exact: true }).click();
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
	await page.waitForTimeout(700);
	const { t0, campioni } = await leggi(page);
	const breve = inMs(
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--t-breve')
		)
	);
	const esce = uscita(campioni, t0, 'attesa');
	salva('ritira-esce', { breve, esce });
	expect(esce).not.toBeNull();
	expect(esce!.a - esce!.da).toBeLessThanOrEqual(breve + 100);
	// il testo arriva nel campo (sfuma da 0 a 1) dopo che il messaggio ha cominciato ad andar via: mai due copie piene insieme
	const v = campioni.map((c) => c.campoOpacita);
	const k = v.findIndex((x) => x < 1);
	const f = k < 0 ? -1 : v.findIndex((x, n) => n > k && x === 1);
	const arriva =
		k < 0 || f < 0
			? null
			: { da: Math.round(campioni[k]!.t - t0), a: Math.round(campioni[f]!.t - t0) };
	salva('ritira', { breve, esce, arriva });
	expect(arriva, 'il testo arriva nel campo sfumando').not.toBeNull();
	expect(arriva!.da).toBeGreaterThanOrEqual(esce!.da);
	expect(arriva!.a - arriva!.da).toBeLessThanOrEqual(breve + 100);
});

test('«Ferma» nel campo sfuma dentro in --t-dissolvenza e fuori in --t-uscita', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 2000 });
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await campiona(page);
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
	await expect(page.locator('.campo__riga .campo__ferma')).toBeVisible({ timeout: 15_000 });
	await page.waitForTimeout(800);
	const { t0, campioni } = await leggi(page);
	const diss = inMs(
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--t-dissolvenza')
		)
	);
	const dentro = durata(campioni, t0, 'ferma');
	salva('ferma-dentro', { dissolvenza: diss, dentro });
	expect(dentro).not.toBeNull();
	expect(dentro!.a - dentro!.da).toBeGreaterThan(diss * 0.6);
	expect(dentro!.a - dentro!.da).toBeLessThanOrEqual(diss + 120);
	// e fuori, a turno finito
	await campiona(page);
	await expect(page.locator('.campo__riga .campo__ferma')).toHaveCount(0, { timeout: 25_000 });
	const fuori = await leggi(page);
	const uscita = inMs(
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--t-uscita')
		)
	);
	const via = durata(fuori.campioni, fuori.t0 || fuori.campioni[0]!.t, 'ferma');
	salva('ferma-fuori', { uscita, via });
	expect(via).not.toBeNull();
	expect(via!.a - via!.da).toBeLessThanOrEqual(uscita + 120);
});
