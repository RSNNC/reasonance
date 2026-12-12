import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { benvenutoVisto, campo, chiudiImpostazioni, impostazioni } from './aiuti';
import { computer } from './personas/computer';

// «Reasonance fra gli autori dei commit» (10/12/2026): quando un'AI lanciata da Reasonance salva il lavoro con git, il messaggio del
// commit finisce con «Co-authored-by: Reasonance». La logica (`coautore.rs`) la provano cargo e tauri-adapter.test.ts; qui il posto:
// la riga di Impostazioni › Progetti (design system `percorso-v1.8.19`, F24 di CONTENUTI.md), come la usa una persona. L'interruttore è
// acceso di serie, si legge col lettore di schermo (il nome è il titolo, la descrizione è la nota), si spegne con la tastiera, la scelta
// resta dopo un ricaricamento e arriva alla prossima AI che parte (`agent_start`, `coautore`). Le frasi sono provvisorie (Codex le
// riscrive): le prove le dicono in una costante sola.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/coautore');
const CHIAVE = 'reasonance-coautore';
const TITOLO = 'Reasonance fra gli autori dei commit';
const NOTA =
	"Quando l'AI salva il lavoro con Git, Reasonance compare come coautore accanto a te. Vale per le chat che cominci da ora.";

async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`), animations: 'disabled' });
}

const finestra = (page: Page) => page.getByRole('dialog', { name: 'Impostazioni' });
const progetti = (page: Page) => finestra(page).getByRole('region', { name: 'Progetti' });
const interruttore = (page: Page) => progetti(page).getByRole('switch', { name: TITOLO });
const salvata = (page: Page) => page.evaluate((k) => localStorage.getItem(k), CHIAVE);

/**
 * Le Impostazioni sulla sezione Progetti, come le apre una persona: dall'app (non dal banco `/dev/settings`, che non carica le scelte
 * salvate: `preferences.init()` lo fa la finestra). Con la tastiera al computer, dal menu del nome del progetto al telefono.
 */
async function apriProgetti(page: Page, { telefono = false } = {}): Promise<void> {
	await page.addInitScript(benvenutoVisto);
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await vaiAProgetti(page, { telefono });
}

async function vaiAProgetti(page: Page, { telefono = false } = {}): Promise<void> {
	if (telefono) {
		await page.locator('.testata__progetto').tap();
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: /^Impostazioni/ })
			.tap();
	} else {
		await campo(page).focus();
		await page.keyboard.press('Control+,');
	}
	await expect(finestra(page)).toBeVisible();
	const progettiBtn = finestra(page)
		.getByRole('navigation', { name: 'Sezioni' })
		.getByRole('button', { name: 'Progetti' });
	await (telefono ? progettiBtn.tap() : progettiBtn.click());
	await expect(progetti(page)).toBeVisible();
}

test.use({ reducedMotion: 'reduce' });

test('Impostazioni › Progetti: la riga c’è, sotto la cartella, accesa di serie, nominata dal titolo e descritta dalla nota', async ({
	page
}) => {
	await apriProgetti(page);
	const sw = interruttore(page);
	await expect(sw).toBeVisible();
	// accesa di serie: la persona non ha scelto niente, e il computer non ha scritto niente
	await expect(sw).toBeChecked();
	expect(await salvata(page)).toBeNull();
	// il lettore di schermo: il nome è il titolo, la descrizione è la nota (e solo quella)
	await expect(sw).toHaveAccessibleName(TITOLO);
	await expect(sw).toHaveAccessibleDescription(NOTA);
	// il posto: sotto «Cartella dei progetti», non sopra
	const cartella = progetti(page).getByText('Cartella dei progetti', { exact: true });
	const [c, i] = await Promise.all([cartella.boundingBox(), sw.boundingBox()]);
	expect(i!.y, 'la riga nuova sta sotto la cartella').toBeGreaterThan(c!.y + c!.height);
	// a computer l'interruttore sta a destra del testo, in mezzo alla sua altezza (non cade sotto, solo, a sinistra)
	const nota = progetti(page).locator('#coautore-nota');
	const n = (await nota.boundingBox())!;
	expect(i!.x, 'l’interruttore sta a destra della nota').toBeGreaterThan(n.x + n.width - 1);
	await expectNoPageA11yViolations(page);
	await foto(page, '01-acceso-1280');
});

test('spegnerla: resta spenta dopo un ricaricamento; riaccesa, resta accesa', async ({ page }) => {
	await apriProgetti(page);
	await interruttore(page).uncheck();
	await expect(interruttore(page)).not.toBeChecked();
	expect(await salvata(page)).toBe('false');
	await foto(page, '02-spento-1280');

	await page.reload();
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await vaiAProgetti(page);
	await expect(interruttore(page)).not.toBeChecked();

	await interruttore(page).check();
	await expect(interruttore(page)).toBeChecked();
	expect(await salvata(page)).toBe('true');
	await page.reload();
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await vaiAProgetti(page);
	await expect(interruttore(page)).toBeChecked();
});

test('da tastiera: Tab fino all’interruttore con l’anello visibile, Spazio e Invio lo cambiano, il fuoco resta lì', async ({
	page
}) => {
	await apriProgetti(page);
	const sw = interruttore(page);
	await finestra(page)
		.getByRole('navigation', { name: 'Sezioni' })
		.getByRole('button', { name: 'Progetti' })
		.focus();
	const suInterruttore = () =>
		page.evaluate(
			() => document.activeElement?.getAttribute('aria-labelledby') === 'coautore-titolo'
		);
	for (let i = 0; i < 20 && !(await suInterruttore()); i++) await page.keyboard.press('Tab');
	expect(await suInterruttore(), 'con Tab il fuoco arriva all’interruttore').toBe(true);
	await expect(sw).toBeFocused();
	expect(
		await sw.evaluate((el) => el.matches(':focus-visible')),
		'l’anello del fuoco si vede'
	).toBe(true);
	await foto(page, '03-fuoco-1280');

	await page.keyboard.press('Space');
	await expect(sw).not.toBeChecked();
	await expect(sw).toBeFocused();
	expect(await salvata(page)).toBe('false');
	await page.keyboard.press('Enter');
	await expect(sw).toBeChecked();
	await expect(sw).toBeFocused();
	expect(await salvata(page)).toBe('true');
	// Esc chiude la finestra: la scelta non si perde e non c'è niente da confermare
	await page.keyboard.press('Space');
	await page.keyboard.press('Escape');
	await expect(finestra(page)).toBeHidden();
	expect(await salvata(page)).toBe('false');
});

test('al telefono (390 px): si tocca, sta nella finestra, la pagina non scorre di lato', async ({
	browser
}) => {
	const contesto = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		reducedMotion: 'reduce'
	});
	const page = await contesto.newPage();
	await apriProgetti(page, { telefono: true });
	const sw = interruttore(page);
	await sw.scrollIntoViewIfNeeded();
	const b = (await sw.boundingBox())!;
	expect(b.x, 'l’interruttore sta nella finestra').toBeGreaterThanOrEqual(0);
	expect(b.x + b.width).toBeLessThanOrEqual(390);
	await expect(sw).toBeChecked();
	await sw.tap();
	await expect(sw).not.toBeChecked();
	expect(await salvata(page)).toBe('false');
	expect(
		await page.evaluate(
			() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
		),
		'la pagina scorre di lato'
	).toBe(false);
	await expectNoPageA11yViolations(page);
	await foto(page, '04-spento-390');
	await contesto.close();
});

// il lancio: la scelta arriva alla prossima AI che parte. Un IPC Tauri finto rende vero `inTauri()`; `agent_start` registra i suoi argomenti.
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
				if (cmd === 'agent_start') return Promise.resolve(null);
				if (cmd === 'archivio_carica') return Promise.resolve({ chats: [], bozze: {}, illeggibili: [] });
				return Promise.resolve(null);
			}
		};
	`);
}

const avvio = (page: Page) =>
	page.evaluate(
		() =>
			(
				window as unknown as { __calls: { cmd: string; args?: Record<string, unknown> }[] }
			).__calls.find((x) => x.cmd === 'agent_start')?.args ?? null
	);

async function primoMessaggio(page: Page): Promise<void> {
	await campo(page).fill('Il mio sito');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
}

test('l’AI che parte: accesa di serie lo dice al lato Rust; spenta dalle Impostazioni, parte senza', async ({
	browser
}) => {
	// di serie (la persona non ha toccato niente): coautore acceso
	const a = await browser.newPage();
	await a.addInitScript(benvenutoVisto);
	await installaTauri(a);
	await a.goto('/');
	await primoMessaggio(a);
	await expect.poll(() => avvio(a)).not.toBeNull();
	expect((await avvio(a))!.coautore, 'di serie il commit porta Reasonance').toBe(true);
	await a.close();

	// la persona la spegne dalle Impostazioni, prima di una chat nuova: l'AI parte senza
	const b = await browser.newPage();
	await b.addInitScript(benvenutoVisto);
	await installaTauri(b);
	await b.goto('/');
	await expect(campo(b)).toBeVisible();
	await impostazioni(b, 'Progetti');
	await interruttore(b).uncheck();
	await chiudiImpostazioni(b);
	await primoMessaggio(b);
	await expect.poll(() => avvio(b)).not.toBeNull();
	expect((await avvio(b))!.coautore, 'spenta: l’AI parte senza').toBe(false);
	await b.close();
});

// Un difetto visto guardando (percorso-v1.8.19, NOTE «Un difetto trovato guardando»): col testo al 200% e a 390 px il percorso della cartella non ci sta in una
// riga. Doveva andare a capo, non allargare il pannello, e non nel mezzo di un nome: dopo una barra. Con la sola regola `overflow-wrap` «Reasonance» si spezzava.
test('al telefono col testo al 200%: il percorso della cartella va a capo dopo una barra, e «Progetti» non scorre di lato', async ({
	browser
}) => {
	const contesto = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		reducedMotion: 'reduce'
	});
	const page = await contesto.newPage();
	await page.addInitScript(() => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-font-size', 'double');
	});
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await vaiAProgetti(page, { telefono: true });
	const percorso = progetti(page).locator('.percorso');
	await expect(percorso).toHaveText(/^\/home\/.+\/projects$/);
	// un punto di capo dopo ogni barra: il testo copiato non cambia, e a capo si va solo lì (mai dentro un nome)
	const barre = (await percorso.innerText()).split('/').length - 1;
	await expect(percorso.locator('wbr')).toHaveCount(barre);
	const capiDentroUnNome = await percorso.evaluate((el) => {
		const testo: { c: string; top: number }[] = [];
		const giro = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		for (let n = giro.nextNode() as Text | null; n; n = giro.nextNode() as Text | null)
			for (let i = 0; i < n.data.length; i++) {
				const r = document.createRange();
				r.setStart(n, i);
				r.setEnd(n, i + 1);
				testo.push({ c: n.data[i]!, top: r.getBoundingClientRect().top });
			}
		return testo.filter(
			(x, i) => i > 0 && x.top > testo[i - 1]!.top + 2 && testo[i - 1]!.c !== '/'
		);
	});
	expect(capiDentroUnNome, 'a capo nel mezzo di un nome').toEqual([]);
	const diLato = await page.evaluate(() => {
		const c = document.querySelector('.impostazioni__corpo')!;
		return c.scrollWidth > c.clientWidth + 1;
	});
	expect(diLato, 'il pannello Progetti scorre di lato').toBe(false);
	await foto(page, '08-percorso-390-testo200');
	await contesto.close();
});

// Un secondo difetto, che la v1.8.19 aveva chiuso solo a riposo (giudizio, difetto 1; percorso-v1.8.20): dopo «Cambia…» compare «Rimetti quella predefinita»; era un comando che non andava a capo
// (largo 344 px a testo 200%) e allargava il pannello «Progetti» di 18-88 px a 320-390 px: la frase in testa, i comandi e la riga nuova uscivano a destra e si tagliavano. Il computer finto sa cambiare
// la cartella (`radiceProgetti.scelta`); nel browser senza Tauri quei comandi non ci sono.
for (const larghezza of [320, 360, 390]) {
	test(`dopo «Cambia…» col testo al 200% a ${larghezza} px: «Rimetti quella predefinita» va a capo e «Progetti» non scorre di lato`, async ({
		browser
	}) => {
		const contesto = await browser.newContext({
			viewport: { width: larghezza, height: 844 },
			hasTouch: true,
			isMobile: true,
			reducedMotion: 'reduce'
		});
		const page = await contesto.newPage();
		await page.addInitScript(() => {
			localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-font-size', 'double');
		});
		await computer(page, {
			cli: { claude: { installata: true, collegata: true } },
			radiceProgetti: { scelta: "/home/persona/Documenti/Lavori con l'AI" }
		});
		await page.goto('/');
		await expect(campo(page)).toBeVisible();
		await vaiAProgetti(page, { telefono: true });
		const rimetti = progetti(page).getByRole('button', { name: 'Rimetti quella predefinita' });
		await expect(rimetti).toHaveCount(0); // a riposo la cartella è quella di serie
		await progetti(page).getByRole('button', { name: 'Cambia…' }).tap();
		await expect(rimetti).toBeVisible();
		await expect(progetti(page).locator('.percorso')).toContainText("Lavori con l'AI");

		const m = await page.evaluate(() => {
			const corpo = document.querySelector('.impostazioni__corpo')!;
			const c = corpo.getBoundingClientRect();
			const tagliati = [
				...document.querySelectorAll(
					'.imp-pannello .comando, .imp-pannello [role="switch"], .imp-pannello .impostazioni__frase'
				)
			]
				.filter((e) => e.getBoundingClientRect().width > 0)
				.filter((e) => {
					const r = e.getBoundingClientRect();
					return r.right > c.right + 1 || r.left < c.left - 1 || e.scrollWidth > e.clientWidth + 1;
				})
				.map((e) => (e.textContent || e.getAttribute('aria-labelledby') || '').trim().slice(0, 40));
			// il corpo della finestra e il pannello: il pannello può essere più largo del corpo senza che il corpo scorra (il resto cade nel suo margine)
			const pannello = document.querySelector('.imp-pannello')!;
			return {
				lato: Math.max(
					corpo.scrollWidth - corpo.clientWidth,
					pannello.scrollWidth - pannello.clientWidth
				),
				tagliati
			};
		});
		expect(m.lato, 'il pannello scorre di lato').toBeLessThanOrEqual(0);
		expect(m.tagliati, 'testi o comandi tagliati al bordo').toEqual([]);
		// l'interruttore della riga nuova resta raggiungibile, intero, scorrendo il pannello in verticale
		await interruttore(page).scrollIntoViewIfNeeded();
		await expect(interruttore(page)).toBeInViewport({ ratio: 1 });
		await foto(page, `09-cartella-cambiata-${larghezza}-testo200`);
		await contesto.close();
	});
}
