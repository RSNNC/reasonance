import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chiamate, computer, type Computer } from './personas/computer';
import {
	avvisiNonCopronoLaDomanda,
	campo,
	conversazione,
	erroriDellaPagina
} from './personas/percorsi';

// #353: «Torna a prima di questa risposta». Prima di ogni turno il lato Rust fotografa i file del progetto; sotto la
// risposta che li ha cambiati c'è il pulsante; la conferma dice che cosa cambia e che cosa non torna; dopo, l'avviso
// offre «Annulla», e al messaggio dopo l'AI lo sa. Qui il lato Rust lo recita il computer finto (i file del progetto
// finti); il ripristino vero sui file veri lo provano `ripristino.rs` e la prova dell'app vera.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/353');
const CARTELLA = '/home/persona/progetti/pagina-per-il-mio-ristorante';
test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

async function apri(page: Page, c: Partial<Computer> = {}): Promise<string[]> {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60, ...c });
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

/** I file del progetto finto, come li vede il lato Rust finto. */
const fileDelProgetto = (page: Page) =>
	page.evaluate(
		(dir) =>
			(
				JSON.parse(localStorage.getItem('finto.file') ?? '{}') as Record<
					string,
					Record<string, string>
				>
			)[dir] ?? {},
		CARTELLA
	);

const risposte = (page: Page) => conversazione(page).locator('li.turno[data-risposta]');
const torna = (page: Page, n: number) =>
	risposte(page).nth(n).getByRole('button', { name: 'Torna a prima di questa risposta' });
/** «Torna a prima» sta nel margine del turno, in vista al passaggio: la persona ci passa sopra e lo tocca. */
async function premiTorna(page: Page, n: number): Promise<void> {
	await risposte(page).nth(n).hover();
	await torna(page, n).click();
}
/** La conferma del ritorno sta nella scheda del punto della linea (porting, passo 3). */
const conferma = (page: Page) => page.locator('#scheda[data-aperta]');
const si = { name: /^Sì, torna alle \d\d:\d\d$/ };

test('la risposta che rovina la pagina: si torna a prima, si annulla, e l’AI lo sa', async ({
	page
}) => {
	const errori = await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	// la prima risposta ha creato index.html: ha il suo pulsante
	await expect(torna(page, 0)).toBeVisible();
	// la stessa pagina di nuovo non cambia niente: nessun pulsante
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await expect(risposte(page)).toHaveCount(2);
	await expect(torna(page, 1)).toHaveCount(0);

	await chiedi(page, 'Fai tutto rosso');
	await expect(
		conversazione(page).getByText('Fatto: adesso la pagina è tutta rossa.')
	).toBeVisible();
	expect(Object.keys(await fileDelProgetto(page)).sort()).toEqual(['index.html', 'stile.css']);
	await expect(torna(page, 2)).toBeVisible();
	await foto(page, '01-pulsante');

	// la conferma: che cosa cambia, che cosa non torna, e che si annulla
	await premiTorna(page, 2);
	const f = conferma(page);
	await expect(f).toBeVisible();
	await expect(f.getByText('1 file torna come prima: index.html.')).toBeVisible();
	await expect(f.getByText('1 file nuovo si toglie: stile.css.')).toBeVisible();
	await expect(
		f.getByText(/Ciò che Claude ha fatto fuori dalla cartella[\s\S]*non torna indietro/)
	).toBeVisible();
	await expect(f.getByText(/Potrai annullare il\s+ritorno/)).toBeVisible();
	await expect(f.getByText(/risposte? successiv/)).toHaveCount(0);
	await expect(f.getByRole('button', si)).toBeFocused();
	await expectNoPageA11yViolations(page);
	await foto(page, '02-conferma');

	await f.getByRole('button', si).click();
	await expect(f).toBeHidden();
	expect(await fileDelProgetto(page)).toEqual({
		'index.html': '<!doctype html><h1>Trattoria da Marta</h1>\n<p>Il menù del giorno.</p>\n'
	});
	// il ritorno è una riga in fondo alla conversazione (percorso, P6), non un avviso sopra il lavoro: l'ora in cui è successo,
	// «Annulla il ritorno» col fuoco, nessun avviso
	const riga = conversazione(page).locator('li.evento-riga[data-ritorno-di]');
	await expect(riga).toHaveCount(1);
	await expect(riga).toContainText(/Sei tornato a com'era alle \d\d:\d\d\./);
	await expect(riga.locator('time.ora')).toHaveText(/^\d\d:\d\d$/);
	await expect(riga.getByRole('button', { name: 'Annulla il ritorno' })).toBeFocused();
	await expect(page.locator('.avviso')).toHaveCount(0);
	// è l'ultima cosa della conversazione, dopo l'ultimo turno
	expect(
		await conversazione(page).locator('> li').last().getAttribute('data-ritorno-di')
	).not.toBeNull();
	await avvisiNonCopronoLaDomanda(page);
	await foto(page, '03-tornato');

	// tornati a prima, la risposta non porta più il pulsante (#381)
	await expect(torna(page, 2)).toHaveCount(0);

	// «Annulla il ritorno» agisce subito (P7): niente finestra col velo, la stessa riga lo dice, i file come dopo la risposta
	await riga.getByRole('button', { name: 'Annulla il ritorno' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(riga).toHaveCount(1);
	await expect(riga).toContainText(
		/Ritorno annullato alle \d\d:\d\d: i file sono di nuovo come prima\./
	);
	await expect(riga.getByRole('button')).toHaveCount(0);
	await expect(page.locator('.avviso')).toHaveCount(0);
	await expect(campo(page)).toBeFocused();
	await expect(torna(page, 2)).toBeVisible();
	expect(Object.keys(await fileDelProgetto(page)).sort()).toEqual(['index.html', 'stile.css']);
	expect((await fileDelProgetto(page))['index.html']).toContain('TRATTORIA');

	// dalla prima risposta: tornano anche i file della risposta dopo, e lo dice
	await premiTorna(page, 0);
	await expect(f.getByText('2 file nuovi si tolgono: index.html, stile.css.')).toBeVisible();
	await expect(
		f.getByText('Tornano indietro anche i file cambiati dalla risposta successiva.')
	).toBeVisible();
	await f.getByRole('button', { name: 'Lascia stare' }).click();
	await expect(f.getByRole('button', { name: 'Torna qui' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(f).toBeHidden();
	expect(Object.keys(await fileDelProgetto(page)).sort()).toEqual(['index.html', 'stile.css']);

	// si torna davvero, poi si scrive: l'AI riceve la nota (in inglese), la persona vede solo il suo messaggio
	await premiTorna(page, 2);
	await f.getByRole('button', si).click();
	await expect(f).toBeHidden();
	await expect.poll(async () => Object.keys(await fileDelProgetto(page))).toEqual(['index.html']);
	await chiedi(page, 'Grazie, va bene così');
	const mandato = String((await chiamate(page, 'agent_send')).at(-1)?.args?.text);
	expect(mandato).toContain('[Note from Reasonance, not written by the user');
	expect(mandato).toContain('before your reply to "Fai tutto rosso"');
	expect(mandato.endsWith('Grazie, va bene così')).toBe(true);
	await expect(conversazione(page).locator('.turno__domanda').last()).toHaveText(
		'Grazie, va bene così'
	);
	// e solo una volta
	await chiedi(page, 'Ancora una cosa');
	expect(String((await chiamate(page, 'agent_send')).at(-1)?.args?.text)).not.toContain(
		'Note from Reasonance'
	);

	// riaperta l'app, la chat ricorda i ritorni: quello annullato lo dice, quello in corso offre «Annulla il ritorno» (#381)
	await page.reload();
	await expect(risposte(page).nth(2)).toBeVisible();
	const righe = conversazione(page).locator('li.evento-riga[data-ritorno-di]');
	await expect(righe).toHaveCount(2);
	await expect(righe.nth(0)).toContainText('Ritorno annullato alle');
	await expect(righe.nth(1)).toContainText("Sei tornato a com'era alle");
	await expect(righe.nth(1).getByRole('button', { name: 'Annulla il ritorno' })).toBeVisible();
	await expect(torna(page, 0)).toBeVisible();
	expect(errori, 'errori della pagina').toEqual([]);
});

test('mentre l’AI lavora, nessuna risposta si può riportare indietro', async ({ page }) => {
	await apri(page, { ritmo: 400 });
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await expect(torna(page, 0)).toBeVisible();
	await campo(page).fill('Fai tutto rosso');
	await campo(page).press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(
		conversazione(page).getByRole('button', { name: 'Torna a prima di questa risposta' })
	).toHaveCount(0);
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(torna(page, 0)).toBeVisible();
});

test('una cartella troppo grande non ha il punto: lo dice il turno, una volta, e il pulsante non c’è', async ({
	page
}) => {
	await apri(page, { ripristino: 'troppo-grande' });
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	// D15: la riga nel turno al primo invio, non un avviso che se ne va
	const frase =
		'Questa cartella è troppo grande per tornare indietro. Claude lavora lo stesso, ma questa volta non potrai tornare a prima.';
	await expect(risposte(page).nth(0).getByText(frase)).toBeVisible();
	await expect(page.locator('.avviso')).toHaveCount(0);
	await expect(torna(page, 0)).toHaveCount(0);
	await foto(page, '04-troppo-grande');
	await chiedi(page, 'Fai tutto rosso');
	await expect(conversazione(page).getByText(frase)).toHaveCount(1);
	await expect(torna(page, 1)).toHaveCount(0);
	// la scheda del punto dice il motivo vero, in una frase sua dopo l'elenco dei file (P14)
	const punto = page.locator('.segno[data-punto]').first();
	await punto.focus();
	const scheda = page.locator('#scheda[data-aperta]');
	await expect(scheda).toContainText(
		'Questa volta la cartella era troppo grande per il punto di ripristino: la cartella ha più di 100.000 file.'
	);
	await expect(scheda).not.toContainText('o non si è potuta fotografare');
	const file = scheda.locator('.scheda__file');
	expect(await file.evaluate((e) => e.textContent?.includes('index.html'))).toBe(true);
});

test('il ritorno non riesce: i file restano com’erano, la conversazione lo dice, e si riprova', async ({
	page
}) => {
	await apri(page, { ripristino: 'bloccato' });
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await chiedi(page, 'Fai tutto rosso');
	await premiTorna(page, 1);
	await conferma(page)
		.getByRole('button', { name: /^Sì, torna alle/ })
		.click();
	// una riga d'errore nella conversazione (P15), con l'ora, il motivo e «Riprova» col fuoco: non un avviso che sparisce
	const riga = conversazione(page).locator('li.evento-riga--errore[data-ritorno-fallito]');
	await expect(riga).toHaveCount(1);
	await expect(riga).toContainText('Non sono tornato indietro: ');
	await expect(riga).toContainText("I file sono rimasti com'erano.");
	// dopo i due punti la frase continua: minuscola, e il «non» detto una volta sola (secondo sguardo)
	await expect(riga.locator('> span')).toHaveText(
		/^Non sono tornato indietro: forse index\.html è aperto/
	);
	await expect(riga.locator('time.ora')).toHaveText(/^\d\d:\d\d$/);
	await expect(riga.getByRole('button', { name: 'Riprova', exact: true })).toBeFocused();
	await expect(page.locator('.avviso')).toHaveCount(0);
	expect((await fileDelProgetto(page))['index.html']).toContain('TRATTORIA');
	await foto(page, '05-non-riesce');
	// resta anche dopo i secondi in cui sarebbe sparito l'avviso
	await page.waitForTimeout(1500);
	await expect(riga).toHaveCount(1);
	// «Riprova»: la riga se ne va e si rifà il ritorno; qui il lato Rust finto rifiuta ancora, e la riga torna
	await riga.getByRole('button', { name: 'Riprova', exact: true }).click();
	await expect(riga).toHaveCount(1);
	expect((await chiamate(page, 'ripristino_applica')).length).toBe(2);
});

test('fuori dall’app vera (il browser di sviluppo) il punto non si prende e il pulsante non c’è', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await page.goto('/');
	await campo(page).fill('Ciao');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(
		conversazione(page).getByRole('button', { name: 'Torna a prima di questa risposta' })
	).toHaveCount(0);
});

// Revisione estetica, A2 (b6, c P3): Esc nella conferma torna alla scheda, un passo alla volta, con il fuoco sul punto; un
// secondo Esc chiude la scheda. Prima chiudeva conferma e scheda insieme.
test('Esc nella conferma del ritorno: prima la scheda, poi niente; il fuoco sul punto', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await chiedi(page, 'Fai tutto rosso');
	await premiTorna(page, 1);
	const f = conferma(page);
	await expect(f.getByRole('button', si)).toBeFocused();
	// l'ordine del percorso: «Sì, torna» primo, «Lascia stare» dopo; Tab va dall'uno all'altro
	await page.keyboard.press('Tab');
	await expect(f.getByRole('button', { name: 'Lascia stare' })).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('Escape');
	await expect(f.getByRole('button', si)).toHaveCount(0);
	await expect(f.getByRole('button', { name: 'Torna qui' })).toBeVisible();
	await expect(page.locator('.segno[data-punto]:focus')).toHaveCount(1);
	expect(Object.keys(await fileDelProgetto(page)).sort()).toEqual(['index.html', 'stile.css']);
	await page.keyboard.press('Escape');
	await expect(f).toBeHidden();
	await expect(page.locator('.segno[data-punto]:focus')).toHaveCount(1);
});

// A2 (b14): al 200% il foglio della conferma scorre fino ai comandi, e il fuoco ci arriva in vista.
test('testo al 200%: «Sì, torna alle …» col fuoco sta dentro lo schermo', async ({ page }) => {
	await page.setViewportSize({ width: 1366, height: 768 });
	await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await chiedi(page, 'Fai tutto rosso');
	await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
	await page.waitForTimeout(500);
	const torna = risposte(page)
		.nth(1)
		.getByRole('button', { name: 'Torna a prima di questa risposta' });
	await risposte(page).nth(1).hover();
	await torna.click({ force: true });
	const si1 = conferma(page).getByRole('button', si);
	await expect(si1).toBeFocused();
	await expect
		.poll(async () => {
			const r = await si1.boundingBox();
			return r ? r.y + r.height <= 768 && r.y >= 0 : false;
		})
		.toBe(true);
});

// Secondo sguardo, b14/N5: al 200% il comando col fuoco stava a 767 su 768 px (e a 599 su 600): l'anello del fuoco usciva
// tagliato. Come nel percorso il foglio scorre fino in fondo e sotto il comando resta il riempimento del foglio.
for (const [larghezza, altezza] of [
	[1366, 768],
	[800, 600]
] as const) {
	test(`testo al 200%, ${larghezza}×${altezza}: sotto «Sì, torna alle …» resta spazio per l’anello del fuoco`, async ({
		page
	}) => {
		await page.setViewportSize({ width: larghezza, height: altezza });
		await apri(page);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		await chiedi(page, 'Fai tutto rosso');
		await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
		await page.waitForTimeout(500);
		await risposte(page).nth(1).hover();
		await risposte(page)
			.nth(1)
			.getByRole('button', { name: 'Torna a prima di questa risposta' })
			.click({ force: true });
		const si1 = conferma(page).getByRole('button', si);
		await expect(si1).toBeFocused();
		// l'anello (2 px più 3 di scarto) per intero dentro lo schermo, con il riempimento del foglio sotto
		await expect
			.poll(async () => {
				const r = await si1.boundingBox();
				return r ? altezza - (r.y + r.height) : -1;
			})
			.toBeGreaterThanOrEqual(24);
	});
}

// c N5: al 200%, tornato a prima, la riga con «Annulla il ritorno» (che ha il fuoco) sta sopra il campo di scrittura, non
// mezza sotto. Il ritorno è fatto già al 200%, non ingrandendo dopo.
for (const [larghezza, altezza] of [
	[1366, 768],
	[800, 600]
] as const) {
	test(`testo al 200%, ${larghezza}×${altezza}: dopo il ritorno «Annulla il ritorno» col fuoco sta sopra il campo`, async ({
		page
	}) => {
		await page.setViewportSize({ width: larghezza, height: altezza });
		await apri(page);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		await chiedi(page, 'Fai tutto rosso');
		await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
		await page.waitForTimeout(500);
		await risposte(page).nth(1).hover();
		await risposte(page)
			.nth(1)
			.getByRole('button', { name: 'Torna a prima di questa risposta' })
			.click({ force: true });
		await expect(conferma(page).getByRole('button', si)).toBeFocused();
		await page.keyboard.press('Enter');
		const annulla = conversazione(page).getByRole('button', { name: 'Annulla il ritorno' });
		await expect(annulla).toBeFocused();
		await page.waitForTimeout(800);
		const campoSopra = await page.evaluate(
			() => document.querySelector('.conversazione__campo')!.getBoundingClientRect().top
		);
		const r = (await annulla.boundingBox())!;
		expect(r.y).toBeGreaterThanOrEqual(0);
		expect(r.y + r.height).toBeLessThanOrEqual(campoSopra);
	});
}

// c P14 (secondo sguardo): l'intestazione della linea («Oggi, lunedì …» e «Fermati su un punto per vedere com'era, e tornarci») sta
// nella forma compatta solo quando nessun punto ha la figurina, come nel percorso (`data-compatta`). Con più turni, uno senza il
// punto di ripristino perché la cartella è diventata troppo grande, la linea tiene l'intestazione e le figurine degli altri.
test('cartella troppo grande a metà chat: la linea tiene l’intestazione; se nessun punto c’è, sta compatta senza', async ({
	page
}) => {
	await apri(page, { grandeDopo: 1 });
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await chiedi(page, 'Fai tutto rosso');
	const linea = page.locator('section.linea');
	await expect(linea.locator('.linea__testa')).toBeVisible();
	await expect(linea.locator('.linea__testa')).toContainText(
		"Fermati su un punto per vedere com'era"
	);
	await expect(linea).not.toHaveAttribute('data-compatta');
	await expect(linea.locator('.segno[data-punto]')).toHaveCount(2);
	// il secondo punto non ha il suo punto di ripristino
	await expect(linea.locator('.segno[data-senza-punto]')).toHaveCount(1);
});

test('cartella troppo grande dal primo turno: nessun punto, la linea sta compatta senza intestazione', async ({
	page
}) => {
	await apri(page, { ripristino: 'troppo-grande' });
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await chiedi(page, 'Fai tutto rosso');
	const linea = page.locator('section.linea');
	await expect(linea).toHaveAttribute('data-compatta', /^(|true)$/);
	await expect(linea.locator('.linea__testa')).toBeHidden();
});
