import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { curriculum, pdf } from '../fixtures/documenti';
import {
	chiamate,
	clicNotifica,
	computer,
	MODELLI_CON_LIVELLI,
	notificheDelSistema
} from './computer';
import {
	avvisiNonCopronoLeTestate,
	campo,
	conversazione,
	erroriDellaPagina,
	foto
} from './percorsi';

// Persona 2 — chi usa la tastiera e il lettore di schermo (docs/product/persona-review.md, lente «Accessibilità»):
// non usa il mouse, ascolta ciò che l'app annuncia, tiene il testo grande e il movimento ridotto. Lo stesso percorso
// della persona non aziendale, fatto solo con Tab, Invio ed Esc: a ogni passo si controlla dove sta il fuoco, che cosa
// annuncia l'app, e l'accessibilità della schermata.

const PERSONA = 'tastiera-lettore';

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

/** Che cosa ha il fuoco: il ruolo, il nome accessibile, e se l'anello si vede. */
function fuoco(page: Page) {
	return page.evaluate(() => {
		const el = document.activeElement as HTMLElement | null;
		if (!el || el === document.body) return { nome: '', ruolo: '', anello: false };
		const etichetta =
			el.getAttribute('aria-label') ??
			(el.id ? document.querySelector(`label[for="${el.id}"]`)?.textContent : null) ??
			el.textContent ??
			'';
		return {
			nome: etichetta.replace(/\s+/g, ' ').trim(),
			ruolo: el.getAttribute('role') ?? el.tagName.toLowerCase(),
			anello: el.matches(':focus-visible')
		};
	});
}

/** Tab finché il fuoco arriva a ciò che si chiama così (come fa chi naviga da tastiera), al massimo 40 volte. */
async function tabFino(page: Page, nome: string | RegExp): Promise<void> {
	const va = (n: string) => (typeof nome === 'string' ? n === nome : nome.test(n));
	for (let i = 0; i < 40; i++) {
		await page.keyboard.press('Tab');
		const f = await fuoco(page);
		if (va(f.nome)) {
			expect(f.anello, `l'anello del fuoco su «${f.nome}» si vede`).toBe(true);
			return;
		}
	}
	throw new Error(`con Tab il fuoco non arriva mai a «${String(nome)}»`);
}

/** Maiusc+Tab finché il fuoco torna a ciò che si chiama così (ciò che sta appena sopra), al massimo 20 volte. */
async function tabIndietroFino(page: Page, nome: string | RegExp): Promise<void> {
	const va = (n: string) => (typeof nome === 'string' ? n === nome : nome.test(n));
	for (let i = 0; i < 20; i++) {
		await page.keyboard.press('Shift+Tab');
		const f = await fuoco(page);
		if (va(f.nome)) {
			expect(f.anello, `l'anello del fuoco su «${f.nome}» si vede`).toBe(true);
			return;
		}
	}
	throw new Error(`con Maiusc+Tab il fuoco non arriva mai a «${String(nome)}»`);
}

/** Che cosa ha annunciato l'app nelle sue regioni vive. */
const annunci = (page: Page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('[role=status], [role=alert], [aria-live]')]
			.map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '')
			.filter(Boolean)
			.join(' | ')
	);

test('dal primo avvio alla risposta e alle Impostazioni, solo con la tastiera', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'large'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: false },
			// un opencode vecchio (#378): non si usa, e si dice come si aggiorna
			opencode: { installata: true, collegata: true, versione: '1.0.3' }
		}
	});
	await page.goto('/');

	// il testo grande è applicato dall'inizio
	await expect
		.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-misura')))
		.toBe('125');

	// il benvenuto: la ricerca delle AI finisce, la riga di Claude dice che manca l'accesso
	const benvenuto = page.getByRole('heading', { level: 1, name: 'Benvenuto in Reasonance' });
	await expect(benvenuto).toBeVisible();
	await expect(page.locator('.ai-riga[data-stato="cerca"]')).toHaveCount(0);
	await expectNoPageA11yViolations(page);
	await tabFino(page, 'Collega Claude Code');
	await foto(page, PERSONA, '01-benvenuto');
	await page.keyboard.press('Enter');

	// «Collega»: il fuoco segue il passo di adesso, un passo alla volta
	const f = page.getByRole('dialog', { name: 'Collega Claude Code' });
	await expect(f).toBeVisible();
	const apri = f.getByRole('button', { name: 'Apri la pagina' });
	await expect(apri).toBeFocused();
	await expectNoPageA11yViolations(page);
	await page.keyboard.press('Enter');
	const codice = f.getByRole('textbox', { name: "Il codice della pagina d'accesso" });
	await expect(codice).toBeFocused();
	await page.keyboard.type('4/0Ab-codice-della-pagina');
	await tabFino(page, 'Collega');
	await page.keyboard.press('Enter');
	await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
	await expect.poll(() => annunci(page)).toMatch(/collegata/i);
	await foto(page, PERSONA, '02-collegata');

	// aperta dal benvenuto, in fondo c'è «Usa Claude»
	await tabFino(page, 'Usa Claude');
	await page.keyboard.press('Enter');
	await expect(f).toBeHidden();
	await expect(benvenuto).toHaveCount(0);
	await expectNoPageA11yViolations(page);

	// la domanda: Tab fino al campo, si scrive, Invio manda
	await tabFino(page, 'La tua domanda');
	await page.keyboard.type('Fammi una pagina per il mio ristorante');
	await page.keyboard.press('Enter');
	// il nome della cartella: il campo è già scelto, Invio conferma
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await expect(cartella.getByRole('textbox', { name: 'Nome della cartella' })).toBeFocused();
	await page.keyboard.press('Enter');

	// mentre lavora la conversazione è occupata; alla fine lo si annuncia
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect.poll(() => annunci(page)).toContain('Risposta completata.');
	await expect(page.getByText(/Fatto: la pagina è pronta/).first()).toBeVisible();
	await foto(page, PERSONA, '03-risposta');
	await expectNoPageA11yViolations(page);

	// i file della risposta (#376): le figurine e i nomi sono pulsanti veri, col nome e dove si aprono (D11); Invio apre
	// l'immagine nella cartella del risultato
	await campo(page).focus();
	await page.keyboard.type('Scrivimi una relazione sui cani, con due immagini');
	await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await campo(page).focus();
	// all'indietro dal campo: le miniature (sotto la riga dei file), poi i nomi dei file
	await tabIndietroFino(page, 'Miniatura: cane.png, si apre qui');
	await tabIndietroFino(page, /^Disputatio_Canina\.docx( \+\d+)?, con il programma del computer$/);
	await campo(page).focus();
	await tabIndietroFino(page, 'Miniatura: cane.png, si apre qui');
	await page.keyboard.press('Enter');
	await expect(page.locator('#palco').getByRole('img', { name: 'cane.png' })).toBeVisible();
	await foto(page, PERSONA, '03b-immagine');
	await expectNoPageA11yViolations(page);

	// un link web nella risposta (#379): prima non ci si arrivava da tastiera; ora Maiusc+Tab, Invio, e si apre nel
	// browser
	await campo(page).focus();
	await tabIndietroFino(page, 'sito della FCI');
	await page.keyboard.press('Enter');
	await expect
		.poll(async () => (await chiamate(page, 'plugin:opener|open_url')).map((c) => c.args?.url))
		.toContain('https://www.fci.be/it/');
	await foto(page, PERSONA, '03c-link');

	// «Torna a prima di questa risposta» (#353): «tutto rosso» non le piace. Maiusc+Tab fino al pulsante, Invio; la
	// conferma ha il fuoco su «Annulla» e si legge; Tab porta a «Torna a prima», Invio; l'esito lo annuncia l'avviso, e il
	// fuoco va al pulsante che prende il posto di quello premuto
	await campo(page).focus();
	await page.keyboard.type('Fai tutto rosso');
	await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await campo(page).focus();
	await tabIndietroFino(page, 'Torna a prima di questa risposta');
	await page.keyboard.press('Enter');
	// la conferma sta nella scheda del punto della linea, e il fuoco è su «Sì, torna alle …» (porting, passo 3)
	const ritorno = page.locator('#scheda[data-aperta]');
	await expect(ritorno.getByRole('button', { name: /^Sì, torna alle/ })).toBeFocused();
	await expect(ritorno).toContainText('1 file torna come prima: index.html.');
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, '03d-ritorno');
	await page.keyboard.press('Enter');
	await expect(ritorno).toBeHidden();
	await expect
		.poll(() => annunci(page))
		.toMatch(/Sei tornato a com'era alle \d\d:\d\d\. Puoi annullare il ritorno\./);
	// il pulsante premuto non c'è più: il fuoco va a quello che ha preso il suo posto, «Annulla il ritorno», nella riga in
	// fondo alla conversazione che dice a che ora i file sono tornati (#381, percorso P6)
	await expect.poll(async () => (await fuoco(page)).nome).toBe('Annulla il ritorno');
	await expect(conversazione(page).locator('li.evento-riga[data-ritorno-di]').last()).toContainText(
		/Sei tornato a com'era alle \d\d:\d\d\./
	);
	// ci ripensa: Invio, e il ritorno si annulla subito (P7): niente finestra, la riga lo dice, il fuoco va al campo
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(conversazione(page).locator('li.evento-riga[data-ritorno-di]').last()).toContainText(
		/Ritorno annullato alle \d\d:\d\d/
	);
	await expect
		.poll(() => annunci(page))
		.toContain('Ritorno annullato. I file sono di nuovo come prima del ritorno.');
	await expect.poll(async () => (await fuoco(page)).nome).toBe('La tua domanda');

	// le Impostazioni con la scorciatoia, e si chiudono con Esc tornando dove si era
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	const impostazioni = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(impostazioni).toBeVisible();
	await expectNoPageA11yViolations(page);
	// il suo opencode è vecchio (#378): la riga lo dice, e «Come si aggiorna» si raggiunge con Tab
	await expect(impostazioni.locator('.ai-riga').filter({ hasText: 'opencode' })).toContainText(
		'serve almeno la 1.17.12'
	);
	await tabFino(page, 'Come si aggiorna opencode');
	await foto(page, PERSONA, '04-impostazioni');
	// una chiave API, solo con la tastiera: «Aggiungi una chiave», il fuoco su «‹ La tua AI», i fornitori con le frecce
	await tabFino(page, 'Aggiungi una chiave');
	await page.keyboard.press('Enter');
	await expect(impostazioni.getByRole('region', { name: 'Aggiungi una chiave' })).toBeVisible();
	await expect.poll(async () => (await fuoco(page)).nome).toBe('La tua AI');
	await tabFino(page, /^OpenAI|^Anthropic/);
	await page.keyboard.press('ArrowRight');
	const fornitori = impostazioni.getByRole('radiogroup', { name: 'Fornitore' });
	const scelto = fornitori.locator('[aria-checked="true"]');
	await expect.poll(async () => (await fuoco(page)).nome).toBe(await scelto.innerText());
	await tabFino(page, 'La chiave');
	await tabFino(page, 'Prova e salva');
	await page.keyboard.press('Enter');
	// vuota: l'errore si dice e il fuoco torna nel campo
	await expect(impostazioni.getByRole('alert')).toContainText('Il campo della chiave è vuoto');
	await expect.poll(async () => (await fuoco(page)).nome).toBe('La chiave');
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, '05-chiave');
	await page.keyboard.press('Escape');
	await expect(impostazioni).toBeHidden();
	await expect(campo(page)).toBeFocused();

	expect(errori, 'errori della pagina').toEqual([]);
});

// D23 e D24 (percorso-v1.5.1): Collega di Codex, con due modi, solo con la tastiera; la chiave rifiutata detta sul suo
// passo con la frase breve; «Vedi i dettagli» apre il registro sopra Collega con il fuoco sulla riga, che si legge da
// tastiera; Esc torna a Collega sul comando di prima, poi chiude.
test('Collega con due modi e il registro da un errore, solo con la tastiera', async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			codex: { installata: true, collegata: false }
		},
		chiaviValide: ['sk-proj-giusta']
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await tabFino(page, 'Collega Codex');
	await page.keyboard.press('Enter');

	const f = page.getByRole('dialog', { name: 'Collega Codex' });
	await expect(f).toBeVisible();
	await expect.poll(() => annunci(page)).toContain('Collega Codex. Come accedi.');
	// «Come accedi»: un gruppo di scelta, il fuoco sul modo segnato, le frecce lo cambiano
	const account = f.getByRole('radio', { name: /Con il tuo account ChatGPT/ });
	await expect(account).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(f.getByRole('radio', { name: /Con una chiave OpenAI/ })).toBeFocused();
	await expectNoPageA11yViolations(page);
	await tabFino(page, 'Continua');
	await page.keyboard.press('Enter');
	const chiave = f.getByRole('textbox', { name: 'La chiave' });
	await expect(chiave).toBeFocused();
	await page.keyboard.type('sk-proj-sbagliata-0123456789');
	await page.keyboard.press('Enter');
	await expect(f.getByRole('alert')).toHaveText('La chiave non è stata accettata.');
	await expect(chiave).toBeFocused();
	await expect(chiave).toHaveAttribute('aria-invalid', 'true');
	await foto(page, PERSONA, '10-collega-chiave-rifiutata');

	await tabFino(page, 'Vedi i dettagli');
	await page.keyboard.press('Enter');
	const riga = imp.locator('.registro__riga[data-indicata]');
	await expect(riga.locator('.registro__apri')).toBeFocused();
	await expect(riga.locator('.registro__apri')).toHaveAttribute('aria-expanded', 'true');
	await expect.poll(() => annunci(page)).toMatch(/Registro\. La riga delle \d\d:\d\d è aperta/);
	await expect(riga.locator('.registro__vero')).not.toContainText('sk-proj-sbagliata');
	// il dettaglio si raggiunge con Tab (scorre), poi «Copia questa riga»
	await page.keyboard.press('Tab');
	await expect(riga.locator('.registro__vero')).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(riga.getByRole('button', { name: 'Copia questa riga' })).toBeFocused();
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, '11-registro-dal-collega');

	// Esc chiude il registro, che stava sopra Collega: le Impostazioni, che stavano sotto di lei, non si chiudono (#392)
	await page.keyboard.press('Escape');
	await expect(imp.getByRole('region', { name: 'Registro' })).toBeHidden();
	await expect(imp).toBeVisible();
	await expect(f.getByRole('button', { name: 'Vedi i dettagli' })).toBeFocused();
	// la chiave giusta: collegata
	await tabIndietroFino(page, 'La chiave');
	await page.keyboard.press('Control+a');
	await page.keyboard.type('sk-proj-giusta');
	await page.keyboard.press('Enter');
	await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(f).toBeHidden();
	// le Impostazioni, sotto Collega, restano com'erano; un altro Esc le chiude
	await expect(imp).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(imp).toBeHidden();
});

// #405 (09/12/2026): un secondo accesso a Codex sullo stesso computer annulla il primo («Error logging in: Login cancelled»).
// Chi usa la tastiera e il lettore di schermo non vede il rosso: deve SENTIRE perché non è riuscito e che cosa fare (due righe,
// tutte e due annunciate), e il fuoco va a «Riprova», che con Invio riparte; poi collegata. Le righe della CLI sono quelle vere.
test('Collega di Codex annullato da un altro accesso, solo con la tastiera: si sente perché e che cosa fare, e Invio su «Riprova» riparte', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			codex: { installata: true, collegata: false }
		},
		loginCade: { codex: 'annullato' }
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await page.keyboard.press('Control+,');
	await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	await tabFino(page, 'Collega Codex');
	await page.keyboard.press('Enter');
	const f = page.getByRole('dialog', { name: 'Collega Codex' });
	await expect(f).toBeVisible();
	// il modo con l'account ChatGPT è già segnato: «Continua»
	await expect(f.getByRole('radio', { name: /Con il tuo account ChatGPT/ })).toBeFocused();
	await tabFino(page, 'Continua');
	await page.keyboard.press('Enter');
	// la pagina d'accesso si apre da tastiera, e la persona passa al browser
	const apri = f.getByRole('button', { name: "Apri la pagina d'accesso" });
	await expect(apri).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(f.getByText(/Ricontrollo ogni 3 secondi/)).toBeVisible();

	// intanto, in un terminale, parte un altro `codex login`: questo si annulla
	await page.evaluate(() =>
		(window as unknown as { __altroAccessoAvviato: (c: string) => void }).__altroAccessoAvviato(
			'codex'
		)
	);
	const titolo =
		'Non sono riuscito a collegare Codex perché su questo computer è iniziato un altro accesso.';
	const frase = 'Chiudi la finestra in cui hai avviato l’altro accesso e riprova.';
	await expect(f.getByRole('alert')).toHaveText([titolo, frase]);
	// il lettore di schermo ha le due righe nelle sue regioni vive, e non le parole della CLI
	const sentito = await annunci(page);
	expect(sentito).toContain(titolo);
	expect(sentito).toContain(frase);
	expect(sentito).not.toContain('Login cancelled');
	// il fuoco è su «Riprova», col suo anello
	const riprova = f.getByRole('button', { name: 'Riprova' });
	await expect(riprova).toBeFocused();
	expect((await fuoco(page)).anello).toBe(true);
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, '12-collega-codex-annullato');

	// «Vedi i dettagli» e «Un altro modo» si raggiungono con Tab, in quest'ordine
	// (c'è anche un «Un altro modo» in «Come accedi»: qui si cerca quello del passo che ha l'errore)
	const delPasso = f.locator('.passo-c[data-stato="errore"]');
	await page.keyboard.press('Tab');
	await expect(delPasso.getByRole('button', { name: 'Un altro modo' })).toBeFocused();
	await page.keyboard.press('Tab');
	await expect(delPasso.getByRole('button', { name: 'Vedi i dettagli' })).toBeFocused();
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('Shift+Tab');
	await expect(riprova).toBeFocused();

	// chiuso l'altro accesso: Invio su «Riprova», e il browser finisce
	await page.keyboard.press('Enter');
	await expect(f.getByRole('alert')).toHaveCount(0);
	await expect(apri).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(f).toBeHidden();
});

// Porting, passo 5b (percorso-v1.6, P12): sul portatile col testo al 200% lo spazio vero è di 42 × 24rem. Prima la
// finestra restava a due colonne e la conversazione aveva zero righe; adesso prende la forma stretta: una colonna, il
// risultato a tutto schermo con «Torna alla chat». Con Ctrl − torna a due colonne e il fuoco resta nel campo.
test('sul portatile col testo al 200%: una colonna, il risultato e ritorno, solo con la tastiera', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.setViewportSize({ width: 1366, height: 768 });
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-font-size', 'double');
	});
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await expect(page.locator('html')).toHaveAttribute('data-stretta', '');
	await expect(campo(page)).toBeVisible();
	await expect(page.locator('form.campo .campo__nota')).not.toHaveText(/^Controllo/);

	await tabFino(page, 'La tua domanda');
	await page.keyboard.type('Fammi una pagina per il mio ristorante');
	await page.keyboard.press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await expect(cartella.getByRole('textbox', { name: 'Nome della cartella' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	// la domanda si legge (la finestra arriva sull'ultima richiesta) e il campo resta in vista
	await expect(
		conversazione(page).locator('li.turno').last().locator('.turno__domanda')
	).toBeInViewport();
	await expect(campo(page)).toBeInViewport();
	await foto(page, PERSONA, '20-testo-200-portatile');

	// il risultato: dalla testa, a tutto schermo; «Torna alla chat» ridà il campo
	await campo(page).focus();
	await tabIndietroFino(page, /^La pagina$/);
	await page.keyboard.press('Enter');
	const palco = page.locator('#palco');
	await expect(palco).toBeVisible();
	await expect(palco.getByRole('button', { name: 'Torna alla chat' })).toBeFocused();
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, '21-testo-200-risultato');
	await page.keyboard.press('Enter');
	await expect(palco).toBeHidden();
	await expect(campo(page)).toBeFocused();

	// Ctrl − fino al 150%: a 1366×768 sono 57 × 32rem, due colonne; il fuoco resta nel campo
	await page.keyboard.press('Control+-');
	await page.keyboard.press('Control+-');
	await expect(page.locator('html')).toHaveAttribute('data-misura', '150');
	await expect(page.locator('html')).not.toHaveAttribute('data-stretta', '');
	await expect(campo(page)).toBeFocused();
	await expect(palco).toBeVisible();
	expect(errori).toEqual([]);
});

// #355: chi usa la tastiera e il lettore di schermo. L'interruttore «Notifiche del sistema» in Voce e lettura si
// raggiunge con Tab, dice il suo nome, la sua nota e il suo stato, e cambia con la barra spaziatrice; la notifica che
// parte si legge come una frase intera (titolo e testo, senza segni); dopo il clic il fuoco è nel campo della domanda.
test('le notifiche del sistema: l’interruttore da tastiera e la notifica letta come una frase', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-font-size', 'large');
	});
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		notifiche: { dietro: true }
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();

	// Voce e lettura con Tab e Invio; poi fino all'interruttore
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await tabFino(page, 'Voce e lettura');
	await page.keyboard.press('Enter');
	// l'interruttore prende il nome dal suo titolo (aria-labelledby): lo si riconosce da lì
	const suInterruttore = () =>
		page.evaluate(
			() => document.activeElement?.getAttribute('aria-labelledby') === 'notifiche-titolo'
		);
	for (let i = 0; i < 40 && !(await suInterruttore()); i++) await page.keyboard.press('Tab');
	expect(await suInterruttore(), 'con Tab il fuoco arriva all’interruttore').toBe(true);
	expect((await fuoco(page)).ruolo).toBe('switch');
	expect((await fuoco(page)).anello, 'l’anello del fuoco si vede').toBe(true);
	const interruttore = imp.getByRole('switch', { name: 'Notifiche del sistema' });
	await expect(interruttore).toHaveAttribute('aria-checked', 'true');
	await expect(interruttore).toHaveAccessibleDescription(
		"quando l'AI finisce o si ferma e Reasonance è dietro altre finestre"
	);
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, '12-notifiche-interruttore');
	// la barra spaziatrice lo spegne e lo riaccende, e il fuoco resta lì
	await page.keyboard.press('Space');
	await expect(interruttore).toHaveAttribute('aria-checked', 'false');
	expect(await suInterruttore(), 'il fuoco resta sull’interruttore').toBe(true);
	await page.keyboard.press('Space');
	await expect(interruttore).toHaveAttribute('aria-checked', 'true');
	await page.keyboard.press('Escape');
	await expect(imp).toBeHidden();
	await expect(campo(page)).toBeFocused();

	// la domanda, e il lavoro finisce a finestra dietro: la notifica, letta tutta d'un fiato
	await page.keyboard.type('Fammi una pagina per il mio ristorante');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog', { name: 'Come chiamo la cartella?' })).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	const [notifica] = await notificheDelSistema(page);
	const letta = `${notifica!.titolo}. ${notifica!.testo}`;
	expect(letta).toBe(
		'Claude ha finito in Pagina per il mio ristorante. Fatto: 1 azione, 1 file cambiato.'
	);
	expect(letta, 'niente segni che un lettore leggerebbe ad alta voce').not.toMatch(/[<>{}[\]#*_|]/);

	// il clic, con le Impostazioni aperte: non si chiudono da sole (può esserci una chiave a metà) e il fuoco resta
	// dentro; chiuse con Esc, il fuoco torna nel campo della chat della notifica
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	await expect(imp).toBeVisible();
	await clicNotifica(page, notifica!.chat);
	await expect(imp).toBeVisible();
	expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true);
	await page.keyboard.press('Escape');
	await expect(imp).toBeHidden();
	await expect(campo(page)).toBeFocused();
	expect(errori, 'errori della pagina').toEqual([]);
});

// «Reasonance fra gli autori dei commit» (10/12/2026, `percorso-v1.8.19`, F24) solo con la tastiera: la riga sta in Progetti, l'interruttore
// prende il nome dal titolo e la descrizione dalla nota (è ciò che il lettore di schermo dice), Spazio lo spegne e lo riaccende, il fuoco
// resta lì (la riga non si ridisegna), l'anello si vede anche col testo grande, e Esc rende il fuoco al campo.
test('«Reasonance fra gli autori dei commit» da tastiera: Tab, il nome e la nota letti, Spazio, e il fuoco resta', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-font-size', 'large');
	});
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await expect(campo(page)).toBeVisible();

	await campo(page).focus();
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await tabFino(page, 'Progetti');
	await page.keyboard.press('Enter');
	await expect(imp.getByRole('region', { name: 'Progetti' })).toBeVisible();
	const suInterruttore = () =>
		page.evaluate(
			() => document.activeElement?.getAttribute('aria-labelledby') === 'coautore-titolo'
		);
	for (let i = 0; i < 40 && !(await suInterruttore()); i++) await page.keyboard.press('Tab');
	expect(await suInterruttore(), 'con Tab il fuoco arriva all’interruttore').toBe(true);
	expect((await fuoco(page)).ruolo).toBe('switch');
	expect((await fuoco(page)).anello, 'l’anello del fuoco si vede').toBe(true);
	const interruttore = imp.getByRole('switch', { name: 'Reasonance fra gli autori dei commit' });
	await expect(interruttore).toHaveAttribute('aria-checked', 'true');
	await expect(interruttore).toHaveAccessibleDescription(
		"Quando l'AI salva il lavoro con Git, Reasonance compare come coautore accanto a te. Vale per le chat che cominci da ora."
	);
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, '13-coautore-interruttore');
	// Spazio lo spegne e lo riaccende, e il fuoco resta lì (è ciò che il lettore di schermo sente: «non selezionato», «selezionato»)
	await page.keyboard.press('Space');
	await expect(interruttore).toHaveAttribute('aria-checked', 'false');
	expect(await suInterruttore(), 'il fuoco resta sull’interruttore').toBe(true);
	await foto(page, PERSONA, '14-coautore-spento');
	await page.keyboard.press('Space');
	await expect(interruttore).toHaveAttribute('aria-checked', 'true');
	expect(await suInterruttore(), 'il fuoco resta sull’interruttore').toBe(true);
	await page.keyboard.press('Escape');
	await expect(imp).toBeHidden();
	await expect(campo(page)).toBeFocused();
	expect(errori, 'errori della pagina').toEqual([]);
});

// «Guarda com'era» (#387) solo con la tastiera, e a voce: il fuoco sul punto apre la scheda; «Guarda com'era» è nel giro
// del Tab; l'app annuncia che cosa si guarda e come tornare; Esc è una cosa sola per volta (prima la scheda, poi il
// passato); tornando ad adesso il fuoco sta dove la persona lo aveva, e nessun comando sparisce da sotto.
test('guarda com’era solo con la tastiera: gli annunci, il fuoco, Esc una cosa per volta', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60
	});
	await page.goto('/');
	for (const testo of ['Fammi una pagina per il mio ristorante', 'Fai tutto rosso']) {
		await campo(page).focus();
		await page.keyboard.type(testo);
		await page.keyboard.press('Enter');
		const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
		if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	}
	const punti = page.locator('section.linea button.segno[data-punto]');
	await expect(punti).toHaveCount(2);
	const palco = page.locator('#palco');
	const scheda = page.locator('#scheda[data-aperta]');
	const annunci = page.locator('[data-annunciatore]');

	// il fuoco arriva sull'ultimo punto (un solo punto nel giro del Tab, le frecce fra i punti): la scheda si apre
	await punti.nth(1).focus();
	await expect(scheda).toBeVisible();
	await expect(punti.nth(1)).toHaveAttribute(
		'aria-label',
		/^\d\d:\d\d, prima di «Tutto rosso»\. Invio per vedere com'era$/
	);
	await page.keyboard.press('ArrowLeft');
	await expect(punti.nth(0)).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await expect(punti.nth(1)).toBeFocused();

	// Tab porta dalla linea ai comandi della scheda: «Guarda com'era» per primo; Invio guarda
	await page.keyboard.press('Tab');
	await expect(scheda.getByRole('button', { name: "Guarda com'era" })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(palco).toHaveAttribute('data-passato', '');
	await expect(annunci).toContainText(
		/Guardi com'era alle \d\d:\d\d\. Esc per tornare ad adesso\./
	);
	// il punto guardato dice a voce come tornare («Invio per tornare ad adesso»), non ciò che sta già facendo
	await expect(punti.nth(1)).toHaveAttribute(
		'aria-label',
		/lo stai guardando com'era\. Invio per tornare ad adesso$/
	);
	// la scheda ora dice «Torna ad adesso» sullo stesso comando: il fuoco non cade nel vuoto
	await expect(scheda.getByRole('button', { name: 'Torna ad adesso' })).toBeFocused();
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, '30-com-era-da-tastiera');

	// Esc: una cosa sola. Prima la scheda del punto (il fuoco torna al punto), poi il passato
	await page.keyboard.press('Escape');
	await expect(scheda).toHaveCount(0);
	await expect(punti.nth(1)).toBeFocused();
	await expect(palco).toHaveAttribute('data-passato', '');
	await page.keyboard.press('Escape');
	await expect(palco).not.toHaveAttribute('data-passato', '');
	await expect(annunci).toContainText("Di nuovo com'è adesso.");
	await expect(punti.nth(1)).toBeFocused();
	expect(errori).toEqual([]);
});

// #356: la domanda dell'agente, solo con la tastiera e a voce. Quando Claude chiede, il fuoco sta nel campo (che si chiama «La
// tua risposta a Claude»), il lettore sente «Claude ti chiede una cosa: rispondi nel campo» (le parole della domanda le ha già
// lette la risposta), la carta si legge come una frase e non ha niente da toccare (nessun pulsante, nessun collegamento): si
// risponde scrivendo e premendo Invio. Maiusc+Tab porta fuori dal campo senza trappole.
test('la domanda dell’agente solo con la tastiera: il fuoco nel campo, le parole annunciate, si risponde scrivendo', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await campo(page).focus();
	await page.keyboard.type('Aggiungi il modulo anche in inglese');
	await page.keyboard.press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });

	const carta = page.locator('#turni .turno__chiede');
	await expect(carta).toBeVisible();
	// il fuoco è nel campo, col suo nome nuovo, e l'anello si vede
	expect(await fuoco(page)).toMatchObject({ nome: 'La tua risposta a Claude', ruolo: 'textarea' });
	// il lettore: lo stato dice che chiede, l'annunciatore dice dove rispondere, il punto dice che aspetta
	await expect(
		page.getByRole('status').filter({ hasText: 'Claude ti chiede una cosa.' })
	).toHaveCount(1);
	await expect(page.locator('.annunci')).toContainText(
		'Claude ti chiede una cosa: rispondi nel campo.'
	);
	await expect(page.locator('.segno[data-aspetta]')).toHaveAttribute(
		'aria-label',
		/aspetta la tua risposta/
	);
	// la carta è una frase, senza niente da toccare
	await expect(carta).toContainText('Claude ti chiede: Il modulo in inglese');
	expect(
		await carta.evaluate((c) => c.querySelectorAll('button, a, input, [tabindex]').length)
	).toBe(0);
	await foto(page, PERSONA, '40-la-domanda-dell-agente');
	await expectNoPageA11yViolations(page);

	// Maiusc+Tab porta fuori dal campo (la linea, i comandi), e Tab torna al campo: nessuna trappola
	await page.keyboard.press('Shift+Tab');
	expect((await fuoco(page)).nome).not.toBe('La tua risposta a Claude');
	await tabFino(page, 'La tua risposta a Claude');

	// scrive e preme Invio: la risposta parte com'è
	await page.keyboard.type('Nella stessa pagina');
	await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(page.locator('#turni')).toContainText('Ricevuto: «Nella stessa pagina».');
	// risposta la domanda, la carta resta (decisione dell'08/12/2026, giudizio b8) senza la riga che aspetta; l'esito dice «Ti ha chiesto»,
	// e il lettore di schermo sente le stesse parole (sono testo del turno, nell'albero di accessibilità)
	await expect(carta).toHaveCount(1);
	await expect(carta).not.toContainText('aspetta');
	await expect(page.getByText('Ti ha chiesto', { exact: true })).toHaveCount(1);
	await expect(page.getByText('Fatto', { exact: true })).toHaveCount(1);
	expect(await fuoco(page)).toMatchObject({ nome: 'La tua domanda' });
	expect(errori, 'errori della pagina').toEqual([]);
});

// #388: chi usa la tastiera e il lettore di schermo guarda un documento: l'albero, l'invito «Apri con il programma del
// computer», e la finestra dell'anteprima, che ha un nome, un anello del fuoco, si scorre con le frecce e non è una trappola.
test('un documento da guardare: albero, anteprima nominata e scorrevole, senza trappole per il fuoco', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		documenti: {
			'curriculum.pdf': { byte: Buffer.from(pdf({ pagine: 4 })).toString('base64') },
			'curriculum.docx': { byte: Buffer.from(await curriculum()).toString('base64') }
		}
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await campo(page).focus();
	await page.keyboard.type('Preparami le anteprime dei documenti');
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog', { name: 'Come chiamo la cartella?' })).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });

	// «La cartella» e il file, con Tab e Invio
	// le schede del risultato sono un gruppo con una sola tappa (la scelta): si arriva a «La pagina» e la freccia sceglie «La cartella»
	await tabFino(page, /^La pagina$/);
	await page.keyboard.press('ArrowRight');
	await expect(page.locator('#palco').getByRole('tab', { name: 'La cartella' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await tabFino(page, /^curriculum\.pdf/);
	await page.keyboard.press('Enter');
	// l'app annuncia che l'anteprima c'è (le pagine arrivano subito, il lettore la trova pronta)
	await expect.poll(() => annunci(page)).toContain('Anteprima di curriculum.pdf pronta.');
	const palco = page.locator('#palco');
	const apri = palco.getByRole('button', { name: 'Apri con il programma del computer' });
	await expect(apri).toBeVisible();
	// Tab fino al bottone, poi alla finestra dell'anteprima: ha un nome, un ruolo e l'anello
	await tabFino(page, 'Apri con il programma del computer');
	await tabFino(page, 'Anteprima di curriculum.pdf');
	const f = await fuoco(page);
	expect(f.ruolo).toBe('region');
	expect(f.anello, "l'anello del fuoco sulla finestra dell'anteprima").toBe(true);
	await expectNoPageA11yViolations(page);
	// le frecce scorrono la finestra, e le pagine si disegnano da sole
	const finestra = palco.getByRole('region', { name: 'Anteprima di curriculum.pdf' });
	// scorre una cosa sola (#436, punto 14): il riquadro, o (sotto l'altezza utile del disegno) il pannello che lo contiene
	const scorre = () =>
		finestra.evaluate((e) => {
			const chi = getComputedStyle(e).overflowY === 'visible' ? e.closest('.lettore__corpo')! : e;
			return chi.scrollTop;
		});
	const prima = await scorre();
	for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
	await expect.poll(scorre).toBeGreaterThan(prima);
	await foto(page, PERSONA, '13-anteprima-pdf');
	// non è una trappola: Tab esce dalla finestra, e Maiusc+Tab ci torna
	await page.keyboard.press('Tab');
	expect((await fuoco(page)).nome).not.toBe('Anteprima di curriculum.pdf');
	await tabIndietroFino(page, 'Anteprima di curriculum.pdf');

	// il Word: la cornice è nominata; il fuoco ci passa e ne esce
	// l'albero ha una sola tappa (il file scelto): da lì la freccia in giù porta al documento Word (nel computer finto l'elenco è nell'ordine in cui l'AI ha scritto i file), e Invio lo apre
	await tabIndietroFino(page, /^curriculum\.pdf/);
	await page.keyboard.press('ArrowDown');
	expect((await fuoco(page)).nome).toMatch(/^curriculum\.docx/);
	await page.keyboard.press('Enter');
	const cornice = palco.locator('iframe[title="Anteprima di curriculum.docx"]');
	await expect(cornice).toBeVisible();
	await expect(
		page.frameLocator('iframe[title="Anteprima di curriculum.docx"]').getByText('Maria Rossi')
	).toBeVisible();
	await tabFino(page, 'Apri con il programma del computer');
	// il fuoco entra nella cornice (è una tappa, con il suo titolo) e ne esce con Tab: la cornice non è una trappola
	const suCornice = () => page.evaluate(() => document.activeElement?.tagName === 'IFRAME');
	for (let i = 0; i < 6 && !(await suCornice()); i++) await page.keyboard.press('Tab');
	expect(await suCornice(), 'con Tab il fuoco arriva alla cornice del documento').toBe(true);
	expect(await page.evaluate(() => document.activeElement?.getAttribute('title'))).toBe(
		'Anteprima di curriculum.docx'
	);
	for (let i = 0; i < 6 && (await suCornice()); i++) await page.keyboard.press('Tab');
	expect(await suCornice(), 'con Tab il fuoco esce dalla cornice').toBe(false);
	await foto(page, PERSONA, '14-anteprima-word');
	expect(
		errori.filter((e) => !/document is sandboxed/.test(e)),
		'errori della pagina'
	).toEqual([]);
});

// #382 e #287: chi usa la tastiera lascia una chat che sta lavorando. L'elenco lo dice prima (e il lettore lo sente),
// «Cambia lo stesso» si raggiunge con Tab e si preme con Invio; tornandoci c'è la risposta a metà, la frase che dice che si
// è fermata, e «Riprova» si raggiunge e si preme da tastiera; ricaricando l'app si torna nella chat in cui si era.
test('lasciare una chat che lavora, solo con la tastiera: l’elenco lo dice, «Cambia lo stesso» con Tab, e al ritorno «Riprova»', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 300 });
	await page.goto('/');
	const finita = async () =>
		expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
	const apriElenco = async () => {
		await page.locator('.testata__progetto').focus();
		await page.keyboard.press('Enter');
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: /^Tutte le chat/ })
			.focus();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('complementary', { name: 'Progetti e chat' })).toBeVisible();
	};

	// una prima chat, finita; poi una seconda, nello stesso progetto, che sta lavorando
	await campo(page).focus();
	await page.keyboard.type('Una prima cosa da fare');
	await page.keyboard.press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await finita();
	await page.keyboard.press('Control+n');
	await campo(page).focus();
	await page.keyboard.type('Fammi una pagina per il mio ristorante');
	await page.keyboard.press('Enter');
	await expect(page.getByText('Preparo la pagina del ristorante.').first()).toBeVisible();

	// dall'elenco, a una chat che non è questa: l'avviso dice che si fermerebbe, e lo sente anche il lettore
	await apriElenco();
	await tabFino(page, /^Una prima cosa da fare/);
	await page.keyboard.press('Enter');
	await expect(page.locator('.avviso', { hasText: 'Claude sta lavorando qui' })).toBeVisible();
	expect(await annunci(page)).toContain('Claude sta lavorando qui');
	expect(await annunci(page)).toContain('Se cambi chat si ferma');
	// niente è cambiato finché non lo si sceglie: la chat che lavora è ancora quella
	await expect(
		page.getByRole('complementary', { name: 'Progetti e chat' }).getByText('Claude sta lavorando')
	).toBeVisible();
	await tabFino(page, 'Cambia lo stesso');
	await page.keyboard.press('Enter');
	await expect(page.locator('#turni')).toContainText('Una prima cosa da fare');
	expect(await fuoco(page)).toMatchObject({ nome: 'La tua domanda' });

	// si torna alla chat lasciata: la risposta a metà, che si è fermata, e «Riprova» con la tastiera
	await apriElenco();
	await tabFino(page, /^Fammi una pagina per il mio ristorante/);
	await page.keyboard.press('Enter');
	const turno = page.locator('#turni li.turno').last();
	await expect(turno.locator('.turno__risposta')).toContainText(
		'Preparo la pagina del ristorante.'
	);
	await expect(turno.locator('.turno__esito')).toContainText('Fermato quando hai cambiato chat');
	await foto(page, PERSONA, '50-chat-lasciata-ritorno');
	await expectNoPageA11yViolations(page);
	await tabFino(page, 'Riprova');
	const avvii = (await chiamate(page, 'agent_start')).length;
	await page.keyboard.press('Enter');
	await expect.poll(async () => (await chiamate(page, 'agent_start')).length).toBe(avvii + 1);

	// ricaricando l'app si torna in questa chat, non nella più recente
	await finita();
	await page.reload();
	await expect(page.locator('#turni')).toContainText('Fammi una pagina per il mio ristorante');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #389: il pacchetto voce, solo con la tastiera: «Scarica» porta il fuoco su «Annulla», «Annulla» lo riporta su «Scarica»,
// e il lettore di schermo sente «Scaricamento annullato.»; le Impostazioni chiuse a metà e riaperte ritrovano «Annulla».
test('il pacchetto voce si scarica e si annulla solo con la tastiera, e il lettore di schermo lo sente', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		voce: { fermaA: 0.4 }
	});
	await page.goto('/');
	await campo(page).focus();
	await page.keyboard.press('Control+,');
	const impostazioni = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(impostazioni).toBeVisible();
	await tabFino(page, 'Voce e lettura');
	await page.keyboard.press('Enter');
	await expect(impostazioni.getByRole('region', { name: 'Voce e lettura' })).toBeVisible();
	// «Scarica» resta spento finché l'app non sa quali file mancano, e un pulsante spento non prende il fuoco: chi usa la
	// tastiera aspetta di sentirlo attivo, poi ci arriva con Tab. Sotto il collaudo intero l'elenco arrivava dopo i 40 Tab
	// (15/12/2026)
	await expect(
		impostazioni.getByRole('button', { name: /^Scarica il pacchetto voce/ })
	).toBeEnabled({ timeout: 15_000 });
	await tabFino(page, /^Scarica il pacchetto voce/);
	await page.keyboard.press('Enter');
	// il pulsante premuto non c'è più: il fuoco va a quello che ha preso il suo posto, accanto all'avanzamento
	await expect
		.poll(async () => (await fuoco(page)).nome)
		.toBe('Annulla lo scaricamento del pacchetto voce');
	await expect(
		impostazioni.getByRole('progressbar', { name: 'Scaricamento del pacchetto voce' })
	).toBeVisible();
	await foto(page, PERSONA, '60-pacchetto-voce-scarica');
	await expectNoPageA11yViolations(page);
	// chiude le Impostazioni con Esc e le riapre: lo scaricamento è andato avanti, e «Annulla» si ritrova
	await page.keyboard.press('Escape');
	await expect(impostazioni).toBeHidden();
	await page.keyboard.press('Control+,');
	await expect(impostazioni).toBeVisible();
	await tabFino(page, 'Voce e lettura');
	await page.keyboard.press('Enter');
	// la sezione si apre e ritrova lo scaricamento in corso: poi, con Tab, «Annulla»
	await expect(
		impostazioni.getByRole('button', { name: 'Annulla lo scaricamento del pacchetto voce' })
	).toBeVisible({ timeout: 15_000 });
	await tabFino(page, 'Annulla lo scaricamento del pacchetto voce');
	await page.keyboard.press('Enter');
	await expect.poll(async () => (await fuoco(page)).nome).toMatch(/^Scarica il pacchetto voce/);
	await expect.poll(() => annunci(page)).toContain('Scaricamento annullato.');
	await foto(page, PERSONA, '61-pacchetto-voce-annullato');
	await expectNoPageA11yViolations(page);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #373 (D27): più account della stessa AI, solo con la tastiera. Le Impostazioni (Ctrl + virgola), «Aggiungi un account» con Tab e
// Invio, Collega che prende il fuoco sul comando giusto e dice che cosa è («Collega un altro account di Claude»), Esc che
// la chiude e riporta il fuoco alla riga del nuovo account; «Cambia nome» e «Rimuovi» come due finestre di sempre: il fuoco
// dove deve stare (il campo, «Annulla»), l'errore annunciato, il fuoco che torna a chi ha aperto la finestra. A ogni passo,
// che cosa annuncia l'app.
test('più account della stessa AI solo con la tastiera: aggiungere, rinominare, rimuovere, e gli annunci', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		account: {
			claude: {
				base: { email: 'marta@casa.it', piano: 'pro' },
				aggiunti: [{ id: 'p-2f9a1c00', collegato: true, email: 'lavoro@studio.it', piano: 'max' }],
				dopoCollegamento: { email: 'studio@rossi.it', piano: 'pro' }
			}
		}
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();

	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await tabFino(page, 'La tua AI');
	await page.keyboard.press('Enter');
	const conti = imp.getByRole('group', { name: 'Account di Claude' });
	await expect(conti).toBeVisible();
	await expect(conti.locator('.imp-riga')).toHaveCount(2);
	await expect(await annunci(page)).not.toMatch(/errore/i);
	await expectNoPageA11yViolations(page);

	// «Aggiungi un account»: con Tab, con Invio; Collega prende il fuoco sul primo comando (la pagina d'accesso)
	await tabFino(page, 'Aggiungi un account di Claude');
	await page.keyboard.press('Enter');
	const f = page.getByRole('dialog', { name: 'Collega un altro account di Claude' });
	await expect(f).toBeVisible();
	// il link arriva un istante dopo l'apertura: il fuoco va da solo ad «Apri la pagina d'accesso» (se no, resta sulla finestra)
	await expect.poll(async () => (await fuoco(page)).nome).toMatch(/^Apri la pagina d'accesso/);
	await expect(await annunci(page)).toContain('Collega un altro account di Claude');
	await foto(page, PERSONA, '40-collega-un-altro-account');
	// Esc chiude Collega senza finire: l'account nuovo non resta (P19) e il fuoco torna ad «Aggiungi un account»
	await page.keyboard.press('Escape');
	await expect(f).toBeHidden();
	await expect(imp).toBeVisible();
	await expect(conti.locator('.imp-riga')).toHaveCount(2);
	expect(await fuoco(page)).toMatchObject({ nome: 'Aggiungi un account di Claude', anello: true });

	// «Cambia nome» dell'account di lavoro: il fuoco nel campo, il nome tutto scelto; vuoto dà l'errore annunciato e il fuoco resta
	await tabFino(page, 'Cambia nome di lavoro@studio.it');
	await page.keyboard.press('Enter');
	const nome = page.getByRole('dialog', { name: 'Come chiami questo account?' });
	await expect(nome).toBeVisible();
	expect((await fuoco(page)).nome).toBe("Nome dell'account");
	await page.keyboard.press('Control+a');
	await page.keyboard.press('Backspace');
	await page.keyboard.press('Enter');
	await expect(nome.getByRole('alert')).toHaveText('Scrivi un nome per questo account.');
	expect((await fuoco(page)).nome).toBe("Nome dell'account");
	await page.keyboard.type('Studio');
	await page.keyboard.press('Enter');
	await expect(nome).toBeHidden();
	await expect(await annunci(page)).toContain("L'account ora si chiama Studio.");
	expect(await fuoco(page)).toMatchObject({
		nome: 'Cambia nome di Studio',
		anello: true
	});

	// «Rimuovi»: il fuoco su «Annulla» (la scelta più prudente); Esc non toglie niente e il fuoco torna a «Rimuovi»
	await tabFino(page, 'Rimuovi Studio');
	await page.keyboard.press('Enter');
	const togli = page.getByRole('dialog', { name: 'Rimuovere Studio?' });
	await expect(togli).toBeVisible();
	expect((await fuoco(page)).nome).toBe('Annulla');
	await page.keyboard.press('Escape');
	await expect(togli).toBeHidden();
	expect(await fuoco(page)).toMatchObject({ nome: 'Rimuovi Studio', anello: true });
	await expect(conti.locator('.imp-riga')).toHaveCount(2);
	// poi si rimuove davvero: Tab fino a «Rimuovi l'account» e Invio; il fuoco va ad «Aggiungi un account»
	await page.keyboard.press('Enter');
	await tabFino(page, "Rimuovi l'account");
	await page.keyboard.press('Enter');
	await expect(togli).toBeHidden();
	await expect(conti.locator('.imp-riga')).toHaveCount(1);
	expect(await fuoco(page)).toMatchObject({ nome: 'Aggiungi un account di Claude', anello: true });
	await expect(await annunci(page)).toContain('è stato rimosso.');
	await foto(page, PERSONA, '41-account-rimosso');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #417: quanto ragiona il modello, solo con la tastiera. Il comando dell'AI nella frase si raggiunge con Tab; il menu si apre con Invio e il fuoco
// parte dal modello scelto; le frecce giù passano ai livelli, destra e sinistra restano nel gruppo; Invio sceglie e chiude, e il fuoco torna al
// comando, che adesso si chiama «Claude · Ragionamento: Alto»: è il modo in cui il lettore di schermo dice la scelta (nessuna frase in più).
test('quanto ragiona Claude solo con la tastiera: il gruppo è un gruppo di scelta col suo nome, Invio sceglie, e il comando dice il livello', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		modelliCli: MODELLI_CON_LIVELLI
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await expect.poll(async () => (await chiamate(page, 'cli_models')).length).toBeGreaterThan(0);
	await page.waitForTimeout(150);

	await tabFino(page, 'Claude');
	await page.keyboard.press('Enter');
	const menu = page.getByRole('dialog', { name: 'Chi lavora con te' });
	await expect(menu).toBeVisible();
	const gruppo = menu.getByRole('radiogroup', { name: 'Quanto ragiona Claude' });
	await expect(gruppo).toBeVisible();
	await expect(gruppo).toHaveAccessibleDescription(
		'Più ragiona, più tempo ci mette e più consuma.'
	);
	await expectNoPageA11yViolations(page);
	// il fuoco parte dal modello scelto (Automatico); giù quattro volte (Automatico, Opus, Sonnet, Haiku) e si è sul gruppo («Decide l’AI», il primo livello)
	for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
	expect(await fuoco(page)).toMatchObject({ nome: 'Decide l’AI', ruolo: 'radio', anello: true });
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	expect((await fuoco(page)).nome).toBe('Alto');
	await foto(page, PERSONA, 'livello-1-fuoco-sul-gruppo');
	await page.keyboard.press('Enter');
	await expect(menu).toBeHidden();
	// il fuoco torna al comando, e il comando dice il livello: è ciò che il lettore di schermo legge
	const dopo = await fuoco(page);
	expect(dopo.ruolo).toBe('button');
	expect(dopo.nome).toMatch(/^Claude[\s\u2060]*·?[\s\u2060]*Ragionamento:\s*Alto$/);
	expect(dopo.anello).toBe(true);
	await foto(page, PERSONA, 'livello-2-comando-col-livello');
	// Esc non sceglie: riaperto e chiuso, il livello è quello di prima
	await page.keyboard.press('Enter');
	await expect(menu).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	expect((await fuoco(page)).nome).toMatch(/Ragionamento:\s*Alto$/);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('la chat più grande solo con la tastiera: il confine ha un nome e un valore, «Mostra solo la chat» si trova con Tab, e si sente che il risultato si nasconde e si riapre (#418)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await campo(page).fill('Leggi il progetto');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });

	// dal campo, con Tab: «Mostra solo la chat», poi il confine, poi il risultato (nell'ordine in cui stanno a vista)
	await campo(page).focus();
	await tabFino(page, 'Mostra solo la chat');
	await expectNoPageA11yViolations(page);
	const comando = await page.evaluate(() => ({
		scorciatoia: document.activeElement?.getAttribute('aria-keyshortcuts')
	}));
	expect(comando.scorciatoia).toMatch(/^(Control|Meta)\+B$/);
	await page.keyboard.press('Tab');
	expect(await fuoco(page)).toMatchObject({
		nome: 'Larghezza della chat',
		ruolo: 'separator',
		anello: true
	});
	// il lettore sente il valore come una frase, e cambia a ogni freccia
	const valore = () =>
		page.evaluate(() => document.activeElement?.getAttribute('aria-valuetext') ?? '');
	expect(await valore()).toBe('30 per cento della larghezza della finestra');
	await page.keyboard.press('ArrowRight');
	expect(await valore()).toBe('35 per cento della larghezza della finestra');
	await page.keyboard.press('Shift+ArrowLeft');
	// il limite: 17 rem di 1280 px sono il 21%, e più in là non si va
	expect(await valore()).toBe('21 per cento della larghezza della finestra');
	await page.keyboard.press('End');
	await expect.poll(valore).toBe('68 per cento della larghezza della finestra'); // il risultato non sotto 26 rem
	await page.keyboard.press('Home');
	await expect.poll(valore).toBe('21 per cento della larghezza della finestra');
	await foto(page, PERSONA, 'colonne-1-confine-col-fuoco');
	// Invio sul confine nasconde il risultato: si sente, e il fuoco va a «La pagina»
	await page.keyboard.press('Enter');
	await expect(page.locator('html')).toHaveAttribute('data-senza-risultato', '');
	await expect.poll(() => annunci(page)).toContain('Risultato nascosto.');
	expect(await fuoco(page)).toMatchObject({ nome: 'La pagina', ruolo: 'button', anello: true });
	// il confine non c'è più nel giro del Tab
	const giro: string[] = [];
	await campo(page).focus();
	for (let i = 0; i < 12; i++) {
		await page.keyboard.press('Tab');
		giro.push((await fuoco(page)).ruolo);
	}
	expect(giro).not.toContain('separator');
	// Invio su «La pagina» riapre: si sente, e il fuoco va a «Mostra solo la chat»
	await page.locator('.conversazione__testa [data-apri-anteprima]').focus();
	await page.keyboard.press('Enter');
	await expect(page.locator('html')).not.toHaveAttribute('data-senza-risultato', '');
	await expect.poll(() => annunci(page)).toContain('Risultato aperto.');
	expect(await fuoco(page)).toMatchObject({ nome: 'Mostra solo la chat', anello: true });
	await foto(page, PERSONA, 'colonne-2-di-nuovo-aperto');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('la chat più grande nella casa solo con la tastiera: il confine sta fra la chat e i progetti, ha un nome e un valore, e Invio e Ctrl B non nascondono niente (#423)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	// la casa: la prima cosa che si vede aprendo l'app (e la prima in cui chi usa la tastiera cerca di allargare la chat)
	await expect(page.locator('html')).toHaveAttribute('data-scena', 'casa');
	await expect(campo(page)).toBeFocused();
	await expectNoPageA11yViolations(page);
	// dal campo, con Tab: il confine viene subito dopo il campo e prima di «I tuoi progetti» (non in fondo a tutto, dopo le tessere)
	const giro: string[] = [];
	for (let i = 0; i < 12; i++) {
		await page.keyboard.press('Tab');
		const f = await fuoco(page);
		giro.push(f.ruolo === 'separator' ? 'confine' : f.nome);
		if (f.ruolo === 'separator') break;
	}
	expect(giro.at(-1), `il Tab arriva al confine: ${giro.join(' | ')}`).toBe('confine');
	expect(await fuoco(page)).toMatchObject({
		nome: 'Larghezza della chat',
		ruolo: 'separator',
		anello: true
	});
	// non c'è «Mostra solo la chat»: nella casa non c'è un risultato da nascondere
	expect(giro).not.toContain('Mostra solo la chat');
	// il lettore sente il valore come una frase, e cambia a ogni freccia
	const valore = () =>
		page.evaluate(() => document.activeElement?.getAttribute('aria-valuetext') ?? '');
	const controlla = () =>
		page.evaluate(() => document.activeElement?.getAttribute('aria-controls') ?? '');
	expect(await controlla()).toBe('casa-inizio');
	expect(await valore()).toBe('30 per cento della larghezza della finestra');
	await page.keyboard.press('ArrowRight');
	expect(await valore()).toBe('35 per cento della larghezza della finestra');
	await page.keyboard.press('End');
	// a destra «I tuoi progetti» non scendono sotto 26 rem: 416 px di 1280
	await expect.poll(valore).toBe('68 per cento della larghezza della finestra');
	await page.keyboard.press('Home');
	await expect.poll(valore).toBe('21 per cento della larghezza della finestra');
	await foto(page, PERSONA, 'casa-1-confine-col-fuoco');
	// Invio e Ctrl B: niente da nascondere, niente annuncio, il fuoco resta dov'è
	await page.keyboard.press('Enter');
	await page.keyboard.press('Control+b');
	await page.waitForTimeout(300);
	await expect(page.locator('html')).not.toHaveAttribute('data-senza-risultato', '');
	expect(await annunci(page)).not.toContain('Risultato nascosto.');
	expect(await fuoco(page)).toMatchObject({ nome: 'Larghezza della chat', ruolo: 'separator' });
	// col Tab subito dopo, la prima tessera: «I tuoi progetti» si raggiungono dopo il confine
	await page.keyboard.press('Tab');
	const dopo = await page.evaluate(() => ({
		inProgetti: !!document.activeElement?.closest('.casa__progetti')
	}));
	expect(dopo.inProgetti, 'dopo il confine, la prima tessera').toBe(true);
	await page.keyboard.press('Shift+Tab');
	expect(await fuoco(page)).toMatchObject({ nome: 'Larghezza della chat', ruolo: 'separator' });
	expect(errori, 'errori della pagina').toEqual([]);
});

test('col testo al 200% è la forma del telefono: il confine e «Mostra solo la chat» non ci sono, e Ctrl B non fa niente (#418)', async ({
	page
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-font-size', 'double');
	});
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await expect(page.locator('html')).toHaveAttribute('data-stretta', '');
	await expect(page.getByRole('separator', { name: 'Larghezza della chat' })).toBeHidden();
	await expect(page.getByRole('button', { name: 'Mostra solo la chat' })).toBeHidden();
	await campo(page).focus();
	await page.keyboard.press('Control+b');
	await page.waitForTimeout(300);
	await expect(page.locator('html')).not.toHaveAttribute('data-senza-risultato', '');
});

// #428 e #430 (18/12/2026): la pagina in una finestra e il «…», solo con la tastiera. «In una finestra» è premuto e lo dice; il comando
// «Riportala nel risultato» la riporta e il fuoco torna su «In una finestra» (se nel campo aspettano parti, sul campo); il lettore sente
// «La pagina è di nuovo qui.». Il «…» si apre con Invio e il fuoco entra nel menu, le frecce girano fra le voci, Esc lo chiude e il fuoco
// torna al comando; col sito spento il «…» è spento e dice perché. (Esc e Ctrl W dentro la finestra del sistema: l'app vera, `giornata-tipo`.)
test('la pagina in una finestra e il «…» solo con la tastiera: il fuoco, gli annunci, il ritorno', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		progettoAvviabile: 'pnpm run dev'
	});
	await page.goto('/');
	await campo(page).focus();
	await page.keyboard.type('Fammi una pagina per il mio ristorante');
	await page.keyboard.press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	const palco = page.locator('#palco');
	const sito = page.frameLocator('iframe[title="La pagina, com\'è adesso"]');
	await expect(sito.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
	const annunciatore = page.locator('[data-annunciatore]');
	const altro = palco.getByRole('button', { name: 'Altro sulla pagina' });
	const inFinestra = palco.getByRole('button', { name: 'In una finestra' });

	// il «…»: Invio lo apre e il fuoco entra sulla prima voce; le frecce girano; Esc lo chiude e il fuoco torna al comando
	await altro.focus();
	await page.keyboard.press('Enter');
	const menu = page.getByRole('dialog', { name: 'Altro sulla pagina' });
	await expect(menu.getByRole('button', { name: 'Ricarica la pagina' })).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(menu.getByRole('button', { name: 'Apri nel browser' })).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(menu.getByRole('button', { name: 'Spegni il sito' })).toBeFocused();
	await page.keyboard.press('ArrowDown'); // l'indirizzo non si raggiunge con le frecce: si gira
	await expect(menu.getByRole('button', { name: 'Ricarica la pagina' })).toBeFocused();
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, '40-menu-altro-da-tastiera');
	await page.keyboard.press('Escape');
	await expect(menu).toHaveCount(0);
	await expect(altro).toBeFocused();
	// «Ricarica la pagina» lo dice
	await page.keyboard.press('Enter');
	await page.keyboard.press('Enter');
	await expect(annunciatore).toContainText('Pagina ricaricata.');

	// «In una finestra»: premuto e detto; il comando al posto della pagina la riporta, il fuoco torna e lo si sente
	await inFinestra.focus();
	await page.keyboard.press('Enter');
	await expect(inFinestra).toHaveAttribute('aria-pressed', 'true');
	await expect(palco.getByText('La pagina è in una finestra sua')).toBeVisible();
	// il «…» resta raggiungibile da tastiera con la pagina in una finestra (B1): Invio lo apre, il fuoco entra, Esc lo chiude e lo riporta
	await altro.focus();
	await page.keyboard.press('Enter');
	await expect(menu.getByRole('button', { name: 'Ricarica la pagina' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(menu).toHaveCount(0);
	await expect(altro).toBeFocused();
	const riporta = palco.getByRole('button', { name: 'Riportala nel risultato' });
	await riporta.focus();
	await page.keyboard.press('Enter');
	await expect(inFinestra).toBeFocused();
	await expect(inFinestra).toHaveAttribute('aria-pressed', 'false');
	await expect(annunciatore).toContainText('La pagina è di nuovo qui.');

	// col sito spento «Indica una parte», «In una finestra» e il «…» sono spenti e lo dicono; Invio sul «…» non apre un menu vuoto
	await altro.focus();
	await page.keyboard.press('Enter');
	await menu.getByRole('button', { name: 'Spegni il sito' }).focus();
	await page.keyboard.press('Enter');
	await expect(page.locator('#palco').getByText('Il sito è spento')).toBeVisible();
	for (const nome of ['Indica una parte', 'In una finestra', 'Altro sulla pagina'])
		await expect(palco.getByRole('button', { name: nome })).toHaveAttribute(
			'aria-disabled',
			'true'
		);
	await expect(altro).toHaveAttribute('title', 'Altro sulla pagina, quando il sito è acceso');
	await altro.focus();
	await page.keyboard.press('Enter');
	await expect(menu).toHaveCount(0);
	expect(errori).toEqual([]);
});

// La casa col progetto (#426) solo con la tastiera e il lettore di schermo: aprendo l'app dentro un progetto il lettore sente dove guardare
// («La pagina»), i comandi spenti dicono perché, il Tab attraversa la casa e il risultato nell'ordine giusto, e «La storia» non si apre.
test('la casa col progetto solo con la tastiera: l’annuncio dice dove guardare, i comandi spenti dicono perché, il Tab va dal campo al confine al risultato (#426)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		progettoAvviabile: 'npm run dev',
		progettoSpento: true,
		apertaDa: { cartella: '/home/persona/progetti/ciclofficina' }
	});
	await page.goto('/');
	await expect(page.locator('html')).toHaveAttribute('data-prima-domanda', '');
	await expect(campo(page)).toBeFocused();
	await expectNoPageA11yViolations(page);
	// il lettore sente, una volta sola, dove guardare: la pagina non si vede da sola se non la si cerca
	await expect
		.poll(async () => await annunci(page), { timeout: 5000 })
		.toContain('Se il progetto ha una pagina, la trovi in «La pagina».');
	const palco = page.locator('#palco');
	// i comandi spenti dicono perché (la descrizione di chi li legge è il loro titolo), e non si attivano
	const storia = palco.getByRole('tab', { name: 'La storia' });
	await expect(storia).toHaveAttribute('aria-disabled', 'true');
	await expect(storia).toHaveAccessibleDescription('La storia comincia con la prima richiesta');
	const indica = palco.getByRole('button', { name: 'Indica una parte' });
	await expect(indica).toHaveAttribute('aria-disabled', 'true');
	await expect(indica).toHaveAccessibleDescription('Indica una parte, quando il sito è acceso');
	// dal campo, con Tab: «Mostra solo la chat», poi il confine, poi il risultato (le schede, i comandi, il pannello del sito spento)
	const giro: string[] = [];
	for (let i = 0; i < 16; i++) {
		await page.keyboard.press('Tab');
		const f = await fuoco(page);
		giro.push(f.ruolo === 'separator' ? 'confine' : f.nome);
		if (/^Avvia il progetto/.test(f.nome)) break;
	}
	expect(
		giro.indexOf('confine'),
		`il confine viene dopo il campo: ${giro.join(' | ')}`
	).toBeGreaterThan(-1);
	expect(giro.findIndex((n) => /^Mostra solo la chat/.test(n))).toBeLessThan(
		giro.indexOf('confine')
	);
	expect(giro.indexOf('confine')).toBeLessThan(giro.indexOf('La pagina'));
	expect(giro.at(-1), `il Tab arriva ad «Avvia il progetto»: ${giro.join(' | ')}`).toMatch(
		/^Avvia il progetto/
	);
	// «La storia» spenta non si apre: con le frecce fra le schede si salta (come ogni comando spento del disegno), e a chi la cerca col mouse o con
	// un lettore che legge la descrizione dice perché
	await palco.getByRole('tab', { name: 'La pagina' }).focus();
	await page.keyboard.press('ArrowRight');
	expect((await fuoco(page)).nome).toBe('La cartella');
	await page.keyboard.press('ArrowRight');
	expect((await fuoco(page)).nome, 'la scheda spenta si salta').toBe('La pagina');
	await expect(storia).toHaveAttribute('aria-selected', 'false');
	await foto(page, PERSONA, 'casa-col-progetto-tastiera');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('la casa col progetto: Ctrl N e «Nuova chat» restano nel progetto, e un esempio si sceglie con Invio senza mandarlo (#426)', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		progettoAvviabile: 'npm run dev',
		apertaDa: { cartella: '/home/persona/progetti/ciclofficina' }
	});
	await page.goto('/');
	await expect(page.locator('#palco iframe')).toBeVisible();
	await page.keyboard.press('Control+n');
	await expect(page.locator('html')).toHaveAttribute('data-prima-domanda', '');
	await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
	await expect(page.locator('#palco iframe')).toBeVisible();
	// un esempio sul progetto: con la tastiera come col mouse, il cursore va nel campo e non parte niente
	const esempio = page.getByRole('button', { name: 'Cambia i colori della pagina' });
	await esempio.focus();
	await page.keyboard.press('Enter');
	await expect(campo(page)).toHaveValue(/^Usa colori più chiari per la pagina/);
	await expect(campo(page)).toBeFocused();
	expect(await annunci(page)).toContain("L'esempio è nel campo: cambialo come vuoi, poi Invio.");
	expect(await chiamate(page, 'agent_start')).toHaveLength(0);
});

// Giudizio dell'app #426, M3: dopo «Avvia il progetto» il fuoco restava sul corpo della pagina, e chi usa la tastiera non sapeva dove fosse finito il
// gesto. Come nel percorso, va alla pagina.
test('«Avvia il progetto» da tastiera: il sito si accende e il fuoco va alla pagina, che dice com’è (#426)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		progettoAvviabile: 'npm run dev',
		progettoSpento: true,
		apertaDa: { cartella: '/home/persona/progetti/ciclofficina' }
	});
	await page.goto('/');
	await expect(page.locator('#palco .spento:not([data-cerca])')).toBeVisible();
	await tabFino(page, /^Avvia il progetto/);
	await page.keyboard.press('Enter');
	await expect(page.locator('#palco iframe')).toBeVisible();
	await expect.poll(async () => (await fuoco(page)).ruolo).toBe('iframe');
	expect((await fuoco(page)).nome).toBe('');
	await expect(page.locator('#palco iframe')).toBeFocused();
	await expect(page.locator('#palco iframe')).toHaveAttribute('title', /^La pagina, com/);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #432 (`percorso-v1.8.33`): «Apri nel browser» dal «…» solo con la tastiera. L'avviso «Ho chiesto al browser di aprirlo» non copre i comandi della testata
// del risultato (sta dentro la finestra della pagina), il lettore lo sente, il fuoco resta sul «…» (l'avviso non lo prende), Tab porta a «Copia
// l'indirizzo», col fuoco dentro l'avviso non va via (il suo tempo si ferma solo col fuoco o col puntatore che si muove) ed Esc lo chiude lasciando
// il fuoco in un posto vero, non sul corpo della pagina. I tempi sono accorciati sulla radice (la regola è la stessa): lo stesso Tab passerebbe i 5,2 s.
test('«Apri nel browser» solo con la tastiera: l’avviso non copre i comandi, si sente, col fuoco dentro resta e Esc lo chiude (#432)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		addEventListener('DOMContentLoaded', () => {
			document.documentElement.style.setProperty('--t-avviso', '1800ms');
			document.documentElement.style.setProperty('--t-avviso-ripresa', '900ms');
		});
	});
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		progettoAvviabile: 'pnpm run dev'
	});
	await page.goto('/');
	await campo(page).focus();
	await page.keyboard.type('Fammi una pagina per il mio ristorante');
	await page.keyboard.press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	const palco = page.locator('#palco');
	await expect(
		page.frameLocator('iframe[title="La pagina, com\'è adesso"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
	const altro = palco.getByRole('button', { name: 'Altro sulla pagina' });
	const menu = page.getByRole('dialog', { name: 'Altro sulla pagina' });
	const avviso = page.locator('.avviso', { hasText: 'Ho chiesto al browser di aprirlo' });

	await altro.focus();
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowDown');
	await expect(menu.getByRole('button', { name: 'Apri nel browser' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(avviso).toBeVisible();
	// il lettore lo sente (la pila è una regione che annuncia), e il fuoco torna al «…»: l'avviso non lo prende
	expect(await annunci(page)).toContain('Ho chiesto al browser di aprirlo');
	await expect(altro).toBeFocused();
	// e non copre nessun comando della testata né della chat
	expect(await avvisiNonCopronoLeTestate(page)).toEqual([]);
	await foto(page, PERSONA, '41-avviso-apri-nel-browser');
	// con Tab il fuoco arriva a «Copia l'indirizzo»; da lì l'avviso non va via, anche passato il suo tempo
	await tabFino(page, /^Copia l.indirizzo$/);
	await page.waitForTimeout(2600);
	await expect(avviso, 'col fuoco dentro resta').toBeVisible();
	await expect(avviso).toHaveAttribute('data-in-pausa', '');
	// Esc lo chiude, e il fuoco resta in un posto vero (non sul corpo della pagina)
	await page.keyboard.press('Escape');
	await expect(avviso).toHaveCount(0);
	expect((await fuoco(page)).nome, 'il fuoco non cade sul corpo della pagina').not.toBe('');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #436 (`percorso-v1.8.35`): una cartella di documenti solo con la tastiera e il lettore: l'annuncio dice dove sono i file, «La cartella» è la vista aperta e
// il documento aperto si segna all'elenco (anche per chi non vede); l'avviso nato da «Apri nel browser» si raggiunge col Tab subito dopo il «…», e dopo
// «Copia l'indirizzo» il fuoco resta sul «…», non sul corpo della pagina (punti 4 e 7).
test('una cartella di documenti solo con la tastiera: l’annuncio dice dove sono i file, il documento aperto è segnato (#436)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	// il primo documento dell'elenco è un PDF: la cornice di Word, che è del documento e non risponde ad axe, non c'è
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		apertaDa: {
			cartella: '/home/persona/documenti/pratiche',
			file: { 'ricevuta.pdf': '', 'curriculum.docx': '' }
		},
		documenti: { 'ricevuta.pdf': { byte: Buffer.from(pdf({ pagine: 1 })).toString('base64') } }
	});
	await page.goto('/');
	await expect(campo(page)).toBeFocused();
	await expectNoPageA11yViolations(page);
	await expect
		.poll(async () => await annunci(page), { timeout: 5000 })
		.toContain('I file li trovi in «La cartella».');
	const palco = page.locator('#palco');
	await expect(palco.getByRole('tab', { name: 'La cartella' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	// il documento aperto è segnato nell'elenco, con il suo nome per il lettore
	await expect(palco.locator('[data-percorso="ricevuta.pdf"]')).toHaveAttribute(
		'aria-current',
		'true'
	);
	// la scheda aperta è la prima del gruppo e «La pagina» l'ultima: con le frecce si passa dalla cartella alla storia (spenta, si salta) e alla pagina
	await palco.getByRole('tab', { name: 'La cartella' }).focus();
	await page.keyboard.press('ArrowRight');
	expect((await fuoco(page)).nome, 'la storia spenta si salta').toBe('La pagina');
	await foto(page, PERSONA, 'cartella-di-documenti-tastiera');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('«Apri nel browser» da tastiera: l’avviso si raggiunge col Tab subito dopo il «…», e «Copia l’indirizzo» lascia il fuoco lì (#436, M5)', async ({
	page,
	context
}) => {
	const errori = erroriDellaPagina(page);
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		progettoAvviabile: 'npm run dev',
		apertaDa: { cartella: '/home/persona/progetti/ciclofficina' }
	});
	await page.goto('/');
	const palco = page.locator('#palco');
	await expect(palco).toBeVisible();
	const altro = palco.getByRole('button', { name: 'Altro sulla pagina' });
	await altro.focus();
	await page.keyboard.press('Enter');
	const menu = page.getByRole('dialog', { name: 'Altro sulla pagina' });
	await expect(menu).toBeVisible();
	await menu.getByRole('button', { name: /Apri nel browser/ }).focus();
	await page.keyboard.press('Enter');
	const avviso = page.locator('.avviso').filter({ hasText: 'Ho chiesto al browser di aprirlo' });
	await expect(avviso).toBeVisible();
	await expect(altro).toBeFocused();
	// subito dopo il «…»: «Copia l'indirizzo», poi la ×
	await page.keyboard.press('Tab');
	expect((await fuoco(page)).nome).toBe('Copia l’indirizzo');
	await page.keyboard.press('Tab');
	expect((await fuoco(page)).nome).toBe("Chiudi l'avviso");
	// e al contrario, con Maiusc+Tab, fino al «…»
	await page.keyboard.press('Shift+Tab');
	expect((await fuoco(page)).nome).toBe('Copia l’indirizzo');
	await page.keyboard.press('Shift+Tab');
	await expect(altro).toBeFocused();
	await altro.focus();
	await page.keyboard.press('Tab');
	await page.keyboard.press('Tab');
	await page.keyboard.press('Enter'); // la ×: l'avviso si chiude e il fuoco torna al «…»
	await expect(avviso).toHaveCount(0);
	await expect(altro).toBeFocused();
	// un nuovo gesto, un nuovo avviso
	await page.keyboard.press('Enter');
	await menu.getByRole('button', { name: /Apri nel browser/ }).focus();
	await page.keyboard.press('Enter');
	await expect(avviso).toBeVisible();
	await expect(altro).toBeFocused();
	await page.keyboard.press('Tab');
	expect((await fuoco(page)).nome, 'il Tab dal «…» arriva al comando del nuovo avviso').toBe(
		'Copia l’indirizzo'
	);
	// «Copia l'indirizzo» con Invio: «Indirizzo copiato», e il fuoco resta sul «…», non sul corpo della pagina
	await page.keyboard.press('Enter');
	await expect(page.locator('.avviso').filter({ hasText: 'Indirizzo copiato' })).toBeVisible();
	await expect(altro).toBeFocused();
	expect(errori, 'errori della pagina').toEqual([]);
});

// #441 (`percorso-v1.8.37`, punto 4): col testo al 200% a 360×640 «La pagina» in testata è solo l'occhio, per fare posto a «Nuova chat ⌄». Resta un comando con il suo
// nome (il testo c'è, a misura zero): il lettore di schermo lo legge, il Tab lo raggiunge con l'anello, e Invio apre la pagina.
test.describe('testo al 200% sul telefono piccolo (#441)', () => {
	test.use({ viewport: { width: 360, height: 640 }, hasTouch: true });
	test('«La pagina» è solo l’occhio ma ha il suo nome: il Tab lo raggiunge con l’anello e Invio la apre', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await page.addInitScript(() => {
			localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-font-size', 'double');
		});
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			progettoAvviabile: 'npm run dev',
			apertaDa: { cartella: '/home/persona/progetti/ciclofficina' }
		});
		await page.goto('/');
		await expect(campo(page)).toBeVisible();
		const pagina = page.getByRole('button', { name: 'La pagina' }).first();
		await expect(pagina).toBeVisible();
		// solo l'occhio: il testo è a misura zero, il comando è largo al massimo un tocco e mezzo, e la testata non va su tre righe
		const forma = await pagina.evaluate((el) => ({
			font: parseFloat(getComputedStyle(el).fontSize),
			larghezza: el.getBoundingClientRect().width,
			testata: document.querySelector('.conversazione__testa')!.getBoundingClientRect().height
		}));
		expect(forma.font, 'il testo a misura zero').toBe(0);
		expect(forma.larghezza, 'solo l’occhio').toBeLessThan(90);
		await foto(page, PERSONA, '70-la-pagina-solo-occhio');
		// la casa con «La pagina» solo occhio non ha violazioni di accessibilità (nome del comando, bersaglio)
		await expectNoPageA11yViolations(page);
		await tabFino(page, 'La pagina');
		expect((await fuoco(page)).ruolo).toBe('button');
		await page.keyboard.press('Enter');
		await expect(page.locator('#palco')).toBeVisible();
		expect(errori, 'errori della pagina').toEqual([]);
	});
});

test('quanto resta dell’abbonamento solo con la tastiera: la misura si legge come testo, l’avviso si sente e si raggiunge con Tab, e il filo non si dice (#354)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		limitiClaude: {
			base: [
				{
					finestre: {
						five_hour: { usata: 0.82, tornaTraMin: 120, stato: 'allowed_warning' },
						seven_day: { usata: 0.48, tornaTraMin: 3000 }
					},
					stato: 'allowed_warning'
				}
			]
		}
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	// prima della prima risposta il menu non dice niente di nuovo: niente misura, niente segnaposto
	await tabFino(page, /^Claude/);
	await page.keyboard.press('Enter');
	const menu = page.getByRole('dialog', { name: 'Chi lavora con te' });
	await expect(menu).toBeVisible();
	await expect(menu.locator('[data-quota]')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();

	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible({ timeout: 1500 }).catch(() => false))
		await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });

	// chi non vede la carta la sente, a risposta finita: il titolo e il testo, come li legge chi la vede
	const dettoDaiLettori = page.locator('[data-annunciatore], .annunci');
	await expect
		.poll(async () => (await dettoDaiLettori.allTextContents()).join(' '))
		.toMatch(/Resta poco con Claude\. Per queste 5 ore resta il 18%\. Il prossimo periodo inizia /);
	// la carta è un'area di stato, e il suo comando si raggiunge con Tab (è nella conversazione, prima del campo)
	const carta = page.locator('[data-avviso-quota]');
	await expect(carta.getByRole('status')).toBeVisible();
	await tabFino(page, 'Apri una chat nuova');
	expect((await fuoco(page)).ruolo).toBe('button');
	await foto(page, PERSONA, '70-resta-poco-avviso');

	// il menu da tastiera: la misura è testo, riga per riga, nell'ordine in cui si legge; il filo è solo disegno
	await tabFino(page, /^Claude/);
	await page.keyboard.press('Enter');
	await expect(menu).toBeVisible();
	const righe = await menu.locator('.quota__finestra').evaluateAll((els) =>
		els.map((e) => ({
			parole: (e.querySelector('.quota__parole')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
			filoNascosto: e.querySelector('.quota__filo')?.getAttribute('aria-hidden')
		}))
	);
	expect(righe.map((r) => r.parole)).toEqual([
		expect.stringMatching(/^5 ore, fino .+resta il 18%$/),
		expect.stringMatching(/^Settimana, fino .+resta il 52%$/)
	]);
	expect(righe.every((r) => r.filoNascosto === 'true')).toBe(true);
	await expectNoPageA11yViolations(page);
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	// Esc rimette il fuoco sul nome dell'AI, dov'era
	expect((await fuoco(page)).nome).toMatch(/^Claude/);

	// «Apri una chat nuova» da tastiera: la chat nuova, il fuoco nel campo
	await tabFino(page, 'Apri una chat nuova');
	await page.keyboard.press('Enter');
	await expect(page.getByText('Che cosa facciamo?')).toBeVisible();
	expect(errori, 'errori della pagina').toEqual([]);
});

// #396: scrivere mentre l'AI lavora, solo con la tastiera e il lettore di schermo. Il campo resta aperto: Tab trova «Ferma» fra «Detta» e «Invia»; Invio manda il messaggio e
// il fuoco resta nel campo; il lettore sente che è in attesa e che cosa succederà; Maiusc+Tab dal campo porta ai comandi del messaggio (l'ultimo è «Ferma e manda ora»,
// poi «Ritira»), col nome che dice quale messaggio sono da due in su; «Ritira» riporta il testo nel campo col fuoco; «Ferma» rimette i messaggi nel campo, il fuoco ci resta e si
// sente dove sono tornati. Il computer finto recita Claude Code con la sua fila.
test('scrivere mentre l’AI lavora solo con la tastiera: «Ferma» si trova con Tab, il messaggio in attesa si raggiunge con Maiusc+Tab, «Ritira» e «Ferma» riportano il testo nel campo, e si sente', async ({
	page
}) => {
	test.setTimeout(90_000);
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 1500 });
	await page.goto('/');
	await campo(page).focus();
	await page.keyboard.type('Fammi una pagina per il mio ristorante');
	await page.keyboard.press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella
			.waitFor({ state: 'visible', timeout: 2000 })
			.then(() => true)
			.catch(() => false)
	)
		await page.keyboard.press('Enter');
	await expect(
		page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true })
	).toBeVisible({ timeout: 15_000 });
	// il campo ha il fuoco e dice che cosa farà Claude di ciò che si scrive adesso
	await expect(campo(page)).toHaveAttribute(
		'placeholder',
		'Claude lo legge appena finisce questo passo'
	);
	expect(await fuoco(page)).toMatchObject({ nome: 'La tua domanda' });
	// scrive e manda: il fuoco resta nel campo, e si sente che è in attesa e che cosa succederà
	await page.keyboard.type('Già che ci sei, metti anche il numero di telefono in alto.');
	await page.keyboard.press('Enter');
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(1);
	expect(await fuoco(page)).toMatchObject({ nome: 'La tua domanda', ruolo: 'textarea' });
	await expect(page.locator('.annunci')).toContainText(
		'In attesa. Claude lo legge appena finisce il passo in corso.'
	);
	// Maiusc+Tab dal campo: l'ultimo comando del messaggio, poi l'altro. Con un messaggio solo il nome è la parola che si vede
	await page.keyboard.press('Shift+Tab');
	expect(await fuoco(page)).toMatchObject({ nome: 'Ferma e manda ora', anello: true });
	await page.keyboard.press('Shift+Tab');
	expect(await fuoco(page)).toMatchObject({ nome: 'Ritira', anello: true });
	await foto(page, PERSONA, '50-mentre-lavora-in-attesa');
	await expectNoPageA11yViolations(page);
	// Invio su «Ritira»: il testo torna nel campo, il fuoco ci va, e si sente
	await page.keyboard.press('Enter');
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(0);
	expect(await fuoco(page)).toMatchObject({ nome: 'La tua domanda', ruolo: 'textarea' });
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
	await expect(page.locator('.annunci')).toContainText('Messaggio ritirato. È di nuovo nel campo.');
	// due messaggi in attesa: i comandi dicono di quale messaggio sono
	await page.keyboard.press('Enter');
	await page.keyboard.type('E scrivi «chiuso ad agosto» sotto gli orari.');
	await page.keyboard.press('Enter');
	await expect(page.locator('#turni .attesa:not(.attesa--presa)')).toHaveCount(2);
	await expect(page.locator('.annunci')).toContainText('I messaggi in attesa sono 2.');
	await page.keyboard.press('Shift+Tab');
	expect((await fuoco(page)).nome).toBe('Ferma e manda ora «E scrivi «chiuso ad agosto»…»');
	// Tab fino a «Ferma» e Invio: ferma il lavoro e la fila, il testo torna nel campo e si sente dove
	await tabFino(page, 'Ferma');
	await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.\n\nE scrivi «chiuso ad agosto» sotto gli orari.'
	);
	expect(await fuoco(page)).toMatchObject({ nome: 'La tua domanda', ruolo: 'textarea' });
	await expect(page.locator('.annunci')).toContainText(
		'I 2 messaggi in attesa sono tornati nel campo.'
	);
	// l'avviso sotto il campo non è una regione viva (lo si è già sentito): una frase sola per lo stesso fatto
	const vivo = await page.locator('.campo__avviso[data-ritorno]').getAttribute('role');
	expect(vivo).toBeNull();
	await foto(page, PERSONA, '51-mentre-lavora-ferma');
	await expectNoPageA11yViolations(page);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #398: la chiave che l'AI chiede, solo con la tastiera e il lettore di schermo: l'annuncio all'arrivo (chi chiede, il nome, il motivo, dove va la chiave), il fuoco nel campo
// della chiave, il campo che dice dove va la chiave a chi arriva da lì, l'avviso «già in Git» che Invio non salva ma dice, l'annuncio di chiave salvata, e il fuoco che torna al
// campo della chat. Mai la chiave negli annunci.
test('la chiave che l’AI chiede, solo con la tastiera: si sente la richiesta, il fuoco è nel campo, Invio salva, si sente dove sta la chiave', async ({
	page
}) => {
	test.setTimeout(60_000);
	const CHIAVE = 'sk_test_finta_398_tastiera_8d3e5a17';
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-font-size', 'large');
	});
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 300 });
	await page.goto('/');
	await campo(page).fill('PROVA-CHIAVE: fai pagare la riparazione con la carta');
	await page.keyboard.press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella
			.waitFor({ state: 'visible', timeout: 2000 })
			.then(() => true)
			.catch(() => false)
	)
		await page.keyboard.press('Enter');
	const carta = page.locator('#turni .chiave:not(.chiave--via)');
	await expect(carta).toBeVisible({ timeout: 15_000 });
	// il fuoco va da solo nel campo della chiave, che dice a chi arriva da lì dove va la chiave
	const k = carta.getByLabel('La chiave STRIPE_SECRET_KEY');
	await expect(k).toBeFocused();
	await expect(k).toHaveAccessibleDescription(
		'Va solo nel file .env della cartella del progetto, non nella chat.'
	);
	// l'annuncio: chi chiede, che cosa, perché, e dove va la chiave
	await expect(
		page.locator('[aria-live]').filter({ hasText: 'ti chiede una chiave: STRIPE_SECRET_KEY' })
	).toHaveCount(1);
	await expect(page.locator('body')).toContainText(
		'Va solo nel file .env della cartella del progetto, non nella chat.'
	);
	await expectNoPageA11yViolations(page);
	await foto(page, PERSONA, 'chiave-carta');
	// la chiave si scrive e Invio salva (non occorre cercare «Salva»)
	await page.keyboard.type(CHIAVE);
	await page.keyboard.press('Enter');
	await expect(page.locator('#turni .chiave-riga')).toHaveText('STRIPE_SECRET_KEY salvata in .env');
	// si sente che è salvata e che l'AI riprende, e non si sente la chiave
	await expect(
		page
			.locator('[aria-live]')
			.filter({ hasText: 'STRIPE_SECRET_KEY salvata in .env. Claude riprende.' })
	).toHaveCount(1);
	// il fuoco era nella carta: va al campo della chat, non cade sulla pagina
	await expect(campo(page)).toBeFocused();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	const tracce = await page.evaluate(
		(v) => (document.documentElement.outerHTML + JSON.stringify({ ...localStorage })).includes(v),
		CHIAVE
	);
	expect(tracce, 'la chiave è rimasta nella pagina o nella memoria').toBe(false);
	await avvisiNonCopronoLeTestate(page);
	await foto(page, PERSONA, 'chiave-salvata');
	expect(errori, 'errori della pagina').toEqual([]);
});
