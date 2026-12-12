import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chiamate, computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';

// #381: «La storia» (l'Attività di prima) è la storia della chat. Ogni domanda con la sua ora, la fine del turno con «Torna a prima di questa
// risposta», i ritorni all'ora in cui sono successi con «Annulla il ritorno», e la riga del ritorno anche nella chat. Le ore sono quelle del dispositivo della persona, nel suo fuso: qui il dispositivo
// è a Kolkata (+5:30, ore e minuti diversi da Greenwich) e il suo orologio è fissato da Playwright. Nessuna ora arriva
// dal modello.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/381');
const CARTELLA = '/home/persona/progetti/pagina-per-il-mio-ristorante';
test.use({
	viewport: { width: 1280, height: 800 },
	reducedMotion: 'reduce',
	timezoneId: 'Asia/Kolkata'
});

async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

async function chiedi(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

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
const storia = (page: Page) => page.locator('#palco .storia');
const ultimoMandato = async (page: Page) =>
	String((await chiamate(page, 'agent_send')).at(-1)?.args?.text);

test('la storia della chat: l’ora del dispositivo, il ritorno, «Annulla il ritorno» nella riga e nella storia, un giorno nuovo', async ({
	page
}) => {
	// il dispositivo della persona: venerdì 6 novembre 2026, 10:42 a Kolkata (a Greenwich sono le 05:12)
	await page.clock.install({ time: new Date('2026-11-06T05:12:00Z') });
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');

	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await chiedi(page, 'Fai tutto rosso');
	// l'ora del turno, in chat, è quella del dispositivo
	await expect(risposte(page).nth(1).locator('time.ora')).toHaveText(/^10:4\d$/);

	// si torna a prima dalla chat (il comando sta nel margine del turno); la riga del ritorno resta
	await risposte(page).nth(1).hover();
	await risposte(page)
		.nth(1)
		.getByRole('button', { name: 'Torna a prima di questa risposta' })
		.click();
	// la conferma sta nella scheda del punto della linea (porting, passo 3)
	const conferma = page.locator('#scheda[data-aperta]');
	await conferma.getByRole('button', { name: /^Sì, torna alle/ }).click();
	await expect(page.locator('.avviso')).toHaveCount(0);
	await expect.poll(async () => Object.keys(await fileDelProgetto(page))).toEqual(['index.html']);
	// il segno del ritorno è una riga in fondo alla conversazione (percorso, P6), nell'ordine del tempo
	const segno = conversazione(page).locator('li.evento-riga[data-ritorno-di]');
	await expect(segno).toContainText(/Sei tornato a com'era alle 10:4\d\./);
	const tornatoAlle = (await segno.locator('time').textContent())!;

	// al messaggio dopo l'AI lo sa
	await chiedi(page, 'Va bene così');
	expect(await ultimoMandato(page)).toContain('the user restored the project files');

	// dalla risposta, «Che cosa ha fatto» → «Tutte le azioni nella storia»: si arriva al suo turno, col fuoco sulla domanda
	await risposte(page).nth(1).getByRole('button', { name: 'Che cosa ha fatto' }).click();
	await risposte(page).nth(1).getByRole('button', { name: 'Tutte le azioni nella storia' }).click();
	await expect(storia(page)).toBeVisible();
	await expect(page.locator(':focus')).toContainText('Fai tutto rosso');
	await expect(storia(page).getByRole('heading', { name: /^Oggi, / })).toBeVisible();
	const righe = storia(page).locator('.storia__turno, .storia__evento');
	await expect(righe).toHaveCount(4);
	await expect(righe.nth(0)).toContainText(/^10:4\d\s*Fammi una pagina per il mio ristorante/);
	await expect(righe.nth(1)).toContainText(/^10:4\d\s*Fai tutto rosso/);
	await expect(righe.nth(2)).toContainText(
		new RegExp(`^${tornatoAlle}\\s*Sei tornato a prima di «Fai tutto rosso»`)
	);
	await expect(righe.nth(2)).toContainText('1 file tornato come prima, 1 file nuovo tolto.');
	await expect(righe.nth(3)).toContainText(/Va bene così/);
	// la fine del turno: com'è andata, e quanti file (dal punto di ripristino)
	await expect(storia(page).locator('.storia__esito').nth(1)).toContainText(
		/Fatto · in .* · 2 file cambiati/
	);
	await expectNoPageA11yViolations(page);
	await foto(page, '01-storia-col-ritorno');

	// «Annulla il ritorno» dalla storia, a minuti di distanza: il ritorno è tutto ciò che cambierebbe (dopo non è cambiato altro),
	// quindi agisce subito, senza finestra e senza domanda (#392; se dopo fosse cambiato altro la domanda starebbe nella riga:
	// `annulla-ritorno.spec.ts`)
	await page.clock.fastForward(4 * 60_000);
	await storia(page).getByRole('button', { name: 'Annulla il ritorno' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(storia(page).getByRole('group', { name: /^Annullare il ritorno/ })).toHaveCount(0);
	await expect
		.poll(async () => Object.keys(await fileDelProgetto(page)).sort())
		.toEqual(['index.html', 'stile.css']);
	await expect(storia(page).locator('.storia__evento').last()).toContainText(
		new RegExp(`Ritorno delle ${tornatoAlle} annullato`)
	);
	// il fuoco va al pulsante che ha preso il posto: da quella richiesta si torna di nuovo
	await expect(page.locator(':focus')).toHaveText('Torna a prima di questa richiesta');
	// e in chat la stessa riga lo dice (P7), senza comandi
	await expect(segno).toContainText(/Ritorno annullato alle/);
	await expect(segno.getByRole('button')).toHaveCount(0);
	await foto(page, '03-storia-annullato');

	// al messaggio dopo l'AI sa anche dell'annullamento
	await chiedi(page, 'Perfetto');
	expect(await ultimoMandato(page)).toContain('the user undid the earlier restore');

	// il giorno dopo: la storia di ieri sotto «Ieri», la domanda nuova sotto «Oggi»
	await page.clock.fastForward(24 * 60 * 60_000);
	await chiedi(page, 'Buongiorno, aggiungi gli orari');
	await expect(storia(page).getByRole('heading')).toHaveText([/^Ieri, /, /^Oggi, /]);
	await foto(page, '04-ieri-e-oggi');

	// riaperta l'app, la storia c'è ancora tutta
	await page.reload();
	const palco = page.locator('#palco');
	await palco.getByRole('tab', { name: 'La storia' }).click();
	await expect(storia(page).locator('.storia__turno, .storia__evento')).toHaveCount(7);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('il punto che non c’è più lo dice, invece di un pulsante che non fa niente', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	// i punti di questa cartella potati (si tengono gli ultimi 100)
	await page.evaluate(() => localStorage.setItem('finto.punti', '{}'));
	await page.reload();
	await risposte(page).first().hover();
	await risposte(page)
		.first()
		.getByRole('button', { name: 'Torna a prima di questa risposta' })
		.click();
	const conferma = page.locator('#scheda[data-aperta]');
	await expect(
		conferma.getByText(
			"Questo punto di ripristino non c'è più: Reasonance tiene gli ultimi 100 punti di questa cartella."
		)
	).toBeVisible();
	await expect(conferma.getByRole('button', { name: /^Sì, torna/ })).toHaveCount(0);
	await expect(conferma.getByRole('button', { name: 'Chiudi' })).toBeFocused();
	await foto(page, '05-punto-potato');
});
