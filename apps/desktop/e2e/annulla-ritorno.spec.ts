import { test, expect, type Locator, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';

// #392 (`percorso-v1.8.17`): «Annulla il ritorno» agisce subito quando il ritorno è tutto ciò che cambierebbe, e quando dopo è cambiato altro (una
// risposta arrivata dopo il ritorno, un file toccato a mano) lo chiede nella sua riga, non in una finestra al centro: la domanda dice quale ritorno,
// che cosa tornerebbe, e ha «Lascia così» (che prende il fuoco) e «Annulla il ritorno». Sta nella riga della conversazione e in quella della storia.
// Il caso in cui agisce subito sta in `storia.spec.ts`, `ripristino.spec.ts` e nelle persone (tastiera e lettore, esperta).

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/392');
const CARTELLA = '/home/persona/progetti/pagina-per-il-mio-ristorante';
test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

async function chiedi(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

const fileDelProgetto = (page: Page) =>
	page.evaluate(
		(dir) =>
			(
				JSON.parse(localStorage.getItem('finto.file') ?? '{}') as Record<
					string,
					Record<string, string>
				>
			)[dir] ?? {},
		CARTELLA
	);
const nomiDeiFile = async (page: Page) => Object.keys(await fileDelProgetto(page)).sort();
const risposte = (page: Page) => conversazione(page).locator('li.turno[data-risposta]');
const rigaDelRitorno = (page: Page) =>
	conversazione(page).locator('li.evento-riga[data-ritorno-di]').last();
const domanda = (riga: Locator) =>
	riga.getByRole('group', { name: /^Annullare il ritorno delle / });

/** Una chat in cui si è tornati a prima di «tutto rosso». Con `dopo`, poi è arrivata una risposta che ha scritto altri file. */
async function dopoIlRitorno(page: Page, dopo: boolean): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await chiedi(page, 'Fai tutto rosso');
	await risposte(page).nth(1).hover();
	await risposte(page)
		.nth(1)
		.getByRole('button', { name: 'Torna a prima di questa risposta' })
		.click();
	await page
		.locator('#scheda[data-aperta]')
		.getByRole('button', { name: /^Sì, torna alle/ })
		.click();
	await expect.poll(() => nomiDeiFile(page)).toEqual(['index.html']);
	await expect(rigaDelRitorno(page)).toContainText(/Sei tornato a com'era alle \d\d:\d\d\./);
	if (dopo) {
		// il ritorno ha rimesso la pagina; poi una risposta nuova scrive un documento e due immagini: annullare il ritorno ne butterebbe via il lavoro
		await chiedi(page, 'Scrivimi una relazione sui cani, con due immagini');
		await expect.poll(async () => (await nomiDeiFile(page)).length).toBeGreaterThan(1);
	}
}

test('dopo il ritorno è arrivata altro lavoro: «Annulla il ritorno» lo chiede nella riga della conversazione, non al centro', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await dopoIlRitorno(page, true);
	const prima = await nomiDeiFile(page);
	const riga = rigaDelRitorno(page);
	await riga.getByRole('button', { name: 'Annulla il ritorno' }).click();

	// la domanda sta nella riga, senza finestra e senza il velo
	const d = domanda(riga);
	await expect(d).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(d.getByText(/^Annullare il ritorno delle \d\d:\d\d\?$/)).toBeVisible();
	await expect(d).toContainText(/tornano come alle \d\d:\d\d, subito prima del ritorno\./);
	await expect(d).toContainText(
		'Tornano indietro anche i file cambiati dalla risposta arrivata dopo il ritorno.'
	);
	await expect(d).toContainText('Non torna ciò che Claude ha fatto fuori da questi file');
	await expect(d.locator('.evento-riga__file code').first()).toBeVisible();
	// il comando di prima non c'è due volte: nella riga resta quello della domanda
	await expect(riga.getByRole('button', { name: 'Annulla il ritorno' })).toHaveCount(1);
	// il fuoco va al comando sicuro, e la domanda sta in vista sopra il campo
	await expect(d.getByRole('button', { name: 'Lascia così' })).toBeFocused();
	await expect
		.poll(async () =>
			d.evaluate((e) => {
				const r = e.getBoundingClientRect();
				const campo = document.querySelector('.conversazione__campo')!.getBoundingClientRect();
				const lista = document.querySelector('#turni')!.getBoundingClientRect();
				return r.bottom <= campo.top + 1 && r.top >= lista.top - 1;
			})
		)
		.toBe(true);
	await expectNoPageA11yViolations(page);
	await foto(page, '01-domanda-nella-riga');
	// niente è ancora cambiato
	expect(await nomiDeiFile(page)).toEqual(prima);

	// Esc, dentro la domanda, è «Lascia così»: la domanda si chiude, il comando torna e ha il fuoco, i file sono come prima
	await page.keyboard.press('Escape');
	await expect(d).toHaveCount(0);
	await expect(riga.getByRole('button', { name: 'Annulla il ritorno' })).toBeFocused();
	expect(await nomiDeiFile(page)).toEqual(prima);

	// la si riapre e si conferma: i file tornano com'erano subito prima del ritorno (anche quelli della risposta di dopo vanno via)
	await riga.getByRole('button', { name: 'Annulla il ritorno' }).click();
	await d.getByRole('button', { name: 'Annulla il ritorno' }).click();
	await expect(d).toHaveCount(0);
	await expect.poll(() => nomiDeiFile(page)).toEqual(['index.html', 'stile.css']);
	await expect(rigaDelRitorno(page)).toContainText(/Ritorno annullato alle \d\d:\d\d/);
	await foto(page, '02-annullato');
	expect(errori).toEqual([]);
});

test('dopo il ritorno è arrivata altro lavoro: la domanda sta anche nella riga della storia, nella colonna del testo', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await dopoIlRitorno(page, true);
	await page.locator('#palco').getByRole('tab', { name: 'La storia' }).click();
	const evento = page.locator('#palco .storia .storia__evento[data-ritorno-di]').last();
	await evento.getByRole('button', { name: 'Annulla il ritorno' }).click();
	const d = domanda(evento);
	await expect(d).toBeVisible();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	// il fuoco va alla domanda della storia (da cui si è chiesto), non a quella della conversazione
	await expect(d.getByRole('button', { name: 'Lascia così' })).toBeFocused();
	// la domanda sta sotto la frase, nella colonna del testo (non sotto l'ora)
	const colonne = await evento.evaluate((e) => {
		const t = e.querySelector('span[id^="evento-"]')!.getBoundingClientRect();
		const q = e.querySelector('.evento-riga__conferma')!.getBoundingClientRect();
		return { testoX: t.left, domandaX: q.left, testoY: t.bottom, domandaY: q.top };
	});
	expect(Math.abs(colonne.domandaX - colonne.testoX)).toBeLessThan(2);
	expect(colonne.domandaY).toBeGreaterThanOrEqual(colonne.testoY - 1);
	await expectNoPageA11yViolations(page);
	await foto(page, '03-domanda-nella-storia');
	await d.getByRole('button', { name: 'Lascia così' }).click();
	await expect(d).toHaveCount(0);
	await expect(evento.getByRole('button', { name: 'Annulla il ritorno' })).toBeFocused();
	await evento.getByRole('button', { name: 'Annulla il ritorno' }).click();
	await d.getByRole('button', { name: 'Annulla il ritorno' }).click();
	await expect.poll(() => nomiDeiFile(page)).toEqual(['index.html', 'stile.css']);
	await expect(page.locator('#palco .storia .storia__evento').last()).toContainText(
		/Ritorno delle \d\d:\d\d annullato/
	);
	expect(errori).toEqual([]);
});

test('un file toccato a mano dopo il ritorno: la riga lo dice prima di annullare, senza parlare di risposte', async ({
	page
}) => {
	await dopoIlRitorno(page, false);
	// la persona ha aggiunto un file da sé, nella cartella del progetto (il computer finto lo sa: `window.__finto`)
	await page.evaluate(
		(dir) =>
			(
				window as unknown as {
					__finto: { scriviFile: (d: string, n: string, t: string) => void };
				}
			).__finto.scriviFile(dir, 'a-mano.txt', 'una nota mia'),
		CARTELLA
	);
	const riga = rigaDelRitorno(page);
	await riga.getByRole('button', { name: 'Annulla il ritorno' }).click();
	const d = domanda(riga);
	await expect(d).toBeVisible();
	await expect(d).toContainText('a-mano.txt');
	await expect(d).not.toContainText('risposta arrivata dopo il ritorno');
	await expect(d).toContainText('Subito dopo potrai annullare.');
	await d.getByRole('button', { name: 'Lascia così' }).click();
	expect(await nomiDeiFile(page)).toEqual(['a-mano.txt', 'index.html']);
});

test('con la tastiera: la domanda si apre con Invio, «Lascia così» ha il fuoco, Tab porta al comando che conferma, Esc la chiude', async ({
	page
}) => {
	await dopoIlRitorno(page, true);
	const riga = rigaDelRitorno(page);
	await riga.getByRole('button', { name: 'Annulla il ritorno' }).focus();
	await page.keyboard.press('Enter');
	const d = domanda(riga);
	await expect(d.getByRole('button', { name: 'Lascia così' })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(d.getByRole('button', { name: 'Annulla il ritorno' })).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('Escape');
	await expect(d).toHaveCount(0);
	await expect(riga.getByRole('button', { name: 'Annulla il ritorno' })).toBeFocused();
	// una seconda volta, e Invio su «Lascia così»: come Esc
	await page.keyboard.press('Enter');
	await expect(d.getByRole('button', { name: 'Lascia così' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(d).toHaveCount(0);
	await expect(riga.getByRole('button', { name: 'Annulla il ritorno' })).toBeFocused();
});

// `percorso-v1.8.18` (giudizio della #392, Minore 2): chiudendo la domanda il comando della riga torna a fine uscita, non al primo fotogramma
// (per 280 ms c'erano due «Annulla il ritorno», uno col fuoco). Qui col movimento pieno: con meno movimento l'uscita dura zero e non c'è niente da vedere.
test.describe('chiusa la domanda, con il movimento pieno', () => {
	test.use({ reducedMotion: 'no-preference' });
	for (const gesto of ['«Lascia così»', 'Esc'] as const) {
		test(`${gesto}: per tutta l'uscita la domanda e non il comando della riga, il fuoco resta su «Lascia così» e a fine uscita va al comando; non dura più dell'apertura`, async ({
			page
		}) => {
			await dopoIlRitorno(page, true);
			const riga = rigaDelRitorno(page);
			// quanto dura l'apertura, misurata come la chiusura (dal gesto al primo fotogramma in cui la domanda c'è e non si anima più): nelle stesse condizioni
			await page.evaluate(() => {
				const w = window as unknown as { __apertura: { t0: number; fine: number | null } };
				w.__apertura = { t0: 0, fine: null };
				const giro = () => {
					const t = performance.now() - w.__apertura.t0;
					const c = document.querySelector('.evento-riga__conferma');
					if (c && c.getAnimations().length === 0 && w.__apertura.fine === null && t > 20)
						w.__apertura.fine = t;
					if (w.__apertura.fine === null && t < 3000) requestAnimationFrame(giro);
				};
				document.addEventListener(
					'click',
					() => {
						w.__apertura.t0 = performance.now();
						requestAnimationFrame(giro);
					},
					{ capture: true, once: true }
				);
			});
			await riga.getByRole('button', { name: 'Annulla il ritorno' }).click();
			const d = domanda(riga);
			await expect(d).toBeVisible();
			await expect(d.getByRole('button', { name: 'Lascia così' })).toBeFocused();
			// finita l'apertura: niente che si muove
			await page.evaluate(async () => {
				for (let i = 0; i < 40; i++) {
					await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
					if (
						!document
							.getAnimations()
							.some(
								(a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity
							)
					)
						return;
				}
			});
			// un fotogramma per volta, dal gesto in poi: che cosa c'è, e dov'è il fuoco
			await page.evaluate(() => {
				type Campione = { t: number; domanda: boolean; comando: boolean; fuoco: string };
				const campioni: Campione[] = [];
				const w = window as unknown as { __uscita: { campioni: Campione[]; t0: number } };
				w.__uscita = { campioni, t0: 0 };
				const comando = () => {
					const b = document.querySelector<HTMLElement>(
						'li.evento-riga[data-ritorno-di] > button.comando'
					);
					return !!b && b.offsetParent !== null && getComputedStyle(b).visibility !== 'hidden';
				};
				const campiona = () => {
					campioni.push({
						t: performance.now() - w.__uscita.t0,
						domanda: !!document.querySelector('.evento-riga__conferma'),
						comando: comando(),
						fuoco: (document.activeElement?.textContent ?? '').trim()
					});
				};
				// un campione a ogni fotogramma, e uno a ogni cambio della pagina (in WebKit senza schermo i fotogrammi sono radi: i cambi no)
				const giro = () => {
					campiona();
					if (performance.now() - w.__uscita.t0 < 1200) requestAnimationFrame(giro);
				};
				const via = () => {
					if (w.__uscita.t0) return;
					w.__uscita.t0 = performance.now();
					new MutationObserver(() => {
						if (performance.now() - w.__uscita.t0 < 1200) campiona();
					}).observe(document.body, {
						subtree: true,
						childList: true,
						attributes: true,
						attributeFilter: ['hidden', 'style', 'class']
					});
					requestAnimationFrame(giro);
				};
				document.addEventListener('click', via, { capture: true, once: true });
				document.addEventListener('keydown', via, { capture: true, once: true });
			});
			if (gesto === 'Esc') await page.keyboard.press('Escape');
			else await d.getByRole('button', { name: 'Lascia così' }).click();
			await expect(d).toHaveCount(0);
			await expect(riga.getByRole('button', { name: 'Annulla il ritorno' })).toBeFocused();
			await page.waitForTimeout(400);
			const { campioni } = await page.evaluate(
				() =>
					(
						window as unknown as {
							__uscita: {
								campioni: { t: number; domanda: boolean; comando: boolean; fuoco: string }[];
							};
						}
					).__uscita
			);
			expect(campioni.length, JSON.stringify(campioni)).toBeGreaterThan(2);
			// mai la domanda e il comando della riga insieme
			expect(campioni.filter((c) => c.domanda && c.comando)).toEqual([]);
			// finché la domanda c'è, il fuoco è su «Lascia così»
			expect([...new Set(campioni.filter((c) => c.domanda).map((c) => c.fuoco))]).toEqual([
				'Lascia così'
			]);
			// la domanda se ne va, e solo allora il comando torna
			campioni.sort((a, b) => a.t - b.t);
			const via = campioni.find((c) => !c.domanda)!.t;
			const torna = campioni.find((c) => c.comando)!.t;
			expect(torna).toBeGreaterThanOrEqual(via - 20);
			// la chiusura non dura più dell'apertura (stessa durata dei token, `--t-medio` e `--t-uscita`): misurate nelle stesse condizioni
			const apertura = await page.evaluate(
				() => (window as unknown as { __apertura: { fine: number | null } }).__apertura.fine
			);
			expect(apertura, "l'apertura non è stata misurata").not.toBeNull();
			expect(via).toBeLessThanOrEqual(apertura! + 60);
		});
	}
});

for (const [larghezza, altezza] of [
	[390, 844],
	[800, 600],
	[1366, 640]
] as const) {
	test(`${larghezza}×${altezza}: il titolo e i due comandi della domanda stanno in vista sopra il campo (tutta la domanda dove ci sta), anche al 150% e al 200%`, async ({
		page
	}) => {
		await page.setViewportSize({ width: larghezza, height: altezza });
		await dopoIlRitorno(page, true);
		for (const misura of ['100', '150', '200']) {
			await page.evaluate((m) => document.documentElement.setAttribute('data-misura', m), misura);
			const riga = rigaDelRitorno(page);
			await riga.scrollIntoViewIfNeeded();
			await riga.getByRole('button', { name: 'Annulla il ritorno' }).click();
			const d = domanda(riga);
			await expect(d).toBeVisible();
			// finita l'apertura: il titolo e i comandi stanno nella lista, sopra il campo; la domanda non esce a destra
			await expect
				.poll(
					async () =>
						d.evaluate((e) => {
							const campo = document
								.querySelector('.conversazione__campo')!
								.getBoundingClientRect();
							const lista = document
								.querySelector('.conversazione__turni')!
								.getBoundingClientRect();
							const t = e.querySelector('.evento-riga__titolo')!.getBoundingClientRect();
							const c = e.querySelector('.evento-riga__comandi')!.getBoundingClientRect();
							const r = e.getBoundingClientRect();
							return {
								titoloIn: t.top >= lista.top - 1 && t.bottom <= campo.top + 1,
								comandiIn: c.top >= lista.top - 1 && c.bottom <= campo.top + 1,
								destra: r.right <= innerWidth + 1,
								sinistra: r.left >= -1
							};
						}),
					{ message: `${larghezza}×${altezza}, misura ${misura}`, timeout: 8000 }
				)
				.toEqual({ titoloIn: true, comandiIn: true, destra: true, sinistra: true });
			await foto(page, `04-${larghezza}x${altezza}-${misura}`);
			await d.getByRole('button', { name: 'Lascia così' }).click();
			await expect(d).toHaveCount(0);
			// chiusa la domanda la riga, col suo comando, non resta tagliata sopra la testata o sotto il campo
			await expect
				.poll(
					async () =>
						riga.evaluate((e) => {
							const lista = document
								.querySelector('.conversazione__turni')!
								.getBoundingClientRect();
							const campo = document
								.querySelector('.conversazione__campo')!
								.getBoundingClientRect();
							const b = e.querySelector<HTMLElement>('button.comando')!.getBoundingClientRect();
							return b.top >= lista.top - 1 && b.bottom <= Math.min(lista.bottom, campo.top) + 1;
						}),
					{
						message: `dopo «Lascia così», ${larghezza}×${altezza}, misura ${misura}`,
						timeout: 8000
					}
				)
				.toBe(true);
		}
	});
}
