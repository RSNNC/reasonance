import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo, inMs, log } from '../aiuti';

// Il movimento dell'ora in basso (#354, `percorso-v1.8.41`; progetto «movimento-pieno» di playwright.config.ts). Si guarda ciò che si vede,
// fotogramma per fotogramma, sulla pagina vera:
// - «Ferma» premuto: il passo (la frase, «Ferma», «Pausa» e l'ora) sfuma tutto insieme in `--t-uscita`, al suo posto: «Pausa» non sparisce
//   prima di «Ferma» e non si sposta mentre sfuma (giudizio della v1.8.41: «Pausa» che sfuma premendo «Ferma»); la colonna del testo non
//   si muove (né a sinistra né di larghezza) mentre arriva l'esito con la sua ora, a destra;
// - la carta dei comandi della risposta: entra sfumando in `--t-rapido` e non sposta niente (né la lista né la pagina), esce sfumando;
//   sta ferma sotto il turno mentre sfuma.
// Le misure vanno in `screenshot-app-test/quanto-resta-354/movimento/` (e di lì nel diario di #354); i video, per `movimento-visibile.mjs`,
// nel posto delle altre prove di movimento di #354.

const DOVE = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/quanto-resta-354/movimento'
);
const salva = (nome: string, dati: unknown) => {
	mkdirSync(DOVE, { recursive: true });
	writeFileSync(resolve(DOVE, `${nome}.json`), JSON.stringify(dati, null, 1));
};

async function apri(page: Page, ritmo: number): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo });
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
}
async function chiedi(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
}
const token = (page: Page, nome: string): Promise<number> =>
	page
		.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), nome)
		.then(inMs);

interface Campione {
	t: number;
	/** l'opacità come si vede (prodotto di quella degli antenati), 0 se non c'è o non ha misura */
	passo: number;
	ferma: number;
	pausa: number;
	oraDelPasso: number;
	pausaX: number;
	pausaY: number;
	/** la colonna del testo del turno */
	domandaSinistra: number;
	domandaLarghezza: number;
	/** l'esito c'è, e la sua ora */
	esito: number;
	oraDellEsitoDestra: number;
	/** quanto scorre la lista */
	scorre: number;
	altezzaLista: number;
}

/** Comincia a guardare ogni fotogramma del turno in corso (il passo e i suoi comandi, la colonna del testo, l'esito con la sua ora). */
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
			const turno = document.querySelector('#turni > li.turno:last-of-type');
			const passo = turno?.querySelector('.passo');
			// «Ferma» sta nel campo, accanto a «Invia» (#396, percorso-v1.8.46): il passo tiene «Pausa» sola, e i due sfumano insieme
			const ferma = document.querySelector('.campo__riga .campo__ferma');
			const pausa = passo?.querySelector('.passo__comandi > button:first-child');
			const lista = document.querySelector<HTMLElement>('#turni');
			const esito = turno?.querySelector('.turno__esito');
			w.__campioni.push({
				t: Math.round(performance.now() - t0),
				passo: op(passo),
				ferma: op(ferma),
				pausa: op(pausa),
				oraDelPasso: op(passo?.querySelector('.passo__comandi > time')),
				pausaX: +(pausa?.getBoundingClientRect().left ?? 0).toFixed(1),
				pausaY: +(pausa?.getBoundingClientRect().top ?? 0).toFixed(1),
				domandaSinistra: +(
					turno?.querySelector('.turno__domanda')?.getBoundingClientRect().left ?? 0
				).toFixed(1),
				domandaLarghezza: +(
					turno?.querySelector('.turno__domanda')?.getBoundingClientRect().width ?? 0
				).toFixed(1),
				esito: op(esito),
				oraDellEsitoDestra: +(
					esito?.querySelector('time')?.getBoundingClientRect().right ?? 0
				).toFixed(1),
				scorre: lista ? lista.scrollTop : 0,
				altezzaLista: lista ? lista.scrollHeight : 0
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

test.use({ video: { mode: 'on', size: { width: 1440, height: 900 } } });

test.describe('movimento pieno, l’ora in basso', () => {
	test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });

	test('«Ferma»: il passo sfuma tutto insieme, «Pausa» con lui e senza muoversi; il testo non si sposta mentre arriva l’esito con la sua ora', async ({
		page
	}) => {
		await apri(page, 700);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		const ferma = page.getByRole('button', { name: 'Ferma', exact: true });
		await expect(ferma).toBeVisible({ timeout: 20_000 });
		await page.waitForTimeout(900);
		const uscita = await token(page, '--t-uscita');
		await guarda(page);
		await page.waitForTimeout(150);
		await ferma.click();
		await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await page.waitForTimeout(900);
		const c = await campioni(page);
		salva('ferma-ora-in-basso', { uscita, campioni: c });

		const prima = c.filter((x) => x.pausa > 0.99);
		expect(prima.length, 'prima del clic «Pausa» si vede').toBeGreaterThan(3);
		const dopoIlClic = c.slice(c.findIndex((x) => x.t >= prima.at(-1)!.t));
		// «Pausa» non sparisce di colpo: da 1 a 0 passa per più fotogrammi, e dura quanto l'uscita del passo
		const sfumando = dopoIlClic.filter((x) => x.pausa > 0.04 && x.pausa < 0.96);
		expect(
			sfumando.length,
			'«Pausa» sfuma per fotogrammi, non sparisce di colpo'
		).toBeGreaterThanOrEqual(3); // a macchina carica i fotogrammi sono radi (provato: 4 su 300 ms con due worker); la durata, sotto, fa il resto
		const durata = sfumando.at(-1)!.t - sfumando[0]!.t;
		expect(durata, '«Pausa» sfuma quanto l’uscita del passo').toBeGreaterThan(uscita * 0.6);
		expect(durata).toBeLessThan(uscita * 1.6);
		// «Pausa» e «Ferma» e l'ora del passo sfumano insieme (la stessa opacità a ogni fotogramma), e «Pausa» sta ferma
		for (const x of sfumando) {
			expect(Math.abs(x.pausa - x.ferma), `«Pausa» e «Ferma» insieme a ${x.t} ms`).toBeLessThan(
				0.03
			);
			expect(
				Math.abs(x.pausa - x.oraDelPasso),
				`l'ora del passo con loro a ${x.t} ms`
			).toBeLessThan(0.03);
			expect(
				Math.abs(x.pausaX - sfumando[0]!.pausaX),
				'«Pausa» non si sposta di lato'
			).toBeLessThanOrEqual(0.5);
			expect(
				Math.abs(x.pausaY - sfumando[0]!.pausaY),
				'«Pausa» non si sposta in su o in giù'
			).toBeLessThanOrEqual(0.5);
		}
		// la colonna del testo non si sposta e non si stringe in nessun fotogramma (nemmeno quando la lista comincia a scorrere)
		for (const x of c.filter((q) => q.domandaLarghezza > 0)) {
			expect(
				Math.abs(x.domandaSinistra - c[0]!.domandaSinistra),
				`testo a sinistra a ${x.t} ms`
			).toBeLessThanOrEqual(0.5);
			expect(
				Math.abs(x.domandaLarghezza - c[0]!.domandaLarghezza),
				`larghezza del testo a ${x.t} ms`
			).toBeLessThanOrEqual(0.5);
		}
		// l'esito arriva con la sua ora a destra, e non prima che il passo sia uscito del tutto
		const conEsito = c.filter((x) => x.esito > 0.99);
		expect(conEsito.length).toBeGreaterThan(2);
		expect(conEsito[0]!.oraDellEsitoDestra).toBeGreaterThan(c[0]!.domandaSinistra + 300);
		expect(
			new Set(conEsito.map((x) => x.oraDellEsitoDestra)).size,
			'l’ora dell’esito non cambia posto'
		).toBe(1);
	});

	test('la carta dei comandi della risposta entra e esce sfumando, e non sposta né la lista né la pagina', async ({
		page
	}) => {
		await apri(page, 120);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await expect(page.locator('li.turno[data-passo-in-uscita]')).toHaveCount(0);
		const rapido = await token(page, '--t-rapido');
		await page.mouse.move(2, 2);
		await page.waitForTimeout(600);
		await page.evaluate(() => {
			const w = window as unknown as { __c: unknown[]; __g: boolean };
			w.__c = [];
			w.__g = true;
			const t0 = performance.now();
			const giro = () => {
				if (!w.__g) return;
				const turno = document.querySelector('#turni > li.turno:last-of-type')!;
				const carta = turno.querySelector('.turno__azioni')!;
				const rc = carta.getBoundingClientRect();
				const lista = document.querySelector<HTMLElement>('#turni')!;
				w.__c.push({
					t: Math.round(performance.now() - t0),
					o: +getComputedStyle(carta).opacity,
					su: +(rc.top - turno.getBoundingClientRect().bottom).toFixed(1),
					destra: +rc.right.toFixed(1),
					scorre: lista.scrollTop,
					altezzaLista: lista.scrollHeight,
					pagina: document.documentElement.scrollHeight
				});
				requestAnimationFrame(giro);
			};
			requestAnimationFrame(giro);
		});
		await page.waitForTimeout(120);
		const turno = log(page).locator('li.turno').last();
		const riquadro = (await turno.locator('.turno__risposta').first().boundingBox())!;
		await page.mouse.move(riquadro.x + 40, riquadro.y + 10, { steps: 6 });
		await page.waitForTimeout(700);
		await page.mouse.move(2, 2, { steps: 6 });
		await page.waitForTimeout(900);
		const c = await page.evaluate(() => {
			const w = window as unknown as {
				__c: {
					t: number;
					o: number;
					su: number;
					destra: number;
					scorre: number;
					altezzaLista: number;
					pagina: number;
				}[];
				__g: boolean;
			};
			w.__g = false;
			return w.__c;
		});
		salva('carta-comandi-ora-in-basso', { rapido, campioni: c });
		const entra = c.filter((x, i) => x.o > 0.04 && x.o < 0.96 && (c[i - 1]?.o ?? 0) <= x.o);
		const esce = c.filter((x, i) => x.o > 0.04 && x.o < 0.96 && (c[i - 1]?.o ?? 1) >= x.o);
		expect(entra.length, 'la carta entra per fotogrammi, non di colpo').toBeGreaterThanOrEqual(2);
		expect(esce.length, 'la carta esce per fotogrammi, non di colpo').toBeGreaterThanOrEqual(2);
		const durataEntrata = entra.at(-1)!.t - entra[0]!.t;
		expect(durataEntrata).toBeLessThan(rapido * 1.6);
		// sta ferma: sotto il turno e sul suo bordo destro, e non muove la lista né la pagina
		for (const x of c) {
			expect(Math.abs(x.su - c[0]!.su), `la carta sotto il turno a ${x.t} ms`).toBeLessThanOrEqual(
				0.5
			);
			expect(Math.abs(x.destra - c[0]!.destra)).toBeLessThanOrEqual(0.5);
			expect(x.scorre, `la lista non scorre a ${x.t} ms`).toBe(c[0]!.scorre);
			expect(x.altezzaLista, `la lista non cambia altezza a ${x.t} ms`).toBe(c[0]!.altezzaLista);
			expect(x.pagina).toBe(c[0]!.pagina);
		}
	});
});

test.describe('con meno movimento, l’ora in basso', () => {
	test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

	test('«Ferma» con meno movimento: il passo sfuma comunque in breve (mai di colpo), e il testo sta fermo', async ({
		page
	}) => {
		await apri(page, 700);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		const ferma = page.getByRole('button', { name: 'Ferma', exact: true });
		await expect(ferma).toBeVisible({ timeout: 20_000 });
		await page.waitForTimeout(900);
		await guarda(page);
		await page.waitForTimeout(150);
		await ferma.click();
		await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await page.waitForTimeout(700);
		const c = await campioni(page);
		salva('ferma-ora-in-basso-meno-movimento', { campioni: c });
		for (const x of c.filter((q) => q.domandaLarghezza > 0)) {
			expect(Math.abs(x.domandaSinistra - c[0]!.domandaSinistra)).toBeLessThanOrEqual(0.5);
			expect(Math.abs(x.domandaLarghezza - c[0]!.domandaLarghezza)).toBeLessThanOrEqual(0.5);
		}
		expect(
			c.some((x) => x.esito > 0.99),
			'l’esito arriva'
		).toBe(true);
	});
});
