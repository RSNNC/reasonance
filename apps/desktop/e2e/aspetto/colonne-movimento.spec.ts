import { test, expect, type Page } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo, conversazione } from '../personas/percorsi';

// Il movimento pieno delle colonne (#418, `percorso-v1.8.25`; progetto «movimento-pieno» di playwright.config.ts), letto dal
// runtime (`getAnimations()`) come lo fa il percorso (`porting/colonne-418/costruzione/misure/`): nascondere in due tempi (il
// risultato sfuma e scivola, `--t-breve`; poi la chat prende il posto, `--t-colonne`), riaprire (la chat torna al suo posto, il
// risultato entra `--t-scatto` dopo), la linea che cambia forma a schermo basso (esce sfumando con il risultato e rientra
// sfumando), l'interruzione, e meno movimento (solo dissolvenze). Nessun valore scritto qui: i tempi sono quelli dei token.

test.use({ viewport: { width: 1440, height: 900 } });

async function apri(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		fotoDellaPagina: true
	});
	await page.goto('/');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(page.locator('section.linea button.segno--adesso .figura--foto img')).toBeVisible({
		timeout: 8000
	});
}

interface Moto {
	bersaglio: string;
	props: string[];
	durata: number;
	ritardo: number;
	curva: string;
	da: Record<string, string | number | null>;
}

/** Le animazioni in corso di un elemento (solo lui, non i discendenti): che cosa si muove, quanto dura, con quale curva. */
const moti = (page: Page, selettore: string): Promise<Moto[]> =>
	page.evaluate((s) => {
		const el = document.querySelector(s);
		if (!el) return [];
		return el
			.getAnimations()
			.map((a) => {
				const e = a.effect as KeyframeEffect;
				const t = e.getTiming();
				const k = e.getKeyframes();
				return {
					bersaglio: s,
					props: Object.keys(k[0] ?? {}).filter(
						(x) => !['offset', 'computedOffset', 'easing', 'composite'].includes(x)
					),
					durata: Number(t.duration),
					ritardo: Number(t.delay),
					curva: String(t.easing),
					da: k[0] as Moto['da']
				};
			})
			.filter((m) => m.props.length > 0);
	}, selettore);

/** Un token come lo legge la pagina: durata in ms o curva. */
const tempo = (page: Page, nome: string): Promise<number> =>
	page.evaluate((n) => {
		const v = getComputedStyle(document.documentElement).getPropertyValue(n).trim();
		return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000;
	}, nome);
const curva = (page: Page, nome: string): Promise<string> =>
	page.evaluate(
		(n) =>
			getComputedStyle(document.documentElement).getPropertyValue(n).trim().replace(/\s+/g, ''),
		nome
	);
const norma = (c: string) => c.replace(/\s+/g, '');

/** Aspetta lo scambio dei due tempi (la radice porta `data-senza-risultato`) e legge subito ciò che si muove. */
const alloScambio = (page: Page, selettori: string[]) =>
	page.evaluate(async (selettori) => {
		await new Promise<void>((ok) => {
			const f = () =>
				document.documentElement.hasAttribute('data-senza-risultato')
					? ok()
					: requestAnimationFrame(f);
			f();
		});
		const leggi = (s: string) => {
			const el = document.querySelector(s);
			return el
				? el.getAnimations().map((a) => {
						const e = a.effect as KeyframeEffect;
						const t = e.getTiming();
						const k = e.getKeyframes();
						return {
							props: Object.keys(k[0] ?? {}).filter(
								(x) => !['offset', 'computedOffset', 'easing', 'composite'].includes(x)
							),
							durata: Number(t.duration),
							ritardo: Number(t.delay),
							curva: String(t.easing),
							opacitaDa: k[0]?.opacity ?? null
						};
					})
				: [];
		};
		return Object.fromEntries(selettori.map((s) => [s, leggi(s)]));
	}, selettori);

test('nascondere in due tempi: prima il risultato si fa da parte (--t-breve), poi la chat prende il posto (--t-colonne)', async ({
	page
}) => {
	await apri(page);
	const breve = await tempo(page, '--t-breve');
	const colonne = await tempo(page, '--t-colonne');
	const sfumaVia = await curva(page, '--curva-sfuma-via');
	const entrata = await curva(page, '--curva-entrata');
	await page.keyboard.press('Control+b');
	// primo tempo: il risultato sfuma e scivola, e con lui il comando e il confine; la chat non si è ancora mossa
	const uno = await moti(page, '#palco');
	expect(uno).toHaveLength(1);
	expect(uno[0]!.props.sort()).toEqual(['opacity', 'translate']);
	expect(uno[0]!.durata).toBe(breve);
	expect(norma(uno[0]!.curva)).toBe(sfumaVia);
	expect(await moti(page, '[data-confine]')).toHaveLength(1);
	expect(await moti(page, '[data-nascondi-risultato]')).toHaveLength(1);
	expect(await moti(page, '.conversazione__turni')).toHaveLength(0);
	expect(
		await page.evaluate(() => document.documentElement.hasAttribute('data-senza-risultato'))
	).toBe(false);
	// secondo tempo: la colonna scivola, la linea si allunga, il campo passa davanti
	const due = await alloScambio(page, [
		'.conversazione__turni',
		'.conversazione__campo',
		'section.linea'
	]);
	for (const s of ['.conversazione__turni', '.conversazione__campo'] as const) {
		const t = due[s]!;
		expect(t.length, s).toBeGreaterThan(0);
		expect(t[0]!.durata, s).toBe(colonne);
		expect(norma(t[0]!.curva), s).toBe(entrata);
	}
	const l = due['section.linea']!;
	expect(l.length).toBeGreaterThan(0);
	expect(l[0]!.durata).toBe(colonne);
	expect(l[0]!.props).toContain('marginInlineStart');
	// il comando e il confine sono usciti con il risultato: dopo lo scambio non hanno più la loro animazione
	await expect(page.locator('#palco')).toBeHidden();
	await page.waitForTimeout(colonne + 100);
	expect(await moti(page, '.conversazione__turni')).toHaveLength(0);
});

test('riaprire: la chat torna al suo posto e il risultato entra --t-scatto dopo, sfumando e scivolando', async ({
	page
}) => {
	await apri(page);
	await page.keyboard.press('Control+b');
	await expect(page.locator('#palco')).toBeHidden();
	await page.waitForTimeout(800);
	const scatto = await tempo(page, '--t-scatto');
	const dissolvenza = await tempo(page, '--t-dissolvenza');
	const colonne = await tempo(page, '--t-colonne');
	await page.keyboard.press('Control+b');
	const tutto = await moti(page, '#palco');
	const sfuma = tutto.find((m) => m.props.includes('opacity'))!;
	const scivola = tutto.find((m) => m.props.includes('translate'))!;
	expect(sfuma.durata).toBe(dissolvenza);
	expect(sfuma.ritardo).toBe(scatto);
	expect(scivola.durata).toBe(colonne);
	expect(scivola.ritardo).toBe(scatto);
	const chat = await moti(page, '.conversazione__turni');
	expect(chat.length).toBeGreaterThan(0);
	expect(chat[0]!.durata).toBe(colonne);
	expect(
		await page.evaluate(() => document.documentElement.hasAttribute('data-senza-risultato'))
	).toBe(false);
});

test.describe('a schermo basso la linea che cambia forma', () => {
	test.use({ viewport: { width: 1366, height: 640 } });

	test('nascondendo esce sfumando con il risultato e rientra compatta sfumando; riaprendo rientra intera sfumando dopo --t-scatto', async ({
		page
	}) => {
		await apri(page);
		const breve = await tempo(page, '--t-breve');
		const colonne = await tempo(page, '--t-colonne');
		const scatto = await tempo(page, '--t-scatto');
		await expect(page.locator('section.linea')).not.toHaveAttribute('data-compatta');
		await page.keyboard.press('Control+b');
		// la linea intera esce con il risultato: la stessa durata e un'opacità che scende, ancora intera
		const esce = await moti(page, 'section.linea');
		const sfuma = esce.find((m) => m.props.includes('opacity'))!;
		expect(sfuma.durata).toBe(breve);
		expect(Number(sfuma.da.opacity)).toBe(1);
		await expect(page.locator('section.linea')).not.toHaveAttribute('data-compatta');
		// allo scambio rientra compatta, sfumando da zero e scivolando dal suo posto di prima
		const dopo = await alloScambio(page, ['section.linea']);
		const rientra = dopo['section.linea']!.find((m) => m.props.includes('opacity'))!;
		expect(Number(rientra.opacitaDa)).toBe(0);
		expect(rientra.durata).toBe(colonne);
		expect(rientra.props).toContain('marginInlineStart');
		await expect(page.locator('section.linea')).toHaveAttribute('data-compatta', 'true');
		await page.waitForTimeout(colonne + 200);
		// riaprendo: intera, dopo un soffio, sfumando da zero
		await page.keyboard.press('Control+b');
		const torna = (await moti(page, 'section.linea')).find((m) => m.props.includes('opacity'))!;
		expect(Number(torna.da.opacity)).toBe(0);
		expect(torna.ritardo).toBe(scatto);
		expect(torna.durata).toBe(colonne);
		await expect(page.locator('section.linea')).not.toHaveAttribute('data-compatta');
	});

	test('a metà dell’uscita riaprire riporta tutto da dov’è: il risultato, il confine, il comando e la linea', async ({
		page
	}) => {
		await apri(page);
		await page.keyboard.press('Control+b');
		await page.waitForTimeout(90);
		const mezzo = await page.evaluate(() => ({
			palco: +getComputedStyle(document.querySelector('#palco')!).opacity,
			linea: +getComputedStyle(document.querySelector('section.linea')!).opacity
		}));
		expect(mezzo.palco).toBeLessThan(1);
		expect(mezzo.linea).toBeLessThan(1);
		await page.keyboard.press('Control+b');
		await page.waitForTimeout(900);
		const fine = await page.evaluate(() => ({
			nascosto: document.documentElement.hasAttribute('data-senza-risultato'),
			palco: +getComputedStyle(document.querySelector('#palco')!).opacity,
			linea: +getComputedStyle(document.querySelector('section.linea')!).opacity,
			compatta: document.querySelector('section.linea')!.hasAttribute('data-compatta'),
			confine: getComputedStyle(document.querySelector('[data-confine]')!).display
		}));
		expect(fine).toEqual({
			nascosto: false,
			palco: 1,
			linea: 1,
			compatta: false,
			confine: 'block'
		});
	});
});

test.describe('1366×768: sopra la soglia la linea resta intera e si allunga come prima', () => {
	test.use({ viewport: { width: 1366, height: 768 } });

	test('nessuna dissolvenza della linea: cambia posto e misura, non forma', async ({ page }) => {
		await apri(page);
		await page.keyboard.press('Control+b');
		const esce = await moti(page, 'section.linea');
		expect(esce).toHaveLength(0); // non esce con il risultato
		const dopo = await alloScambio(page, ['section.linea']);
		const l = dopo['section.linea']!.find((m) => m.props.includes('marginInlineStart'))!;
		expect(Number(l.opacitaDa)).toBe(1); // si allunga e basta
		await expect(page.locator('section.linea')).not.toHaveAttribute('data-compatta');
	});
});

test.describe('con meno movimento', () => {
	test.use({ reducedMotion: 'reduce', viewport: { width: 1366, height: 640 } });

	test('solo dissolvenze: niente scivola, niente si allunga', async ({ page }) => {
		await apri(page);
		const medio = await tempo(page, '--t-medio');
		await page.keyboard.press('Control+b');
		const uno = await moti(page, '#palco');
		expect(uno.every((m) => !m.props.includes('translate'))).toBe(true);
		const dopo = await alloScambio(page, [
			'.conversazione__turni',
			'section.linea',
			'.conversazione__campo'
		]);
		for (const s of ['.conversazione__turni', 'section.linea', '.conversazione__campo'] as const)
			for (const m of dopo[s]!) {
				expect(m.props, s).toEqual(['opacity']);
				expect(m.durata, s).toBe(medio);
			}
		await expect(page.locator('section.linea')).toHaveAttribute('data-compatta', 'true');
	});
});
