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

async function apri(page: Page, extra: { ritiroTardi?: boolean } = {}): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 2000,
		...extra
	});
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

test('la presa: la riga e il passo sfumano, poi LO STESSO messaggio sale al suo posto (il gesto del disegno), mai due copie, tutto entro ~400 ms', async ({
	page
}, info) => {
	await apri(page);
	await campo(page).fill('Già che ci sei, metti anche il numero di telefono in alto.');
	await campo(page).press('Enter');
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(1);
	// si campiona un attimo prima della presa (il computer finto legge la fila al risultato dello strumento: 8 s dall'invio della domanda)
	await page.evaluate(() => {
		const w = window as unknown as { __p: unknown[]; __fine: boolean };
		w.__p = [];
		w.__fine = false;
		const passo = () => {
			const vis = (el: Element | null) =>
				!!el &&
				getComputedStyle(el).display !== 'none' &&
				getComputedStyle(el).visibility !== 'hidden' &&
				!(el as HTMLElement).hidden;
			const a = document.querySelector('#turni .attesa:not(.attesa--presa)');
			const p = document.querySelector('#turni .attesa--presa');
			const sotto = a?.querySelector('.attesa__sotto');
			const pas = document.querySelector('#turni .passo');
			(w.__p as unknown[]).push({
				t: performance.now(),
				attesa: vis(a),
				attesaTop: a ? a.getBoundingClientRect().top : null,
				sotto: sotto ? Number(getComputedStyle(sotto).opacity) : null,
				preso: vis(p),
				presoTop: vis(p) ? p!.getBoundingClientRect().top : null,
				presoOpacita: vis(p) ? Number(getComputedStyle(p!).opacity) : null,
				presoFondo: vis(p) ? p!.getBoundingClientRect().bottom : null,
				passo: pas ? Number(getComputedStyle(pas).opacity) : null,
				passoTop: pas ? pas.getBoundingClientRect().top : null,
				passoFondo: pas ? pas.getBoundingClientRect().bottom : null,
				campoAlto:
					(document.querySelector('#domanda') as HTMLElement | null)?.getBoundingClientRect().top ??
					null,
				listaScroll: document.querySelector('#turni')?.scrollTop ?? null,
				listaAltezza: document.querySelector('#turni')?.scrollHeight ?? null,
				primoTurnoAlto: document.querySelector('#turni > li')?.getBoundingClientRect().top ?? null
			});
			if (!w.__fine) requestAnimationFrame(passo);
		};
		requestAnimationFrame(passo);
	});
	await expect(page.locator('#turni .attesa--presa')).toHaveCount(1, { timeout: 20_000 });
	await page.waitForTimeout(900);
	interface Pres {
		t: number;
		attesa: boolean;
		attesaTop: number | null;
		sotto: number | null;
		preso: boolean;
		presoTop: number | null;
		presoOpacita: number | null;
		presoFondo: number | null;
		passo: number | null;
		passoTop: number | null;
		passoFondo: number | null;
		campoAlto: number | null;
		listaScroll: number | null;
		listaAltezza: number | null;
		primoTurnoAlto: number | null;
	}
	const campioni = await page.evaluate(() => {
		const w = window as unknown as { __p: unknown[]; __fine: boolean };
		w.__fine = true;
		return w.__p as Pres[];
	});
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
	// il gesto comincia quando la riga di stato comincia a sfumare; finisce quando il messaggio preso è fermo al suo posto
	const i0 = campioni.findIndex((c) => c.sotto !== null && c.sotto < 1);
	const iPreso = campioni.findIndex((c) => c.preso);
	expect(i0, 'la riga di stato sfuma').toBeGreaterThanOrEqual(0);
	expect(iPreso, 'il messaggio preso si vede').toBeGreaterThan(i0);
	const t0 = campioni[i0]!.t;
	const finale = campioni.at(-1)!.presoTop!;
	const mosso = campioni.filter((c) => c.preso && Math.abs(c.presoTop! - finale) > 1);
	const fermoAlle = mosso.length ? Math.round(mosso.at(-1)!.t - t0) : null;
	// mai due copie: il messaggio in attesa e quello preso non si vedono insieme in nessun fotogramma
	const due = campioni.filter((c) => c.attesa && c.preso).map((c) => Math.round(c.t - t0));
	// i testi non si sovrappongono mai: il passo non ricompare sotto il messaggio che lo sta ancora attraversando (si vedono tutti e due, più di un decimo, e i loro rettangoli si incrociano)
	const sovrapposti = campioni
		.filter(
			(c) =>
				c.preso &&
				(c.presoOpacita ?? 0) > 0.1 &&
				(c.passo ?? 0) > 0.1 &&
				c.presoTop! < c.passoFondo! &&
				c.passoTop! < c.presoFondo!
		)
		.map((c) => Math.round(c.t - t0));
	// il passo sfuma (1 → 0) e ricompare (0 → 1)
	const passo = campioni.map((c) => c.passo).filter((x): x is number => x !== null);
	const minPasso = Math.min(...passo);
	// il messaggio sale: parte da sotto (dove stava «in attesa») e arriva sopra il passo
	const parte = campioni[iPreso]!.presoTop!;
	const attesaTop = [...campioni.slice(0, iPreso)]
		.reverse()
		.find((c) => c.attesaTop !== null)!.attesaTop!;
	const passoRicompare = campioni.find(
		(c, k) => k > iPreso && c.passo !== null && c.passo > 0.1 && c.passo < 1
	);
	salva(
		`presa-fotogrammi-${info.repeatEachIndex}`,
		campioni.map((c) => ({ ...c, t: Math.round(c.t - t0) }))
	);
	salva('presa-flip', {
		rapido,
		breve,
		sfumaFino: Math.round(campioni.find((c, k) => k > i0 && c.preso)!.t - t0),
		fermoAlle,
		minPasso,
		parte,
		attesaTop,
		finale,
		due,
		sovrapposti,
		passoRicompareAlle: passoRicompare ? Math.round(passoRicompare.t - t0) : null
	});
	expect(due, 'fotogrammi con due copie del messaggio').toEqual([]);
	expect(sovrapposti, 'fotogrammi con il passo sopra il messaggio che sale').toEqual([]);
	expect(minPasso, 'il passo sfuma').toBeLessThan(0.25);
	expect(passo.at(-1), 'e ricompare').toBe(1);
	// il messaggio preso parte da dove stava (la cima di «in attesa») e arriva al suo posto (sopra il passo)
	expect(Math.abs(parte - attesaTop)).toBeLessThanOrEqual(3);
	// il percorso va da `parte` a `finale` senza andare oltre e tornare indietro (la chat in fondo scende di quanto il posto si accorcia: con un'altra curva il messaggio saliva e riscendeva)
	const alto = Math.max(parte, finale) + 6;
	const basso = Math.min(parte, finale) - 6;
	const fuori = campioni
		.filter((c) => c.preso && (c.presoTop! > alto || c.presoTop! < basso))
		.map((c) => [Math.round(c.t - t0), Math.round(c.presoTop!)]);
	expect(fuori, 'fotogrammi fuori dal percorso da `parte` a `finale`').toEqual([]);
	expect(fermoAlle, 'il messaggio sale').not.toBeNull();
	// il gesto in tutto: la riga sfuma in --t-rapido, il messaggio sale in --t-breve (nel disegno 366 ms)
	expect(fermoAlle!).toBeLessThanOrEqual(rapido + breve + 100);
});

test('la presa con meno movimento: nessuno spostamento (né trasformazioni né margini che cambiano), mai due copie, lo stato finale è quello giusto', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await apri(page);
	await campo(page).fill('Già che ci sei, metti anche il numero di telefono in alto.');
	await campo(page).press('Enter');
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(1);
	await page.evaluate(() => {
		const w = window as unknown as { __r: unknown[]; __fine: boolean };
		w.__r = [];
		w.__fine = false;
		const passo = () => {
			const a = document.querySelector('#turni .attesa:not(.attesa--presa)');
			const p = document.querySelector('#turni .attesa--presa');
			const vis = (el: Element | null) =>
				!!el &&
				getComputedStyle(el).display !== 'none' &&
				getComputedStyle(el).visibility !== 'hidden';
			(w.__r as unknown[]).push({
				due: vis(a) && vis(p),
				mossa: p
					? getComputedStyle(p).transform !== 'none' ||
						parseFloat(getComputedStyle(p).marginBottom) !== 0
					: false,
				animazioni: p ? p.getAnimations().length : 0
			});
			if (!w.__fine) requestAnimationFrame(passo);
		};
		requestAnimationFrame(passo);
	});
	await expect(page.locator('#turni .attesa--presa')).toHaveCount(1, { timeout: 20_000 });
	await page.waitForTimeout(700);
	const r = await page.evaluate(() => {
		const w = window as unknown as {
			__r: { due: boolean; mossa: boolean; animazioni: number }[];
			__fine: boolean;
		};
		w.__fine = true;
		return w.__r;
	});
	expect(
		r.filter((x) => x.due),
		'fotogrammi con due copie'
	).toEqual([]);
	expect(
		r.filter((x) => x.mossa || x.animazioni > 0),
		'fotogrammi con uno spostamento'
	).toEqual([]);
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(0);
	await expect(page.locator('#turni .attesa--presa .turno__domanda')).toHaveText(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
});

test('«Ritira» dopo che la CLI ha già letto il messaggio (movimento pieno, dove la presa dura): il messaggio è nella risposta una volta sola, anche nel file della chat', async ({
	page
}) => {
	await apri(page, { ritiroTardi: true });
	// la CLI ha detto che cosa sa fare (`system/init`): il messaggio va alla sua fila, e «Ritira» glielo chiede
	await expect(page.locator('#turni .passo__frase').last()).toContainText('index.html', {
		timeout: 20_000
	});
	await campo(page).fill('Già che ci sei, metti anche il numero di telefono in alto.');
	await campo(page).press('Enter');
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(1);
	await page.locator('#turni .attesa').getByRole('button', { name: 'Ritira', exact: true }).click();
	await expect(page.locator('#turni .attesa--presa')).toHaveCount(1);
	// la presa dura (la riga sfuma, il messaggio sale): l'esito del ritiro arriva mentre il messaggio è ancora «presa», e non ne fa una seconda copia
	await page.waitForTimeout(1500);
	await expect(page.locator('#turni .attesa--presa')).toHaveCount(1);
	const nelFile = await page.evaluate(() => {
		const a = JSON.parse(localStorage.getItem('finto.archivio') ?? '{"chats":{}}') as {
			chats: Record<string, { messages: { blocks: { kind: string }[] }[] }>;
		};
		return Object.values(a.chats).flatMap((c) =>
			c.messages.flatMap((m) => m.blocks.filter((b) => b.kind === 'preso'))
		).length;
	});
	expect(nelFile).toBe(1);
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

// ---------- «Ferma e manda ora»: niente stato falso, e il gesto del disegno (#396, giudizio dell'app 1) ----------

interface Fotogramma {
	t: number;
	/** «Ferma» c'è nel campo */
	ferma: boolean;
	/** L'invito del campo è quello di quando nessuno lavora */
	riposo: boolean;
	/** Il messaggio in attesa sta sopra l'esito del turno fermato (nello stesso turno) */
	sopraLEsito: boolean;
	/** L'opacità del messaggio in attesa (1 se non c'è) */
	attesaOpacita: number;
	/** Quanti turni (domande) ci sono, e l'opacità dell'ultimo */
	turni: number;
	ultimoOpacita: number;
	/** C'è l'esito «Fermato» del turno di prima */
	esito: boolean;
	/** Il turno di adesso lavora (ha il passo) */
	lavora: boolean;
	/** Il messaggio scelto sta sfumando sul posto dal clic (`data-sfuma`), senza aspettare la CLI */
	sfuma: boolean;
	/** L'esito del turno fermato: la sua opacità e dove sta (in alto), e dove sta il turno nuovo */
	esitoOpacita: number;
	esitoAlto: number;
	ultimoAlto: number;
	/** Dove sta la chat, scorrendo (`scrollTop` della lista): la discesa in fondo del turno nuovo */
	scorre: number;
}

async function campionaIlPassaggio(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as { __f: unknown[]; __t0: number; __fine: boolean };
		w.__f = [];
		w.__t0 = 0;
		w.__fine = false;
		addEventListener('pointerdown', () => (w.__t0 ||= performance.now()), true);
		addEventListener('keydown', () => (w.__t0 ||= performance.now()), true);
		const passo = () => {
			const c = document.querySelector('#domanda') as HTMLTextAreaElement | null;
			const turni = [...document.querySelectorAll('#turni > li.turno:not(.attesa)')];
			const ultimo = turni.at(-1) as HTMLElement | undefined;
			let sopra = false;
			for (const li of turni) {
				const a = li.querySelector('.attesa:not(.attesa--presa)');
				const e = li.querySelector('.turno__esito');
				// sopra l'esito = si vedono tutti e due (più di un quarto: l'ultimo fotogramma di una sfumatura non conta), e lui sta più in alto
				if (a && e && a.getBoundingClientRect().top < e.getBoundingClientRect().top)
					if (
						Number(getComputedStyle(a).opacity) > 0.25 &&
						Number(getComputedStyle(e).opacity) > 0.25
					)
						sopra = true;
			}
			(w.__f as unknown[]).push({
				t: performance.now(),
				ferma: !!document.querySelector('.campo__ferma'),
				riposo: (c?.placeholder ?? '').startsWith('Chiedi una modifica'),
				sopraLEsito: sopra,
				attesaOpacita: Math.min(
					1,
					...[...document.querySelectorAll('#turni .attesa:not(.attesa--presa)')].map((a) =>
						Number(getComputedStyle(a).opacity)
					)
				),
				turni: turni.length,
				ultimoOpacita: ultimo ? Number(getComputedStyle(ultimo).opacity) : 0,
				esito: !!document.querySelector('#turni .turno__esito'),
				lavora: !!document.querySelector('#turni .passo'),
				sfuma: !!document.querySelector('#turni .attesa[data-sfuma]'),
				esitoOpacita: (() => {
					const e = document.querySelector('#turni .turno__esito');
					return e ? Number(getComputedStyle(e).opacity) : 0;
				})(),
				esitoAlto:
					Math.round(
						(document.querySelector('#turni .turno__esito')?.getBoundingClientRect().top ?? 0) * 10
					) / 10,
				ultimoAlto: Math.round((ultimo?.getBoundingClientRect().top ?? 0) * 10) / 10,
				scorre:
					Math.round(
						(() => {
							let el = document.querySelector('#turni') as HTMLElement | null;
							while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY))
								el = el.parentElement;
							return el?.scrollTop ?? 0;
						})() * 10
					) / 10
			});
			if (!w.__fine) requestAnimationFrame(passo);
		};
		requestAnimationFrame(passo);
	});
}
async function leggiIlPassaggio(page: Page): Promise<{ t0: number; f: Fotogramma[] }> {
	return page.evaluate(() => {
		const w = window as unknown as { __f: Fotogramma[]; __t0: number; __fine: boolean };
		w.__fine = true;
		return { t0: w.__t0, f: w.__f };
	});
}

for (const [nome, vista, tocco] of [
	['mouse 1440', { width: 1440, height: 900 }, false],
	['tocco 390', { width: 390, height: 844 }, true]
] as const)
	test(`«Ferma e manda ora» (${nome}): il campo non dice mai che nessuno lavora, il messaggio non sta mai sopra l'esito, e il gesto è quello del disegno`, async ({
		browser
	}, info) => {
		const contesto = await browser.newContext({
			viewport: vista,
			hasTouch: tocco,
			isMobile: tocco,
			reducedMotion: 'no-preference',
			recordVideo: { dir: info.outputDir, size: { width: vista.width, height: vista.height } }
		});
		const page = await contesto.newPage();
		await apri(page);
		await campo(page).fill('Già che ci sei, metti anche il numero di telefono in alto.');
		await campo(page).press('Enter');
		await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(1);
		await page.waitForTimeout(700);
		await campiona(page);
		await campionaIlPassaggio(page);
		const bottone = page
			.locator('#turni .attesa')
			.getByRole('button', { name: 'Ferma e manda ora', exact: true });
		if (tocco) await bottone.tap();
		else await bottone.click();
		// il turno nuovo è cominciato: il suo passo c'è e il turno è tutto in vista
		await expect(page.locator('#turni > li.turno:not(.attesa)')).toHaveCount(2, { timeout: 8000 });
		await page.waitForTimeout(1500);
		const { t0, f } = await leggiIlPassaggio(page);
		const dopo = f.filter((x) => x.t >= t0);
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
		// quando il turno nuovo è tutto in vista: il secondo turno, a opacità piena
		const nuovo = dopo.findIndex((x) => x.turni === 2 && x.ultimoOpacita === 1);
		const fine = nuovo < 0 ? null : Math.round(dopo[nuovo]!.t - t0);
		const falsi = dopo
			.slice(0, Math.max(nuovo, 0))
			.filter((x) => x.riposo || !x.ferma)
			.map((x) => Math.round(x.t - t0));
		const sopra = dopo.filter((x) => x.sopraLEsito).map((x) => Math.round(x.t - t0));
		// le tappe, dal gesto: il turno fermato smette di lavorare, il turno nuovo nasce e comincia a lavorare, il messaggio in attesa se ne va
		const tappa = (cond: (x: Fotogramma) => boolean) => {
			const i = dopo.findIndex(cond);
			return i < 0 ? null : Math.round(dopo[i]!.t - t0);
		};
		// il gesto che si vede comincia quando il turno si ferma (il messaggio comincia a sfumare): la richiesta alla CLI prima non si vede
		const inizio = tappa((x) => x.attesaOpacita < 1);
		// l'ultimo fotogramma in cui la chat scorre (dal gesto): la discesa in fondo non resta indietro al turno nuovo, come nel disegno (`inFondo(durata)` insieme alla sua dissolvenza)
		let ultimoScorrimento: number | null = null;
		dopo.forEach((x, i) => {
			if (i > 0 && x.scorre !== dopo[i - 1]!.scorre) ultimoScorrimento = Math.round(x.t - t0);
		});
		// il messaggio scelto comincia a sfumare nel clic, non quando la CLI risponde: il turno nuovo aspetta solo ciò che manca ai due fade (il passo e il messaggio), come nel disegno
		const sfumaDalClic = tappa((x) => x.sfuma);
		const tappe = {
			sfumaDalClic,
			inizio,
			turnoNuovo: tappa((x) => x.turni === 2),
			nuovoLavora: tappa((x) => x.turni === 2 && x.lavora),
			tuttoInVista: fine,
			ultimoScorrimento
		};
		salva(`manda-ora-${nome.replace(' ', '-')}-fotogrammi`, dopo);
		salva(`manda-ora-${nome.replace(' ', '-')}-${info.repeatEachIndex}`, {
			rapido,
			breve,
			durataVisibile: inizio === null || fine === null ? null : fine - inizio,
			tappe,
			falsi,
			sopra
		});
		await contesto.close();
		expect(falsi, 'fotogrammi in cui il campo dice che nessuno lavora').toEqual([]);
		expect(sopra, 'fotogrammi con il messaggio in attesa sopra l’esito').toEqual([]);
		expect(sfumaDalClic, 'il messaggio comincia a sfumare dal clic').not.toBeNull();
		expect(
			sfumaDalClic!,
			'il messaggio comincia a sfumare dal clic, prima della risposta della CLI'
		).toBeLessThanOrEqual(130);
		expect(fine, 'il turno nuovo si vede tutto').not.toBeNull();
		expect(inizio, 'il messaggio comincia a sfumare').not.toBeNull();
		// il disegno: ≈333 ms al mouse, ≈440 al tocco (`--t-rapido` + `--t-breve`, più un paio di fotogrammi)
		expect(fine! - inizio!).toBeLessThanOrEqual(rapido + breve + (tocco ? 90 : 60));
	});
