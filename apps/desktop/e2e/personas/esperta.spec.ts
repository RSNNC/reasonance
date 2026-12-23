import { test, expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { chiamate, computer, MODELLI_CON_LIVELLI, notificheDelSistema } from './computer';
import {
	apriLaTuaAi,
	CODEX_ALTRO_ACCESSO,
	contiDellAi,
	campo,
	conversazione,
	erroriDellaPagina,
	foto,
	menuChiLavora
} from './percorsi';
import { chiudiImpostazioni, colonna, impostazioni, nuovaChat, rigaChat } from '../aiuti';

// Persona 3 — lo sviluppatore esperto (docs/product/persona-review.md, lente «Power-user»): ha più AI sul computer e
// vuole controllo e visibilità. Il percorso: una sua chat vecchia di Gemini CLI (#359) continua con Antigravity; ferma
// un turno a metà; accende i dettagli tecnici; guarda i file nel palco «Codice»; con Claude cambia modello nella stessa
// chat (#350); riapre l'app e la chat riprende la stessa conversazione.

const PERSONA = 'esperta';

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

const CHAT_GEMINI = {
	id: 'vecchia-gemini',
	title: 'Script di backup',
	createdAt: Date.parse('2026-10-10T09:00:00Z'),
	updatedAt: Date.parse('2026-10-10T09:05:00Z'),
	sessionId: '6f1c0e1e-0000-4000-8000-000000000001',
	projectDir: '/home/persona/progetti/backup',
	modelSel: { channel: 'cli', cli: 'gemini', model: 'default' },
	messages: [
		{
			id: 'm1',
			role: 'user',
			scelta: 'cli:gemini:default',
			blocks: [
				{
					kind: 'text',
					id: 'b1',
					role: 'user',
					sentences: ['Scrivi lo script di backup.'],
					draft: ''
				}
			]
		},
		{
			id: 'm2',
			role: 'assistant',
			scelta: 'cli:gemini:default',
			blocks: [
				{
					kind: 'text',
					id: 'b2',
					role: 'assistant',
					sentences: ['Ho scritto backup.sh con rsync.'],
					draft: ''
				}
			]
		}
	]
};

async function aspettaFine(page: Page): Promise<void> {
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

/** Il risultato su «La pagina»: al computer sta sempre accanto alla conversazione. */
async function apriLAnteprima(page: Page): Promise<void> {
	const palco = page.getByRole('region', { name: 'Il risultato' });
	await palco.getByRole('tab', { name: 'La pagina' }).click();
	await expect(palco.getByRole('tab', { name: 'La pagina' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
}

async function invia(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
}

test('più AI, «Ferma», dettagli tecnici, i file, il modello cambiato, la ripresa dopo il riavvio', async ({
	page
}) => {
	test.setTimeout(60_000); // ~30 s di serie al limite, con il lavoro com'è adesso in figurine (#387)
	test.setTimeout(90_000);
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			antigravity: { installata: true, collegata: true },
			// un opencode vecchio, mai aggiornato (#378)
			opencode: { installata: true, collegata: true, versione: '1.0.3' }
		},
		chatSalvate: [CHAT_GEMINI],
		// il processo della CLI ci mette un po' a partire, come quello vero: «Ferma» può arrivare prima
		avvioMs: 300
	});
	await page.goto('/');

	// 1. aggiornata Reasonance, l'app riapre la sua ultima chat, quella di Gemini CLI: si rilegge, e si continua con
	// Antigravity (#359)
	await expect(page.locator('.conversazione__dove .testata__scelta').nth(1)).toHaveText(/^Gemini/);
	await expect(page.getByText('Ho scritto backup.sh con rsync.').first()).toBeVisible();
	const avviso = page
		.getByRole('status')
		.filter({ hasText: 'Gemini CLI non funziona più con gli abbonamenti Google' });
	await foto(page, PERSONA, '01-chat-gemini');
	await avviso.getByRole('button', { name: 'Continua con Antigravity' }).click();
	await expect(
		page.locator('.conversazione__dove .testata__scelta').filter({ hasText: /^Antigravity$/ })
	).toBeVisible();

	await invia(page, 'Elenca i file e scrivi una nota');
	await aspettaFine(page);
	await expect(page.getByText(/I listed the folder and wrote nuovo\.txt\./).first()).toBeVisible();
	// #374: «Che cosa ha fatto» di Antigravity come quello di Claude: le azioni con lo strumento vero, il file contato
	const racconto = page.locator('#turni > li.turno').last();
	const fatto = racconto.getByRole('button', { name: 'Che cosa ha fatto' });
	await fatto.click();
	const dettaglio = racconto.locator('.dettaglio');
	await expect(dettaglio).toContainText('run_command');
	await expect(dettaglio).toContainText('nuovo.txt');
	await expect(dettaglio).toContainText(/2 azioni, 1 file/);
	await foto(page, PERSONA, '02-antigravity');
	// lo richiude, come prima: i passi dopo partono dal dettaglio chiuso
	await racconto.getByRole('button', { name: 'Nascondi i dettagli' }).click();
	await expect(fatto).toHaveAttribute('aria-expanded', 'false');

	// 1b. un'immagine allegata con la graffetta arriva ad Antigravity col turno (trovato nella prova vera del
	// 05/11/2026: l'adattatore la perdeva, e Antigravity, Codex e opencode non la vedevano mai — #304)
	await page
		.locator('form.campo input[type=file]')
		.setInputFiles(resolve(import.meta.dirname, '../../static/favicon.png'));
	await campo(page).fill('Che cosa vedi in questa immagine?');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await aspettaFine(page);
	const conImmagine = (await chiamate(page, 'agent_start')).at(-1);
	expect(conImmagine?.args).toMatchObject({
		cli: 'antigravity',
		resume: true,
		images: [expect.objectContaining({ mediaType: 'image/png' })]
	});

	// 2. «Ferma» a metà del turno: il processo si ferma, il turno finisce senza errori
	// la risposta NUOVA è quella dopo le risposte che ci sono già (la stessa frase c'è anche in quelle di prima)
	const risposteGia = await page.locator('#turni > li.turno').count();
	await campo(page).fill('Fai anche il README');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const nuova = page.locator('#turni > li.turno').nth(risposteGia);
	await expect(nuova).toContainText('Let me look');
	const fermiPrima = (await chiamate(page, 'agent_stop')).length;
	await page.getByRole('button', { name: 'Ferma', exact: true }).click();
	await aspettaFine(page);
	expect((await chiamate(page, 'agent_stop')).length).toBe(fermiPrima + 1);
	// il resto non arriva: la risposta si ferma dov'era, senza errori, e lo si dice
	await page.waitForTimeout(1500);
	await expect(nuova).not.toContainText('I listed the folder');
	await expect(page.locator('#turni .errore-scheda')).toHaveCount(0);
	await expect(page.locator('main p.solo-lettore[role=status]')).toHaveText('Interrotto.');
	// e il turno lo dice, al posto di «Fatto» (il disegno, «Fermato» e «dopo N s»)
	await expect(nuova.locator('.turno__esito')).toContainText(/^Fermato\s*dopo /);
	// e che cosa è rimasto, in una frase dell'app sotto l'esito (decisione dell'08/12/2026): la frase dell'AI resta sopra
	await expect(nuova.locator('.turno__nota--rimasto')).toHaveText('Nessun file è cambiato.');
	await foto(page, PERSONA, '03-fermato');

	// 2b. ci ripensa subito: «Ferma» appena mandato, mentre il processo sta ancora partendo
	const finiteGia = await page
		.locator('#turni > li.turno')
		.filter({ hasText: 'I listed the folder' })
		.count();
	await campo(page).fill('No, lascia stare');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page.getByRole('button', { name: 'Ferma', exact: true }).click();
	await aspettaFine(page);
	await page.waitForTimeout(1500);
	// fermato prima di qualunque riga: nessuna risposta finita in più
	await expect(
		page.locator('#turni > li.turno').filter({ hasText: 'I listed the folder' })
	).toHaveCount(finiteGia);
	await expect(page.locator('main p.solo-lettore[role=status]')).toHaveText('Interrotto.');

	// 3. i dettagli esatti: non più un interruttore delle Impostazioni, ma la storia (#377). Da «Che cosa ha fatto»,
	// «Tutte le azioni nella storia»: per ogni azione il nome vero dello strumento, il comando e il risultato
	const primo = page.locator('#turni > li.turno[data-risposta]').first();
	await primo.getByRole('button', { name: 'Che cosa ha fatto' }).click();
	await primo.getByRole('button', { name: 'Tutte le azioni nella storia' }).click();
	const attivita = page.getByRole('region', { name: 'Il risultato' });
	await expect(attivita.getByRole('tab', { name: 'La storia' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	const comando = attivita
		.locator('.storia__azioni > li')
		.filter({ hasText: 'run_command' })
		.first();
	// i dati esatti e il risultato sono nei «Dettagli» dell'azione (percorso-v1.4, P10)
	await comando.getByRole('button', { name: 'Dettagli' }).click();
	await expect(comando.getByText(/CommandLine/).first()).toBeVisible();
	await expect(comando.getByText(/ls -1/).first()).toBeVisible();
	// in chat, intanto, niente grezzo
	await expect(primo).not.toContainText('CommandLine');
	await foto(page, PERSONA, '04-dettagli');

	// 4. i file del progetto nel risultato, «La cartella»
	const palco = page.locator('#palco');
	await palco.getByRole('tab', { name: 'La cartella' }).click();
	// il nome del file è sulla carta grande e sulla sua carta piccola: tocca la piccola
	await palco.locator('.esito__carta').filter({ hasText: 'nuovo.txt' }).click();
	await expect(palco.getByText('hello')).toBeVisible();
	await foto(page, PERSONA, '05-codice');

	// 5. Claude con Opus, poi Sonnet nella stessa chat (#350)
	await page.keyboard.press('Control+n');
	await expect(campo(page)).toBeVisible();
	const pillola = page.locator('.conversazione__dove .testata__scelta').nth(1);
	await pillola.click();
	const menu = page.getByRole('dialog', { name: 'Chi lavora con te' });
	// il suo opencode è troppo vecchio per Reasonance (#378): nel menu c'è, «da aggiornare»; toccato non si sceglie, e
	// l'avviso dice perché e come si aggiorna
	const opencode = menu.getByRole('button', { name: /^opencode/ });
	await expect(opencode).toContainText('da aggiornare');
	const primaDiOpencode = (await pillola.textContent()) ?? '';
	await opencode.click();
	await expect(
		page.locator('.avviso').filter({ hasText: 'opencode è da aggiornare' })
	).toContainText('serve almeno la 1.17.12');
	await expect(pillola, 'la scelta resta quella di prima').toHaveText(primaDiOpencode);
	await page.waitForTimeout(400); // l'avviso sale entrando: la foto aspetta che sia arrivato
	await foto(page, PERSONA, '05b-opencode-da-aggiornare');
	// Claude, se non è già lei, poi Opus fra i suoi modelli
	if ((await pillola.textContent())?.trim() !== 'Claude') {
		await pillola.click();
		await menu.getByRole('button', { name: /^Claude/ }).click();
	}
	await pillola.click();
	await menu
		.getByRole('radiogroup', { name: 'Modelli di Claude' })
		.getByRole('radio', { name: /^Opus/ })
		.click();
	await invia(page, 'Fammi una pagina di prova');
	await aspettaFine(page);
	await expect(page.locator('#turni > li.turno .dettaglio').last()).toContainText('Opus');
	const avvio = (await chiamate(page, 'agent_start')).at(-1);
	expect(avvio?.args).toMatchObject({ cli: 'claude', model: 'opus', resume: false });
	const sessione = String(avvio?.args?.sessionId);

	await pillola.click();
	await menu
		.getByRole('radiogroup', { name: 'Modelli di Claude' })
		.getByRole('radio', { name: /^Sonnet/ })
		.click();
	await invia(page, 'Ancora una');
	await aspettaFine(page);
	expect(await chiamate(page, 'agent_set_model')).toEqual([
		expect.objectContaining({
			args: expect.objectContaining({ sessionId: sessione, model: 'sonnet' })
		})
	]);
	await expect(page.getByText('Da qui risponde').first()).toBeVisible();
	await expect(page.locator('#turni > li.turno .dettaglio').last()).toContainText('Sonnet');
	await foto(page, PERSONA, '06-modello-cambiato');

	// 6. riapre l'app: la chat c'è ancora, e la domanda dopo riprende la stessa conversazione col suo modello
	await page.reload();
	await expect(page.locator('.conversazione__dove .testata__scelta').nth(1)).toHaveText('Claude');
	await expect(campo(page)).toBeVisible();
	await expect(page.getByText('Da qui risponde').first()).toBeVisible();
	// in «Progetti e chat» ogni chat del progetto ha il suo nome, non quello del progetto ripetuto
	await colonna(page);
	await expect(rigaChat(page, 'Fammi una pagina di prova')).toBeVisible();
	await expect(rigaChat(page, 'Elenca i file e scrivi una nota')).toBeVisible();
	await page.keyboard.press('Escape');
	await invia(page, 'E adesso?');
	await aspettaFine(page);
	const ripresa = (await chiamate(page, 'agent_start')).at(-1);
	expect(ripresa?.args).toMatchObject({
		cli: 'claude',
		sessionId: sessione,
		resume: true,
		model: 'sonnet'
	});
	await foto(page, PERSONA, '07-ripresa');

	// 6b. la storia della chat (#381): «tutto rosso» non va, e lei torna indietro dall'Attività, dove legge l'ora di ogni
	// domanda e com'è finito ogni turno; poi ci ripensa, e annulla il ritorno dalla storia, a avviso sparito
	await invia(page, 'Fai tutto rosso');
	await aspettaFine(page);
	const palcoStoria = page.locator('#palco');
	await palcoStoria.getByRole('tab', { name: 'La storia' }).click();
	const storia = palcoStoria.locator('.storia');
	await expect(storia.getByRole('heading', { name: /^Oggi, / })).toBeVisible();
	const turnoRosso = storia.locator('[data-turno]').last();
	await expect(turnoRosso).toContainText(/^\d\d:\d\d\s*Fai tutto rosso/);
	await expect(turnoRosso.locator('.storia__esito')).toContainText(/Fatto .*· 2 file cambiati/);
	await turnoRosso.getByRole('button', { name: 'Torna a prima di questa richiesta' }).click();
	// la conferma sta nella scheda del punto della linea (porting, passo 3)
	const ritornoStoria = page.locator('#scheda[data-aperta]');
	await ritornoStoria.getByRole('button', { name: /^Sì, torna alle/ }).click();
	await expect(ritornoStoria).toBeHidden();
	const rigaRitorno = storia.locator('[data-ritorno-di]').last();
	await expect(rigaRitorno).toContainText(/^\d\d:\d\d\s*Sei tornato a prima di «Fai tutto rosso»/);
	await expect(page.locator(':focus')).toHaveText('Annulla il ritorno');
	await foto(page, PERSONA, '07b-storia-ritorno');
	// nessun avviso: «Annulla il ritorno» sta nella riga della conversazione e nella storia
	await expect(page.locator('.avviso')).toHaveCount(0);
	// il ritorno è tutto ciò che cambierebbe: «Annulla il ritorno» agisce subito, senza finestra né domanda (#392)
	await rigaRitorno.getByRole('button', { name: 'Annulla il ritorno' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(storia.locator('.storia__evento').last()).toContainText(
		/Ritorno delle \d\d:\d\d annullato/
	);
	await expect(
		turnoRosso.getByRole('button', { name: 'Torna a prima di questa richiesta' })
	).toBeFocused();
	await foto(page, PERSONA, '07c-storia-annullato');

	// 7. una chat nuova con Antigravity, e «Ferma» appena mandato: l'id della conversazione non c'è ancora (agy lo
	// dice alla prima riga), ma il processo si ferma lo stesso appena arriva
	await page.keyboard.press('Control+n');
	await expect(campo(page)).toBeVisible();
	await page.locator('.conversazione__dove .testata__scelta').nth(1).click();
	// Antigravity ha un modello solo (Automatico): nel menu è una voce, senza i modelli sotto
	await page
		.getByRole('dialog', { name: 'Chi lavora con te' })
		.getByRole('button', { name: /^Antigravity/ })
		.click();
	await expect(
		page.locator('.conversazione__dove .testata__scelta').filter({ hasText: /^Antigravity$/ })
	).toBeVisible();
	const fermiAllaFine = (await chiamate(page, 'agent_stop')).length;
	await campo(page).fill('Prova e ci ripenso');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page.getByRole('button', { name: 'Ferma', exact: true }).click();
	await aspettaFine(page);
	await page.waitForTimeout(2000);
	expect((await chiamate(page, 'agent_stop')).length).toBeGreaterThan(fermiAllaFine);
	await expect(
		page.locator('#turni > li.turno').filter({ hasText: 'I listed the folder' })
	).toHaveCount(0);
	await expect(page.locator('main p.solo-lettore[role=status]')).toHaveText('Interrotto.');
	await foto(page, PERSONA, '08-fermato-subito');

	expect(errori, 'errori della pagina').toEqual([]);
});

// #262 — il server degli strumenti dell'anteprima non è partito: l'AI non può guardare né usare la pagina, e l'esperta lo
// legge nel pannello Anteprima, col nome della sua AI, invece di crederlo. Con il server acceso la riga non c'è.
test('il server degli strumenti non è partito: il pannello Anteprima lo dice', async ({ page }) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		strumentiAnteprima: false
	});
	await page.goto('/');
	await invia(page, 'Fammi una pagina');
	await aspettaFine(page);
	const palco = page.getByRole('region', { name: 'Il risultato' });
	await apriLAnteprima(page);
	await expect(
		palco.getByText("Claude qui non può usare l'anteprima: la guardi tu e gli dici che cosa vedi.")
	).toBeVisible();
	await foto(page, PERSONA, '08-strumenti-spenti');
	expect(errori).toEqual([]);
});

test('con il server degli strumenti acceso, il pannello Anteprima non dice niente in più', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await invia(page, 'Fammi una pagina');
	await aspettaFine(page);
	const palco = page.getByRole('region', { name: 'Il risultato' });
	await apriLAnteprima(page);
	await expect(palco.getByRole('tab', { name: 'La pagina' })).toHaveAttribute(
		'aria-selected',
		'true'
	);
	await expect(palco.getByText(/qui non può usare l'anteprima/)).toHaveCount(0);
});

// #355: con più AI la notifica dice quale ha finito, e dove. La sua chat vecchia di Gemini CLI continua con Antigravity
// (#359): quando finisce, la notifica porta il nome di Antigravity e della cartella della chat, `backup`.
test('con Antigravity su una chat vecchia, la notifica dice chi ha finito e dove; il limite d’uso di Claude, un’altra', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			antigravity: { installata: true, collegata: true }
		},
		chatSalvate: [CHAT_GEMINI],
		notifiche: { dietro: true }
	});
	await page.goto('/');
	await page
		.getByRole('status')
		.filter({ hasText: 'Gemini CLI non funziona più con gli abbonamenti Google' })
		.getByRole('button', { name: 'Continua con Antigravity' })
		.click();
	await invia(page, 'Elenca i file e scrivi una nota');
	await aspettaFine(page);
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	const [notifica] = await notificheDelSistema(page);
	expect(notifica!.titolo).toMatch(/^Antigravity( CLI)? ha finito in backup$/);
	expect(notifica!.testo).toBe('Fatto: 2 azioni, 1 file cambiato.');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('Claude arriva al limite d’uso: la notifica lo dice, e dice dove e che cosa fare', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		limiteDUso: true,
		notifiche: { dietro: true }
	});
	await page.goto('/');
	await invia(page, 'Fammi una pagina per il mio ristorante');
	await aspettaFine(page);
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	expect((await notificheDelSistema(page))[0]).toMatchObject({
		titolo: "Claude si è fermato: limite d'uso",
		testo: "In Pagina per il mio ristorante. Riprova più tardi o scegli un'altra AI."
	});
	// riprova: è un turno nuovo, la schermata chiede la sua notifica (chi ne regola la frequenza è il lato Rust: `cargo test`)
	await invia(page, 'Riprova');
	await aspettaFine(page);
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(2);
});

// «Guarda com'era» (#387) per chi legge il codice: la cartella com'era alle 18:36, con i file di allora (non quelli di adesso);
// un punto che il lato Rust ha già potato (tiene gli ultimi 100) lo dice con le sue parole, senza bloccare niente.
test('guarda com’era la cartella: i file di allora, e un punto potato lo dice', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	for (const testo of ['Fammi una pagina per il mio ristorante', 'Fai tutto rosso']) {
		await campo(page).fill(testo);
		await campo(page).press('Enter');
		const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
		if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	}
	const palco = page.locator('#palco');
	const punti = page.locator('section.linea button.segno[data-punto]');
	await palco.getByRole('tab', { name: 'La cartella' }).click();

	// com'era prima di «tutto rosso»: l'albero ha solo index.html, e il file è com'era
	await punti.nth(1).click();
	await expect(palco).toHaveAttribute('data-passato', '');
	const albero = palco.getByRole('tree');
	await expect(albero.getByRole('treeitem')).toHaveCount(1);
	await albero.getByRole('treeitem', { name: /index\.html/ }).click();
	const corpo = palco.getByRole('region', { name: /^Il file aperto, com'era alle \d\d:\d\d$/ });
	await expect(corpo).toContainText('<h1>Trattoria da Marta</h1>');
	await expect(corpo).not.toContainText('rosso');
	// il testo copiato è quello di allora
	await expect(palco.getByRole('button', { name: 'Copia il contenuto del file' })).toBeVisible();
	await foto(page, 'esperta', '40-cartella-com-era');

	// il primo punto era la cartella vuota: l'albero è vuoto e il file aperto non c'era
	await punti.nth(0).click();
	await expect(palco.getByText(/questo file non c'era ancora/)).toBeVisible();

	// un punto potato: il lato Rust non lo ha più. «Guarda» lo dice, e si torna ad adesso come sempre
	await page.keyboard.press('Escape');
	await page.keyboard.press('Escape');
	await expect(palco).not.toHaveAttribute('data-passato', '');
	await page.evaluate(() => {
		const punti = JSON.parse(localStorage.getItem('finto.punti') ?? '{}') as Record<
			string,
			unknown
		>;
		for (const k of Object.keys(punti)) delete punti[k];
		localStorage.setItem('finto.punti', '{}');
	});
	// il computer finto ricarica i punti a ogni pagina: si ricarica la pagina per far sparire quelli di prima
	await page.reload();
	await expect(punti).toHaveCount(2);
	await punti.nth(1).click();
	await expect(palco).toHaveAttribute('data-passato', '');
	await expect(palco.getByText(/Questo punto di ripristino non c'è più/)).toBeVisible();
	await palco.getByRole('button', { name: 'Torna ad adesso', exact: true }).click();
	await expect(palco).not.toHaveAttribute('data-passato', '');
	expect(errori).toEqual([]);
});

// #199: chi legge il codice apre un file lungo, un `package-lock.json` di 14.000 righe (oltre 1 MB): prima il lato Rust lo
// rifiutava sopra i 256 KB e il Codice non si apre mai col programma del computer. Ora si apre subito, a blocchi, senza i
// colori (oltre 256 KB), e scorrendo si arriva all'ultima riga.
const CHAT_DATI = {
	id: 'dati',
	title: 'Dipendenze del progetto',
	createdAt: Date.parse('2026-12-01T09:00:00Z'),
	updatedAt: Date.parse('2026-12-01T09:05:00Z'),
	sessionId: '6f1c0e1e-0000-4000-8000-000000000199',
	projectDir: '/home/persona/progetti/dati',
	modelSel: { channel: 'subscription', model: 'default' },
	messages: [
		{
			id: 'd1',
			role: 'user',
			scelta: 'sub:default',
			blocks: [
				{ kind: 'text', id: 'db1', role: 'user', sentences: ['Aggiorna le dipendenze.'], draft: '' }
			]
		},
		{
			id: 'd2',
			role: 'assistant',
			scelta: 'sub:default',
			blocks: [
				{
					kind: 'text',
					id: 'db2',
					role: 'assistant',
					sentences: ['Fatto: il lockfile è aggiornato.'],
					draft: ''
				}
			]
		}
	]
};

test('un file di codice lungo si apre a blocchi e si legge fino all’ultima riga (#199)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	const righe = 14_000;
	const lungo = Array.from(
		{ length: righe },
		(_, i) =>
			`  "voce-${i + 1}": { "versione": "1.${i + 1}.0", "integrity": "sha512-abcdefghijklmnop" },`
	).join('\n');
	expect(lungo.length).toBeGreaterThan(1_000_000);
	await page.addInitScript((testo) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem(
			'finto.file',
			JSON.stringify({ '/home/persona/progetti/dati': { 'package-lock.json': testo } })
		);
	}, lungo);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		chatSalvate: [CHAT_DATI]
	});
	await page.goto('/');
	await expect(page.getByText('Fatto: il lockfile è aggiornato.').first()).toBeVisible();

	const palco = page.locator('#palco');
	await palco.getByRole('tab', { name: 'La cartella' }).click();
	await palco.getByRole('treeitem', { name: /package-lock\.json/ }).click();
	const corpo = palco.getByRole('region', { name: 'Il file aperto' });
	await expect(corpo).toContainText('"voce-1"');
	const nelDom = () => palco.locator('.sorgente__riga').count();
	expect(
		await nelDom(),
		'non tutte le righe insieme: è questo che teneva ferma la finestra'
	).toBeLessThan(5000);
	await expect(palco.locator('.sorgente [class^="cod-"]')).toHaveCount(0);
	await foto(page, PERSONA, '41-file-lungo');

	// scorrendo, le righe arrivano fino all'ultima
	await expect
		.poll(
			async () => {
				await corpo.evaluate((el) => {
					el.scrollTop = el.scrollHeight;
				});
				return nelDom();
			},
			{ timeout: 20_000, intervals: [50] }
		)
		.toBe(righe);
	await expect(palco.locator(`[data-riga="${righe}"]`)).toContainText(`"voce-${righe}"`);
	await foto(page, PERSONA, '42-file-lungo-in-fondo');
	expect(errori).toEqual([]);
});

// #286: il server del sito si spegne e riparte (Claude Code spegne i suoi processi a fine turno, l'agente lo riavvia al turno
// dopo). L'anteprima, agganciata al server di prima, non resta sulla pagina morta finché non si riavvia l'app: trova da sola il
// server nuovo (un altro processo) e ricarica la pagina, con lo stesso taglio.
test('il server del sito riparte: l’anteprima lo ritrova e si ricarica da sola (#286)', async ({
	page
}) => {
	test.setTimeout(60_000);
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		chatSalvate: [CHAT_DATI],
		progettoAvviabile: 'pnpm run dev'
	});
	await page.goto('/');
	await expect(page.getByText('Fatto: il lockfile è aggiornato.').first()).toBeVisible();
	// il progetto ha un server acceso: la pagina si apre da sola, sul palco
	const palco = page.locator('#palco');
	await expect(palco.getByTitle("La pagina, com'è adesso")).toBeVisible({ timeout: 15_000 });
	await foto(page, PERSONA, '43-server-acceso');
	const serviti = async () => (await chiamate(page, 'preview_serve')).length;
	const prima = await serviti();
	expect(await palco.getByTitle('La pagina nuova, mentre si carica').count()).toBe(0);

	// il server muore e riparte: un altro processo
	await page.evaluate(() => {
		(window as unknown as Record<string, unknown>).__progettoPid = 5252;
	});
	// la cadenza è di qualche secondo: l'anteprima si riaggancia da sola, senza che nessuno tocchi niente
	await expect.poll(serviti, { timeout: 20_000, intervals: [500] }).toBeGreaterThan(prima);
	await expect(palco.getByTitle("La pagina, com'è adesso")).toBeVisible();
	await foto(page, PERSONA, '44-server-ripartito');
	expect(errori).toEqual([]);
});

// #356: lo sviluppatore esperto vuole vedere come la domanda arriva da ogni AI. Antigravity non ha uno strumento delle domande:
// chiede a parole. Claude, se il modello chiama lo strumento che la CLI non gli darebbe (`AskUserQuestion`), è fermato lì: la
// domanda si vede, il «Procedo da solo» della CLI no, e i dettagli tecnici dicono come l'AI l'aveva chiesta.
test('la domanda dell’agente: Antigravity a parole, Claude con lo strumento (e fermato prima che decida da solo)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			antigravity: { installata: true, collegata: true }
		}
	});
	await page.goto('/');
	// con Claude, con lo strumento delle domande
	await invia(page, 'PROVA-DOMANDA-STRUMENTO: aggiungi il modulo in inglese');
	const carta = page.locator('#turni .turno__chiede');
	await expect(carta).toContainText('Claude ti chiede: Il modulo in inglese lo metto');
	await expect(carta).toContainText('Nella stessa pagina · In una pagina a parte');
	expect(await chiamate(page, 'agent_interrupt')).toHaveLength(1);
	await page.waitForTimeout(1200);
	await expect(page.locator('#turni')).not.toContainText('Procedo da solo');
	// non è un'azione fra le azioni: la storia non la conta come «AskUserQuestion» da guardare fra gli strumenti
	await expect(page.locator('#turni .turno__esito')).not.toContainText('AskUserQuestion');
	await foto(page, PERSONA, '30-domanda-con-lo-strumento');
	await campo(page).fill('In una pagina a parte');
	await campo(page).press('Enter');
	await aspettaFine(page);
	await expect(page.locator('#turni')).toContainText('Ricevuto: «In una pagina a parte».');
	expect(errori, 'errori della pagina').toEqual([]);
});

test('la domanda dell’agente con Antigravity: a parole, e la sua conversazione prosegue con la risposta', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: false, collegata: false },
			antigravity: { installata: true, collegata: true }
		}
	});
	await page.goto('/');
	await invia(page, 'Aggiungi il modulo in inglese');
	const carta = page.locator('#turni .turno__chiede');
	await expect(carta).toContainText('Antigravity ti chiede: Il modulo in inglese lo metto');
	// la riga di prima della domanda resta la risposta, col nome del file come codice
	await expect(page.locator('#turni .turno__risposta code')).toHaveText('index.html');
	await expect(campo(page)).toHaveAttribute('placeholder', 'Rispondi ad Antigravity');
	await foto(page, PERSONA, '31-domanda-antigravity');
	await campo(page).fill('Nella stessa pagina');
	await campo(page).press('Enter');
	await aspettaFine(page);
	await expect(page.locator('#turni')).toContainText('Ricevuto: «Nella stessa pagina».');
	// risposta la domanda, la carta resta (decisione dell'08/12/2026, giudizio b8) senza la riga che aspetta, e l'esito dice «Ti ha chiesto»
	await expect(carta).toHaveCount(1);
	await expect(carta).toContainText('Antigravity ti chiede: Il modulo in inglese lo metto');
	await expect(carta).not.toContainText('aspetta');
	await expect(page.locator('#turni > li.turno').first().locator('.turno__esito')).toContainText(
		/^Ti ha chiesto\s*in /
	);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #373 (D27): chi ha tre account Claude. La chat riaperta dopo il riavvio riprende con SUO account (la conversazione vive nella
// cartella di quell'account); il menu dice quale è quale; l'account tolto lascia la chat da leggere, senza campo.
const LAVORO = 'p-2f9a1c00';
const CHAT_LAVORO = {
	id: 'con-lavoro',
	title: 'Preventivo per lo studio',
	createdAt: Date.parse('2026-12-01T09:00:00Z'),
	updatedAt: Date.parse('2026-12-01T09:05:00Z'),
	sessionId: '6f1c0e1e-0000-4000-8000-000000000002',
	projectDir: '/home/persona/progetti/preventivo',
	modelSel: { channel: 'subscription', model: 'default', profile: LAVORO },
	messages: [
		{
			id: 'm1',
			role: 'user',
			scelta: `sub@${LAVORO}:default`,
			blocks: [
				{ kind: 'text', id: 'b1', role: 'user', sentences: ['Fammi il preventivo.'], draft: '' }
			]
		},
		{
			id: 'm2',
			role: 'assistant',
			scelta: `sub@${LAVORO}:default`,
			blocks: [
				{
					kind: 'text',
					id: 'b2',
					role: 'assistant',
					sentences: ['Ecco il preventivo.'],
					draft: ''
				}
			]
		}
	]
};
const CON_TRE = {
	cli: { claude: { installata: true, collegata: true } },
	account: {
		claude: {
			base: { email: 'marta@casa.it', piano: 'pro' },
			aggiunti: [
				{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' },
				{ id: 'p-8d03be00', collegato: false }
			]
		}
	},
	chatSalvate: [CHAT_LAVORO]
} as const;

test('tre account Claude: la chat riaperta riprende col suo account, e l’account tolto la lascia da leggere', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, CON_TRE);
	await page.goto('/');
	await colonna(page);
	await rigaChat(page, 'Preventivo per lo studio').click();
	// la frase della chat nomina l'account: è quello con cui è nata
	await expect(page.locator('.conversazione__dove')).toContainText('Claude · lavoro@studio.it');
	const menu = await menuChiLavora(page, 'clic');
	await expect(menu.locator('.menu__voce--ai')).toContainText('pronta · lavoro@studio.it');
	await expect(menu.getByRole('button', { name: /pronta · marta@casa\.it/ })).toContainText(
		'riceve le parti principali della chat'
	);
	await page.keyboard.press('Escape');
	// continuare: la ripresa parte con lo stesso account
	await campo(page).fill('Aggiungi la voce trasporto');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await aspettaFine(page);
	const partenze = await chiamate(page, 'agent_start');
	expect(partenze).toHaveLength(1);
	expect(partenze[0]!.args).toMatchObject({ cli: 'claude', resume: true, profile: LAVORO });
	await foto(page, PERSONA, '30-ripresa-con-lavoro');

	// l'account tolto dalle Impostazioni: la chat resta da leggere
	const { conti } = await contiDellAi(page, 'clic');
	await conti.getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
	await page
		.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' })
		.getByRole('button', { name: "Rimuovi l'account" })
		.click();
	await page.keyboard.press('Escape');
	await expect(page.locator('.conversazione__campo .errore-scheda')).toContainText(
		"L'account di questa chat non c'è più."
	);
	await expect(campo(page)).toHaveCount(0);
	// dopo il riavvio la chat c'è ancora, e dice lo stesso: non si apre mai un altro account al suo posto
	await page.reload();
	await colonna(page);
	await rigaChat(page, 'Preventivo per lo studio').click();
	await expect(page.locator('.conversazione__campo .errore-scheda')).toBeVisible();
	expect((await chiamate(page, 'agent_start')).length).toBe(0);
	expect(errori, 'errori della pagina').toEqual([]);
});

// #405 (09/12/2026): chi lavora anche da terminale ha spesso un altro `codex login` aperto. Collega Codex dall'app lo sente come un
// annullamento («Login cancelled»): l'app dice perché non è riuscito e che cosa fare, e le parole esatte della CLI restano a un clic,
// nel registro, dove le legge chi le vuole.
test('Codex annullato da un `codex login` aperto in un terminale: si dice perché, le parole della CLI sono nel registro, e «Riprova» va in porto', async ({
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
	await colonna(page);
	const imp = await apriLaTuaAi(page, 'clic');
	await imp.getByRole('button', { name: 'Collega Codex' }).click();
	const f = page.getByRole('dialog', { name: 'Collega Codex' });
	await f.getByRole('button', { name: 'Continua' }).click();
	await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
	await page.evaluate(() =>
		(window as unknown as { __altroAccessoAvviato: (c: string) => void }).__altroAccessoAvviato(
			'codex'
		)
	);
	await expect(f.getByRole('alert')).toHaveText([...CODEX_ALTRO_ACCESSO]);
	await f.getByRole('button', { name: 'Vedi i dettagli' }).click();
	const riga = imp.locator('.registro__riga[data-indicata]');
	await expect(riga.locator('.registro__vero')).toContainText('Error logging in: Login cancelled');
	await foto(page, PERSONA, '40-codex-annullato-registro');
	await page.keyboard.press('Escape');
	await expect(f).toBeVisible();
	await f.getByRole('button', { name: 'Riprova' }).click();
	await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
	await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
	expect(errori, 'errori della pagina').toEqual([]);
});

// «Reasonance fra gli autori dei commit» (10/12/2026, design system `percorso-v1.8.19`, F24): chi programma legge la storia di git e vede
// i suoi commit con «Co-authored-by: Reasonance». È accesa di serie; se non la vuole la spegne da Impostazioni › Progetti, e vale per
// l'AI che parte dopo (la nota lo dice: «Vale per le chat che cominci da ora»; il lato Rust dà l'ambiente alla nascita del processo,
// `coautore.rs`). Qui ciò che la persona fa e ciò che l'app manda al lancio (`agent_start`, `coautore`).
test('lo sviluppatore spegne «Reasonance fra gli autori dei commit»: la chat nuova parte senza, e dopo il riavvio resta spenta', async ({
	page
}) => {
	test.setTimeout(90_000);
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');

	// di serie: l'AI parte con la riga dei commit accesa
	await invia(page, 'Scrivi lo script di backup');
	await aspettaFine(page);
	const prima = await chiamate(page, 'agent_start');
	expect(prima).toHaveLength(1);
	expect(prima[0]!.args!.coautore, 'di serie il commit porta Reasonance').toBe(true);

	// la spegne: la riga sta in Progetti, sotto la cartella, e la nota dice da quando vale
	await impostazioni(page, 'Progetti');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	const riga = imp.getByRole('switch', { name: 'Reasonance fra gli autori dei commit' });
	await expect(riga).toBeChecked();
	await expect(riga).toHaveAccessibleDescription(/Vale per le chat che cominci da ora\.$/);
	await foto(page, PERSONA, '50-coautore-acceso');
	await riga.uncheck();
	await expect(riga).not.toBeChecked();
	await foto(page, PERSONA, '51-coautore-spento');
	await chiudiImpostazioni(page);

	// una chat nuova: l'AI parte senza
	await colonna(page);
	await nuovaChat(page).click();
	await invia(page, 'Aggiungi una prova allo script');
	await aspettaFine(page);
	const dopo = await chiamate(page, 'agent_start');
	expect(dopo.length).toBeGreaterThanOrEqual(2);
	expect(dopo.at(-1)!.args!.coautore, 'spenta: la chat nuova parte senza').toBe(false);

	// riapre l'app: la scelta è rimasta, e la riga la mostra spenta
	await page.reload();
	await expect(campo(page)).toBeVisible({ timeout: 20_000 }); // a macchina carica l'app impiega più di 5 s a ripartire
	await impostazioni(page, 'Progetti');
	await expect(
		page
			.getByRole('dialog', { name: 'Impostazioni' })
			.getByRole('switch', { name: 'Reasonance fra gli autori dei commit' })
	).not.toBeChecked();
	expect(errori, 'errori della pagina').toEqual([]);
});

// #417: chi conosce le CLI sa che il livello di ragionamento lo scelgono loro, modello per modello. Il menu mostra quelli che la CLI dice (Claude cinque,
// Sonnet con uno in meno, Haiku nessuno; Codex i suoi, senza «ultra» e «persistent» che non sono ragionamento), la scelta arriva al trasporto come la
// vuole ogni CLI (`effort` al lancio; dal processo vivo di Claude `agent_set_effort`), e Automatico non passa niente.
test('quanto ragiona: Claude e Codex dicono i loro livelli, e la scelta arriva al trasporto', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			codex: { installata: true, collegata: true }
		},
		modelliCli: MODELLI_CON_LIVELLI
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await expect.poll(async () => (await chiamate(page, 'cli_models')).length).toBeGreaterThan(1);
	await page.waitForTimeout(150);

	// Claude con Automatico: cinque livelli (la voce di Automatico della CLI porta i suoi)
	const menu = await menuChiLavora(page, 'clic');
	const livelli = (nome: string) =>
		menu
			.getByRole('radiogroup', { name: `Quanto ragiona ${nome}` })
			.getByRole('radio')
			.evaluateAll((e) => e.map((x) => x.textContent?.trim()));
	expect(await livelli('Claude')).toEqual([
		'Decide l’AI',
		'Basso',
		'Medio',
		'Alto',
		'Molto alto',
		'Massimo'
	]);
	// Codex: i suoi, e non quelli che non sono ragionamento
	await menu.getByRole('button', { name: /^Codex/ }).click();
	const menu2 = await menuChiLavora(page, 'clic');
	expect(
		await menu2
			.getByRole('radiogroup', { name: 'Quanto ragiona Codex' })
			.getByRole('radio')
			.evaluateAll((e) => e.map((x) => x.textContent?.trim()))
	).toEqual(['Decide l’AI', 'Basso', 'Medio', 'Alto']);
	await foto(page, PERSONA, 'livello-codex');
	await menu2
		.getByRole('radiogroup', { name: 'Quanto ragiona Codex' })
		.getByRole('radio', { name: 'Alto' })
		.click();
	await expect(page.locator('.conversazione__dove')).toContainText(
		/Codex[\s\u2060]*·[\s\u2060]*Ragionamento:\s*Alto/
	);
	await campo(page).fill('Scrivi uno script di backup');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect.poll(async () => (await chiamate(page, 'agent_start')).length).toBe(1);
	expect((await chiamate(page, 'agent_start'))[0]!.args).toMatchObject({
		cli: 'codex',
		effort: 'high'
	});
	expect(errori, 'errori della pagina').toEqual([]);
});

test('la chat più grande: Ctrl B dal campo, la misura segue il testo, e dopo il riavvio resta com’era (#418)', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await campo(page).fill('Leggi il progetto');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	const chat = () =>
		page.evaluate(() =>
			parseFloat(getComputedStyle(document.querySelector('.app__corpo')!).gridTemplateColumns)
		);
	const separatore = page.getByRole('separator', { name: 'Larghezza della chat' });
	// la scelta è in rem: con il testo più grande la chat cresce con lui (Ctrl + è la misura del testo, non lo zoom)
	await separatore.focus();
	await page.keyboard.press('Shift+ArrowRight'); // 30% → 50% di 1440 = 720 px = 45 rem
	expect(await chat()).toBeCloseTo(720, 0);
	await page.keyboard.press('Control+=');
	await expect
		.poll(() =>
			page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
		)
		.toBeGreaterThan(16);
	const corpo = await page.evaluate(() =>
		parseFloat(getComputedStyle(document.documentElement).fontSize)
	);
	expect(await chat()).toBeCloseTo(45 * corpo, 0);
	await page.keyboard.press('Control+0');
	await expect.poll(() => chat()).toBeCloseTo(720, 0);
	// Ctrl B dal campo con una frase a metà: niente si perde, il fuoco resta, e vale al riavvio
	await campo(page).fill('Un messaggio che non ho ancora mandato');
	await campo(page).focus();
	await page.keyboard.press('Control+b');
	await expect(page.locator('html')).toHaveAttribute('data-senza-risultato', '');
	await expect(campo(page)).toBeFocused();
	await expect(campo(page)).toHaveValue('Un messaggio che non ho ancora mandato');
	await page.reload();
	await expect(page.locator('html')).toHaveAttribute('data-senza-risultato', '');
	await campo(page).focus();
	await page.keyboard.press('Control+b');
	await expect(page.locator('html')).not.toHaveAttribute('data-senza-risultato', '');
	expect(await chat()).toBeCloseTo(720, 0); // la misura scelta prima è rimasta
	await foto(page, PERSONA, 'colonne-ctrl-b');
	expect(errori, 'errori della pagina').toEqual([]);
});
