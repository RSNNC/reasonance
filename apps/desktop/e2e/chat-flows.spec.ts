import { test, expect } from '@playwright/test';
import { azioneChat, campo, colonna, invia, log, nomeProgetto, rigaChat } from './aiuti';

// Flussi utente realistici sulla chat (MockAdapter nel browser): si clicca e si scrive come una persona e si guarda il
// risultato nell'app.

const domande = (page: import('@playwright/test').Page) => log(page).locator('.turno__domanda');
const risposte = (page: import('@playwright/test').Page) =>
	log(page).locator('li.turno:has(.turno__esito)');

test('domanda: «Invia» è spento a campo vuoto e si accende con del testo', async ({ page }) => {
	await page.goto('/');
	const invio = page.getByRole('button', { name: 'Invia' });
	await expect(invio).toBeDisabled();
	await campo(page).fill('ciao');
	await expect(invio).toBeEnabled();
	await campo(page).fill('   ');
	await expect(invio).toBeDisabled();
});

test('chat: più turni nella stessa conversazione', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'Primo messaggio');
	await invia(page, 'Secondo messaggio');

	await expect(domande(page).getByText('Primo messaggio', { exact: true })).toBeVisible();
	await expect(domande(page).getByText('Secondo messaggio', { exact: true })).toBeVisible();
	await expect(domande(page)).toHaveCount(2);
	await expect(risposte(page)).toHaveCount(2);
	// «Rifai» c'è solo sull'ultima risposta
	await expect(page.getByRole('button', { name: /^Rifai/ })).toHaveCount(1);
});

test('risposta: «Copia» copia il testo negli appunti e dice «Copiata»', async ({
	page,
	context
}) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.goto('/');
	await invia(page, 'Copiami la risposta');
	// i comandi della risposta stanno nel margine del turno, in vista al passaggio
	await log(page).locator('li.turno').last().hover();
	await page.getByRole('button', { name: 'Copia la risposta' }).click();
	await expect(page.getByRole('button', { name: 'Copiata' })).toBeVisible();
	const appunti = await page.evaluate(() => navigator.clipboard.readText());
	expect(appunti).toContain('Procedo in piccoli passi');
	expect(appunti).toContain('Ho letto il file');
});

test('dettagli tecnici: in chat le azioni con lo strumento, il grezzo di ogni azione nella storia (#377)', async ({
	page
}) => {
	// un'opzione rimasta salvata da prima della #377 non riporta il grezzo in chat
	await page.addInitScript(() => localStorage.setItem('reasonance-tool-details', 'true'));
	await page.goto('/');
	await invia(page, 'Mostrami un tool');
	const risposta = log(page).locator('li.turno').last();
	await risposta.getByRole('button', { name: 'Che cosa ha fatto' }).click();
	const dettaglio = risposta.locator('.dettaglio');
	await expect(dettaglio.getByText('Dettagli')).toHaveCount(0);
	await expect(dettaglio.locator('pre')).toHaveCount(0);

	await risposta.getByRole('button', { name: 'Tutte le azioni nella storia' }).click();
	const attivita = page.getByRole('region', { name: 'Il risultato' });
	// «Dettagli» dell'azione: il ragionamento mandato prima di lei, i dati esatti e il risultato (percorso-v1.4, P10)
	const azione = attivita.locator('.storia__azioni > li').filter({ hasText: 'README.md' }).first();
	await azione.getByRole('button', { name: 'Dettagli' }).click();
	await expect(azione.getByText('spesso è solo un riassunto')).toBeVisible();
	await expect(azione.locator('pre').first()).toContainText('README.md');
});

test('mentre l’esito arriva, il fuoco che ne esce non cambia il disegno: «Tutte le azioni nella storia» va al primo clic (#438)', async ({
	page
}) => {
	// L'esito arriva (`data-arriva`) e i suoi comandi, sotto di lui finché sale, si tagliano. Il taglio si toglieva col fuoco dentro
	// l'esito e tornava appena il fuoco ne usciva: premuto «Tutte le azioni nella storia» dopo «Che cosa ha fatto», la conversazione
	// perdeva l'altezza dei comandi fra la pressione e il rilascio, il comando scendeva di 15 px e il clic finiva sulla lista (1 volta su
	// 10 nel giro, chat-flows:50). Qui l'arrivo dura quanto serve perché il clic ci cada dentro sempre.
	await page.addInitScript(() => {
		const anima = Element.prototype.animate;
		Element.prototype.animate = function (k, o) {
			if (this.classList.contains('turno__esito') && typeof o === 'object')
				o = { ...o, duration: 60_000 };
			return anima.call(this, k, o);
		};
	});
	await page.goto('/');
	await invia(page, 'Mostrami un tool');
	const risposta = log(page).locator('li.turno').last();
	const esito = risposta.locator('.turno__esito');
	await risposta.getByRole('button', { name: 'Che cosa ha fatto' }).click();
	await expect(esito).toHaveAttribute('data-arriva', '');
	const disegno = () =>
		esito.evaluate((e) => {
			const turni = e.closest('.conversazione__turni');
			return `${getComputedStyle(e).overflow} ${turni?.scrollHeight} ${turni?.scrollTop}`;
		});
	const conIlFuocoDentro = await disegno();
	// il fuoco esce dall'esito come alla pressione del clic: il disegno resta quello di prima
	await risposta.getByRole('button', { name: 'Tutte le azioni nella storia' }).focus();
	expect(await disegno()).toBe(conIlFuocoDentro);
	await expect(esito).toHaveAttribute('data-arriva', '');
	await risposta.getByRole('button', { name: 'Tutte le azioni nella storia' }).click();
	await expect(
		page.getByRole('region', { name: 'Il risultato' }).getByRole('tab', { name: 'La storia' })
	).toHaveAttribute('aria-selected', 'true');
});

test('«Rifai» manda di nuovo la stessa domanda, come turno nuovo', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'Fammi un saluto');
	await log(page).locator('li.turno').last().hover();
	await page.getByRole('button', { name: /^Rifai/ }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(domande(page)).toHaveCount(2);
	await expect(domande(page).nth(1)).toHaveText(/Fammi un saluto/);
	await expect(risposte(page)).toHaveCount(2);
});

test('chat: nuova chat, cambio e ripristino della trascrizione', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'Domanda sui landmark');

	// Nuova chat (dal menu del progetto) → si torna alla casa, senza conversazione
	await nomeProgetto(page).click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^Nuova chat/ })
		.click();
	await expect(page.getByRole('heading', { level: 1, name: 'Nuova chat' })).toBeVisible();
	await expect(domande(page)).toHaveCount(0);

	await invia(page, 'Domanda sul deploy');

	// «Progetti e chat» mostra entrambe le chat, con il titolo dal primo messaggio
	await colonna(page);
	await expect(rigaChat(page, 'Domanda sui landmark')).toBeVisible();
	await expect(rigaChat(page, 'Domanda sul deploy')).toBeVisible();

	// torno alla prima: la sua trascrizione torna, quella dell'altra sparisce
	await rigaChat(page, 'Domanda sui landmark').click();
	await expect(domande(page).getByText('Domanda sui landmark', { exact: true })).toBeVisible();
	await expect(domande(page).getByText('Domanda sul deploy', { exact: true })).toHaveCount(0);
});

test('Progetti e chat: elimina una chat con la conferma; le altre restano', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'Prima chat');
	await page.keyboard.press('Control+n');
	await invia(page, 'Seconda chat');

	await colonna(page);
	const prima = rigaChat(page, 'Prima chat');
	await expect(prima).toBeVisible();

	// il menu «…» della chat: Elimina apre la conferma (finestra modale)
	await azioneChat(page, 'Prima chat', 'Elimina');
	const conferma = page.getByRole('dialog', { name: /Elimina «Prima chat»/ });
	await expect(conferma).toBeVisible();
	await expect(conferma).toContainText('La conversazione sparisce da Reasonance.');

	await conferma.getByRole('button', { name: 'Elimina la chat' }).click();
	await expect(prima).toHaveCount(0);
	await expect(rigaChat(page, 'Seconda chat')).toBeVisible();
});

test('Progetti e chat: «Annulla» nella conferma non elimina la chat', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'Chat da tenere');
	await colonna(page);
	await azioneChat(page, 'Chat da tenere', 'Elimina');
	await page.getByRole('button', { name: 'Annulla' }).click();
	await expect(page.getByRole('dialog', { name: /Elimina «Chat da tenere»/ })).toBeHidden();
	await expect(rigaChat(page, 'Chat da tenere')).toBeVisible();
});

test('Progetti e chat: rinomina una chat dal suo menu (Invio conferma, Esc annulla)', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'Titolo da cambiare');
	await colonna(page);
	await azioneChat(page, 'Titolo da cambiare', 'Rinomina');
	const nome = page.getByRole('textbox', { name: 'Nuovo nome della chat' });
	await expect(nome).toBeFocused();
	await nome.fill('Titolo nuovo');
	await nome.press('Enter');
	await expect(rigaChat(page, 'Titolo nuovo')).toBeVisible();

	// di nuovo dal menu; Esc chiude la rinomina senza cambiare niente
	await azioneChat(page, 'Titolo nuovo', 'Rinomina');
	await page.getByRole('textbox', { name: 'Nuovo nome della chat' }).fill('Non lo voglio');
	await page.getByRole('textbox', { name: 'Nuovo nome della chat' }).press('Escape');
	await expect(rigaChat(page, 'Titolo nuovo')).toBeVisible();
	await expect(rigaChat(page, 'Non lo voglio')).toHaveCount(0);
});

test('Progetti e chat: la ricerca filtra le chat per titolo e per testo', async ({ page }) => {
	await page.goto('/');
	await invia(page, 'Le ricette di stagione');
	await page.keyboard.press('Control+n');
	await invia(page, 'Il negozio di bici');
	await colonna(page);
	await page.getByRole('searchbox').fill('ricette');
	await expect(rigaChat(page, 'Le ricette di stagione')).toBeVisible();
	await expect(rigaChat(page, 'Il negozio di bici')).toHaveCount(0);
	// anche dentro le risposte: il MockAdapter scrive «Ho letto il file»
	await page.getByRole('searchbox').fill('ho letto il file');
	await expect(rigaChat(page, 'Le ricette di stagione')).toBeVisible();
	await expect(rigaChat(page, 'Il negozio di bici')).toBeVisible();
	await page.getByRole('searchbox').fill('niente di simile');
	await expect(page.getByText('Nessuna chat con queste parole.')).toBeVisible();
});

test('chat: il titolo in «Progetti e chat» viene dal primo messaggio e resta dopo un reload', async ({
	page
}) => {
	await page.goto('/');
	await invia(page, 'La mia domanda persistente');
	await colonna(page);
	await expect(rigaChat(page, 'La mia domanda persistente')).toBeVisible();
	await page.reload();
	await colonna(page);
	await expect(rigaChat(page, 'La mia domanda persistente')).toBeVisible();
});
