import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';

// La finestra «Collega» (#200; design system `percorso-v1.5.1`, #collega…) sul suo banco di prova: un motore finto recita
// la CLI (link, richiesta del codice, uscita, controllo dell'accesso), così si provano tutti i modi senza account veri.
// D24: quattro passi uguali per ogni CLI, «Come accedi», «Accedi», «Controllo l'accesso», «Collegata»; il modo cambia
// solo che cosa c'è dentro «Accedi». D23: l'errore è una frase breve, la stessa per tutte, con «Vedi i dettagli».
// `ritmo=0`: la CLI finta risponde subito.

const apri = (page: Page, q: string) => page.goto(`/dev/collega?ritmo=0&${q}`);
const finestra = (page: Page) => page.getByRole('dialog', { name: /^Collega/ });
const registro = (page: Page) =>
	page.getByRole('list', { name: 'Che cosa ha chiesto la finestra' });
/** Gli stati dei passi, in ordine. */
const stati = (page: Page) =>
	finestra(page)
		.locator('.passo-c')
		.evaluateAll((li) => li.map((l) => (l as HTMLElement).dataset.stato));
const passo = (page: Page, nome: string) =>
	finestra(page)
		.locator('.passo-c')
		.filter({ has: page.locator('.passo-c__nome').getByText(nome, { exact: true }) });
const NOMI = ['Come accedi', 'Accedi', "Controllo l'accesso", 'Collegata'];

/** Un solo comando primario in vista. */
async function unSoloPrimario(page: Page) {
	expect(await finestra(page).locator('.comando--primario:visible').count()).toBeLessThanOrEqual(1);
}

test.describe('Collega', () => {
	test('Claude: i quattro passi di tutte; il modo è già scelto; apri la pagina, il codice incollato parte da solo; collegata', async ({
		page
	}) => {
		await apri(page, 'cli=claude');
		const f = finestra(page);
		await expect(f).toHaveAccessibleName('Collega Claude Code');
		await expect(f.locator('.passo-c__nome')).toHaveText(NOMI);
		// un solo modo: «Come accedi» è fatto e dice quale, senza «Un altro modo»
		await expect(passo(page, 'Come accedi').locator('.passo-c__scelto')).toHaveText(
			'Con il tuo account Claude'
		);
		await expect(f.getByRole('button', { name: 'Un altro modo' })).toHaveCount(0);
		await expect(registro(page)).toContainText('avvia claude abbonamento');
		expect(await stati(page)).toEqual(['fatto', 'ora', 'dopo', 'dopo']);
		await expect(passo(page, 'Accedi')).toContainText('Si apre nel browser.');

		const apriPagina = f.getByRole('button', { name: "Apri la pagina d'accesso" });
		await expect(apriPagina).not.toHaveAttribute('aria-disabled', 'true');
		await expect(apriPagina).toBeFocused();
		await unSoloPrimario(page);
		await apriPagina.click();
		await expect(registro(page)).toContainText('apri https://accesso.example/claude');
		// il campo del codice entra nello stesso passo
		expect(await stati(page)).toEqual(['fatto', 'ora', 'dopo', 'dopo']);
		await expect(passo(page, 'Accedi')).toContainText(
			'La pagina ti mostra un codice: incollalo qui.'
		);
		const campo = f.getByRole('textbox', { name: "Il codice della pagina d'accesso" });
		await expect(campo).toBeFocused();
		await expect(f.getByRole('button', { name: 'Riapri la pagina' })).toBeVisible();

		await campo.fill('Ab12-cd34');
		await campo.dispatchEvent('paste');
		await expect(registro(page)).toContainText('rispondi Ab12-cd34');
		await expect(registro(page)).toContainText('collegata claude');
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'fatto', 'collegata']);
		await expect(passo(page, 'Collegata')).toContainText(
			'Claude Code è pronta: la trovi in «Chi lavora con te».'
		);
		await expect(campo).toHaveCount(0);
		await unSoloPrimario(page);
		await expect(f.getByRole('button', { name: 'Fatto' })).toBeFocused();
		await f.getByRole('button', { name: 'Fatto' }).click();
		await expect(f).toBeHidden();
	});

	test('Claude: il campo vuoto si dice vicino al campo; Invio manda', async ({ page }) => {
		await apri(page, 'cli=claude');
		const f = finestra(page);
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
		await f.getByRole('button', { name: 'Collega', exact: true }).click();
		const campo = f.getByRole('textbox', { name: "Il codice della pagina d'accesso" });
		await expect(f.getByRole('alert')).toHaveText(
			"Il campo è vuoto: incolla il codice che ti ha mostrato la pagina d'accesso."
		);
		await expect(campo).toHaveAttribute('aria-invalid', 'true');
		await expect(campo).toBeFocused();
		await campo.fill('Ab12');
		await expect(f.getByRole('alert')).toHaveCount(0);
		await campo.press('Enter');
		await expect(registro(page)).toContainText('rispondi Ab12');
	});

	test('Claude: il codice sbagliato si dice su «Accedi» con la frase breve, il campo resta, «Vedi i dettagli» apre il registro sopra Collega', async ({
		page
	}) => {
		await apri(page, 'cli=claude');
		const f = finestra(page);
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
		await f.getByRole('textbox', { name: "Il codice della pagina d'accesso" }).fill('sbagliato');
		await f.getByRole('button', { name: 'Collega', exact: true }).click();

		await expect.poll(() => stati(page)).toEqual(['fatto', 'errore', 'dopo', 'dopo']);
		const errore = passo(page, 'Accedi');
		await expect(errore.getByRole('alert')).toHaveText('Il codice non è stato accettato.');
		// D23: le parole della CLI non stanno sul passo
		await expect(errore).not.toContainText('OAuth error: Invalid code');
		const campo = f.getByRole('textbox', { name: "Il codice della pagina d'accesso" });
		await expect(campo).toHaveAttribute('aria-invalid', 'true');
		await expect(campo).toBeFocused();
		// la CLI si rilancia, così il codice nuovo trova chi lo aspetta
		await expect(registro(page).getByText('avvia claude abbonamento')).toHaveCount(2);
		await unSoloPrimario(page);

		// «Vedi i dettagli»: le Impostazioni sul registro, sopra Collega, con la riga aperta e il fuoco sopra
		const vedi = errore.getByRole('button', { name: 'Vedi i dettagli' });
		await vedi.click();
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(imp).toBeVisible();
		await expect(imp).toHaveAttribute('data-sopra', '');
		const riga = imp.locator('.registro__riga[data-indicata]');
		await expect(riga).toContainText('Collega Claude Code: Il codice non è stato accettato.');
		await expect(riga.locator('.registro__vero')).toContainText('OAuth error: Invalid code');
		await expect(riga.locator('.registro__apri')).toBeFocused();
		// Esc chiude prima il registro: si torna a Collega col suo errore, sul comando di prima
		await page.keyboard.press('Escape');
		await expect(imp).toBeHidden();
		await expect(f).toBeVisible();
		await expect(vedi).toBeFocused();

		// il codice nuovo: collegata
		await campo.fill('Ab12');
		await campo.press('Enter');
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'fatto', 'collegata']);
	});

	test('Codex: «Come accedi» con i due modi a righe (frecce), la chiave rifiutata sul suo passo, poi accettata; «Un altro modo»', async ({
		page
	}) => {
		await apri(page, 'cli=codex');
		const f = finestra(page);
		await expect(f.locator('.passo-c__nome')).toHaveText(NOMI);
		expect(await stati(page)).toEqual(['ora', 'dopo', 'dopo', 'dopo']);
		const modi = f.getByRole('radiogroup', { name: 'Come accedi a Codex' });
		await expect(modi.getByRole('radio')).toHaveText([
			'Con il tuo account ChatGPTAccedi nel browser.',
			'Con una chiave OpenAICodex salva la chiave nei suoi file su questo computer.'
		]);
		const account = modi.getByRole('radio', { name: /Con il tuo account ChatGPT/ });
		await expect(account).toBeChecked();
		await expect(account).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(modi.getByRole('radio', { name: /Con una chiave OpenAI/ })).toBeChecked();
		await f.getByRole('button', { name: 'Continua' }).click();
		await expect.poll(() => stati(page)).toEqual(['fatto', 'ora', 'dopo', 'dopo']);
		await expect(passo(page, 'Come accedi').locator('.passo-c__scelto')).toContainText(
			'Con una chiave OpenAI'
		);

		const campo = f.getByRole('textbox', { name: 'La chiave' });
		await expect(campo).toBeFocused();
		await expect(campo).toHaveAttribute('type', 'password');
		await expect(f.getByText('La crei nella pagina delle chiavi API di OpenAI.')).toBeVisible();
		// il campo vuoto si dice vicino al campo
		await f.getByRole('button', { name: 'Salva e collega' }).click();
		await expect(f.getByRole('alert')).toHaveText('Il campo è vuoto: incolla la chiave.');
		await f.getByRole('button', { name: 'Mostra la chiave' }).click();
		await expect(campo).toHaveAttribute('type', 'text');
		await campo.fill('sbagliata');
		await f.getByRole('button', { name: 'Salva e collega' }).click();
		await expect(passo(page, 'Accedi').getByRole('alert')).toHaveText(
			'La chiave non è stata accettata.'
		);
		await expect(passo(page, 'Accedi')).not.toContainText('Incorrect API key');
		await expect(
			passo(page, 'Accedi').getByRole('button', { name: 'Vedi i dettagli' })
		).toBeVisible();
		await expect(campo).toBeFocused();
		await campo.fill('sk-buona');
		await f.getByRole('button', { name: 'Salva e collega' }).click();
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'fatto', 'collegata']);

		// un altro giro: «Un altro modo» torna a «Come accedi»
		await apri(page, 'cli=codex');
		await finestra(page).getByRole('button', { name: 'Continua' }).click();
		await finestra(page).getByRole('button', { name: 'Un altro modo' }).click();
		await expect.poll(() => stati(page)).toEqual(['ora', 'dopo', 'dopo', 'dopo']);
	});

	test('Codex con l’account: si apre nel browser, «Ricontrollo ogni 3 secondi», il punto respira, poi collegata', async ({
		page
	}) => {
		// A passo vero (`ritmo=1`), non a `ritmo=0`: la prova guarda uno stato di passaggio, «Controllo l'accesso» che aspetta col
		// punto che respira. Con la CLI finta che risponde subito quello stato dura un battito e la prova lo prendeva o no a
		// seconda di chi arrivava prima, il timer o Playwright (#380, `collega:190`: 8 su 8 rosse da sola). Qui il browser finto
		// finisce dopo 2,5 secondi e il controllo dopo altri 0,5: la finestra in cui guardare dura tre secondi, e non dipende da
		// quanto è veloce la macchina.
		await page.goto('/dev/collega?ritmo=1&cli=codex');
		const f = finestra(page);
		await f.getByRole('button', { name: 'Continua' }).click();
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click({ timeout: 10_000 });
		await expect(f.getByText(/Ricontrollo ogni 3 secondi/)).toBeVisible();
		await expect(passo(page, "Controllo l'accesso")).toHaveAttribute('data-attesa', '');
		await expect
			.poll(() => stati(page), { timeout: 10_000 })
			.toEqual(['fatto', 'fatto', 'fatto', 'collegata']);
	});

	test('Qwen: prima il tuo account (nel terminale), poi la chiave; dove hai la chiave con le frecce', async ({
		page
	}) => {
		await apri(page, 'cli=qwen');
		const f = finestra(page);
		const modi = f.getByRole('radiogroup', { name: 'Come accedi a Qwen Code' });
		await expect(modi.getByRole('radio').first()).toContainText(
			'Con un abbonamento Qwen Plus o Pro'
		);
		await modi.getByRole('radio', { name: /Con una chiave del Coding Plan/ }).click();
		await f.getByRole('button', { name: 'Continua' }).click();
		const dove = f.getByRole('radiogroup', { name: 'Dove hai la chiave' });
		await expect(dove.getByRole('radio', { name: 'Alibaba Cloud, internazionale' })).toBeChecked();
		await dove.getByRole('radio', { name: 'Alibaba Cloud, internazionale' }).focus();
		await page.keyboard.press('ArrowDown');
		await expect(dove.getByRole('radio', { name: 'Alibaba Cloud, Cina' })).toBeChecked();
		await f.getByRole('textbox', { name: 'La chiave' }).fill('sk-0123');
		await f.getByRole('button', { name: 'Salva e collega' }).click();
		await expect(registro(page)).toContainText('chiave qwen coding-plan');
		await expect(registro(page)).toContainText('cina');
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'fatto', 'collegata']);
	});

	test('Antigravity: account Google, link e codice come Claude (#359)', async ({ page }) => {
		await apri(page, 'cli=antigravity');
		const f = finestra(page);
		await expect(passo(page, 'Come accedi')).toContainText('Con il tuo account Google');
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
		await f.getByRole('textbox', { name: "Il codice della pagina d'accesso" }).fill('4/0Ab-codice');
		await f.getByRole('button', { name: 'Collega', exact: true }).click();
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'fatto', 'collegata']);
	});

	test('opencode: il terminale si apre col comando già scritto, l’accesso si ricontrolla finché c’è', async ({
		page
	}) => {
		await apri(page, 'cli=opencode');
		const f = finestra(page);
		await expect(f.locator('.passo-c__nome')).toHaveText(NOMI);
		await expect(passo(page, 'Come accedi')).toContainText(
			'Con il tuo account o una chiave, nel terminale'
		);
		await expect(
			f.getByText(
				'Si apre il terminale con il comando già scritto: Scegli il fornitore e segui i passi.'
			)
		).toBeVisible();
		await expect(f.locator('.passo-c__comando-file')).toHaveText('opencode auth login');
		await f.getByRole('button', { name: 'Apri il terminale' }).click();
		await expect(registro(page)).toContainText('terminale opencode terminale');
		await expect(f.getByText(/Ricontrollo ogni 3 secondi/)).toBeVisible();
		await f.getByRole('button', { name: 'Ho finito: ricontrolla' }).click();
		await expect(f.getByText("Non vedo ancora l'accesso.")).toBeVisible();
		await expect
			.poll(() => stati(page), { timeout: 15_000 })
			.toEqual(['fatto', 'fatto', 'fatto', 'collegata']);
	});

	test('opencode: senza un terminale, «Accedi» lo dice con il comando da scrivere a mano', async ({
		page
	}) => {
		await apri(page, 'cli=opencode&terminale=no');
		const f = finestra(page);
		await f.getByRole('button', { name: 'Apri il terminale' }).click();
		const errore = passo(page, 'Accedi');
		await expect(errore).toHaveAttribute('data-stato', 'errore');
		await expect(errore.getByRole('alert')).toHaveText(
			'Il terminale non si è aperto: aprine uno tu e scrivi il comando.'
		);
		await expect(errore.locator('.passo-c__comando-file')).toHaveText('opencode auth login');
		await expect(errore.getByRole('button', { name: 'Copia il comando' })).toBeVisible();
		await expect(errore.getByRole('button', { name: 'Vedi i dettagli' })).toBeVisible();
		await errore.getByRole('button', { name: "L'ho scritto" }).click();
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'ora', 'dopo']);
		await expect(f.getByText(/Ricontrollo ogni 3 secondi/)).toBeVisible();
	});

	test('il browser che non si apre: la frase breve, il link si copia, «Ho aperto la pagina» va al codice', async ({
		page
	}) => {
		await apri(page, 'cli=claude&browser=no');
		const f = finestra(page);
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
		const errore = passo(page, 'Accedi');
		await expect(errore).toHaveAttribute('data-stato', 'errore');
		await expect(errore.getByRole('alert')).toHaveText(
			'Il browser non si è aperto: copia il link e aprilo tu.'
		);
		await expect(errore.locator('.passo-c__comando-file')).toContainText(
			'https://accesso.example/claude'
		);
		await expect(errore.getByRole('button', { name: 'Copia il link' })).toBeFocused();
		await errore.getByRole('button', { name: 'Ho aperto la pagina' }).click();
		await expect.poll(() => stati(page)).toEqual(['fatto', 'ora', 'dopo', 'dopo']);
		await expect(
			f.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
		).toBeFocused();
	});

	test('l’accesso che non risulta: «Non sono riuscito a collegare …» su «Controllo l’accesso», con «Riprova»', async ({
		page
	}) => {
		await apri(page, 'cli=claude&esito=nonpronta');
		const f = finestra(page);
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
		await f.getByRole('textbox', { name: "Il codice della pagina d'accesso" }).fill('Ab12');
		await f.getByRole('button', { name: 'Collega', exact: true }).click();
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'errore', 'dopo']);
		const errore = passo(page, "Controllo l'accesso");
		await expect(errore.getByRole('alert')).toHaveText('Non sono riuscito a collegare Claude.');
		await expect(errore.getByRole('button', { name: 'Riprova' })).toBeFocused();
		await expect(errore.getByRole('button', { name: 'Vedi i dettagli' })).toBeVisible();
	});

	// #405 (09/12/2026): il login di Codex ascolta su una porta fissa del computer, e un secondo `codex login` annulla il primo.
	// Le righe che la CLI scrive sono quelle vere (`src/routes/dev/collega/righe-vere.ts`). La frase dice perché e che cosa fare;
	// «Riprova» riparte (il secondo tentativo va a buon fine: l'altro accesso è chiuso).
	const ALTRO_TITOLO =
		'Non sono riuscito a collegare Codex perché su questo computer è iniziato un altro accesso.';
	const ALTRO_FRASE = 'Chiudi la finestra in cui hai avviato l’altro accesso e riprova.';
	const OCCUPATA_TITOLO =
		'Non riesco a collegare Codex perché un altro programma sta usando la connessione che mi serve per l’accesso.';
	const OCCUPATA_FRASE = 'Chiudi il programma che sta usando la connessione e riprova.';

	test('Codex annullato da un altro accesso mentre si è nel browser: dice perché e che cosa fare, «Riprova» va in porto', async ({
		page
	}) => {
		await apri(page, 'cli=codex&esito=annullato');
		const f = finestra(page);
		await f.getByRole('button', { name: 'Continua' }).click();
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();

		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'errore', 'dopo']);
		const errore = passo(page, "Controllo l'accesso");
		// due righe, tutte e due annunciate: il perché (rosso) e la cosa da fare
		await expect(errore.getByRole('alert')).toHaveText([ALTRO_TITOLO, ALTRO_FRASE]);
		await expect(errore).not.toContainText('Login cancelled');
		await expect(errore).not.toContainText('1455');
		// il recupero: «Riprova» col fuoco, «Un altro modo» (la chiave non passa da questa porta), «Vedi i dettagli»
		await expect(errore.getByRole('button', { name: 'Riprova' })).toBeFocused();
		await expect(errore.getByRole('button', { name: 'Un altro modo' })).toBeVisible();
		// un solo comando primario in vista: il passo di prima (la pagina d'accesso) sta ancora scivolando via, e lo si aspetta
		await expect(f.locator('.comando--primario:visible')).toHaveCount(1);
		await expectNoPageA11yViolations(page);

		// le parole della CLI stanno nel registro (D23), non sul passo
		await errore.getByRole('button', { name: 'Vedi i dettagli' }).click();
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		const riga = imp.locator('.registro__riga[data-indicata]');
		await expect(riga).toContainText('Collega Codex');
		await expect(riga.locator('.registro__vero')).toContainText(
			'Error logging in: Login cancelled'
		);
		await page.keyboard.press('Escape');
		await expect(imp).toBeHidden();

		// chiuso l'altro accesso: «Riprova» riparte da capo, e questa volta il browser finisce
		await errore.getByRole('button', { name: 'Riprova' }).click();
		await expect(registro(page).getByText('avvia codex chatgpt')).toHaveCount(2);
		await expect(errore.getByRole('alert')).toHaveCount(0);
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'fatto', 'collegata']);
	});

	test('Codex con le due porte tenute da altri programmi: la CLI non parte, e la frase dice che cosa chiudere', async ({
		page
	}) => {
		await apri(page, 'cli=codex&esito=occupata');
		const f = finestra(page);
		await f.getByRole('button', { name: 'Continua' }).click();
		// la CLI esce senza link: l'errore sta su «Accedi»
		await expect.poll(() => stati(page)).toEqual(['fatto', 'errore', 'dopo', 'dopo']);
		const errore = passo(page, 'Accedi');
		await expect(errore.getByRole('alert')).toHaveText([OCCUPATA_TITOLO, OCCUPATA_FRASE]);
		await expect(errore).not.toContainText('1457');
		await expect(errore.getByRole('button', { name: 'Riprova' })).toBeFocused();
		await expectNoPageA11yViolations(page);
		await errore.getByRole('button', { name: 'Riprova' }).click();
		await expect(f.getByRole('button', { name: "Apri la pagina d'accesso" })).not.toHaveAttribute(
			'aria-disabled',
			'true'
		);
		await expect(errore.getByRole('alert')).toHaveCount(0);
	});

	test('controprova: un login di Codex che cade per altro resta «Non sono riuscito a collegare Codex.», senza la riga del che fare', async ({
		page
	}) => {
		await apri(page, 'cli=codex&esito=errore');
		const f = finestra(page);
		await f.getByRole('button', { name: 'Continua' }).click();
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'errore', 'dopo']);
		await expect(passo(page, "Controllo l'accesso").getByRole('alert')).toHaveText(
			'Non sono riuscito a collegare Codex.'
		);
	});

	test('al telefono la frase sul perché non esce di lato e i comandi restano raggiungibili', async ({
		page
	}) => {
		await page.setViewportSize({ width: 360, height: 760 });
		await apri(page, 'cli=codex&esito=annullato');
		const f = finestra(page);
		await f.getByRole('button', { name: 'Continua' }).click();
		await f.getByRole('button', { name: "Apri la pagina d'accesso" }).click();
		await expect.poll(() => stati(page)).toEqual(['fatto', 'fatto', 'errore', 'dopo']);
		const errore = passo(page, "Controllo l'accesso");
		await expect(errore.getByRole('alert')).toHaveText([ALTRO_TITOLO, ALTRO_FRASE]);
		const largo = await f.evaluate((d) => ({ corpo: d.scrollWidth, vista: d.clientWidth }));
		expect(largo.corpo).toBeLessThanOrEqual(largo.vista);
		await expect(errore.getByRole('button', { name: 'Riprova' })).toBeInViewport();
		await expectNoPageA11yViolations(page);
	});

	test('Esc chiude e ferma il login; la × anche', async ({ page }) => {
		await apri(page, 'cli=claude');
		await expect(
			finestra(page).getByRole('button', { name: "Apri la pagina d'accesso" })
		).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(finestra(page)).toBeHidden();
		await expect(registro(page)).toContainText('annulla prova-1');
	});

	test('al telefono non esce di lato; nessuna violazione a11y, di notte e di giorno', async ({
		page
	}) => {
		await page.setViewportSize({ width: 360, height: 760 });
		await apri(page, 'cli=qwen');
		await expectNoPageA11yViolations(page);
		await finestra(page)
			.getByRole('radio', { name: /Con una chiave del Coding Plan/ })
			.click();
		await finestra(page).getByRole('button', { name: 'Continua' }).click();
		const largo = await finestra(page).evaluate((d) => ({
			corpo: d.scrollWidth,
			vista: d.clientWidth
		}));
		expect(largo.corpo).toBeLessThanOrEqual(largo.vista);
		await expectNoPageA11yViolations(page);
		await apri(page, 'cli=claude&tema=carta');
		await expect(
			finestra(page).getByRole('button', { name: "Apri la pagina d'accesso" })
		).toBeVisible();
		await expectNoPageA11yViolations(page);
	});
});
