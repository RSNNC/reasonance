import { test, expect, type Page } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo, conversazione } from '../personas/percorsi';

// Il movimento della pagina che torna dalla finestra staccata (#428, `percorso-v1.8.27`; progetto «movimento-pieno» di
// playwright.config.ts), letto dal runtime (`getAnimations()`). Nel percorso `riporta()` stringe la finestra nel posto del risultato
// (la prima metà, che nell'app è della finestra del sistema) e fa riapparire la pagina con la sola dissolvenza: `--t-dissolvenza`,
// `--curva-dissolvenza`, senza spostamento. Uguale con meno movimento (solo dissolvenze). Nessun valore scritto qui: i tempi sono
// quelli dei token. Il menu «…» entra ed esce come ogni menu (`menu.css`: la sua prova è in `movimento.spec.ts`).

test.use({ viewport: { width: 1440, height: 900 } });

async function apri(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		progettoAvviabile: 'pnpm run dev'
	});
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(
		page.frameLocator('iframe[title="La pagina, com\'è adesso"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
}

const token = (page: Page, nome: string): Promise<string> =>
	page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), nome);
const ms = (v: string) => (v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000);

/**
 * Clicca «Riportala nel risultato» e legge subito ciò che si muove sulla pagina che torna. Una transizione di Svelte è un'animazione
 * lineare con tanti passi (la curva sta dentro i passi, `aspetto/transizioni.ts`): si leggono i passi, non l'`easing`.
 */
async function alRitorno(page: Page) {
	return page.evaluate(async () => {
		document.querySelector<HTMLElement>('#palco .anteprima__altrove [data-riporta]')!.click();
		// la pagina è un'altra scatola: aspetta che ci sia
		await new Promise<void>((ok) => {
			const f = () =>
				document.querySelector('#palco .anteprima__finestra') ? ok() : requestAnimationFrame(f);
			f();
		});
		await new Promise((ok) => requestAnimationFrame(() => ok(null)));
		const el = document.querySelector('#palco .anteprima__finestra')!;
		return el.getAnimations().map((a) => {
			const e = a.effect as KeyframeEffect;
			const t = e.getTiming();
			const k = e.getKeyframes();
			return {
				props: [
					...new Set(
						k.flatMap((x) =>
							Object.keys(x).filter(
								(y) => !['offset', 'computedOffset', 'easing', 'composite'].includes(y)
							)
						)
					)
				],
				durata: Number(t.duration),
				ritardo: Number(t.delay),
				passi: k.map((x) => ({ offset: Number(x.computedOffset), opacita: Number(x.opacity) }))
			};
		});
	});
}

const PAROLE: Record<string, number[]> = {
	ease: [0.25, 0.1, 0.25, 1],
	linear: [0, 0, 1, 1],
	'ease-in': [0.42, 0, 1, 1],
	'ease-out': [0, 0, 0.58, 1],
	'ease-in-out': [0.42, 0, 0.58, 1]
};
/** I quattro numeri di una curva dei token (`cubic-bezier(…)` o una parola), e il suo valore a un certo punto del tempo. */
function curvaDi(v: string): number[] {
	const m = /cubic-bezier\(([^)]+)\)/.exec(v);
	return m ? m[1]!.split(',').map(Number) : (PAROLE[v.trim()] ?? PAROLE.ease!);
}
function curvaIn(c: number[], x: number): number {
	const bx = (t: number) => 3 * (1 - t) ** 2 * t * c[0]! + 3 * (1 - t) * t ** 2 * c[2]! + t ** 3;
	const by = (t: number) => 3 * (1 - t) ** 2 * t * c[1]! + 3 * (1 - t) * t ** 2 * c[3]! + t ** 3;
	let lo = 0;
	let hi = 1;
	let t = x;
	for (let i = 0; i < 40; i++) {
		if (bx(t) < x) lo = t;
		else hi = t;
		t = (lo + hi) / 2;
	}
	return by(t);
}

for (const [nome, movimento] of [
	['movimento pieno', 'no-preference'],
	['meno movimento', 'reduce']
] as const)
	test(`la pagina che torna dalla finestra riappare con la sola dissolvenza (${nome})`, async ({
		page
	}) => {
		await page.emulateMedia({ reducedMotion: movimento });
		await apri(page);
		const dissolvenza = ms(await token(page, '--t-dissolvenza'));
		const curva = curvaDi(await token(page, '--curva-dissolvenza'));
		await page.locator('#palco').getByRole('button', { name: 'In una finestra' }).click();
		await expect(page.getByText('La pagina è in una finestra sua')).toBeVisible();
		const moti = await alRitorno(page);
		// una sola animazione, sulla pagina: solo l'opacità (da 0 a 1, nessuno spostamento), in --t-dissolvenza, con la curva di
		// --curva-dissolvenza (ogni passo sta sulla curva)
		expect(moti.length, JSON.stringify(moti)).toBe(1);
		const m = moti[0]!;
		expect(m.props).toEqual(['opacity']);
		expect(m.durata).toBe(dissolvenza);
		expect(m.ritardo).toBe(0);
		expect(m.passi.length).toBeGreaterThan(4);
		expect(m.passi[0]!.opacita).toBe(0);
		expect(m.passi.at(-1)!.opacita).toBe(1);
		for (const p of m.passi)
			expect(Math.abs(p.opacita - curvaIn(curva, p.offset)), `passo a ${p.offset}`).toBeLessThan(
				0.02
			);
		// e non è lineare: a metà del tempo la curva è già oltre metà
		const meta = m.passi.reduce((a, b) =>
			Math.abs(b.offset - 0.5) < Math.abs(a.offset - 0.5) ? b : a
		);
		if (curva.join() !== PAROLE.linear!.join()) expect(meta.opacita).toBeGreaterThan(0.55);
	});

// M6 del giudizio dell'app: con la pagina in una finestra, passare a «La cartella» o «La storia» non deve far sfumare quelle viste (la
// dissolvenza è del ritorno, non di ogni cambio di ramo); e il ritorno vero fa sfumare la pagina **sopra** il riquadro «La pagina è in una
// finestra sua», che resta sotto per quanto lei ci mette ad arrivare (niente vuoto in mezzo, e un solo pannello nell'albero).
test('con la pagina in una finestra le altre viste non sfumano; il ritorno sfuma la pagina sopra il riquadro (M6)', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await apri(page);
	const dissolvenza = ms(await token(page, '--t-dissolvenza'));
	await page.locator('#palco').getByRole('button', { name: 'In una finestra' }).click();
	await expect(page.getByText('La pagina è in una finestra sua')).toBeVisible();

	/** Le durate (ms) delle animazioni vere sulla vista che c'è adesso, dopo qualche fotogramma (Svelte ne parte prima una di durata zero). */
	const sfumature = () =>
		page.evaluate(async () => {
			for (let i = 0; i < 4; i++) await new Promise((ok) => requestAnimationFrame(() => ok(null)));
			const el = document.querySelector('#palco .anteprima__finestra');
			return (el?.getAnimations() ?? [])
				.map((a) => Number((a.effect as KeyframeEffect).getTiming().duration))
				.filter((d) => d > 0);
		});
	for (const vista of ['La cartella', 'La storia']) {
		await page.getByRole('tab', { name: vista }).click();
		await expect(page.locator('#palco .anteprima__finestra')).toBeVisible();
		expect(await sfumature(), `«${vista}» con la pagina staccata non deve sfumare`).toEqual([]);
		await expect(page.locator('#palco .anteprima__altrove')).toHaveCount(0);
	}
	await page.getByRole('tab', { name: 'La pagina' }).click();
	await expect(page.locator('#palco .anteprima__altrove')).toBeVisible();
	expect(await page.locator('#palco .anteprima__altrove').getAttribute('id')).toBe(
		'pannello-palco'
	);

	// il ritorno vero: la pagina arriva sopra il riquadro, che le resta sotto per `--t-dissolvenza`
	const r = await page.evaluate(async () => {
		document.querySelector<HTMLElement>('#palco .anteprima__altrove [data-riporta]')!.click();
		await new Promise<void>((ok) => {
			const f = () =>
				document.querySelector('#palco .anteprima__finestra') ? ok() : requestAnimationFrame(f);
			f();
		});
		await new Promise((ok) => requestAnimationFrame(() => ok(null)));
		await new Promise((ok) => requestAnimationFrame(() => ok(null)));
		const sotto = document.querySelector('#palco .anteprima__altrove') as HTMLElement | null;
		const pagina = document.querySelector('#palco .anteprima__finestra') as HTMLElement;
		return {
			riquadroSotto: !!sotto,
			stessoPosto:
				!!sotto &&
				Math.abs(sotto.getBoundingClientRect().top - pagina.getBoundingClientRect().top) <= 1,
			pannelli: document.querySelectorAll('#pannello-palco').length,
			riquadroInerte: !!sotto && sotto.inert,
			riquadroSfuma: (sotto?.getAnimations() ?? [])
				.map((a) => Number((a.effect as KeyframeEffect).getTiming().duration))
				.filter((d) => d > 0),
			sfuma: pagina
				.getAnimations()
				.map((a) => Number((a.effect as KeyframeEffect).getTiming().duration))
				.filter((d) => d > 0)
		};
	});
	expect(r.riquadroSotto, 'il riquadro resta sotto mentre la pagina arriva').toBe(true);
	expect(r.stessoPosto, 'il riquadro e la pagina stanno nella stessa cella').toBe(true);
	expect(r.pannelli, 'un solo pannello nell’albero').toBe(1);
	expect(r.riquadroInerte).toBe(true);
	// il riquadro sfuma via nello stesso tempo in cui la pagina entra (dissolvenza incrociata)
	expect(r.riquadroSfuma).toContain(dissolvenza);
	expect(r.sfuma).toEqual([dissolvenza]);
	// finita la dissolvenza il riquadro non c'è più
	await expect(page.locator('#palco .anteprima__altrove')).toHaveCount(0, {
		timeout: dissolvenza + 2000
	});
});

// Per misurare ciò che si vede (non solo ciò che il runtime dichiara): con `E2E_VIDEO_DIR=<cartella nuova>` registra il ritorno della pagina
// e il menu «…» che si apre e si chiude, uno dopo l'altro e a velocità vera; il video si dà a `movimento-visibile.mjs` della skill del
// design system (quanto dura davvero, quanto sfuma, dove). Senza la variabile non fa niente.
test('registra il ritorno della pagina e il menu «…» (E2E_VIDEO_DIR)', async ({ browser }) => {
	const dir = process.env.E2E_VIDEO_DIR;
	test.skip(!dir, 'serve E2E_VIDEO_DIR: è una misura, non una prova');
	const contesto = await browser.newContext({
		viewport: { width: 1440, height: 900 },
		reducedMotion: 'no-preference',
		recordVideo: { dir: dir!, size: { width: 1440, height: 900 } }
	});
	const page = await contesto.newPage();
	await apri(page);
	const palco = page.locator('#palco');
	// il menu: apre, aspetta, chiude (Esc)
	await page.waitForTimeout(1500);
	await palco.getByRole('button', { name: 'Altro sulla pagina' }).click();
	await page.waitForTimeout(1500);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(1500);
	// la pagina in una finestra, e il ritorno
	await palco.getByRole('button', { name: 'In una finestra' }).click();
	await page.waitForTimeout(1500);
	await palco.getByRole('button', { name: /^Riportala/ }).click(); // «Riportala qui» prima di #428, la regex serve alla misura «prima»
	await page.waitForTimeout(1500);
	await contesto.close(); // il video si scrive alla chiusura
});
