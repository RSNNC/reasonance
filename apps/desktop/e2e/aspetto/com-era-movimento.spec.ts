import { test, expect, type Page } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo, conversazione } from '../personas/percorsi';

/**
 * Il movimento di «Guarda com'era» (#387), con movimento pieno, misurato accanto al percorso (`percorso-v1.8.3`): le stesse
 * misure dalla stessa strada (le animazioni che il browser ha in corsa), perché un'immagine ferma non dice la velocità.
 *
 * - il chip «Com'era alle…» e «Torna ad adesso» entrano come ogni cosa che entra (`--t-entrata`, sale di
 *   `--spostamento-entrata`), e a «Torna ad adesso» escono sfumando (`--t-uscita`);
 * - la finestra del risultato prende l'anello del ritorno con una transizione (`--t-medio`, `--curva-standard`);
 * - la foto della pagina vola nella linea, a fine turno: `--t-lungo`, `--curva-standard`, dal riquadro del risultato a quello
 *   della figurina di adesso, e poi sfuma in `--t-rapido`.
 *
 * Le misure del percorso si leggono se la sua pagina risponde (`E2E_PERCORSO`, di serie `http://127.0.0.1:4310/percorso/`):
 * `python3 -m http.server 4310 -d <repo del design system>`. Le scrive in `screenshot-app-test/com-era/movimento.json`.
 */

test.use({ reducedMotion: 'no-preference', viewport: { width: 1440, height: 900 } });

const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4310/percorso/index.html';
interface Animazione {
	dove: string;
	durata: number;
	curva: string;
	proprieta: string[];
}
/**
 * Le animazioni in corsa su questi elementi, appena partite. Prima di ogni transizione Svelte crea un'animazione segnaposto che dura
 * quanto il ritardo (qui 0) e vive fino al fotogramma dopo (`transitions.js`, «create a dummy animation that lasts as long as the
 * delay»): non è il movimento, e si salta. Presa per buona faceva cadere a caso la prova con «durata 0» (#435).
 */
async function animazioni(page: Page, selettore: string): Promise<Animazione[]> {
	for (let i = 0; i < 40; i++) {
		const trovate = await page.evaluate((sel) => {
			return [...document.querySelectorAll(sel)].flatMap((el) =>
				el
					.getAnimations()
					.filter((a) => Number(a.effect!.getTiming().duration) > 0)
					.map((a) => {
						const t = a.effect!.getTiming();
						return {
							dove: el.className || el.tagName,
							durata: Number(t.duration),
							curva: String(t.easing),
							proprieta: [
								...new Set(
									(a.effect as KeyframeEffect)
										.getKeyframes()
										.flatMap((k) =>
											Object.keys(k).filter(
												(p) => !['offset', 'easing', 'composite', 'computedOffset'].includes(p)
											)
										)
								)
							]
						};
					})
			);
		}, selettore);
		if (trovate.length) return trovate;
		await page.waitForTimeout(25);
	}
	return [];
}

test('guardare com’era: il chip entra in --t-entrata, l’anello arriva in --t-medio; la foto vola in --t-lungo', async ({
	page
}) => {
	test.setTimeout(120_000);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		fotoDellaPagina: true
	});
	await page.goto('/');
	// i tempi del disegno con movimento pieno (token.css), come le altre prove del movimento pieno
	const tEntrata = 500; // --t-entrata
	const tUscita = 300; // --t-uscita
	const tMedio = 300; // --t-medio
	const tLungo = 760; // --t-lungo

	// il volo: un osservatore registra l'animazione della copia appena nata
	await page.evaluate(() => {
		const w = window as unknown as { __voli: unknown[] };
		w.__voli = [];
		new MutationObserver((muts) => {
			for (const m of muts)
				for (const n of m.addedNodes)
					if (n instanceof HTMLElement && n.classList.contains('volo'))
						queueMicrotask(() => {
							const a = n.getAnimations().map((x) => {
								const t = x.effect!.getTiming();
								return { durata: Number(t.duration), curva: String(t.easing) };
							});
							const r = n.getBoundingClientRect();
							w.__voli.push({ a, da: [r.left, r.top, r.width, r.height] });
						});
		}).observe(document.body, { childList: true });
	});

	for (const testo of ['Fammi una pagina per il mio ristorante', 'Fai tutto rosso']) {
		await campo(page).fill(testo);
		await campo(page).press('Enter');
		const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
		if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await expect(page.locator('.segno--adesso .figura--foto img')).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(tLungo + 300);
	}
	const voli = (await page.evaluate(() => (window as unknown as { __voli: unknown[] }).__voli)) as {
		a: { durata: number; curva: string }[];
		da: number[];
	}[];
	expect(voli.length, 'la foto vola nella linea a ogni fine turno').toBeGreaterThanOrEqual(1);
	expect(voli[0]!.a[0]!.durata).toBe(tLungo);
	const misure: Record<string, unknown> = {
		volo: { durata: voli[0]!.a[0]!.durata, curva: voli[0]!.a[0]!.curva }
	};

	// guardare: il chip e «Torna ad adesso» entrano; la finestra prende l'anello
	await page.locator('.linea button.segno[data-punto]').nth(1).click();
	const entrata = await animazioni(page, '.anteprima__quando, [data-adesso]');
	expect(
		entrata.length,
		'il chip e «Torna ad adesso» entrano con un movimento'
	).toBeGreaterThanOrEqual(1);
	for (const a of entrata)
		expect(a.durata, `entrata di ${a.dove}`).toBeGreaterThanOrEqual(tEntrata);
	misure.entrata = entrata;
	const anello = await page.evaluate(() => {
		const f = document.querySelector('#palco .anteprima__finestra')!;
		const s = getComputedStyle(f);
		return {
			proprieta: s.transitionProperty,
			durata: s.transitionDuration,
			curva: s.transitionTimingFunction
		};
	});
	expect(anello.proprieta).toContain('box-shadow');
	expect(parseFloat(anello.durata.split(',')[0]!) * 1000).toBe(tMedio);
	misure.anello = anello;

	// tornare ad adesso: escono sfumando in --t-uscita
	await page.waitForTimeout(tEntrata + 100); // l'entrata è finita: si misura l'uscita, non l'entrata ancora in corsa
	await page.keyboard.press('Escape'); // la scheda
	const fuori = animazioni(page, '.anteprima__quando, [data-adesso]');
	await page.getByRole('button', { name: 'Torna ad adesso', exact: true }).first().click();
	const uscita = await fuori;
	if (uscita.length)
		for (const a of uscita)
			expect(a.durata, `uscita di ${a.dove}`).toBeLessThanOrEqual(Math.max(tUscita, tEntrata));
	misure.uscita = uscita;

	// il percorso, se risponde: lo stesso gesto, le stesse misure
	const conPercorso = await page.request
		.get(PERCORSO, { timeout: 2000 })
		.then((r) => r.ok())
		.catch(() => false);
	if (conPercorso) {
		const p = await page.context().newPage();
		await p.setViewportSize({ width: 1440, height: 900 });
		await p.goto(`${PERCORSO}#fatto`);
		await p.waitForTimeout(2500);
		await p.evaluate(() =>
			(window as unknown as { __direzione: { guarda(n: number): void } }).__direzione.guarda(2)
		);
		misure.percorso = {
			entrata: await animazioni(p, '[data-quando], [data-adesso]'),
			t: { entrata: tEntrata, medio: tMedio, lungo: tLungo }
		};
		await p.close();
	}
	const { mkdirSync, writeFileSync } = await import('node:fs');
	const { resolve } = await import('node:path');
	const dir = resolve(import.meta.dirname, '../../../../screenshot-app-test/com-era');
	mkdirSync(dir, { recursive: true });
	writeFileSync(resolve(dir, 'movimento.json'), JSON.stringify(misure, null, 2));
});

// Revisione estetica, c P8: la foto vola nella linea solo a «Fatto». Non dopo un ritorno né dopo il suo annullamento (lì la
// foto di adesso si rifà senza volo), e non compare di colpo sopra la pagina viva: entra con una dissolvenza e il tragitto dura
// quanto nel percorso (`--t-lungo`, `--curva-standard`).
test('il volo della pagina nella linea c’è solo a «Fatto», non dopo un ritorno né dopo il suo annullamento', async ({
	page
}) => {
	test.setTimeout(120_000);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		fotoDellaPagina: true
	});
	await page.goto('/');
	await page.evaluate(() => {
		const w = window as unknown as { __voli: { opacitaIniziale: string; durata: number }[] };
		w.__voli = [];
		new MutationObserver((muts) => {
			for (const m of muts)
				for (const n of m.addedNodes)
					if (n instanceof HTMLElement && n.classList.contains('volo'))
						queueMicrotask(() => {
							const a = n.getAnimations()[0]!;
							const k = (a.effect as KeyframeEffect).getKeyframes();
							w.__voli.push({
								opacitaIniziale: String(k[0]!.opacity),
								durata: Number(a.effect!.getTiming().duration)
							});
						});
		}).observe(document.body, { childList: true });
	});
	const nVoli = () =>
		page.evaluate(() => (window as unknown as { __voli: unknown[] }).__voli.length);
	const chiedi = async (testo: string) => {
		await campo(page).fill(testo);
		await campo(page).press('Enter');
		const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
		if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await expect(page.locator('.segno--adesso .figura--foto img')).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(1800 + 760 + 400);
	};
	await chiedi('Fammi una pagina per il mio ristorante');
	await chiedi('Fai tutto rosso');
	const dopoFatto = await nVoli();
	expect(dopoFatto, 'a «Fatto» la foto vola').toBeGreaterThanOrEqual(2);
	const voli = await page.evaluate(
		() => (window as unknown as { __voli: { opacitaIniziale: string; durata: number }[] }).__voli
	);
	// parte invisibile e si fa vedere: nessun salto sopra la pagina viva; dura quanto `--t-lungo`
	expect(voli[0]!.opacitaIniziale).toBe('0');
	expect(voli[0]!.durata).toBe(760);

	// il ritorno: la foto di adesso si rifà (1,8 s dopo), ma non vola
	const risposta = conversazione(page).locator('li.turno[data-risposta]').nth(1);
	await risposta.hover();
	await risposta.getByRole('button', { name: 'Torna a prima di questa risposta' }).click();
	await page
		.locator('#scheda[data-aperta]')
		.getByRole('button', { name: /^Sì, torna alle/ })
		.click();
	const riga = conversazione(page).locator('li.evento-riga[data-ritorno-di]');
	await expect(riga).toContainText("Sei tornato a com'era alle");
	await page.waitForTimeout(1800 + 760 + 600);
	expect(await nVoli(), 'dopo un ritorno la foto non vola').toBe(dopoFatto);

	// l'annullamento del ritorno: lo stesso
	await riga.getByRole('button', { name: 'Annulla il ritorno' }).click();
	await expect(riga).toContainText('Ritorno annullato');
	await page.waitForTimeout(1800 + 760 + 600);
	expect(await nVoli(), 'dopo l’annullamento la foto non vola').toBe(dopoFatto);
});
