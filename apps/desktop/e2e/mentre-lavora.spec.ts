import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { campo, colonna, log, nomeProgetto, rigaChat } from './aiuti';
import { chiamate, computer, type Computer } from './personas/computer';

// #396 — scrivere mentre l'AI lavora (disegno `percorso-v1.8.47`): il campo resta aperto, con «Invia» e «Ferma» insieme; il messaggio sta nella chat dove l'hai
// scritto, «in attesa», finché l'AI non lo legge; poi è un messaggio come gli altri, nel punto in cui è entrato. Qui nel browser, col computer finto che recita
// Claude Code com'è (stdin vivo, `system/init` con le sue capacità, `command_lifecycle` per i messaggi che hanno un `uuid`, la fila che si legge al passo dopo) e
// Antigravity (un messaggio per volta). Codex e le CLI vere: `e2e-tauri/specs/mentre-lavora-vere.e2e.js`. I movimenti: `aspetto/mentre-lavora-movimento.spec.ts`.

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

/** Le foto del campo al telefono col testo grande: `screenshot-app-test/mentre-lavora-396/luoghi/`. */
const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/mentre-lavora-396/luoghi');

// una riga dell'agente ogni 1,5 s: scrive index.html a 4,5 s, il passo finisce a 6 s (lì Claude legge ciò che è in fila) e il turno a 9 s
const CLAUDE: Computer = { cli: { claude: { installata: true, collegata: true } }, ritmo: 1500 };

async function apri(page: Page, c: Computer = CLAUDE): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, c);
	await page.goto('/');
}

/** Scrive e invia; con `primo` risponde al nome della cartella; lascia il turno in corso. */
async function manda(page: Page, testo: string, primo = false): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	if (!primo) return;
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	const chiede = await cartella
		.waitFor({ state: 'visible', timeout: 1500 })
		.then(() => true)
		.catch(() => false);
	if (chiede) await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
}

const turni = (page: Page) => page.locator('#turni > li.turno:not(.attesa)');
const inAttesa = (page: Page) => page.locator('#turni .attesa:not(.attesa--presa)');
const presi = (page: Page) => page.locator('#turni .attesa--presa');
/** Il turno lavora: il passo dice che scrive index.html. */
const alLavoro = (page: Page) =>
	expect(page.locator('#turni .passo__frase').last()).toContainText('index.html', {
		timeout: 15_000
	});

test('il campo resta aperto mentre l’AI lavora: «Ferma» accanto a «Invia», l’invito dice che cosa farà Claude, e al turno finito torna quello di prima', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	// «Ferma» sta nel campo, non più nel passo; «Allega» e «Invia» non si spengono
	const riga = page.locator('.campo__riga');
	await expect(riga.getByRole('button', { name: 'Ferma', exact: true })).toBeVisible();
	await expect(page.locator('.passo').getByRole('button', { name: 'Ferma' })).toHaveCount(0);
	await expect(riga.getByRole('button', { name: 'Allega immagini o documenti' })).toBeEnabled();
	await expect(campo(page)).toBeEditable();
	await expect(campo(page)).toHaveAttribute(
		'placeholder',
		'Claude lo legge appena finisce questo passo'
	);
	await campo(page).fill('Già che ci sei, scrivi anche il numero di telefono.');
	await expect(riga.getByRole('button', { name: 'Invia', exact: true })).toBeEnabled();
	await campo(page).fill('');
	// finito il turno: «Ferma» se ne va e l'invito è quello di prima
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(riga.getByRole('button', { name: 'Ferma' })).toHaveCount(0);
	await expect(campo(page)).toHaveAttribute(
		'placeholder',
		'Chiedi una modifica, o indica una parte della pagina'
	);
});

test('il messaggio sta nella chat «in attesa» e poi è un messaggio del turno, nel punto in cui è entrato; nessun turno nuovo', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	// subito nella chat, dove l'hai scritto: sotto il passo del turno in corso, con lo stato e che cosa succederà
	const attesa = inAttesa(page);
	await expect(attesa).toHaveCount(1);
	await expect(attesa.locator('.turno__domanda')).toHaveText(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
	await expect(attesa.locator('.attesa__stato')).toContainText(
		'in attesa Claude lo legge appena finisce il passo in corso'
	);
	await expect(attesa.getByRole('button', { name: 'Ritira', exact: true })).toBeVisible();
	await expect(
		attesa.getByRole('button', { name: 'Ferma e manda ora', exact: true })
	).toBeVisible();
	// sta dentro il turno in corso (il filetto lo tiene), sotto il suo passo
	const ordine = await page
		.locator('#turni > li.turno')
		.last()
		.evaluate((t) => [...t.children].map((x) => x.className.split(' ')[0]));
	expect(ordine.indexOf('attesa')).toBeGreaterThan(ordine.indexOf('passo'));
	// il campo è libero: il messaggio è partito
	await expect(campo(page)).toHaveValue('');
	// il lettore di schermo sente che il messaggio è in attesa (e che cosa succederà), una volta
	await expect(page.locator('.annunci')).toContainText(
		'In attesa. Claude lo legge appena finisce il passo in corso.'
	);
	// la CLI l'ha ricevuto con il suo id, a metà turno: nessun secondo avvio
	const invii = await chiamate(page, 'agent_send');
	expect(invii).toHaveLength(1);
	expect(invii[0]!.args).toMatchObject({
		text: 'Già che ci sei, metti anche il numero di telefono in alto.'
	});
	expect(String(invii[0]!.args!.messageId)).toMatch(/^[0-9a-f-]{36}$/);
	expect(await chiamate(page, 'agent_start')).toHaveLength(1);
	// al passo dopo l'AI lo legge: l'attesa se ne va e il messaggio è nel turno, nel colore pieno delle domande
	await expect(presi(page)).toHaveCount(1, { timeout: 15_000 });
	await expect(inAttesa(page)).toHaveCount(0);
	await expect(presi(page).locator('.turno__domanda')).toHaveText(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
	await expect(page.locator('.annunci')).toContainText('Claude ha letto il tuo messaggio.');
	// un turno solo, una risposta sola, un esito solo
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(turni(page)).toHaveCount(1);
	await expect(page.locator('#turni .turno__esito .fatto')).toHaveCount(1);
});

test('il messaggio preso resta dov’è dopo il riavvio (la chat riaperta dall’archivio)', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'E metti il numero di telefono.');
	await expect(presi(page)).toHaveCount(1, { timeout: 15_000 });
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await page.reload();
	await expect(presi(page)).toHaveCount(1);
	await expect(presi(page).locator('.turno__domanda')).toHaveText('E metti il numero di telefono.');
	await expect(turni(page)).toHaveCount(1);
	// riaperta, non c'è né «letto subito» né un messaggio in attesa
	await expect(inAttesa(page)).toHaveCount(0);
});

test('«Ritira» dopo che la CLI ha già letto il messaggio: non si ritira, il messaggio resta nella chat come letto e NON torna nel campo, e sotto il campo una frase lo dice', async ({
	page
}) => {
	await apri(page, { ...CLAUDE, ritiroTardi: true });
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	await expect(inAttesa(page)).toHaveCount(1);
	await inAttesa(page).getByRole('button', { name: 'Ritira', exact: true }).click();
	// il messaggio è letto: sta nella risposta, una volta sola (e ancora una volta sola dopo che tutto si è assestato, e nel file della chat)
	await expect(presi(page)).toHaveCount(1);
	await page.waitForTimeout(1200);
	await expect(presi(page)).toHaveCount(1);
	const nelFile = await page.evaluate(() => {
		const a = JSON.parse(localStorage.getItem('finto.archivio') ?? '{"chats":{}}') as {
			chats: Record<string, { messages: { blocks: { kind: string; testo?: string }[] }[] }>;
		};
		return Object.values(a.chats).flatMap((c) =>
			c.messages.flatMap((m) => m.blocks.filter((b) => b.kind === 'preso').map((b) => b.testo))
		);
	});
	expect(nelFile, 'una sola copia anche nel file della chat').toEqual([
		'Già che ci sei, metti anche il numero di telefono in alto.'
	]);
	await expect(inAttesa(page)).toHaveCount(0);
	await expect(presi(page).locator('.turno__domanda')).toHaveText(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
	// non torna nel campo: chi ha premuto «Ritira» non lo manderebbe due volte
	await expect(campo(page)).toHaveValue('');
	// sotto il campo, una frase; e una sola frase al lettore di schermo
	await expect(page.locator('.campo__avviso[data-ritorno]')).toHaveText(
		'Claude ha già letto il tuo messaggio.'
	);
	await expect(page.locator('.annunci')).toContainText(
		'Claude ha già letto il tuo messaggio. Resta nella chat.'
	);
	await expect(page.locator('.annunci')).not.toContainText('Messaggio ritirato');
	await expect(page.locator('.annunci')).not.toContainText('Claude ha letto il tuo messaggio.');
	// il fuoco resta nel campo
	await expect(campo(page)).toBeFocused();
	// la frase se ne va da sola
	await expect(page.locator('.campo__avviso[data-ritorno]')).toHaveCount(0, { timeout: 12_000 });
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
});

test('«Ritira»: il testo torna nel campo con il fuoco e il cursore in fondo, la CLI lo toglie dalla fila, e l’AI non lo legge', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	await expect(inAttesa(page)).toHaveCount(1);
	await inAttesa(page).getByRole('button', { name: 'Ritira', exact: true }).click();
	await expect(inAttesa(page)).toHaveCount(0);
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
	await expect(campo(page)).toBeFocused();
	expect((await chiamate(page, 'agent_cancel_message')).length).toBe(1);
	// l'AI non lo ha letto: finisce il turno, nessun messaggio preso, nessun secondo turno
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(presi(page)).toHaveCount(0);
	await expect(turni(page)).toHaveCount(1);
	// ritirato non ha un avviso sotto il campo
	await expect(page.locator('.campo__avviso[data-ritorno]')).toBeHidden();
});

test('più messaggi in attesa: in ordine, i comandi dicono di quale messaggio sono; «Ritira» porta il testo prima di ciò che c’è già nel campo', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	await manda(page, 'E scrivi «chiuso ad agosto» sotto gli orari.');
	await expect(inAttesa(page)).toHaveCount(2);
	await expect(inAttesa(page).locator('.turno__domanda')).toHaveText([
		'Già che ci sei, metti anche il numero di telefono in alto.',
		'E scrivi «chiuso ad agosto» sotto gli orari.'
	]);
	// da due in su i comandi hanno un nome diverso per messaggio, e inizia con la parola che si vede (WCAG 2.5.3)
	await expect(page.getByRole('button', { name: 'Ritira «Già che ci sei, metti…»' })).toHaveCount(
		1
	);
	await expect(
		page.getByRole('button', { name: 'Ritira «E scrivi «chiuso ad agosto»…»' })
	).toHaveCount(1);
	await expect(
		page.getByRole('button', { name: 'Ferma e manda ora «Già che ci sei, metti…»' })
	).toHaveCount(1);
	// la persona ha già cominciato a scrivere altro: ciò che torna sta prima
	await campo(page).fill('Un’altra cosa ancora');
	await page.getByRole('button', { name: 'Ritira «Già che ci sei, metti…»' }).click();
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.\n\nUn’altra cosa ancora'
	);
});

test('«Ferma» con messaggi in attesa: ferma tutto, anche la fila, e li rimette nel campo in ordine, con l’avviso; niente parte da solo', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	await manda(page, 'E scrivi «chiuso ad agosto» sotto gli orari.');
	await expect(inAttesa(page)).toHaveCount(2);
	await page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 10_000 });
	await expect(inAttesa(page)).toHaveCount(0);
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.\n\nE scrivi «chiuso ad agosto» sotto gli orari.'
	);
	await expect(page.locator('.campo__avviso[data-ritorno]')).toHaveText(
		'Hai fermato Claude. I 2 messaggi in attesa sono tornati nel campo.'
	);
	await expect(campo(page)).toBeFocused();
	// la CLI ha avuto «Ferma» con la fila: nessun messaggio è partito da solo
	const fermi = await chiamate(page, 'agent_interrupt');
	expect(fermi).toHaveLength(1);
	expect(fermi[0]!.args).toMatchObject({ dropQueued: true });
	await page.waitForTimeout(1500);
	await expect(turni(page)).toHaveCount(1);
	expect(await chiamate(page, 'agent_start')).toHaveLength(1);
	// l'avviso resta finché non si scrive
	await campo(page).press('End');
	await campo(page).pressSequentially('!');
	await expect(page.locator('.campo__avviso[data-ritorno]')).toBeHidden();
});

test('«Ferma e manda ora»: il turno si chiude «Fermato», il messaggio scelto parte come turno nuovo, gli altri aspettano dentro, e il fuoco resta nel campo', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Cambio piano: fai tutto rosso.');
	await manda(page, 'E poi scrivi «chiuso ad agosto».');
	await expect(inAttesa(page)).toHaveCount(2);
	await page
		.getByRole('button', { name: 'Ferma e manda ora «Cambio piano: fai tutto rosso.»' })
		.click();
	// il fuoco non cade sulla pagina: è nel campo, subito e dopo
	await expect(campo(page)).toBeFocused();
	// il turno si chiude fermato, e il messaggio scelto è il turno nuovo
	await expect(turni(page)).toHaveCount(2, { timeout: 15_000 });
	await expect(turni(page).first().locator('.turno__esito')).toContainText(/^Fermato/);
	await expect(turni(page).last().locator(':scope > .turno__domanda')).toHaveText(
		'Cambio piano: fai tutto rosso.'
	);
	await expect(campo(page)).toBeFocused();
	// l'annuncio è uno: «Fermato dopo N secondi.» e che il messaggio parte; non anche ciò che resta dei file (#396, giudizio dell'app 1)
	await expect(page.locator('.annunci')).toContainText(
		/Fermato dopo \d+ second[io]\. Il tuo messaggio parte ora\./
	);
	await expect(page.locator('.annunci')).not.toContainText('resta così');
	// «Ferma e manda ora» su un messaggio che la CLI ha in fila è `interrupt` con `send_now` e il suo id: niente svuota la fila, niente si rimanda
	const fermi = await chiamate(page, 'agent_interrupt');
	expect(fermi[0]!.args).toMatchObject({ sendNow: expect.stringMatching(/^[0-9a-f-]{36}$/) });
	expect(fermi[0]!.args!.dropQueued).toBeFalsy();
	// l'altro aspetta il turno nuovo, dov'era: la CLI lo ha con lo stesso id di prima
	await expect(inAttesa(page)).toHaveCount(1);
	await expect(inAttesa(page).locator('.turno__domanda')).toHaveText(
		'E poi scrivi «chiuso ad agosto».'
	);
	const invii = await chiamate(page, 'agent_send');
	// ogni messaggio è andato alla CLI una volta sola, a metà turno e con il suo id: il messaggio scelto lo comincia la CLI (`started`), la chat non lo rimanda
	for (const testo of ['Cambio piano: fai tutto rosso.', 'E poi scrivi «chiuso ad agosto».'])
		expect(invii.filter((i) => i.args!.text === testo)).toHaveLength(1);
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
});

test('l’AI finisce senza altri passi: Claude comincia da sola il turno del messaggio, e la chat lo mostra come turno nuovo senza mandare niente', async ({
	page
}) => {
	await apri(page, { ...CLAUDE, ritmo: 900 });
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	// il passo con la scrittura è finito (il risultato dello strumento): all'AI restano solo le parole e la fine
	await expect(page.locator('#turni .passo__frase').last()).toContainText('index.html');
	await page.waitForTimeout(1000);
	await manda(page, 'Poi anche il numero di telefono.');
	await expect(inAttesa(page)).toHaveCount(1);
	// finito il turno la CLI lo comincia: due turni, ognuno col suo esito
	await expect(turni(page)).toHaveCount(2, { timeout: 20_000 });
	await expect(inAttesa(page)).toHaveCount(0);
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	await expect(page.locator('#turni .turno__esito .fatto')).toHaveCount(2);
	await expect(turni(page).last().locator('.turno__domanda')).toHaveText(
		'Poi anche il numero di telefono.'
	);
	// la chat non ha mandato niente da sé: un solo avvio, e il messaggio con il suo id
	expect(await chiamate(page, 'agent_start')).toHaveLength(1);
	const invii = await chiamate(page, 'agent_send');
	expect(invii).toHaveLength(1);
	expect(String(invii[0]!.args!.messageId)).toMatch(/^[0-9a-f-]{36}$/);
});

test('se Claude non dichiara la sua fila, il messaggio aspetta nella chat e parte alla fine del turno (la fila la tiene la chat)', async ({
	page
}) => {
	await apri(page, { ...CLAUDE, senzaCodaDiClaude: true });
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Poi anche il numero di telefono.');
	// in attesa fuori dal turno in corso: una richiesta nuova, che parte quando Claude ha finito
	const fila = page.locator('#turni > li.attesa--fila');
	await expect(fila).toHaveCount(1);
	await expect(fila.locator('.attesa__stato')).toContainText('Parte quando Claude ha finito');
	expect(await chiamate(page, 'agent_send')).toHaveLength(0);
	// finito il primo turno parte il suo, come messaggio normale
	await expect(turni(page)).toHaveCount(2, { timeout: 25_000 });
	await expect(fila).toHaveCount(0);
	const invii = await chiamate(page, 'agent_send');
	expect(invii).toHaveLength(1);
	expect(invii[0]!.args!.messageId).toBeNull();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
});

test('Antigravity (un messaggio per volta): aspetta la fine del lavoro, e «Ferma» lo rimette nel campo', async ({
	page
}) => {
	await apri(page, {
		cli: {
			antigravity: { installata: true, collegata: true },
			claude: { installata: false, collegata: false }
		},
		ritmo: 700
	});
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella
			.waitFor({ state: 'visible', timeout: 1500 })
			.then(() => true)
			.catch(() => false)
	)
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(
		page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true })
	).toBeVisible({ timeout: 15_000 });
	await expect(campo(page)).toHaveAttribute('placeholder', 'Parte quando Antigravity ha finito');
	await manda(page, 'Poi anche il numero di telefono.');
	const fila = page.locator('#turni > li.attesa--fila');
	await expect(fila).toHaveCount(1);
	await expect(fila.locator('.attesa__stato')).toContainText('Parte quando Antigravity ha finito');
	await page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(fila).toHaveCount(0);
	await expect(campo(page)).toHaveValue('Poi anche il numero di telefono.');
	await expect(turni(page)).toHaveCount(1);
});

test.describe('al telefono, col dito', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('il campo è aperto e «Ferma» c’è anche al telefono, e il messaggio in attesa si capisce', async ({
		page
	}) => {
		await apri(page);
		await manda(page, 'Fammi una pagina per il mio ristorante', true);
		await alLavoro(page);
		await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
		await expect(inAttesa(page)).toHaveCount(1);
		const ferma = page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true });
		await expect(ferma).toBeVisible();
		// i comandi del messaggio e «Ferma» sono bersagli da toccare, e niente esce dalla finestra
		for (const b of [
			ferma,
			inAttesa(page).getByRole('button', { name: 'Ritira' }),
			inAttesa(page).getByRole('button', { name: 'Ferma e manda ora' })
		]) {
			const r = (await b.boundingBox())!;
			expect(r.height, 'altezza di tocco').toBeGreaterThanOrEqual(43);
			expect(r.x).toBeGreaterThanOrEqual(0);
			expect(r.x + r.width).toBeLessThanOrEqual(390);
		}
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
			390
		);
	});
});

test('il limite d’uso con un messaggio in attesa: una scheda sola come senza attesa, il fuoco resta su «Continua con un’altra AI», il messaggio torna nel campo con la sua frase, e niente «Messaggio ritirato»', async ({
	page
}) => {
	await apri(page, { ...CLAUDE, ritmo: 2500, limiteDUso: true });
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await expect(page.locator('#turni .passo')).toBeVisible({ timeout: 15_000 });
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	await expect(inAttesa(page)).toHaveCount(1);
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
	await page.waitForTimeout(1500);
	// una scheda sola: quella del limite (nessun «Claude si è fermato per un errore»)
	await expect(page.locator('#turni .errore-scheda')).toHaveCount(1);
	await expect(page.locator('#turni .errore-scheda')).not.toContainText(
		'si è fermato per un errore'
	);
	// il fuoco non lo prende il campo: resta dove l'ha messo la scheda del limite
	const fuoco = await page.evaluate(
		() => document.activeElement?.textContent?.trim() ?? document.activeElement?.tagName
	);
	expect(fuoco).toBe('Continua con un’altra AI');
	// il messaggio torna nel campo, con le due frasi («Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.»)
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
	await expect(page.locator('.campo__avviso[data-ritorno]')).toHaveText(
		'Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
	// e al lettore di schermo una volta sola, senza il «ritirato» che nessuno ha chiesto
	await expect(page.locator('.annunci')).toContainText(
		'Un errore ha fermato Claude. Il messaggio in attesa è tornato nel campo.'
	);
	await expect(page.locator('.annunci')).not.toContainText('Messaggio ritirato');
	// la CLI non ha un turno che parte da sola dopo il limite
	await expect(turni(page)).toHaveCount(1);
});

test('lasciare la chat con un messaggio in attesa: resta della sua chat, e tornando è nel campo con la sua frase (la CLI si è fermata: niente lo può prendere)', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	await manda(page, 'E scrivi «chiuso ad agosto» sotto gli orari.');
	await expect(inAttesa(page)).toHaveCount(2);
	// «Nuova chat» dal menu del progetto: si lascia la chat mentre l'AI lavora
	await nomeProgetto(page).click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^Nuova chat/ })
		.click();
	await expect(page.getByRole('heading', { level: 1, name: 'Nuova chat' })).toBeVisible();
	// la chat nuova non ha niente dei messaggi dell'altra
	await expect(campo(page)).toHaveValue('');
	await expect(inAttesa(page)).toHaveCount(0);
	// si torna alla prima: la CLI si è fermata (lo dice l'esito), e i due messaggi sono nel campo, in ordine, con la frase di sempre
	await colonna(page);
	await rigaChat(page, 'Pagina per il mio ristorante').click();
	await expect(turni(page).first().locator('.turno__esito')).toContainText(/Fermato/);
	await expect(inAttesa(page)).toHaveCount(0);
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.\n\nE scrivi «chiuso ad agosto» sotto gli orari.'
	);
	await expect(page.locator('.campo__avviso[data-ritorno]')).toHaveText(
		'I 2 messaggi in attesa sono tornati nel campo.'
	);
	await expect(page.locator('.annunci')).toContainText(
		'I 2 messaggi in attesa sono tornati nel campo.'
	);
	// non partono da soli
	const invii = await chiamate(page, 'agent_send');
	expect(
		invii.filter((i) => /numero di telefono|chiuso ad agosto/.test(String(i.args!.text)))
	).toEqual(invii.filter((i) => i.args!.messageId));
});

test('«Ritira» e subito un’altra chat, prima che il campo si muova: il testo non si perde, è già nella bozza della sua chat (terzo giro, rilievo 9)', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	await expect(inAttesa(page)).toHaveCount(1);
	await inAttesa(page).getByRole('button', { name: 'Ritira', exact: true }).click();
	// il testo è tornato; il campo si muove dopo la dissolvenza della riga (`--t-rapido`): la persona cambia chat prima
	await page.waitForTimeout(30);
	await page.keyboard.press('Control+n');
	await expect(page.getByRole('heading', { level: 1, name: 'Nuova chat' })).toBeVisible();
	await colonna(page);
	await rigaChat(page, 'Pagina per il mio ristorante').click();
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
});

test('chiudere l’app con un messaggio in attesa: alla riapertura è nel campo della sua chat, con la sua frase', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	await expect(inAttesa(page)).toHaveCount(1);
	// il file della chat ha il messaggio (si scrive subito, ma dopo il lavoro che c'era in coda: chiudere un attimo prima lo perderebbe)
	await expect
		.poll(() =>
			page.evaluate(() => {
				const a = JSON.parse(localStorage.getItem('finto.archivio') ?? '{"chats":{}}') as {
					chats: Record<string, { attese?: { id: string; testo: string }[] }>;
				};
				return Object.values(a.chats).flatMap((c) => (c.attese ?? []).map((x) => x.testo));
			})
		)
		.toEqual(['Già che ci sei, metti anche il numero di telefono in alto.']);
	// la chiusura: la pagina si ricarica, e la CLI di prima non c'è più
	await page.reload();
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.',
		{
			timeout: 15_000
		}
	);
	await expect(page.locator('.campo__avviso[data-ritorno]')).toHaveText(
		'Il messaggio in attesa è tornato nel campo.'
	);
	await expect(inAttesa(page)).toHaveCount(0);
	// una volta sola: ricaricando di nuovo il campo è com'è, senza un secondo ritorno
	await campo(page).fill('');
	// la bozza che il testo è tornato a essere si salva subito (quarto giro): svuotarla si salva come ogni bozza, fra qualche istante, e solo dopo la chiusura è quella vuota
	await expect
		.poll(() =>
			page.evaluate(() => {
				const a = JSON.parse(localStorage.getItem('finto.archivio') ?? '{"bozze":{}}') as {
					bozze?: Record<string, string>;
				};
				return Object.values(a.bozze ?? {}).join('');
			})
		)
		.toBe('');
	await page.reload();
	await expect(campo(page)).toBeVisible();
	await expect(campo(page)).toHaveValue('');
	await expect(page.locator('.campo__avviso[data-ritorno]')).toHaveCount(0);
});

test('chiudere l’app con un messaggio in attesa e riaprirla dal terminale in una cartella: la frase aspetta la chat di prima, e la persona la legge quando la apre, non prima', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	await manda(page, 'Già che ci sei, metti anche il numero di telefono in alto.');
	await expect(inAttesa(page)).toHaveCount(1);
	await expect
		.poll(() =>
			page.evaluate(() => {
				const a = JSON.parse(localStorage.getItem('finto.archivio') ?? '{"chats":{}}') as {
					chats: Record<string, { attese?: { id: string; testo: string }[] }>;
				};
				return Object.values(a.chats).flatMap((c) => (c.attese ?? []).map((x) => x.testo));
			})
		)
		.toEqual(['Già che ci sei, metti anche il numero di telefono in alto.']);
	// la riapertura vera, come con `reasonance .` dal terminale dentro un progetto: la chat di prima è la corrente per un istante (la finestra non si vede ancora), poi arriva la
	// cartella chiesta e la finestra si apre su una chat nuova di quella cartella. La frase non può essere detta a una chat che nessuno ha visto
	await computer(page, {
		...CLAUDE,
		apertaDa: { cartella: '/home/prova/progetti/sito-del-ristorante' },
		daFuoriRitardoMs: 600
	});
	await page.reload();
	await expect(page.getByRole('heading', { level: 1, name: 'Nuova chat' })).toBeVisible({
		timeout: 15_000
	});
	await expect(campo(page)).toHaveValue('');
	// la persona apre la chat di prima: il messaggio è nel campo e la frase c'è, sotto e al lettore di schermo
	await colonna(page);
	await rigaChat(page, 'Pagina per il mio ristorante').click();
	await expect(campo(page)).toHaveValue(
		'Già che ci sei, metti anche il numero di telefono in alto.'
	);
	await expect(page.locator('.campo__avviso[data-ritorno]')).toHaveText(
		'Il messaggio in attesa è tornato nel campo.'
	);
	await expect(page.locator('.annunci')).toContainText(
		'Il messaggio in attesa è tornato nel campo.'
	);
	await expect(inAttesa(page)).toHaveCount(0);
	await expect(presi(page)).toHaveCount(0);
});

test.describe('al telefono col testo al 200% (360×640)', () => {
	test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

	test('a riposo la riga dei comandi del campo è una sola, come prima; con «Ferma» va a capo (Allega e Detta sopra, «Ferma» e «Invia» sotto) e a turno finito torna una', async ({
		page
	}) => {
		await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
		await apri(page);
		await expect(campo(page)).toBeVisible();
		await page.waitForTimeout(600);
		const comandi = () =>
			page.evaluate(() => {
				const righe = new Set<number>();
				const dentro: boolean[] = [];
				for (const b of document.querySelectorAll<HTMLElement>(
					'.campo__riga button:not([hidden])'
				)) {
					const r = b.getBoundingClientRect();
					if (!r.width) continue;
					righe.add(Math.round(r.top));
					dentro.push(r.left >= 0 && r.right <= innerWidth);
				}
				const c = document.querySelector('.campo')!.getBoundingClientRect();
				return { righe: righe.size, dentro: dentro.every(Boolean), altezzaCampo: c.height };
			});
		// a riposo (la casa) e dopo che il turno è partito ma «Ferma» non c'è ancora: una riga, nessun comando fuori dal campo
		const riposo = await comandi();
		mkdirSync(FOTO, { recursive: true });
		await page.screenshot({ path: resolve(FOTO, 'campo-riposo-360x640-200.png') });
		expect(riposo.righe, 'a riposo una riga di comandi').toBe(1);
		expect(riposo.dentro).toBe(true);
		await manda(page, 'Fammi una pagina per il mio ristorante', true);
		await alLavoro(page);
		const ferma = page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true });
		await expect(ferma).toBeVisible();
		const lavoro = await comandi();
		await page.screenshot({ path: resolve(FOTO, 'campo-lavoro-360x640-200.png') });
		expect(lavoro.righe, 'con «Ferma» la riga va a capo, ma non oltre due').toBe(2);
		expect(lavoro.dentro, 'nessun comando esce dal campo').toBe(true);
		const r = (await ferma.boundingBox())!;
		expect(r.width, '«Ferma» tiene la misura del tocco').toBeGreaterThanOrEqual(43);
		expect(r.height).toBeGreaterThanOrEqual(43);
		// finito il turno la riga torna quella di prima (e il campo l'altezza di prima)
		await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await expect(ferma).toHaveCount(0);
		const dopo = await comandi();
		expect(dopo.righe, 'finito il turno una riga sola').toBe(1);
		expect(dopo.altezzaCampo).toBeLessThan(lavoro.altezzaCampo);
	});
});

test('quinto giro, 1 · un messaggio scritto mentre parte il primo turno di una chat nuova (la cartella non è ancora pronta) resta della chat, e la chat va avanti: lo legge la CLI, non resta fermo', async ({
	page
}) => {
	await apri(page, { ...CLAUDE, progettoInRitardoMs: 2500 });
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	// il turno ha già «Ferma» nel campo, ma il processo non c'è ancora: la cartella si sta preparando
	await expect(
		page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true })
	).toBeVisible();
	expect(await chiamate(page, 'agent_start')).toHaveLength(0);
	await manda(page, 'E metti il numero di telefono in alto.');
	await expect(inAttesa(page)).toHaveCount(1);
	// niente fila di una CLI che non c'è: il messaggio aspetta nella chat, e quando il processo c'è e dice che cosa sa fare (`system/init`) gli viene dato
	await expect
		.poll(async () => (await chiamate(page, 'agent_start')).length, { timeout: 15_000 })
		.toBe(1);
	await expect
		.poll(async () => (await chiamate(page, 'agent_send')).length, { timeout: 15_000 })
		.toBe(1);
	await alLavoro(page);
	// la CLI lo legge (il computer finto legge la fila al passo dopo) e il turno finisce: la chat non resta con un messaggio in attesa per sempre
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 40_000 });
	await expect(inAttesa(page)).toHaveCount(0);
	await expect(page.getByText('E metti il numero di telefono in alto.').first()).toBeVisible();
	await expect(campo(page)).toHaveValue('');
});

test('sesto giro, 4 · Claude lavora, si sceglie un’altra AI e si scrive: il messaggio non va nella fila di Claude, resta nella chat «Parte quando Claude ha finito», e a fine turno parte con l’AI scelta', async ({
	page
}) => {
	await apri(page, {
		cli: {
			claude: { installata: true, collegata: true },
			antigravity: { installata: true, collegata: true }
		},
		ritmo: 1500
	});
	await manda(page, 'Fammi una pagina per il mio ristorante', true);
	await alLavoro(page);
	// la persona sceglie un'altra AI dal menu mentre Claude lavora: vale dalla richiesta dopo
	await page.locator('.conversazione__dove .testata__scelta').nth(1).click();
	await page.locator('#menu-ai [data-ai="cli:antigravity"]').click();
	await expect(page.locator('#menu-ai')).toBeHidden();
	await manda(page, 'Continua tu, per favore.');
	const attesa = inAttesa(page);
	await expect(attesa).toHaveCount(1);
	// non è nella fila di Claude (che direbbe «lo legge appena finisce il passo»): lo tiene la chat
	await expect(attesa.locator('.attesa__stato')).toContainText(
		'in attesa Parte quando Claude ha finito'
	);
	await expect(attesa.locator('.attesa__stato')).not.toContainText('appena finisce il passo');
	await expect(page.locator('.annunci')).toContainText('In attesa. Parte quando Claude ha finito.');
	await expect(campo(page)).toHaveAttribute('placeholder', 'Parte quando Claude ha finito');
	expect(await chiamate(page, 'agent_send'), 'nessun messaggio nella fila di Claude').toHaveLength(
		0
	);
	// il turno di Claude finisce: il messaggio parte come turno suo, con l'altra AI
	await expect
		.poll(async () => (await chiamate(page, 'agent_start')).length, { timeout: 40_000 })
		.toBe(2);
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 60_000 });
	await expect(inAttesa(page)).toHaveCount(0);
	await expect(turni(page)).toHaveCount(2);
	await expect(page.locator('[data-cambio-ai] .evento-riga__chi b')).toHaveText('Antigravity');
});
