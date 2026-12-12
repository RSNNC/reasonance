import { test, expect, vi } from 'vitest';
import { flushSync } from 'svelte';
import { render } from 'vitest-browser-svelte';
import { MockAdapter, type SendOptions } from '@reasonance/transport-contract';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import type { Progetto } from '../src/lib/shell/progetti';
import { campo, invia, type Schermo } from './aiuti/chat';

// La cartella del progetto: al primo messaggio si chiede il nome (Opzione C), oppure la chat si lega a una cartella
// che c'è già (#194) o a un progetto della persona («Lavoriamo in [negozio-bici]»).

function cheRegistraLaCartella() {
	const inviati: SendOptions[] = [];
	const base = new MockAdapter({ schedule: (fn) => fn() });
	const adapter = {
		send: (opts: SendOptions) => {
			inviati.push(opts);
			return base.send(opts);
		},
		stop: (_id: string) => base.stop(),
		interrupt: (_id: string) => base.interrupt(),
		onEvent: base.onEvent.bind(base)
	};
	return { adapter, inviati };
}

/** Il dialogo «Come chiamo la cartella?»: conferma, eventualmente cambiando il nome. */
async function confermaNome(screen: Schermo, nome?: string) {
	const campo = screen.getByRole('textbox', { name: 'Nome della cartella' });
	await expect.element(campo).toBeVisible();
	if (nome !== undefined) await campo.fill(nome);
	await screen.getByRole('button', { name: 'Crea e comincia' }).click();
	// la finestra esce (160 ms): finché c'è, il resto della pagina non si tocca
	await expect.element(campo).not.toBeInTheDocument();
}

test('primo messaggio: chiede il nome della cartella (preso dal testo), la crea e la passa come cwd', async () => {
	const { adapter, inviati } = cheRegistraLaCartella();
	const onEnsureProject = vi.fn(async () => '/dati/projects/Ciao-mondo');
	const screen = await render(Conversazione, { adapter, onEnsureProject });

	await invia(screen, 'Ciao mondo');
	await confermaNome(screen);
	flushSync();

	await expect.poll(() => onEnsureProject.mock.calls.length).toBe(1);
	expect(onEnsureProject).toHaveBeenCalledWith('Ciao mondo');
	await expect.poll(() => inviati[0]?.cwd).toBe('/dati/projects/Ciao-mondo');
});

test('il nome cambiato nel dialogo è quello che si crea', async () => {
	const { adapter } = cheRegistraLaCartella();
	const onEnsureProject = vi.fn(async (_nome: string) => '/dati/projects/la-mia-app');
	const onFirstMessage = vi.fn();
	const screen = await render(Conversazione, { adapter, onEnsureProject, onFirstMessage });

	await invia(screen, 'fammi un sito qualunque');
	await confermaNome(screen, 'La mia app');
	await expect.poll(() => onEnsureProject.mock.calls[0]?.[0]).toBe('La mia app');
	// e la chat prende lo stesso nome
	expect(onFirstMessage).toHaveBeenCalledWith('La mia app');
});

test('Annulla nel dialogo: non invia, non crea nulla, il testo torna nella domanda', async () => {
	const { adapter, inviati } = cheRegistraLaCartella();
	const onEnsureProject = vi.fn(async () => '/x');
	const screen = await render(Conversazione, { adapter, onEnsureProject });

	await invia(screen, 'ci ripenso');
	await expect.element(screen.getByRole('textbox', { name: 'Nome della cartella' })).toBeVisible();
	await screen.getByRole('button', { name: 'Annulla' }).click();
	flushSync();

	expect(onEnsureProject).not.toHaveBeenCalled();
	expect(inviati).toHaveLength(0);
	await expect
		.element(screen.getByRole('textbox', { name: 'Nome della cartella' }))
		.not.toBeInTheDocument();
	await expect.element(campo(screen)).toHaveValue('ci ripenso');
});

test('secondo messaggio: NON ricrea la cartella, riusa la stessa cwd', async () => {
	const { adapter, inviati } = cheRegistraLaCartella();
	const onEnsureProject = vi.fn(async () => '/dati/projects/uno');
	const screen = await render(Conversazione, { adapter, onEnsureProject });

	await invia(screen, 'primo');
	await confermaNome(screen);
	await expect.poll(() => inviati.length).toBe(1);
	await invia(screen, 'secondo');
	await expect.poll(() => inviati.length).toBe(2);

	expect(onEnsureProject).toHaveBeenCalledTimes(1);
	expect(inviati[1]?.cwd).toBe('/dati/projects/uno');
});

test('una chat nuova in un progetto che c’è già si chiama dal primo messaggio, non come il progetto', async () => {
	const { adapter, inviati } = cheRegistraLaCartella();
	const onEnsureProject = vi.fn(async () => '/nuova');
	const onFirstMessage = vi.fn();
	const screen = await render(Conversazione, {
		adapter,
		projectDir: '/dati/projects/negozio-bici',
		onEnsureProject,
		onFirstMessage
	});

	await invia(screen, 'Aggiungi la pagina dei contatti');
	await expect.poll(() => inviati.length).toBe(1);
	expect(onEnsureProject).not.toHaveBeenCalled();
	expect(onFirstMessage).toHaveBeenCalledWith('Aggiungi la pagina dei contatti');
});

test('chat ripresa: usa la cartella già salvata senza ricrearla', async () => {
	const { adapter, inviati } = cheRegistraLaCartella();
	const onEnsureProject = vi.fn(async () => '/nuova');
	const screen = await render(Conversazione, {
		adapter,
		projectDir: '/dati/projects/esistente',
		sessionId: 'sess-ripresa',
		onEnsureProject
	});

	await invia(screen, 'continuo');
	await expect.poll(() => inviati.length).toBe(1);
	expect(onEnsureProject).not.toHaveBeenCalled();
	expect(inviati[0]?.cwd).toBe('/dati/projects/esistente');
});

test('#194 una cartella che c’è già: la si apre dalla frase, lega la chat come cwd, senza crearne una nuova', async () => {
	const { adapter, inviati } = cheRegistraLaCartella();
	const onEnsureProject = vi.fn(async () => '/dati/projects/auto-nuova');
	const onPickFolder = vi.fn(async () => '/home/me/progetto-esistente');
	const screen = await render(Conversazione, { adapter, onEnsureProject, onPickFolder });

	await screen.getByRole('button', { name: /una cartella nuova/ }).click();
	await screen
		.getByRole('dialog', { name: 'Dove lavoriamo' })
		.getByRole('button', { name: /Apri una cartella/ })
		.click();
	expect(onPickFolder).toHaveBeenCalledTimes(1);
	// la frase della testata dice la cartella scelta
	await expect.element(screen.getByRole('button', { name: /progetto-esistente/ })).toBeVisible();

	await invia(screen, 'lavora qui');
	await expect.poll(() => inviati.length).toBe(1);
	expect(onEnsureProject).not.toHaveBeenCalled();
	expect(inviati[0]?.cwd).toBe('/home/me/progetto-esistente');
});

test('un progetto della persona scelto dalla frase: niente dialogo, la cwd è la sua cartella', async () => {
	const { adapter, inviati } = cheRegistraLaCartella();
	const onEnsureProject = vi.fn(async () => '/non-deve');
	const onScegliCartella = vi.fn();
	const progetti: Progetto[] = [
		{
			cartella: '/home/me/negozio-bici',
			nome: 'negozio-bici',
			tinta: '--tinta-albicocca',
			chats: [{ id: 'c1', title: 'Pagina', createdAt: 1, updatedAt: 1, messages: [] }]
		}
	];
	const screen = await render(Conversazione, {
		adapter,
		onEnsureProject,
		onScegliCartella,
		progetti
	});

	await screen.getByRole('button', { name: /una cartella nuova/ }).click();
	await screen.getByRole('radio', { name: /negozio-bici/ }).click();
	expect(onScegliCartella).toHaveBeenCalledWith('/home/me/negozio-bici');

	await invia(screen, 'una pagina nuova');
	await expect.poll(() => inviati.length).toBe(1);
	expect(onEnsureProject).not.toHaveBeenCalled();
	expect(inviati[0]?.cwd).toBe('/home/me/negozio-bici');
});

test('#194 senza il dialogo del sistema (browser): niente «Apri una cartella…» né la sua tessera', async () => {
	const { adapter } = cheRegistraLaCartella();
	const screen = await render(Conversazione, { adapter });
	await screen.getByRole('button', { name: /una cartella nuova/ }).click();
	const menu = screen.getByRole('dialog', { name: 'Dove lavoriamo' });
	await expect.element(menu).toBeVisible();
	await expect
		.element(menu.getByRole('button', { name: /Apri una cartella/ }))
		.not.toBeInTheDocument();
	await expect
		.element(screen.getByRole('button', { name: /Apri una cartella/ }))
		.not.toBeInTheDocument();
});

test('senza onEnsureProject (browser): nessuna cwd, la chat funziona lo stesso', async () => {
	const { adapter, inviati } = cheRegistraLaCartella();
	const screen = await render(Conversazione, { adapter });

	await invia(screen, 'ciao');
	await expect.poll(() => inviati.length).toBe(1);
	expect(inviati[0]?.cwd).toBeUndefined();
	expect(inviati[0]?.prompt).toBe('ciao');
});
