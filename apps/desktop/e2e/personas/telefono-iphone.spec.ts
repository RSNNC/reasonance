import { test, devices, expect } from '@playwright/test';
import { chiamate, computer, MODELLI_CON_LIVELLI } from './computer';
import {
	aggiungiAccount,
	codexAnnullatoDaUnAltroAccesso,
	menuChiLavora,
	domandaAlTelefono,
	mentreLavoraAlTelefono,
	chiaveAlTelefono,
	erroriDellaPagina,
	foto,
	percorsoAlTelefono,
	relazioneConImmagini,
	scegliIlLivello,
	tornaAPrima
} from './percorsi';

// Persona 4 — dal telefono (iPhone): la persona non aziendale che apre Reasonance sul telefono. iPhone 15 in WebKit,
// il motore di Safari (sul telefono è l'unico ammesso). Simulazione, non un telefono vero.

test.use({ ...devices['iPhone 15'], browserName: 'webkit', reducedMotion: 'reduce' });

test('dal primo avvio alla pagina nell’anteprima, a tocchi (iPhone 15)', async ({
	page,
	browserName
}) => {
	// il percorso intero, con «Guarda com'era» (#387) dentro il ritorno: più dei 30 s di serie
	test.setTimeout(60_000);
	expect(browserName, 'l’iPhone si prova in WebKit').toBe('webkit');
	const errori = erroriDellaPagina(page);
	await computer(page, { cli: { claude: { installata: true, collegata: false } } });
	await percorsoAlTelefono(page, 'telefono-iphone');
	// «ha rovinato il sito» (#353): torna a prima della risposta, e nel Codice la pagina è com'era
	await tornaAPrima(page, 'tocco', 'telefono-iphone');
	// i file della risposta (#376): la miniatura apre l'immagine a tutto schermo, il Word si apre col suo programma
	await relazioneConImmagini(page, 'tocco', 'telefono-iphone');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #355: sul telefono (che non esegue le AI: lo fa il computer o il server) l'interruttore delle notifiche sta in Voce e
// lettura, si tocca, e la riga sta nello schermo senza scorrere di lato. La notifica che parte è la stessa.
test('le notifiche del sistema: l’interruttore si tocca e la riga sta nello schermo (iPhone 15)', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		notifiche: { dietro: true }
	});
	await page.goto('/dev/settings');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await imp
		.getByRole('navigation', { name: 'Sezioni' })
		.getByRole('button', { name: 'Voce e lettura' })
		.tap();
	const interruttore = imp.getByRole('switch', { name: 'Notifiche del sistema' });
	await interruttore.scrollIntoViewIfNeeded();
	await expect(interruttore).toBeInViewport({ ratio: 0.99 });
	await expect(interruttore).toHaveAttribute('aria-checked', 'true');
	// niente scorrimento di lato, e il comando si prende col dito (almeno 44 px, anche se il disegno è più piccolo)
	const misure = await page.evaluate(() => {
		const el = document.querySelector(
			'[role=switch][aria-labelledby="notifiche-titolo"]'
		) as HTMLElement;
		const r = el.getBoundingClientRect();
		const finestra = document.querySelector('dialog[open]') as HTMLElement;
		return {
			dentro: r.left >= 0 && r.right <= window.innerWidth,
			scorreDiLato: finestra.scrollWidth > finestra.clientWidth + 1
		};
	});
	expect(misure).toEqual({ dentro: true, scorreDiLato: false });
	await foto(page, 'telefono-iphone', '12-notifiche-interruttore');
	await interruttore.tap();
	await expect(interruttore).toHaveAttribute('aria-checked', 'false');
	await interruttore.tap();
	await expect(interruttore).toHaveAttribute('aria-checked', 'true');
});

// #356: l'AI fa una domanda. Sul telefono la carta «Claude ti chiede: …» sta tutta nello schermo, sopra il campo; niente
// pulsanti con risposte già pronte; si risponde toccando il campo e scrivendo, e la risposta è un messaggio come un altro.
test('l’AI fa una domanda: la carta sta nello schermo e si risponde scrivendo (iPhone 15)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await domandaAlTelefono(page, 'telefono-iphone');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #373 (D27): più account della stessa AI, dal telefono. Tutto a tocchi: «Aggiungi un account», Collega sull'account nuovo (la
// frase che dice di cambiare account nel browser), il menu «Chi lavora con te» con una riga per account, la frase della
// testata col suo account. Niente scorre di lato e il campo resta raggiungibile.
test('più account della stessa AI: si aggiunge e si sceglie a tocchi (iPhone 15)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		account: {
			claude: {
				base: { email: 'marta@casa.it', piano: 'pro' },
				dopoCollegamento: { email: 'lavoro@studio.it', piano: 'max' }
			}
		}
	});
	await page.goto('/');
	const f = await aggiungiAccount(page, 'tocco', 'telefono-iphone');
	await expect(f).toContainText('lavoro@studio.it è collegato');
	await foto(page, 'telefono-iphone', '30-account-collegato');
	await f.getByRole('button', { name: 'Fatto' }).tap();
	await expect(f).toBeHidden();
	await page
		.getByRole('dialog', { name: 'Impostazioni' })
		.getByRole('button', { name: 'Chiudi' })
		.tap();
	await expect(page.locator('.conversazione__dove')).toContainText('Claude · marta@casa.it');
	const menu = await menuChiLavora(page, 'tocco');
	await foto(page, 'telefono-iphone', '31-chi-lavora');
	await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).tap();
	await expect(page.locator('.conversazione__dove')).toContainText('Claude · lavoro@studio.it');
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, 'la pagina scorre di lato').toBe(false);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #405 (09/12/2026): un altro accesso a Codex sullo stesso computer annulla quello che si sta collegando. Dal telefono, a tocchi: la
// frase sul perché e quella su che cosa fare stanno nello schermo senza scorrere di lato, e «Riprova» si tocca e va in porto.
test('Codex annullato da un altro accesso: si dice perché e «Riprova» si tocca (iPhone 15)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			codex: { installata: true, collegata: false }
		},
		loginCade: { codex: 'annullato' }
	});
	await page.goto('/');
	await codexAnnullatoDaUnAltroAccesso(page, 'tocco', 'telefono-iphone');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #417: quanto ragiona il modello si sceglie dal foglio che sale dal basso («Quanto ragiona»): i segmenti si toccano (44 px), stanno nello schermo
// senza scorrere di lato, e la frase della testata dice il livello.
test('quanto ragiona Claude: si sceglie a tocchi dal foglio, e i segmenti stanno nello schermo (iPhone 15)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		modelliCli: MODELLI_CON_LIVELLI
	});
	await page.goto('/');
	await expect.poll(async () => (await chiamate(page, 'cli_models')).length).toBeGreaterThan(0);
	await page.waitForTimeout(150);
	// il foglio: ogni segmento sta dentro e si prende con il dito (almeno 44 px)
	const menu = await menuChiLavora(page, 'tocco');
	const misure = await menu.evaluate((m: Element) => {
		const f = m.getBoundingClientRect();
		return [...m.querySelectorAll('.menu__scala [role="radio"]')].map((b) => {
			const r = b.getBoundingClientRect();
			return { alto: Math.round(r.height), dentro: r.left >= f.left - 1 && r.right <= f.right + 1 };
		});
	});
	expect(misure).toHaveLength(6);
	for (const x of misure) {
		expect(x.alto, 'un segmento è più basso di 44 px').toBeGreaterThanOrEqual(44);
		expect(x.dentro, 'un segmento esce dal foglio').toBe(true);
	}
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	const comando = await scegliIlLivello(page, 'tocco', 'telefono-iphone', 'Massimo');
	await expect(comando).toContainText('Massimo');
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, 'la pagina scorre di lato').toBe(false);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #396: scrivere mentre l'AI lavora, a tocchi: «Ferma» accanto a «Invia», il messaggio in attesa coi comandi da toccare, «Ritira» e «Ferma» con la fila
test('scrivere mentre l’AI lavora, a tocchi: «Ferma» c’è, il messaggio sta in attesa e si ritira, «Ferma» li rimette nel campo (iPhone 15)', async ({
	page
}) => {
	test.setTimeout(60_000);
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 1500 });
	await mentreLavoraAlTelefono(page, 'telefono-iphone');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #398: la chiave che l'AI chiede, a tocchi: la carta arriva nel turno, il campo della chiave è in vista, «Salva» con un tocco, e la chiave non sta nella pagina
test('la chiave che l’AI chiede, a tocchi: la carta nel turno, il campo in vista, «Salva», e la chiave non resta nella pagina (iPhone)', async ({
	page
}) => {
	test.setTimeout(60_000);
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 400 });
	await chiaveAlTelefono(page, 'telefono-iphone');
	expect(errori, 'errori della pagina').toEqual([]);
});
