import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { computer, type Computer } from '../personas/computer';
import { campo } from '../aiuti';

// Il movimento delle correzioni al giudizio dell'app su «un'altra AI nella stessa chat» (#345, `giudizio-app.md`; progetto «movimento-pieno»).
// Si guarda ciò che si vede, a ogni fotogramma, sulla pagina vera:
// - tornare all'AI di prima senza mandare niente: la riga esce sfumando, e la lista scende con lei (nel giudizio: la riga spariva in un fotogramma e il
//   turno sopra scendeva di 125 px tutto insieme);
// - «Riprova» dopo un passaggio non riuscito: la riga non sparisce mai, il suo contenuto sfuma fuori e dentro (nel giudizio: un fotogramma vuoto);
// - i comandi della scheda del limite sfumano (nel giudizio: il 87% saltava);
// - una chat di un solo turno: la lista non salta quando arriva la riga;
// - «Resta poco» che esce con il cambio: la lista non sale per poi tornare giù.
// I campioni vanno in `screenshot-app-test/cambio-ai-345/movimento/correzioni-*.json`.

const DOVE = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/cambio-ai-345/movimento'
);
const salva = (nome: string, dati: unknown) => {
	mkdirSync(DOVE, { recursive: true });
	writeFileSync(resolve(DOVE, `correzioni-${nome}.json`), JSON.stringify(dati, null, 1));
};

const DUE_AI: Computer = {
	cli: {
		claude: { installata: true, collegata: true },
		antigravity: { installata: true, collegata: true }
	},
	ritmo: 30
};

async function apri(page: Page, extra: Partial<Computer> = {}): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { ...DUE_AI, ...extra });
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
}
async function domanda(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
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
const sceltaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const menuAi = (page: Page) => page.locator('#menu-ai');
async function apriIlMenu(page: Page): Promise<void> {
	await sceltaAi(page).click();
	await expect(menuAi(page)).toBeVisible();
	await page.waitForTimeout(700);
}

interface Campione {
	t: number;
	/** L'ultimo turno della lista: dove sta (alto e basso) sullo schermo. */
	alto: number | null;
	basso: number | null;
	scorri: number;
	riga: number | null;
	rigaAlta: number | null;
	stato: string | null;
	chi: number | null;
	passa: number | null;
	testoChi: string;
	comandi: number | null;
	testoComandi: string;
	scheda: number | null;
}

/** Campiona a ogni fotogramma la lista, la riga del cambio, la scheda del limite e i suoi comandi. */
async function campiona(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as { __campioni: unknown[]; __t0: number; __ferma: boolean };
		w.__campioni = [];
		w.__t0 = 0;
		w.__ferma = false;
		addEventListener('pointerdown', () => (w.__t0 ||= performance.now()), true);
		addEventListener('keydown', () => (w.__t0 ||= performance.now()), true);
		const opacita = (el: Element | null) => (el ? Number(getComputedStyle(el).opacity) : null);
		const passo = () => {
			const turni = document.querySelectorAll('#turni > li.turno');
			const ultimo = turni[turni.length - 1];
			const r = ultimo?.getBoundingClientRect();
			const righe = document.querySelectorAll('[data-cambio-ai]');
			const riga = righe[righe.length - 1] ?? null;
			const comandi = document.querySelector('.errore-scheda__comandi');
			(w.__campioni as unknown[]).push({
				t: performance.now(),
				alto: r ? r.top : null,
				basso: r ? r.bottom : null,
				scorri: document.querySelector('#turni')?.scrollTop ?? 0,
				riga: opacita(riga),
				rigaAlta: riga ? riga.getBoundingClientRect().height : null,
				stato: riga?.getAttribute('data-stato') ?? null,
				chi: opacita(riga?.querySelector('.evento-riga__chi') ?? null),
				passa: opacita(riga?.querySelector('.evento-riga__passa') ?? null),
				testoChi: riga?.querySelector('.evento-riga__chi')?.textContent ?? '',
				comandi: opacita(comandi),
				testoComandi: comandi?.textContent ?? '',
				scheda: opacita(document.querySelector('.errore-scheda'))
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

/**
 * Come si muove l'ultimo turno della lista dopo il gesto: di quanto in tutto, il passo più lungo in un solo fotogramma (un salto), e di quanto esce dal
 * tratto fra l'inizio e la fine (sale e poi torna giù, o il contrario).
 */
function muoveLaLista(t0: number, c: Campione[]) {
	// dal fotogramma prima del gesto: è lì che si vede da dove parte la lista
	const prima = c.findLast((x) => x.t < t0 && x.alto !== null);
	const dopo = [...(prima ? [prima] : []), ...c.filter((x) => x.t >= t0 && x.alto !== null)];
	const alto = dopo.map((x) => x.alto!);
	const primo = alto[0] ?? 0;
	const ultimo = alto.at(-1) ?? 0;
	const passi = alto.slice(1).map((v, i) => v - alto[i]!);
	const totale = Math.abs(ultimo - primo);
	const passoMax = Math.max(0, ...passi.map(Math.abs));
	const fuori = Math.max(
		0,
		Math.max(...alto) - Math.max(primo, ultimo),
		Math.min(primo, ultimo) - Math.min(...alto)
	);
	return {
		spostamentoTotale: Math.round(totale),
		passoMassimoInUnFotogramma: Math.round(passoMax),
		quotaDelPassoMassimo: totale > 1 ? Math.round((passoMax / totale) * 100) / 100 : 0,
		esceDalTratto: Math.round(fuori * 10) / 10,
		fotogrammi: dopo.length
	};
}

const tAttimo = (page: Page, nome: string) =>
	page.evaluate(
		(n) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(n)),
		nome
	);

test('una chat di un solo turno: la lista non salta quando arriva la riga', async ({ page }) => {
	await apri(page);
	await domanda(page, 'Fammi una pagina per il mio ristorante');
	await apriIlMenu(page);
	await campiona(page);
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
	await expect(page.locator('[data-cambio-ai]')).toBeVisible();
	await page.waitForTimeout(1200);
	const { t0, campioni } = await raccogli(page);
	const m = muoveLaLista(t0, campioni);
	salva('un-turno-arrivo', m);
	// la lista si sposta (la riga entra) ma a passi: nessun fotogramma porta più della metà dello spostamento (nel giudizio: l'83% in uno)
	expect(m.spostamentoTotale, 'la lista si sposta').toBeGreaterThan(20);
	expect(m.quotaDelPassoMassimo).toBeLessThan(0.5);
});

test('tornare all’AI di prima senza mandare niente: la riga esce sfumando e la lista scende con lei', async ({
	page
}) => {
	await apri(page);
	await domanda(page, 'Fammi una pagina per il mio ristorante');
	await apriIlMenu(page);
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
	await expect(page.locator('[data-cambio-ai]')).toBeVisible();
	await page.waitForTimeout(900);
	await apriIlMenu(page);
	await campiona(page);
	await menuAi(page).locator('[data-ai="sub"]').click();
	await expect(page.locator('[data-cambio-ai]')).toHaveCount(0);
	await page.waitForTimeout(800);
	const { t0, campioni } = await raccogli(page);
	const dopo = campioni.filter((x) => x.t >= t0);
	const m = muoveLaLista(t0, campioni);
	const sfuma = dopo.filter((x) => x.riga !== null && x.riga > 0.02 && x.riga < 0.98).length;
	const presente = dopo.filter((x) => x.riga !== null);
	const durata = presente.length ? presente.at(-1)!.t - presente[0]!.t : 0;
	salva('torna-subito', { ...m, fotogrammiSfumando: sfuma, durataDellaRigaMs: Math.round(durata) });
	// la riga esce a passi (nel giudizio: piena a 0 ms e già sparita a 40 ms), in un tempo che si vede
	expect(sfuma, 'fotogrammi con la riga a metà').toBeGreaterThanOrEqual(4);
	expect(durata).toBeGreaterThan((await tAttimo(page, '--t-uscita')) * 0.6);
	// la lista scende con la riga, non di colpo (nel giudizio: 125 px in un fotogramma)
	expect(m.spostamentoTotale, 'la lista scende').toBeGreaterThan(20);
	expect(m.quotaDelPassoMassimo).toBeLessThan(0.5);
	expect(m.esceDalTratto).toBeLessThan(3);
});

test('«Riprova» dopo un passaggio non riuscito: la riga non sparisce mai, il suo contenuto sfuma fuori e dentro', async ({
	page
}) => {
	await apri(page);
	await domanda(page, 'Fammi una pagina per il mio ristorante');
	await page.evaluate(() => sessionStorage.setItem('finto.chatFileNonSiScrive', '1'));
	await apriIlMenu(page);
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
	const riga = page.locator('[data-cambio-ai]');
	await expect(riga).toHaveAttribute('data-stato', 'non-riuscito');
	await page.waitForTimeout(900);
	await page.evaluate(() => sessionStorage.removeItem('finto.chatFileNonSiScrive'));
	await campiona(page);
	await riga.getByRole('button', { name: 'Riprova', exact: true }).click();
	await expect(riga).toHaveAttribute('data-stato', 'fatto');
	await page.waitForTimeout(900);
	const { t0, campioni } = await raccogli(page);
	const dopo = campioni.filter((x) => x.t >= t0);
	const senzaRiga = dopo.filter((x) => x.riga === null).length;
	const chiMezzo = dopo.filter((x) => x.chi !== null && x.chi > 0.05 && x.chi < 0.95).length;
	const cambioTesto = dopo.find((x, i) => i > 0 && x.testoChi !== dopo[0]!.testoChi);
	const primoAMenoDi1 = dopo.find((x) => x.chi !== null && x.chi < 0.99);
	// da quando il nome comincia a sfumare a quando, cambiato il testo, è tornato pieno
	const tornato =
		cambioTesto && primoAMenoDi1
			? dopo.find((x) => x.t > cambioTesto.t && (x.chi ?? 0) >= 0.999)
			: undefined;
	const durata = tornato && primoAMenoDi1 ? tornato.t - primoAMenoDi1.t : 0;
	const m = muoveLaLista(t0, campioni);
	salva('riprova', {
		fotogrammiSenzaRiga: senzaRiga,
		fotogrammiChiAMezzo: chiMezzo,
		testoCambiaConChiAl: cambioTesto?.chi ?? null,
		durataMs: Math.round(durata),
		...m
	});
	// la riga c'è in ogni fotogramma (nel giudizio: un fotogramma vuoto)
	expect(senzaRiga, 'fotogrammi senza la riga').toBe(0);
	// il contenuto sfuma (fuori e dentro): più fotogrammi a metà, il testo cambia quando è quasi sparito
	expect(chiMezzo, 'fotogrammi a metà').toBeGreaterThanOrEqual(4);
	expect(cambioTesto, 'il testo cambia').toBeTruthy();
	expect(cambioTesto!.chi!).toBeLessThan(0.3);
	// in due tempi di --t-breve (nel disegno 466 ms in tutto, comprese le due righe)
	expect(durata).toBeGreaterThan((await tAttimo(page, '--t-breve')) * 1.2);
	// (la crescita della riga dalla scheda d'errore alla riga fatta, di colpo a metà della dissolvenza, è del disegno: punto 13 del giudizio; qui si misura e non si giudica)
});

test('il limite: i comandi della scheda sfumano, non cambiano di netto', async ({ page }) => {
	await apri(page, { limiteDUso: true });
	await domanda(page, 'Fammi una pagina per il mio ristorante');
	const scheda = page.locator('#turni .errore-scheda');
	await expect(scheda).toBeVisible();
	await page.waitForTimeout(900);
	await scheda.getByRole('button', { name: 'Continua con un’altra AI' }).click();
	await expect(menuAi(page)).toBeVisible();
	await page.waitForTimeout(700);
	await campiona(page);
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
	await expect(scheda.getByRole('button', { name: 'Continua con un’altra AI' })).toHaveCount(0);
	await page.waitForTimeout(900);
	const { t0, campioni } = await raccogli(page);
	const dopo = campioni.filter((x) => x.t >= t0 && x.comandi !== null);
	const aMezzo = dopo.filter((x) => x.comandi! > 0.05 && x.comandi! < 0.95).length;
	const cambio = dopo.find((x, i) => i > 0 && x.testoComandi !== dopo[0]!.testoComandi);
	salva('limite-comandi', {
		fotogrammiAMezzo: aMezzo,
		comandiAlCambioDiTesto: cambio?.comandi ?? null,
		fotogrammi: dopo.length
	});
	// i comandi sfumano fuori e dentro (nel giudizio: il 87% saltava)
	expect(aMezzo, 'fotogrammi a metà').toBeGreaterThanOrEqual(4);
	expect(cambio, 'i comandi cambiano').toBeTruthy();
	expect(cambio!.comandi!).toBeLessThan(0.3);
});

test('«Resta poco»: la carta esce con il cambio e la lista non sale per poi tornare giù', async ({
	page
}) => {
	await apri(page, {
		limitiClaude: {
			base: [
				{
					finestre: { five_hour: { usata: 0.82, tornaTraMin: 100, stato: 'allowed_warning' } },
					stato: 'allowed_warning'
				}
			]
		}
	});
	await domanda(page, 'Fammi una pagina per la trattoria');
	const avviso = page.locator('[data-avviso-quota]');
	await expect(avviso).toHaveCount(1);
	await page.waitForTimeout(900);
	await avviso.getByRole('button', { name: 'Continua con un’altra AI' }).click();
	await expect(menuAi(page)).toBeVisible();
	await page.waitForTimeout(700);
	await campiona(page);
	await menuAi(page).locator('[data-ai="cli:antigravity"]').click();
	await expect(avviso).toHaveCount(0);
	await page.waitForTimeout(1000);
	const { t0, campioni } = await raccogli(page);
	const m = muoveLaLista(t0, campioni);
	salva('resta-poco', {
		...m,
		serie: campioni
			.filter((x) => x.t >= t0)
			.map((x) => [Math.round(x.t - t0), Math.round(x.alto ?? 0), Math.round(x.scorri), x.riga])
	});
	// la lista fa un tratto solo: nel giudizio il 31% «cambiava e tornava com'era»
	expect(m.esceDalTratto, 'sale e poi torna giù').toBeLessThan(3);
	expect(m.quotaDelPassoMassimo).toBeLessThan(0.5);
});
