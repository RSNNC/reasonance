import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { computer, type Computer } from '../personas/computer';
import { campo, fissaLOra, log } from '../aiuti';

// Il movimento di «quanto resta» (#354, `percorso-v1.8.39`; progetto «movimento-pieno» di playwright.config.ts): una misura nuova mentre il menu
// «Chi lavora con te» è aperto. Si guarda ciò che si vede, fotogramma per fotogramma, sulla pagina vera:
// - le parole che cambiano sfumano (escono in `--t-breve`, il testo nuovo entra in `--t-breve`) e **le altre no** («5 ore, fino alle 4» e
//   la finestra che non cambia restano ferme a opacità piena);
// - il filo scorre dalla lunghezza di prima a quella nuova in `--t-lungo`, con la curva del volo della linea, mai di colpo;
// - la riga dell'AI cambia stato («pronta» → «ferma fino alle …») dentro la stessa sfumatura delle parole;
// - con meno movimento le parole sfumano (due volte `--t-medio`) e il filo salta al posto nuovo fra due fotogrammi;
// - l'avviso nella chat arriva salendo e sfumando, in `--t-entrata`, come ogni cosa che nasce adesso.
// Le misure (i fotogrammi) vanno in `screenshot-app-test/quanto-resta-354/movimento/`; i video, per `movimento-visibile.mjs`, nella stessa cartella.

const DOVE = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/quanto-resta-354/movimento'
);
const salva = (nome: string, dati: unknown) => {
	mkdirSync(DOVE, { recursive: true });
	writeFileSync(resolve(DOVE, `${nome}.json`), JSON.stringify(dati, null, 1));
};

const COMPUTER = (limiti: NonNullable<Computer['limitiClaude']>): Computer => ({
	cli: { claude: { installata: true, collegata: true } },
	ritmo: 500,
	limitiClaude: limiti
});

async function apri(page: Page, c: Computer): Promise<void> {
	await fissaLOra(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, c);
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
}
async function avvia(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
}
const fine = (page: Page) =>
	expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });

interface Campione {
	t: number;
	/** l'opacità come si vede (prodotto di quella degli antenati) */
	resta: number;
	quando: number;
	stato: number;
	altra: number;
	/** la lunghezza del filo, in px */
	filo: number;
	testo: string;
	statoTesto: string;
}

/** Comincia a guardare ogni fotogramma: la finestra di 5 ore (`cambia`), l'altra finestra (`ferma`) e la riga dello stato. */
async function guarda(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as { __campioni: unknown[]; __guarda: boolean };
		w.__campioni = [];
		w.__guarda = true;
		const op = (el: Element | null | undefined): number => {
			if (!el || el.getBoundingClientRect().width === 0) return 0;
			let o = 1;
			for (let n: Element | null = el; n; n = n.parentElement) o *= +getComputedStyle(n).opacity;
			return +o.toFixed(3);
		};
		const t0 = performance.now();
		const giro = () => {
			if (!w.__guarda) return;
			const cambia = document.querySelector('#menu-ai .quota__finestra[data-tipo="five_hour"]');
			const ferma = document.querySelector('#menu-ai .quota__finestra[data-tipo="seven_day"]');
			w.__campioni.push({
				t: Math.round(performance.now() - t0),
				resta: op(cambia?.querySelector('.quota__resta')),
				quando: op(cambia?.querySelector('.quota__quando')),
				stato: op(document.querySelector('#menu-ai .menu__voce--ai .menu__stato')),
				altra: Math.min(
					op(ferma?.querySelector('.quota__resta')),
					op(ferma?.querySelector('.quota__quando'))
				),
				filo: +(
					cambia?.querySelector('.quota__filo > span')?.getBoundingClientRect().width ?? 0
				).toFixed(1),
				testo: cambia?.querySelector('.quota__resta')?.textContent ?? '',
				statoTesto:
					document.querySelector('#menu-ai .menu__voce--ai .menu__stato')?.textContent ?? ''
			});
			requestAnimationFrame(giro);
		};
		requestAnimationFrame(giro);
	});
}
async function campioni(page: Page): Promise<Campione[]> {
	return page.evaluate(() => {
		const w = window as unknown as { __campioni: Campione[]; __guarda: boolean };
		w.__guarda = false;
		return w.__campioni;
	});
}
const token = (page: Page, nome: string): Promise<number> =>
	page.evaluate((n) => {
		const v = getComputedStyle(document.documentElement).getPropertyValue(n).trim();
		return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000;
	}, nome);

/** Il menu aperto mentre la risposta finisce: la prima risposta ha dato la misura di partenza, la seconda la nuova. */
async function conMenuAperto(page: Page): Promise<Campione[]> {
	await avvia(page, 'Un’altra cosa, per favore');
	await page.locator('.conversazione__dove .testata__scelta').nth(1).click();
	await expect(page.getByRole('dialog', { name: 'Chi lavora con te' })).toBeVisible();
	await page.waitForTimeout(600); // il menu è entrato
	await guarda(page);
	await fine(page);
	await page.waitForTimeout(1400);
	return campioni(page);
}
/** L'ultimo istante in cui il valore è sotto/sopra una soglia. */
const quando = (c: Campione[], f: (x: Campione) => boolean) => c.filter(f).map((x) => x.t);

// il video di ogni prova (per `movimento-visibile.mjs`)
test.use({ video: { mode: 'on', size: { width: 1440, height: 900 } } });

test.describe('movimento pieno', () => {
	test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });

	test('la misura scende: sfuma solo il numero, il filo si accorcia piano, il resto sta fermo', async ({
		page
	}) => {
		await apri(
			page,
			COMPUTER({
				base: [
					{
						finestre: {
							five_hour: { usata: 0.76, tornaTraMin: 180 },
							seven_day: { usata: 0.4, tornaTraMin: 3000 }
						}
					},
					{
						finestre: {
							five_hour: { usata: 0.83, tornaTraMin: 180, stato: 'allowed_warning' },
							seven_day: { usata: 0.4, tornaTraMin: 3000 }
						}
					}
				]
			})
		);
		await avvia(page, 'Fammi una pagina per il mio ristorante');
		await fine(page);
		const breve = await token(page, '--t-breve');
		const lungo = await token(page, '--t-lungo');
		const c = await conMenuAperto(page);
		salva('scende-pieno', { breve, lungo, campioni: c });
		// prima il numero vecchio, poi quello nuovo (24% → 17%)
		expect(c.some((x) => x.testo === 'resta il 24%')).toBe(true);
		expect(c.at(-1)!.testo).toBe('resta il 17%');
		// il numero sfuma fino a sparire e torna: dentro due volte `--t-breve` (più un fotogramma o due)
		const giu = quando(c, (x) => x.resta < 0.15);
		expect(giu.length, 'il numero non è mai sfumato').toBeGreaterThan(0);
		const dopo = c.filter((x) => x.t > giu[0]! && x.resta > 0.95)[0];
		expect(dopo, 'il numero non è tornato').toBeDefined();
		expect(dopo!.t - c.filter((x) => x.resta < 0.98)[0]!.t).toBeLessThan(2 * breve + 120);
		// le altre parole stanno ferme: «5 ore, fino alle …» e tutta la finestra della settimana, sempre a opacità piena
		expect(
			Math.min(...c.map((x) => x.quando)),
			'le parole del rinnovo sfumano anche loro'
		).toBeGreaterThan(0.99);
		expect(
			Math.min(...c.map((x) => x.altra)),
			'la finestra della settimana si muove'
		).toBeGreaterThan(0.99);
		// il filo scorre: da 76% a 83% usato = da 24% a 17% della sua lunghezza, in `--t-lungo`, e mai di colpo
		const w = c.map((x) => x.filo);
		const inizio = w[0]!;
		const finale = w.at(-1)!;
		expect(finale).toBeLessThan(inizio * 0.8);
		const passi = w.slice(1).map((x, i) => Math.abs(x - w[i]!));
		const salto = Math.max(...passi);
		expect(salto, 'il filo salta').toBeLessThan((inizio - finale) * 0.5);
		const primo = c.find((x) => x.filo < inizio - 0.5)!;
		const ultimo = c.find((x) => x.filo <= finale + 0.5)!;
		expect(ultimo.t - primo.t).toBeGreaterThan(lungo * 0.6);
		expect(ultimo.t - primo.t).toBeLessThan(lungo * 1.3);
	});

	test('la finestra finisce col menu aperto: «pronta» diventa «ferma fino alle …» nella stessa sfumatura delle parole, e il filo si svuota', async ({
		page
	}) => {
		await apri(
			page,
			COMPUTER({
				base: [
					{
						finestre: {
							five_hour: { usata: 0.88, tornaTraMin: 100, stato: 'allowed_warning' },
							seven_day: { usata: 0.4, tornaTraMin: 3000 }
						}
					},
					{
						finestre: {
							five_hour: { usata: 1, tornaTraMin: 100, stato: 'rejected' },
							seven_day: { usata: 0.4, tornaTraMin: 3000 }
						}
					}
				]
			})
		);
		await avvia(page, 'Fammi una pagina per il mio ristorante');
		await fine(page);
		const breve = await token(page, '--t-breve');
		const c = await conMenuAperto(page);
		salva('finisce-pieno', { breve, campioni: c });
		expect(c[0]!.statoTesto).toMatch(/^pronta · /);
		expect(c.at(-1)!.statoTesto).toMatch(/^ferma fino alle\s.+ · il tuo abbonamento/);
		expect(c.at(-1)!.testo).toBe('non resta nulla');
		// lo stato e il numero cambiano insieme: scompaiono e tornano negli stessi istanti (entro due fotogrammi)
		const statoGiu = quando(c, (x) => x.stato < 0.15)[0];
		const restaGiu = quando(c, (x) => x.resta < 0.15)[0];
		expect(statoGiu).toBeDefined();
		expect(restaGiu).toBeDefined();
		expect(Math.abs(statoGiu! - restaGiu!)).toBeLessThan(80);
		// il filo si svuota piano
		expect(c.at(-1)!.filo).toBeLessThan(2);
		const w = c.map((x) => x.filo);
		expect(Math.max(...w.slice(1).map((x, i) => Math.abs(x - w[i]!)))).toBeLessThan(w[0]! * 0.5);
		// niente di ciò che non cambia sfuma: la settimana e le parole del rinnovo di sopra restano piene
		expect(Math.min(...c.map((x) => x.altra))).toBeGreaterThan(0.99);
	});

	test('la finestra si rinnova col menu aperto: il filo torna pieno piano, con la curva del volo', async ({
		page
	}) => {
		await apri(
			page,
			COMPUTER({
				base: [
					{
						finestre: {
							five_hour: { usata: 1, tornaTraMin: 100, stato: 'rejected' },
							seven_day: { usata: 0.4, tornaTraMin: 3000 }
						},
						finisceConErrore: true
					},
					{
						finestre: {
							five_hour: { usata: 0.01, tornaTraMin: 300 },
							seven_day: { usata: 0.4, tornaTraMin: 3000 }
						}
					}
				]
			})
		);
		await avvia(page, 'Fammi una pagina per il mio ristorante');
		await fine(page);
		const lungo = await token(page, '--t-lungo');
		const c = await conMenuAperto(page);
		salva('rinnova-pieno', { lungo, campioni: c });
		expect(c[0]!.statoTesto).toMatch(/^ferma fino alle/);
		expect(c.at(-1)!.statoTesto).toMatch(/^pronta · /);
		expect(c.at(-1)!.testo).toBe('resta il 99%');
		const w = c.map((x) => x.filo);
		const finale = w.at(-1)!;
		expect(finale).toBeGreaterThan(w[0]! + 50);
		expect(
			Math.max(...w.slice(1).map((x, i) => Math.abs(x - w[i]!))),
			'il filo salta'
		).toBeLessThan(finale * 0.5);
		const primo = c.find((x) => x.filo > w[0]! + 0.5)!;
		const ultimo = c.find((x) => x.filo >= finale - 0.5)!;
		expect(ultimo.t - primo.t).toBeGreaterThan(lungo * 0.6);
		expect(ultimo.t - primo.t).toBeLessThan(lungo * 1.3);
		// la prima metà del cammino a metà del tempo, circa: la curva del volo è veloce all'inizio e rallenta alla fine (non lineare)
		const meta = c.find((x) => x.filo >= (w[0]! + finale) / 2)!;
		expect(meta.t - primo.t).toBeLessThan((ultimo.t - primo.t) * 0.5);
	});

	test('l’avviso nella chat arriva salendo e sfumando, in --t-entrata', async ({ page }) => {
		await apri(
			page,
			COMPUTER({
				base: [
					{
						finestre: { five_hour: { usata: 0.85, tornaTraMin: 180, stato: 'allowed_warning' } },
						stato: 'allowed_warning'
					}
				]
			})
		);
		const entrata = await token(page, '--t-entrata');
		await avvia(page, 'Fammi una pagina per il mio ristorante');
		await page.evaluate(() => {
			const w = window as unknown as { __a: { t: number; o: number; y: number }[] };
			w.__a = [];
			const t0 = performance.now();
			const giro = () => {
				const el = document.querySelector('[data-avviso-quota]');
				if (el) {
					const r = el.getBoundingClientRect();
					let o = 1;
					for (let n: Element | null = el; n; n = n.parentElement)
						o *= +getComputedStyle(n).opacity;
					w.__a.push({
						t: Math.round(performance.now() - t0),
						o: +o.toFixed(3),
						y: Math.round(r.top)
					});
				}
				if (w.__a.length < 200) requestAnimationFrame(giro);
			};
			requestAnimationFrame(giro);
		});
		await expect(page.locator('[data-avviso-quota]')).toBeVisible({ timeout: 20_000 });
		await page.waitForTimeout(1200);
		const a = await page.evaluate(
			() => (window as unknown as { __a: { t: number; o: number; y: number }[] }).__a
		);
		salva('avviso-pieno', { entrata, campioni: a });
		expect(a[0]!.o, 'l’avviso compare già pieno').toBeLessThan(0.4);
		expect(a.at(-1)!.o).toBe(1);
		const inizio = a.find((x) => x.o > 0.02)!;
		const pieno = a.find((x) => x.o >= 0.99)!;
		expect(pieno.t - inizio.t).toBeGreaterThan(entrata * 0.5);
		expect(pieno.t - inizio.t).toBeLessThan(entrata * 1.6);
		// sale: parte più in basso di dove si ferma
		expect(a[0]!.y).toBeGreaterThan(a.at(-1)!.y);
	});
});

test.describe('meno movimento', () => {
	test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

	test('le parole sfumano dentro due volte --t-medio e il filo salta al posto nuovo fra due fotogrammi', async ({
		page
	}) => {
		await apri(
			page,
			COMPUTER({
				base: [
					{
						finestre: {
							five_hour: { usata: 0.76, tornaTraMin: 180 },
							seven_day: { usata: 0.4, tornaTraMin: 3000 }
						}
					},
					{
						finestre: {
							five_hour: { usata: 0.83, tornaTraMin: 180, stato: 'allowed_warning' },
							seven_day: { usata: 0.4, tornaTraMin: 3000 }
						}
					}
				]
			})
		);
		await avvia(page, 'Fammi una pagina per il mio ristorante');
		await fine(page);
		const medio = await token(page, '--t-medio');
		const c = await conMenuAperto(page);
		salva('scende-ridotto', { medio, campioni: c });
		expect(c.at(-1)!.testo).toBe('resta il 17%');
		const giu = c.filter((x) => x.resta < 0.5);
		expect(giu.length).toBeGreaterThan(0);
		const durata = giu.at(-1)!.t - giu[0]!.t;
		expect(durata).toBeLessThan(2 * medio + 100);
		// il filo salta: un solo fotogramma di passaggio
		const w = c.map((x) => x.filo);
		const intermedi = w.filter((x) => x > w.at(-1)! + 0.5 && x < w[0]! - 0.5);
		expect(intermedi.length, 'il filo scorre invece di saltare').toBeLessThanOrEqual(1);
		expect(Math.min(...c.map((x) => x.altra))).toBeGreaterThan(0.99);
	});
});
