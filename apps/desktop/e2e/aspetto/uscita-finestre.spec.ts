import { test, expect, type Page } from '@playwright/test';
import { campo } from '../aiuti';
import { computer } from '../personas/computer';
import { contiDellAi, erroriDellaPagina } from '../personas/percorsi';

/**
 * L'uscita delle finestre col velo (porting, passo 6b, difetto 10 del giudice): Impostazioni, Collega e le conferme si
 * chiudono sfumando, come nel percorso (`esce(imp)`, `esce(collega)`, `esce(confermaNome)` e il velo: `--t-uscita` = 300 ms,
 * `--curva-sfuma-via` = lineare), e non di colpo con `d.close()`. La finestra si chiude subito, com'era (il fuoco torna a chi
 * l'aveva aperta, la pagina sotto è di nuovo viva); sfuma la sua immagine (aspetto/uscita.ts), ferma dov'era, e il velo.
 *
 * Qui, nel progetto del movimento pieno (e con meno movimento, con i colori forzati, i due temi e il telefono):
 * - subito dopo il gesto la finestra non c'è più (`open`), il fuoco è tornato, e un'immagine sfuma al suo posto;
 * - l'immagine ha i tempi del disegno (300 ms, lineare, solo l'opacità), sta dov'era la finestra, e nessuno la legge;
 * - i colori sono quelli della finestra e del suo velo (nei colori forzati anche); poi se ne va;
 * - riaperte a metà non restano immagini; Esc due volte di fila non fa danni.
 * Chi vuole vedere la velocità vera: i video di `screenshot-app-test/passo-6b/video/`.
 *
 * `E2E_PORTA=1466 pnpm exec playwright test aspetto/uscita-finestre --workers=1`
 */

const T_USCITA = 300; // --t-uscita (token.css)

test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
});

const fantasmi = (page: Page) => page.locator('[data-fantasma]');

/** Che cosa sfuma adesso: ciò che si anima dentro le immagini (le animazioni della pagina che non sono nostre non contano). */
const sfumature = (page: Page) =>
	page.evaluate(() =>
		document
			.getAnimations()
			.filter((a) => (a.effect?.target as Element | null)?.hasAttribute?.('data-fantasma'))
			.map((a) => {
				const e = a.effect as KeyframeEffect;
				const kf = e.getKeyframes();
				return {
					velo: (e.target as Element).classList.contains('velo'),
					durata: Number(e.getTiming().duration),
					curva: e.getTiming().easing,
					proprieta: [
						...new Set(
							kf.flatMap((k) =>
								Object.keys(k).filter(
									(p) => !['offset', 'computedOffset', 'easing', 'composite'].includes(p)
								)
							)
						)
					],
					da: Number(kf[0]?.opacity),
					a: Number(kf.at(-1)?.opacity)
				};
			})
	);

/** Aspetta che non ci sia più niente che entra (le animazioni che finiscono): così il «prima» è la finestra ferma. */
async function ferma(page: Page): Promise<void> {
	await page.evaluate(async () => {
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const inCorsa = document
				.getAnimations()
				.filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
			if (!inCorsa.length) return;
			await Promise.race([
				Promise.all(inCorsa.map((a) => a.finished.catch(() => undefined))),
				new Promise((r) => setTimeout(r, 1000))
			]);
		}
	});
}

/** Il bordo, il fondo e il velo (il `::backdrop`) della finestra aperta, come li vede la persona. */
const aspettoDellaFinestra = (page: Page, selettore: string) =>
	page.evaluate((sel) => {
		const d = document.querySelector(sel)!;
		const s = getComputedStyle(d);
		return {
			bordo: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
			fondo: s.backgroundColor,
			ombra: s.boxShadow,
			testo: s.color,
			velo: getComputedStyle(d, '::backdrop').backgroundColor
		};
	}, selettore);

/** Lo stesso, sull'immagine che sfuma e sul suo velo. */
const aspettoDellImmagine = (page: Page) =>
	page.evaluate(() => {
		const copia = document.querySelector<HTMLElement>('[data-fantasma]:not(.velo)')!;
		const velo = document.querySelector<HTMLElement>('.velo[data-fantasma]');
		const s = getComputedStyle(copia);
		return {
			bordo: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
			fondo: s.backgroundColor,
			ombra: s.boxShadow,
			testo: s.color,
			velo: velo ? getComputedStyle(velo).backgroundColor : null
		};
	});

const rettangolo = async (page: Page, selettore: string) => {
	const r = await page.locator(selettore).first().boundingBox();
	return { x: r!.x, y: r!.y, width: r!.width, height: r!.height };
};

async function apriImpostazioni(page: Page) {
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await ferma(page);
	return imp;
}

for (const tema of ['light', 'dark'] as const)
	test.describe(`con il movimento pieno (${tema})`, () => {
		test.use({ colorScheme: tema });

		test('Impostazioni: Esc le chiude subito e la loro immagine sfuma in 300 ms, ferma dov’era', async ({
			page
		}) => {
			const imp = await apriImpostazioni(page);
			const prima = await rettangolo(page, 'dialog.impostazioni');
			const aspetto = await aspettoDellaFinestra(page, 'dialog.impostazioni');

			await page.keyboard.press('Escape');
			// la finestra si è chiusa davvero e subito: la pagina sotto è viva e il fuoco è tornato dov'era
			await expect(imp).toBeHidden({ timeout: 150 });
			await expect(campo(page)).toBeFocused({ timeout: 150 });
			expect(await page.evaluate(() => document.querySelectorAll('dialog[open]').length)).toBe(0);
			// e al suo posto sfuma la sua immagine, con il suo velo
			await expect(fantasmi(page)).toHaveCount(2, { timeout: 150 });
			const s = await sfumature(page);
			expect(s.length, 'la finestra e il velo').toBe(2);
			for (const a of s) {
				expect(a.durata, 'i 300 ms di --t-uscita').toBe(T_USCITA);
				expect(a.curva, '--curva-sfuma-via: passo costante').toBe('linear');
				expect(a.proprieta, 'solo l’opacità: non si sposta né si rimpicciolisce').toEqual([
					'opacity'
				]);
				expect(a.a).toBe(0);
			}
			expect(s.map((a) => a.velo).sort()).toEqual([false, true]);
			// dov'era la finestra, della sua misura
			const dopo = await rettangolo(page, '[data-fantasma]:not(.velo)');
			for (const k of ['x', 'y', 'width', 'height'] as const)
				expect(dopo[k], `${k} dell'immagine`).toBeCloseTo(prima[k], 0);
			// nessuno la legge né la tocca: non è una finestra aperta, non è nell'albero, il clic passa
			expect(await page.getByRole('dialog', { name: 'Impostazioni' }).count()).toBe(0);
			expect(await page.getByRole('navigation', { name: 'Sezioni' }).count()).toBe(0);
			const immagine = await page.locator('[data-fantasma]:not(.velo)').evaluate((e) => ({
				nascosta: e.getAttribute('aria-hidden'),
				inerte: e.hasAttribute('inert')
			}));
			expect(immagine).toEqual({ nascosta: 'true', inerte: true });
			// i colori sono quelli della finestra e del suo velo
			const colori = await aspettoDellImmagine(page);
			expect(colori).toEqual(aspetto);
			// il velo copre anche la barra della finestra (100), come il suo `::backdrop` (difetto visto al primo giro: la barra
			// restava luminosa mentre tutto il resto sfumava), e la finestra sta sopra il velo
			const livelli = await page.evaluate(() => ({
				barra: Number(getComputedStyle(document.querySelector('.barra-titolo')!).zIndex),
				velo: Number(getComputedStyle(document.querySelector('.velo[data-fantasma]')!).zIndex),
				finestra: Number(
					getComputedStyle(document.querySelector('[data-fantasma]:not(.velo)')!).zIndex
				)
			}));
			expect(livelli.velo, 'il velo sopra la barra della finestra').toBeGreaterThan(livelli.barra);
			expect(livelli.finestra, 'la finestra sopra il suo velo').toBeGreaterThan(livelli.velo);
			// poi se ne va
			await expect(fantasmi(page)).toHaveCount(0, { timeout: 1000 });
			expect(await sfumature(page)).toEqual([]);
		});

		test('Impostazioni: riaperte a metà non resta nessuna immagine; Esc due volte di fila non fa danni', async ({
			page
		}) => {
			const errori: string[] = [];
			page.on('pageerror', (e) => errori.push(e.message));
			const imp = await apriImpostazioni(page);

			// Esc e subito Ctrl + , : la finestra si riapre, l'immagine che sfumava se ne va
			await page.keyboard.press('Escape');
			await expect(fantasmi(page)).toHaveCount(2, { timeout: 150 });
			await page.keyboard.press('Control+,');
			await expect(imp).toBeVisible();
			await expect(fantasmi(page)).toHaveCount(0);
			await page.waitForTimeout(T_USCITA + 200);
			await expect(imp).toBeVisible();
			expect(await page.evaluate(() => document.querySelectorAll('dialog[open]').length)).toBe(1);

			// Esc due volte, una dopo l'altra: si chiude una volta sola, niente rimane
			await ferma(page);
			await page.keyboard.press('Escape');
			await page.keyboard.press('Escape');
			await expect(imp).toBeHidden({ timeout: 150 });
			await expect(fantasmi(page)).toHaveCount(0, { timeout: 1000 });
			await expect(campo(page)).toBeFocused();

			// e si riapre come sempre, con la sezione di prima in cima
			await page.keyboard.press('Control+,');
			await expect(imp).toBeVisible();
			await expect(fantasmi(page)).toHaveCount(0);
			expect(errori, 'errori della pagina').toEqual([]);
		});

		test('Collega: chiusa con Esc sfuma, e il fuoco torna al comando che l’aveva aperta', async ({
			page
		}) => {
			await page.goto('/dev/collega');
			const apri = page.getByRole('button', { name: 'Collega Claude' });
			await apri.click();
			const finestra = page.getByRole('dialog', { name: 'Collega Claude' });
			await expect(finestra).toBeVisible();
			await ferma(page);
			const prima = await rettangolo(page, 'dialog.collega');
			const aspetto = await aspettoDellaFinestra(page, 'dialog.collega');

			await page.keyboard.press('Escape');
			await expect(finestra).toBeHidden({ timeout: 150 });
			await expect(apri).toBeFocused({ timeout: 150 });
			await expect(fantasmi(page)).toHaveCount(2, { timeout: 150 });
			const s = await sfumature(page);
			expect(s.map((a) => [a.durata, a.curva, a.proprieta.join()])).toEqual([
				[T_USCITA, 'linear', 'opacity'],
				[T_USCITA, 'linear', 'opacity']
			]);
			const dopo = await rettangolo(page, '[data-fantasma]:not(.velo)');
			for (const k of ['x', 'y', 'width', 'height'] as const)
				expect(dopo[k], `${k} dell'immagine`).toBeCloseTo(prima[k], 0);
			// i passi di Collega si vedono ancora mentre sfuma (il suo stato si è già azzerato: l'immagine è quella di prima)
			expect(await page.locator('[data-fantasma] .passo-c').count()).toBeGreaterThan(0);
			expect(await aspettoDellImmagine(page)).toEqual(aspetto);
			await expect(fantasmi(page)).toHaveCount(0, { timeout: 1000 });
		});

		// #392 (`percorso-v1.8.17`): il registro è salito sopra Collega con le Impostazioni sotto; chiuderlo non chiude le Impostazioni
		test('il registro sopra Collega: chiuso, la sua immagine sfuma in 300 ms e sotto le Impostazioni tornano sotto Collega', async ({
			page
		}) => {
			const errori = erroriDellaPagina(page);
			await computer(page, {
				cli: { claude: { installata: true, collegata: true } },
				account: {
					claude: {
						base: { email: 'marta@casa.it', piano: 'pro' },
						dopoCollegamento: { email: 'marta@casa.it', piano: 'pro' }
					}
				}
			});
			await page.goto('/');
			await expect(campo(page)).toBeVisible();
			const { conti } = await contiDellAi(page, 'clic');
			await conti.getByRole('button', { name: 'Aggiungi un account di Claude' }).click();
			const collega = page.getByRole('dialog', { name: 'Collega un altro account di Claude' });
			await collega.getByRole('button', { name: 'Apri la pagina' }).click();
			await collega
				.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
				.fill('4/0Ab-doppio');
			await collega.getByRole('button', { name: 'Collega', exact: true }).click();
			await collega.getByRole('button', { name: 'Vedi i dettagli' }).click();
			const imp = page.getByRole('dialog', { name: 'Impostazioni' });
			await expect(imp.getByRole('region', { name: 'Registro' })).toBeVisible();
			await ferma(page);
			const prima = await rettangolo(page, 'dialog.impostazioni');
			// un punto della colonna delle sezioni che Collega non copre: nel bottone «Registro», che nell'immagine è la sezione scelta, ha il fondo della scelta;
			// in quello di «Aspetto» (non scelto) no. Se l'immagine sfuma sopra a tutto, per tutta l'uscita i due punti sono diversi; se finisce sotto la finestra vera
			// (che è tornata a «La tua AI»), il registro non è scelto e i due punti sono uguali (un taglio, non una sfumatura)
			const punto = async (nome: string) => {
				const r = await imp.getByRole('button', { name: nome, exact: true }).boundingBox();
				return { x: r!.x + 3, y: r!.y + r!.height / 2 - 4, width: 5, height: 8 };
			};
			const registroPunto = await punto('Registro');
			const aspettoPunto = await punto('Aspetto');

			await page.keyboard.press('Escape');
			// l'immagine si ferma dov'è mentre si guardano i due punti (una foto in WebKit, a macchina carica, vale più di cento millisecondi)
			const congela = (play: boolean) =>
				page.evaluate((avvia) => {
					for (const a of document.getAnimations())
						if ((a.effect?.target as Element | null)?.hasAttribute?.('data-fantasma')) {
							if (avvia) a.play();
							else a.pause();
						}
				}, play);
			await congela(false);
			const fondoRegistro = await page.screenshot({ clip: registroPunto });
			const fondoAspetto = await page.screenshot({ clip: aspettoPunto });
			await congela(true);
			expect(
				Buffer.compare(fondoRegistro, fondoAspetto),
				"il fondo del bottone «Registro» si vede ancora: l'immagine sfuma sopra a tutte le finestre, anche quelle che si sono riaperte dopo di lei"
			).not.toBe(0);
			// le Impostazioni non si chiudono: sotto Collega, alla sezione di prima; sopra a tutto, l'immagine del registro che sfuma
			await expect(fantasmi(page)).toHaveCount(1, { timeout: 150 });
			const s = await sfumature(page);
			expect(s.map((a) => [a.durata, a.curva, a.proprieta.join(), a.velo])).toEqual([
				[T_USCITA, 'linear', 'opacity', false]
			]);
			const dopo = await rettangolo(page, '[data-fantasma]');
			for (const k of ['x', 'y', 'width', 'height'] as const)
				expect(dopo[k], `${k} dell'immagine`).toBeCloseTo(prima[k], 0);
			// l'immagine è quella del registro, com'era; la finestra vera ha già la sezione di prima
			expect(await page.locator('[data-fantasma] .registro').count()).toBeGreaterThan(0);
			// e ciò che sfuma si vede: il registro con le sue righe, non un foglio vuoto (giudizio della #392, `percorso-v1.8.18`)
			await expect(page.locator('[data-fantasma] .registro').first()).toBeVisible();
			expect(await page.locator('[data-fantasma] .registro__riga').count()).toBeGreaterThan(0);
			await expect(imp).toBeVisible();
			await expect(imp).not.toHaveAttribute('data-sopra', '');
			await expect(conti).toBeVisible();
			await expect(imp.getByRole('region', { name: 'Registro' })).toBeHidden();
			await expect(collega).toBeVisible();
			await expect(fantasmi(page)).toHaveCount(0, { timeout: 1000 });
			expect(errori).toEqual([]);
		});
	});

test.describe('la conferma', () => {
	test('«Come chiamo la cartella?»: Annulla la chiude subito, il campo torna con la domanda, e l’immagine sfuma', async ({
		page
	}) => {
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			ritmo: 400
		});
		await page.goto('/');
		await expect(campo(page)).toBeVisible();
		await campo(page).fill('Fammi una pagina per il mio ristorante');
		await page.getByRole('button', { name: 'Invia', exact: true }).click();
		const conferma = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
		await expect(conferma).toBeVisible();
		await ferma(page);
		const prima = await rettangolo(page, 'dialog.conferma[open]');
		const aspetto = await aspettoDellaFinestra(page, 'dialog.conferma[open]');

		await conferma.getByRole('button', { name: 'Annulla' }).click();
		// chiusa davvero e subito: la domanda è ancora nel campo, e il campo ha il fuoco
		await expect(conferma).toBeHidden({ timeout: 150 });
		await expect(campo(page)).toBeFocused({ timeout: 150 });
		await expect(campo(page)).toHaveValue('Fammi una pagina per il mio ristorante');
		await expect(fantasmi(page)).toHaveCount(2, { timeout: 150 });
		const s = await sfumature(page);
		expect(s.map((a) => [a.durata, a.curva, a.proprieta.join()])).toEqual([
			[T_USCITA, 'linear', 'opacity'],
			[T_USCITA, 'linear', 'opacity']
		]);
		const dopo = await rettangolo(page, '[data-fantasma]:not(.velo)');
		for (const k of ['x', 'y', 'width', 'height'] as const)
			expect(dopo[k], `${k} dell'immagine`).toBeCloseTo(prima[k], 0);
		// la copia ha il nome scritto nel campo della conferma (non è vuota)
		expect(await page.locator('[data-fantasma] .conferma__campo').inputValue()).toMatch(/\S/);
		expect(await aspettoDellImmagine(page)).toEqual(aspetto);
		await expect(fantasmi(page)).toHaveCount(0, { timeout: 1000 });
	});

	test('«Crea e comincia» chiude la conferma e la chat parte subito: l’immagine che sfuma non trattiene niente', async ({
		page
	}) => {
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			ritmo: 400
		});
		await page.goto('/');
		await campo(page).fill('Fammi una pagina per il mio ristorante');
		await page.getByRole('button', { name: 'Invia', exact: true }).click();
		const conferma = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
		await conferma.getByRole('button', { name: 'Crea e comincia' }).click();
		await expect(conferma).toBeHidden({ timeout: 150 });
		// la conversazione parte sotto l'immagine che sfuma: il lavoro è già in corso e la pagina è viva
		await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
			'aria-busy',
			'true',
			{
				timeout: 2000
			}
		);
		await expect(page.locator('.app__corpo[inert]')).toHaveCount(0);
		await expect(fantasmi(page)).toHaveCount(0, { timeout: 1500 });
	});
});

test.describe('con meno movimento', () => {
	test.use({ reducedMotion: 'reduce' });
	test('è una dissolvenza e basta: gli stessi 300 ms, solo l’opacità, nessuno spostamento', async ({
		page
	}) => {
		const imp = await apriImpostazioni(page);
		expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(
			true
		);
		await page.keyboard.press('Escape');
		await expect(imp).toBeHidden({ timeout: 150 });
		await expect(fantasmi(page)).toHaveCount(2, { timeout: 150 });
		const s = await sfumature(page);
		expect(s.map((a) => [a.durata, a.curva, a.proprieta.join()])).toEqual([
			[T_USCITA, 'linear', 'opacity'],
			[T_USCITA, 'linear', 'opacity']
		]);
		const spostata = await page
			.locator('[data-fantasma]:not(.velo)')
			.evaluate((e) => getComputedStyle(e).transform + getComputedStyle(e).translate);
		expect(spostata, 'nessuno spostamento').toMatch(/^none/);
		await expect(fantasmi(page)).toHaveCount(0, { timeout: 1000 });
	});
});

test.describe('con i colori forzati', () => {
	test.use({ forcedColors: 'active' });
	test('l’immagine ha il bordo della finestra e il velo del suo velo, come il sistema li dà', async ({
		page
	}) => {
		const imp = await apriImpostazioni(page);
		const aspetto = await aspettoDellaFinestra(page, 'dialog.impostazioni');
		// i colori forzati: un bordo pieno di CanvasText, senza ombre (le toglie il sistema)
		expect(aspetto.bordo).toMatch(/^1px solid/);
		await page.keyboard.press('Escape');
		await expect(imp).toBeHidden({ timeout: 150 });
		await expect(fantasmi(page)).toHaveCount(2, { timeout: 150 });
		const colori = await aspettoDellImmagine(page);
		expect(colori.bordo, 'il bordo dei colori forzati').toBe(aspetto.bordo);
		expect(colori.fondo).toBe(aspetto.fondo);
		expect(colori.testo).toBe(aspetto.testo);
		expect(colori.velo, 'il velo, come il sistema dà il suo').toBe(aspetto.velo);
		await expect(fantasmi(page)).toHaveCount(0, { timeout: 1000 });
	});
});

test.describe('al telefono, col tocco', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	test('Impostazioni a tutto schermo: il tocco su «Chiudi» le chiude e l’immagine sfuma su tutto lo schermo', async ({
		page
	}) => {
		await page.goto('/');
		await expect(campo(page)).toBeVisible();
		// al telefono la barra della finestra non ha il comando: si aprono con la scorciatoia, si chiudono col dito
		await campo(page).focus();
		await page.keyboard.press('Control+,');
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(imp).toBeVisible();
		await ferma(page);
		const prima = await rettangolo(page, 'dialog.impostazioni');
		expect(prima.width).toBe(390);
		await page.getByRole('button', { name: 'Chiudi le impostazioni' }).tap();
		await expect(imp).toBeHidden({ timeout: 150 });
		await expect(fantasmi(page)).toHaveCount(2, { timeout: 150 });
		const dopo = await rettangolo(page, '[data-fantasma]:not(.velo)');
		for (const k of ['x', 'y', 'width', 'height'] as const)
			expect(dopo[k], `${k} dell'immagine`).toBeCloseTo(prima[k], 0);
		expect(
			(await sfumature(page)).every(
				(a) => a.durata === T_USCITA && a.proprieta.join() === 'opacity'
			)
		).toBe(true);
		await expect(fantasmi(page)).toHaveCount(0, { timeout: 1000 });
	});
});
