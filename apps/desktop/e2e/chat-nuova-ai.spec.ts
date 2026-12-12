import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { resolve } from 'node:path';
import { benvenutoVisto, campo } from './aiuti';

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/351');

// #351 — con chi parte la chat nuova. Il difetto (app vera, 03/11/2026): Claude e Qwen installate, Claude con
// l'accesso e Qwen no; la sonda di Qwen arrivava prima, la home diceva «con Qwen» e chi scriveva subito mandava il
// messaggio a Qwen («No auth type is selected»). Qui un IPC Tauri finto fa rispondere le sonde coi tempi voluti.

interface Cli {
	/** ha l'accesso? (`cli_access`) */
	pronta: boolean;
	/** dopo quanto risponde il controllo dell'accesso, in ms */
	dopo?: number;
	/** il controllo dell'accesso non risponde finché la prova non lo libera (`liberaControllo`): una CLI lenta a partire */
	trattieni?: boolean;
}

function tauri(page: Page, clis: Record<string, Cli>) {
	return page.addInitScript((clis: Record<string, Cli>) => {
		const w = window as unknown as {
			__calls: { cmd: string; args?: Record<string, unknown> }[];
			__TAURI_INTERNALS__: unknown;
			__libera: (cli: string) => void;
		};
		w.__calls = [];
		// i controlli trattenuti: la risposta parte quando la prova la libera
		const tenuti: Record<string, () => void> = {};
		w.__libera = (cli) => tenuti[cli]?.();
		let cbId = 0;
		const tra = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));
		w.__TAURI_INTERNALS__ = {
			transformCallback: () => ++cbId,
			invoke: (cmd: string, args?: Record<string, unknown>) => {
				w.__calls.push({ cmd, args: args ? { ...args, onEvent: undefined } : args });
				const c = clis[String(args?.cli)];
				if (cmd === 'cli_detect')
					return Promise.resolve(
						c
							? { installed: true, path: `/usr/bin/${String(args?.cli)}`, version: '1.0.0' }
							: { installed: false, path: null, version: null }
					);
				if (cmd === 'cli_access' && c?.trattieni)
					return new Promise((ok) => {
						tenuti[String(args?.cli)] = () => ok({ ready: c.pronta, detail: null });
					});
				if (cmd === 'cli_access')
					return tra(c?.dopo ?? 0, {
						ready: c?.pronta ?? false,
						detail: c?.pronta ? null : 'No auth type is selected.'
					});
				if (cmd === 'project_create') return Promise.resolve('/dati/progetti/prova');
				if (cmd === 'archivio_carica')
					return Promise.resolve({ chats: [], bozze: {}, illeggibili: [] });
				return Promise.resolve(null);
			}
		};
	}, clis);
}

/** Il controllo trattenuto di quella CLI risponde adesso. */
const liberaControllo = (page: Page, cli: string) =>
	page.evaluate(
		(cli) => (window as unknown as { __libera: (c: string) => void }).__libera(cli),
		cli
	);

const invia = (page: Page) => page.getByRole('button', { name: 'Invia', exact: true });
const attesa = (page: Page) => page.locator('form.campo .campo__nota[role=status]');
/** Il controllo dell'AI è finito e il cancello è aperto: accanto a Invia c'è di nuovo «Invio per mandare». */
async function controlloFinito(page: Page): Promise<void> {
	await expect(page.locator('form.campo .campo__nota')).toHaveText('Invio per mandare');
	await expect(page.locator('.app__corpo')).not.toHaveAttribute('inert', '');
}
const pillolaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);

/** L'ultimo `agent_start`: a chi è andato il messaggio. */
async function partitoCon(page: Page): Promise<unknown> {
	return page.evaluate(() => {
		const w = window as unknown as { __calls: { cmd: string; args?: { cli?: unknown } }[] };
		return w.__calls.filter((c) => c.cmd === 'agent_start').at(-1)?.args?.cli ?? null;
	});
}

async function mandaPrimoMessaggio(page: Page, testo: string) {
	await campo(page).fill(testo);
	await invia(page).click();
	const dialogo = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await dialogo.getByRole('button', { name: 'Crea e comincia' }).click();
}

test.beforeEach(async ({ page }) => {
	await page.addInitScript(benvenutoVisto);
	// le foto si guardano ferme, non a metà di un'entrata
	await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('il caso della issue: Qwen senza accesso risponde prima di Claude → la casa aspetta Claude, mai Qwen', async ({
	page
}) => {
	await tauri(page, { claude: { pronta: true, dopo: 1500 }, qwen: { pronta: false } });
	await page.goto('/');
	// Qwen ha risposto (senza accesso), Claude no: non c'è ancora nessuna AI pronta, quindi si resta al «guardo che
	// cosa c'è» e l'app dietro non si tocca (prima Qwen contava come pronta e il cancello si apriva su di lei)
	await expect(page.getByText("Trovata. Serve l'accesso.")).toBeVisible();
	await expect(page.getByText('La cerco…')).toBeVisible();
	await expect(page.locator('.app__corpo')).toHaveAttribute('inert', '');
	// e la home dietro non promette Qwen: aspetta Claude
	await expect(attesa(page)).toHaveText('Controllo Claude…');
	await expect(pillolaAi(page)).toHaveText(/Claude/);

	// arriva Claude: si entra, con Claude
	await expect(page.locator('.app__corpo')).not.toHaveAttribute('inert', '');
	await controlloFinito(page);
	await expect(pillolaAi(page)).toHaveText(/Claude/);
	await mandaPrimoMessaggio(page, 'Ciao');
	await expect.poll(() => partitoCon(page)).toBe('claude');
});

test('Qwen senza accesso resta nel menu, «da collegare», e si sceglie solo a mano', async ({
	page
}) => {
	await tauri(page, { claude: { pronta: true }, qwen: { pronta: false } });
	await page.goto('/');
	await expect(pillolaAi(page)).toHaveText(/Claude/);
	await pillolaAi(page).click();
	const menu = page.getByRole('dialog', { name: 'Chi lavora con te' });
	const qwen = menu.getByRole('button', { name: /^Qwen/ });
	await expect(qwen).toContainText('da collegare');
	await page.screenshot({ path: resolve(FOTO, 'menu-da-collegare.png') });
	await expectNoPageA11yViolations(page);
	await qwen.click();
	await expect(pillolaAi(page)).toHaveText(/Qwen/);
});

test("si riparte dall'AI usata l'ultima volta, anche se un'altra risponde prima", async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance-ultima-ai', 'cli:codex:default'));
	await tauri(page, { claude: { pronta: true }, codex: { pronta: true, dopo: 2500 } });
	await page.goto('/');
	// Claude è pronta e il cancello è aperto, ma l'ultima volta si è usato Codex: si aspetta Codex, a parole
	await expect(page.locator('.app__corpo')).not.toHaveAttribute('inert', '');
	await expect(attesa(page)).toHaveText('Controllo Codex…');
	await expect(pillolaAi(page)).toHaveText(/Codex/);
	await campo(page).fill('Ciao');
	await expect(invia(page)).toBeDisabled();
	await campo(page).press('Enter');
	expect(await partitoCon(page)).toBeNull();
	await expect(campo(page)).toHaveValue('Ciao');
	await page.screenshot({ path: resolve(FOTO, 'controllo-codex.png') });
	await controlloFinito(page);
	await expect(invia(page)).toBeEnabled();
	await expect(pillolaAi(page)).toHaveText(/Codex/);
	await mandaPrimoMessaggio(page, 'Ciao');
	await expect.poll(() => partitoCon(page)).toBe('codex');
	// e la prossima chat riparte da Codex
	expect(await page.evaluate(() => localStorage.getItem('reasonance-ultima-ai'))).toBe(
		'cli:codex:default'
	);
});

test("l'ultima usata ha perso l'accesso → la prima pronta, senza aspettare per sempre", async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance-ultima-ai', 'cli:qwen:default'));
	await tauri(page, { claude: { pronta: true, dopo: 600 }, qwen: { pronta: false } });
	await page.goto('/');
	await controlloFinito(page);
	await expect(pillolaAi(page)).toHaveText(/Claude/);
	await mandaPrimoMessaggio(page, 'Ciao');
	await expect.poll(() => partitoCon(page)).toBe('claude');
});

test('nel benvenuto «Usa Codex» è una scelta: la chat parte con Codex, non con Claude', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.removeItem('reasonance.benvenuto'));
	await tauri(page, { claude: { pronta: true }, codex: { pronta: true } });
	await page.goto('/');
	await page.getByRole('button', { name: 'Usa Codex' }).click();
	await expect(pillolaAi(page)).toHaveText(/Codex/);
	await mandaPrimoMessaggio(page, 'Ciao');
	await expect.poll(() => partitoCon(page)).toBe('codex');
});

test('nel benvenuto «usala lo stesso»: se il controllo sbaglia non si resta chiusi fuori', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.removeItem('reasonance.benvenuto'));
	await tauri(page, { qwen: { pronta: false } });
	await page.goto('/');
	// «Collega Qwen» apre la finestra (#200): chiusa senza collegare, compare «usala lo stesso»
	await page.getByRole('button', { name: 'Collega Qwen Code' }).click();
	const f = page.getByRole('dialog', { name: 'Collega Qwen Code' });
	await expect(f.getByRole('radiogroup', { name: 'Come accedi a Qwen Code' })).toBeVisible();
	await f.getByRole('button', { name: 'Chiudi' }).click();
	await expect(f).toBeHidden();
	await page.getByRole('button', { name: "L'ho già collegata: usala lo stesso" }).click();
	await expect(pillolaAi(page)).toHaveText(/Qwen/);
	await campo(page).fill('Ciao');
	await expect(invia(page)).toBeEnabled();
});

// Corsa dell'avvio (#373, giudizio-373-quater). Nell'app vera, `istruzioni` cadeva a caso su «Codex»: il menu «Chi lavora con
// te» si apre nel primo secondo, quando hanno risposto solo Claude e Codex; Antigravity risponde proprio mentre la mano va su
// Codex, la sua riga si inserisce sopra quella di Codex, e il tocco finiva su Antigravity (o, con la riga arrivata fra il tocco
// e il rilascio, andava perso e il menu restava aperto). Succedeva uguale sul main di prima (provato col suo binario: 14 volte su 24), non
// è del lavoro sugli account. Qui il controllo di Antigravity risponde quando lo decide la prova.
test.describe('le righe del menu non si muovono sotto la mano mentre i controlli finiscono', () => {
	const sotto = (page: Page, x: number, y: number) =>
		page.evaluate(
			([x, y]) => document.elementFromPoint(x!, y!)?.closest('.menu__voce')?.textContent ?? '',
			[x, y]
		);
	/** Apre il menu con Antigravity ancora in controllo, e dice dov'è la riga di Codex. */
	async function apriConAntigravityInControllo(page: Page) {
		await tauri(page, {
			claude: { pronta: true },
			codex: { pronta: true },
			antigravity: { pronta: true, trattieni: true }
		});
		await page.goto('/');
		await controlloFinito(page);
		await pillolaAi(page).click();
		const menu = page.getByRole('dialog', { name: 'Chi lavora con te' });
		const codex = menu.getByRole('button', { name: /^Codex/ });
		await expect(codex).toBeVisible();
		await expect(menu.getByRole('button', { name: /^Antigravity/ })).toHaveCount(0);
		const box = (await codex.boundingBox())!;
		return { menu, codex, x: box.x + box.width / 2, y: box.y + box.height / 2 };
	}

	test('Antigravity risponde mentre la mano va su Codex: Codex non si sposta e il clic va a Codex', async ({
		page
	}) => {
		const { menu, x, y } = await apriConAntigravityInControllo(page);
		await page.mouse.move(x, y);
		await liberaControllo(page, 'antigravity');
		// la riga di Antigravity c'è (in fondo), e sotto la mano c'è ancora Codex
		await expect(menu.getByRole('button', { name: /^Antigravity/ })).toBeVisible();
		expect(await sotto(page, x, y)).toContain('Codex');
		await page.mouse.click(x, y);
		await expect(pillolaAi(page)).toHaveText(/Codex/);
		await expect(menu).toBeHidden();
	});

	test('la riga arriva fra il tocco e il rilascio: il clic non si perde, il menu si chiude con Codex', async ({
		page
	}) => {
		const { menu, x, y } = await apriConAntigravityInControllo(page);
		await page.mouse.move(x, y);
		await page.mouse.down();
		await liberaControllo(page, 'antigravity');
		await expect(menu.getByRole('button', { name: /^Antigravity/ })).toBeVisible();
		await page.mouse.up();
		await expect(pillolaAi(page)).toHaveText(/Codex/);
		await expect(menu).toBeHidden();
	});

	test('alla prossima apertura Antigravity è al suo posto, fra Claude e Codex', async ({
		page
	}) => {
		const { menu, x, y } = await apriConAntigravityInControllo(page);
		await liberaControllo(page, 'antigravity');
		await expect(menu.getByRole('button', { name: /^Antigravity/ })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(menu).toBeHidden();
		await pillolaAi(page).click();
		const righe = menu.locator('.menu__voce b');
		await expect(righe).toHaveText(['Claude', 'Antigravity', 'Codex']);
		expect(await sotto(page, x, y)).toContain('Antigravity');
	});

	test.describe('telefono', () => {
		test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

		test('il foglio cresce verso l’alto: le AI nuove aspettano la prossima apertura, e il tocco va a Codex', async ({
			page
		}) => {
			const { menu, x, y } = await apriConAntigravityInControllo(page);
			await liberaControllo(page, 'antigravity');
			// il foglio non cambia: due fotogrammi dopo la risposta, Antigravity non c'è e Codex è dov'era
			await page.evaluate(
				() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))
			);
			await expect(menu.getByRole('button', { name: /^Antigravity/ })).toHaveCount(0);
			expect(await sotto(page, x, y)).toContain('Codex');
			await page.touchscreen.tap(x, y);
			await expect(pillolaAi(page)).toHaveText(/Codex/);
			await expect(menu).toBeHidden();
			// riaperto, c'è
			await pillolaAi(page).tap();
			await expect(menu.getByRole('button', { name: /^Antigravity/ })).toBeVisible();
		});
	});
});
