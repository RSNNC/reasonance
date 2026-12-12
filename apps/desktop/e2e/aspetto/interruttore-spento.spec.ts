import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer } from '../personas/computer';
import { campo } from '../personas/percorsi';

/**
 * L'interruttore spento si stacca dal fondo (percorso-v1.8.21, nota 2 del giudizio della coautore, «sì» del proprietario, 10/12/2026).
 * Il binario spento (`--c-linea-forte`) stava a 1,58:1 sul fondo di giorno e a 1,47:1 di notte, e con «Più contrasto» non cambiava: l'interruttore
 * spento quasi non si vedeva. Ora ha un contorno e un pallino scuri (`--interruttore-spento`); la prova misura il suo confine come è reso, in ogni
 * interruttore di ogni sezione delle Impostazioni, nei due temi, con «Più contrasto» e con i colori forzati: almeno 3:1 sul fondo (il minimo per un
 * componente che non è testo), il pallino almeno 3:1 sul binario, e l'acceso resta distinto dallo spento (il pallino sta a destra, il riempimento è
 * quello dell'accento). Cade sull'app di prima (giorno, notte, «Più contrasto»: il confine era il binario, a 1,4-1,9:1).
 */

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/coautore/interruttore');
const CONFIGURAZIONI = [
	{ nome: 'giorno', schema: 'light', contrasto: 'no-preference', forzati: 'none' },
	{ nome: 'notte', schema: 'dark', contrasto: 'no-preference', forzati: 'none' },
	{ nome: 'giorno con Più contrasto', schema: 'light', contrasto: 'more', forzati: 'none' },
	{ nome: 'notte con Più contrasto', schema: 'dark', contrasto: 'more', forzati: 'none' },
	{
		nome: 'colori forzati (chiaro)',
		schema: 'light',
		contrasto: 'no-preference',
		forzati: 'active'
	},
	{ nome: 'colori forzati (scuro)', schema: 'dark', contrasto: 'no-preference', forzati: 'active' }
] as const;
const SEZIONI = ['La tua AI', 'Progetti', 'Aspetto', 'Voce e lettura', 'Aggiornamenti'];

type Misura = {
	nome: string;
	confineDa: 'contorno' | 'binario';
	contrastoConfine: number;
	contrastoPallino: number;
	contrastoAccesoSpento: number;
	spostamentoPallino: number;
};

/** Spegne gli interruttori accesi della sezione aperta e ne misura il confine come è reso (contorno se c'è, se no il binario) contro il fondo che ha dietro. */
async function misuraGliSpenti(page: Page): Promise<Misura[]> {
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	const interruttori = imp.getByRole('switch');
	const n = await interruttori.count();
	for (let i = 0; i < n; i++) {
		const sw = interruttori.nth(i);
		if ((await sw.isVisible()) && (await sw.isEnabled()) && (await sw.isChecked()))
			await sw.click();
	}
	await page.mouse.move(2, 2);
	await page.waitForTimeout(350); // la transizione del binario e del pallino (`--t-breve`)
	return page.evaluate(() => {
		const num = (s: string) => (s.match(/[\d.]+/g) || []).slice(0, 4).map(Number);
		const lum = ([r, g, b]: number[]) => {
			const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
			return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
		};
		const cr = (a: number[], b: number[]) => {
			const x = lum(a);
			const y = lum(b);
			return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
		};
		const dietro = (el: Element): number[] => {
			for (let e = el.parentElement; e; e = e.parentElement) {
				const c = num(getComputedStyle(e).backgroundColor);
				if (c.length >= 3 && (c[3] ?? 1) > 0.95) return c.slice(0, 3);
			}
			return [255, 255, 255];
		};
		const out: Misura[] = [];
		for (const sw of document.querySelectorAll<HTMLElement>(
			'.impostazioni [role="switch"]:not(:disabled):not([aria-disabled="true"])'
		)) {
			if (sw.getBoundingClientRect().width === 0 || sw.getAttribute('aria-checked') === 'true')
				continue;
			const cs = getComputedStyle(sw);
			const ombra = cs.boxShadow;
			const contorno = /inset/.test(ombra) ? num(ombra.split(' 0px')[0]!) : null;
			const binario = num(cs.backgroundColor).slice(0, 3);
			const pallino = num(getComputedStyle(sw, '::after').backgroundColor).slice(0, 3);
			const nome = sw.getAttribute('aria-labelledby')
				? (document.getElementById(sw.getAttribute('aria-labelledby')!)?.textContent ?? '')
						.trim()
						.slice(0, 30)
				: (sw.getAttribute('aria-label') ?? '(senza nome)');
			// l'acceso, sullo stesso interruttore: il riempimento e dove va il pallino (si rimette com'era subito dopo)
			const finisci = () => document.getAnimations().forEach((x) => x.finish()); // la transizione di 150 ms non si misura a metà
			sw.setAttribute('aria-checked', 'true');
			finisci();
			const acceso = num(getComputedStyle(sw).backgroundColor).slice(0, 3);
			const pallinoAcceso = getComputedStyle(sw, '::after').transform;
			sw.setAttribute('aria-checked', 'false');
			finisci();
			const m = new DOMMatrix(pallinoAcceso === 'none' ? undefined : pallinoAcceso);
			out.push({
				nome,
				confineDa: contorno ? 'contorno' : 'binario',
				contrastoConfine: +cr(contorno || binario, dietro(sw)).toFixed(2),
				contrastoPallino: +cr(pallino, binario).toFixed(2),
				contrastoAccesoSpento: +cr(acceso, binario).toFixed(2),
				spostamentoPallino: Math.round(m.m41)
			});
		}
		return out;
	});
}

for (const c of CONFIGURAZIONI) {
	test(`l’interruttore spento si stacca dal fondo almeno a 3:1 (${c.nome})`, async ({
		browser
	}) => {
		test.setTimeout(90_000);
		const contesto = await browser.newContext({
			viewport: { width: 1440, height: 900 },
			reducedMotion: 'reduce',
			colorScheme: c.schema,
			contrast: c.contrasto,
			forcedColors: c.forzati
		});
		const page = await contesto.newPage();
		await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
		await computer(page, {
			cli: {
				claude: { installata: true, collegata: true },
				codex: { installata: true, collegata: true }
			}
		});
		await page.goto('/');
		await expect(campo(page)).toBeVisible();
		await campo(page).focus();
		await page.keyboard.press('Control+,');
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(imp).toBeVisible();

		const tutte: (Misura & { sezione: string })[] = [];
		for (const sezione of SEZIONI) {
			await imp
				.getByRole('navigation', { name: 'Sezioni' })
				.getByRole('button', { name: sezione })
				.click();
			await expect(imp.getByRole('region', { name: sezione })).toBeVisible();
			for (const m of await misuraGliSpenti(page)) tutte.push({ sezione, ...m });
		}
		expect(tutte.length, 'ci sono interruttori spenti da misurare').toBeGreaterThanOrEqual(4);
		const sotto = tutte.filter((m) => m.contrastoConfine < 3);
		expect(
			sotto.map((m) => `${m.sezione} · ${m.nome}: ${m.contrastoConfine}:1 (${m.confineDa})`),
			'interruttori spenti con il confine sotto 3:1 sul fondo'
		).toEqual([]);
		expect(
			tutte
				.filter((m) => m.contrastoPallino < 3)
				.map((m) => `${m.sezione} · ${m.nome}: ${m.contrastoPallino}:1`),
			'il pallino dello spento sta sotto 3:1 sul binario'
		).toEqual([]);
		// l'acceso resta distinto dallo spento: il pallino va a destra (di 16 px) e il riempimento è diverso
		expect(
			tutte.filter((m) => m.spostamentoPallino < 12).map((m) => `${m.sezione} · ${m.nome}`),
			'il pallino dell’acceso non si sposta a destra'
		).toEqual([]);
		expect(
			tutte
				.filter((m) => c.forzati === 'none' && m.contrastoAccesoSpento < 3)
				.map((m) => `${m.sezione} · ${m.nome}: ${m.contrastoAccesoSpento}:1`),
			'acceso e spento sono troppo vicini'
		).toEqual([]);

		// la foto: la sezione Aspetto, dove «Modalità tranquilla» è spenta di serie
		await imp
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'Aspetto' })
			.click();
		mkdirSync(FOTO, { recursive: true });
		await page.waitForTimeout(350);
		await page.screenshot({
			path: resolve(
				FOTO,
				`spento-${c.nome
					.normalize('NFD')
					.replace(/[\u0300-\u036f]/g, '')
					.replace(/[^a-z]+/gi, '-')
					.replace(/-$/, '')}.png`
			),
			animations: 'disabled'
		});
		await contesto.close();
	});
}
