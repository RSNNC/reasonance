import { test, devices, expect } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { chiamate, computer, MODELLI_CON_LIVELLI } from './computer';
import { curriculum } from '../fixtures/documenti';
import {
	aggiungiAccount,
	avvisiNonCopronoLeTestate,
	campo,
	codexAnnullatoDaUnAltroAccesso,
	conversazione,
	menuChiLavora,
	domandaAlTelefono,
	mentreLavoraAlTelefono,
	chiaveAlTelefono,
	chiediIDocumenti,
	erroriDellaPagina,
	foto,
	percorsoAlTelefono,
	relazioneConImmagini,
	scegliIlLivello,
	tornaAPrima
} from './percorsi';

// Persona 4 — dal telefono (Android): la persona non aziendale che apre Reasonance sul telefono. Pixel 7 in Chromium,
// il motore di Android. Simulazione, non un telefono vero.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- il motore lo sceglie il progetto
const { defaultBrowserType, ...pixel } = devices['Pixel 7'];
test.use({ ...pixel, reducedMotion: 'reduce' });

test('dal primo avvio alla pagina nell’anteprima, a tocchi (Pixel 7)', async ({ page }) => {
	// il percorso intero, con «Guarda com'era» (#387) dentro il ritorno: più dei 30 s di serie
	test.setTimeout(60_000);
	const errori = erroriDellaPagina(page);
	await computer(page, { cli: { claude: { installata: true, collegata: false } } });
	await percorsoAlTelefono(page, 'telefono-android');
	// «ha rovinato il sito» (#353): torna a prima della risposta, e nel Codice la pagina è com'era
	await tornaAPrima(page, 'tocco', 'telefono-android');
	// i file della risposta (#376): la miniatura apre l'immagine a tutto schermo, il Word si apre col suo programma
	await relazioneConImmagini(page, 'tocco', 'telefono-android');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #355: sul telefono (che non esegue le AI: lo fa il computer o il server) l'interruttore delle notifiche sta in Voce e
// lettura, si tocca, e la riga sta nello schermo senza scorrere di lato. La notifica che parte è la stessa.
test('le notifiche del sistema: l’interruttore si tocca e la riga sta nello schermo (Pixel 7)', async ({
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
	await foto(page, 'telefono-android', '12-notifiche-interruttore');
	await interruttore.tap();
	await expect(interruttore).toHaveAttribute('aria-checked', 'false');
	await interruttore.tap();
	await expect(interruttore).toHaveAttribute('aria-checked', 'true');
});

// #356: l'AI fa una domanda. Sul telefono la carta «Claude ti chiede: …» sta tutta nello schermo, sopra il campo; niente
// pulsanti con risposte già pronte; si risponde toccando il campo e scrivendo, e la risposta è un messaggio come un altro.
test('l’AI fa una domanda: la carta sta nello schermo e si risponde scrivendo (Pixel 7)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await domandaAlTelefono(page, 'telefono-android');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #388: dal telefono (che non esegue le AI) un documento si guarda a tocchi: il Word in una cornice e il foglio in una tabella
// che scorre da sola dentro la sua pagina, mai la pagina di lato.
test('un documento da guardare: la pagina bianca sta nello schermo e la tabella scorre da sola (Pixel 7)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		documenti: {
			'curriculum.docx': { byte: Buffer.from(await curriculum()).toString('base64') },
			'larga.csv': {
				tabelle: {
					fogli: [
						{
							nome: '',
							righe: [
								Array.from({ length: 12 }, (_, i) => `colonna-lunga-${i + 1}`),
								Array.from({ length: 12 }, (_, i) => `valore-${i + 1}`)
							],
							righeTotali: 2,
							colonneTotali: 12
						}
					],
					fogliTotali: 1,
					formuleSenzaRisultato: 0
				}
			}
		}
	});
	await page.goto('/');
	await chiediIDocumenti(page, 'tocco');
	const palco = page.locator('#palco');
	await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).tap();
	await expect(palco).toBeVisible();
	await palco.getByRole('tab', { name: 'La cartella' }).tap();
	// l'albero si riapre col suo pulsante al telefono: il file si sceglie dall'albero
	const voce = palco.getByRole('treeitem', { name: /curriculum\.docx/ });
	if (!(await voce.isVisible()))
		await palco
			.getByRole('button', { name: /albero dei file/i })
			.first()
			.tap();
	await voce.tap();
	await expect(
		palco.getByText('curriculum.docx si apre con il programma del computer')
	).toBeVisible();
	const cornice = page.frameLocator('iframe[title="Anteprima di curriculum.docx"]');
	await expect(cornice.getByText('Maria Rossi')).toBeVisible();
	const vista = page.viewportSize()!;
	const pagina = (await palco.locator('figure.fuori__anteprima .fuori__pagina').boundingBox())!;
	expect(pagina.x, 'la pagina bianca comincia dentro lo schermo').toBeGreaterThanOrEqual(0);
	expect(pagina.x + pagina.width, 'e finisce dentro lo schermo').toBeLessThanOrEqual(
		vista.width + 0.5
	);
	await foto(page, 'telefono-android', '11-documento-word');

	// il foglio largo: la tabella scorre dentro la sua pagina, il documento no
	await palco
		.getByRole('button', { name: /albero dei file/i })
		.first()
		.tap();
	await palco.getByRole('treeitem', { name: /larga\.csv/ }).tap();
	const finestra = palco.getByRole('region', { name: 'Anteprima di larga.csv' });
	await expect(finestra).toBeVisible();
	const { scorreLei, scorrePagina } = await page.evaluate(() => {
		const f = document.querySelector('figure.fuori__anteprima .fuori__pagina') as HTMLElement;
		return {
			scorreLei: f.scrollWidth > f.clientWidth + 1,
			scorrePagina: document.documentElement.scrollWidth > innerWidth + 1
		};
	});
	expect(scorreLei, 'la tabella larga scorre dentro la sua pagina').toBe(true);
	expect(scorrePagina, 'la pagina dell’app non scorre di lato').toBe(false);
	await foto(page, 'telefono-android', '12-foglio-largo');
	expect(
		errori.filter((e) => !/document is sandboxed/.test(e)),
		'errori della pagina'
	).toEqual([]);
});

// #386: il risultato a tutto schermo copre la chat. Sotto non c'è niente da toccare né da raggiungere: la chat è inerte
// finché il risultato la copre, e torna viva con «Torna alla chat».
test('il risultato a tutto schermo copre la chat: sotto niente si tocca e niente si raggiunge (Pixel 7)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	await page.waitForSelector('#domanda');
	await page
		.getByRole('textbox', { name: 'La tua domanda' })
		.fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia', exact: true }).tap();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella.waitFor({ state: 'visible', timeout: 2000 }).then(
			() => true,
			() => false
		)
	)
		await cartella.getByRole('button', { name: 'Crea e comincia' }).tap();
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 15_000 }
	);

	const coperti = '.conversazione__testa, .conversazione__turni, .conversazione__campo, .linea';
	await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).tap();
	await expect(page.locator('#palco')).toBeVisible();
	for (const c of await page.locator(coperti).all()) await expect(c).toHaveAttribute('inert', '');
	// con la tastiera collegata al telefono (o il lettore di schermo che scorre): il fuoco resta nel risultato
	for (let i = 0; i < 16; i++) {
		await page.keyboard.press('Tab');
		const dove = await page.evaluate(() => {
			const f = document.activeElement;
			return !f || f === document.body
				? 'corpo'
				: f.closest('#palco')
					? 'risultato'
					: `altrove:${f.tagName}.${f.className}:${(f.textContent ?? '').trim().slice(0, 30)}`;
		});
		expect(dove, `Tab n. ${i + 1}`).not.toMatch(/^altrove/);
	}
	await foto(page, 'telefono-android', '60-risultato-copre-la-chat');
	await page.locator('#palco').getByRole('button', { name: 'Torna alla chat' }).tap();
	await expect(page.locator('#palco')).toBeHidden();
	for (const c of await page.locator(coperti).all()) await expect(c).not.toHaveAttribute('inert');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeFocused();
	expect(errori, 'errori della pagina').toEqual([]);
});

// #373 (D27): più account della stessa AI, dal telefono. Tutto a tocchi: «Aggiungi un account», Collega sull'account nuovo (la
// frase che dice di cambiare account nel browser), il menu «Chi lavora con te» con una riga per account, la frase della
// testata col suo account. Niente scorre di lato e il campo resta raggiungibile.
test('più account della stessa AI: si aggiunge e si sceglie a tocchi (Pixel 7)', async ({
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
	const f = await aggiungiAccount(page, 'tocco', 'telefono-android');
	await expect(f).toContainText('lavoro@studio.it è collegato');
	await foto(page, 'telefono-android', '30-account-collegato');
	await f.getByRole('button', { name: 'Fatto' }).tap();
	await expect(f).toBeHidden();
	await page
		.getByRole('dialog', { name: 'Impostazioni' })
		.getByRole('button', { name: 'Chiudi' })
		.tap();
	await expect(page.locator('.conversazione__dove')).toContainText('Claude · marta@casa.it');
	const menu = await menuChiLavora(page, 'tocco');
	await foto(page, 'telefono-android', '31-chi-lavora');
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
test('Codex annullato da un altro accesso: si dice perché e «Riprova» si tocca (Pixel 7)', async ({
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
	await codexAnnullatoDaUnAltroAccesso(page, 'tocco', 'telefono-android');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #417: quanto ragiona il modello si sceglie dal foglio che sale dal basso («Quanto ragiona»): i segmenti si toccano (44 px), stanno nello schermo
// senza scorrere di lato, e la frase della testata dice il livello.
test('quanto ragiona Claude: si sceglie a tocchi dal foglio, e i segmenti stanno nello schermo (Pixel 7)', async ({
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
	const comando = await scegliIlLivello(page, 'tocco', 'telefono-android', 'Massimo');
	await expect(comando).toContainText('Massimo');
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, 'la pagina scorre di lato').toBe(false);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('la chat più grande non cambia il telefono: niente confine, niente «Mostra solo la chat», «La pagina» apre il foglio (Pixel 7, #418)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	// una scelta fatta al computer (risultato nascosto, chat larga) non cambia il telefono: resta ricordata per quando la finestra torna larga
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-risultato', 'nascosto');
		localStorage.setItem('reasonance-colonna', '40');
	});
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await campo(page).fill('Leggi il progetto');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(page.getByRole('separator', { name: 'Larghezza della chat' })).toBeHidden();
	await expect(page.getByRole('button', { name: 'Mostra solo la chat' })).toBeHidden();
	// la chat occupa tutta la larghezza, come sempre
	const larghezza = await page.evaluate(() => ({
		chat: document.querySelector('.conversazione__testa')!.getBoundingClientRect().width,
		finestra: innerWidth,
		scorre: document.documentElement.scrollWidth
	}));
	expect(larghezza.chat).toBeCloseTo(larghezza.finestra, 0);
	expect(larghezza.scorre).toBeLessThanOrEqual(larghezza.finestra);
	// «La pagina» apre il risultato a tutto schermo e «Torna alla chat» lo richiude
	await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).tap();
	await expect(page.locator('#palco')).toBeVisible();
	await page.getByRole('button', { name: 'Torna alla chat' }).tap();
	await expect(page.locator('#palco')).toBeHidden();
	expect(await page.evaluate(() => localStorage.getItem('reasonance-risultato'))).toBe('nascosto');
	expect(errori, 'errori della pagina').toEqual([]);
});

// La casa col progetto sul telefono (#426): il risultato non è in vista, e al suo posto sopra il saluto c'è il progetto in figurina (della famiglia
// delle tessere di «I tuoi progetti»), col suo nome e il suo stato; un tocco apre il foglio «La pagina», e «Torna alla chat» riporta il fuoco a lei.
const CARTELLA_AL_TELEFONO = '/home/persona/progetti/ciclofficina';
for (const [stato, parole, finto] of [
	['sito acceso', 'La pagina, com’è adesso', { progettoAvviabile: 'npm run dev' }],
	[
		'sito spento che si avvia',
		'Il sito è spento. Puoi avviarlo.',
		{ progettoAvviabile: 'npm run dev', progettoSpento: true }
	],
	[
		'cartella con un index.html',
		'Sito spento. La pagina è pronta',
		{ apertaDa: { cartella: CARTELLA_AL_TELEFONO, file: { 'index.html': '<h1>x</h1>' } } }
	],
	['cartella senza pagina', 'Ancora nessuna pagina', {}]
] as const)
	test(`la casa col progetto: la figurina dice lo stato (${stato}), un tocco apre «La pagina» e «Torna alla chat» la riporta (Pixel 7)`, async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			apertaDa: { cartella: CARTELLA_AL_TELEFONO },
			...finto
		});
		await page.goto('/');
		const figurina = page.locator('[data-tessera-progetto]');
		await expect(figurina).toBeVisible();
		await expect(figurina).toContainText('ciclofficina');
		await expect(figurina).toContainText(parole);
		// a norma, anche al telefono: il nome della figurina contiene ciò che si legge sopra di lei (WCAG 2.5.3, `label-content-name-mismatch`)
		await expectNoPageA11yViolations(page);
		// il lettore sente il nome e lo stato, una volta sola
		await expect(figurina).toHaveAttribute(
			'aria-label',
			`Apri «La pagina» per ciclofficina. ${parole}`
		);
		// il risultato non è in vista (è un foglio chiuso), e «La pagina» sta nella testata
		await expect(page.locator('#palco')).toBeHidden();
		await expect(
			page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' })
		).toBeVisible();
		await foto(page, 'telefono-android', `casa-col-progetto-${stato.replaceAll(' ', '-')}`);
		// il bersaglio si prende col dito: almeno 44 px
		const r = (await figurina.boundingBox())!;
		expect(r.height).toBeGreaterThanOrEqual(44);
		await figurina.tap();
		await expect(page.locator('#palco')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Torna alla chat' })).toBeFocused();
		await page.getByRole('button', { name: 'Torna alla chat' }).tap();
		await expect(figurina).toBeFocused();
		await expect(campo(page)).toBeVisible();
		// la prima domanda dal telefono: parte, e il foglio non si apre da solo sopra la risposta
		await campo(page).fill('Metti gli orari in evidenza');
		await page.getByRole('button', { name: 'Invia' }).tap();
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
		await expect(page.locator('[data-tessera-progetto]')).toHaveCount(0);
		expect(errori, 'errori della pagina').toEqual([]);
	});

// #432 (`percorso-v1.8.33`): dal telefono, «Apri nel browser» dal «…» della pagina a foglio aperto. L'avviso sta dentro la pagina, non copre «Torna alla
// chat» né le tre viste; chiudendo il foglio scivola sotto la testata della chat (dove prima copriva «Nuova chat» e «La pagina») e non copre niente. Il
// tocco non lo ferma: il suo tempo si ferma solo col fuoco (un tocco su un comando) o col puntatore che si muove, e il telefono non ha il puntatore.
test('«Apri nel browser» dal foglio della pagina: l’avviso non copre i comandi, e chiuso il foglio sta sotto la testata della chat (Pixel 7, #432)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		apertaDa: { cartella: CARTELLA_AL_TELEFONO },
		progettoAvviabile: 'npm run dev'
	});
	await page.goto('/');
	await page.locator('[data-tessera-progetto]').tap();
	const palco = page.locator('#palco');
	await expect(palco).toBeVisible();
	await palco.getByRole('button', { name: 'Altro sulla pagina' }).tap();
	await page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: /Apri nel browser/ })
		.tap();
	const avviso = page.locator('.avviso', { hasText: 'Ho chiesto al browser di aprirlo' });
	await expect(avviso).toBeVisible();
	expect(await avvisiNonCopronoLeTestate(page), 'foglio aperto').toEqual([]);
	await foto(page, 'telefono-android', 'avviso-foglio-aperto');
	// chiuso il foglio, l'avviso sta sotto la testata della chat e non la copre
	await page.getByRole('button', { name: 'Torna alla chat' }).tap();
	await expect(palco).toBeHidden();
	await expect(avviso).toBeVisible();
	expect(await avvisiNonCopronoLeTestate(page), 'foglio chiuso').toEqual([]);
	const sotto = await page.evaluate(() => ({
		avviso: document.querySelector('.avviso')!.getBoundingClientRect().top,
		testata: document.querySelector('.conversazione__testa')!.getBoundingClientRect().bottom
	}));
	expect(sotto.avviso, 'sotto la testata della chat').toBeGreaterThanOrEqual(sotto.testata);
	await foto(page, 'telefono-android', 'avviso-foglio-chiuso');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #434 (`percorso-v1.8.33`): dal telefono col testo grande (175%) gli esempi della casa non restano tagliati dal campo: si mostrano solo quelli che
// stanno interi (la frase sotto il saluto non c'è, il campo dice già la stessa cosa) e, se nessuno ci sta, il taglio cade fra un blocco e l'altro.
test('la casa col progetto col testo al 175%: nessun esempio e nemmeno il saluto restano tagliati dal campo (Pixel 7, #434)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-font-size', 'xxlarge');
	});
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		apertaDa: { cartella: CARTELLA_AL_TELEFONO },
		progettoAvviabile: 'npm run dev'
	});
	await page.goto('/');
	await expect(page.locator('[data-tessera-progetto]')).toBeVisible();
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
	await page.waitForTimeout(500);
	const posti = await page.evaluate(() => {
		document.querySelector('.app__corpo')?.scrollTo(0, 0);
		const cima = document.querySelector('.conversazione__campo')!.getBoundingClientRect().top;
		const posto = (el: Element | null) => {
			if (!el || (el as HTMLElement).hidden || !(el as HTMLElement).offsetParent) return 'nascosto';
			const r = el.getBoundingClientRect();
			return r.bottom <= cima + 0.5 ? 'intero' : r.top >= cima - 0.5 ? 'sotto' : 'tagliato';
		};
		return {
			esempi: [...document.querySelectorAll('.casa__esempi li')].map(posto),
			saluto: posto(document.querySelector('.casa__saluto')),
			frase: posto(document.querySelector('.casa__domanda'))
		};
	});
	expect(posti.esempi, 'esempi').not.toContain('tagliato');
	expect(posti.saluto, 'saluto').not.toBe('tagliato');
	// la frase sotto il saluto non c'è dal 150% al telefono (il campo dice già la stessa cosa)
	expect(posti.frase).toBe('nascosto');
	await foto(page, 'telefono-android', 'casa-col-progetto-175');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #436 (`percorso-v1.8.35`): dal telefono, in una cartella di documenti la tessera dice «N documenti» e apre «La cartella»; «Le chat non si salvano sul disco»
// è una riga della casa, corta, che non copre la tessera, e la × col tocco manda il fuoco alla tessera (la tastiera del telefono non si apre).
test('una cartella di documenti dal telefono: la tessera dice quanti sono e apre «La cartella»; l’avviso del disco è una riga corta che si chiude col tocco (Pixel 7, #436)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	const word = await curriculum();
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		archivioRotto: 'Error: database or disk is full (SQLITE_FULL)',
		apertaDa: {
			cartella: '/home/persona/documenti/pratiche',
			file: { 'curriculum.docx': '', 'ricevuta.pdf': '', 'spese.xlsx': '' }
		},
		documenti: { 'curriculum.docx': { byte: Buffer.from(word).toString('base64') } }
	});
	await page.goto('/');
	const tessera = page.locator('[data-tessera-progetto]');
	await expect(tessera).toContainText('3 documenti');
	// la riga del disco sta sopra la tessera, corta, e non la copre
	const riga = page.locator('#casa-inizio > .avviso[data-in-riga]');
	await expect(riga).toBeVisible({ timeout: 10_000 });
	await page.waitForTimeout(900);
	const posti = await page.evaluate(() => ({
		riga: document.querySelector('#casa-inizio > .avviso')!.getBoundingClientRect().bottom,
		tessera: document.querySelector('[data-tessera-progetto]')!.getBoundingClientRect().top
	}));
	expect(posti.riga, 'la riga non copre la tessera').toBeLessThanOrEqual(posti.tessera + 1);
	// #441 (punto 6, m-n2): il progetto di documenti è una riga col segno della cartella (non il riquadro con l'icona), e la carta sta attaccata alla
	// testata: il posto che avanza sta fra la carta e la riga, non sopra la carta
	const forma = await page.evaluate(() => {
		const t = document.querySelector<HTMLElement>('[data-tessera-progetto]')!;
		return {
			riga: t.hasAttribute('data-documenti'),
			alta: t.getBoundingClientRect().height,
			segno: t.querySelector('.tessera__segno')?.getAttribute('data-icona'),
			sottoLaTestata:
				document.querySelector('#casa-inizio > .avviso')!.getBoundingClientRect().top -
				document.querySelector('.conversazione__testa')!.getBoundingClientRect().bottom
		};
	});
	expect(forma.riga, 'la tessera dei documenti è la riga').toBe(true);
	expect(forma.segno).toBe('cartella');
	expect(forma.alta, 'una riga, non un riquadro').toBeLessThan(70);
	expect(forma.sottoLaTestata, 'la carta sta attaccata alla testata').toBeLessThanOrEqual(32);
	await foto(page, 'telefono-android', 'cartella-di-documenti-riga-disco');
	// la × col tocco: il fuoco va alla tessera, senza anello
	await riga.getByRole('button', { name: "Chiudi l'avviso" }).tap();
	await expect(riga).toHaveCount(0);
	expect(
		await page.evaluate(() => ({
			tessera: document.activeElement?.matches('[data-tessera-progetto]'),
			anello: document.activeElement?.matches(':focus-visible')
		}))
	).toEqual({ tessera: true, anello: false });
	// la tessera apre «La cartella», col documento segnato
	await tessera.tap();
	const palco = page.locator('#palco');
	await expect(palco.getByRole('tab', { name: 'La cartella' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect(palco.locator('[data-percorso="curriculum.docx"]')).toHaveAttribute(
		'aria-current',
		'true'
	);
	await foto(page, 'telefono-android', 'cartella-di-documenti-aperta');
	// gli script d'avvio del banco di prova girano anche nella cornice isolata di Word, dove non possono leggere `localStorage`: è il banco, non l'app
	expect(
		errori.filter((e) => !/document is sandboxed/.test(e)),
		'errori della pagina'
	).toEqual([]);
});

// #441 (`percorso-v1.8.37`): dal telefono piccolo (360×640) con «Le chat non si salvano sul disco» la casa non ha un riquadro che scorre da sé: scorre la finestra
// intera, «I tuoi progetti» stanno sotto il campo e si raggiungono scorrendo, e da lì si apre una cartella con un tocco.
test.describe('dal telefono piccolo (360×640, #441)', () => {
	test.use({ viewport: { width: 360, height: 640 } });
	test('con l’avviso del disco la finestra scorre tutta: il saluto e un esempio sopra il campo, i progetti sotto, e un tocco sulla × li riporta sopra', async ({
		page
	}) => {
		const errori = erroriDellaPagina(page);
		await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			archivioRotto: 'Error: database or disk is full (SQLITE_FULL)'
		});
		await page.goto('/');
		const riga = page.locator('#casa-inizio > .avviso[data-in-riga]');
		await expect(riga).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(1200);
		const posti = () =>
			page.evaluate(() => {
				const corpo = document.querySelector<HTMLElement>('.app__corpo')!;
				const casa = document.querySelector<HTMLElement>('#casa-inizio')!;
				const cima = document.querySelector('.conversazione__campo')!.getBoundingClientRect().top;
				return {
					scorreDaSe:
						casa.scrollHeight > casa.clientHeight + 1 &&
						/(auto|scroll)/.test(getComputedStyle(casa).overflowY),
					finestraScorre: corpo.scrollHeight > corpo.clientHeight + 1,
					salutoSopra:
						document.querySelector('.casa__saluto')!.getBoundingClientRect().bottom <= cima + 1,
					esempiSopra: [...document.querySelectorAll('.casa__esempi li')].filter(
						(li) => !(li as HTMLElement).hidden && li.getBoundingClientRect().bottom <= cima + 1
					).length,
					progettiSotto:
						document.querySelector('.casa__progetti')!.getBoundingClientRect().top >= cima - 1
				};
			});
		const col = await posti();
		await foto(page, 'telefono-android', 'casa-piccolo-avviso-disco');
		expect(col.scorreDaSe, 'la colonna non scorre da sé').toBe(false);
		expect(col.finestraScorre, 'scorre la finestra intera').toBe(true);
		expect(col.salutoSopra, 'il saluto sopra il campo').toBe(true);
		expect(col.esempiSopra, 'almeno un esempio sopra il campo').toBeGreaterThanOrEqual(1);
		expect(col.progettiSotto, 'i progetti sotto il campo').toBe(true);
		// si scorre fino ai progetti e si tocca «Apri una cartella»: i progetti si raggiungono
		await page.getByRole('button', { name: /Apri una cartella/ }).scrollIntoViewIfNeeded();
		await expect(page.getByRole('button', { name: /Apri una cartella/ })).toBeInViewport();
		await page.evaluate(() => document.querySelector('.app__corpo')!.scrollTo(0, 0));
		// la × col tocco: la riga se ne va, i progetti tornano sopra il campo, il fuoco non va nel campo
		await riga.getByRole('button', { name: "Chiudi l'avviso" }).tap();
		await expect(riga).toHaveCount(0);
		await page.waitForTimeout(900);
		const dopo = await posti();
		expect(dopo.progettiSotto, 'chiusa la riga i progetti tornano sopra il campo').toBe(false);
		expect(await page.evaluate(() => document.activeElement?.id)).not.toBe('domanda');
		expect(errori, 'errori della pagina').toEqual([]);
	});
});

test('quanto resta dell’abbonamento dal telefono: la misura sta nel foglio senza scorrere di lato, l’avviso si legge e «Apri una chat nuova» si tocca (Pixel 7, #354)', async ({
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
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia', exact: true }).tap();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible({ timeout: 1500 }).catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).tap();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });

	// l'avviso nella chat: sta nello schermo, il testo si legge intero e il comando si prende col dito (44 px)
	const carta = page.locator('[data-avviso-quota]');
	await carta.scrollIntoViewIfNeeded();
	await expect(carta).toBeVisible();
	const misure = await carta.evaluate((el) => {
		const r = el.getBoundingClientRect();
		const c = el.querySelector('button')!.getBoundingClientRect();
		const t = el.querySelector('.avviso-chat__testo') as HTMLElement;
		return {
			dentro: r.left >= 0 && r.right <= window.innerWidth,
			bottone: Math.round(c.height),
			tagliato: t.scrollWidth > t.clientWidth + 1
		};
	});
	expect(misure.dentro, 'la carta esce dallo schermo').toBe(true);
	expect(misure.bottone, 'il comando è più basso di 44 px').toBeGreaterThanOrEqual(44);
	expect(misure.tagliato, 'il testo è tagliato').toBe(false);
	await foto(page, 'telefono-android', '70-resta-poco-avviso');

	// il foglio di «Chi lavora con te»: le due finestre dentro, e la pagina non scorre di lato
	const menu = await menuChiLavora(page, 'tocco');
	await expect(menu.locator('.quota__finestra')).toHaveCount(2);
	const fuori = await menu.evaluate((m: Element) => {
		const f = m.getBoundingClientRect();
		return [...m.querySelectorAll('.quota__finestra, .quota__parole > span')].filter((e) => {
			const r = e.getBoundingClientRect();
			return r.left < f.left - 1 || r.right > f.right + 1;
		}).length;
	});
	expect(fuori, 'la misura esce dal foglio').toBe(0);
	await foto(page, 'telefono-android', '71-resta-poco-foglio');
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, 'la pagina scorre di lato').toBe(false);
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await carta.getByRole('button', { name: 'Apri una chat nuova' }).tap();
	await expect(page.getByText('Che cosa facciamo?')).toBeVisible();
	expect(errori, 'errori della pagina').toEqual([]);
});

// #396: scrivere mentre l'AI lavora, a tocchi: «Ferma» accanto a «Invia», il messaggio in attesa coi comandi da toccare, «Ritira» e «Ferma» con la fila
test('scrivere mentre l’AI lavora, a tocchi: «Ferma» c’è, il messaggio sta in attesa e si ritira, «Ferma» li rimette nel campo (Pixel 7)', async ({
	page
}) => {
	test.setTimeout(60_000);
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 1500 });
	await mentreLavoraAlTelefono(page, 'telefono-android');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #398: la chiave che l'AI chiede, a tocchi: la carta arriva nel turno, il campo della chiave è in vista, «Salva» con un tocco, e la chiave non sta nella pagina
test('la chiave che l’AI chiede, a tocchi: la carta nel turno, il campo in vista, «Salva», e la chiave non resta nella pagina (Pixel 7)', async ({
	page
}) => {
	test.setTimeout(60_000);
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 400 });
	await chiaveAlTelefono(page, 'telefono-android');
	expect(errori, 'errori della pagina').toEqual([]);
});
