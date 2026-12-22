import { test, expect } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo } from '../personas/percorsi';

// L'arrivo della casa a 360×640 col tocco, con «Le chat non si salvano sul disco» già presente all'avvio (#441, giudizio dell'app I-app1): nessun fotogramma
// con «I tuoi progetti» in vista prima che la casa sia arrivata. Il lampo (circa 33 ms, una registrazione su due) nasceva quando la riga dell'avviso faceva
// posto: i progetti scendevano sotto il campo con un'animazione che partiva dall'opacità piena, sopra l'arrivo che li teneva ancora trasparenti.
// A ogni fotogramma, dall'apertura della pagina, si guarda l'opacità vera dei progetti (con quella dei suoi antenati) e del saluto; la prova si ripete 10 volte.
// Gira con il movimento pieno (l'arrivo si vede solo così).

const CARTELLA = '/home/persona/progetti/ciclofficina';
const DISCO = 'Error: database or disk is full (SQLITE_FULL)';

test.use({
	viewport: { width: 360, height: 640 },
	hasTouch: true,
	isMobile: true,
	deviceScaleFactor: 2,
	reducedMotion: 'no-preference'
});

for (let giro = 1; giro <= 10; giro++)
	test(`a 360×640 con l'avviso già presente nessun fotogramma ha «I tuoi progetti» prima dell'arrivo della casa (giro ${giro} di 10)`, async ({
		page
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('reasonance.benvenuto', 'si');
			const w = window as unknown as { __arrivo: number[][]; __fineArrivo: boolean };
			w.__arrivo = [];
			w.__fineArrivo = false;
			const effettiva = (el: Element | null): number => {
				let o = 1;
				for (let n: Element | null = el; n; n = n.parentElement) o *= +getComputedStyle(n).opacity;
				return o;
			};
			const t0 = performance.now();
			const f = (): void => {
				const pr = document.querySelector<HTMLElement>('.casa__progetti');
				const sal = document.querySelector<HTMLElement>('.casa__saluto');
				if (pr && pr.getClientRects().length) {
					const r = pr.getBoundingClientRect();
					const inVista = r.top < innerHeight && r.bottom > 0 && r.right > 0 && r.left < innerWidth;
					// anche gli esempi che «ora ci stanno» (entrano dopo che i progetti hanno lasciato il posto) e l'etichetta
					const esempi = [
						...document.querySelectorAll<HTMLElement>('.casa__esempi li, .casa__etichetta')
					].filter((e) => e.getClientRects().length && e.getBoundingClientRect().top < innerHeight);
					w.__arrivo.push([
						Math.round(performance.now() - t0),
						Math.round(effettiva(pr) * 100),
						sal ? Math.round(effettiva(sal) * 100) : -1,
						inVista ? 1 : 0,
						Math.round(Math.max(0, ...esempi.map((e) => effettiva(e))) * 100)
					]);
				}
				if (!w.__fineArrivo) requestAnimationFrame(f);
			};
			requestAnimationFrame(f);
		});
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			ritmo: 150,
			radiceProgetti: { scelta: CARTELLA },
			archivioRotto: DISCO
		});
		await page.goto('/');
		await campo(page).waitFor({ timeout: 20_000 });
		await page.locator('.avviso[data-fermo]').waitFor({ timeout: 10_000 });
		await page.waitForTimeout(2500);
		const f = await page.evaluate(() => {
			const w = window as unknown as { __arrivo: number[][]; __fineArrivo: boolean };
			w.__fineArrivo = true;
			return w.__arrivo;
		});
		expect(f.length, 'ho campionato i fotogrammi').toBeGreaterThan(20);
		// [istante, opacità dei progetti %, opacità del saluto %, i progetti stanno nello schermo]: prima che il saluto sia arrivato (meno del 50%) i progetti non si
		// leggono (meno del 10%) o non stanno nello schermo
		const lampi = f.filter(
			([, progetti, saluto, vista]) => progetti! > 10 && vista === 1 && saluto! < 50
		);
		expect(
			lampi.map(([t, p, s]) => `${t} ms: progetti ${p}%, saluto ${s}%`),
			'fotogrammi con i progetti prima dell’arrivo'
		).toEqual([]);
		// e gli esempi non si leggono prima del saluto (arrivano dopo di lui)
		const esempi = f.filter(([, , saluto, , esempi]) => esempi! > 10 && saluto! < 10);
		expect(
			esempi.map(([t, , s, , e]) => `${t} ms: esempi ${e}%, saluto ${s}%`),
			'fotogrammi con gli esempi prima del saluto'
		).toEqual([]);
	});
