import { test, expect, type Page } from '@playwright/test';
import { azioneChat, campo, colonna, invia } from '../aiuti';

/**
 * L'entrata delle finestre col velo (percorso-v1.8.2; porting, passo 7). Impostazioni, Collega e la conferma di eliminazione
 * entrano sfumando, con il loro velo: il velo (il `::backdrop`) da 0 a 1 in `--t-medio` (300 ms, `--curva-dissolvenza`); la
 * finestra sfuma e sale di `--spostamento-entrata` in `--t-entrata` (500 ms, `--curva-entrata`), con meno movimento solo la
 * dissolvenza in `--t-medio`. Prima di questo passo il velo e la conferma apparivano di colpo (le Impostazioni e Collega
 * sfumavano soltanto, senza velo).
 *
 * La finestra sale con la proprietà `translate`, non con `transform`: i fogli la centrano con un `transform`, e una
 * animazione di `transform` la porterebbe fuori centro per tutta l'entrata (è quello che faceva `entra()` del percorso fino a
 * v1.8.2: la finestra entrava dal basso a destra e a fine corsa scattava al centro; dalla v1.8.3, P15, sale con `translate`
 * anche lui, con gli stessi tempi, curva e spostamento).
 * Le Impostazioni aperte sopra Collega non rifanno il velo (c'è già, come `giaVelo` nel percorso): `tests/entrata.test.ts`.
 *
 * Si guarda ciò che si vede, non il codice: al primo fotogramma dopo `showModal()` l'opacità calcolata del velo e della finestra,
 * lo spostamento, e dove sta il centro della finestra; poi a metà e alla fine.
 *
 * `E2E_PORTA=1490 pnpm exec playwright test aspetto/entrata-finestre`
 */

test.use({ reducedMotion: 'no-preference' });

const T_MEDIO = 300; // --t-medio
const T_ENTRATA = 500; // --t-entrata

interface Fotogramma {
	/** Quanto tempo dopo `showModal()`. */
	ms: number;
	velo: number;
	finestra: number;
	traslazione: string;
	centroX: number;
	viewport: number;
}
interface Entrata {
	titolo: string;
	/** Le animazioni che il disegno ha messo sulla finestra (non sul suo velo): proprietà, durata e curva. */
	animazioni: { proprieta: string[]; durata: number; curva: string; da: number; a: number }[];
	fotogrammi: Fotogramma[];
}

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		// ogni finestra che si apre con showModal(): com'è il suo velo e com'è lei al primo fotogramma, a ~150 ms, a ~450 ms
		const w = window as unknown as { __entrate: unknown[] };
		w.__entrate = [];
		const originale = HTMLDialogElement.prototype.showModal;
		HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
			originale.call(this);
			const d: HTMLDialogElement = (() => this)();
			const entrata = {
				titolo:
					d.getAttribute('aria-label') || d.querySelector('h1, h2')?.textContent || d.className,
				animazioni: [] as unknown[],
				fotogrammi: [] as unknown[]
			};
			w.__entrate.push(entrata);
			const campiona = (ms: number) => {
				const s = getComputedStyle(d);
				const r = d.getBoundingClientRect();
				entrata.fotogrammi.push({
					ms,
					velo: Number(getComputedStyle(d, '::backdrop').opacity),
					finestra: Number(s.opacity),
					traslazione: s.translate,
					centroX: r.left + r.width / 2,
					viewport: innerWidth
				});
			};
			requestAnimationFrame(() => {
				const vive = document
					.getAnimations()
					.filter((a) => (a.effect as KeyframeEffect).target === d);
				entrata.animazioni = vive.map((a) => {
					const e = a.effect as KeyframeEffect;
					const kf = e.getKeyframes();
					const proprieta = [
						...new Set(
							kf.flatMap((k) =>
								Object.keys(k).filter(
									(p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)
								)
							)
						)
					];
					return {
						proprieta,
						durata: Number(e.getTiming().duration),
						curva: String(e.getTiming().easing),
						da: Number(kf[0]?.opacity),
						a: Number(kf.at(-1)?.opacity)
					};
				});
				if ((window as unknown as { __congela?: boolean }).__congela) {
					// il tempo delle animazioni si ferma e si sposta a mano (0, 150, 450, 700 ms): l'orologio di un motore senza
					// finestra (il WebKit di Playwright) parte in ritardo, e a 150 ms di orologio il velo può essere ancora a zero
					for (const ms of [0, 150, 450, 700]) {
						for (const a of vive) {
							a.pause();
							a.currentTime = ms;
						}
						campiona(ms);
					}
				} else {
					campiona(0);
					setTimeout(() => campiona(150), 150);
					setTimeout(() => campiona(450), 450);
					setTimeout(() => campiona(700), 700);
				}
			});
		};
	});
});

/** Le prove che guardano i fotogrammi fermano il tempo delle animazioni e lo spostano a mano (vedi sopra). */
const congela = (page: Page) =>
	page.evaluate(() => {
		(window as unknown as { __congela: boolean }).__congela = true;
	});

/** Le entrate registrate dall'ultima in poi, dopo che anche l'ultima campionatura è fatta. */
async function entrate(page: Page): Promise<Entrata[]> {
	await page.waitForTimeout(900);
	return page.evaluate(() => (window as unknown as { __entrate: Entrata[] }).__entrate);
}

/** Il velo e la finestra nei fotogrammi: il primo (appena aperta), uno a metà, l'ultimo (finita). */
function guarda(e: Entrata) {
	const [primo, meta, , fine] = e.fotogrammi;
	return { primo: primo!, meta: meta!, fine: fine! };
}

function controllaEntrata(e: Entrata, { ridotto = false } = {}): void {
	const { primo, meta, fine } = guarda(e);
	const dove = `«${e.titolo}»`;
	// il velo entra: a zero al primo fotogramma, a metà strada dopo 150 ms, pieno alla fine
	expect(primo.velo, `${dove}: il velo al primo fotogramma`).toBeLessThan(0.5);
	expect(meta.velo, `${dove}: il velo a 150 ms`).toBeGreaterThan(0.1);
	expect(meta.velo, `${dove}: il velo a 150 ms non è ancora pieno`).toBeLessThan(0.98);
	expect(fine.velo, `${dove}: il velo alla fine`).toBeGreaterThan(0.99);
	// la finestra entra: sfuma, e (senza meno movimento) sale con `translate`, restando al centro
	expect(primo.finestra, `${dove}: la finestra al primo fotogramma`).toBeLessThan(0.5);
	expect(fine.finestra, `${dove}: la finestra alla fine`).toBeGreaterThan(0.99);
	expect(
		Math.abs(primo.centroX - primo.viewport / 2),
		`${dove}: centrata dal primo fotogramma`
	).toBeLessThan(1);
	expect(Math.abs(meta.centroX - meta.viewport / 2), `${dove}: centrata a metà`).toBeLessThan(1);
	if (ridotto) {
		expect(primo.traslazione, `${dove}: con meno movimento non sale`).toMatch(
			/^(none|0px( 0px)?)$/
		);
	} else {
		expect(primo.traslazione, `${dove}: sale (translate al primo fotogramma)`).not.toMatch(
			/^(none|0px( 0px)?)$/
		);
		expect(fine.traslazione, `${dove}: a fine corsa è dov'è`).toMatch(/^(none|0px( 0px)?)$/);
	}
	// i tempi e le curve dei token (le animazioni di Web Animations: la finestra sfuma e sale; il velo solo sfuma)
	const finestra = e.animazioni.find((a) => a.proprieta.includes('translate'));
	expect(finestra, `${dove}: l'animazione della finestra (opacità e translate)`).toBeTruthy();
	expect(finestra!.proprieta.sort()).toEqual(['opacity', 'translate']);
	expect(finestra!.durata, `${dove}: durata della finestra`).toBe(ridotto ? T_MEDIO : T_ENTRATA);
	expect(finestra!.curva, `${dove}: curva della finestra`).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
	expect([finestra!.da, finestra!.a]).toEqual([0, 1]);
}

test('le Impostazioni entrano col velo che sfuma e la finestra che sfuma e sale, restando al centro', async ({
	page
}) => {
	await page.goto('/');
	await congela(page);
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	const e = (await entrate(page)).at(-1)!;
	controllaEntrata(e);
});

test('Collega entra col velo che sfuma e la finestra che sfuma e sale', async ({ page }) => {
	await page.goto('/dev/collega');
	await congela(page);
	await page.getByRole('button', { name: 'Collega Claude' }).click();
	await expect(page.getByRole('dialog')).toBeVisible();
	const e = (await entrate(page)).at(-1)!;
	controllaEntrata(e);
});

test('la conferma di eliminazione entra col velo che sfuma e la finestra che sfuma e sale (prima appariva di colpo)', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'Menù del ristorante');
	await colonna(page);
	await congela(page);
	await azioneChat(page, 'Menù del ristorante', 'Elimina');
	await expect(page.getByRole('dialog', { name: /^Elimina/ })).toBeVisible();
	const e = (await entrate(page)).at(-1)!;
	controllaEntrata(e);
});

test('con meno movimento il velo sfuma lo stesso e la finestra solo sfuma, in --t-medio', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await congela(page);
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	const e = (await entrate(page)).at(-1)!;
	const { primo, meta } = guarda(e);
	// il velo è una dissolvenza, non uno spostamento: resta quella del disegno (--t-medio)
	expect(primo.velo, 'il velo al primo fotogramma').toBeLessThan(0.5);
	expect(meta.velo, 'il velo a 150 ms').toBeGreaterThan(0.1);
	controllaEntrata(e, { ridotto: true });
});

test('chiusa a metà dell’entrata, l’immagine del velo che esce parte da dov’era, non da pieno', async ({
	page
}) => {
	await page.goto('/');
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	await page.waitForTimeout(110); // il velo è a un terzo
	await page.keyboard.press('Escape');
	const uscita = await page.evaluate(() => {
		const v = document.querySelector<HTMLElement>('.velo[data-fantasma]');
		if (!v) return null;
		const a = v.getAnimations()[0]?.effect as KeyframeEffect | undefined;
		return a ? Number(a.getKeyframes()[0]?.opacity) : null;
	});
	expect(uscita, 'l’opacità da cui parte il velo che esce').not.toBeNull();
	expect(uscita!, 'parte da dov’era, non da pieno').toBeLessThan(0.9);
});

test('fotogramma per fotogramma: la finestra non esce di colpo né dal centro (nessuna entrata «dal basso a destra»)', async ({
	page
}) => {
	await page.goto('/');
	await congela(page);
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	const e = (await entrate(page)).at(-1)!;
	for (const f of e.fotogrammi)
		expect(Math.abs(f.centroX - f.viewport / 2), `centro a ${f.ms} ms`).toBeLessThan(1);
	expect(T_ENTRATA).toBeGreaterThan(T_MEDIO);
});
