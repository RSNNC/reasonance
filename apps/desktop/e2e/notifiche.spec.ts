import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { campo, chiudiImpostazioni, colonna, impostazioni, rigaChat } from './aiuti';
import {
	chiamate,
	clicNotifica,
	computer,
	finestraDavanti,
	finestraDietro,
	notificheDelSistema,
	type Computer
} from './personas/computer';

// Le notifiche del sistema (#355) nell'app con il computer finto: il lato Rust lo recita `personas/computer.ts`
// (`notifica_sistema`: con la finestra davanti non parte niente, dietro la notifica «parte» e si legge). Qui si prova ciò
// che è della schermata: quando chiede la notifica, con quali parole, che cosa succede al clic, e l'interruttore in
// Impostazioni → Voce e lettura. Il resto (primo piano vero, limite di frequenza, ripulita dei testi) lo provano
// `cargo test` e l'app vera (`e2e-tauri/specs/notifiche.e2e.js`).

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/notifiche');
async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

const CLAUDE: Computer = { cli: { claude: { installata: true, collegata: true } } };
const RISTORANTE = 'Fammi una pagina per il mio ristorante';

/** Reasonance già conosciuta (il benvenuto l'ha già visto), con Claude collegata: si parte dalla domanda. */
async function apri(page: Page, c: Computer): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, c);
	await page.goto('/');
}

/** La domanda, il nome della cartella che si propone (o quello scelto), e si aspetta la fine del lavoro. */
async function chiedi(
	page: Page,
	domanda: string,
	{ nome, aspetta = true }: { nome?: string; aspetta?: boolean } = {}
): Promise<void> {
	await campo(page).fill(domanda);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	const chiede = await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => true)
		.catch(() => false);
	if (chiede) {
		if (nome) await cartella.getByRole('textbox', { name: 'Nome della cartella' }).fill(nome);
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	}
	if (aspetta)
		await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
			'aria-busy',
			'false',
			{ timeout: 15_000 }
		);
}

test('con la finestra davanti non parte niente; dietro, una notifica con le parole della persona', async ({
	page
}) => {
	await apri(page, CLAUDE);

	// sta guardando Reasonance: la schermata chiede, il lato Rust vede la finestra davanti e non mostra niente
	await chiedi(page, RISTORANTE);
	await expect.poll(() => chiamate(page, 'notifica_sistema').then((c) => c.length)).toBe(1);
	expect(await notificheDelSistema(page)).toEqual([]);

	// cambia finestra e aspetta: alla fine del lavoro la notifica c'è, e dice dove e che cosa
	await finestraDietro(page);
	await chiedi(page, `${RISTORANTE}, con il menu`);
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	const [notifica] = await notificheDelSistema(page);
	expect(notifica).toMatchObject({
		titolo: 'Claude ha finito in Pagina per il mio ristorante',
		testo: 'Fatto: 1 azione, 1 file cambiato.'
	});
	// le parole della persona, non quelle dell'AI: la risposta dell'agente non c'è
	expect(JSON.stringify(notifica)).not.toMatch(/pagina è pronta|localhost|index\.html/);
	await foto(page, '01-chat-dopo-la-notifica');
});

test('una notifica per turno: la fine arriva una volta sola, e un altro turno ne fa un’altra', async ({
	page
}) => {
	await apri(page, { ...CLAUDE, notifiche: { dietro: true } });
	await chiedi(page, RISTORANTE);
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	// il lato Rust ha già mostrato la sua; lo stesso turno non chiede più
	await page.waitForTimeout(500);
	expect(await chiamate(page, 'notifica_sistema')).toHaveLength(1);
	await chiedi(page, `${RISTORANTE}, in blu`);
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(2);
});

test('il limite d’uso ferma il turno: una notifica che dice di aspettare o scegliere un’altra AI', async ({
	page
}) => {
	await apri(page, { ...CLAUDE, limiteDUso: true, notifiche: { dietro: true } });
	await chiedi(page, RISTORANTE);
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	// l'errore e la fine del turno sono due eventi, la notifica una
	await page.waitForTimeout(400);
	const tutte = await notificheDelSistema(page);
	expect(tutte).toEqual([
		expect.objectContaining({
			titolo: "Claude si è fermato: limite d'uso",
			testo: "In Pagina per il mio ristorante. Riprova più tardi o scegli un'altra AI."
		})
	]);
	// e nella chat la scheda dell'errore dice lo stesso, con le stesse parole di «limite d'uso»
	await expect(page.getByText(/limite del tuo abbonamento con Claude/).first()).toBeVisible();
});

test('«Ferma» lo ha chiesto la persona: nessuna notifica', async ({ page }) => {
	await apri(page, { ...CLAUDE, ritmo: 400, notifiche: { dietro: true } });
	await chiedi(page, RISTORANTE, { aspetta: false });
	await page.getByRole('button', { name: 'Ferma', exact: true }).click();
	await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
		'aria-busy',
		'false',
		{ timeout: 15_000 }
	);
	await page.waitForTimeout(600);
	expect(await notificheDelSistema(page)).toEqual([]);
});

test('il clic sulla notifica apre la chat giusta, con il fuoco nel campo', async ({ page }) => {
	await apri(page, CLAUDE);
	const turni = page.locator('#turni');
	// la prima chat, in primo piano
	await chiedi(page, RISTORANTE);
	// la seconda (stesso progetto), con la finestra dietro: la sua notifica
	await page.keyboard.press('Control+n');
	await finestraDietro(page);
	await chiedi(page, 'Aggiungi la pagina dei contatti');
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	const [notifica] = await notificheDelSistema(page);
	expect(notifica!.titolo).toBe('Claude ha finito in Pagina per il mio ristorante');
	await expect(turni).toContainText('Aggiungi la pagina dei contatti');

	// torna a Reasonance e va a guardare l'altra chat
	await finestraDavanti(page);
	await colonna(page);
	await rigaChat(page, 'Pagina per il mio ristorante').click();
	await expect(turni).toContainText(RISTORANTE);
	await expect(turni).not.toContainText('Aggiungi la pagina dei contatti');
	await finestraDietro(page);

	// il clic sulla notifica: finestra davanti (il lato Rust) e la chat della notifica
	await clicNotifica(page, notifica!.chat);
	await expect(turni).toContainText('Aggiungi la pagina dei contatti');
	await expect(turni).not.toContainText(RISTORANTE);
	await expect(campo(page)).toBeFocused();
	await foto(page, '02-dopo-il-clic');

	// un clic su una chat che non c'è più (cancellata nel frattempo) non rompe niente
	await clicNotifica(page, 'chat-che-non-esiste');
	await expect(turni).toContainText('Aggiungi la pagina dei contatti');
});

test('impostazioni → Voce e lettura → «Notifiche del sistema»: acceso, si spegne, resta spento dopo il riavvio', async ({
	page
}) => {
	await apri(page, { ...CLAUDE, notifiche: { dietro: true } });
	await chiedi(page, RISTORANTE);
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);

	await impostazioni(page, 'Voce e lettura');
	const interruttore = page.getByRole('switch', { name: 'Notifiche del sistema' });
	await expect(interruttore).toHaveAttribute('aria-checked', 'true');
	await expect(interruttore).toHaveAccessibleDescription(
		"quando l'AI finisce o si ferma e Reasonance è dietro altre finestre"
	);
	await foto(page, '03-impostazioni-acceso');
	await interruttore.click();
	await expect(interruttore).toHaveAttribute('aria-checked', 'false');
	await foto(page, '04-impostazioni-spento');
	await chiudiImpostazioni(page);

	// spente: la finestra è dietro, il lavoro finisce, e la schermata non chiede niente
	const prima = (await chiamate(page, 'notifica_sistema')).length;
	await chiedi(page, `${RISTORANTE}, in verde`);
	await page.waitForTimeout(400);
	expect(await chiamate(page, 'notifica_sistema')).toHaveLength(prima);
	expect(await notificheDelSistema(page)).toHaveLength(1);

	// dopo il riavvio resta spento, e si riaccende
	await page.reload();
	await impostazioni(page, 'Voce e lettura');
	await expect(page.getByRole('switch', { name: 'Notifiche del sistema' })).toHaveAttribute(
		'aria-checked',
		'false'
	);
	await page.getByRole('switch', { name: 'Notifiche del sistema' }).click();
	await expect(page.getByRole('switch', { name: 'Notifiche del sistema' })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	await expectNoPageA11yViolations(page);
});
