import { test, expect, type Page } from '@playwright/test';
import { benvenutoVisto, campo } from '../aiuti';
import { chiamate, computer, MODELLI_CON_LIVELLI } from '../personas/computer';

// Il movimento pieno di «Quanto ragiona» (#417, `percorso-v1.8.24`; progetto «movimento-pieno» di playwright.config.ts). Nel menu il gruppo non si muove
// sotto la mano: i livelli sono quelli di quando il menu si è aperto (come le righe, `righeFerme`), il menu esce col gruppo com'era, e il gruppo segue
// il modello a menu chiuso. Il livello nella frase della testata, fuori dal menu, entra, cambia ed esce in dissolvenza. Letto dal runtime
// (`getAnimations()`), come lo fa il percorso (`porting/livello-417/misure/runtime-animazioni-*.json`).

const aiNellaFrase = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const menu = (page: Page) => page.getByRole('dialog', { name: 'Chi lavora con te' });

/** Le animazioni in corso di un elemento e dei suoi discendenti: che cosa si muove, quanto dura, con quale curva. */
async function inCorso(page: Page, selettore: string, tutte = false) {
	return page.evaluate(
		([s, tutte]) => {
			const el = document.querySelector(s);
			if (!el) return [];
			return el
				.getAnimations({ subtree: true })
				.map((a) => {
					const e = a.effect as KeyframeEffect;
					const t = e.getTiming();
					const props = Object.keys(e.getKeyframes()[0] ?? {}).filter(
						(k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)
					);
					const bersaglio = e.target as HTMLElement;
					return {
						bersaglio: bersaglio.dataset?.livello ?? bersaglio.className,
						props: props.join('+'),
						durata: Number(t.duration),
						curva: String(t.easing)
					};
				})
				.filter((x) => tutte || x.durata !== 150); // le transizioni di colore di `.segmenti` (--t-rapido) sono quelle di sempre
		},
		[selettore, tutte] as const
	);
}

async function apri(page: Page): Promise<void> {
	await page.addInitScript(benvenutoVisto);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 40,
		modelliCli: MODELLI_CON_LIVELLI
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await expect.poll(async () => (await chiamate(page, 'cli_models')).length).toBeGreaterThan(0);
	await page.waitForTimeout(150);
	await aiNellaFrase(page).click();
	await expect(menu(page)).toBeVisible();
	await expect(menu(page).getByRole('radiogroup', { name: /^Quanto ragiona/ })).toBeVisible();
	await page.waitForTimeout(700);
}

/** Cambia i livelli che la CLI dice per Opus (come quando la sonda ne dice di nuovi), a menu aperto. */
const dice = (page: Page, livelli: string[]) =>
	page.evaluate(async (livelli) => {
		const { startupState } = await import('/src/lib/transport/startupState.svelte.ts');
		const lista = (startupState.modelli['claude'] ?? []).map((m) =>
			m.id === 'default' || m.id === 'opus' ? { ...m, livelli } : m
		);
		startupState.setModelli('claude', lista);
	}, livelli);

test('i livelli che la CLI dice a menu aperto non spostano le righe: il gruppo c’è alla riapertura, e non si muove sotto la mano', async ({
	page
}) => {
	await apri(page);
	const segmenti = () =>
		menu(page)
			.locator('.menu__scala [role="radio"]')
			.evaluateAll((e) => e.map((x) => x.textContent?.trim()));
	const sei = ['Decide l’AI', 'Basso', 'Medio', 'Alto', 'Molto alto', 'Massimo'];
	expect(await segmenti()).toEqual(sei);
	// la riga sotto il gruppo: «Collega un'altra AI», l'ultimo pulsante che non è un segmento né un modello
	const sotto = menu(page).locator('button:not([role="radio"])').last();
	const prima = await sotto.evaluate((e) => e.getBoundingClientRect().top);

	// la CLI cambia i livelli a menu aperto (sono quelli di quando si è aperto): il gruppo resta com'è, nessuna animazione, la riga sotto non si muove
	await dice(page, ['low', 'max']);
	await page.waitForTimeout(80);
	expect(await segmenti()).toEqual(sei);
	expect(await inCorso(page, '#menu-ai .menu__livelli', true)).toEqual([]);
	expect(await sotto.evaluate((e) => e.getBoundingClientRect().top)).toBe(prima);
	await page.waitForTimeout(700);
	expect(await sotto.evaluate((e) => e.getBoundingClientRect().top)).toBe(prima);

	// alla riapertura il gruppo è quello nuovo
	await page.keyboard.press('Escape');
	await expect(menu(page)).toBeHidden();
	await aiNellaFrase(page).click();
	await expect(menu(page)).toBeVisible();
	expect(await segmenti()).toEqual(['Decide l’AI', 'Basso', 'Massimo']);

	// e senza livelli il gruppo non c'è più, alla riapertura
	await dice(page, []);
	await page.keyboard.press('Escape');
	await expect(menu(page)).toBeHidden();
	await aiNellaFrase(page).click();
	await expect(menu(page)).toBeVisible();
	await expect(menu(page).locator('.menu__livelli')).toHaveCount(0);
});

test('il livello nella frase della testata entra sfumando, cambia sfumando e esce sfumando', async ({
	page
}) => {
	await apri(page);
	const gruppo = menu(page).getByRole('radiogroup', { name: /^Quanto ragiona/ });
	await gruppo.getByRole('radio', { name: 'Alto', exact: true }).click();
	await page.waitForTimeout(60);
	// il segno della scelta: il segmento si segna (150 ms, `.segmenti`) mentre il menu esce, non dopo
	expect(await menu(page).count()).toBe(1);
	await expect(menu(page).locator('[data-livello="high"]')).toHaveAttribute('aria-checked', 'true');
	const entra = await inCorso(page, '.conversazione__dove .testata__livello');
	expect(entra.find((x) => x.props === 'opacity')?.durata).toBe(400); // --t-dissolvenza
	expect(entra.find((x) => x.props === 'opacity')?.curva).toBe('ease');
	await page.waitForTimeout(600);

	await aiNellaFrase(page).click();
	await gruppo.getByRole('radio', { name: 'Massimo', exact: true }).click();
	await page.waitForTimeout(40);
	// da un livello a un altro il vecchio sfuma in --t-rapido (150 ms, lineare) e il nuovo entra dopo (--t-dissolvenza)
	const cambia = await inCorso(page, '.conversazione__dove .testata__livello', true);
	const vecchio = cambia.find((x) => x.props === 'opacity');
	expect(vecchio?.durata).toBe(150);
	expect(vecchio?.curva).toBe('linear');
	await page.waitForTimeout(600);
	await expect(aiNellaFrase(page)).toContainText('Massimo');

	await aiNellaFrase(page).click();
	await gruppo.getByRole('radio', { name: 'Decide l’AI', exact: true }).click();
	await page.waitForTimeout(60);
	const via = await inCorso(page, '.conversazione__dove .testata__livello');
	expect(via.find((x) => x.props === 'opacity')?.durata).toBe(300); // --t-uscita
	expect(via.find((x) => x.props === 'opacity')?.curva).toBe('linear');
	await expect(aiNellaFrase(page).locator('.testata__livello')).toBeHidden({ timeout: 2000 });
});

test('scegliendo un modello il menu esce col gruppo com’era (come nel percorso), e alla riapertura il gruppo è quello del modello nuovo', async ({
	page
}) => {
	await apri(page);
	const segmenti = () =>
		menu(page)
			.locator('.menu__scala [role="radio"]')
			.evaluateAll((e) => e.length);
	expect(await segmenti()).toBe(6);
	await menu(page).getByRole('radio', { name: 'Sonnet 5.5' }).click();
	// il menu sfuma (300 ms): in quel tempo il gruppo non cambia sotto gli occhi, né perde il segmento che Sonnet non ha
	await page.waitForTimeout(80);
	expect(await menu(page).count()).toBe(1);
	expect(await segmenti()).toBe(6);
	await expect(menu(page)).toBeHidden();
	await aiNellaFrase(page).click();
	await expect(menu(page)).toBeVisible();
	expect(await segmenti()).toBe(5);
});

// giudizio #417, M1: al telefono il livello nella frase («Claude · Ragionamento: Molto alto») fa andare a capo il comando: in un fotogramma «Claude» saltava sulla riga
// sotto e la riga sotto la frase restava tagliata. Ora la riga cresce e il comando scivola dal posto di prima al nuovo (`aspetto/livelli.ts`, `scivola`, RG39).
test('al telefono, quando compare il livello, il comando della frase non salta di riga in un fotogramma: scivola', async ({
	browser
}) => {
	const ctx = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true
	});
	const page = await ctx.newPage();
	await apri(page);
	await page.evaluate(() => {
		const w = window as unknown as { __salti: number[][]; __parti: () => void };
		w.__salti = [];
		const c = document.querySelectorAll('.conversazione__dove .testata__scelta')[1]!;
		const f = c.parentElement!;
		let t0: number | undefined;
		let u: number[] | null = null;
		const giro = (ts: number) => {
			t0 ??= ts;
			const v = [c.getBoundingClientRect().top, f.getBoundingClientRect().height];
			if (u) w.__salti.push([Math.abs(v[0]! - u[0]!), Math.abs(v[1]! - u[1]!)]);
			u = v;
			if (ts - t0 < 1400) requestAnimationFrame(giro);
		};
		w.__parti = () => requestAnimationFrame(giro);
	});
	await page.evaluate(() => (window as unknown as { __parti: () => void }).__parti());
	await menu(page).getByRole('radio', { name: 'Molto alto', exact: true }).tap();
	await page.waitForTimeout(1600);
	const salti = await page.evaluate(() => (window as unknown as { __salti: number[][] }).__salti);
	const maxTop = Math.max(...salti.map((x) => x[0]!));
	const maxAltezza = Math.max(...salti.map((x) => x[1]!));
	expect(maxTop, 'il comando salta in un fotogramma').toBeLessThanOrEqual(12);
	expect(maxAltezza, 'la riga della frase salta in un fotogramma').toBeLessThanOrEqual(12);
	await ctx.close();
});
