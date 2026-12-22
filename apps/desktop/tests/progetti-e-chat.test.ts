import { test, expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import ProgettiEChat from '../src/lib/interfaccia/elenco/ProgettiEChat.svelte';
import type { Chat } from '../src/lib/chat/chatStore.svelte';

/**
 * «Progetti e chat» (`interfaccia/elenco/ProgettiEChat.svelte`, design system): le chat raggruppate per progetto, la
 * ricerca in alto, «Nuova chat»; le azioni nel menu «…» di ogni chat: Rinomina (Invio conferma, Esc annulla) ed Elimina, con la conferma che dice che cosa sparisce e che cosa resta e, con la cartella, la scelta
 * «Elimina anche la cartella». Prima era la colonna delle chat (`Lato.svelte`).
 */
/** Una chat con almeno una richiesta: una ancora vuota non è un lavoro e non sta nell'elenco (giudizio a P7). */
const UNA_RICHIESTA = {
	id: 'm1',
	role: 'user' as const,
	at: 1,
	blocks: [
		{ kind: 'text' as const, id: 't1', role: 'user' as const, sentences: ['Ciao'], draft: '' }
	]
};
function chats(): Chat[] {
	return [
		{ id: 'a', title: 'Sito pizzeria', createdAt: 1, updatedAt: 1, messages: [UNA_RICHIESTA] },
		{
			id: 'b',
			title: 'Bot Telegram',
			projectDir: '/home/persona/Reasonance/bot-telegram',
			createdAt: 2,
			updatedAt: 2,
			messages: [UNA_RICHIESTA]
		}
	];
}

const dialogOpen = () => document.querySelector('dialog')?.open ?? false;
const tasto = (el: Element, key: string) =>
	el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
type Schermo = Awaited<ReturnType<typeof render>>;
/**
 * Un tocco del DOM sul pulsante, dopo aver aspettato che si veda (#409). Non `locator.click()`: quello è un comando di
 * vitest (browser, server, Playwright, browser) che prima di cliccare aspetta che l'elemento sia fermo, e nei giri interi,
 * con tanti file insieme, un solo clic ci metteva da 2 a 9 s (misurato: i due clic di «Azioni su…» e «Rinomina» facevano
 * 9 s su 15 di tempo della prova, che cadeva). Qui non si prova il puntatore: si prova che cosa fanno il menu e il campo.
 */
async function tocca(pulsante: ReturnType<Schermo['getByRole']>) {
	await expect.element(pulsante).toBeVisible();
	(pulsante.element() as HTMLElement).click();
}
/** Le azioni di una chat stanno nel suo menu «…». */
async function azione(screen: Schermo, cosa: 'Rinomina' | 'Elimina', titolo: string) {
	await tocca(screen.getByRole('button', { name: `Azioni su «${titolo}»` }));
	await tocca(
		screen
			.getByRole('dialog', { name: 'Azioni sulla chat' })
			.getByRole('button', { name: new RegExp(`^${cosa}`) })
	);
}
const aperto = (altre: Record<string, unknown> = {}) => ({
	aperto: true,
	chats: chats(),
	currentId: 'a',
	...altre
});

test('rinomina dal menu della chat: Invio conferma il nome nuovo', async () => {
	const onRinomina = vi.fn();
	const screen = await render(ProgettiEChat, aperto({ onRinomina }));
	await azione(screen, 'Rinomina', 'Sito pizzeria');
	const campo = screen.getByRole('textbox', { name: 'Nuovo nome della chat' });
	await expect.element(campo).toHaveFocus();
	await campo.fill('Sito trattoria');
	tasto(campo.element(), 'Enter');
	expect(onRinomina).toHaveBeenCalledWith('a', 'Sito trattoria');
	await expect
		.element(screen.getByRole('textbox', { name: 'Nuovo nome della chat' }))
		.not.toBeInTheDocument();
});

test("nel campo della rinomina Home, Fine e le frecce restano al campo: il fuoco non va a un'altra chat (secondo sguardo, a)", async () => {
	const onRinomina = vi.fn();
	const screen = await render(ProgettiEChat, aperto({ onRinomina }));
	await azione(screen, 'Rinomina', 'Sito pizzeria');
	const campo = screen.getByRole('textbox', { name: 'Nuovo nome della chat' });
	await expect.element(campo).toHaveFocus();
	await campo.fill('Sito trattoria');
	for (const k of ['End', 'Home', 'ArrowDown', 'ArrowUp']) {
		await userEvent.keyboard(`{${k}}`);
		await expect.element(campo).toHaveFocus();
	}
	tasto(campo.element(), 'Enter');
	expect(onRinomina).toHaveBeenCalledWith('a', 'Sito trattoria');
});

test('Esc annulla la rinomina (e un nome vuoto non rinomina)', async () => {
	const onRinomina = vi.fn();
	const screen = await render(ProgettiEChat, aperto({ onRinomina }));
	await azione(screen, 'Rinomina', 'Bot Telegram');
	const campo = screen.getByRole('textbox', { name: 'Nuovo nome della chat' });
	await campo.fill('Altro');
	tasto(campo.element(), 'Escape');
	await expect
		.element(screen.getByRole('textbox', { name: 'Nuovo nome della chat' }))
		.not.toBeInTheDocument();
	// l'elenco resta aperto: Esc ha chiuso solo la rinomina
	await expect
		.element(screen.getByRole('complementary', { name: 'Progetti e chat' }))
		.toBeVisible();

	await azione(screen, 'Rinomina', 'Bot Telegram');
	const vuoto = screen.getByRole('textbox', { name: 'Nuovo nome della chat' });
	await vuoto.fill('   ');
	tasto(vuoto.element(), 'Enter');
	expect(onRinomina).not.toHaveBeenCalled();
});

test('le chat stanno sotto il loro progetto; quella aperta è segnata; toccarne una la sceglie', async () => {
	const onScegli = vi.fn();
	const screen = await render(ProgettiEChat, aperto({ onScegli }));
	await expect
		.element(screen.getByRole('heading', { level: 3, name: 'bot-telegram' }))
		.toBeInTheDocument();
	await expect
		.element(screen.getByRole('link', { name: /^Sito pizzeria/ }))
		.toHaveAttribute('aria-current', 'page');
	await screen.getByRole('link', { name: /^Bot Telegram/ }).click();
	expect(onScegli).toHaveBeenCalledWith('b');
});

test('la chat che lavora lo dice; la bozza si legge', async () => {
	const lista = chats();
	lista[1]!.draft = 'Metti anche il prezzo';
	const screen = await render(
		ProgettiEChat,
		aperto({ chats: lista, agenteLavora: true, nomeAi: 'Claude' })
	);
	await expect.element(screen.getByText('Claude sta lavorando')).toBeVisible();
	await expect.element(screen.getByText('Bozza: Metti anche il prezzo')).toBeVisible();
});

test('cerca nelle chat: il titolo, il progetto e il testo dei messaggi, senza maiuscole; la «X» svuota', async () => {
	const lista = chats();
	lista[0]!.messages = [
		{
			id: 'm',
			role: 'user',
			blocks: [
				{ kind: 'text', id: 't', role: 'user', sentences: ['Voglio il FORNO a legna'], draft: '' }
			]
		}
	];
	const screen = await render(ProgettiEChat, aperto({ chats: lista }));
	const cerca = screen.getByRole('searchbox', { name: 'Cerca nelle chat' });
	await expect.element(cerca).toHaveFocus();
	await cerca.fill('forno');
	await expect.element(screen.getByRole('link', { name: /^Sito pizzeria/ })).toBeVisible();
	await expect.element(screen.getByRole('link', { name: /^Bot Telegram/ })).not.toBeInTheDocument();
	await cerca.fill('telegram');
	await expect.element(screen.getByRole('link', { name: /^Bot Telegram/ })).toBeVisible();
	await cerca.fill('nessuna così');
	await expect.element(screen.getByText('Nessuna chat con queste parole.')).toBeVisible();
	await screen.getByRole('button', { name: 'Svuota la ricerca' }).click();
	await expect.element(cerca).toHaveValue('');
	await expect.element(cerca).toHaveFocus();
});

test('elimina senza cartella: la conferma, Elimina chiama onElimina(id, false), niente scelta della cartella', async () => {
	const onElimina = vi.fn();
	const screen = await render(ProgettiEChat, aperto({ onElimina }));
	await azione(screen, 'Elimina', 'Sito pizzeria');
	const conferma = screen.getByRole('dialog', { name: 'Elimina «Sito pizzeria»?' });
	await expect.element(conferma).toBeVisible();
	await expect.element(screen.getByRole('checkbox')).not.toBeInTheDocument();
	await screen.getByRole('button', { name: 'Elimina la chat' }).click();
	expect(onElimina).toHaveBeenCalledWith('a', false);
	expect(dialogOpen()).toBe(false);
});

test('elimina con la cartella: la frase dice che cosa resta; con la scelta accesa la cartella va via', async () => {
	const onElimina = vi.fn();
	const screen = await render(ProgettiEChat, aperto({ onElimina }));
	await azione(screen, 'Elimina', 'Bot Telegram');
	await expect.element(screen.getByText(/I file restano nella cartella/)).toBeVisible();
	await screen.getByRole('checkbox', { name: /Elimina anche la cartella bot-telegram/ }).click();
	await expect.element(screen.getByText(/Una cartella eliminata non torna/)).toBeVisible();
	await screen.getByRole('button', { name: 'Elimina la chat' }).click();
	expect(onElimina).toHaveBeenCalledWith('b', true);
});

test('la conferma riparte sempre con la scelta della cartella spenta; Annulla non elimina', async () => {
	const onElimina = vi.fn();
	const screen = await render(ProgettiEChat, aperto({ onElimina }));
	await azione(screen, 'Elimina', 'Bot Telegram');
	await screen.getByRole('checkbox').click();
	await screen.getByRole('button', { name: 'Annulla' }).click();
	expect(dialogOpen()).toBe(false);
	await azione(screen, 'Elimina', 'Bot Telegram');
	await expect.element(screen.getByRole('checkbox')).not.toBeChecked();
	await screen.getByRole('button', { name: 'Annulla' }).click();
	expect(onElimina).not.toHaveBeenCalled();
});

test('il «?» del titolo non si raddoppia quando il titolo della chat ne ha già uno', async () => {
	const lista = chats();
	lista[0]!.title = 'Perché il menu non si apre sul telefono?';
	const screen = await render(ProgettiEChat, aperto({ chats: lista }));
	await azione(screen, 'Elimina', 'Perché il menu non si apre sul telefono?');
	await expect
		.element(
			screen.getByRole('dialog', { name: 'Elimina «Perché il menu non si apre sul telefono?»' })
		)
		.toBeVisible();
});

test('Esc chiude l’elenco e lo dice a chi l’ha aperto (il fuoco torna al nome del progetto)', async () => {
	const onChiuso = vi.fn();
	const screen = await render(ProgettiEChat, aperto({ onChiuso }));
	await userEvent.keyboard('{Escape}');
	await expect
		.element(screen.getByRole('complementary', { name: 'Progetti e chat' }))
		.not.toBeInTheDocument();
	expect(onChiuso).toHaveBeenCalledOnce();
});

/** Che cosa entra ha finito di entrare: axe misura i colori veri, non quelli a metà di una dissolvenza (la conferma, dal passo 7, entra sfumando). */
const entrataFinita = () =>
	Promise.race([
		Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
		new Promise((r) => setTimeout(r, 3000))
	]);

test('l’elenco aperto, e la conferma di eliminazione: zero violazioni a11y', async () => {
	const screen = await render(ProgettiEChat, aperto());
	await expectNoA11yViolations(document.body);
	await azione(screen, 'Elimina', 'Bot Telegram');
	await entrataFinita();
	await expectNoA11yViolations(document.body);
});

// ── Revisione estetica del 07/12/2026 (giudizi a P5, P6, P7, P10) ───────────────────────────────────────────────────

test('P7: una chat ancora vuota non sta nell’elenco; con una bozza scritta sì', async () => {
	const lista = chats();
	lista.push({ id: 'v', title: 'Chat senza richieste', createdAt: 9, updatedAt: 9, messages: [] });
	lista.push({
		id: 'w',
		title: 'Con la bozza',
		createdAt: 8,
		updatedAt: 8,
		draft: 'Una frase a metà',
		messages: []
	});
	const screen = await render(ProgettiEChat, aperto({ chats: lista }));
	await expect.element(screen.getByRole('link', { name: /^Sito pizzeria/ })).toBeInTheDocument();
	await expect.element(screen.getByRole('link', { name: /^Con la bozza/ })).toBeInTheDocument();
	await expect
		.element(screen.getByRole('link', { name: /^Chat senza richieste/ }))
		.not.toBeInTheDocument();
});

test('P10: rinominando, il campo prende il posto del nome: la data e «…» restano e le righe sotto non salgono', async () => {
	const screen = await render(ProgettiEChat, aperto());
	const riga = () =>
		document.querySelector<HTMLElement>('.elenco__chat:has(a[data-chat="a"], .elenco__rinomina)')!;
	const prima = riga().getBoundingClientRect().height;
	await azione(screen, 'Rinomina', 'Sito pizzeria');
	const campo = screen.getByRole('textbox', { name: 'Nuovo nome della chat' });
	await expect.element(campo).toBeInTheDocument();
	// la data (o «ora») sta ancora sotto il campo, e il comando «…» è ancora lì
	const dopo = riga();
	expect(dopo.querySelector('.elenco__stato')?.textContent?.trim(), 'la data resta').not.toBe('');
	expect(dopo.querySelector('button[aria-label^="Azioni su"]'), 'il «…» resta').not.toBeNull();
	// la riga non si accorcia (prima perdeva la riga della data e le righe sotto salivano di colpo)
	expect(dopo.getBoundingClientRect().height).toBeGreaterThanOrEqual(prima - 1);
});

test('P5, P6: Elimina → il primo fuoco è su «Annulla»; Annulla e Esc riportano il fuoco sul «…» della riga', async () => {
	const screen = await render(ProgettiEChat, aperto());
	const dotti = () =>
		screen.getByRole('button', { name: 'Azioni su «Sito pizzeria»' }).element() as HTMLElement;
	await azione(screen, 'Elimina', 'Sito pizzeria');
	await expect.element(screen.getByRole('button', { name: 'Annulla' })).toHaveFocus();
	await screen.getByRole('button', { name: 'Annulla' }).click();
	await expect.poll(() => document.activeElement === dotti()).toBe(true);
	// e con Esc
	await azione(screen, 'Elimina', 'Sito pizzeria');
	await expect.element(screen.getByRole('button', { name: 'Annulla' })).toHaveFocus();
	document.querySelector('dialog[open]')!.dispatchEvent(new Event('cancel', { cancelable: true }));
	await expect.poll(() => document.activeElement === dotti()).toBe(true);
});

test('G2-2: dopo «Rinomina», anche se la cartella cambia nome e il progetto si ridisegna, il fuoco torna sulla riga rinominata', async () => {
	const lista = chats();
	lista[1]!.projectDir = '/home/persona/Reasonance/bot-telegram';
	const screen = await render(ProgettiEChat, aperto({ chats: lista, currentId: 'b' }));
	// la cartella si rinomina dopo (project_rename è asincrono): il progetto cambia chiave e le sue righe nascono di nuovo
	const onRinomina = async (id: string, titolo: string) => {
		await new Promise((r) => setTimeout(r, 60));
		const nuove = chats();
		nuove[1] = {
			...nuove[1]!,
			id,
			title: titolo,
			projectDir: '/home/persona/Reasonance/bot-su-whatsapp'
		};
		await screen.rerender(aperto({ chats: nuove, currentId: 'b', onRinomina }));
	};
	await screen.rerender(aperto({ chats: lista, currentId: 'b', onRinomina }));
	await azione(screen, 'Rinomina', 'Bot Telegram');
	const campo = screen.getByRole('textbox', { name: 'Nuovo nome della chat' });
	await campo.fill('Bot su WhatsApp');
	tasto(campo.element(), 'Enter');
	// il fuoco è sulla riga col nome nuovo (quella ridisegnata dopo la cartella), non sul corpo della pagina
	await expect
		.poll(
			() => {
				const a = document.activeElement;
				return a?.getAttribute('data-chat') === 'b' && !!a.textContent?.includes('Bot su WhatsApp');
			},
			{ timeout: 3000 }
		)
		.toBe(true);
});

test('#441, punto 5: senza chat l’elenco dice «Ancora nessuna chat.»; «Nessuna chat con queste parole.» solo quando c’è una ricerca', async () => {
	const screen = await render(ProgettiEChat, { aperto: true, chats: [], currentId: '' });
	await expect.element(screen.getByText('Ancora nessuna chat.')).toBeVisible();
	await expect.element(screen.getByText('Nessuna chat con queste parole.')).not.toBeInTheDocument();
	const cerca = screen.getByRole('searchbox');
	await cerca.fill('bollo auto');
	await expect.element(screen.getByText('Nessuna chat con queste parole.')).toBeVisible();
	await expect.element(screen.getByText('Ancora nessuna chat.')).not.toBeInTheDocument();
	// una ricerca di soli spazi non è una ricerca: torna la frase del vuoto
	await cerca.fill('   ');
	await expect.element(screen.getByText('Ancora nessuna chat.')).toBeVisible();
});

test('#441, punto 5: con chat e una ricerca che non ne trova, dice «Nessuna chat con queste parole.», mai la frase del vuoto', async () => {
	const screen = await render(ProgettiEChat, aperto());
	await screen.getByRole('searchbox').fill('bollo auto');
	await expect.element(screen.getByText('Nessuna chat con queste parole.')).toBeVisible();
	await expect.element(screen.getByText('Ancora nessuna chat.')).not.toBeInTheDocument();
});
