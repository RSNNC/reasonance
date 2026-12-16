import { test, expect, type Page } from '@playwright/test';
import { benvenutoVisto, campo } from '../aiuti';
import { chiamate, computer, MODELLI_CON_LIVELLI } from '../personas/computer';

// Il movimento pieno di «Quanto ragiona» (#417, `percorso-v1.8.22`; progetto «movimento-pieno» di playwright.config.ts): quando i livelli cambiano a
// menu aperto (la CLI li dice qualche secondo dopo l'avvio, o un modello li cambia) il gruppo non salta. Il gruppo che arriva si apre in altezza
// (`--t-entrata`, `--curva-entrata`) e si chiarisce (`--t-dissolvenza`); quello che se ne va sfuma e si chiude in altezza (`--t-uscita`); un livello
// che esce si chiude in larghezza e sfuma, gli altri si spartiscono lo spazio; uno che arriva si apre. Il livello nella frase della testata entra, cambia ed
// esce in dissolvenza. Letto dal runtime (`getAnimations()`), come lo fa il percorso (`porting/livello-417/misure/runtime-animazioni-*.json`).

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
	await expect(
		menu(page).getByRole('radiogroup', { name: /^Livello di ragionamento/ })
	).toBeVisible();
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

test('i livelli che cambiano a menu aperto: il gruppo non salta, esce, entra; un livello esce e uno arriva', async ({
	page
}) => {
	await apri(page);
	const segmenti = () =>
		menu(page)
			.locator('.menu__scala [role="radio"]')
			.evaluateAll((e) => e.map((x) => x.textContent?.trim()));
	expect(await segmenti()).toEqual([
		'Automatico',
		'Basso',
		'Medio',
		'Alto',
		'Molto alto',
		'Massimo'
	]);

	// un livello che il modello non ha più: esce sfumando e chiudendosi in larghezza (--t-uscita, --curva-uscita), gli altri restano
	await dice(page, ['low', 'medium', 'high', 'max']);
	await page.waitForTimeout(60);
	const esce = await inCorso(page, '#menu-ai .menu__scala');
	const xhigh = esce.find((x) => x.bersaglio === 'xhigh');
	expect(xhigh, `nessuna animazione sul livello che esce: ${JSON.stringify(esce)}`).toBeTruthy();
	expect(xhigh!.props).toContain('maxWidth');
	expect(xhigh!.props).toContain('opacity');
	expect(xhigh!.durata).toBe(300);
	expect(xhigh!.curva).toBe('ease-in-out');
	// l'altro livello non si muove
	expect(esce.filter((x) => x.bersaglio === 'high')).toHaveLength(0);
	// mentre esce, non si raggiunge più (inerte): resta fuori dal giro del Tab
	expect(
		await menu(page)
			.locator('[data-livello="xhigh"]')
			.evaluate((e) => (e as HTMLElement).inert)
	).toBe(true);
	await page.waitForTimeout(450);
	expect(await segmenti()).toEqual(['Automatico', 'Basso', 'Medio', 'Alto', 'Massimo']);

	// uno che arriva: si apre (--t-entrata, --curva-entrata) mentre sfuma
	await dice(page, ['low', 'medium', 'high', 'xhigh', 'max']);
	await page.waitForTimeout(60);
	const entra = (await inCorso(page, '#menu-ai .menu__scala')).find((x) => x.bersaglio === 'xhigh');
	expect(entra?.durata).toBe(500);
	expect(entra?.curva).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
	await page.waitForTimeout(650);
	expect(await segmenti()).toEqual([
		'Automatico',
		'Basso',
		'Medio',
		'Alto',
		'Molto alto',
		'Massimo'
	]);
	// arrivato, il segmento è tornato com'è: nessun tetto alla larghezza e niente ritaglio rimasti dell'animazione
	await expect(menu(page).locator('[data-livello="xhigh"]')).toHaveCSS('max-width', 'none');
	await expect(menu(page).locator('[data-livello="xhigh"]')).toHaveCSS('overflow', 'visible');

	// nessun livello: il gruppo intero esce (opacità lineare e altezza, 300 ms)
	await dice(page, []);
	await page.waitForTimeout(60);
	const via = await inCorso(page, '#menu-ai .menu__livelli');
	const viaOp = via.find((x) => x.props === 'opacity');
	const viaH = via.find((x) => x.props.includes('height'));
	expect(viaOp?.durata).toBe(300);
	expect(viaOp?.curva).toBe('linear');
	expect(viaH?.durata).toBe(300);
	expect(viaH?.curva).toBe('ease-in-out');
	await expect(menu(page).locator('.menu__livelli')).toHaveCount(0, { timeout: 2000 });

	// ritorna: il gruppo entra (altezza in --t-entrata, opacità in --t-dissolvenza)
	await dice(page, ['low', 'medium', 'high', 'xhigh', 'max']);
	await page.waitForTimeout(60);
	const torna = await inCorso(page, '#menu-ai .menu__livelli');
	const tornaH = torna.find((x) => x.props.includes('height'));
	const tornaOp = torna.find((x) => x.props === 'opacity');
	expect(tornaH?.durata).toBe(500);
	expect(tornaH?.curva).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
	expect(tornaOp?.durata).toBe(400);
	expect(tornaOp?.curva).toBe('ease');
	await page.waitForTimeout(650);
	expect(await segmenti()).toHaveLength(6);
});

test('il livello nella frase della testata entra sfumando, cambia sfumando e esce sfumando', async ({
	page
}) => {
	await apri(page);
	const gruppo = menu(page).getByRole('radiogroup', { name: /^Livello di ragionamento/ });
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
	await gruppo.getByRole('radio', { name: 'Automatico', exact: true }).click();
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
