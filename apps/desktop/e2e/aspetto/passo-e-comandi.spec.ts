import { test, expect, type Page } from '@playwright/test';
import { campo, log } from '../aiuti';
import { computer } from '../personas/computer';

/**
 * Il passo in corso e i comandi discreti (revisione estetica del 07/12/2026, b9 e b11 → `percorso-v1.8.11`, B7 del porto).
 *
 * b11, in pausa: la frase e il tempo scorrono insieme, in linea, e la frase finisce col punto (CONTENUTI C14: «In pausa:
 * Claude continua a lavorare, il testo ti aspetta.»). Prima il tempo («46 s») stava solo su una riga sua, sotto una frase senza
 * il punto; ora sta dopo l'ultima parola, sulla stessa riga.
 *
 * b9, comando discreto che va a capo: «Che cosa ha fatto» (un comando solo testo, con il suo riempimento di 9 px) che a una
 * larghezza stretta apre la riga partiva 9 px più a destra del testo («Fatto» a 80, il comando a 89). Ora il testo del comando
 * parte dove parte la colonna; nella riga lo spazio fra il testo e il comando non cambia.
 *
 * `E2E_PORTA=<porta> pnpm exec playwright test aspetto/passo-e-comandi --workers=1`
 */

/** Dove cade, a sinistra e in alto, il testo vero di un elemento (non il suo riquadro: un comando discreto ha il riempimento). */
const posizioneTesto = (page: Page, selettore: string) =>
	page.evaluate((sel) => {
		const el = document.querySelector(sel)!;
		const r = document.createRange();
		r.selectNodeContents(el);
		const righe = [...r.getClientRects()].filter((q) => q.width > 0);
		const prima = righe[0]!;
		const ultima = righe[righe.length - 1]!;
		return {
			sinistra: Math.round(prima.left * 10) / 10,
			destra: Math.round(ultima.right * 10) / 10,
			alto: Math.round(prima.top * 10) / 10,
			ultimaAlto: Math.round(ultima.top * 10) / 10,
			righe: new Set(righe.map((q) => Math.round(q.top))).size
		};
	}, selettore);

async function inLavoro(page: Page) {
	// il computer finto con le righe lente: con l'adattatore di prova il turno finiva in un secondo, e a macchina carica «Pausa»
	// arrivava a turno finito (visto il 18/12/2026, come in `arrivo.spec.ts`)
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 2500 });
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await campo(page).fill('mettimi in pausa');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(page.getByRole('button', { name: 'Pausa', exact: true })).toBeVisible();
}

const MISURE_PAUSA = [
	{ nome: '1440×900', width: 1440, height: 900, tocco: false },
	{ nome: '800×600', width: 800, height: 600, tocco: false },
	{ nome: '390×844 al telefono', width: 390, height: 844, tocco: true }
] as const;

for (const v of MISURE_PAUSA)
	test.describe(`in pausa, ${v.nome}`, () => {
		test.use({
			viewport: { width: v.width, height: v.height },
			hasTouch: v.tocco,
			isMobile: v.tocco
		});

		test('la frase finisce col punto e il tempo sta sulla stessa riga dell’ultima parola (b11)', async ({
			page
		}) => {
			await inLavoro(page);
			const pausa = page.getByRole('button', { name: 'Pausa', exact: true });
			await (v.tocco ? pausa.tap() : pausa.click());
			await expect(page.getByRole('button', { name: 'Riprendi', exact: true })).toHaveAttribute(
				'aria-pressed',
				'true'
			);
			const testo = page.locator('.passo__frase [data-testo]');
			await expect(testo).toHaveText(/^In pausa: .+ continua a lavorare, il testo ti aspetta\.$/);
			// il testo e il tempo sono nello stesso paragrafo, in linea (non due scatole in una riga flex)
			const forma = await page.evaluate(() => {
				const frase = document.querySelector('.passo__frase')!;
				const t = frase.querySelector('[data-testo]')!;
				const tempo = frase.querySelector('.passo__tempo')!;
				return {
					display: getComputedStyle(frase).display,
					testoDisplay: getComputedStyle(t).display,
					testoPosizione: getComputedStyle(t).position,
					figli: [...frase.childNodes].map((n) =>
						n.nodeType === 3 ? JSON.stringify(n.textContent) : (n as Element).className || 'testo'
					),
					tempoTop: Math.round(tempo.getBoundingClientRect().top * 10) / 10
				};
			});
			expect(forma.display, 'la frase non è una riga flex').not.toBe('flex');
			expect(forma.testoDisplay).toBe('inline');
			expect(forma.testoPosizione, '`position: relative`, per spostarlo con `top`').toBe(
				'relative'
			);
			// uno spazio fra il testo e il tempo: il tempo non si attacca all'ultima parola
			expect(forma.figli.slice(0, 3)).toEqual(['testo', JSON.stringify(' '), 'passo__tempo']);
			const t = await posizioneTesto(page, '.passo__frase [data-testo]');
			expect(
				forma.tempoTop,
				`il tempo sta sulla riga dell’ultima parola (${t.ultimaAlto}), non su una riga sua`
			).toBeCloseTo(t.ultimaAlto, 0);
			// e a destra di quell'ultima parola, con uno spazio in mezzo
			const tempoRect = await page.locator('.passo__tempo').boundingBox();
			expect(tempoRect!.x).toBeGreaterThan(t.destra);
			// «Riprendi»: la frase torna quella del lavoro, senza «In pausa»
			await page.getByRole('button', { name: 'Riprendi', exact: true }).click();
			await expect(page.locator('.passo__frase [data-testo]')).not.toContainText('In pausa');
		});
	});

// b9: il comando discreto che va a capo parte dalla colonna, non 9 px più a destra
async function conEsito(page: Page) {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await campo(page).fill('fammi una pagina');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(page.locator('.turno__esito .fatto')).toBeVisible();
	// il passo sfuma al suo posto e l'esito prende il suo (secondo sguardo, N2): le misure si prendono a cose posate
	await expect(page.locator('li.turno[data-passo-in-uscita], [data-arriva]')).toHaveCount(0);
}

test.describe('il comando discreto dell’esito (b9)', () => {
	test('a capo parte dove parte la colonna: «Che cosa ha fatto» a 800×600', async ({ page }) => {
		await page.setViewportSize({ width: 800, height: 600 });
		await conEsito(page);
		// a 800×600 il comando va a capo sotto «Fatto» (lo vide il giudice): se non va a capo, la prova non guarda niente
		let aCapo = false;
		for (const larghezza of [800, 700, 600, 500, 420]) {
			await page.setViewportSize({ width: larghezza, height: 600 });
			const fatto = await posizioneTesto(page, '.turno__esito .fatto');
			const comando = await posizioneTesto(page, '.turno__esito .comando--discreto');
			if (comando.alto > fatto.alto + 4) {
				aCapo = true;
				expect(
					comando.sinistra,
					`a ${larghezza} px il testo di «Che cosa ha fatto» parte dove parte «Fatto» (${fatto.sinistra})`
				).toBeCloseTo(fatto.sinistra, 0);
			}
		}
		expect(
			aCapo,
			'a nessuna di queste larghezze il comando va a capo: la prova non guarda niente'
		).toBe(true);
	});

	test('nella riga lo spazio fra il testo e il comando resta quello di prima (21 px)', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await conEsito(page);
		const dopoFatto = await page.evaluate(() => {
			const esito = document.querySelector('.turno__esito')!;
			const tempo = [...esito.children].find((e) =>
				e.matches('span:not(.fatto):not(.turno__azioni)')
			)!;
			const r = document.createRange();
			r.selectNodeContents(tempo);
			const fine = [...r.getClientRects()].at(-1)!.right;
			const c = document.createRange();
			c.selectNodeContents(esito.querySelector('.comando--discreto')!);
			return { fine, inizio: c.getClientRects()[0]!.left };
		});
		expect(Math.round((dopoFatto.inizio - dopoFatto.fine) * 10) / 10).toBeCloseTo(21, 0);
	});
});
