import { test, expect } from '@playwright/test';
import {
	chiamate,
	clicNotifica,
	computer,
	finestraDietro,
	MODELLI_CON_LIVELLI,
	notificheDelSistema
} from './computer';
import { curriculum, pdf } from '../fixtures/documenti';
import { colonna, elenco } from '../aiuti';
import {
	aggiungiAccount,
	avvisiNonCopronoLeTestate,
	campo,
	chiediIDocumenti,
	menuChiLavora,
	erroriDellaPagina,
	foto,
	premi,
	primaPagina,
	primoAvvioCollegaClaude,
	relazioneConImmagini,
	scegliIlLivello,
	tornaAPrima
} from './percorsi';

// Persona 1 — la persona non aziendale (studio #368, docs/product/flusso-utente/README.md): ha un abbonamento, non
// sa che cos'è un terminale, vuole fare una cosa sua. Al computer, col mouse, testo normale. Il percorso intero: apre
// Reasonance la prima volta, collega la sua AI, chiede una pagina, la vede nell'anteprima, la rovina e torna a com'era,
// controlla le Impostazioni.

const PERSONA = 'non-aziendale';

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

test('dal primo avvio alla pagina nell’anteprima, senza un terminale', async ({ page }) => {
	const errori = erroriDellaPagina(page);
	await computer(page, { cli: { claude: { installata: true, collegata: false } } });

	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);

	// il server dell'agente diventa l'anteprima, da sola: la persona non deve sapere che cos'è localhost
	const palco = page.locator('#palco');
	await expect(palco.getByRole('tab', { name: 'La pagina' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect(
		page.frameLocator('iframe[title^="La pagina, com"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
	await foto(page, PERSONA, '05-anteprima');

	// che cosa ha fatto, detto come lo direbbe chi lo fa
	await premi(palco.getByRole('tab', { name: 'La storia' }), 'clic');
	await expect(palco.locator('.storia__azioni').first()).toContainText('index.html');
	await expect(palco.locator('.storia__esito').first()).toContainText('Fatto');
	await foto(page, PERSONA, '06-attivita');

	// «ha rovinato il sito» (#353): chiede tutto rosso, non le piace, torna a prima della risposta
	await tornaAPrima(page, 'clic', PERSONA);

	// una relazione con due immagini (#376): le immagini si guardano in Reasonance, il Word si apre col suo programma
	await relazioneConImmagini(page, 'clic', PERSONA);

	// le Impostazioni dicono che la sua AI è collegata
	await premi(page.getByRole('banner').getByRole('button', { name: 'Impostazioni' }), 'clic');
	const impostazioni = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(impostazioni).toBeVisible();
	await premi(
		impostazioni
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'La tua AI' }),
		'clic'
	);
	await expect(impostazioni.locator('.ai-riga').filter({ hasText: 'Claude Code' })).toContainText(
		'pronta'
	);
	await foto(page, PERSONA, '07-impostazioni');

	expect(errori, 'errori della pagina').toEqual([]);
});

// D23: un errore si dice con una frase semplice; il dettaglio sta nel registro, facile da raggiungere, per segnalarlo.
// La persona non aziendale incontra un errore, apre «Vedi i dettagli», copia il registro da incollare in una
// segnalazione (senza chiavi né token).
test('un errore: la frase semplice, «Vedi i dettagli», il registro da copiare per segnalarlo', async ({
	page,
	context
}) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		avvioRotto:
			'spawn /usr/bin/claude: EACCES (permesso negato) · Authorization: Bearer abcdefghijklmnop123'
	});
	await page.goto('/');
	await campo(page).fill('Fammi una pagina');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await expect(cartella.getByRole('textbox', { name: 'Nome della cartella' })).toBeFocused();
	await page.keyboard.press('Enter');
	const scheda = page.locator('.errore-scheda').last();
	await expect(scheda).toContainText('Claude si è fermato');
	await expect(scheda).not.toContainText('EACCES');
	await scheda.getByRole('button', { name: 'Vedi i dettagli' }).click();
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	const reg = imp.getByRole('region', { name: 'Registro' });
	await expect(reg).toBeVisible();
	await expect(reg.getByText('Chiavi e token non ci sono', { exact: false })).toBeVisible();
	await expect(reg.locator('.registro__riga[data-indicata] .registro__vero')).toContainText(
		'EACCES'
	);
	await foto(page, 'non-aziendale', '20-registro');
	await reg.getByRole('button', { name: 'Copia il registro' }).click();
	await expect(reg.getByRole('button', { name: 'Copiato' })).toBeVisible();
	const copiato = await page.evaluate(() => navigator.clipboard.readText());
	expect(copiato).toMatch(/^Registro di Reasonance /);
	expect(copiato).toContain('[Claude Code · errore]');
	expect(copiato).toContain('EACCES (permesso negato)');
	expect(copiato).not.toContain('abcdefghijklmnop123');
});

// #390: il disco non scrive (pieno). L'avviso fermo c'è e RESTA: scrivere nel campo (le bozze si salvano in un file a parte)
// non lo toglie, e non torna a pezzi. Quando il disco è di nuovo buono l'app riprova da sola e l'avviso se ne va, senza che
// la persona faccia niente, con le chat davvero sul disco.
test('il disco non scrive: l’avviso resta anche se le bozze si salvano, e se ne va da solo quando il disco torna', async ({
	page
}) => {
	test.setTimeout(90_000);
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		archivioRotto: 'Error: database or disk is full (SQLITE_FULL)'
	});
	await page.goto('/');
	const avviso = page.locator('.avviso[data-fermo][data-errore]');
	await expect(avviso).toBeVisible({ timeout: 10_000 });
	await expect(avviso).toContainText('Le chat non si salvano sul disco');
	// l'app riprova già da sola (#390): l'avviso lo dice, così chi legge non va a cercare un comando che non c'è
	await expect(avviso).toContainText(
		"Finché l'app resta aperta le modifiche ci sono, ma chiudendola andrebbero perse. Riprovo automaticamente."
	);

	// scrive: la bozza va sul disco (un altro file), le chat no. L'avviso non sparisce, nemmeno dopo una pausa
	await campo(page).fill('Una cosa che sto ancora scrivendo');
	await expect
		.poll(async () => (await chiamate(page, 'archivio_salva_bozze')).length, { timeout: 5000 })
		.toBeGreaterThan(0);
	await page.waitForTimeout(1500);
	await expect(avviso).toBeVisible();
	await foto(page, PERSONA, '50-disco-pieno-avviso');

	// il disco torna: l'app riprova da sola (2 s, poi 4, poi 8…) e l'avviso se ne va
	await page.evaluate(() => {
		(window as unknown as Record<string, unknown>).__archivioRotto = false;
	});
	await expect(avviso).toHaveCount(0, { timeout: 25_000 });
	const sulDisco = await page.evaluate(() => localStorage.getItem('finto.archivio') ?? '');
	expect(sulDisco).toContain('Nuova chat');
	expect(errori).toEqual([]);
});

// D25: il registro resta 7 giorni. Ieri qualcosa non è andato; oggi la persona riapre Reasonance per segnalarlo e lo
// trova nel registro, sotto «Ieri». Ciò che succede oggi resta anche dopo aver richiuso e riaperto l'app; ciò che ha più
// di 7 giorni non c'è più.
test('il giorno dopo: il registro tiene ieri e i giorni prima, divisi per giorno, anche dopo un riavvio', async ({
	page,
	context
}) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		registroGiorni: [
			{ giorniFa: 9, area: 'Reasonance', testo: 'Una riga di nove giorni fa.' },
			{
				giorniFa: 3,
				ora: '09:12',
				area: 'Claude Code',
				testo: 'Claude Code avviato in Ciclofficina.'
			},
			{
				giorniFa: 1,
				ora: '20:58',
				area: 'Anteprima',
				livello: 'errore',
				testo: 'L’anteprima non è partita.',
				dettaglio: 'npx vite --port 5173\nError: Port 5173 is already in use'
			}
		]
	});
	await page.goto('/');
	const apriRegistro = async () => {
		await premi(page.getByRole('banner').getByRole('button', { name: 'Impostazioni' }), 'clic');
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		await premi(
			imp.getByRole('navigation', { name: 'Sezioni' }).getByRole('button', { name: 'Registro' }),
			'clic'
		);
		const reg = imp.getByRole('region', { name: 'Registro' });
		await expect(reg).toBeVisible();
		return { imp, reg };
	};
	const primo = await apriRegistro();
	const imp = primo.imp;
	let reg = primo.reg;
	await expect(imp.getByText('Gli errori degli ultimi 7 giorni', { exact: false })).toBeVisible();
	const date = reg.locator('.registro__data');
	await expect(date).toHaveCount(3);
	await expect(date.nth(0)).toHaveText(/^Oggi · /);
	await expect(date.nth(1)).toHaveText(/^Ieri · /);
	await expect(reg.getByRole('region', { name: /^Ieri · / })).toContainText(
		'L’anteprima non è partita.'
	);
	await expect(reg).not.toContainText('nove giorni fa');
	// l'errore di ieri si apre come quelli di oggi
	await premi(reg.getByRole('button', { name: /L’anteprima non è partita/ }), 'clic');
	await expect(reg.locator('.registro__riga[data-aperta] .registro__vero')).toContainText(
		'Port 5173 is already in use'
	);
	await foto(page, PERSONA, '21-registro-ieri');
	// «Solo gli errori» conta anche quello di ieri
	await expect(reg.getByRole('radio', { name: /Solo gli errori/ })).toHaveText(
		/Solo gli errori\s*1/
	);
	// il testo copiato ha anche i giorni prima, e la sua testata dice 7 giorni
	await premi(reg.getByRole('button', { name: 'Copia il registro' }), 'clic');
	const copiato = await page.evaluate(() => navigator.clipboard.readText());
	expect(copiato).toMatch(/^Registro di Reasonance .*\nLe ultime \d+ voci degli ultimi 7 giorni/);
	expect(copiato).toContain('[Anteprima · errore] L’anteprima non è partita.');
	expect(copiato).not.toContain('nove giorni fa');

	// richiude e riapre: la riga d'avvio di oggi è sul disco, e c'è anche quella nuova
	await page.waitForFunction(() =>
		(JSON.parse(localStorage.getItem('finto.registro') ?? '[]') as { testo: string }[]).some((r) =>
			/^Reasonance.*è partita/.test(r.testo)
		)
	);
	await page.reload();
	({ reg } = await apriRegistro());
	const oggi = reg.getByRole('region', { name: /^Oggi · / });
	await expect(
		oggi.locator('.registro__frase').filter({ hasText: /^Reasonance.*è partita/ })
	).toHaveCount(2);
	await expect(reg.getByRole('region', { name: /^Ieri · / })).toContainText(
		'L’anteprima non è partita.'
	);
});

// #355: lei non sta a guardare. Chiede la pagina, passa a un'altra finestra, e quando Claude ha finito il sistema glielo
// dice con le sue parole (il nome del suo lavoro, non quelle dell'AI); un clic la riporta nella chat. Mentre guardava
// Reasonance, invece, non è partito niente.
test('si allontana mentre Claude lavora: la notifica dice che ha finito, il clic la riporta alla chat', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await computer(page, { cli: { claude: { installata: true, collegata: false } } });
	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);
	// stava guardando: la schermata ha chiesto, il sistema non ha mostrato niente
	await expect.poll(() => chiamate(page, 'notifica_sistema').then((c) => c.length)).toBe(1);
	expect(await notificheDelSistema(page)).toEqual([]);

	// passa a un'altra finestra e lascia lavorare
	await finestraDietro(page);
	await campo(page).fill('Metti il menu in una pagina a parte');
	await campo(page).press('Enter');
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	const [notifica] = await notificheDelSistema(page);
	// le parole sono le sue: il nome del progetto e che cosa è successo, niente della risposta dell'AI
	expect(`${notifica!.titolo}. ${notifica!.testo}`).toBe(
		'Claude ha finito in Pagina per il mio ristorante. Fatto: 1 azione, 1 file cambiato.'
	);
	expect(notifica!.titolo + notifica!.testo).not.toMatch(/localhost|index\.html|pagina è pronta/);

	// il clic: torna a Reasonance, nella chat, col campo pronto
	await clicNotifica(page, notifica!.chat);
	await expect(campo(page)).toBeFocused();
	await expect(page.locator('#turni')).toContainText('Metti il menu in una pagina a parte');
	await foto(page, PERSONA, '08-dopo-la-notifica');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #356: l'AI le chiede una cosa. Lei non lo ha scelto e non vuole che Claude decida da solo: la domanda sta in chat, «Claude ti
// chiede: …», e il sistema glielo dice se è altrove («… ti chiede una cosa», senza le parole di Claude). Torna, e risponde
// scrivendo, come a una persona; Claude non è andato avanti da solo, e adesso prosegue con ciò che ha detto lei.
test('Claude le chiede una cosa mentre è altrove: la notifica lo dice, risponde scrivendo, e Claude prosegue', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await computer(page, { cli: { claude: { installata: true, collegata: false } } });
	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);

	await finestraDietro(page);
	await campo(page).fill('Aggiungi il modulo anche in inglese');
	await campo(page).press('Enter');
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	const [notifica] = await notificheDelSistema(page);
	expect(notifica!.titolo).toMatch(/^Claude ti chiede una cosa in /);
	expect(notifica!.testo).toBe('Rispondi dalla chat: Claude aspetta.');
	expect(notifica!.titolo + notifica!.testo).not.toMatch(/modulo|stessa pagina/);

	// torna con il clic: la domanda in chat, il campo pronto per rispondere
	await clicNotifica(page, notifica!.chat);
	const carta = page.locator('#turni .turno__chiede');
	await expect(carta).toContainText('Claude ti chiede: Il modulo in inglese lo metto');
	await expect(carta).toContainText('Rispondi qui sotto: Claude aspetta.');
	await expect(campo(page)).toBeFocused();
	await expect(campo(page)).toHaveAttribute('placeholder', 'Rispondi a Claude');
	await expect(page.locator('.segno[data-aspetta]')).toHaveCount(1);
	await foto(page, PERSONA, '09-claude-le-chiede-una-cosa');

	// scrive la risposta: arriva come lei l'ha scritta, e Claude va avanti da lì
	await campo(page).fill('Nella stessa pagina, sotto quello in italiano');
	await campo(page).press('Enter');
	await expect(page.locator('#turni')).toContainText(
		'Ricevuto: «Nella stessa pagina, sotto quello in italiano».'
	);
	// risposta la domanda, la carta resta (decisione dell'08/12/2026, giudizio b8) senza la riga che aspetta, e l'esito dice «Ti ha chiesto»
	await expect(carta).toHaveCount(1);
	await expect(carta).toContainText('Claude ti chiede: Il modulo in inglese lo metto');
	await expect(carta).not.toContainText('aspetta');
	await expect(
		page.locator('#turni .turno__esito').filter({ hasText: 'Ti ha chiesto' })
	).toHaveCount(1);
	await expect(page.locator('.segno[data-aspetta]')).toHaveCount(0);
	await foto(page, PERSONA, '10-dopo-la-risposta');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #388: l'AI prepara un curriculum in Word, un foglio dei mesi e un PDF; la persona li vuole guardare senza uscire da
// Reasonance. Li trova in «La cartella», li guarda, e per lavorarci li apre con il programma del computer.
test('i documenti che l’AI prepara si guardano senza uscire: Word, foglio e PDF nel risultato', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		documenti: {
			'curriculum.docx': { byte: Buffer.from(await curriculum()).toString('base64') },
			'totali-per-mese.xlsx': {
				tabelle: {
					fogli: [
						{
							nome: 'Mesi',
							righe: [
								['mese', 'casa', 'spesa'],
								['gennaio', '720', '402'],
								['febbraio', '720', '388']
							],
							righeTotali: 3,
							colonneTotali: 3
						}
					],
					fogliTotali: 1,
					formuleSenzaRisultato: 0
				}
			},
			'curriculum-2019.pdf': { byte: Buffer.from(pdf({ pagine: 2 })).toString('base64') }
		}
	});
	await page.goto('/');
	await chiediIDocumenti(page, 'clic');
	const palco = page.locator('#palco');
	await palco.getByRole('tab', { name: 'La cartella' }).click();
	await foto(page, PERSONA, '11-documenti-cartella');

	// il Word: il testo della persona, nella pagina bianca, e la frase che dice dove si lavora
	await palco.getByRole('treeitem', { name: /curriculum\.docx/ }).click();
	await expect(
		palco.getByText(
			'curriculum.docx si apre con il programma del computer, il programma di scrittura'
		)
	).toBeVisible();
	await expect(
		page
			.frameLocator('iframe[title="Anteprima di curriculum.docx"]')
			.getByText('Ciclofficina Rossi')
	).toBeVisible();
	await foto(page, PERSONA, '12-documenti-word');

	// il foglio: la tabella
	await palco.getByRole('treeitem', { name: /totali-per-mese\.xlsx/ }).click();
	await expect(palco.getByRole('columnheader', { name: 'casa' })).toBeVisible();
	await expect(palco.getByRole('cell', { name: 'febbraio' })).toBeVisible();
	await foto(page, PERSONA, '13-documenti-foglio');

	// il PDF: le pagine; e per lavorarci, il programma del computer
	await palco.getByRole('treeitem', { name: /curriculum-2019\.pdf/ }).click();
	await expect(palco.getByRole('group', { name: 'Pagina 1 di 2' })).toBeVisible();
	await palco.getByRole('button', { name: 'Apri con il programma del computer' }).click();
	await expect(
		page.locator('.avviso').filter({ hasText: 'Apro curriculum-2019.pdf' })
	).toBeVisible();
	expect((await chiamate(page, 'files_apri_fuori')).at(-1)?.args).toMatchObject({
		rel: 'curriculum-2019.pdf'
	});
	expect(
		errori.filter((e) => !/document is sandboxed/.test(e)),
		'errori della pagina'
	).toEqual([]);
});

// #3 (14/12/2026, «i siti esterni si aprono con il browser di sistema»): la persona chiede di aprire un sito su internet.
// L'AI lo apre nel browser della persona, e la chat dice quale sito ha aperto; l'anteprima resta per il suo progetto.
test('un sito su internet: l’AI lo apre nel browser della persona e la chat dice quale', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	// righe lente: il passo del lavoro si legge mentre l'AI lavora
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 1500 });
	await page.goto('/');
	await campo(page).fill('Aprimi il sito dei prezzi, https://example.com/prezzi');
	await premi(page.getByRole('button', { name: 'Invia', exact: true }), 'clic');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await premi(cartella.getByRole('button', { name: 'Crea e comincia' }), 'clic');
	const turni = page.locator('#turni');
	// mentre lavora: il passo dice che apre un sito nel browser della persona, e quale
	const passo = turni.locator('.passo').filter({ hasText: 'Apro un sito nel tuo browser' });
	await expect(passo).toBeVisible({ timeout: 15_000 });
	await expect(passo).toContainText('example.com/prezzi');
	await foto(page, PERSONA, '16-sito-mentre-lavora');
	await expect(turni.getByText('Ho aperto la pagina dei prezzi nel tuo browser.')).toBeVisible({
		timeout: 15_000
	});
	// nella storia della chat resta l'azione, con l'indirizzo
	const palco = page.locator('#palco');
	await palco.getByRole('tab', { name: 'La storia' }).click();
	await expect(
		palco.getByText('https://example.com/prezzi', { exact: false }).first()
	).toBeVisible();
	await foto(page, PERSONA, '17-sito-nella-storia');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #373 (D27): la persona che ha due account Claude (quello di casa e quello del lavoro) ne aggiunge uno dalle Impostazioni, senza
// un terminale: «Aggiungi un account», la pagina d'accesso, il codice; poi sceglie con quale lavora la chat nuova e la frase della
// testata lo dice. La richiesta parte con l'account scelto.
test('più account della stessa AI: ne aggiunge uno senza un terminale e sceglie con quale lavora', async ({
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
	await expect(campo(page)).toBeVisible();
	// con un account solo la frase non nomina l'account
	await expect(page.locator('.conversazione__dove')).not.toContainText('marta@casa.it');

	const f = await aggiungiAccount(page, 'clic', PERSONA);
	await expect(f).toContainText('lavoro@studio.it è collegato: lo trovi in «Chi lavora con te».');
	await premi(f.getByRole('button', { name: 'Fatto' }), 'clic');
	await expect(f).toBeHidden();
	await page.keyboard.press('Escape'); // le Impostazioni
	// ora ce ne sono due: la frase dice con quale si lavora, e il menu li distingue
	await expect(page.locator('.conversazione__dove')).toContainText('Claude · marta@casa.it');
	const menu = await menuChiLavora(page, 'clic');
	await premi(menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }), 'clic');
	await expect(page.locator('.conversazione__dove')).toContainText('Claude · lavoro@studio.it');
	await foto(page, PERSONA, '30-account-scelto');

	await primaPagina(page, 'clic', PERSONA);
	const [partenza] = await chiamate(page, 'agent_start');
	expect(partenza!.args).toMatchObject({ cli: 'claude' });
	expect(String(partenza!.args?.['profile'])).toMatch(/^p-[0-9a-f]{8}$/);
	// la chat resta con quell'account: la frase lo dice ancora, e l'altro account dice che riceve le parti principali della chat (#345)
	await expect(page.locator('.conversazione__dove')).toContainText('Claude · lavoro@studio.it');
	const dopo = await menuChiLavora(page, 'clic');
	await expect(dopo.getByRole('button', { name: /pronta · marta@casa\.it/ })).toContainText(
		'riceve le parti principali della chat'
	);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #417: sa che il modello può ragionare di più o di meno, e vuole che lo faccia di più per una cosa che le sta a cuore: lo sceglie dal menu che
// già conosce, senza una parola da programmatore («Quanto ragiona», «Alto»), e la frase della testata glielo ricorda.
test('quanto ragiona Claude: lo sceglie dal menu, la frase glielo ricorda, e vale dal messaggio dopo', async ({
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
	// di serie niente da sapere: la frase dice solo «Claude»
	await expect(page.locator('.conversazione__dove')).toContainText('Claude');
	const comando = await scegliIlLivello(page, 'clic', PERSONA, 'Alto');
	await expect(comando).toContainText('Alto');
	await primaPagina(page, 'clic', PERSONA);
	const [partenza] = await chiamate(page, 'agent_start');
	expect(partenza!.args).toMatchObject({ effort: 'high' });
	// la chat resta con il suo livello
	await expect(page.locator('.conversazione__dove')).toContainText(
		/Claude[\s\u2060]*·[\s\u2060]*Ragionamento:\s*Alto/
	);
	expect(errori, 'errori della pagina').toEqual([]);
});

test('la chat più grande: allarga la chat col mouse, nasconde la pagina quando legge, e la riapre da «La pagina» (#418)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await primaPagina(page, 'clic', PERSONA);
	const chat = () =>
		page.evaluate(() => {
			const c = document.querySelector('.app__corpo');
			return c ? parseFloat(getComputedStyle(c).gridTemplateColumns) : 0;
		});
	const separatore = page.getByRole('separator', { name: 'Larghezza della chat' });
	const prima = await chat();
	expect(prima).toBeCloseTo(384, 0); // 30% di 1280
	// «metterei la possibilità di aprire la chat più grande»: la prende per il trattino e la porta dove vuole
	const b = (await separatore.boundingBox())!;
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
	await page.mouse.down();
	await page.mouse.move(b.x + b.width / 2 + 180, b.y + b.height / 2, { steps: 10 });
	await page.mouse.up();
	expect(await chat()).toBeCloseTo(prima + 180, 0);
	await foto(page, PERSONA, 'colonne-1-chat-piu-larga');
	// poi «c'è troppo spazio per i file che potrebbe non servire»: li nasconde con il comando che dice che cosa fa
	await page.getByRole('button', { name: 'Mostra solo la chat' }).click();
	await expect(page.locator('html')).toHaveAttribute('data-senza-risultato', '');
	await expect(page.locator('#palco')).toBeHidden();
	expect(await chat()).toBeCloseTo(1280, 0);
	await foto(page, PERSONA, 'colonne-2-solo-la-chat');
	// la riapre dalla testata della chat: «La pagina»
	await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).click();
	await expect(page.locator('html')).not.toHaveAttribute('data-senza-risultato', '');
	await expect(page.locator('#palco')).toBeVisible();
	// al prossimo avvio la chat è larga come l'aveva voluta
	await page.reload();
	await expect(campo(page)).toBeVisible();
	expect(await chat()).toBeCloseTo(prima + 180, 0);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #425 (17/12/2026): Claude scrive «La vedi su http://localhost:5173». Lei, che sta guardando la cartella, clicca il link: si aspetta di
// vedere la sua pagina, lì accanto. Prima il clic andava al browser del sistema (che nel contenitore di vibedrive non apre niente) e lei
// restava senza pagina. Il sito del progetto si guarda nell'anteprima; i siti di fuori restano al browser.
test('clicca il link al sito nella risposta: la pagina si apre accanto, non nel browser', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await computer(page, { cli: { claude: { installata: true, collegata: false } } });
	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);
	// guarda la cartella, poi il link
	const cartella = page.locator('#palco').getByRole('tab', { name: 'La cartella' });
	if (await cartella.isVisible().catch(() => false)) await cartella.click();
	const link = page.locator('#turni').getByRole('link', { name: /localhost:5173/ });
	await link.click();
	await expect(page.locator('#palco').getByRole('tab', { name: 'La pagina' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect
		.poll(async () =>
			(await chiamate(page, 'preview_serve')).some((c) =>
				String(c.args?.upstream ?? '').includes('5173')
			)
		)
		.toBe(true);
	// il browser del sistema si è aperto solo per l'accesso a Claude, all'inizio: mai per il sito
	const fuori = (await chiamate(page, 'plugin:opener|open_url')).map((c) => String(c.args?.url));
	expect(fuori.filter((u) => u.includes('localhost'))).toEqual([]);
	await foto(page, PERSONA, '10-link-al-sito-nell-anteprima');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #430 (17/12/2026): in vibedrive il link non si apriva e nessuno lo diceva (lo `xdg-open` del contenitore scrive il link su un
// terminale che l'app non ha). La persona clicca un sito su internet nella risposta: l'app dice che ha chiesto al browser di aprirlo,
// con l'indirizzo, e se il browser non è arrivato può copiarlo.
test('clicca un sito su internet nella risposta: l’app dice che lo ha chiesto al browser e l’indirizzo si copia', async ({
	page,
	context
}) => {
	const errori = erroriDellaPagina(page);
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await computer(page, { cli: { claude: { installata: true, collegata: false } } });
	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);
	await relazioneConImmagini(page, 'clic', PERSONA);
	await page.locator('#turni').getByRole('link', { name: 'sito della FCI' }).click();
	await expect
		.poll(async () => (await chiamate(page, 'plugin:opener|open_url')).map((c) => c.args?.url))
		.toContain('https://www.fci.be/it/');
	const avviso = page.locator('.avviso').filter({ hasText: 'Ho chiesto al browser di aprirlo' });
	await expect(avviso).toBeVisible();
	await expect(avviso).toContainText('https://www.fci.be/it/');
	await foto(page, PERSONA, '11-link-chiesto-al-browser');
	await avviso.getByRole('button', { name: 'Copia l’indirizzo' }).click();
	await expect(page.locator('.avviso').filter({ hasText: 'Indirizzo copiato' })).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://www.fci.be/it/');
	expect(errori, 'errori della pagina').toEqual([]);
});

// La giornata tipo, i gesti sbagliati (#426, 18/12/2026): chiude Reasonance mentre Claude lavora (o il computer si spegne) e la riapre.
// Prima sotto la sua domanda non c'era niente: né la risposta, né perché non c'era, né un modo di rifarla.
test('chiude l’app mentre Claude lavora e la riapre: la domanda dice che si è fermato, e «Riprova» la rifà', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await computer(page, { cli: { claude: { installata: true, collegata: false } }, ritmo: 1500 });
	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);
	await campo(page).fill('Aggiungi gli orari del sabato');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await expect(page.locator('#turni')).toHaveAttribute('aria-busy', 'true');
	await page.reload();
	await expect(campo(page)).toBeVisible();
	const ultima = page.locator('#turni > li').last();
	await expect(ultima).toContainText('Aggiungi gli orari del sabato');
	await expect(ultima.locator('[data-interrotta]')).toContainText(
		'Fermato quando Reasonance si è chiusa'
	);
	await foto(page, PERSONA, 'chiusa-a-meta-riaperta');
	await ultima.getByRole('button', { name: 'Riprova' }).click();
	await expect(page.locator('#turni')).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
	await expect(page.locator('#turni .turno__domanda').last()).toContainText(
		'Aggiungi gli orari del sabato'
	);
	expect(errori, 'errori della pagina').toEqual([]);
});

// La giornata tipo, i gesti sbagliati (#426, 18/12/2026): sposta (o rinomina) la cartella del progetto con l'app aperta, poi chiede
// ancora. Prima: «Claude si è fermato per un errore» e un avviso con «os error 2»; col sistema in inglese, «Non trovo il programma di
// Claude». Ora la scheda dice che la cartella non c'è più, e quando la rimette a posto «Riprova» riparte.
test('sposta la cartella con l’app aperta: la domanda dopo dice che la cartella non c’è più, e riparte quando torna', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await computer(page, { cli: { claude: { installata: true, collegata: false } } });
	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);
	const turniAllAi = async () =>
		(await chiamate(page, 'agent_start')).length + (await chiamate(page, 'agent_send')).length;
	const prima = await turniAllAi();
	await page.evaluate(() => sessionStorage.setItem('finto.cartellaSparita', '1'));
	await campo(page).fill('Aggiungi gli orari del sabato');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const scheda = page.locator('#turni > li').last();
	await expect(scheda).toContainText('Non trovo la cartella di questa chat.');
	await expect(scheda).not.toContainText(/os error|programma/);
	await expect(page.locator('.avviso')).toHaveCount(0);
	expect(await turniAllAi(), 'l’AI non parte in una cartella che non c’è').toBe(prima);
	await foto(page, PERSONA, 'cartella-spostata');
	await page.evaluate(() => sessionStorage.removeItem('finto.cartellaSparita'));
	await scheda.getByRole('button', { name: /Riprova/ }).click();
	await expect(page.locator('#turni')).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
	expect(await turniAllAi()).toBe(prima + 1);
	expect(errori, 'errori della pagina').toEqual([]);
});

// La giornata tipo in una cartella vuota (#426, 18/12/2026): Claude scrive la pagina e non accende nessun server. Il pannello promette
// «Se Claude fa una pagina, compare qui da sola»: prima non compariva, perché l'app guardava solo gli indirizzi annunciati.
test('chiede una pagina, Claude la scrive senza accendere un server: la pagina compare da sola', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await computer(page, {
		cli: { claude: { installata: true, collegata: false } },
		paginaSenzaIndirizzo: true
	});
	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);
	await expect(page.locator('#palco').getByRole('tab', { name: 'La pagina' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect
		.poll(async () => (await chiamate(page, 'preview_serve')).some((c) => !!c.args?.folder))
		.toBe(true);
	await expect(page.locator('#palco iframe')).toHaveCount(1);
	await foto(page, PERSONA, 'pagina-scritta-compare-da-sola');
	expect(errori, 'errori della pagina').toEqual([]);
});

// #428 e #430 (18/12/2026): sul proprietario la pagina «In una finestra» si è aperta a tutto schermo e non si chiudeva più, e il menu
// «…» era «esteticamente orribile». Lei mette la pagina in una finestra e la riporta dal comando; il «…» ha le sue voci su una riga con
// l'icona, «Spegni il sito» dopo un filetto, e l'indirizzo piccolo in fondo, e sta dentro la pagina. (La finestra del sistema, con la
// sua testata, Esc e Ctrl W, si prova sull'app vera: `e2e-tauri/specs/giornata-tipo.e2e.js`; sul banco `e2e/preview.spec.ts`.)
test('mette la pagina in una finestra e la riporta dal comando; il «…» ha le voci su una riga e l’indirizzo in fondo', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await computer(page, {
		cli: { claude: { installata: true, collegata: false } },
		progettoAvviabile: 'pnpm run dev'
	});
	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);
	const palco = page.locator('#palco');
	const sito = page.frameLocator('iframe[title="La pagina, com\'è adesso"]');
	await expect(sito.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();

	// il «…»: voci su una riga, l'indirizzo in fondo, tutto dentro la finestra dell'app
	await palco.getByRole('button', { name: 'Altro sulla pagina' }).click();
	const menu = page.getByRole('dialog', { name: 'Altro sulla pagina' });
	await expect(menu.getByRole('button')).toHaveText([
		'Ricarica la pagina',
		'Apri nel browser',
		'Spegni il sito'
	]);
	await expect(menu.locator('.menu__indirizzo')).toContainText(/^Indirizzo\s+\S+$/);
	const r = await menu.boundingBox();
	const finestra = page.viewportSize()!;
	expect(r!.x + r!.width).toBeLessThanOrEqual(finestra.width);
	await page.waitForTimeout(600); // il menu entra sfumando: la foto è a menu fermo
	await foto(page, PERSONA, '11-menu-altro-sulla-pagina');
	await page.keyboard.press('Escape');

	// «In una finestra»: premuto, e al posto della pagina «Riportala nel risultato»
	const inFinestra = palco.getByRole('button', { name: 'In una finestra' });
	await inFinestra.click();
	await expect(inFinestra).toHaveAttribute('aria-pressed', 'true');
	await expect(palco.getByText('La pagina è in una finestra sua')).toBeVisible();
	// la barra non cambia forma (giudizio dell'app, B1 e M1): il «…» c'è, acceso, e il titolo dice sempre «com'è adesso»
	await expect(palco.getByRole('button', { name: 'Altro sulla pagina' })).not.toHaveAttribute(
		'aria-disabled',
		'true'
	);
	await expect(palco.locator('[data-anteprima-titolo]')).toHaveText("com'è adesso");
	await page.waitForTimeout(600);
	await foto(page, PERSONA, '12-pagina-in-una-finestra');
	// lo stesso comando, premuto, la riporta (premuto vuol dire «riportala»); un doppio clic la riporta e basta (non la ristacca)
	await inFinestra.dblclick();
	await expect(inFinestra).toHaveAttribute('aria-pressed', 'false');
	await page.waitForTimeout(800); // il secondo clic non la stacca di nuovo
	await expect(inFinestra).toHaveAttribute('aria-pressed', 'false');
	await expect(sito.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
	await expect(inFinestra).toBeFocused();
	await expect(page.locator('[data-annunciatore]')).toContainText('La pagina è di nuovo qui.');

	// e dal comando al posto della pagina
	await inFinestra.click();
	await palco.getByRole('button', { name: 'Riportala nel risultato' }).click();
	await expect(inFinestra).toHaveAttribute('aria-pressed', 'false');
	await expect(inFinestra).toBeFocused();
	expect(errori, 'errori della pagina').toEqual([]);
});

// La casa col progetto (#426, decisione del 18/12/2026): lei apre Reasonance dentro il suo progetto (`reasonance .` dal terminale, che
// una persona non aziendale fa seguendo una guida, o «Apri una cartella» dalla casa) e prima ancora di chiedere vede il suo progetto a
// destra, non «I tuoi progetti» con la tessera «Apri una cartella» per la cartella che ha appena aperto.
const CARTELLA_DEL_PROGETTO = '/home/persona/progetti/ciclofficina';

test('apre Reasonance dentro il suo progetto: vede subito il suo sito, sceglie un esempio sul progetto e Claude lavora lì', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		progettoAvviabile: 'npm run dev',
		apertaDa: { cartella: CARTELLA_DEL_PROGETTO }
	});
	await page.goto('/');
	// il suo sito, subito, accanto alla casa: non «I tuoi progetti», e nessuna cartella da aprire
	const palco = page.locator('#palco');
	await expect(
		page.frameLocator('iframe[title="La pagina, com\'è adesso"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
	await expect(page.getByRole('region', { name: 'I tuoi progetti' })).toHaveCount(0);
	await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
	await foto(page, PERSONA, 'casa-col-progetto-sito');
	// gli esempi parlano del suo progetto: ne sceglie uno, la frase va nel campo e può cambiarla prima di mandarla
	await page.getByRole('button', { name: 'Spiegami il progetto' }).click();
	await expect(campo(page)).toHaveValue(/^Spiegami che cosa fa questo progetto/);
	await campo(page).press('Enter');
	// nessuna domanda sul nome di una cartella: la cartella c'è già, e il lavoro va lì
	await expect(page.getByRole('dialog', { name: 'Come chiamo la cartella?' })).toHaveCount(0);
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 15_000 }
	);
	expect(JSON.stringify((await chiamate(page, 'agent_start'))[0]?.args)).toContain(
		CARTELLA_DEL_PROGETTO
	);
	expect(await chiamate(page, 'project_create')).toHaveLength(0);
	// il suo sito è ancora lì, e «La storia» ora racconta la richiesta
	await expect(palco.locator('iframe')).toBeVisible();
	await expect(palco.getByRole('tab', { name: 'La storia' })).not.toHaveAttribute(
		'aria-disabled',
		'true'
	);
	await foto(page, PERSONA, 'casa-col-progetto-dopo-la-prima-risposta');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('apre Reasonance in un progetto che si avvia: «Avvia il progetto» lo accende senza chiedere a Claude, e la pagina arriva', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		progettoAvviabile: 'npm run dev',
		progettoSpento: true,
		apertaDa: { cartella: CARTELLA_DEL_PROGETTO }
	});
	await page.goto('/');
	const palco = page.locator('#palco');
	// il sito è spento e glielo dice con parole sue, e una sola scelta ovvia
	await expect(palco.getByText('Il sito è spento', { exact: true })).toBeVisible();
	await expect(palco.getByText('Puoi avviarlo tu, senza chiedere a Claude.')).toBeVisible();
	await foto(page, PERSONA, 'casa-col-progetto-avvia');
	await palco.getByRole('button', { name: /^Avvia il progetto/ }).click();
	await expect(
		page.frameLocator('iframe[title="La pagina, com\'è adesso"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
	// non ha speso niente: nessuna richiesta a Claude
	expect(await chiamate(page, 'agent_start')).toHaveLength(0);
	// spento di nuovo, il testo non dice più «prima volta»: lo riaccende
	await palco.getByRole('button', { name: 'Altro sulla pagina' }).click();
	await page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: /Spegni il sito/ })
		.click();
	await expect(palco.getByText('Puoi riaccenderlo tu, senza chiedere a Claude.')).toBeVisible();
	expect(errori, 'errori della pagina').toEqual([]);
});

test('apre Reasonance in una cartella con un index.html: «Mostra il sito della cartella» lo mostra, e la prima domanda lo lascia dov’è', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		apertaDa: {
			cartella: CARTELLA_DEL_PROGETTO,
			file: { 'index.html': '<h1>Ciclofficina</h1>' }
		}
	});
	await page.goto('/');
	const palco = page.locator('#palco');
	await expect(palco.getByText('Il sito è spento', { exact: true })).toBeVisible();
	await expect(palco.getByRole('button', { name: /^Mostra il sito della cartella/ })).toBeVisible();
	await expect(palco.getByRole('button', { name: /^Avvia il progetto/ })).toHaveCount(0);
	await palco.getByRole('button', { name: /^Mostra il sito della cartella/ }).click();
	await expect(palco.locator('iframe')).toBeVisible();
	await foto(page, PERSONA, 'casa-col-progetto-index');
	await campo(page).fill('Metti gli orari in evidenza');
	await campo(page).press('Enter');
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 15_000 }
	);
	await expect(palco.locator('iframe')).toBeVisible();
	expect(errori, 'errori della pagina').toEqual([]);
});

test('apre Reasonance in una cartella vuota: lo dice, e dopo la prima richiesta la pagina compare da sola', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		paginaSenzaIndirizzo: true,
		apertaDa: { cartella: '/home/persona/progetti/orto' }
	});
	await page.goto('/');
	const palco = page.locator('#palco');
	await expect(palco.getByText('Questa cartella non ha una pagina')).toBeVisible();
	await expect(
		palco.getByText(
			'I file li trovi in «La cartella». Se Claude fa una pagina, compare qui da sola.'
		)
	).toBeVisible();
	// cartella vuota: gli esempi sono quelli per cominciare da zero
	await expect(page.getByRole('button', { name: 'Una pagina per il negozio' })).toBeVisible();
	await foto(page, PERSONA, 'casa-col-progetto-vuota');
	await campo(page).fill('Fammi una pagina per l’orto');
	await campo(page).press('Enter');
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 15_000 }
	);
	await expect(palco.locator('iframe')).toBeVisible({ timeout: 10_000 });
	expect(errori, 'errori della pagina').toEqual([]);
});

test('dalla casa sceglie «Apri una cartella»: il suo progetto arriva a destra, e da lì torna ai suoi progetti dal menu', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		progettoAvviabile: 'npm run dev',
		radiceProgetti: { scelta: CARTELLA_DEL_PROGETTO }
	});
	await page.goto('/');
	const progetti = page.getByRole('region', { name: 'I tuoi progetti' });
	await expect(progetti).toBeVisible();
	await foto(page, PERSONA, 'casa-senza-cartella');
	await progetti.getByRole('button', { name: /Apri una cartella/ }).click();
	await expect(page.locator('#palco iframe')).toBeVisible();
	await expect(progetti).toHaveCount(0);
	await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
	// Ctrl N non la porta via dal progetto: la chat è già nuova, e il sito resta
	await page.keyboard.press('Control+n');
	await expect(page.locator('#palco iframe')).toBeVisible();
	// per i suoi progetti c'è il menu
	await page.locator('.testata__progetto').click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^I tuoi progetti/ })
		.click();
	await expect(progetti).toBeVisible();
	await expect(page.locator('#palco')).toHaveCount(0);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #432 (`percorso-v1.8.33`): la persona sceglie «Apri nel browser» dal «…» della pagina. L'avviso «Ho chiesto al browser di aprirlo» compariva in alto a
// destra sopra «In una finestra», dove le era rimasto il puntatore, e non andava via finché non lo muoveva. Ora sta dentro la finestra della pagina e non
// copre nessun comando della testata; col puntatore fermo dove ha cliccato va via da solo dopo 5,2 s; «Copia l'indirizzo» dentro lo dice e lo copia.
test('apre la pagina nel browser dal «…»: l’avviso non copre i comandi, si legge, e va via da solo anche col puntatore fermo (#432)', async ({
	page,
	context
}) => {
	test.setTimeout(60_000);
	const errori = erroriDellaPagina(page);
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await computer(page, {
		cli: { claude: { installata: true, collegata: false } },
		progettoAvviabile: 'pnpm run dev'
	});
	await primoAvvioCollegaClaude(page, 'clic', PERSONA);
	await primaPagina(page, 'clic', PERSONA);
	const palco = page.locator('#palco');
	await expect(
		page.frameLocator('iframe[title="La pagina, com\'è adesso"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
	await palco.getByRole('button', { name: 'Altro sulla pagina' }).click();
	await page
		.getByRole('dialog', { name: 'Altro sulla pagina' })
		.getByRole('button', { name: /Apri nel browser/ })
		.click();
	await expect
		.poll(async () => (await chiamate(page, 'plugin:opener|open_url')).map((c) => c.args?.url))
		.toContain('http://127.0.0.1:5173');
	const avviso = page.locator('.avviso').filter({ hasText: 'Ho chiesto al browser di aprirlo' });
	await expect(avviso).toBeVisible();
	await expect(avviso).toContainText('http://127.0.0.1:5173');
	expect(await avvisiNonCopronoLeTestate(page), 'comandi coperti').toEqual([]);
	await foto(page, PERSONA, '12-avviso-apri-nel-browser');
	// «Copia l'indirizzo» lo dice e lo copia (e l'avviso che parla della copia sta nello stesso posto, non copre niente)
	await avviso.getByRole('button', { name: 'Copia l’indirizzo' }).click();
	await expect(page.locator('.avviso').filter({ hasText: 'Indirizzo copiato' })).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('http://127.0.0.1:5173');
	expect(await avvisiNonCopronoLeTestate(page), 'comandi coperti dopo la copia').toEqual([]);
	// il puntatore resta dove ha cliccato (sopra il posto dell'avviso, se mai): l'avviso della copia va via da solo (2,6 s)
	await expect(page.locator('.avviso')).toHaveCount(0, { timeout: 12_000 });
	expect(errori, 'errori della pagina').toEqual([]);
});

// #436 (`percorso-v1.8.35`): la persona che tiene le sue carte in una cartella (Word, PDF, un foglio) apre Reasonance dove le tiene (`reasonance .`). A
// destra non trova «Questa cartella non ha una pagina»: si apre «La cartella», col primo documento; gli esempi parlano dei suoi documenti; se il disco
// è pieno l'avviso sta nel suo posto e si chiude con la ×, e non torna.
test('apre Reasonance dove tiene le sue carte: «La cartella» subito, gli esempi sui documenti, e l’avviso del disco si chiude e non torna (#436)', async ({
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
	const palco = page.locator('#palco');
	await expect(palco).toBeVisible();
	await expect(palco.getByRole('tab', { name: 'La cartella' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect(palco).not.toContainText('Questa cartella non ha una pagina');
	await expect(palco.locator('[data-percorso="curriculum.docx"]')).toHaveAttribute(
		'aria-current',
		'true'
	);
	await expect(page.getByRole('list', { name: 'Per cominciare' }).getByRole('button')).toHaveText([
		'Riassumi un documento',
		'Confronta due documenti',
		'Scrivi una risposta'
	]);
	await foto(page, PERSONA, '60-cartella-di-documenti');
	// il disco pieno: l'avviso fermo, con la sua ×; chiuso non torna
	const disco = page.locator('.avviso[data-fermo][data-errore]');
	await expect(disco).toBeVisible({ timeout: 10_000 });
	await disco.getByRole('button', { name: "Chiudi l'avviso" }).click();
	await expect(disco).toHaveCount(0);
	await page.waitForTimeout(2500);
	await expect(disco).toHaveCount(0);
	// gli script d'avvio del banco di prova girano anche nella cornice isolata di Word, dove non possono leggere `localStorage`: è il banco, non l'app
	expect(
		errori.filter((e) => !/document is sandboxed/.test(e)),
		'errori della pagina'
	).toEqual([]);
});

test('la prima volta apre «Progetti e chat»: è vuoto e lo dice; una ricerca che non trova niente dice un’altra cosa (#441)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await colonna(page);
	const vuoto = elenco(page).locator('.elenco__vuoto');
	await expect(vuoto).toHaveText('Ancora nessuna chat.');
	await foto(page, PERSONA, '61-progetti-e-chat-vuoto');
	await elenco(page).getByRole('searchbox').fill('bollo auto');
	await expect(vuoto).toHaveText('Nessuna chat con queste parole.');
	expect(errori, 'errori della pagina').toEqual([]);
});
