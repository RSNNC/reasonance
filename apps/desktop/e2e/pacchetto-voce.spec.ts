import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { benvenutoVisto, impostazioni } from './aiuti';
import { chiamate, computer, voceAnnullata, type Computer } from './personas/computer';
import { erroriDellaPagina } from './personas/percorsi';

/**
 * Il pacchetto voce si può annullare (#389). Il disegno (`.pacchetto__stato`, `#imp-voce-scarica`) ha «Annulla» accanto
 * all'avanzamento; qui lo si prova come lo fa la persona, col computer finto che ferma lo scaricamento come il lato Rust:
 * col mouse, solo da tastiera, tornando dopo aver chiuso le Impostazioni, con l'annullamento che non risponde, a
 * scaricamento finito mentre il fuoco è su «Annulla», e al telefono col tocco. Il lato Rust vero lo prova
 * `e2e-tauri/specs/scaricamento-voce.e2e.js`, e il pulsante sull'app vera la stessa prova.
 */

const AVANZAMENTO = (page: Page) =>
	page.getByRole('progressbar', { name: 'Scaricamento del pacchetto voce' });
const ANNULLA = (page: Page) =>
	page.getByRole('button', { name: 'Annulla lo scaricamento del pacchetto voce' });
const SCARICA = (page: Page) => page.getByRole('button', { name: /^Scarica il pacchetto voce/ });
const RIPROVA = (page: Page) => page.getByRole('button', { name: 'Riprova' });
const DETTAGLI = (page: Page) => page.getByRole('button', { name: 'Vedi i dettagli' });

/**
 * Il computer finto, e le Impostazioni sulla «Voce e lettura». `via`: la barra della finestra (di serie), la scorciatoia
 * Ctrl + , (quando la finestra è stretta la barra non c'è) o, al telefono, il menu del nome del progetto, col tocco.
 */
async function apri(
	page: Page,
	voce: NonNullable<Computer['voce']> = { fermaA: 0.4 },
	via: 'barra' | 'scorciatoia' | 'telefono' = 'barra',
	/** `false` quando il pacchetto è già tutto installato: non c'è «Scarica» da aspettare. */
	conScarica = true
) {
	await page.addInitScript(benvenutoVisto);
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, voce });
	await page.goto('/');
	if (via === 'telefono') {
		// al telefono non c'è la barra della finestra: le Impostazioni stanno nel menu del nome del progetto, e si toccano
		await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
			timeout: 20_000
		});
		await page.getByRole('heading', { level: 1 }).getByRole('button').tap();
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: 'Impostazioni' })
			.tap();
		const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(finestra).toBeVisible();
		await finestra
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'Voce e lettura' })
			.tap();
		await prontoPerScaricare(page);
		return;
	}
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	if (via === 'scorciatoia') {
		await page.keyboard.press('Control+,');
		const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(finestra).toBeVisible();
		await finestra
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'Voce e lettura' })
			.click();
		await prontoPerScaricare(page);
		return;
	}
	await impostazioni(page, 'Voce e lettura');
	if (conScarica) await prontoPerScaricare(page);
}

/** «Scarica» è spento finché l'app non ha letto quali modelli ci sono: si preme solo quando è pronto. */
const prontoPerScaricare = (page: Page) => expect(SCARICA(page)).toBeEnabled({ timeout: 15_000 });

/** Che cosa ha il fuoco: il nome e se l'anello si vede. */
const fuoco = (page: Page) =>
	page.evaluate(() => {
		const el = document.activeElement as HTMLElement | null;
		if (!el || el === document.body) return { nome: '', anello: false };
		return {
			nome: (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim(),
			anello: el.matches(':focus-visible')
		};
	});

/**
 * Dov'è il fuoco, col nome che gli dà il lettore di schermo (anche per un interruttore senza testo, che si nomina da
 * `aria-labelledby`) e se è nel vuoto (la pagina intera, o niente).
 */
const fuocoVero = (page: Page) =>
	page.evaluate(() => {
		const el = document.activeElement as HTMLElement | null;
		if (!el || el === document.body || el === document.documentElement)
			return { nome: '', vuoto: true };
		const da = el.getAttribute('aria-labelledby');
		const nome =
			el.getAttribute('aria-label') ??
			(da
				? [...da.split(' ')].map((i) => document.getElementById(i)?.textContent ?? '').join(' ')
				: '') ??
			'';
		return {
			nome: (nome || el.textContent || el.tagName).replace(/\s+/g, ' ').trim(),
			vuoto: false
		};
	});

/** Ciò che l'app ha annunciato al lettore di schermo (le regioni vive). */
const annunci = (page: Page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('[role=status], [role=alert], [aria-live]')]
			.map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
			.filter(Boolean)
			.join(' | ')
	);

test.describe('al computer', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('«Annulla» ferma lo scaricamento: «Scarica» torna, niente errore, e lo dice al lettore di schermo', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await apri(page);
		await SCARICA(page).click();
		await expect(AVANZAMENTO(page)).toBeVisible();
		await expect(page.getByText(/Scarico il pacchetto voce: [1-9]\d* di/)).toBeVisible();
		// «Annulla» è accanto all'avanzamento, nella stessa riga di stato (e il pacchetto è uno solo: nessuna scheda da scegliere)
		await expect(ANNULLA(page)).toBeVisible();
		await expect(ANNULLA(page)).toHaveText('Annulla');
		await expect(page.locator('.pacchetto__scelta')).toHaveCount(0);
		await expectNoPageA11yViolations(page);

		await ANNULLA(page).click();
		await expect(AVANZAMENTO(page)).toHaveCount(0);
		await expect(SCARICA(page)).toBeEnabled();
		// non è un errore: niente scritto sotto la riga, solo la frase per il lettore di schermo
		await expect(page.locator('.pacchetto .imp-errore, .pacchetto .imp-nota')).toHaveCount(0);
		await expect.poll(() => annunci(page)).toContain('Scaricamento annullato.');
		expect(await voceAnnullata(page)).toBe(1);
		// lo scaricamento è davvero fermo: l'avanzamento non torna da solo
		await page.waitForTimeout(500);
		await expect(AVANZAMENTO(page)).toHaveCount(0);
		// e si può ripartire
		await SCARICA(page).click();
		await expect(AVANZAMENTO(page)).toBeVisible();
		expect(errori, 'errori della pagina').toEqual([]);
	});

	test('solo da tastiera: Invio su «Scarica» porta il fuoco su «Annulla», Invio su «Annulla» lo riporta su «Scarica»', async ({
		page
	}) => {
		await apri(page);
		await SCARICA(page).focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Shift+Tab'); // il fuoco è arrivato con la tastiera: l'anello si vede
		expect(await fuoco(page)).toMatchObject({ anello: true });
		await page.keyboard.press('Enter');
		await expect(ANNULLA(page)).toBeFocused();
		expect(await fuoco(page), 'l’anello del fuoco su «Annulla» si vede').toMatchObject({
			nome: 'Annulla lo scaricamento del pacchetto voce',
			anello: true
		});
		await page.keyboard.press('Enter');
		await expect(SCARICA(page)).toBeFocused();
		expect((await fuoco(page)).anello).toBe(true);
		expect(await voceAnnullata(page)).toBe(1);
		// lo stesso con la barra spaziatrice
		await page.keyboard.press('Space');
		await expect(ANNULLA(page)).toBeFocused();
		await page.keyboard.press('Space');
		await expect(SCARICA(page)).toBeFocused();
		expect(await voceAnnullata(page)).toBe(2);
	});

	test('col mouse il fuoco non salta: «Annulla» col mouse non mostra l’anello', async ({
		page
	}) => {
		await apri(page);
		await SCARICA(page).click();
		await ANNULLA(page).click();
		await expect(SCARICA(page)).toBeEnabled();
		expect((await fuoco(page)).anello, 'nessun anello dopo un clic').toBe(false);
	});

	test('chiudendo le Impostazioni, o cambiando sezione, lo scaricamento continua e «Annulla» si ritrova', async ({
		page
	}) => {
		await apri(page);
		await SCARICA(page).click();
		await expect(AVANZAMENTO(page)).toBeVisible();
		// cambio sezione e torno: non «Scarica» da capo (il lato Rust direbbe «già in corso»)
		const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
		const sezione = (nome: string) =>
			finestra.getByRole('navigation', { name: 'Sezioni' }).getByRole('button', { name: nome });
		await sezione('Aggiornamenti').click();
		await sezione('Voce e lettura').click();
		await expect(AVANZAMENTO(page)).toBeVisible();
		await expect(SCARICA(page)).toHaveCount(0);
		// chiudo le Impostazioni (Esc) e le riapro
		await page.keyboard.press('Escape');
		await expect(finestra).toBeHidden();
		await impostazioni(page, 'Voce e lettura');
		await expect(AVANZAMENTO(page)).toBeVisible();
		await expect(page.getByText(/Scarico il pacchetto voce: [1-9]\d* di/)).toBeVisible();
		await ANNULLA(page).click();
		await expect(SCARICA(page)).toBeEnabled();
		expect(await voceAnnullata(page)).toBe(1);
	});

	test('finito mentre le Impostazioni sono chiuse: tornando, «Pronta» e niente «Scarica»', async ({
		page
	}) => {
		await apri(page, {});
		await SCARICA(page).click();
		await expect(AVANZAMENTO(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeHidden();
		// lo scaricamento finisce da solo mentre non guardo: lo si sente, anche a finestra chiusa
		await expect
			.poll(() => annunci(page), { timeout: 15_000 })
			.toContain('Il pacchetto voce è pronto.');
		await impostazioni(page, 'Voce e lettura');
		await expect(page.getByText(/^Pronta · \d+ MB sul computer$/)).toBeVisible();
		await expect(SCARICA(page)).toHaveCount(0);
		await expect(AVANZAMENTO(page)).toHaveCount(0);
	});

	test('uno scaricamento fallito mentre le Impostazioni sono chiuse: tornando l’errore si legge, una volta sola', async ({
		page
	}) => {
		await apri(page, { fallisce: 'download fallito (404 Not Found): modello.onnx' });
		await SCARICA(page).click();
		await expect(AVANZAMENTO(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeHidden();
		await expect
			.poll(() => annunci(page), { timeout: 10_000 })
			.toContain('Non sono riuscito a scaricare il pacchetto voce.');
		await impostazioni(page, 'Voce e lettura');
		// D23: nella finestra la frase breve (nella riga di stato, come il disegno: `percorso-v1.8.11`, d12), il codice del server
		// solo nel registro
		const errore = page.locator('.pacchetto .pacchetto__frase');
		await expect(errore).toHaveText('Non sono riuscito a scaricare il pacchetto voce.');
		await expect(errore).not.toContainText('404');
		await expect(page.locator('.pacchetto .imp-errore')).toHaveCount(0);
		await expect(RIPROVA(page)).toBeVisible();
		// la seconda volta non si rimostra: era già stato letto
		await page.keyboard.press('Escape');
		await impostazioni(page, 'Voce e lettura');
		await expect(page.locator('.pacchetto .pacchetto__frase')).toHaveCount(0);
		await expect(SCARICA(page)).toBeEnabled();
	});

	test('l’annullamento non risponde: lo scaricamento va avanti e lo si dice, «Annulla» resta', async ({
		page
	}) => {
		await apri(page, { fermaA: 0.4, annullaFallisce: true });
		await SCARICA(page).click();
		await ANNULLA(page).click();
		await expect(page.locator('.pacchetto .imp-errore')).toContainText(
			'Non sono riuscito a fermarlo'
		);
		await expect(AVANZAMENTO(page)).toBeVisible();
		await expect(ANNULLA(page)).toBeVisible();
		expect(await voceAnnullata(page)).toBe(0);
	});

	test('finito da sé mentre il fuoco è su «Annulla»: il fuoco va a «Prova la voce»', async ({
		page
	}) => {
		await apri(page, { ritmo: 200 });
		await SCARICA(page).focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Shift+Tab');
		await expect(SCARICA(page)).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(ANNULLA(page)).toBeFocused();
		await expect(page.getByText(/^Pronta · \d+ MB sul computer$/)).toBeVisible({ timeout: 15_000 });
		await expect(page.getByRole('button', { name: 'Prova la voce' })).toBeFocused();
		expect(await annunci(page)).toContain('Il pacchetto voce è pronto.');
	});

	test('con il movimento ridotto e il testo grande «Annulla» c’è e si usa', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
		await apri(page, { fermaA: 0.4 }, 'scorciatoia');
		await SCARICA(page).click();
		await expect(ANNULLA(page)).toBeVisible();
		// la riga di stato non esce dalla finestra
		const fuori = await page.evaluate(() => {
			const r = document.querySelector('.pacchetto__stato')!.getBoundingClientRect();
			return r.right > innerWidth + 1 || r.left < -1;
		});
		expect(fuori).toBe(false);
		await ANNULLA(page).click();
		await expect(SCARICA(page)).toBeEnabled();
	});
});

test.describe('al telefono', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('col tocco: «Scarica» e «Annulla», la riga resta nella finestra e il bersaglio è grande abbastanza', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await apri(page, { fermaA: 0.4 }, 'telefono');
		await SCARICA(page).tap();
		await expect(AVANZAMENTO(page)).toBeVisible();
		await expect(ANNULLA(page)).toBeVisible();
		const misure = await page.evaluate(() => {
			const riga = document.querySelector('.pacchetto__stato')!.getBoundingClientRect();
			const b = [...document.querySelectorAll('.pacchetto__stato button')]
				.find((x) => x.textContent?.trim() === 'Annulla')!
				.getBoundingClientRect();
			return {
				fuori: riga.right > innerWidth + 1 || riga.left < -1,
				scorreDiLato: document.documentElement.scrollWidth > innerWidth,
				alto: b.height,
				largo: b.width
			};
		});
		expect(misure.fuori).toBe(false);
		expect(misure.scorreDiLato).toBe(false);
		expect(misure.alto, 'altezza del bersaglio').toBeGreaterThanOrEqual(32);
		await expectNoPageA11yViolations(page);
		await ANNULLA(page).tap();
		await expect(SCARICA(page)).toBeEnabled();
		await expect.poll(() => annunci(page)).toContain('Scaricamento annullato.');
		expect(await voceAnnullata(page)).toBe(1);
		expect(errori, 'errori della pagina').toEqual([]);
	});
});

/**
 * Lo scaricamento che non riesce (revisione estetica del 07/12/2026, d12 → `percorso-v1.8.11`, B4 del porto; `#imp-voce-non-scarica`).
 * Nella riga di stato: la frase breve su una riga sua («Non sono riuscito a scaricare il pacchetto voce.»), «Riprova» (primo) e «Vedi i
 * dettagli» (discreto); il perché vero («HTTP 404 Not Found») sta nel Registro, e «Vedi i dettagli» apre quella riga. Il fuoco
 * segue il comando che prende il posto di quello premuto, ma solo se era nella riga di stato (chi era altrove non lo perde); il
 * messaggio sta per intero nella finestra, vicino al comando; lo dice una regione viva sola, una volta.
 */
const FALLISCE = { fallisce: 'HTTP 404 Not Found' } as const;

/** Dove stanno, rispetto al corpo scorrevole delle Impostazioni, la frase e i due comandi: tutto in vista, senza scorrere. */
const inVista = (page: Page) =>
	page.evaluate(() => {
		const corpo = document.querySelector('.impostazioni__corpo')!.getBoundingClientRect();
		const dentro = (el: Element | null) => {
			if (!el) return false;
			const r = el.getBoundingClientRect();
			return r.top >= corpo.top - 0.5 && r.bottom <= corpo.bottom + 0.5 && r.width > 0;
		};
		const stato = document.querySelector('.pacchetto__stato')!;
		const frase = stato.querySelector('.pacchetto__frase');
		const [riprova, dettagli] = [...stato.querySelectorAll('button')];
		return {
			frase: dentro(frase ?? null),
			riprova: dentro(riprova ?? null),
			dettagli: dentro(dettagli ?? null),
			fraseSopra:
				!!frase &&
				!!riprova &&
				frase.getBoundingClientRect().bottom <= riprova.getBoundingClientRect().top + 0.5,
			ordine: [...stato.children].map((f) => (f.textContent ?? '').trim())
		};
	});

/** Quante regioni vive dicono ciò che dice la frase: la prova che la si sente una volta sola. */
const quanteLaDicono = (page: Page, frase: string) =>
	page.evaluate(
		(t) =>
			[...document.querySelectorAll('[role=status], [role=alert], [aria-live]')].filter((el) =>
				(el.textContent ?? '').includes(t)
			).length,
		frase
	);

test.describe('lo scaricamento non riesce, al computer', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('la frase breve, «Riprova» e «Vedi i dettagli» nella riga di stato, in vista e col fuoco su «Riprova»', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await apri(page, FALLISCE);
		await SCARICA(page).click();
		await expect(RIPROVA(page)).toBeVisible({ timeout: 10_000 });
		// la frase è breve e generica: niente codice del server dentro la finestra (D23), niente riga rossa sotto
		await expect(page.locator('.pacchetto .pacchetto__frase')).toHaveText(
			'Non sono riuscito a scaricare il pacchetto voce.'
		);
		await expect(page.locator('.pacchetto')).not.toContainText('404');
		await expect(page.locator('.pacchetto .imp-errore')).toHaveCount(0);
		// la frase su una riga sua, poi i due comandi, nell'ordine del disegno; «Scarica» non c'è più
		const v = await inVista(page);
		expect(v.ordine).toEqual([
			'Non sono riuscito a scaricare il pacchetto voce.',
			'Riprova',
			'Vedi i dettagli'
		]);
		expect(v.fraseSopra, 'la frase sta sopra i comandi, su una riga sua').toBe(true);
		expect([v.frase, v.riprova, v.dettagli], 'frase e comandi per intero nella finestra').toEqual([
			true,
			true,
			true
		]);
		await expect(SCARICA(page)).toHaveCount(0);
		// «Riprova» è un comando vero (con il bordo), «Vedi i dettagli» è discreto (senza)
		await expect(RIPROVA(page)).not.toHaveClass(/comando--discreto/);
		await expect(DETTAGLI(page)).toHaveClass(/comando--discreto/);
		// il fuoco: «Annulla» (preso al posto di «Scarica») è sparito e il fuoco è passato a «Riprova», non nel vuoto
		await expect(RIPROVA(page)).toBeFocused();
		// la frase la dice una regione viva sola, una volta
		expect(await quanteLaDicono(page, 'Non sono riuscito a scaricare il pacchetto voce.')).toBe(1);
		await expectNoPageA11yViolations(page);
		expect(errori, 'errori della pagina').toEqual([]);
	});

	test('«Vedi i dettagli» apre il Registro sulla riga dell’errore, con il perché vero', async ({
		page
	}) => {
		await apri(page, FALLISCE);
		await SCARICA(page).click();
		await DETTAGLI(page).click();
		const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(finestra).toBeVisible();
		await expect(
			finestra
				.getByRole('navigation', { name: 'Sezioni' })
				.getByRole('button', { name: 'Registro' })
		).toHaveAttribute('aria-current', 'true');
		// la riga dell'errore è aperta, in vista, col fuoco sopra, e dice «HTTP 404 Not Found»
		const riga = page.locator('.registro__riga[data-indicata]');
		await expect(riga).toBeVisible();
		await expect(riga).toContainText('Il pacchetto voce non si è scaricato.');
		await expect(riga).toContainText('HTTP 404 Not Found');
		await expect(riga.locator('.registro__apri')).toBeFocused();
		expect(
			await riga.evaluate((el) => {
				const c = document.querySelector('.impostazioni__corpo')!.getBoundingClientRect();
				const r = el.getBoundingClientRect();
				return r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5;
			}),
			'la riga è tutta in vista'
		).toBe(true);
	});

	test('«Riprova» riparte: «Annulla» al suo posto, e se non riesce ancora la frase torna con «Riprova»', async ({
		page
	}) => {
		await apri(page, { ...FALLISCE, ritmo: 150 });
		await SCARICA(page).click();
		await expect(RIPROVA(page)).toBeVisible({ timeout: 10_000 });
		await RIPROVA(page).click();
		await expect(ANNULLA(page)).toBeVisible();
		await expect(page.locator('.pacchetto .pacchetto__frase')).toHaveCount(0);
		await expect(RIPROVA(page)).toBeVisible({ timeout: 10_000 });
		await expect(RIPROVA(page)).toBeFocused();
		await expect(page.locator('.pacchetto .pacchetto__frase')).toHaveText(
			'Non sono riuscito a scaricare il pacchetto voce.'
		);
	});

	test('con la tastiera, al passo di una persona: Invio su «Scarica» → «Annulla» → «Riprova», con l’anello; Tab va a «Vedi i dettagli»', async ({
		page
	}) => {
		await apri(page, { ...FALLISCE, ritmo: 200 });
		await SCARICA(page).focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Shift+Tab'); // il fuoco è arrivato con la tastiera: l'anello si vede
		await page.keyboard.press('Enter');
		await expect(ANNULLA(page)).toBeFocused();
		await page.waitForTimeout(400); // una persona guarda, prima di fare altro
		await expect(RIPROVA(page)).toBeFocused({ timeout: 10_000 });
		expect(await fuoco(page), 'l’anello del fuoco su «Riprova» si vede').toMatchObject({
			nome: 'Riprova',
			anello: true
		});
		await page.keyboard.press('Tab');
		await expect(DETTAGLI(page)).toBeFocused();
		expect((await fuoco(page)).anello).toBe(true);
		await page.keyboard.press('Shift+Tab');
		await expect(RIPROVA(page)).toBeFocused();
		// Invio su «Riprova» (e Spazio): il fuoco passa ad «Annulla», che prende il suo posto
		await page.keyboard.press('Enter');
		await expect(ANNULLA(page)).toBeFocused();
		await expect(RIPROVA(page)).toBeFocused({ timeout: 10_000 });
		await page.keyboard.press('Space');
		await expect(ANNULLA(page)).toBeFocused();
	});

	test('con la tastiera, in fretta: il fuoco non cade mai nel vuoto, e chi è già andato altrove non lo perde', async ({
		page
	}) => {
		await apri(page, FALLISCE);
		await SCARICA(page).focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Shift+Tab');
		// subito, senza aspettare: Invio e Tab prima che lo scaricamento fallisca (circa 200 ms)
		await page.keyboard.press('Enter');
		await page.keyboard.press('Tab');
		const dove = await fuocoVero(page);
		expect(dove.vuoto, 'il fuoco è andato avanti, non nel vuoto').toBe(false);
		await expect(RIPROVA(page)).toBeVisible({ timeout: 10_000 });
		// l'errore è arrivato mentre il fuoco era altrove: resta dov'è
		expect(await fuocoVero(page)).toEqual(dove);
		// e il giro di Tab all'indietro torna ai comandi nuovi, senza passare dal vuoto
		const visti: string[] = [];
		for (let i = 0; i < 4; i++) {
			await page.keyboard.press('Shift+Tab');
			const f = await fuocoVero(page);
			expect(f.vuoto, 'mai nel vuoto').toBe(false);
			visti.push(f.nome);
		}
		expect(visti, 'i comandi della riga di stato si raggiungono da tastiera').toEqual(
			expect.arrayContaining(['Riprova', 'Vedi i dettagli'])
		);
	});

	test('con il testo al 200% (1366×768) la frase e i comandi restano per intero nella finestra', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1366, height: 768 });
		await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
		await apri(page, FALLISCE, 'scorciatoia');
		await SCARICA(page).focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.press('Enter');
		await expect(RIPROVA(page)).toBeFocused({ timeout: 10_000 });
		const v = await inVista(page);
		expect([v.frase, v.riprova, v.dettagli], 'frase e comandi per intero in vista').toEqual([
			true,
			true,
			true
		]);
		expect(v.fraseSopra).toBe(true);
	});

	test('con il movimento ridotto e senza che la finestra aspetti niente: stessa frase, stessi comandi', async ({
		page
	}) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await apri(page, FALLISCE);
		await SCARICA(page).click();
		await expect(RIPROVA(page)).toBeVisible({ timeout: 10_000 });
		await expect(page.locator('.pacchetto .pacchetto__frase')).toHaveText(
			'Non sono riuscito a scaricare il pacchetto voce.'
		);
		await expect(DETTAGLI(page)).toBeVisible();
	});
});

test.describe('lo scaricamento non riesce, al telefono', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('col tocco: la frase e i comandi stanno nella finestra, grandi abbastanza, e «Vedi i dettagli» apre il Registro', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await apri(page, FALLISCE, 'telefono');
		await SCARICA(page).tap();
		await expect(RIPROVA(page)).toBeVisible({ timeout: 10_000 });
		const v = await inVista(page);
		expect([v.frase, v.riprova, v.dettagli], 'frase e comandi in vista').toEqual([
			true,
			true,
			true
		]);
		const m = await page.evaluate(() => ({
			alti: [...document.querySelectorAll('.pacchetto__stato button')].map(
				(b) => b.getBoundingClientRect().height
			),
			scorreDiLato: document.documentElement.scrollWidth > innerWidth
		}));
		for (const a of m.alti) expect(a, 'altezza del bersaglio').toBeGreaterThanOrEqual(32);
		expect(m.scorreDiLato).toBe(false);
		await expectNoPageA11yViolations(page);
		await DETTAGLI(page).tap();
		await expect(page.locator('.registro__riga[data-indicata]')).toContainText(
			'HTTP 404 Not Found'
		);
		expect(errori, 'errori della pagina').toEqual([]);
	});

	test('col tocco: «Riprova» riparte', async ({ page }) => {
		await apri(page, { ...FALLISCE, ritmo: 150 }, 'telefono');
		await SCARICA(page).tap();
		await expect(RIPROVA(page)).toBeVisible({ timeout: 10_000 });
		await RIPROVA(page).tap();
		await expect(ANNULLA(page)).toBeVisible();
	});
});

// 08/12/2026 (RSNNC/reasonance#352): il pacchetto voce è UNO, per la lingua dell'app. Parakeet è insieme il più preciso e il più
// veloce dei due Whisper: «Base» e «Accurata» non hanno più senso. Si scarica solo il modello che serve alla lingua (Parakeet per
// le lingue europee, Qwen3-ASR per le altre: la scelta è provata in `tests/dictation.test.ts` e in Rust sulla stessa tabella),
// i Whisper di prima non si offrono più ma «Elimina» li toglie, e un computer sotto la soglia della prova lo sente dire.
const PESO_PACCHETTO = 'Da scaricare · 587 MB'; // Parakeet 487211443 byte + Supertonic 128774318 byte
const AL_LIMITE =
	'Questo computer è al limite: la dettatura può andare lenta. Per ascoltare le risposte puoi usare la voce di sistema.';

test.describe('un pacchetto solo, per la lingua dell’app', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('niente schede da scegliere: il peso da scaricare è nella riga di stato, e il comando lo ripete per il lettore di schermo', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await apri(page, {});
		await expect(page.locator('.pacchetto__scelta')).toHaveCount(0);
		await expect(page.locator('.pacchetto').getByRole('radiogroup')).toHaveCount(0);
		await expect(page.locator('.pacchetto__stato')).toContainText(PESO_PACCHETTO);
		await expect(SCARICA(page)).toHaveAccessibleName('Scarica il pacchetto voce (587 MB)');
		// un computer che regge non ha niente da sentirsi dire
		await expect(page.getByText(AL_LIMITE)).toHaveCount(0);
		await expect(SCARICA(page)).not.toHaveAttribute('aria-describedby');
		await expectNoPageA11yViolations(page);
		expect(errori, 'errori della pagina').toEqual([]);
	});

	test('com’è andata l’ultima cosa fatta si legge sotto la riga di stato: installato, la prova della voce, dopo «Elimina» (il disegno, `percorso-v1.8.14`, la mostra uguale)', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await apri(page, { ritmo: 20 });
		await SCARICA(page).click();
		await expect(page.locator('.pacchetto__stato')).toContainText('Pronta · 587 MB sul computer', {
			timeout: 15_000
		});
		// la riga d'esito è una nota (testo terzo), nascosta al lettore di schermo: lo stesso testo lo dice l'annunciatore
		const esito = page.locator('.pacchetto .imp-nota');
		await expect(esito).toHaveText(
			'Pacchetto voce installato e verificato: dettatura e lettura sono pronte.'
		);
		await expect(esito).toHaveAttribute('aria-hidden', 'true');
		await page.getByRole('button', { name: 'Prova la voce' }).click();
		await expect(esito).toHaveText('La voce naturale funziona: è quella che hai appena sentito.');
		await page.getByRole('button', { name: 'Elimina il pacchetto voce' }).click();
		await expect(esito).toHaveText('Pacchetto voce eliminato.');
		await expect(page.locator('.pacchetto__stato')).toContainText(PESO_PACCHETTO);
		expect(errori, 'errori della pagina').toEqual([]);
	});

	test('si scarica solo ciò che serve alla lingua: la dettatura delle lingue europee e la voce, mai Qwen3 né i Whisper', async ({
		page
	}) => {
		await apri(page, { ritmo: 20 });
		await SCARICA(page).click();
		await expect(page.locator('.pacchetto__stato')).toContainText('Pronta · 587 MB sul computer', {
			timeout: 15_000
		});
		const scaricati = (await chiamate(page, 'voice_model_download')).map((c) => c.args?.id);
		expect(scaricati).toEqual(['parakeet-tdt-v3-int8', 'supertonic-3-int8']);
		// la prova del computer ha saputo la lingua dell'app
		const prova = await chiamate(page, 'voice_system_capability');
		expect(prova.length).toBeGreaterThan(0);
		expect(prova[0]!.args).toMatchObject({ language: 'it' });
	});

	test('un computer sotto la soglia lo sente dire sotto «Scarica», e il comando lo ripete; scarica lo stesso, e la riga resta mentre scarica e da pronto', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await apri(page, { debole: true, ritmo: 20 });
		const frase = page.locator('.pacchetto .pacchetto__frase');
		await expect(frase).toHaveText(AL_LIMITE);
		// il comando la porta con sé (un lettore di schermo la sente quando ci arriva), e la riga sta SOTTO il comando, nel blocco
		const id = await frase.getAttribute('id');
		await expect(SCARICA(page)).toHaveAttribute('aria-describedby', id!);
		const posto = await page.evaluate(() => {
			const f = document.querySelector('.pacchetto .pacchetto__frase')!.getBoundingClientRect();
			const b = document.querySelector('.pacchetto__stato button')!.getBoundingClientRect();
			const blocco = document.querySelector('.pacchetto')!.getBoundingClientRect();
			return {
				sotto: f.top >= b.bottom - 0.5,
				dentro: f.left >= blocco.left - 0.5 && f.right <= blocco.right + 0.5,
				scorreDiLato: document.documentElement.scrollWidth > innerWidth
			};
		});
		expect(posto).toEqual({ sotto: true, dentro: true, scorreDiLato: false });
		await expectNoPageA11yViolations(page);
		// non vieta niente: si scarica
		await expect(SCARICA(page)).toBeEnabled();
		// la riga parla del computer, non dello scaricamento (09/12/2026, giudizio del disegno, RG23): al clic su «Scarica» non sparisce
		// e non sposta ciò che sta sotto
		const sotto = () =>
			page.evaluate(
				() =>
					document
						.querySelector('.imp-riga--pacchetto')!
						.nextElementSibling!.getBoundingClientRect().top
			);
		const prima = await sotto();
		await SCARICA(page).click();
		await expect(frase).toHaveText(AL_LIMITE); // mentre scarica resta
		expect(
			await sotto(),
			'il clic su «Scarica» non sposta le righe sotto il pacchetto'
		).toBeCloseTo(prima, 0);
		await expect(page.locator('.pacchetto__stato')).toContainText('Pronta · 587 MB sul computer', {
			timeout: 15_000
		});
		await expect(frase).toHaveText(AL_LIMITE); // da pronto resta
		await expect(SCARICA(page)).toHaveCount(0);
		expect(errori, 'errori della pagina').toEqual([]);
	});

	test('con l’errore dello scaricamento la riga del computer al limite lascia il posto alla frase d’errore, e «Riprova» la rimette', async ({
		page
	}) => {
		await apri(page, { debole: true, fallisce: 'HTTP 404 Not Found', ritmo: 150 });
		const frasi = page.locator('.pacchetto .pacchetto__frase');
		await expect(frasi).toHaveText(AL_LIMITE);
		await SCARICA(page).click();
		const riprova = page.getByRole('button', { name: 'Riprova' });
		await expect(riprova).toBeVisible({ timeout: 15_000 });
		// una frase sola: quella dell'errore (la riga del limite non c'è mentre c'è l'errore)
		await expect(frasi).toHaveCount(1);
		await expect(frasi).toHaveText('Non sono riuscito a scaricare il pacchetto voce.');
		await expect(page.getByText(AL_LIMITE)).toHaveCount(0);
		// riprovando si ricomincia a scaricare, e la riga del computer torna
		await riprova.click();
		await expect(ANNULLA(page)).toBeVisible();
		await expect(frasi).toHaveText(AL_LIMITE);
	});

	test('chi aveva già un Whisper: il pacchetto nuovo si offre lo stesso, il Whisper si toglie da solo a scaricamento finito, e «Elimina» toglie solo il pacchetto', async ({
		page
	}) => {
		await apri(page, { installati: ['whisper-small-int8', 'supertonic-3-int8'], ritmo: 20 });
		// i Whisper di prima non contano come pacchetto (restano un ripiego per la dettatura): manca solo Parakeet, e il peso lo dice
		await expect(page.locator('.pacchetto__stato')).toContainText('Da scaricare · 465 MB');
		const installati = () =>
			page.evaluate(() => JSON.parse(localStorage.getItem('finto.voce') ?? '[]') as string[]);
		await SCARICA(page).click();
		await expect(page.locator('.pacchetto__stato')).toContainText('Pronta · 587 MB sul computer', {
			timeout: 15_000
		});
		expect((await chiamate(page, 'voice_model_download')).map((c) => c.args?.id)).toEqual([
			'parakeet-tdt-v3-int8'
		]);
		// scaricato e verificato il modello della lingua, il Whisper di prima non c'è più (non restano 360 MB inutili)
		expect([...(await installati())].sort()).toEqual(['parakeet-tdt-v3-int8', 'supertonic-3-int8']);
		// «Elimina» toglie solo il pacchetto in uso: nessuna richiesta per il Whisper, che non c'è più
		await page.getByRole('button', { name: 'Elimina il pacchetto voce' }).click();
		await expect(page.locator('.pacchetto__stato')).toContainText('Da scaricare · 587 MB');
		const tolti = (await chiamate(page, 'voice_model_delete')).map((c) => c.args?.id);
		expect([...tolti].sort()).toEqual(['parakeet-tdt-v3-int8', 'supertonic-3-int8']);
		expect(await installati()).toEqual([]);
	});

	test('con Parakeet e un Whisper già insieme, «Elimina» toglie solo il pacchetto in uso', async ({
		page
	}) => {
		// uno stato che l'app non crea da sola (il Whisper si toglie allo scaricamento), ma che «Elimina» non deve interpretare
		await apri(
			page,
			{ installati: ['whisper-small-int8', 'parakeet-tdt-v3-int8', 'supertonic-3-int8'] },
			'barra',
			false
		);
		await expect(page.locator('.pacchetto__stato')).toContainText('Pronta · 587 MB sul computer');
		await page.getByRole('button', { name: 'Elimina il pacchetto voce' }).click();
		await expect(page.locator('.pacchetto__stato')).toContainText('Da scaricare');
		const tolti = (await chiamate(page, 'voice_model_delete')).map((c) => c.args?.id);
		expect([...tolti].sort()).toEqual(['parakeet-tdt-v3-int8', 'supertonic-3-int8']);
	});
});

test.describe('un pacchetto solo, al telefono', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('col tocco: la riga del peso e l’avviso del computer al limite stanno nella finestra, senza scorrere di lato', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await apri(page, { debole: true }, 'telefono');
		const frase = page.locator('.pacchetto .pacchetto__frase');
		await expect(frase).toHaveText(AL_LIMITE);
		await expect(page.locator('.pacchetto__stato')).toContainText(PESO_PACCHETTO);
		const m = await page.evaluate(() => {
			const f = document.querySelector('.pacchetto .pacchetto__frase')!.getBoundingClientRect();
			const b = document.querySelector('.pacchetto__stato button')!.getBoundingClientRect();
			return {
				fraseInVista: f.left >= -0.5 && f.right <= innerWidth + 0.5,
				altezzaDelComando: b.height,
				scorreDiLato: document.documentElement.scrollWidth > innerWidth
			};
		});
		expect(m.fraseInVista, 'la frase sta nella finestra').toBe(true);
		expect(m.altezzaDelComando, 'altezza del bersaglio').toBeGreaterThanOrEqual(32);
		expect(m.scorreDiLato).toBe(false);
		await expectNoPageA11yViolations(page);
		await SCARICA(page).tap();
		await expect(ANNULLA(page)).toBeVisible();
		expect(errori, 'errori della pagina').toEqual([]);
	});
});
