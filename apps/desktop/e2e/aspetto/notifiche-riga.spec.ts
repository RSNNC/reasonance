import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer } from '../personas/computer';

/**
 * La riga «Notifiche del sistema» di Impostazioni → Voce e lettura (#355), con lo stesso aspetto che ha nel percorso del
 * design system (`#imp-voce`, `data-interruttore="notifiche"`). Alle quattro misure del percorso e nei due temi:
 *
 * - **sempre**: la riga sta nella finestra (niente scorrimento di lato), il comando dentro la riga, nome e nota si leggono
 *   interi e hanno lo stesso posto fra le righe vicine (dopo «Pacchetto voce», prima dei suoni); a 1440×900 di giorno anche axe;
 * - **con la pagina viva del percorso** (`E2E_PERCORSO`, di serie `http://127.0.0.1:4310/percorso/index.html`): gli stessi
 *   numeri del percorso, misurati sulla stessa riga: l'interruttore (misura e posto), il carattere, il colore e la
 *   spaziatura del nome e della nota, lo spazio dalle righe vicine. Il percorso porta ancora il segno «da fare» e «(#355)»:
 *   sono la sua impalcatura, e per questo la riga può essere più alta di una riga di testo dove va a capo. Se la pagina non
 *   risponde, la parte con il percorso salta e lo dice.
 *
 * Le foto in `screenshot-app-test/notifiche/` (`riga-…`), e accanto a quelle del percorso quando risponde.
 */

const RADICE = resolve(import.meta.dirname, '../../../../screenshot-app-test');
const FOTO = resolve(RADICE, 'notifiche');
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
	interruttore: { larghezza: number; altezza: number; dalBordoDestro: number };
	titolo: { fontSize: string; fontWeight: string; color: string; fontFamily: string };
	nota: { fontSize: string; color: string; lineHeight: string };
	riga: { paddingTop: string; paddingBottom: string; colonne: string };
	/** Lo spazio fra il fondo della riga prima e l'inizio di questa, e fra il fondo di questa e l'inizio della dopo. */
	sopra: number;
	sotto: number;
	dentroLaFinestra: boolean;
	scorreDiLato: boolean;
	titoloLetto: string;
}

/** Le misure della riga, nella pagina dell'app o in quella del percorso (stesse classi del disegno). */
function misura(page: Page, selettore: string): Promise<Misure> {
	return page.evaluate((sel) => {
		const sw = document.querySelector<HTMLElement>(sel)!;
		const riga = sw.closest<HTMLElement>('.imp-riga')!;
		const nome = riga.querySelector<HTMLElement>('.imp-riga__nome')!;
		const titolo = nome.firstElementChild as HTMLElement;
		const nota = riga.querySelector<HTMLElement>('.imp-riga__nota')!;
		const r = riga.getBoundingClientRect();
		const s = sw.getBoundingClientRect();
		const prima = riga.previousElementSibling?.getBoundingClientRect();
		const dopo = riga.nextElementSibling?.getBoundingClientRect();
		const cs = (e: Element) => getComputedStyle(e);
		const pannello = riga.parentElement!;
		const finestra = riga.closest<HTMLElement>('dialog, .impostazioni, [role=dialog]')!;
		const f = finestra.getBoundingClientRect();
		return {
			interruttore: {
				larghezza: Math.round(s.width * 10) / 10,
				altezza: Math.round(s.height * 10) / 10,
				dalBordoDestro: Math.round((r.right - s.right) * 10) / 10
			},
			titolo: {
				fontSize: cs(titolo).fontSize,
				fontWeight: cs(titolo).fontWeight,
				color: cs(titolo).color,
				fontFamily: cs(titolo).fontFamily
			},
			nota: {
				fontSize: cs(nota).fontSize,
				color: cs(nota).color,
				lineHeight: cs(nota).lineHeight
			},
			riga: {
				paddingTop: cs(riga).paddingTop,
				paddingBottom: cs(riga).paddingBottom,
				colonne: cs(riga).display
			},
			sopra: prima ? Math.round((r.top - prima.bottom) * 10) / 10 : NaN,
			sotto: dopo ? Math.round((dopo.top - r.bottom) * 10) / 10 : NaN,
			dentroLaFinestra: s.left >= f.left && s.right <= f.right + 0.5 && r.right <= f.right + 0.5,
			scorreDiLato: pannello.scrollWidth > pannello.clientWidth + 1,
			titoloLetto: (titolo.textContent ?? '').replace(/\s+/g, ' ').replace('da fare', '').trim()
		};
	}, selettore);
}

async function appConLaRiga(page: Page, tema: (typeof TEMI)[number], m: (typeof MISURE)[number]) {
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.addInitScript((t) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
	}, tema);
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await imp
		.getByRole('navigation', { name: 'Sezioni' })
		.getByRole('button', { name: 'Voce e lettura' })
		.click();
	const riga = imp.getByRole('switch', { name: 'Notifiche del sistema' });
	await riga.scrollIntoViewIfNeeded();
	await expect(riga).toBeVisible();
	// la finestra ha finito di entrare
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

const NELL_APP = '[role=switch][aria-labelledby="notifiche-titolo"]';
const NEL_PERCORSO = '[data-interruttore="notifiche"]';
const misureApp = new Map<string, Misure>();

for (const tema of TEMI)
	for (const m of MISURE)
		test(`la riga «Notifiche del sistema» sta bene nella finestra (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await appConLaRiga(page, tema, m);
			const v = await misura(page, NELL_APP);
			misureApp.set(`${tema}-${m.nome}`, v);
			expect(v.scorreDiLato, 'il pannello scorre di lato').toBe(false);
			expect(v.dentroLaFinestra, 'il comando e la riga stanno nella finestra').toBe(true);
			expect(v.titoloLetto).toBe('Notifiche del sistema');
			expect(Number.isFinite(v.sopra) && v.sopra >= 0, 'la riga segue «Pacchetto voce»').toBe(true);
			// dopo «Notifiche» viene «Suoni»: i due titoli sono vicini, nell'ordine del percorso
			const ordine = await page.evaluate(
				(sel) =>
					[
						...document
							.querySelector(sel)!
							.closest('.imp-riga')!
							.parentElement!.querySelectorAll(':scope > .imp-riga')
					].map((r) =>
						(r.querySelector('.imp-riga__nome > span:first-child')?.textContent ?? '').trim()
					),
				NELL_APP
			);
			const i = ordine.indexOf('Notifiche del sistema');
			expect(ordine[i - 1], 'prima: il pacchetto voce').toBe('Pacchetto voce');
			expect(ordine[i + 1], 'dopo: i suoni').toBe("Suoni quando l'AI finisce o si ferma");
			if (tema === 'giorno' && m.nome === '1440x900') await expectNoPageA11yViolations(page);
			await page.screenshot({ path: resolve(FOTO, `riga-app-${tema}-${m.nome}.png`) });
		});

test('la riga «Notifiche del sistema» ha le stesse misure del percorso', async ({ browser }) => {
	test.skip(!conPercorso, `la pagina viva del percorso (${PERCORSO}) non risponde`);
	test.setTimeout(600_000);
	const diverse: string[] = [];
	for (const tema of TEMI)
		for (const m of MISURE) {
			// l'app, di nuovo (questo test gira anche da solo)
			const ctxApp = await browser.newContext({ reducedMotion: 'reduce' });
			const pApp = await ctxApp.newPage();
			await appConLaRiga(pApp, tema, m);
			const app = await misura(pApp, NELL_APP);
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
			await p.goto(`${PERCORSO}#imp-voce`);
			await p.waitForSelector(NEL_PERCORSO, { state: 'visible', timeout: 15_000 });
			await p.locator(NEL_PERCORSO).scrollIntoViewIfNeeded();
			await p.waitForTimeout(800);
			const per = await misura(p, NEL_PERCORSO);
			const fotoPercorso = await p.screenshot();
			await ctx.close();

			const dove = `${tema}, ${m.nome}`;
			const confronta = (che: string, a: unknown, b: unknown) => {
				if (JSON.stringify(a) !== JSON.stringify(b))
					diverse.push(
						`${dove} · ${che}: app ${JSON.stringify(a)} ≠ percorso ${JSON.stringify(b)}`
					);
			};
			confronta(
				'interruttore',
				app.interruttore.larghezza + '×' + app.interruttore.altezza,
				per.interruttore.larghezza + '×' + per.interruttore.altezza
			);
			confronta(
				'interruttore dal bordo destro',
				app.interruttore.dalBordoDestro,
				per.interruttore.dalBordoDestro
			);
			confronta('nome', app.titolo, per.titolo);
			confronta(
				'nota (carattere e colore)',
				{ ...app.nota, lineHeight: '' },
				{ ...per.nota, lineHeight: '' }
			);
			confronta('nota: interlinea', app.nota.lineHeight, per.nota.lineHeight);
			confronta('spaziatura della riga', app.riga, per.riga);
			confronta('spazio dalla riga prima', app.sopra, per.sopra);
			confronta('spazio dalla riga dopo', app.sotto, per.sotto);

			// le due foto insieme
			const doppia = await browser.newContext({
				viewport: { width: m.width * 2 + 48, height: m.height + 72 }
			});
			const d = await doppia.newPage();
			await d.setContent(`<!doctype html><meta charset="utf-8">
				<body style="margin:0;padding:12px;display:flex;gap:24px;background:#777;font:600 15px system-ui;color:#fff">
				<figure style="margin:0"><figcaption style="padding:0 0 8px">App · notifiche (#355) · ${dove}</figcaption>
				<img src="data:image/png;base64,${fotoApp.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
				<figure style="margin:0"><figcaption style="padding:0 0 8px">Percorso · #imp-voce · ${dove}</figcaption>
				<img src="data:image/png;base64,${fotoPercorso.toString('base64')}" width="${m.width}" height="${m.height}"></figure>`);
			writeFileSync(
				resolve(FOTO, `riga-fianco-a-fianco-${tema}-${m.nome}.png`),
				await d.screenshot()
			);
			await doppia.close();
		}
	expect(diverse, 'differenze fra la riga dell’app e quella del percorso').toEqual([]);
});
