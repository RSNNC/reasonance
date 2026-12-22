import { test, expect } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo } from '../personas/percorsi';

// Scorrendo nel lavoro con un avviso fermo (1440×900 al 200%) la carta cambia lato (sotto la testata quando la testata si vede intera, in basso sopra il campo
// quando esce) ma non lo fa mentre si scorre (#441, giudizio dell'app m-app2): resta dov'è finché lo scorrimento non è finito (`--t-breve` senza scorrere), e poi
// cambia lato dentro una sfumatura. Prima il lato cambiava a metà gesto e la carta, piena, passava sopra «Guarda la pagina» e i comandi del turno. A ogni
// fotogramma si guarda lo scorrimento della finestra, dove sta la carta e quanto si vede (con l'opacità dei suoi antenati). Movimento pieno.

const CARTELLA = '/home/persona/progetti/ciclofficina';
const DISCO = 'Error: database or disk is full (SQLITE_FULL)';

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });

interface Fotogramma {
	t: number;
	scorsa: number;
	top: number;
	opacita: number;
	lato: string;
}

test('con un avviso fermo la carta non cambia lato mentre si scorre: lo cambia a scorrimento finito, sfumando, e non è mai piena mentre si sposta', async ({
	page
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-font-size', 'double');
	});
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		progettoAvviabile: 'npm run dev',
		apertaDa: { cartella: CARTELLA },
		archivioRotto: DISCO
	});
	await page.goto('/');
	await campo(page).waitFor({ timeout: 20_000 });
	await page.locator('.avviso[data-fermo]').waitFor({ timeout: 10_000 });
	await page.waitForTimeout(1500);
	await campo(page).fill('Fammi una pagina di benvenuto');
	await campo(page).press('Enter');
	await expect(page.locator('#turni > li.turno').last()).toBeVisible({ timeout: 15_000 });
	await page.waitForTimeout(3500);
	const lato = () =>
		page.evaluate(() =>
			document.documentElement.hasAttribute('data-avvisi-in-basso')
				? 'basso'
				: document.documentElement.hasAttribute('data-avvisi-sotto')
					? 'sotto'
					: 'nessuno'
		);
	expect(await lato(), 'dopo la risposta, la testata fuori dalla vista').toBe('basso');
	await page.evaluate(() => {
		const w = window as unknown as { __pila: Fotogramma[]; __fine: boolean };
		w.__pila = [];
		w.__fine = false;
		const t0 = performance.now();
		const f = (): void => {
			const a = document.querySelector<HTMLElement>('.avviso[data-fermo]');
			if (a && a.getClientRects().length) {
				let o = 1;
				for (let n: Element | null = a; n; n = n.parentElement) o *= +getComputedStyle(n).opacity;
				const r = document.documentElement;
				w.__pila.push({
					t: Math.round(performance.now() - t0),
					scorsa: Math.round(document.querySelector('.app__corpo')!.scrollTop),
					top: Math.round(a.getBoundingClientRect().top),
					opacita: Math.round(o * 100) / 100,
					lato: r.hasAttribute('data-avvisi-in-basso')
						? 'basso'
						: r.hasAttribute('data-avvisi-sotto')
							? 'sotto'
							: 'nessuno'
				});
			}
			if (!w.__fine) requestAnimationFrame(f);
		};
		requestAnimationFrame(f);
	});
	await page.mouse.move(400, 400);
	for (let i = 0; i < 6; i++) {
		await page.mouse.wheel(0, -60);
		await page.waitForTimeout(120);
	}
	await page.waitForTimeout(1800);
	expect(await lato(), 'scorso in cima, la testata è intera: sotto la testata').toBe('sotto');
	for (let i = 0; i < 12; i++) {
		await page.mouse.wheel(0, 60);
		await page.waitForTimeout(120);
	}
	await page.waitForTimeout(1800);
	expect(await lato(), 'scorso in fondo, la testata è fuori: in basso').toBe('basso');
	const f = await page.evaluate(() => {
		const w = window as unknown as { __pila: Fotogramma[]; __fine: boolean };
		w.__fine = true;
		return w.__pila;
	});
	expect(f.length).toBeGreaterThan(100);
	// 1. mentre si scorre (la finestra si è mossa nei 150 ms prima) il lato non cambia e la carta non si sposta
	const cambi: string[] = [];
	for (let i = 1; i < f.length; i++) {
		const prima = f[i - 1]!;
		const ora = f[i]!;
		const scorrendo = f
			.slice(Math.max(0, i - 8), i + 1)
			.some((x, k, a) => k > 0 && x.scorsa !== a[k - 1]!.scorsa);
		if (scorrendo && (ora.lato !== prima.lato || Math.abs(ora.top - prima.top) > 1))
			cambi.push(
				`${ora.t} ms: lato ${prima.lato} → ${ora.lato}, top ${prima.top} → ${ora.top}, scorsa ${ora.scorsa}`
			);
	}
	expect(cambi, 'la carta cambia posto mentre si scorre').toEqual([]);
	// 2. quando la carta si sposta (cambia il suo top) non si vede: si sposta mentre è trasparente
	const piena: string[] = [];
	for (let i = 1; i < f.length; i++) {
		const prima = f[i - 1]!;
		const ora = f[i]!;
		if (Math.abs(ora.top - prima.top) > 1 && Math.max(ora.opacita, prima.opacita) > 0.1)
			piena.push(
				`${ora.t} ms: top ${prima.top} → ${ora.top} con opacità ${prima.opacita} → ${ora.opacita}`
			);
	}
	expect(piena, 'la carta si sposta mentre si vede').toEqual([]);
	// 3. i due posti ci sono stati davvero
	expect(new Set(f.map((x) => x.lato)), 'ha cambiato lato a scorrimento finito').toEqual(
		new Set(['basso', 'sotto'])
	);
});
