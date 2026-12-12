import { test, expect, type Page } from '@playwright/test';
import { benvenutoVisto, campo } from './aiuti';

// La cartella del progetto (#194, #226): con un IPC Tauri finto, al PRIMO messaggio l'app chiede come chiamare la
// cartella, la crea (`project_create`) e la passa come `cwd` alla CLI (`agent_start`). Oppure la chat si lega a una
// cartella che c'è già, scelta dalla pillola «Lavoriamo in …». La logica Rust è coperta dai suoi test; qui il giro
// dell'app con la persona che scrive.

function installaTauri(page: Page) {
	return page.addInitScript(`
		window.__calls = [];
		let cbId = 0;
		window.__TAURI_INTERNALS__ = {
			transformCallback: (cb) => { const id = ++cbId; window['_cb' + id] = cb; return id; },
			invoke: (cmd, args) => {
				window.__calls.push({ cmd, args: args ? { ...args, onEvent: undefined } : args });
				if (cmd === 'cli_detect') return Promise.resolve({ installed: true, path: '/usr/local/bin/claude', version: '2.1.198' });
				if (cmd === 'cli_access') return Promise.resolve({ ready: true, detail: null });
				if (cmd === 'updater_uses_tauri') return Promise.resolve(false);
				if (cmd === 'check_update') return Promise.resolve(null);
				if (cmd === 'project_create') return Promise.resolve('/dati/reasonance/projects/' + String(args.desiredName).replace(/\\s+/g, '-'));
				if (cmd === 'pick_project_folder') return Promise.resolve('/home/giulia/progetti/negozio-bici');
				if (cmd === 'agent_start') return Promise.resolve(null);
				if (cmd === 'archivio_carica') return Promise.resolve({ chats: [], bozze: {}, illeggibili: [] });
				return Promise.resolve(null);
			}
		};
	`);
}

type Chiamata = { cmd: string; args?: Record<string, unknown> };
const chiamata = (page: Page, cmd: string) =>
	page.evaluate(
		(c) =>
			(window as unknown as { __calls: Chiamata[] }).__calls.find((x) => x.cmd === c)?.args ?? null,
		cmd
	);

test.beforeEach(async ({ page }) => {
	await page.addInitScript(benvenutoVisto);
	await installaTauri(page);
});

test('primo messaggio: chiede il nome, crea la cartella e la passa come cwd alla CLI', async ({
	page
}) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1, name: 'Nuova chat' })).toBeVisible();
	await expect(page.locator('.conversazione__dove .testata__scelta').first()).toHaveText(
		/una cartella nuova/
	);

	await campo(page).fill('Il mio sito');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();

	// è una scelta della persona, non una magia: il nome proposto viene dal messaggio, breve e a parole intere (A1)
	const dialogo = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await expect(dialogo).toBeVisible();
	await expect(dialogo.getByLabel('Nome della cartella')).toHaveValue('Il mio sito');
	await dialogo.getByRole('button', { name: 'Crea e comincia' }).click();

	await expect
		.poll(async () => (await chiamata(page, 'project_create'))?.desiredName)
		.toBe('Il mio sito');
	await expect
		.poll(async () => (await chiamata(page, 'agent_start'))?.cwd)
		.toBe('/dati/reasonance/projects/Il-mio-sito');
	// la testata dice dove sei: il nome del progetto come la persona l'ha confermato, con gli spazi (A1); il nome
	// tecnico della cartella, con i trattini, si legge solo in «Dove lavoriamo» (D10)
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Il mio sito');
	await expect(page.locator('.conversazione__dove')).toContainText(
		'Lavoriamo nella cartella Il mio sito'
	);
});

test('primo messaggio: «Annulla» nel nome non invia e rimette il testo nella domanda', async ({
	page
}) => {
	await page.goto('/');
	await campo(page).fill('Un messaggio che ci ripenso');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const dialogo = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await dialogo.getByRole('button', { name: 'Annulla' }).click();
	await expect(dialogo).toBeHidden();
	await expect(campo(page)).toHaveValue('Un messaggio che ci ripenso');
	expect(await chiamata(page, 'project_create')).toBeNull();
	expect(await chiamata(page, 'agent_start')).toBeNull();
	await expect(page.getByRole('heading', { level: 1, name: 'Nuova chat' })).toBeVisible();
});

test("«Lavoriamo in» → «Apri una cartella…»: la chat lavora in una cartella che c'è già, senza crearne", async ({
	page
}) => {
	await page.goto('/');
	const pillola = page.locator('.conversazione__dove .testata__scelta').first();
	await pillola.click();
	await page
		.getByRole('dialog', { name: 'Dove lavoriamo' })
		.getByRole('button', { name: /Apri una cartella/ })
		.click();
	await expect(pillola).toHaveText(/negozio-bici/);

	await campo(page).fill('Aggiungi una pagina dei contatti');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Come chiamo la cartella?' })).toHaveCount(0);
	await expect
		.poll(async () => (await chiamata(page, 'agent_start'))?.cwd)
		.toBe('/home/giulia/progetti/negozio-bici');
	expect(await chiamata(page, 'project_create')).toBeNull();
	// la chat prende il nome della cartella: la testata lo dice
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('negozio-bici');
});
