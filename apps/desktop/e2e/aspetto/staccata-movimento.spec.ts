import { test, expect, type Page } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo, conversazione } from '../personas/percorsi';

// Il movimento della pagina che torna dalla finestra staccata (#428, #432, `percorso-v1.8.33`; progetto «movimento-pieno» di
// playwright.config.ts), letto dal runtime (`getAnimations()`). Nel percorso `riporta()` stringe la finestra nel posto del risultato
// (la prima metà, che nell'app è della finestra del sistema: sparisce quando la si chiude, non passa mai sopra il riquadro), il riquadro
// «La pagina è in una finestra sua» sfuma via in `--t-uscita` (`--curva-sfuma-via`) e, nel momento in cui ha finito (attesa zero), la pagina
// riappare con la sola dissolvenza: `--t-dissolvenza`, `--curva-dissolvenza`, senza spostamento; mai i due leggibili insieme. Uguale con
// meno movimento (solo dissolvenze). Nessun valore scritto qui: i tempi sono quelli dei token. Il menu «…» entra ed esce come ogni menu
// (`menu.css`: la sua prova è in `movimento.spec.ts`).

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
 * Clicca «Riportala nel risultato» e legge ciò che si muove sulla pagina che torna, nel momento in cui comincia l'entrata vera: la pagina
 * aspetta l'uscita del riquadro (Svelte la rappresenta con un'animazione ferma lunga quanto l'attesa, che qui non si conta), poi parte la sua
 * dissolvenza. Dice anche dopo quanto, dal clic, è partita. Una transizione di Svelte è un'animazione lineare con tanti passi (la curva sta
 * dentro i passi, `aspetto/transizioni.ts`): si leggono i passi, non l'`easing`.
 */
async function alRitorno(page: Page, entrata: number) {
	return page.evaluate(async (durataEntrata) => {
		const clic = performance.now();
		document.querySelector<HTMLElement>('#palco .anteprima__altrove [data-riporta]')!.click();
		type Mossa = {
			props: string[];
			durata: number;
			passi: { offset: number; opacita: number }[];
		};
		const leggi = (): Mossa[] =>
			(document.querySelector('#palco .anteprima__finestra')?.getAnimations() ?? []).map((a) => {
				const e = a.effect as KeyframeEffect;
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
					durata: Number(e.getTiming().duration),
					passi: k.map((x) => ({ offset: Number(x.computedOffset), opacita: Number(x.opacity) }))
				};
			});
		// aspetta la dissolvenza vera (dura quanto --t-dissolvenza), non l'attesa che la precede
		return new Promise<{ partita: number; moti: Mossa[] }>((ok) => {
			const f = () => {
				const moti = leggi().filter((m) => m.durata === durataEntrata);
				if (moti.length) ok({ partita: performance.now() - clic, moti });
				else if (performance.now() - clic > 3000) ok({ partita: -1, moti: leggi() });
				else requestAnimationFrame(f);
			};
			f();
		});
	}, entrata);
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
		const uscita = ms(await token(page, '--t-uscita'));
		const curva = curvaDi(await token(page, '--curva-dissolvenza'));
		await page.locator('#palco').getByRole('button', { name: 'In una finestra' }).click();
		await expect(page.getByText('La pagina è in una finestra sua')).toBeVisible();
		const { partita, moti } = await alRitorno(page, dissolvenza);
		// una sola animazione, sulla pagina: solo l'opacità (da 0 a 1, nessuno spostamento), in --t-dissolvenza, con la curva di
		// --curva-dissolvenza (ogni passo sta sulla curva)
		expect(moti.length, JSON.stringify(moti)).toBe(1);
		const m = moti[0]!;
		expect(m.props).toEqual(['opacity']);
		expect(m.durata).toBe(dissolvenza);
		// parte quando il riquadro ha finito di uscire: --t-uscita dopo il clic, senza attesa in più (un fotogramma o due di margine)
		expect(partita, 'quando parte la dissolvenza dopo il clic').toBeGreaterThanOrEqual(uscita - 20);
		expect(partita, 'e senza una pausa in più').toBeLessThan(uscita + 150);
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
// dissolvenza è del ritorno, non di ogni cambio di ramo). E il ritorno vero (#432, giudizio B2: la finestra che torna e il riquadro si leggevano
// uno sull'altro): il riquadro «La pagina è in una finestra sua» sfuma via in `--t-uscita` e solo dopo, senza attesa, la pagina entra in
// `--t-dissolvenza`; a ogni fotogramma almeno uno dei due è invisibile (mai le due scritte leggibili insieme), un solo pannello nell'albero.
test('con la pagina in una finestra le altre viste non sfumano; il ritorno vero: il riquadro esce, poi entra la pagina, mai insieme (M6, #432)', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await apri(page);
	const dissolvenza = ms(await token(page, '--t-dissolvenza'));
	const uscita = ms(await token(page, '--t-uscita'));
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

	// il ritorno vero, fotogramma per fotogramma: l'opacità del riquadro e quella della pagina, come le vede chi guarda
	const r = await page.evaluate(async () => {
		const riquadro = document.querySelector<HTMLElement>('#palco .anteprima__altrove')!;
		riquadro.querySelector<HTMLElement>('[data-riporta]')!.click();
		const inizio = performance.now();
		const campioni: { t: number; riquadro: number; pagina: number }[] = [];
		let ultimo = {
			stessoPosto: false,
			pannelli: 0,
			inerte: false,
			riquadroDurate: [] as number[],
			paginaDurate: [] as number[]
		};
		await new Promise<void>((ok) => {
			const giro = () => {
				const t = performance.now() - inizio;
				const pagina = document.querySelector<HTMLElement>('#palco .anteprima__finestra');
				const sotto = document.querySelector<HTMLElement>('#palco .anteprima__altrove');
				campioni.push({
					t,
					riquadro: sotto ? Number(getComputedStyle(sotto).opacity) : 0,
					pagina: pagina ? Number(getComputedStyle(pagina).opacity) : 0
				});
				if (pagina && sotto && !ultimo.pannelli) {
					const durate = (el: HTMLElement) =>
						el
							.getAnimations()
							.map((a) => Number((a.effect as KeyframeEffect).getTiming().duration))
							.filter((d) => d > 0);
					ultimo = {
						stessoPosto:
							Math.abs(sotto.getBoundingClientRect().top - pagina.getBoundingClientRect().top) <= 1,
						pannelli: document.querySelectorAll('#pannello-palco').length,
						inerte: sotto.inert,
						riquadroDurate: durate(sotto),
						paginaDurate: durate(pagina)
					};
				}
				if (t > 1600) ok();
				else requestAnimationFrame(giro);
			};
			giro();
		});
		return { campioni, ...ultimo };
	});
	expect(r.stessoPosto, 'il riquadro e la pagina stanno nella stessa cella').toBe(true);
	expect(r.pannelli, 'un solo pannello nell’albero').toBe(1);
	expect(r.inerte).toBe(true);
	// il riquadro sfuma via in --t-uscita; la pagina entra in --t-dissolvenza, dopo --t-uscita
	expect(r.riquadroDurate).toEqual([uscita]);
	// la pagina, subito: ferma per l'attesa dell'uscita (Svelte la rappresenta con un'animazione lunga quanto l'attesa)
	expect(r.paginaDurate).toEqual([uscita]);
	// mai i due leggibili insieme: a ogni fotogramma almeno uno è (quasi) invisibile
	const insieme = r.campioni.filter((c) => Math.min(c.riquadro, c.pagina) > 0.05);
	expect(insieme, 'fotogrammi con il riquadro e la pagina insieme').toEqual([]);
	// il riquadro sparisce (ha finito) prima che la pagina cominci: attesa zero, non un vuoto in mezzo
	const riquadroFinito = r.campioni.find((c) => c.t > 50 && c.riquadro < 0.02)!;
	const paginaInizia = r.campioni.find((c) => c.pagina > 0.05)!;
	expect(paginaInizia.t, 'la pagina entra dopo che il riquadro ha finito').toBeGreaterThanOrEqual(
		riquadroFinito.t - 40
	);
	expect(paginaInizia.t - riquadroFinito.t, 'e senza una pausa').toBeLessThan(dissolvenza / 2);
	// finita l'uscita il riquadro non c'è più, e la pagina è piena
	await expect(page.locator('#palco .anteprima__altrove')).toHaveCount(0, {
		timeout: uscita + dissolvenza + 2000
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
