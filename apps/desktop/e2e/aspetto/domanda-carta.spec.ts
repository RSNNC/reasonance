import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer } from '../personas/computer';

/**
 * La domanda dell'agente (#356), con lo stesso aspetto che ha nel percorso del design system (`#domanda-agente`,
 * `.turno__chiede`). Alle quattro misure del percorso e nei due temi:
 *
 * - **sempre**: la carta e il campo che diventa «Rispondi a Claude» stanno nella finestra (niente scorrimento di lato), la
 *   carta si vede tutta senza scorrere e non è coperta dal campo, il punto della linea che aspetta ha l'anello nell'accento e
 *   il suo nome; a 1440×900 di giorno anche axe;
 * - **con la pagina viva del percorso** (`E2E_PERCORSO`, di serie `http://127.0.0.1:4310/percorso/index.html`): le stesse
 *   misure del percorso, lette sulla carta: l'imbottitura, l'angolo, il fondo, l'ombra, il carattere, il colore e
 *   l'interlinea delle sue frasi, e il posto sotto la domanda. Il percorso porta ancora il segno «da fare» e «#356»: sono la
 *   sua impalcatura, e non stanno nell'app. Se la pagina non risponde, la parte con il percorso salta e lo dice.
 *
 * Le foto in `screenshot-app-test/domande/` (`carta-…`), e accanto a quelle del percorso quando risponde.
 */

const RADICE = resolve(import.meta.dirname, '../../../../screenshot-app-test');
const FOTO = resolve(RADICE, 'domande');
const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4310/percorso/index.html';

const MISURE = [
	{ nome: '1440x900', width: 1440, height: 900 },
	{ nome: '800x600', width: 800, height: 600 },
	{ nome: '1366x640', width: 1366, height: 640 },
	{ nome: '390x844', width: 390, height: 844 }
] as const;
const TEMI = ['giorno', 'notte'] as const;

test.use({ reducedMotion: 'reduce' });

let conPercorso = false;
test.beforeAll(async ({ request }) => {
	mkdirSync(FOTO, { recursive: true });
	conPercorso = await request
		.get(PERCORSO, { timeout: 2000 })
		.then((r) => r.ok())
		.catch(() => false);
});

interface Misure {
	carta: {
		display: string;
		padding: string;
		raggio: string;
		sfondo: string;
		ombra: string;
		spazio: string;
		/** quanto sta a destra della domanda, in px (la stessa colonna) */
		dallaDomanda: number;
		/** la larghezza della carta sulla larghezza del turno */
		larghezzaRelativa: number;
	};
	frase: {
		fontSize: string;
		fontFamily: string;
		fontWeight: string;
		color: string;
		lineHeight: string;
	};
	nota: { fontSize: string; color: string; fontFamily: string };
	turno: { filettoVivo: string; oraColore: string };
}

/** Le misure della carta nella pagina dell'app o in quella del percorso (stesse classi del disegno). */
function misura(page: Page): Promise<Misure> {
	return page.evaluate(() => {
		const carta = document.querySelector<HTMLElement>('.turno__chiede')!;
		const turno = carta.closest<HTMLElement>('li.turno')!;
		const dom = turno.querySelector<HTMLElement>('.turno__domanda')!;
		const cs = (e: Element) => getComputedStyle(e);
		const c = carta.getBoundingClientRect();
		const t = turno.getBoundingClientRect();
		const frase = carta.querySelector('p')!;
		const nota = carta.querySelector('small')!;
		const ora = turno.querySelector<HTMLElement>('.ora')!;
		return {
			carta: {
				display: cs(carta).display,
				padding: cs(carta).padding,
				raggio: cs(carta).borderRadius,
				sfondo: cs(carta).backgroundColor,
				ombra: cs(carta).boxShadow,
				spazio: cs(carta).rowGap,
				dallaDomanda: Math.round((c.left - dom.getBoundingClientRect().left) * 10) / 10,
				larghezzaRelativa: Math.round((c.width / t.width) * 100) / 100
			},
			frase: {
				fontSize: cs(frase).fontSize,
				fontFamily: cs(frase).fontFamily,
				fontWeight: cs(frase).fontWeight,
				color: cs(frase).color,
				lineHeight: cs(frase).lineHeight
			},
			nota: { fontSize: cs(nota).fontSize, color: cs(nota).color, fontFamily: cs(nota).fontFamily },
			turno: {
				// il filetto del turno vivo (::before) e l'ora nell'accento
				filettoVivo: getComputedStyle(turno, '::before').backgroundColor,
				oraColore: cs(ora).color
			}
		};
	});
}

async function laFineDelleEntrate(page: Page): Promise<void> {
	await page.evaluate(async () => {
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const inCorsa = document
				.getAnimations()
				.filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
			if (!inCorsa.length) return;
			await Promise.all(inCorsa.map((a) => a.finished.catch(() => undefined)));
		}
	});
	await page.waitForTimeout(100);
}

async function appConLaCarta(page: Page, tema: (typeof TEMI)[number], m: (typeof MISURE)[number]) {
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.addInitScript((t) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
	}, tema);
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	const campo = page.getByRole('textbox', { name: 'La tua domanda' });
	await expect(campo).toBeVisible();
	await campo.fill('Aggiungi il modulo anche in inglese');
	await campo.press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella
			.waitFor({ state: 'visible', timeout: 2000 })
			.then(() => true)
			.catch(() => false)
	)
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(page.locator('#turni .turno__chiede')).toBeVisible({ timeout: 15_000 });
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false'
	);
	await laFineDelleEntrate(page);
}

const misureApp = new Map<string, Misure>();

for (const tema of TEMI)
	for (const m of MISURE)
		test(`la domanda dell'agente sta bene nella finestra (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await appConLaCarta(page, tema, m);
			misureApp.set(`${tema}-${m.nome}`, await misura(page));

			const geometria = await page.evaluate(() => {
				const r = (s: string) => document.querySelector<HTMLElement>(s)?.getBoundingClientRect();
				const carta = r('.turno__chiede')!;
				const campo = r('#campo')!;
				const finestra = { w: innerWidth, h: innerHeight };
				const radice = document.scrollingElement!;
				const punto = document.querySelector<HTMLElement>('.segno[data-aspetta]');
				return {
					carta: { l: carta.left, r: carta.right, t: carta.top, b: carta.bottom },
					campo: { t: campo.top, b: campo.bottom },
					finestra,
					scorreDiLato: radice.scrollWidth > radice.clientWidth + 1,
					puntoNome: punto?.getAttribute('aria-label') ?? '',
					anello: punto ? getComputedStyle(punto, '::after').boxShadow : '',
					// chi sta sopra al centro della carta: la carta stessa, non il campo né la linea
					sopra: (() => {
						const x = (carta.left + carta.right) / 2;
						const y = (carta.top + carta.bottom) / 2;
						const e = document.elementFromPoint(x, y);
						return !!e?.closest('.turno__chiede');
					})()
				};
			});
			expect(geometria.scorreDiLato, 'la pagina scorre di lato').toBe(false);
			expect(geometria.carta.l, 'la carta esce a sinistra').toBeGreaterThanOrEqual(0);
			expect(geometria.carta.r, 'la carta esce a destra').toBeLessThanOrEqual(
				geometria.finestra.w + 0.5
			);
			expect(geometria.carta.t, 'la carta esce in alto').toBeGreaterThanOrEqual(0);
			expect(geometria.carta.b, 'la carta sta sotto il campo').toBeLessThanOrEqual(
				geometria.campo.t + 1
			);
			expect(geometria.sopra, 'qualcosa copre la carta').toBe(true);
			// il punto della linea che aspetta ha il suo nome e l'anello nell'accento
			expect(geometria.puntoNome).toMatch(/aspetta la tua risposta/);
			expect(geometria.anello).toMatch(/\d/);
			// il campo è «Rispondi a Claude» e ha il fuoco
			const campo = page.getByRole('textbox', { name: 'La tua risposta a Claude' });
			await expect(campo).toBeFocused();
			await expect(campo).toHaveAttribute('placeholder', 'Rispondi a Claude');
			if (tema === 'giorno' && m.nome === '1440x900') await expectNoPageA11yViolations(page);
			await page.screenshot({ path: resolve(FOTO, `carta-app-${tema}-${m.nome}.png`) });
		});

test('la domanda dell’agente ha le stesse misure del percorso', async ({ browser }) => {
	test.skip(!conPercorso, `la pagina viva del percorso (${PERCORSO}) non risponde`);
	test.setTimeout(600_000);
	const diverse: string[] = [];
	for (const tema of TEMI)
		for (const m of MISURE) {
			const ctxApp = await browser.newContext({ reducedMotion: 'reduce' });
			const pApp = await ctxApp.newPage();
			await appConLaCarta(pApp, tema, m);
			const app = await misura(pApp);
			const fotoApp = await pApp.screenshot();
			await ctxApp.close();

			const ctx = await browser.newContext({
				viewport: { width: m.width, height: m.height },
				reducedMotion: 'reduce'
			});
			await ctx.addInitScript((t) => {
				localStorage.setItem('reasonance-tema', t);
				localStorage.setItem('reasonance-movimento', 'ridotto');
			}, tema);
			const p = await ctx.newPage();
			await p.goto(`${PERCORSO}#domanda-agente`);
			await p.waitForSelector('.turno__chiede', { state: 'visible', timeout: 20_000 });
			await p.waitForTimeout(1200);
			const per = await misura(p);
			const fotoPercorso = await p.screenshot();
			await ctx.close();

			const dove = `${tema}, ${m.nome}`;
			const confronta = (che: string, a: unknown, b: unknown) => {
				if (JSON.stringify(a) !== JSON.stringify(b))
					diverse.push(
						`${dove} · ${che}: app ${JSON.stringify(a)} ≠ percorso ${JSON.stringify(b)}`
					);
			};
			confronta('carta', app.carta, per.carta);
			confronta('frase', app.frase, per.frase);
			confronta('nota', app.nota, per.nota);
			confronta('turno vivo', app.turno, per.turno);

			const doppia = await browser.newContext({
				viewport: { width: m.width * 2 + 48, height: m.height + 72 }
			});
			const d = await doppia.newPage();
			await d.setContent(`<!doctype html><meta charset="utf-8">
				<body style="margin:0;padding:12px;display:flex;gap:24px;background:#777;font:600 15px system-ui;color:#fff">
				<figure style="margin:0"><figcaption style="padding:0 0 8px">App · domanda dell'agente (#356) · ${dove}</figcaption>
				<img src="data:image/png;base64,${fotoApp.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
				<figure style="margin:0"><figcaption style="padding:0 0 8px">Percorso · #domanda-agente · ${dove}</figcaption>
				<img src="data:image/png;base64,${fotoPercorso.toString('base64')}" width="${m.width}" height="${m.height}"></figure>`);
			writeFileSync(
				resolve(FOTO, `carta-fianco-a-fianco-${tema}-${m.nome}.png`),
				await d.screenshot()
			);
			await doppia.close();
		}
	expect(diverse, 'differenze fra la carta dell’app e quella del percorso').toEqual([]);
});

// ---------- Le soglie di impaginazione (soglie.mjs sui fogli del disegno) ----------
// Le larghezze a cui il disegno cambia impaginazione (le regole @media e @container dei fogli): 318/319 (19,9rem), 320 e 384
// (20rem, 24rem), 480 (30rem del contenitore), 640 (40rem del lettore), 768 (48rem: la forma stretta), 1024 (64rem: la linea
// compatta), ognuna col pixel prima e col pixel dopo. Le altezze: 900, 640 (40rem), 479 (sotto i 30rem) e 671 (sotto i 42rem).
// La carta, il campo e il punto che aspetta stanno nella finestra e non si coprono a ogni misura fra una soglia e l'altra.
const SOGLIE_LARGHEZZA = [318, 319, 320, 383, 384, 385, 767, 768, 769, 1023, 1024, 1025];
const SOGLIE_ALTEZZA = [900, 640, 479];

for (const altezza of SOGLIE_ALTEZZA)
	for (const larghezza of SOGLIE_LARGHEZZA)
		test(`la domanda dell'agente sta bene alla soglia ${larghezza}×${altezza}`, async ({
			page
		}) => {
			test.setTimeout(60_000);
			await appConLaCarta(page, 'giorno', {
				nome: `${larghezza}x${altezza}`,
				width: larghezza,
				height: altezza
			} as (typeof MISURE)[number]);
			const g = await page.evaluate(() => {
				const carta = document.querySelector<HTMLElement>('.turno__chiede')!;
				const c = carta.getBoundingClientRect();
				const campoEl = document.querySelector<HTMLElement>('#campo')!;
				const f = campoEl.getBoundingClientRect();
				const radice = document.scrollingElement!;
				// il testo della carta sta dentro la carta (niente parole fuori, niente tagli)
				const fuori = [...carta.querySelectorAll('p, small')].filter((e) => {
					const r = e.getBoundingClientRect();
					return r.right > c.right + 0.5 || r.left < c.left - 0.5;
				}).length;
				const e = document.elementFromPoint((c.left + c.right) / 2, (c.top + c.bottom) / 2);
				return {
					dentroADestra: c.right <= innerWidth + 0.5 && c.left >= -0.5,
					scorreDiLato: radice.scrollWidth > radice.clientWidth + 1,
					copertaDalCampo: c.bottom > f.top + 1 && c.top < f.bottom,
					visibile: !!e?.closest('.turno__chiede'),
					testoFuori: fuori
				};
			});
			expect(g, `${larghezza}×${altezza}`).toEqual({
				dentroADestra: true,
				scorreDiLato: false,
				copertaDalCampo: false,
				visibile: true,
				testoFuori: 0
			});
		});
