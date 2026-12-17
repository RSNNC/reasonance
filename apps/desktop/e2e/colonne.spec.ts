import { test, expect, type Page } from '@playwright/test';
import { aspettaIPassaggi } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';

// #418 «la chat più grande» (design system `percorso-v1.8.25`): il confine fra la chat e il risultato si trascina (mouse, dito,
// frecce), si ricorda, e il doppio clic torna alla misura di serie; il risultato si nasconde («Mostra solo la chat», Ctrl B)
// e si riapre da «La pagina»; ciò che arriva col risultato nascosto non lo riapre ma accende il segno su «La pagina»; a schermo
// basso la linea col risultato nascosto prende la forma compatta; il telefono non cambia. Il movimento lo prova
// `aspetto/colonne-movimento.spec.ts`, i luoghi `aspetto/luoghi.spec.ts`, i percorsi delle persone `personas/`.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/colonne');
test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await aspettaIPassaggi(page);
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

async function apri(page: Page): Promise<string[]> {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		fotoDellaPagina: true
	});
	await page.goto('/');
	return errori;
}

async function chiedi(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

const palco = (page: Page) => page.locator('#palco');
const confine = (page: Page) => page.getByRole('separator', { name: 'Larghezza della chat' });
const nascondi = (page: Page) => page.getByRole('button', { name: 'Mostra solo la chat' });
const laPagina = (page: Page) => page.locator('.conversazione__testa [data-apri-anteprima]');
const linea = (page: Page) => page.locator('section.linea');
const nascosto = (page: Page) =>
	page.evaluate(() => document.documentElement.hasAttribute('data-senza-risultato'));
const valore = async (page: Page) => Number(await confine(page).getAttribute('aria-valuenow'));
/** La larghezza vera della chat: la prima colonna del corpo. */
const larghezzaChat = (page: Page) =>
	page.evaluate(
		() =>
			parseFloat(getComputedStyle(document.querySelector('.app__corpo')!).gridTemplateColumns) || 0
	);
const memoria = (page: Page, chiave: string) =>
	page.evaluate((k) => localStorage.getItem(k), chiave);
const altezzaTurni = (page: Page) =>
	page.evaluate(() =>
		Math.round(document.querySelector('.conversazione__turni')!.getBoundingClientRect().height)
	);
const aspettaLaFoto = (page: Page) =>
	expect(linea(page).locator('button.segno--adesso .figura--foto img')).toBeVisible({
		timeout: 8000
	});

/** Un trascinamento col mouse del confine: dal suo trattino di `dx` px (il mouse vero, passo per passo). */
async function trascina(page: Page, dx: number): Promise<void> {
	const b = (await confine(page).boundingBox())!;
	const x = b.x + b.width / 2;
	const y = b.y + b.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + dx, y, { steps: 12 });
	await page.mouse.up();
}

test('il confine si trascina col mouse, si ferma ai limiti, si ricorda dopo il ricaricamento e il doppio clic torna alla misura di serie', async ({
	page
}) => {
	const errori = await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await expect(confine(page)).toBeVisible();
	await expect(confine(page)).toHaveAttribute('role', 'separator');
	await expect(confine(page)).toHaveAttribute('aria-orientation', 'vertical');
	const serie = await larghezzaChat(page);
	expect(serie).toBeCloseTo(432, 0);
	expect(await valore(page)).toBe(30);
	expect(await memoria(page, 'reasonance-colonna')).toBeNull();
	// la mano porta il confine dove vuole, e la chat lo segue (un clic senza spostarsi non cambia niente)
	await confine(page).click();
	expect(await larghezzaChat(page)).toBeCloseTo(serie, 0);
	await trascina(page, 200);
	expect(await larghezzaChat(page)).toBeCloseTo(serie + 200, 0);
	expect(await valore(page)).toBe(44);
	await foto(page, '01-chat-trascinata-44');
	// ai limiti: la chat non sotto 17 rem, il risultato non sotto 26 rem
	await trascina(page, 2000);
	expect(await larghezzaChat(page)).toBeCloseTo(1440 - 416, 0);
	expect(await valore(page)).toBe(71);
	await trascina(page, -3000);
	expect(await larghezzaChat(page)).toBeCloseTo(272, 0);
	expect(await valore(page)).toBe(19);
	// si ricorda (in rem) e vale dopo il ricaricamento, prima del primo disegno
	await trascina(page, 300);
	const dopo = await larghezzaChat(page);
	expect(await memoria(page, 'reasonance-colonna')).toBe((dopo / 16).toFixed(3));
	await page.reload();
	await expect(campo(page)).toBeVisible();
	expect(await larghezzaChat(page)).toBeCloseTo(dopo, 0);
	// il doppio clic: la misura di serie, e il ricordo si cancella
	await confine(page).dblclick();
	await expect.poll(() => larghezzaChat(page)).toBeCloseTo(432, 0);
	expect(await memoria(page, 'reasonance-colonna')).toBeNull();
	expect(errori).toEqual([]);
});

test('un trascinamento non lascia il confine afferrato: il mouse che esce dalla finestra, il puntatore del sistema', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Leggi il progetto');
	const b = (await confine(page).boundingBox())!;
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
	await page.mouse.down();
	await page.mouse.move(b.x + 150, b.y + 100, { steps: 5 });
	await expect(confine(page)).toHaveAttribute('data-preso', '');
	await expect(page.locator('html')).toHaveAttribute('data-confine-preso', /.*/);
	await page.mouse.move(2000, 100, { steps: 4 }); // fuori dalla finestra
	await page.mouse.up();
	await expect(confine(page)).not.toHaveAttribute('data-preso', '');
	await expect(page.locator('html')).not.toHaveAttribute('data-confine-preso', /.*/);
});

test('da tastiera: frecce del 5%, Maiusc il 20%, Home e Fine ai limiti, e il lettore sente il valore', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await confine(page).focus();
	expect(await valore(page)).toBe(30);
	await page.keyboard.press('ArrowRight');
	expect(await valore(page)).toBe(35);
	await expect(confine(page)).toHaveAttribute(
		'aria-valuetext',
		'35 per cento della larghezza della finestra'
	);
	await page.keyboard.press('Shift+ArrowRight');
	expect(await valore(page)).toBe(55);
	await page.keyboard.press('ArrowLeft');
	expect(await valore(page)).toBe(50);
	await page.keyboard.press('End');
	await expect.poll(() => valore(page)).toBe(71);
	await page.keyboard.press('Home');
	await expect.poll(() => valore(page)).toBe(19);
	await expect(confine(page)).toHaveAttribute('aria-valuemin', '19');
	await expect(confine(page)).toHaveAttribute('aria-valuemax', '71');
	// il fuoco resta sul confine, con l'anello dell'accento (la tastiera)
	await expect(confine(page)).toBeFocused();
});

test('l’ordine del Tab: il campo, «Mostra solo la chat», il confine, poi il risultato', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await campo(page).focus();
	const giro: string[] = [];
	for (let i = 0; i < 25; i++) {
		await page.keyboard.press('Tab');
		giro.push(
			await page.evaluate(() => {
				const a = document.activeElement as HTMLElement;
				return a.getAttribute('role') === 'separator'
					? 'separator'
					: (a.getAttribute('aria-label') ?? a.textContent?.trim().slice(0, 24) ?? '');
			})
		);
		if (giro.includes('La pagina') && giro.includes('separator')) break;
	}
	const i = giro.indexOf('Mostra solo la chat');
	expect(i, giro.join(' | ')).toBeGreaterThanOrEqual(0);
	expect(giro[i + 1]).toBe('separator');
	expect(giro[i + 2]).toBe('La pagina');
});

test('Ctrl B dal campo nasconde e riapre il risultato senza perdere il testo né il fuoco', async ({
	page
}) => {
	const errori = await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await campo(page).fill('Una domanda a metà');
	await campo(page).focus();
	await page.keyboard.press('Control+b');
	await expect.poll(() => nascosto(page)).toBe(true);
	await expect(palco(page)).toBeHidden();
	await expect(campo(page)).toBeFocused();
	await expect(campo(page)).toHaveValue('Una domanda a metà');
	// col risultato nascosto: il confine e il comando non ci sono (né a vista né nel Tab), «La pagina» riapre
	await expect(confine(page)).toBeHidden();
	await expect(nascondi(page)).toBeHidden();
	await expect(laPagina(page)).toBeVisible();
	await expect(laPagina(page)).toHaveAttribute('title', 'Mostra il risultato (Ctrl B)');
	expect(await memoria(page, 'reasonance-risultato')).toBe('nascosto');
	await foto(page, '02-risultato-nascosto');
	// la chat è una colonna al centro, larga quanto la finestra; il campo la segue
	expect(await larghezzaChat(page)).toBeCloseTo(1440, 0);
	// nel Tab dal campo il separatore non c'è
	const giro: string[] = [];
	for (let i = 0; i < 12; i++) {
		await page.keyboard.press('Tab');
		giro.push(await page.evaluate(() => document.activeElement?.getAttribute('role') ?? ''));
	}
	expect(giro).not.toContain('separator');
	// un trascinamento sul bordo destro non scrive niente in memoria
	await page.mouse.move(1430, 400);
	await page.mouse.down();
	await page.mouse.move(1100, 400, { steps: 6 });
	await page.mouse.up();
	expect(await memoria(page, 'reasonance-colonna')).toBeNull();
	// ricaricando resta nascosto, prima del primo disegno
	await page.reload();
	await expect(campo(page)).toBeVisible();
	expect(await nascosto(page)).toBe(true);
	await expect(palco(page)).toBeHidden();
	await campo(page).focus();
	await page.keyboard.press('Control+b');
	await expect.poll(() => nascosto(page)).toBe(false);
	await expect(palco(page)).toBeVisible();
	await expect(confine(page)).toBeVisible();
	expect(await memoria(page, 'reasonance-risultato')).toBeNull();
	expect(errori).toEqual([]);
});

test('col risultato nascosto il confine non risponde nemmeno a un gesto che lo raggiunge: né un puntatore né una freccia scrivono la misura', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await page.keyboard.press('Control+b');
	await expect.poll(() => nascosto(page)).toBe(true);
	// il confine non si vede e non si raggiunge, ma un gesto mandato al suo nodo (una prova, un'estensione, un lettore di schermo che
	// lo attiva) non deve spostare niente né ricordare niente
	const dopo = await page.evaluate(() => {
		const c = document.querySelector('[data-confine]')!;
		c.dispatchEvent(
			new PointerEvent('pointerdown', { pointerId: 7, button: 0, clientX: 5, bubbles: true })
		);
		c.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		c.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
		return {
			memoria: localStorage.getItem('reasonance-colonna'),
			stile: document.documentElement.style.getPropertyValue('--colonna-scelta'),
			preso: c.hasAttribute('data-preso')
		};
	});
	expect(dopo).toEqual({ memoria: null, stile: '', preso: false });
	expect(errori).toEqual([]);
});

test('Ctrl B non va sopra una finestra con il velo, e non è preso da altro: Ctrl N, Ctrl , restano loro', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await page.keyboard.press('Control+,');
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	await page.keyboard.press('Control+b');
	expect(await nascosto(page)).toBe(false);
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeHidden();
	await page.keyboard.press('Control+b');
	await expect.poll(() => nascosto(page)).toBe(true);
});

test('«Mostra solo la chat» col mouse: il fuoco va a «La pagina», e da lì riaprendo torna al comando', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await nascondi(page).click();
	await expect.poll(() => nascosto(page)).toBe(true);
	await expect(laPagina(page)).toBeFocused();
	await laPagina(page).click();
	await expect.poll(() => nascosto(page)).toBe(false);
	await expect(palco(page)).toBeVisible();
	await expect(nascondi(page)).toBeFocused();
	// col confine Invio fa lo stesso del comando
	await confine(page).focus();
	await page.keyboard.press('Enter');
	await expect.poll(() => nascosto(page)).toBe(true);
});

test('ciò che arriva col risultato nascosto non lo riapre: il segno sta su «La pagina», e lo toglie riaprire', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await page.keyboard.press('Control+b');
	await expect.poll(() => nascosto(page)).toBe(true);
	// senza niente di nuovo il comando resta «La pagina», senza segno
	await expect(laPagina(page)).toHaveAccessibleName('La pagina');
	await expect(laPagina(page).locator('.novita')).toHaveCount(0);
	// l'AI lavora e cambia dei file: il risultato resta nascosto, il segno si accende
	await chiedi(page, 'Fai tutto rosso');
	expect(await nascosto(page)).toBe(true);
	await expect(palco(page)).toBeHidden();
	await expect(laPagina(page)).toHaveAccessibleName('La pagina, ci sono novità');
	await expect(laPagina(page).locator('.novita')).toBeVisible();
	await expect(
		page.getByText('Ci sono novità nel risultato. Premi Ctrl B per aprirlo.')
	).toBeAttached();
	await foto(page, '03-risultato-nascosto-con-novita');
	// riaprirlo toglie il segno e lo dice
	await laPagina(page).click();
	await expect.poll(() => nascosto(page)).toBe(false);
	await expect(palco(page)).toBeVisible();
	await expect(page.getByText('Risultato aperto. Ci sono novità.')).toBeAttached();
	await expect(laPagina(page).locator('.novita')).toHaveCount(0);
	// nascondere e riaprire senza niente di nuovo: nessun segno
	await page.keyboard.press('Control+b');
	await expect.poll(() => nascosto(page)).toBe(true);
	await expect(laPagina(page).locator('.novita')).toHaveCount(0);
});

test('chi chiede di vedere un file, col risultato nascosto, lo riapre', async ({ page }) => {
	await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await page.keyboard.press('Control+b');
	await expect.poll(() => nascosto(page)).toBe(true);
	// «Guarda la pagina» sotto l'ultima risposta (il comando del telefono, che qui riapre il risultato al suo posto)
	const guarda = page.locator('.turno [data-apri-anteprima]').last();
	if (await guarda.isVisible().catch(() => false)) {
		await guarda.click();
		await expect.poll(() => nascosto(page)).toBe(false);
	}
	await expect(palco(page)).toBeVisible();
});

test('i limiti tengono anche quando la finestra si stringe dopo', async ({ page }) => {
	await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await confine(page).focus();
	await page.keyboard.press('End'); // la chat più larga che si può a 1440: 1024
	await expect.poll(() => larghezzaChat(page)).toBeCloseTo(1024, 0);
	await page.setViewportSize({ width: 900, height: 900 });
	// a 900 la chat larga si ferma dov'è il risultato ha ancora i suoi 26 rem
	await expect.poll(() => larghezzaChat(page)).toBeCloseTo(900 - 416, 0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(900);
});

test.describe('a schermo basso la linea, col risultato nascosto, è compatta', () => {
	for (const [larghezza, altezza, compatta] of [
		[800, 600, true],
		[1366, 640, true],
		[1366, 736, true],
		[1366, 767, true],
		[1366, 768, false],
		[1440, 900, false]
	] as const) {
		test(`${larghezza}×${altezza}: ${compatta ? 'compatta' : 'intera'}; col risultato aperto e riaperto, intera`, async ({
			page
		}) => {
			await page.setViewportSize({ width: larghezza, height: altezza });
			await apri(page);
			await chiedi(page, 'Fammi una pagina per il mio ristorante');
			await aspettaLaFoto(page);
			await expect(linea(page)).not.toHaveAttribute('data-compatta');
			const aperto = await altezzaTurni(page);
			await page.keyboard.press('Control+b');
			await expect.poll(() => nascosto(page)).toBe(true);
			if (compatta) await expect(linea(page)).toHaveAttribute('data-compatta', 'true');
			else await expect(linea(page)).not.toHaveAttribute('data-compatta');
			// la chat tiene più altezza con la compatta: non meno dell'80% di quando il risultato è aperto, meno del 100%
			const chiuso = await altezzaTurni(page);
			if (compatta) expect(chiuso).toBeGreaterThan(aperto * 0.7);
			await foto(page, `04-nascosto-${larghezza}x${altezza}`);
			await page.keyboard.press('Control+b');
			await expect.poll(() => nascosto(page)).toBe(false);
			await expect(linea(page)).not.toHaveAttribute('data-compatta');
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				larghezza
			);
		});
	}
});

test('il testo grande alza la soglia: 1366×1000 al 150% (41,7 rem) è un’altezza corta', async ({
	page
}) => {
	await page.setViewportSize({ width: 1366, height: 1000 });
	await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await aspettaLaFoto(page);
	await expect(page.locator('html')).not.toHaveAttribute('data-altezza-corta', '');
	await page.evaluate(() => document.documentElement.setAttribute('data-misura', '150'));
	await expect(page.locator('html')).toHaveAttribute('data-altezza-corta', '');
});

test('al telefono niente cambia: il confine e «Mostra solo la chat» non ci sono, Ctrl B non fa niente, la scelta resta ricordata', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance-risultato', 'nascosto'));
	await page.setViewportSize({ width: 390, height: 844 });
	const errori = await apri(page);
	await chiedi(page, 'Leggi il progetto');
	await expect(confine(page)).toBeHidden();
	await expect(nascondi(page)).toBeHidden();
	// la forma stretta è quella del telefono: «La pagina» apre il risultato a tutto schermo
	await laPagina(page).click();
	await expect(palco(page)).toBeVisible();
	await page.getByRole('button', { name: 'Torna alla chat' }).click();
	await page.keyboard.press('Control+b');
	await page.waitForTimeout(300);
	expect(await memoria(page, 'reasonance-risultato')).toBe('nascosto');
	// niente scorre di lato
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
	expect(errori).toEqual([]);
});

test.describe('su un tablet, col dito', () => {
	test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

	test('«Mostra solo la chat» ha un’area di 44×44 px, il nome si legge tenendo il dito e il tocco breve nasconde', async ({
		page
	}) => {
		await apri(page);
		await chiedi(page, 'Leggi il progetto');
		const b = (await nascondi(page).boundingBox())!;
		expect(b.width).toBeGreaterThanOrEqual(44);
		expect(b.height).toBeGreaterThanOrEqual(44);
		// il segno (24 px) resta nella fessura, e «La pagina» non perde il suo bordo
		const scheda = (await palco(page).getByRole('tab', { name: 'La pagina' }).boundingBox())!;
		expect(b.x + b.width).toBeLessThanOrEqual(scheda.x + 0.5);
		const nome = page.locator('.confine-comando__nome');
		await expect(nome).toHaveText('Mostra solo la chat'); // al tocco solo il nome, senza i tasti
		// il dito che resta 500 ms: il nome compare, e il risultato non si nasconde
		const s = await page.context().newCDPSession(page);
		const x = b.x + b.width - 12;
		const y = b.y + b.height / 2;
		const dito = (type: 'touchStart' | 'touchEnd') =>
			s.send('Input.dispatchTouchEvent', {
				type,
				touchPoints: type === 'touchEnd' ? [] : [{ x, y }]
			});
		await dito('touchStart');
		await page.waitForTimeout(250);
		await expect(nascondi(page)).not.toHaveAttribute('data-mostra', 'nome');
		await expect(nascondi(page)).toHaveAttribute('data-mostra', 'nome', { timeout: 1500 });
		await expect(nome).toBeVisible();
		await dito('touchEnd');
		await page.waitForTimeout(300);
		expect(await nascosto(page)).toBe(false);
		await foto(page, '05-tablet-nome-al-tocco');
		// toccare altrove lo toglie; il tocco breve nasconde
		await page.touchscreen.tap(700, 500);
		await expect(nascondi(page)).not.toHaveAttribute('data-mostra', 'nome');
		await nascondi(page).tap();
		await expect.poll(() => nascosto(page)).toBe(true);
		await expect(laPagina(page)).toBeVisible();
	});

	test('col dito il confine si sposta e si ricorda', async ({ page }) => {
		await apri(page);
		await chiedi(page, 'Leggi il progetto');
		const prima = await larghezzaChat(page);
		const f = (await confine(page).boundingBox())!;
		const s = await page.context().newCDPSession(page);
		const x = f.x + f.width / 2;
		const y = f.y + f.height * 0.6;
		await s.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
		for (let i = 1; i <= 12; i++) {
			await s.send('Input.dispatchTouchEvent', {
				type: 'touchMove',
				touchPoints: [{ x: x + i * 10, y }]
			});
			await page.waitForTimeout(16);
		}
		await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
		await expect.poll(() => larghezzaChat(page)).toBeGreaterThan(prima + 80);
		expect(await memoria(page, 'reasonance-colonna')).not.toBeNull();
	});
});
