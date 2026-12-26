import { expect, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * I pezzi di percorso che tornano in più personas, detti come li fa la persona. `gesto` è come tocca lo schermo: il
 * clic del mouse al computer, il tocco al telefono.
 */

export type Gesto = 'clic' | 'tocco';

export const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/personas');

export async function foto(page: Page, persona: string, nome: string): Promise<void> {
	mkdirSync(resolve(FOTO, persona), { recursive: true });
	await page.screenshot({ path: resolve(FOTO, persona, `${nome}.png`) });
}

/**
 * Nessun avviso copre il campo della domanda (#376, Avviso): dove lo coprirebbe, gli sta sopra.
 * Prima, al telefono e al computer, l'avviso «Apro …» stava sopra Invia.
 */
export async function avvisiNonCopronoLaDomanda(page: Page): Promise<void> {
	await page.waitForTimeout(300); // l'avviso sale entrando: si misura dove si ferma
	const coperti = await page.evaluate(() => {
		const d = document.querySelector('form.campo')?.getBoundingClientRect();
		if (!d?.width) return ['nessun campo della domanda'];
		return [...document.querySelectorAll('.avviso')]
			.filter((a) => {
				const r = a.getBoundingClientRect();
				return (
					r.width &&
					r.bottom > d.top + 1 &&
					r.top < d.bottom &&
					r.right > d.left &&
					r.left < d.right
				);
			})
			.map((a) => a.textContent?.trim() ?? '');
	});
	expect(coperti, 'avvisi sopra il campo della domanda').toEqual([]);
}

/**
 * Nessun avviso copre un comando delle testate (#432, `percorso-v1.8.33`): né quelli del risultato («La pagina», «Indica una parte», «In una
 * finestra», il «…») né quelli della chat («Nuova chat», «La pagina», il nome del progetto). Con il risultato in vista l'avviso sta dentro la
 * finestra della pagina; al telefono col foglio chiuso sotto la testata della chat. Ritorna ciò che copre, e il test dice quale.
 */
export async function avvisiNonCopronoLeTestate(page: Page): Promise<string[]> {
	await page.waitForTimeout(700); // l'avviso entra spostandosi e il posto scivola: si misura dove si ferma
	return page.evaluate(() => {
		const visibile = (el: Element): boolean =>
			el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().height > 0;
		const comandi = [
			...document.querySelectorAll('.anteprima__testa button, .conversazione__testa button')
		].filter(visibile);
		const coperti: string[] = [];
		for (const a of document.querySelectorAll('.avviso')) {
			const r = a.getBoundingClientRect();
			if (!r.width) continue;
			for (const c of comandi) {
				const q = c.getBoundingClientRect();
				if (q.right > r.left && q.left < r.right && q.bottom > r.top && q.top < r.bottom)
					coperti.push(
						`«${a.querySelector('.avviso__titolo')?.textContent?.trim()}» copre «${c.getAttribute('aria-label') || c.textContent?.trim()}»`
					);
			}
		}
		return coperti;
	});
}

export function premi(l: Locator, gesto: Gesto): Promise<void> {
	return gesto === 'tocco' ? l.tap() : l.click();
}

/** Il campo della domanda («La tua domanda», design system). */
export const campo = (page: Page) =>
	page.getByRole('textbox', { name: /^La tua (domanda|risposta ad? .+)$/ });

/** La conversazione: l'elenco dei turni, occupato mentre l'agente lavora. */
export const conversazione = (page: Page) => page.getByRole('list', { name: 'La conversazione' });

/** Il turno di una risposta: l'ultimo, di serie. */
export const ultimoTurno = (page: Page) => page.locator('#turni > li.turno').last();

/** Gli errori della pagina, raccolti per tutto il percorso: alla fine devono essere zero. */
export function erroriDellaPagina(page: Page): string[] {
	const errori: string[] = [];
	page.on('pageerror', (e) => errori.push(e.message));
	return errori;
}

/**
 * Il primissimo avvio con Claude installata ma senza accesso: il benvenuto, «Collega Claude», la pagina d'accesso, il
 * codice incollato, «Claude è collegata», e si entra.
 */
export async function primoAvvioCollegaClaude(
	page: Page,
	gesto: Gesto,
	persona: string
): Promise<void> {
	await page.goto('/');
	const benvenuto = page.getByRole('heading', { level: 1, name: 'Benvenuto in Reasonance' });
	await expect(benvenuto).toBeVisible();
	// la ricerca delle AI si vede, poi la riga di Claude dice che manca l'accesso
	const riga = page.locator('.ai-riga').filter({ hasText: 'Claude Code' });
	await expect(riga).toHaveAttribute('data-stato', 'accesso');
	await expect(riga).toContainText("Trovata. Serve l'accesso.");
	await expect(page.locator('.ai-riga[data-stato="cerca"]')).toHaveCount(0);
	await foto(page, persona, '01-benvenuto');

	await premi(page.getByRole('button', { name: 'Collega Claude Code' }), gesto);
	const f = page.getByRole('dialog', { name: 'Collega Claude Code' });
	await premi(f.getByRole('button', { name: 'Apri la pagina' }), gesto);
	await f
		.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
		.fill('4/0Ab-codice-della-pagina');
	await foto(page, persona, '02-collega-codice');
	await premi(f.getByRole('button', { name: 'Collega', exact: true }), gesto);
	await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();

	// aperta dal benvenuto, in fondo a Collega c'è «Usa Claude»: si entra con lei
	await premi(f.getByRole('button', { name: 'Usa Claude' }), gesto);
	await expect(f).toBeHidden();
	await expect(benvenuto).toHaveCount(0);
	await expect(campo(page)).toBeVisible();
	await expect(page.locator('.conversazione__dove')).toContainText('Claude');
	await foto(page, persona, '03-casa');
}

/**
 * La prima chat: chiede una pagina, dà il nome alla cartella, guarda l'agente lavorare e la risposta arrivare.
 */
export async function primaPagina(page: Page, gesto: Gesto, persona: string): Promise<void> {
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await premi(page.getByRole('button', { name: 'Invia', exact: true }), gesto);
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	// il nome proposto è breve e leggibile, a parole intere (fedeltà del passo 2, A1)
	await expect(cartella.getByRole('textbox', { name: 'Nome della cartella' })).toHaveValue(
		'Pagina per il mio ristorante'
	);
	await premi(cartella.getByRole('button', { name: 'Crea e comincia' }), gesto);

	// mentre lavora
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(page.getByText('Preparo la pagina del ristorante.').first()).toBeVisible();
	await foto(page, persona, '04-lavora');

	// finito
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(page.getByText(/Fatto: la pagina è pronta/).first()).toBeVisible();
	await expect(
		ultimoTurno(page).getByRole('button', { name: /^index\.html( \+\d+)?, si apre qui$/ })
	).toBeVisible();
}

/**
 * Il percorso della persona non aziendale dal telefono (persona 4): lo stesso, a tocchi, nelle misure del telefono.
 * Alla fine il lavoro sta nel palco a tutto schermo, e la freccia torna alla chat.
 */
export async function percorsoAlTelefono(page: Page, persona: string): Promise<void> {
	await primoAvvioCollegaClaude(page, 'tocco', persona);
	await primaPagina(page, 'tocco', persona);
	await foto(page, persona, '05-risposta');

	// la pagina pronta non si apre da sola (coprirebbe la risposta): la persona legge la
	// risposta e tocca «Guarda la pagina»
	const palco = page.locator('#palco');
	await expect(palco).toBeHidden();
	await expect(page.getByText(/Fatto: la pagina è pronta/).first()).toBeInViewport();
	await ultimoTurno(page).getByRole('button', { name: 'Guarda la pagina' }).tap();
	await expect(palco).toBeVisible();
	// «Torna alla chat», le tre viste intere e i comandi della pagina ci stanno insieme
	// interi: rapporto 0,99 e non 1, perché WebKit impagina in 1/64 di px e il conto di «quanto si vede» arrotonda un
	// bordo di un'unità (misurato il 05/11/2026 sull'iPhone 15: «Attività» intera, 255,81-370,00 px, rapporto 0,99986)
	for (const m of ['La pagina', 'La cartella', 'La storia'])
		await expect(palco.getByRole('tab', { name: new RegExp(m) })).toBeInViewport({ ratio: 0.99 });
	const vista = page.viewportSize()!;
	expect((await palco.boundingBox())!.width, 'il palco prende tutto lo schermo').toBeGreaterThan(
		vista.width - 24
	);
	await expect(
		page.frameLocator('iframe[title^="La pagina, com"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
	await foto(page, persona, '06-anteprima');
	await palco.getByRole('button', { name: 'Torna alla chat' }).tap();
	await expect(palco).toBeHidden();
	await expect(campo(page)).toBeVisible();
}

/**
 * I file della risposta (#376): chiede una relazione con due immagini. Le immagini sono miniature sotto la risposta e si
 * guardano grandi nel palco; il documento Word si apre col programma del computer, e Reasonance lo dice. Al telefono il
 * palco è a tutto schermo e la freccia torna alla chat.
 */
export async function relazioneConImmagini(
	page: Page,
	gesto: Gesto,
	persona: string
): Promise<void> {
	await campo(page).fill('Scrivimi una relazione sui cani, con due immagini');
	await premi(page.getByRole('button', { name: 'Invia', exact: true }), gesto);
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	const risposta = ultimoTurno(page);
	const cane = risposta.getByRole('button', { name: 'Miniatura: cane.png, si apre qui' });
	await expect(cane.locator('img')).toHaveAttribute('src', /^blob:/);
	await cane.scrollIntoViewIfNeeded();
	await foto(page, persona, '08-relazione');

	await premi(cane, gesto);
	const palco = page.locator('#palco');
	await expect(palco.getByRole('img', { name: 'cane.png' })).toBeVisible();
	await foto(page, persona, '09-immagine');
	if (gesto === 'tocco') {
		await premi(palco.getByRole('button', { name: 'Torna alla chat' }), gesto);
		await expect(palco).toBeHidden();
	}

	await premi(
		// cambiato da Claude porta anche le righe («+1»): il nome lo compone la pillola
		risposta.getByRole('button', {
			name: /^Disputatio_Canina\.docx( \+\d+)?, con il programma del computer$/
		}),
		gesto
	);
	await expect(
		page.locator('.avviso').filter({ hasText: 'Apro Disputatio_Canina.docx' })
	).toBeVisible();
	await avvisiNonCopronoLaDomanda(page);
	await page.waitForTimeout(400);
	await foto(page, persona, '10-documento');
}

/**
 * «Ha rovinato il sito» (#353): la persona chiede un cambiamento, non le piace, e torna a prima della risposta. Guarda la
 * pagina nel Codice prima e dopo: dopo il ritorno è com'era, e il file nuovo non c'è più. Al telefono il Codice prende
 * tutto lo schermo: la freccia torna alla chat.
 */
export async function tornaAPrima(page: Page, gesto: Gesto, persona: string): Promise<void> {
	await campo(page).fill('Fai tutto rosso');
	await premi(page.getByRole('button', { name: 'Invia', exact: true }), gesto);
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	const risposta = ultimoTurno(page);
	await expect(risposta.getByText('Fatto: adesso la pagina è tutta rossa.')).toBeVisible();

	// la guarda nel Codice: è rovinata
	const palco = page.locator('#palco');
	const pagina = risposta.getByRole('button', { name: /^index\.html( \+\d+)?, si apre qui$/ });
	const guarda = async (testo: string) => {
		await premi(pagina, gesto);
		await expect(palco.locator('pre, code').filter({ hasText: testo }).first()).toBeVisible();
	};
	const allaChat = async () => {
		if (gesto === 'tocco')
			await premi(palco.getByRole('button', { name: 'Torna alla chat' }), gesto);
	};
	await guarda('TRATTORIA');
	await foto(page, persona, '11-rovinata');
	await allaChat();

	// prima di tornare, guarda com'era (#387): la pagina di allora non è ancora rossa, e guardare non cambia i file
	await guardaComEra(page, gesto, persona, { giaChiesto: true });

	// torna a prima: il comando sta nel margine del turno, in vista al passaggio (al tocco sempre); la conferma dice
	// che cosa cambia
	const torna = risposta.getByRole('button', { name: 'Torna a prima di questa risposta' });
	await torna.scrollIntoViewIfNeeded();
	if (gesto === 'clic') await risposta.hover();
	await premi(torna, gesto);
	// la conferma sta nella scheda del punto della linea (porting, passo 3; al telefono un foglio dal basso)
	const conferma = page.locator('#scheda[data-aperta]');
	await expect(conferma.getByText('1 file torna come prima: index.html.')).toBeVisible();
	await expect(conferma.getByText('1 file nuovo si toglie: stile.css.')).toBeVisible();
	await foto(page, persona, '12-conferma-ritorno');
	await premi(conferma.getByRole('button', { name: /^Sì, torna alle/ }), gesto);
	await expect(conferma).toBeHidden();
	// il ritorno è una riga in fondo alla conversazione, con l'ora (percorso, P6): niente avviso sopra il lavoro
	await expect(page.locator('.avviso')).toHaveCount(0);
	await expect(page.locator('#turni li.evento-riga[data-ritorno-di]').last()).toContainText(
		/Sei tornato a com'era alle \d\d:\d\d\./
	);
	await avvisiNonCopronoLaDomanda(page);
	await foto(page, persona, '13-tornata');

	// nel Codice la pagina è quella di prima, e nell'albero stile.css non c'è più (al telefono il file chiesto dalla chat
	// prende tutto il palco: l'albero si riapre col suo pulsante)
	await guarda('Trattoria da Marta');
	if (gesto === 'tocco')
		await premi(palco.getByRole('button', { name: "Mostra l'albero dei file" }), gesto);
	await expect(palco.locator('.albero__voce').filter({ hasText: 'stile.css' })).toHaveCount(0);
	await expect(palco.locator('.albero__voce').filter({ hasText: 'index.html' })).toBeVisible();
	await foto(page, persona, '14-codice-com-era');
	await allaChat();
}

/**
 * «Guarda com'era» (#387), dopo la prima pagina: una seconda richiesta («Fai tutto rosso»), poi si guarda com'era prima
 * di lei. Al computer il punto della linea mostra com'era (la pagina di allora, il chip «Com'era alle…», l'anello) e
 * «Torna ad adesso» riporta; al telefono il punto apre il foglio, «Guarda com'era» apre il risultato a tutto schermo, e
 * «Torna alla chat» riporta ad adesso. Guardare non cambia niente nei file.
 */
export async function guardaComEra(
	page: Page,
	gesto: Gesto,
	persona: string,
	{ giaChiesto = false } = {}
): Promise<void> {
	if (!giaChiesto) {
		await campo(page).fill('Fai tutto rosso');
		await premi(page.getByRole('button', { name: 'Invia', exact: true }), gesto);
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	}
	const punti = page.locator('section.linea button.segno[data-punto]');
	await expect(punti).toHaveCount(2);
	const palco = page.locator('#palco');
	const scheda = page.locator('#scheda[data-aperta]');
	const guarda = scheda.getByRole('button', { name: "Guarda com'era" });

	// il punto «prima di “Fai tutto rosso”»: com'era la pagina, non ancora rossa
	await premi(punti.nth(1), gesto);
	if (gesto === 'tocco') {
		await expect(guarda).toBeVisible();
		await foto(page, persona, '21-il-punto-offre-com-era');
		await premi(guarda, gesto);
	}
	await expect(palco).toHaveAttribute('data-passato', '');
	await expect(palco.locator('.anteprima__quando')).toHaveText(/^Com'era alle \d\d:\d\d$/);
	// la pagina di allora sta nella vista «La pagina» (se la persona guardava la cartella, ci passa)
	await premi(palco.getByRole('tab', { name: 'La pagina' }), gesto);
	const dentro = page.frameLocator('iframe.pagina__passato');
	await expect(dentro.getByRole('heading', { name: 'Trattoria da Marta' })).toBeVisible();
	await expect(dentro.locator('h1.rosso')).toHaveCount(0);
	await foto(page, persona, '22-com-era');

	// da lì si torna ad adesso: «Torna ad adesso» al computer, «Torna alla chat» al telefono
	if (gesto === 'tocco') await premi(palco.getByRole('button', { name: 'Torna alla chat' }), gesto);
	else await premi(palco.getByRole('button', { name: 'Torna ad adesso', exact: true }), gesto);
	await expect(palco).not.toHaveAttribute('data-passato', '');
	await expect(page.locator('iframe.pagina__passato')).toHaveCount(0);
	// i file sono come dopo la risposta: guardare non li ha toccati
	await expect(ultimoTurno(page).getByText('Fatto: adesso la pagina è tutta rossa.')).toBeVisible();
}

/**
 * La domanda dell'agente (#356) dal telefono: l'AI chiede a parole, la carta «Claude ti chiede: …» sta tutta nello schermo,
 * sopra il campo («Rispondi a Claude»), niente pulsanti con risposte già pronte; si risponde toccando e scrivendo, e la
 * risposta arriva come un messaggio qualunque. Il computer finto deve già avere Claude collegata.
 */
export async function domandaAlTelefono(page: Page, persona: string): Promise<void> {
	await page.goto('/');
	await page.waitForSelector('#domanda');
	await campo(page).fill('Aggiungi il modulo anche in inglese');
	await page.getByRole('button', { name: 'Invia' }).tap();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella
			.waitFor({ state: 'visible', timeout: 2000 })
			.then(() => true)
			.catch(() => false)
	)
		await cartella.getByRole('button', { name: 'Crea e comincia' }).tap();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });

	const carta = page.locator('#turni .turno__chiede');
	await expect(carta).toContainText('Claude ti chiede:');
	await expect(carta).toContainText('Rispondi qui sotto: Claude aspetta.');
	await expect(carta).toBeInViewport({ ratio: 0.99 });
	await expect(carta.getByRole('button')).toHaveCount(0);
	const g = await page.evaluate(() => {
		const c = document.querySelector('#turni .turno__chiede')!.getBoundingClientRect();
		const f = document.querySelector('#campo')!.getBoundingClientRect();
		const radice = document.scrollingElement!;
		return {
			sopraIlCampo: c.bottom <= f.top + 1,
			dentro: c.left >= 0 && c.right <= innerWidth,
			scorreDiLato: radice.scrollWidth > radice.clientWidth + 1
		};
	});
	expect(g).toEqual({ sopraIlCampo: true, dentro: true, scorreDiLato: false });
	// il punto della linea aspetta, e lo dice a chi non lo vede
	await expect(page.locator('.segno[data-aspetta]')).toHaveAttribute(
		'aria-label',
		/aspetta la tua risposta/
	);
	await expect(campo(page)).toHaveAttribute('placeholder', 'Rispondi a Claude');
	await foto(page, persona, '20-domanda-dell-agente');

	await campo(page).fill('Nella stessa pagina');
	await page.getByRole('button', { name: 'Invia' }).tap();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(page.locator('#turni')).toContainText('Ricevuto: «Nella stessa pagina».');
	// risposta la domanda, la carta resta (decisione dell'08/12/2026, giudizio b8) senza la riga che aspetta; l'esito dice «Ti ha chiesto»
	await expect(carta).toHaveCount(1);
	await expect(carta).toContainText('Claude ti chiede:');
	await expect(carta).not.toContainText('aspetta');
	await expect(page.getByText('Ti ha chiesto', { exact: true })).toHaveCount(1);
	await expect(page.locator('.segno[data-aspetta]')).toHaveCount(0);
	await foto(page, persona, '21-dopo-la-risposta');
}

/**
 * I documenti da guardare (#388): chiede le «anteprime dei documenti» (il computer finto scrive nel progetto i file di
 * `computer.documenti`) e aspetta la risposta. Poi i file si aprono dal risultato, «La cartella».
 */
export async function chiediIDocumenti(page: Page, gesto: Gesto): Promise<void> {
	await campo(page).fill('Preparami le anteprime dei documenti');
	await premi(page.getByRole('button', { name: 'Invia', exact: true }), gesto);
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await premi(cartella.getByRole('button', { name: 'Crea e comincia' }), gesto);
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

/**
 * Apre le Impostazioni sulla sezione «La tua AI» e dà il gruppo degli account di una AI (#373): `Account di Claude`. Con
 * `tastiera` ci si arriva col tasto (Ctrl + virgola, poi la sezione dall'elenco), senza il mouse.
 */
export async function contiDellAi(
	page: Page,
	gesto: Gesto,
	ai = 'Claude'
): Promise<{ imp: Locator; conti: Locator }> {
	const imp = await apriLaTuaAi(page, gesto);
	const conti = imp.getByRole('group', { name: `Account di ${ai}` });
	await expect(conti).toBeVisible();
	return { imp, conti };
}

/** Apre le Impostazioni sulla sezione «La tua AI» (a clic o a tocchi) e dà la finestra delle Impostazioni. */
export async function apriLaTuaAi(page: Page, gesto: Gesto): Promise<Locator> {
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	if (!(await imp.isVisible())) {
		const barra = page.getByRole('banner').getByRole('button', { name: 'Impostazioni' });
		if (await barra.isVisible()) await premi(barra, gesto);
		else {
			// al telefono la barra del titolo non ha il comando: le Impostazioni stanno nel menu del nome del progetto
			await premi(page.locator('.testata__progetto'), gesto);
			await premi(
				page
					.getByRole('dialog', { name: 'Il progetto' })
					.getByRole('button', { name: /^Impostazioni/ }),
				gesto
			);
		}
	}
	await expect(imp).toBeVisible();
	await premi(
		imp.getByRole('navigation', { name: 'Sezioni' }).getByRole('button', { name: 'La tua AI' }),
		gesto
	);
	return imp;
}

/** La riga di un account, dal suo nome (l'indirizzo, o «Account 3»). */
export const rigaConto = (conti: Locator, nome: string) =>
	conti.locator('.imp-riga').filter({
		hasText: new RegExp(`^\\s*${nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
	});

/**
 * «Aggiungi un account» fino a «Collegata» (F20): Collega si apre sull'account nuovo, la persona apre la pagina d'accesso,
 * incolla il codice, e la finestra dice chi è. Restituisce la finestra (aperta, con «Fatto»).
 */
export async function aggiungiAccount(page: Page, gesto: Gesto, persona: string): Promise<Locator> {
	const { conti } = await contiDellAi(page, gesto);
	await premi(conti.getByRole('button', { name: 'Aggiungi un account di Claude' }), gesto);
	const f = page.getByRole('dialog', { name: 'Collega un altro account di Claude' });
	await expect(f).toBeVisible();
	await expect(f).toContainText(/Accedi con l'account che vuoi aggiungere/);
	await premi(f.getByRole('button', { name: 'Apri la pagina' }), gesto);
	await f
		.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
		.fill('4/0Ab-codice-del-secondo-account');
	await foto(page, persona, '30-collega-un-altro-account');
	await premi(f.getByRole('button', { name: 'Collega', exact: true }), gesto);
	await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
	return f;
}

/** Le due righe che Collega dice quando un altro accesso a Codex ha annullato questo (#405), come le scrive l'app. */
export const CODEX_ALTRO_ACCESSO = [
	'Non sono riuscito a collegare Codex perché su questo computer è iniziato un altro accesso.',
	'Chiudi la finestra in cui hai avviato l’altro accesso e riprova.'
] as const;

/**
 * Un secondo accesso a Codex parte sullo stesso computer mentre la persona collega Codex (#405, 09/12/2026): Collega dice perché non è
 * riuscito e che cosa fare (due righe, `CODEX_ALTRO_ACCESSO`), niente scorre di lato, «Riprova» riparte e va in porto. Il computer finto
 * ha `loginCade: { codex: 'annullato' }` (le righe sono quelle vere di `codex login`) e Codex installata e non collegata; le
 * Impostazioni si aprono da qui, a clic o a tocchi.
 */
export async function codexAnnullatoDaUnAltroAccesso(
	page: Page,
	gesto: Gesto,
	persona: string
): Promise<void> {
	const imp = await apriLaTuaAi(page, gesto);
	await premi(imp.getByRole('button', { name: 'Collega Codex' }), gesto);
	const f = page.getByRole('dialog', { name: 'Collega Codex' });
	await expect(f).toBeVisible();
	await premi(f.getByRole('button', { name: 'Continua' }), gesto);
	const apri = f.getByRole('button', { name: "Apri la pagina d'accesso" });
	await expect(apri).not.toHaveAttribute('aria-disabled', 'true');
	await premi(apri, gesto);
	await expect(f.getByText(/Ricontrollo ogni 3 secondi/)).toBeVisible();

	// in un terminale (o in un altro editor) parte un altro `codex login`: questo si annulla
	await page.evaluate(() =>
		(window as unknown as { __altroAccessoAvviato: (c: string) => void }).__altroAccessoAvviato(
			'codex'
		)
	);
	await expect(f.getByRole('alert')).toHaveText([...CODEX_ALTRO_ACCESSO]);
	await expect(f).not.toContainText('Login cancelled');
	const riprova = f.getByRole('button', { name: 'Riprova' });
	await expect(riprova).toBeVisible();
	await expect(riprova).toBeInViewport();
	const diLato = await page.evaluate(() => {
		const d = document.querySelector('dialog.collega[open]');
		return {
			pagina: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
			finestra: !!d && d.scrollWidth > d.clientWidth + 1
		};
	});
	expect(diLato, 'la pagina o la finestra scorrono di lato').toEqual({
		pagina: false,
		finestra: false
	});
	await foto(page, persona, '40-collega-codex-annullato');

	// chiuso l'altro accesso: «Riprova», e il browser finisce
	await premi(riprova, gesto);
	await expect(f.getByRole('alert')).toHaveCount(0);
	await expect(apri).not.toHaveAttribute('aria-disabled', 'true');
	await premi(apri, gesto);
	await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
	await premi(f.getByRole('button', { name: 'Fatto' }), gesto);
	await expect(f).toBeHidden();
}

/** Apre il menu «Chi lavora con te» dalla frase della testata. */
export async function menuChiLavora(page: Page, gesto: Gesto): Promise<Locator> {
	await premi(
		page.locator('.conversazione__dove').getByRole('button', { name: /^Claude|^Codex/ }),
		gesto
	);
	const menu = page.getByRole('dialog', { name: 'Chi lavora con te' });
	await expect(menu).toBeVisible();
	return menu;
}

/**
 * #417 — il livello di ragionamento: dal menu «Chi lavora con te» si sceglie quanto ragiona il modello (il gruppo «Quanto ragiona», sotto i
 * modelli), e la frase della testata lo dice («Claude · Ragionamento: Alto»). Col mouse o a tocchi; il menu si chiude come per ogni scelta. Ritorna il
 * comando dell'AI nella frase, che adesso porta il livello.
 */
export async function scegliIlLivello(
	page: Page,
	gesto: Gesto,
	persona: string,
	livello: string
): Promise<Locator> {
	const menu = await menuChiLavora(page, gesto);
	const gruppo = menu.getByRole('radiogroup', { name: /^Quanto ragiona / });
	await expect(gruppo).toBeVisible();
	await expect(gruppo.getByRole('radio', { name: 'Decide l’AI' })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	await foto(page, persona, 'livello-1-menu');
	await premi(gruppo.getByRole('radio', { name: livello, exact: true }), gesto);
	await expect(menu).toBeHidden();
	const comando = page
		.locator('.conversazione__dove')
		.getByRole('button', { name: /^(Claude|Codex)/ });
	await expect(comando).toContainText(livello);
	await foto(page, persona, 'livello-2-frase');
	return comando;
}

/**
 * #396 — scrivere mentre l'AI lavora, dal telefono: il campo resta aperto con «Ferma» accanto a «Invia», un messaggio scritto a metà lavoro sta «in attesa» nella
 * chat con i suoi comandi da toccare (44 px), «Ritira» lo riporta nel campo, e «Ferma» con due messaggi in attesa li rimette nel campo con l'avviso. Il computer
 * finto recita Claude Code con la sua fila (una riga ogni 1,5 s: lavora per nove secondi). Niente esce dalla finestra e la pagina non scorre di lato.
 */
export async function mentreLavoraAlTelefono(page: Page, persona: string): Promise<void> {
	await page.goto('/');
	await page.waitForSelector('#domanda');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia' }).tap();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella
			.waitFor({ state: 'visible', timeout: 2000 })
			.then(() => true)
			.catch(() => false)
	)
		await cartella.getByRole('button', { name: 'Crea e comincia' }).tap();
	const ferma = page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true });
	await expect(ferma).toBeVisible({ timeout: 15_000 });
	// «Ferma» e «Invia» sono bersagli da toccare e stanno nella finestra
	for (const b of [ferma, page.getByRole('button', { name: 'Invia', exact: true })]) {
		const r = (await b.boundingBox())!;
		expect(r.height, 'bersaglio da toccare').toBeGreaterThanOrEqual(43);
		expect(r.x + r.width).toBeLessThanOrEqual(page.viewportSize()!.width);
	}
	await campo(page).fill('Già che ci sei, metti anche il numero di telefono in alto.');
	await page.getByRole('button', { name: 'Invia', exact: true }).tap();
	const inAttesa = page.locator('#turni .attesa:not(.attesa--presa)');
	await expect(inAttesa).toHaveCount(1);
	await expect(inAttesa).toContainText('in attesa');
	for (const nome of ['Ritira', 'Ferma e manda ora']) {
		const r = (await inAttesa.getByRole('button', { name: nome, exact: true }).boundingBox())!;
		expect(r.height, `«${nome}» da toccare`).toBeGreaterThanOrEqual(43);
		expect(r.x).toBeGreaterThanOrEqual(0);
		expect(r.x + r.width).toBeLessThanOrEqual(page.viewportSize()!.width);
	}
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		page.viewportSize()!.width
	);
	await foto(page, persona, '60-mentre-lavora-in-attesa');
	// «Ritira» col dito: il testo torna nel campo
	await inAttesa.getByRole('button', { name: 'Ritira', exact: true }).tap();
	await expect(inAttesa).toHaveCount(0);
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
	// due messaggi in attesa, e «Ferma»: tornano nel campo, con l'avviso, e niente parte da solo
	await page.getByRole('button', { name: 'Invia', exact: true }).tap();
	await campo(page).fill('E scrivi «chiuso ad agosto» sotto gli orari.');
	await page.getByRole('button', { name: 'Invia', exact: true }).tap();
	await expect(inAttesa).toHaveCount(2);
	await ferma.tap();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(inAttesa).toHaveCount(0);
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.\n\nE scrivi «chiuso ad agosto» sotto gli orari.'
	);
	await expect(page.locator('.campo__avviso[data-ritorno]')).toHaveText(
		'Hai fermato Claude. I 2 messaggi in attesa sono tornati nel campo.'
	);
	await foto(page, persona, '61-mentre-lavora-ferma');
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
		page.viewportSize()!.width
	);
}

/**
 * #398: la chiave che l'AI chiede, a tocchi (telefono): la carta arriva nel turno e il campo della chiave è in vista, non coperto dal campo della chat; la chiave si scrive e si salva
 * con un tocco; i comandi della carta sono bersagli da toccare; la riga dice dove sta la chiave e la chiave non sta in nessun posto della pagina. Il lettore di schermo è nelle prove
 * della tastiera (`tastiera-lettore.spec.ts`).
 */
export async function chiaveAlTelefono(page: Page, persona: string): Promise<void> {
	const CHIAVE = 'sk_test_finta_398_telefono_4c7a19e2';
	await page.goto('/');
	await page.waitForSelector('#domanda');
	await campo(page).fill('PROVA-CHIAVE: fai pagare la riparazione con la carta');
	await page.getByRole('button', { name: 'Invia' }).tap();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella
			.waitFor({ state: 'visible', timeout: 2000 })
			.then(() => true)
			.catch(() => false)
	)
		await cartella.getByRole('button', { name: 'Crea e comincia' }).tap();
	const carta = page.locator('#turni .chiave:not(.chiave--via)');
	await expect(carta).toBeVisible({ timeout: 15_000 });
	const k = carta.getByLabel('La chiave STRIPE_SECRET_KEY');
	await page.waitForTimeout(800); // la carta sale e la lista la porta in vista
	// il campo della chiave sta nello schermo e non sotto il campo della chat; i comandi sono da toccare
	const dove = await page.evaluate(() => {
		const i = document.querySelector('.chiave:not(.chiave--via) input')!.getBoundingClientRect();
		const c = document.querySelector('.conversazione__campo')!.getBoundingClientRect();
		return {
			sotto: i.bottom > c.top + 1 && i.top < c.bottom - 1,
			dentro: i.top >= 0 && i.bottom <= innerHeight
		};
	});
	expect(dove, 'il campo della chiave è in vista').toEqual({ sotto: false, dentro: true });
	for (const b of [
		carta.getByRole('button', { name: 'Mostra la chiave' }),
		carta.getByRole('button', { name: 'Non ora' })
	]) {
		const r = (await b.boundingBox())!;
		expect(r.height, 'bersaglio da toccare').toBeGreaterThanOrEqual(43);
		expect(r.x + r.width).toBeLessThanOrEqual(page.viewportSize()!.width);
	}
	await foto(page, persona, 'chiave-carta');
	await k.fill(CHIAVE);
	await expect(carta.getByRole('button', { name: 'Salva' })).toBeEnabled();
	await carta.getByRole('button', { name: 'Salva' }).tap();
	await expect(page.locator('#turni .chiave-riga')).toHaveText('STRIPE_SECRET_KEY salvata in .env');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	// la chiave non sta nella pagina, né nella memoria del browser, né nelle chiamate al computer finto
	const tracce = await page.evaluate(
		(v) =>
			(
				document.documentElement.outerHTML +
				JSON.stringify({ ...localStorage }) +
				JSON.stringify((window as unknown as { __chiamate: unknown }).__chiamate)
			).includes(v),
		CHIAVE
	);
	expect(tracce, 'la chiave è rimasta da qualche parte').toBe(false);
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth > document.documentElement.clientWidth
		)
	).toBe(false);
	await foto(page, persona, 'chiave-salvata');
}
