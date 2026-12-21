import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer, type Computer } from '../personas/computer';
import { campo, conversazione } from '../personas/percorsi';
import { curriculum } from '../fixtures/documenti';

/**
 * L'anteprima dei documenti (#388) ha lo stesso aspetto che ha nel percorso (v1.8.4: `#curriculum-docx`, `#spese-foglio`), alle
 * quattro misure e nei due temi. Le stesse misure sulla stessa pagina: la frase e il bottone, la didascalia, la pagina bianca
 * (misura, riempimento, angoli, ombra, colori) e, per il foglio, la tabella (riempimenti, carattere, colori dei filetti).
 * `E2E_PERCORSO` dà la pagina viva del percorso (di serie `http://127.0.0.1:4353/percorso/index.html`, il tag `percorso-v1.8.4`
 * estratto con `git archive`); se non risponde la parte con il percorso salta e lo dice. Foto fianco a fianco in
 * `screenshot-app-test/anteprime/`.
 *
 * Il percorso porta ancora il segno «da fare» nella didascalia: è la sua impalcatura (nell'app la funzione c'è), e per questo la
 * didascalia dell'app è più corta. Il contenuto della pagina del Word è un'altra cosa (il percorso mette un `<article>`, l'app una
 * cornice isolata): si confronta la pagina, non ciò che c'è dentro.
 */

const RADICE = resolve(import.meta.dirname, '../../../../screenshot-app-test');
const FOTO = resolve(RADICE, 'anteprime');
const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4353/percorso/index.html';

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

const TABELLA = {
	fogli: [
		{
			nome: 'Mesi',
			righe: [
				['mese', 'casa', 'spesa', 'auto', 'bollette', 'svago', 'salute'],
				['gennaio', '720', '402', '251', '298', '96', '40'],
				['febbraio', '720', '388', '233', '276', '120', '58'],
				['marzo', '720', '431', '219', '188', '104', '61'],
				['aprile', '720', '409', '240', '164', '131', '55'],
				['maggio', '720', '420', '228', '151', '118', '72']
			],
			righeTotali: 6,
			colonneTotali: 7
		}
	],
	fogliTotali: 1,
	formuleSenzaRisultato: 0
};

const CASI = [
	{ id: 'curriculum-docx', file: 'curriculum.docx', foglio: false },
	{ id: 'spese-foglio', file: 'totali-per-mese.xlsx', foglio: true }
] as const;

interface Misure {
	frase: { testo: string; fontSize: string; color: string; lineHeight: string };
	bottone: { l: number; a: number; fontSize: string };
	didascalia: { fontSize: string; color: string };
	figura: { gap: string; l: number };
	pagina: {
		l: number;
		a: number | 'auto';
		/** Il riquadro scorre da sé (`overflow` non `visible`): altrimenti è alto quanto il suo contenuto e scorre il pannello (#436, punto 14). */
		scorre: boolean;
		padding: string;
		radius: string;
		fondo: string;
		ombra: string;
		colore: string;
		daFraNomeASopra: number;
	};
	tabella?: {
		th: Record<string, string>;
		td: Record<string, string>;
		righe: number;
		colonne: number;
	};
	corpo: { padding: string; gap: string };
	dentroLaFinestra: boolean;
	scorreDiLato: boolean;
}

function misura(page: Page): Promise<Misure> {
	return page.evaluate(() => {
		const q = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;
		const cs = (e: Element) => getComputedStyle(e);
		const r1 = (n: number) => Math.round(n * 10) / 10;
		const corpo = q('.lettore__corpo--fuori');
		const frase = q('.lettore__corpo--fuori .fuori p');
		const bottone = q('.lettore__corpo--fuori .fuori .comando--pieno');
		const fig = q('figure.fuori__anteprima');
		const cap = q('figure.fuori__anteprima figcaption');
		const pagina = q('figure.fuori__anteprima .fuori__pagina');
		const rb = bottone.getBoundingClientRect();
		const rp = pagina.getBoundingClientRect();
		const rfig = fig.getBoundingClientRect();
		const rcap = cap.getBoundingClientRect();
		const foglio = pagina.classList.contains('fuori__pagina--foglio');
		const th = pagina.querySelector('th');
		const td = pagina.querySelector('td');
		const stile = (e: Element) => ({
			padding: cs(e).padding,
			fontSize: cs(e).fontSize,
			color: cs(e).color,
			borderBottomColor: cs(e).borderBottomColor,
			fontWeight: cs(e).fontWeight
		});
		const finestra = q('#palco, .anteprima');
		return {
			frase: {
				testo: (frase.textContent ?? '').replace(/\s+/g, ' ').trim(),
				fontSize: cs(frase).fontSize,
				color: cs(frase).color,
				lineHeight: cs(frase).lineHeight
			},
			bottone: { l: r1(rb.width), a: r1(rb.height), fontSize: cs(bottone).fontSize },
			didascalia: { fontSize: cs(cap).fontSize, color: cs(cap).color },
			figura: { gap: cs(fig).rowGap, l: r1(rfig.width) },
			pagina: {
				l: r1(rp.width),
				// il foglio ha l'altezza del suo contenuto, fino al massimo: si confronta il massimo; il documento ha l'altezza fissa
				a: foglio ? 'auto' : r1(rp.height),
				scorre: cs(pagina).overflowY !== 'visible',
				padding: cs(pagina).padding,
				radius: cs(pagina).borderRadius,
				fondo: cs(pagina).backgroundColor,
				ombra: cs(pagina).boxShadow,
				colore: cs(pagina).color,
				// dal fondo della didascalia alla pagina: lo spazio fra le due
				daFraNomeASopra: r1(rp.top - rcap.bottom)
			},
			...(th && td
				? {
						tabella: {
							th: stile(th),
							td: stile(td),
							righe: pagina.querySelectorAll('tbody tr').length,
							colonne: pagina.querySelectorAll('thead th').length
						}
					}
				: {}),
			corpo: { padding: cs(corpo).padding, gap: cs(corpo).rowGap },
			dentroLaFinestra:
				rp.right <= (finestra ? finestra.getBoundingClientRect().right : innerWidth) + 0.5 &&
				rb.right <= innerWidth + 0.5,
			scorreDiLato: corpo.scrollWidth > corpo.clientWidth + 1
		};
	});
}

async function appConIlFile(
	page: Page,
	tema: (typeof TEMI)[number],
	m: (typeof MISURE)[number],
	caso: (typeof CASI)[number]
) {
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.addInitScript((t) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
	}, tema);
	const documenti: NonNullable<Computer['documenti']> = caso.foglio
		? { [caso.file]: { tabelle: TABELLA } }
		: { [caso.file]: { byte: Buffer.from(await curriculum()).toString('base64') } };
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 30,
		documenti
	});
	await page.goto('/');
	await campo(page).fill('Preparami le anteprime dei documenti');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	// al telefono e a finestra stretta il risultato è una pagina intera che si apre da «La pagina» nella testata
	const tab = page.getByRole('tab', { name: 'La cartella' });
	if (!(await tab.isVisible().catch(() => false)))
		await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).click();
	await tab.click();
	const voce = page.locator(`#palco [data-percorso="${caso.file}"]`);
	if (!(await voce.isVisible()))
		await page
			.locator('#palco')
			.getByRole('button', { name: /albero dei file/i })
			.first()
			.click();
	await voce.click();
	await page.waitForSelector('figure.fuori__anteprima .fuori__pagina', { timeout: 20_000 });
	if (!caso.foglio)
		await page.frameLocator('iframe[title^="Anteprima di"]').getByText('Maria Rossi').waitFor();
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
	await page.waitForTimeout(150);
}

for (const caso of CASI)
	for (const tema of TEMI)
		for (const m of MISURE)
			test(`${caso.id}: l'anteprima sta nella finestra (${tema}, ${m.nome})`, async ({ page }) => {
				test.setTimeout(120_000);
				await appConIlFile(page, tema, m, caso);
				const v = await misura(page);
				expect(v.scorreDiLato, 'il lettore scorre di lato').toBe(false);
				expect(v.dentroLaFinestra, 'la pagina e il bottone stanno nella finestra').toBe(true);
				expect(v.pagina.fondo, 'la pagina è bianca come carta, in entrambi i temi').toBe(
					'rgb(255, 255, 255)'
				);
				await page.screenshot({
					path: resolve(FOTO, `luogo-app-${caso.id}-${tema}-${m.nome}.png`)
				});
			});

test("l'anteprima dei documenti ha le stesse misure del percorso", async ({ browser }) => {
	test.skip(!conPercorso, `la pagina viva del percorso (${PERCORSO}) non risponde`);
	test.setTimeout(900_000);
	const diverse: string[] = [];
	for (const caso of CASI)
		for (const tema of TEMI)
			for (const m of MISURE) {
				const ctxApp = await browser.newContext({ reducedMotion: 'reduce' });
				const pApp = await ctxApp.newPage();
				await appConIlFile(pApp, tema, m, caso);
				const app = await misura(pApp);
				await pApp.screenshot({
					path: resolve(FOTO, `fianco-${caso.id}-${tema}-${m.nome}-app.png`)
				});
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
				await p.goto(`${PERCORSO}#${caso.id}`);
				await p.waitForSelector('figure.fuori__anteprima .fuori__pagina', {
					state: 'visible',
					timeout: 30_000
				});
				await p.waitForTimeout(900);
				const per = await misura(p);
				await p.screenshot({
					path: resolve(FOTO, `fianco-${caso.id}-${tema}-${m.nome}-percorso.png`)
				});
				await ctx.close();

				const dove = `${caso.id}, ${tema}, ${m.nome}`;
				const confronta = (che: string, a: unknown, b: unknown) => {
					if (JSON.stringify(a) !== JSON.stringify(b))
						diverse.push(
							`${dove} · ${che}: app ${JSON.stringify(a)} ≠ percorso ${JSON.stringify(b)}`
						);
				};
				confronta('frase', app.frase.testo, per.frase.testo);
				confronta(
					'frase: carattere, colore, interlinea',
					[app.frase.fontSize, app.frase.color, app.frase.lineHeight],
					[per.frase.fontSize, per.frase.color, per.frase.lineHeight]
				);
				confronta('bottone', app.bottone, per.bottone);
				confronta('didascalia: carattere e colore', app.didascalia, per.didascalia);
				confronta(
					'figura: spazio fra didascalia e pagina',
					[app.figura.gap, app.pagina.daFraNomeASopra],
					[per.figura.gap, per.pagina.daFraNomeASopra]
				);
				confronta('figura: larghezza', app.figura.l, per.figura.l);
				// #436, punto 14: dove il riquadro scorre da sé riempie ciò che resta del pannello (si confronta con 2 px di tolleranza: i pannelli
				// differiscono di una frazione); dove è alto quanto il suo contenuto l'altezza è quella del documento, che qui e nel percorso non è lo stesso
				const altezza = (x: Misure['pagina']) => (x.scorre ? x.a : 'quanto il documento');
				const aApp = altezza(app.pagina);
				const aPer = altezza(per.pagina);
				const stessa =
					typeof aApp === 'number' && typeof aPer === 'number' && Math.abs(aApp - aPer) <= 2;
				confronta(
					'pagina: larghezza, altezza, riempimento, angoli, fondo, ombra, colore',
					[
						app.pagina.l,
						stessa ? aPer : aApp,
						app.pagina.padding,
						app.pagina.radius,
						app.pagina.fondo,
						app.pagina.ombra,
						app.pagina.colore
					],
					[
						per.pagina.l,
						aPer,
						per.pagina.padding,
						per.pagina.radius,
						per.pagina.fondo,
						per.pagina.ombra,
						per.pagina.colore
					]
				);
				confronta('lettore: riempimento e spazio', app.corpo, per.corpo);
				if (caso.foglio) confronta('tabella: intestazione e celle', app.tabella, per.tabella);
			}
	writeFileSync(
		resolve(FOTO, 'confronto-percorso-differenze.txt'),
		diverse.length ? diverse.join('\n') : 'nessuna differenza\n'
	);
	expect(diverse, `differenze dal percorso:\n${diverse.join('\n')}`).toEqual([]);
});
