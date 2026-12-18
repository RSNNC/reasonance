import { test, expect, type Page } from '@playwright/test';
import {
	allaCasaConIProgetti,
	benvenutoVisto,
	campo,
	colonna,
	elenco,
	impostazioni,
	invia,
	log,
	rigaChat
} from './aiuti';
import { chiamate, computer, type Computer } from './personas/computer';
import { k } from './inglese';

// I requisiti di docs/cosa-fa-reasonance.md che fino all'08/11/2026 non avevano una prova sua, provati come li fa una
// persona: gli esempi per cominciare, la bozza che si ricorda, gli allegati trascinati e incollati, la lettura ad alta
// voce, l'errore vero a richiesta, cambiare chat mentre un'altra lavora, lo spazio della chat in parole, i progetti
// della home, la cartella dei progetti, la chiave API, l'accelerazione grafica, l'anteprima in una finestra a parte.
// Dove serve il computer (Rust, portachiavi, voce) c'è il computer finto della suite personas.

const CLAUDE: Computer['cli'] = { claude: { installata: true, collegata: true } };

/** Con il computer finto: entra in casa con Claude pronta. */
async function conIlComputer(page: Page, c: Partial<Computer> = {}): Promise<void> {
	await page.addInitScript(benvenutoVisto);
	await computer(page, { cli: CLAUDE, ritmo: 40, ...c });
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
}

/** Nell'app (computer finto) il primo messaggio chiede il nome della cartella: si accetta quello proposto. */
async function mandaNellApp(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

test('«Per cominciare»: un esempio toccato riempie la domanda, pronta da finire', async ({
	page
}) => {
	await page.goto('/');
	const esempi = page.getByRole('list', { name: 'Per cominciare' });
	await expect(esempi.getByRole('button')).toHaveCount(3);
	await esempi.getByRole('button', { name: 'Una pagina per il negozio' }).click();
	const frase = 'Fammi una pagina per il mio negozio: orari, prezzi e come prenotare.';
	await expect(campo(page)).toHaveValue(frase);
	await expect(campo(page)).toBeFocused();
	// si finisce di scrivere dove era rimasto
	await page.keyboard.type(' È una ciclofficina.');
	await expect(campo(page)).toHaveValue(`${frase} È una ciclofficina.`);
});

test('la bozza non inviata resta nella sua chat: cambiando chat e dopo il riavvio', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'Prima chat del giorno');
	await campo(page).fill('una bozza da finire domani');
	await page.waitForTimeout(700); // le bozze si salvano quando chi scrive si ferma (400 ms)

	await page.keyboard.press('Control+n');
	await expect(campo(page)).toHaveValue('');
	await invia(page, 'Seconda chat');
	await expect(campo(page)).toHaveValue('');

	await colonna(page);
	await rigaChat(page, 'Prima chat del giorno').click();
	await expect(campo(page)).toHaveValue('una bozza da finire domani');

	await page.reload();
	await colonna(page);
	await rigaChat(page, 'Prima chat del giorno').click();
	await expect(campo(page)).toHaveValue('una bozza da finire domani');
	await colonna(page);
	await rigaChat(page, 'Seconda chat').click();
	await expect(campo(page)).toHaveValue('');
});

/** Un `DataTransfer` con dei file veri, fatto nella pagina (il trascinamento e gli appunti del browser). */
async function file(
	page: Page,
	quali: { nome: string; tipo: string; da?: string; testo?: string }[]
) {
	return page.evaluateHandle(async (quali) => {
		const d = new DataTransfer();
		for (const q of quali) {
			const corpo = q.da ? await (await fetch(q.da)).arrayBuffer() : (q.testo ?? '');
			d.items.add(new File([corpo], q.nome, { type: q.tipo }));
		}
		return d;
	}, quali);
}

test('allegati: un’immagine trascinata, un file di testo incollato, si tolgono; un tipo sconosciuto lo dice', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'Ciao');
	const domanda = page.locator('form.campo');
	const allegati = page.getByRole('list', { name: 'Gli allegati' });

	// trascina un'immagine sulla finestra: mentre la tiene sopra lo si dice, lasciata diventa un allegato
	const immagine = await file(page, [{ nome: 'foto.png', tipo: 'image/png', da: '/favicon.png' }]);
	await domanda.dispatchEvent('dragenter', { dataTransfer: immagine });
	await expect(page.getByText('Lascia qui il file: lo allego alla domanda')).toBeVisible();
	await domanda.dispatchEvent('drop', { dataTransfer: immagine });
	await expect(page.getByText('Lascia qui il file: lo allego alla domanda')).toHaveCount(0);
	await expect(allegati.getByRole('img', { name: 'Immagine allegata 1' })).toBeVisible();

	// incolla un file di testo nel campo
	const nota = await file(page, [
		{ nome: 'nota.txt', tipo: 'text/plain', testo: 'ricordati il menu' }
	]);
	await campo(page).evaluate((el, dt) => {
		el.dispatchEvent(
			new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
		);
	}, nota);
	await expect(allegati.getByText('nota.txt')).toBeVisible();

	// un tipo che l'app non sa leggere: lo dice in parole, e non lo allega
	const programma = await file(page, [
		{ nome: 'installa.exe', tipo: 'application/x-msdownload', testo: 'MZ' }
	]);
	await domanda.dispatchEvent('drop', { dataTransfer: programma });
	await expect(page.locator('.campo__avviso')).toContainText('Tipo di file non supportato');
	await expect(allegati.getByText('installa.exe')).toHaveCount(0);

	// si tolgono uno alla volta
	await allegati.getByRole('button', { name: "Togli l'immagine 1" }).click();
	await expect(allegati.getByRole('img')).toHaveCount(0);
	await allegati.getByRole('button', { name: 'Togli il file nota.txt' }).click();
	await expect(allegati).toHaveCount(0);
});

test('«Leggi ad alta voce»: la risposta va alla voce, e «Ferma la lettura» la ferma', async ({
	page
}) => {
	await conIlComputer(page);
	await mandaNellApp(page, 'Fammi una pagina per il mio ristorante');
	const risposta = log(page).locator('li.turno').last();
	await risposta.hover();
	await risposta.getByRole('button', { name: 'Leggi ad alta voce' }).click();
	await expect.poll(async () => (await chiamate(page, 'tts_speak')).length).toBe(1);
	expect(String((await chiamate(page, 'tts_speak'))[0]!.args?.text)).toContain(
		'la pagina è pronta'
	);
	const ferma = risposta.getByRole('button', { name: 'Ferma la lettura' });
	await expect(ferma).toHaveAttribute('aria-pressed', 'true');
	await ferma.click();
	await expect.poll(async () => (await chiamate(page, 'tts_stop')).length).toBe(1);
	await expect(risposta.getByRole('button', { name: 'Leggi ad alta voce' })).toBeVisible();
});

test('un errore si dice in parole; l’errore vero sta nel registro («Vedi i dettagli», D23), e «Riprova» rimanda la domanda', async ({
	page
}) => {
	await conIlComputer(page, { avvioRotto: 'spawn /usr/bin/claude: EACCES (permesso negato)' });
	await mandaNellApp(page, 'Fammi una pagina');
	const scheda = page.locator('.errore-scheda').last();
	await expect(scheda).toHaveAttribute('role', 'alert');
	await expect(scheda).toContainText('Claude si è fermato');
	// in parole: l'errore grezzo non sta sulla scheda; «Vedi i dettagli» apre la sua riga nel registro
	await expect(scheda).not.toContainText('EACCES');
	const vedi = scheda.getByRole('button', { name: 'Vedi i dettagli' });
	await vedi.click();
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	const riga = imp.locator('.registro__riga[data-indicata]');
	await expect(riga).toHaveAttribute('data-tipo', 'errore');
	await expect(riga.locator('.registro__vero')).toContainText('EACCES (permesso negato)');
	await expect(riga.locator('.registro__apri')).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(imp).toBeHidden();
	await expect(vedi).toBeFocused();
	const avvii = (await chiamate(page, 'agent_start')).length;
	await scheda.getByRole('button', { name: 'Riprova la stessa domanda' }).click();
	await expect.poll(async () => (await chiamate(page, 'agent_start')).length).toBe(avvii + 1);
});

// Lasciare una chat mentre lavora ferma la sua AI (deciso: #99 a luglio, #308 P-01 a ottobre — un processo per chat
// lasciata pesava 150-190 MB). Tornandoci (#382, E6 del disegno) la risposta arrivata fino a lì c'è, dice che si è fermata
// perché si è cambiato chat, e «Riprova» rimanda la domanda. Prima di lasciarla, dall'elenco, lo si dice.
async function mandaECambia(page: Page): Promise<void> {
	await conIlComputer(page, { ritmo: 300 });
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
	await expect(page.getByText('Preparo la pagina del ristorante.').first()).toBeVisible();
}

test('lasciata una chat mentre lavora, il lavoro si ferma', async ({ page }) => {
	await mandaECambia(page);
	const fermi = (await chiamate(page, 'agent_stop')).length;
	await page.keyboard.press('Control+n');
	await expect.poll(async () => (await chiamate(page, 'agent_stop')).length).toBe(fermi + 1);
});

test('tornando nella chat lasciata mentre lavorava, c’è la risposta a metà, che si è fermata, e «Riprova»', async ({
	page
}) => {
	await mandaECambia(page);
	await page.keyboard.press('Control+n');
	await expect(campo(page)).toHaveValue('');
	await colonna(page);
	await rigaChat(page, 'Pagina per il mio ristorante').click();

	const turno = log(page).locator('li.turno').last();
	await expect(turno.getByText('Fammi una pagina per il mio ristorante')).toBeVisible();
	await expect(turno.locator('.turno__risposta'), 'la risposta a metà').toContainText(
		'Preparo la pagina del ristorante.'
	);
	// il lavoro che non è mai finito non dice «Fatto»: dice quando e perché si è fermato
	await expect(turno).not.toContainText('Fatto');
	await expect(turno.locator('.turno__esito')).toContainText('Fermato quando hai cambiato chat');

	// e resta così anche dopo un riavvio: la risposta a metà si è salvata
	await page.reload();
	await colonna(page);
	await rigaChat(page, 'Pagina per il mio ristorante').click();
	const dopo = log(page).locator('li.turno').last();
	await expect(dopo.locator('.turno__risposta')).toContainText('Preparo la pagina del ristorante.');
	await expect(dopo.locator('.turno__esito')).toContainText('Fermato quando hai cambiato chat');

	// «Riprova» rimanda la stessa domanda
	const avvii = (await chiamate(page, 'agent_start')).length;
	await dopo.getByRole('button', { name: 'Riprova' }).click();
	await expect.poll(async () => (await chiamate(page, 'agent_start')).length).toBe(avvii + 1);
});

test('dall’elenco, cambiare chat mentre una lavora lo dice prima: «Cambia lo stesso» la ferma, altrimenti continua', async ({
	page
}) => {
	await conIlComputer(page, { ritmo: 300 });
	// una prima chat, finita; la seconda, nello stesso progetto, sta lavorando
	await mandaNellApp(page, 'Una prima cosa da fare');
	await page.keyboard.press('Control+n');
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	await expect(
		page
			.getByText('Scrivo index.html')
			.or(page.getByText('Preparo la pagina del ristorante.'))
			.first()
	).toBeVisible();

	await colonna(page);
	const fermi = (await chiamate(page, 'agent_stop')).length;
	await rigaChat(page, 'Una prima cosa da fare').click();
	const avviso = page.locator('.avviso', { hasText: 'Claude sta lavorando qui' });
	await expect(avviso).toBeVisible();
	await expect(avviso).toContainText('Se cambi chat si ferma');
	await expect(avviso).toContainText('«Riprova»');
	// niente è cambiato: la chat che lavora è ancora quella, e non si è fermata
	await expect(elenco(page).getByRole('link', { name: /sta lavorando/ })).toBeVisible();
	expect((await chiamate(page, 'agent_stop')).length).toBe(fermi);

	await avviso.getByRole('button', { name: 'Cambia lo stesso' }).click();
	await expect.poll(async () => (await chiamate(page, 'agent_stop')).length).toBe(fermi + 1);
	await expect(log(page).getByText('Una prima cosa da fare').first()).toBeVisible();
});

test('la storia: «Che cosa è tornato» non porta le frasi che la CLI scrive per il modello (#145)', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await conIlComputer(page);
	await mandaNellApp(page, 'Fammi una pagina per il mio ristorante');
	const risposta = log(page).locator('li.turno').last();
	await risposta.getByRole('button', { name: 'Che cosa ha fatto' }).click();
	await risposta.getByRole('button', { name: 'Tutte le azioni nella storia' }).click();
	const storia = page.getByRole('region', { name: 'Il risultato' });
	const azione = storia.locator('.storia__azioni > li').filter({ hasText: 'index.html' }).first();
	await azione.getByRole('button', { name: 'Dettagli' }).click();
	// il risultato vero c'è…
	const tornato = azione.locator('pre').nth(1);
	await expect(tornato).toContainText('File created successfully at:');
	// …senza l'avvertenza che Claude Code scrive per il modello
	await expect(azione).not.toContainText('file state is current');
	await expect(azione).not.toContainText('no need to Read it back');
});

test('la storia: le azioni di una richiesta finita chiudono con «N azioni, N file, tempo» (#392)', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await conIlComputer(page);
	await mandaNellApp(page, 'Fammi una pagina per il mio ristorante');
	const risposta = log(page).locator('li.turno').last();
	await risposta.getByRole('button', { name: 'Che cosa ha fatto' }).click();
	// la stessa riga chiude «Che cosa ha fatto» nella conversazione…
	await expect(
		risposta.locator('.dettaglio li').filter({ hasText: /1 azione, 1 file/ })
	).toContainText(/1 azione, 1 file, [\d,]+ s/);
	await risposta.getByRole('button', { name: 'Tutte le azioni nella storia' }).click();
	// …e le azioni nella storia: il totale nella colonna dell'ora, la frase accanto, e nessun «Dettagli»: non è un'azione
	const azioni = page.getByRole('region', { name: 'Il risultato' }).locator('.storia__azioni > li');
	await expect(azioni).toHaveCount(2);
	const chiusura = azioni.last();
	await expect(chiusura).toContainText(/^\d+:\d{2}\s*1 azione, 1 file, [\d,]+ s$/);
	await expect(chiusura.getByRole('button')).toHaveCount(0);
});

test('lo spazio della chat detto in parole, con i numeri, in fondo a «Chi lavora con te»', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'Ciao');
	await page.locator('.conversazione__dove .testata__scelta').nth(1).click();
	const spazio = page.getByRole('dialog', { name: 'Chi lavora con te' }).locator('.menu__spazio');
	await expect(spazio).toContainText(/spazio/);
	await expect(spazio).toContainText(/\d/);
	await page.keyboard.press('Escape');
	await expect(spazio).toHaveCount(0);
});

const CHAT_DEL_PROGETTO = {
	id: 'chat-ricette',
	title: 'Il sito delle ricette',
	createdAt: Date.parse('2026-11-01T09:00:00Z'),
	updatedAt: Date.parse('2026-11-01T09:05:00Z'),
	sessionId: '6f1c0e1e-0000-4000-8000-000000000009',
	projectDir: '/home/persona/progetti/ricette',
	modelSel: { channel: 'cli', cli: 'claude', model: 'default' },
	messages: [
		{
			id: 'r1',
			role: 'user',
			scelta: 'cli:claude:default',
			blocks: [
				{
					kind: 'text',
					id: 'rb1',
					role: 'user',
					sentences: ['Fai il sito delle ricette.'],
					draft: ''
				}
			]
		},
		{
			id: 'r2',
			role: 'assistant',
			scelta: 'cli:claude:default',
			blocks: [
				{
					kind: 'text',
					id: 'rb2',
					role: 'assistant',
					sentences: ['Ho fatto il sito con dieci ricette.'],
					draft: ''
				}
			]
		}
	]
};

test('i progetti in casa: toccato un progetto si riapre la sua ultima chat', async ({ page }) => {
	await conIlComputer(page, { chatSalvate: [CHAT_DEL_PROGETTO] });
	await allaCasaConIProgetti(page); // Ctrl N dentro un progetto porta alla casa col progetto (#426): per i progetti si passa dal menu
	const progetti = page.getByRole('region', { name: 'I tuoi progetti' });
	const ricette = progetti.getByRole('button', { name: /^ricette .* 1 chat$/ });
	await expect(ricette).toBeVisible();
	await ricette.click();
	await expect(log(page).getByText('Ho fatto il sito con dieci ricette.')).toBeVisible();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('ricette');
});

test('la cartella dei progetti: si cambia col dialogo del sistema e si rimette quella predefinita, che si offre solo quando serve', async ({
	page
}) => {
	await conIlComputer(page, { radiceProgetti: { scelta: '/home/persona/Lavori' } });
	await impostazioni(page, 'Progetti');
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	const rimetti = finestra.getByRole('button', { name: 'Rimetti quella predefinita' });
	const predefinita = '/home/persona/.local/share/reasonance/projects';
	// è già la predefinita: niente da rimettere (#392)
	await expect(finestra.locator('.percorso')).toHaveText(predefinita);
	await expect(finestra.getByRole('button', { name: 'Cambia…' })).toBeVisible();
	await expect(rimetti).toHaveCount(0);
	await finestra.getByRole('button', { name: 'Cambia…' }).click();
	await expect(finestra.locator('.percorso')).toHaveText('/home/persona/Lavori');
	await expect(finestra.getByText('Cartella dei progetti aggiornata.')).toBeAttached();
	expect((await chiamate(page, 'project_root_set')).at(-1)?.args).toMatchObject({
		root: '/home/persona/Lavori'
	});
	// scelta un'altra: adesso si offre
	await expect(rimetti).toBeVisible();
	await rimetti.click();
	await expect(finestra.locator('.percorso')).toHaveText(predefinita);
	await expect(finestra.getByText('Rimessa la cartella predefinita.')).toBeAttached();
	// e torna a non servire; il fuoco non si perde col comando che sparisce: va su «Cambia…»
	await expect(rimetti).toHaveCount(0);
	await expect(finestra.getByRole('button', { name: 'Cambia…' })).toBeFocused();
});

test('la cartella dei progetti già cambiata in passato: «Rimetti quella predefinita» c’è dall’inizio', async ({
	page
}) => {
	await conIlComputer(page, {
		radiceProgetti: { iniziale: '/home/persona/Reasonance', scelta: '/home/persona/Lavori' }
	});
	await impostazioni(page, 'Progetti');
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(finestra.locator('.percorso')).toHaveText('/home/persona/Reasonance');
	await expect(finestra.getByRole('button', { name: 'Rimetti quella predefinita' })).toBeVisible();
});

test('una chiave API: quella sbagliata si dice, quella giusta si prova, si salva, resta e si toglie', async ({
	page
}) => {
	await conIlComputer(page, { chiaviValide: ['sk-ant-giusta'] });
	await impostazioni(page, 'La tua AI');
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	await finestra.getByRole('button', { name: 'Aggiungi una chiave' }).click();
	await expect(finestra.getByRole('region', { name: 'Aggiungi una chiave' })).toBeVisible();
	const chiave = finestra.getByLabel('La chiave', { exact: true });
	const prova = finestra.getByRole('button', { name: 'Prova e salva' });

	// vuota: lo dice vicino al campo, senza provare
	await prova.click();
	await expect(finestra.getByRole('alert')).toContainText('Il campo della chiave è vuoto');
	expect(await chiamate(page, 'provider_set_key')).toHaveLength(0);

	await chiave.fill('sk-sbagliata');
	await prova.click();
	await expect(finestra.getByRole('alert')).toContainText(/la chiave non è valida/);
	await expect(chiave).toHaveAttribute('aria-invalid', 'true');

	await chiave.fill('sk-ant-giusta');
	await prova.click();
	await expect(finestra.getByRole('region', { name: 'La chiave di Anthropic' })).toBeVisible();
	// la chiave non torna mai all'interfaccia: viaggia solo in andata
	expect((await chiamate(page, 'provider_set_key')).at(-1)?.args).toMatchObject({
		key: 'sk-ant-giusta'
	});
	await expect(chiave).toHaveValue('');
	// i due modelli, tutti nel menu (più la spunta di tutti)
	await expect(finestra.locator('.imp-spunte input[type="checkbox"]')).toHaveCount(3);
	await expect(finestra.getByText(/2 di 2 modelli nel menu/)).toBeVisible();
	// tornando a «La tua AI» la chiave è una riga
	await finestra.getByRole('button', { name: 'La tua AI', exact: true }).first().click();
	await expect(
		finestra.getByRole('button', { name: 'Scegli i modelli di Anthropic (Claude)' })
	).toBeVisible();

	// riaperta l'app, la chiave c'è ancora (nel portachiavi), e si toglie
	await page.reload();
	await impostazioni(page, 'La tua AI');
	await page.getByRole('button', { name: 'Scegli i modelli di Anthropic (Claude)' }).click();
	const rimuovi = page.getByRole('button', { name: 'Rimuovi la chiave' });
	await expect(rimuovi).toBeVisible();
	await rimuovi.click();
	await expect(rimuovi).toHaveCount(0);
	expect(await chiamate(page, 'provider_clear_key')).toHaveLength(1);
	// si torna a «La tua AI», e l'avviso dice che cosa è successo
	await expect(finestra.getByRole('region', { name: 'La tua AI' })).toBeVisible();
	await expect(page.getByText('Ho rimosso la chiave di Anthropic')).toBeVisible();
});

test('la chiave di un indirizzo personalizzato chiede prima l’indirizzo', async ({ page }) => {
	await conIlComputer(page, { chiaviValide: ['chiave-locale'] });
	await impostazioni(page, 'La tua AI');
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	await finestra.getByRole('button', { name: 'Aggiungi una chiave' }).click();
	await finestra
		.getByRole('radiogroup', { name: 'Fornitore' })
		.getByRole('radio', { name: 'Personalizzato' })
		.click();
	const indirizzo = finestra.getByLabel('Indirizzo');
	await expect(indirizzo).toBeVisible();
	await finestra.getByLabel('La chiave', { exact: true }).fill('chiave-locale');
	await finestra.getByRole('button', { name: 'Prova e salva' }).click();
	await expect(finestra.getByRole('alert')).toContainText('Questo non sembra un indirizzo');
	expect(await chiamate(page, 'provider_set_key')).toHaveLength(0);
	await indirizzo.fill('http://127.0.0.1:8080/v1');
	await finestra.getByRole('button', { name: 'Prova e salva' }).click();
	await expect(finestra.getByRole('region', { name: 'La chiave di Personalizzato' })).toBeVisible();
	expect((await chiamate(page, 'provider_set_key')).at(-1)?.args).toMatchObject({
		provider: 'custom',
		baseUrl: 'http://127.0.0.1:8080/v1'
	});
});

test('l’accelerazione grafica (Linux): spenta vale dal prossimo avvio, e si riavvia da lì', async ({
	page
}) => {
	await conIlComputer(page, { grafica: { accelerazione: true } });
	await impostazioni(page, 'Aspetto');
	const leva = page.getByRole('switch', { name: 'Accelerazione grafica' });
	await expect(leva).toBeChecked();
	await leva.uncheck();
	await expect(page.getByText('La modifica vale dal prossimo avvio.')).toBeVisible();
	expect((await chiamate(page, 'graphics_set')).at(-1)?.args).toMatchObject({ enabled: false });
	await page.getByRole('button', { name: 'Riavvia adesso' }).click();
	await expect.poll(async () => (await chiamate(page, 'graphics_restart')).length).toBe(1);
	await page.reload();
	await impostazioni(page, 'Aspetto');
	await expect(page.getByRole('switch', { name: 'Accelerazione grafica' })).not.toBeChecked();
});

test('l’accelerazione grafica non c’è dove il sistema non la offre', async ({ page }) => {
	await conIlComputer(page);
	await impostazioni(page, 'Aspetto');
	await expect(page.getByRole('switch', { name: 'Modalità tranquilla' })).toBeVisible();
	await expect(page.getByRole('switch', { name: 'Accelerazione grafica' })).toHaveCount(0);
});

test('l’anteprima si apre in una finestra a parte', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await conIlComputer(page);
	await mandaNellApp(page, 'Fammi una pagina per il mio ristorante');
	const palco = page.getByRole('region', { name: 'Il risultato' });
	await palco.getByRole('tab', { name: 'La pagina' }).click();
	await palco.getByRole('button', { name: 'In una finestra' }).click();
	await expect.poll(async () => (await chiamate(page, 'preview_detach')).length).toBe(1);
	// l'indirizzo del sito che si sta guardando (nel computer finto, il sito d'esempio)
	expect((await chiamate(page, 'preview_detach'))[0]!.args?.url).toBe('/dev/preview-fixture');
	// il nome del progetto, per il titolo della finestra e «La richiesta va nella chat di …»
	expect((await chiamate(page, 'preview_detach'))[0]!.args).toMatchObject({
		nome: 'Pagina per il mio ristorante'
	});
});

test('la lingua: scelto l’inglese l’app si riapre in inglese, e la voce legge in inglese', async ({
	page
}) => {
	await conIlComputer(page);
	await impostazioni(page, 'Aspetto');
	await expect(page.locator('html')).toHaveAttribute('lang', 'it');
	await Promise.all([
		page.waitForEvent('load'),
		page.getByRole('radiogroup', { name: 'Lingua' }).getByRole('radio', { name: 'English' }).click()
	]);
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');
	// da qui l'app è in inglese: i nomi che le prove cercano sono quelli di messages/en.json (le frasi italiane degli
	// aiuti non ci sono più; la prova dell'inglese intera è in `inglese.spec.ts`)
	const campoInglese = page.getByRole('textbox', { name: k('campo_etichetta_domanda') });
	await expect(campoInglese).toBeVisible();
	await campoInglese.fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: k('campo_invia'), exact: true }).click();
	const cartella = page.getByRole('dialog', { name: k('casa_primo_invio_titolo') });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: k('casa_primo_invio_crea') }).click();
	const conversazione = page.getByRole('list', { name: k('conversazione_titolo') });
	await expect(conversazione).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	const turno = conversazione.locator('li.turno').last();
	await turno.hover();
	await turno.getByRole('button', { name: k('conversazione_turno_leggi') }).click();
	await expect.poll(async () => (await chiamate(page, 'tts_speak')).length).toBe(1);
	expect((await chiamate(page, 'tts_speak'))[0]!.args).toMatchObject({ lang: 'en' });
});

test('la misura del testo fino al doppio: dalle Impostazioni e con Ctrl + − 0, e resta dopo il riavvio', async ({
	page
}) => {
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	const misura = () => page.evaluate(() => getComputedStyle(document.documentElement).fontSize);
	await expect.poll(misura).toBe('16px');
	// da tastiera: Ctrl + sale di un passo alla volta, fino al doppio, e lì si ferma. Si alternano il tasto «+» (quello
	// che si preme su una tastiera italiana) e «=» (lo stesso tasto senza Maiusc su una tastiera americana).
	const passi = ['18px', '20px', '24px', '28px', '32px', '32px'];
	for (const [i, atteso] of passi.entries()) {
		await page.keyboard.press(i % 2 ? 'Control+Equal' : 'Control++');
		await expect.poll(misura).toBe(atteso);
	}
	await page.keyboard.press('Control+Minus');
	await expect.poll(misura).toBe('28px');
	// ricordata
	await page.reload();
	await expect(campo(page)).toBeVisible();
	await expect.poll(misura).toBe('28px');
	// Ctrl 0: normale
	await page.keyboard.press('Control+Digit0');
	await expect.poll(misura).toBe('16px');
	// dalle Impostazioni: «Più grande» fino al doppio, un passo alla volta
	await impostazioni(page, 'Aspetto');
	const scelta = page.getByRole('group', { name: 'Misura del testo' });
	for (let i = 0; i < 5; i++) await scelta.getByRole('button', { name: 'Più grande' }).click();
	await expect.poll(misura).toBe('32px');
	await expect(scelta.locator('output')).toHaveText('200%');
	// e da tastiera la misura nelle Impostazioni segue
	await page.keyboard.press('Control+Minus');
	await expect(scelta.locator('output')).toHaveText('175%');
});
