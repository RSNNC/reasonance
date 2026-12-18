import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { aspettaIPassaggi } from '@reasonance/a11y/playwright';
import { allaCasaConIProgetti } from './aiuti';
import { computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';

// #423 «sta cosa non c'è» (design system `percorso-v1.8.26`): il confine fra la chat e la parte destra c'è anche nella casa, la prima
// cosa che si vede aprendo l'app. Lì a destra ci sono «I tuoi progetti», non un risultato: stessa misura ricordata (la chiave
// `reasonance-colonna`), stessa tastiera, niente «Mostra solo la chat» né Ctrl B (non c'è niente da nascondere); a destra il limite è
// `--progetti-minimo`, e la chat non salta passando dalla casa al lavoro e ritorno. Da fermo il confine si vede: una riga sottile e una
// pastiglia. Mentre il confine è preso nessun trascinamento del sistema parte da sotto di lui (la miniatura di una tessera è un'immagine).
// Il movimento lo prova `aspetto/arrivo.spec.ts`, i luoghi `aspetto/luoghi.spec.ts`, la tastiera di chi non vede `personas/tastiera-lettore`,
// e l'app vera `e2e-tauri/specs/colonne.e2e.js` e `giornata-tipo.e2e.js`.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/confine-423');
test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

/** Un progetto con una chat già fatta: la casa mostra la sua tessera. */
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

async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await aspettaIPassaggi(page);
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

/** La casa: l'app appena aperta, con un progetto che ha già una chat (la sua tessera). */
async function apri(page: Page, { memoria = {} }: { memoria?: Record<string, string> } = {}) {
	const errori = erroriDellaPagina(page);
	await page.addInitScript((m) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		for (const [k, v] of Object.entries(m)) localStorage.setItem(k, v);
	}, memoria);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		fotoDellaPagina: true,
		chatSalvate: [CHAT_DEL_PROGETTO]
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	// la casa con «I tuoi progetti»: dal menu del progetto (la chat salvata ha la sua scena; Ctrl N la lascerebbe nel suo progetto, #426)
	await allaCasaConIProgetti(page);
	return errori;
}

async function chiedi(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

const confine = (page: Page) => page.getByRole('separator', { name: 'Larghezza della chat' });
const nascondi = (page: Page) => page.getByRole('button', { name: 'Mostra solo la chat' });
const progetti = (page: Page) => page.getByRole('region', { name: 'I tuoi progetti' });
const scena = (page: Page) => page.locator('html').getAttribute('data-scena');
const nascosto = (page: Page) =>
	page.evaluate(() => document.documentElement.hasAttribute('data-senza-risultato'));
const memoria = (page: Page, chiave: string) =>
	page.evaluate((k) => localStorage.getItem(k), chiave);
/** La larghezza vera della chat: la prima colonna del corpo. */
const larghezzaChat = (page: Page) =>
	page.evaluate(
		() =>
			parseFloat(getComputedStyle(document.querySelector('.app__corpo')!).gridTemplateColumns) || 0
	);
const larghezzaProgetti = (page: Page) =>
	page.evaluate(() => document.querySelector('.casa__progetti')!.getBoundingClientRect().width);

/** Un trascinamento col mouse vero, passo per passo, dal punto in cui il confine ha la pastiglia (o all'altezza `y`). */
async function trascina(page: Page, dx: number, passi: number, alla?: number): Promise<void> {
	const b = (await confine(page).boundingBox())!;
	const x = b.x + b.width / 2;
	const y = alla ?? b.y + b.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.waitForTimeout(250); // fermo un momento prima di muoversi, come chi afferra
	await page.mouse.move(x + dx, y, { steps: passi });
	await page.mouse.up();
}

test('nella casa il confine c’è e si vede da fermo: nome, valore, riga e pastiglia; «Mostra solo la chat» no', async ({
	page
}) => {
	const errori = await apri(page);
	await expect(confine(page)).toBeVisible();
	await expect(confine(page)).toHaveAttribute('role', 'separator');
	await expect(confine(page)).toHaveAttribute('aria-orientation', 'vertical');
	// regola l'inizio della chat nuova, non la conversazione (che nella casa non c'è)
	await expect(confine(page)).toHaveAttribute('aria-controls', 'casa-inizio');
	await expect(page.locator('#casa-inizio')).toBeAttached();
	await expect(confine(page)).toHaveAttribute('aria-valuenow', '30');
	await expect(confine(page)).toHaveAttribute('aria-valuemin', '19');
	await expect(confine(page)).toHaveAttribute('aria-valuemax', '71');
	await expect(confine(page)).toHaveAttribute('aria-valuetext', /30 per cento/);
	// nella casa non c'è un risultato da nascondere
	await expect(nascondi(page)).toHaveCount(0);
	// da fermo si vede: la riga sottile su un pixel intero e la pastiglia piena (il disegno, #423)
	const segni = await confine(page).evaluate((el) => {
		const r = getComputedStyle(el, '::before');
		const p = getComputedStyle(el, '::after');
		return {
			riga: { larga: r.width, sinistra: r.left, fondo: r.backgroundColor, trasl: r.translate },
			pastiglia: { larga: p.width, alta: p.height, fondo: p.backgroundColor }
		};
	});
	expect(segni.riga.larga).toBe('1px');
	expect(segni.riga.trasl, 'la riga non è traslata: starebbe a mezzo pixel').toBe('none');
	expect(Number.parseFloat(segni.riga.sinistra) % 0.5, 'a metà pixel intero o a un pixel').toBe(0);
	expect(segni.riga.fondo).not.toBe('rgba(0, 0, 0, 0)');
	expect(segni.pastiglia).toMatchObject({ larga: '6px', alta: '56px' });
	expect(segni.pastiglia.fondo).not.toBe('rgba(0, 0, 0, 0)');
	await foto(page, 'casa-confine-a-riposo');
	expect(errori).toEqual([]);
});

test('con la tastiera il confine sta fra la chat e i progetti: dal campo Tab lo trova prima della prima tessera, e Maiusc+Tab da lì ci torna', async ({
	page
}) => {
	await apri(page);
	await campo(page).focus();
	const giro: string[] = [];
	for (let i = 0; i < 20; i++) {
		await page.keyboard.press('Tab');
		giro.push(
			await page.evaluate(() => {
				const a = document.activeElement as HTMLElement;
				if (a.getAttribute('role') === 'separator') return 'confine';
				return a.closest('.casa__progetti') ? 'tessera' : (a.getAttribute('aria-label') ?? 'altro');
			})
		);
		if (giro.includes('tessera')) break;
	}
	expect(giro, giro.join(' | ')).toContain('confine');
	expect(giro.indexOf('confine'), 'il confine viene prima di «I tuoi progetti»').toBeLessThan(
		giro.indexOf('tessera')
	);
	expect(giro[giro.indexOf('confine') + 1], 'subito dopo, la prima tessera').toBe('tessera');
	// indietro: dalla prima tessera si torna al confine
	await page.keyboard.press('Shift+Tab');
	await expect(confine(page)).toBeFocused();
	// e col fuoco sul confine le frecce lo spostano, senza lasciarlo
	const prima = await larghezzaChat(page);
	await page.keyboard.press('ArrowRight');
	expect(await larghezzaChat(page)).toBe(prima + 72);
	await expect(confine(page)).toBeFocused();
});

test('la tastiera sul confine della casa: frecce, Maiusc, Home e Fine ai limiti; Invio e Ctrl B non fanno niente; il doppio clic torna alla misura di serie', async ({
	page
}) => {
	await apri(page);
	await confine(page).focus();
	const serie = await larghezzaChat(page);
	expect(serie).toBe(432);
	await page.keyboard.press('ArrowRight');
	expect(await larghezzaChat(page)).toBe(serie + 72); // il 5% di 1440
	await page.keyboard.press('Shift+ArrowRight');
	expect(await larghezzaChat(page)).toBe(serie + 72 + 288); // il 20%
	await page.keyboard.press('End');
	// a destra il limite è `--progetti-minimo` (26 rem): «I tuoi progetti» non scendono sotto due colonne di tessere
	await expect.poll(() => larghezzaChat(page)).toBe(1440 - 416);
	expect(await larghezzaProgetti(page)).toBe(416);
	await expect(confine(page)).toHaveAttribute('aria-valuenow', '71');
	await page.keyboard.press('Home');
	await expect.poll(() => larghezzaChat(page)).toBe(272); // 17 rem
	await expect(confine(page)).toHaveAttribute('aria-valuenow', '19');
	// niente da nascondere: Invio e Ctrl B non fanno niente, né a vista né nella memoria
	await page.keyboard.press('Enter');
	await page.keyboard.press('Control+b');
	expect(await nascosto(page)).toBe(false);
	expect(await memoria(page, 'reasonance-risultato')).toBeNull();
	await expect(confine(page)).toBeVisible();
	expect(await larghezzaChat(page)).toBe(272);
	// ciò che la tastiera ha fatto si ricorda (in rem: segue la misura del testo)…
	expect(await memoria(page, 'reasonance-colonna')).toBe('17.000');
	// …e il doppio clic torna alla misura di serie e toglie la chiave
	await confine(page).dblclick();
	await expect.poll(() => larghezzaChat(page)).toBe(432);
	expect(await memoria(page, 'reasonance-colonna')).toBeNull();
});

test('col mouse il confine della casa si trascina fino in fondo, nei due versi, anche con una tessera che finisce sotto il punto premuto', async ({
	page
}) => {
	const errori = await apri(page);
	// il difetto trovato dal disegno: spostata la colonna, sotto il punto premuto c'è una tessera, e il browser fa partire il
	// trascinamento del sistema della sua miniatura (un'immagine): il gesto si interrompeva al primo movimento. Qui la tessera ha
	// una miniatura vera (un'immagine che si trascina da sé) proprio dove finisce il punto premuto
	await page.evaluate(() => {
		const figura = document.querySelector('.casa__progetti .tessera__figura') as HTMLElement;
		const img = document.createElement('img');
		img.alt = '';
		img.draggable = true;
		img.src =
			'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="gray"/></svg>';
		img.style.cssText = 'width:100%;height:100%;object-fit:cover';
		// un link attorno alla miniatura: ciò che si trascina da sé, come nel disegno (`<a class="tessera">`)
		const a = document.createElement('a');
		a.href = '#prova';
		a.style.cssText = 'display:block;width:100%;height:100%';
		a.append(img);
		figura.replaceChildren(a);
	});
	const b0 = await larghezzaChat(page);
	await trascina(page, 300, 20);
	await expect(confine(page)).not.toHaveAttribute('data-preso', '');
	expect(await larghezzaChat(page), 'arriva dove la mano lo porta').toBe(b0 + 300);
	expect(await memoria(page, 'reasonance-colonna')).toBe(((b0 + 300) / 16).toFixed(3));
	// verso sinistra, a piccoli passi, premendo all'altezza della miniatura: stringendo la chat la colonna dei progetti si allarga e sotto
	// il punto premuto finisce la tessera (il caso del difetto: il gesto finiva al primo movimento)
	const altezzaTessera = await page.evaluate(() => {
		const r = document.querySelector('.casa__progetti .tessera__figura')!.getBoundingClientRect();
		return r.top + r.height / 2;
	});
	// il primo passo del mouse sposta la colonna di più dei 24 px che separano il confine dalla tessera: già al primo movimento la
	// tessera è sotto il punto premuto (col trascinamento a piccoli passi il browser ha già deciso che non si trascina)
	await trascina(page, -150, 5, altezzaTessera);
	expect(await larghezzaChat(page), 'a sinistra, sopra una miniatura').toBe(b0 + 150);
	await trascina(page, 100, 30);
	expect(await larghezzaChat(page)).toBe(b0 + 250);
	// fino al limite a sinistra, e poi a destra fino al limite
	await trascina(page, -600, 30);
	expect(await larghezzaChat(page), 'il minimo è 17 rem').toBe(272);
	await trascina(page, 1500, 40);
	expect(await larghezzaChat(page), 'a destra il limite lascia ai progetti 26 rem').toBe(
		1440 - 416
	);
	await expect(page.locator('html')).not.toHaveAttribute('data-confine-preso', /.*/);
	await foto(page, 'casa-confine-al-limite-destro');
	expect(errori).toEqual([]);
});

test('mentre il confine è preso nessun trascinamento del sistema parte; senza il confine preso, sì (le immagini e i file si trascinano)', async ({
	page
}) => {
	await apri(page);
	const dragstart = (page: Page) =>
		page.evaluate(() => {
			const t = document.querySelector('.casa__progetti .tessera') as HTMLElement;
			const e = new DragEvent('dragstart', { bubbles: true, cancelable: true });
			t.dispatchEvent(e);
			return e.defaultPrevented;
		});
	expect(await dragstart(page), 'a confine libero il trascinamento non si tocca').toBe(false);
	const b = (await confine(page).boundingBox())!;
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
	await page.mouse.down();
	await page.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2, { steps: 4 });
	await expect(confine(page)).toHaveAttribute('data-preso', '');
	expect(await dragstart(page), 'a confine preso il trascinamento del sistema è annullato').toBe(
		true
	);
	await page.mouse.up();
	expect(await dragstart(page), 'lasciato il confine, torna com’era').toBe(false);
});

test('la chat non salta: la stessa larghezza dalla casa al lavoro, nel limite destro, e tornando alla casa', async ({
	page
}) => {
	const errori = await apri(page);
	// a metà strada
	await trascina(page, 200, 12);
	const scelta = await larghezzaChat(page);
	expect(scelta).toBe(632);
	await chiedi(page, 'Leggi il progetto');
	expect(await scena(page)).toBe('lavoro');
	await expect(page.getByRole('region', { name: 'Il risultato' })).toBeVisible();
	expect(await larghezzaChat(page), 'la prima richiesta non sposta il confine').toBe(scelta);
	await page.keyboard.press('Control+n');
	await expect(page.locator('html')).toHaveAttribute('data-scena', 'casa');
	expect(await larghezzaChat(page), 'tornando alla casa neanche').toBe(scelta);
	// al limite destro: la casa e il lavoro hanno lo stesso (la parte destra non scende sotto 26 rem né qui né lì)
	await confine(page).focus();
	await page.keyboard.press('End');
	await expect.poll(() => larghezzaChat(page)).toBe(1440 - 416);
	await chiedi(page, 'Aggiungi una pagina dei prezzi');
	expect(await larghezzaChat(page), 'al limite destro la chat non salta nel lavoro').toBe(
		1440 - 416
	);
	await expect(page.getByRole('separator', { name: 'Larghezza della chat' })).toHaveAttribute(
		'aria-controls',
		'turni'
	);
	// nel lavoro «Mostra solo la chat» c'è, e la casa non l'ha: il confine è un pezzo solo per l'occhio
	await expect(nascondi(page)).toBeVisible();
	await page.keyboard.press('Control+n');
	await expect(page.locator('html')).toHaveAttribute('data-scena', 'casa');
	await expect(nascondi(page)).toHaveCount(0);
	await expect(confine(page)).toHaveAttribute('aria-controls', 'casa-inizio');
	expect(errori).toEqual([]);
});

test('col risultato nascosto ricordato, nella casa il confine c’è lo stesso (a destra ci sono i progetti)', async ({
	page
}) => {
	await apri(page, { memoria: { 'reasonance-risultato': 'nascosto' } });
	await expect(confine(page)).toBeVisible();
	await expect(progetti(page)).toBeVisible();
	await confine(page).focus();
	await page.keyboard.press('ArrowRight');
	await expect(confine(page)).toBeFocused();
	expect(await larghezzaChat(page)).toBe(432 + 72);
});

test('la misura ricordata vale anche aprendo l’app sulla casa', async ({ page }) => {
	await apri(page, { memoria: { 'reasonance-colonna': '35' } });
	expect(await larghezzaChat(page)).toBe(560); // 35 rem
	await expect(confine(page)).toHaveAttribute('aria-valuenow', '39');
});

test('al telefono e nella finestra stretta niente cambia: nella casa il confine non c’è', async ({
	page
}) => {
	await apri(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(confine(page)).toBeHidden();
	await expect(progetti(page)).toBeVisible();
	await page.setViewportSize({ width: 700, height: 700 });
	await expect(confine(page)).toBeHidden();
	await page.setViewportSize({ width: 1440, height: 900 });
	await expect(confine(page)).toBeVisible();
});

// Il confine della casa nell'app è quello del disegno (`percorso-v1.8.26`): stessa posizione, stesse misure, stessi colori in ogni stato, nei due
// temi e alle misure dove si vede. Serve la pagina viva del percorso (E2E_PERCORSO, o http://127.0.0.1:4310): senza, la prova si salta.
const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4310/percorso/index.html';
for (const colore of ['light', 'dark'] as const)
	for (const misura of [
		{ w: 1440, h: 900 },
		{ w: 1366, h: 640 },
		{ w: 800, h: 600 }
	])
		test(`il confine della casa è quello del disegno: stessa posizione, misure e colori in ogni stato (${colore}, ${misura.w}x${misura.h})`, async ({
			page,
			browser
		}) => {
			const conPercorso = await page.request
				.get(PERCORSO, { timeout: 2000 })
				.then((r) => r.ok())
				.catch(() => false);
			test.skip(!conPercorso, 'la pagina viva del percorso non risponde');
			test.setTimeout(120_000);
			await page.setViewportSize({ width: misura.w, height: misura.h });
			await page.emulateMedia({ colorScheme: colore });
			await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
			await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
			await page.goto('/');
			await expect(campo(page)).toBeVisible();
			const ctx = await browser.newContext({
				viewport: { width: misura.w, height: misura.h },
				colorScheme: colore,
				reducedMotion: 'reduce'
			});
			const p = await ctx.newPage();
			await p.goto('about:blank');
			await p.goto(`${PERCORSO}#casa-colonna-serie`);
			await p.waitForTimeout(3000);
			await expect(p.locator('[data-confine]')).toBeVisible();
			const leggi = (pg: Page) =>
				pg.locator('[data-confine]').evaluate((el) => {
					const r = el.getBoundingClientRect();
					const pe = (ps: '::before' | '::after') => {
						const s = getComputedStyle(el, ps);
						return [
							s.width,
							s.height,
							s.left,
							s.top,
							s.translate,
							s.backgroundColor,
							s.boxShadow,
							s.borderRadius,
							s.insetBlockStart,
							s.insetBlockEnd
						].join(' | ');
					};
					return {
						x: Math.round(r.x),
						y: Math.round(r.y),
						w: Math.round(r.width),
						riga: pe('::before'),
						pastiglia: pe('::after'),
						colore: getComputedStyle(el).color
					};
				});
			const stati: [string, (pg: Page) => Promise<void>][] = [
				['a riposo', async () => {}],
				[
					'sopra',
					async (pg) => {
						const b = (await pg.locator('[data-confine]').boundingBox())!;
						await pg.mouse.move(b.x + b.width / 2, b.y + 120);
						await pg.waitForTimeout(700);
					}
				],
				[
					'preso',
					async (pg) => {
						await pg.mouse.down();
						await pg.mouse.move(500, 200, { steps: 3 });
						await pg.waitForTimeout(400);
					}
				],
				[
					'col fuoco',
					async (pg) => {
						await pg.mouse.up();
						await pg.mouse.move(5, 5);
						await pg.locator('[data-confine]').focus();
						await pg.keyboard.press('Shift+Tab');
						await pg.keyboard.press('Tab');
						await pg.waitForTimeout(400);
					}
				]
			];
			for (const [nome, vai] of stati) {
				await vai(page);
				await vai(p);
				const app = await leggi(page);
				const disegno = await leggi(p);
				expect(app, `il confine nello stato «${nome}» è quello del disegno`).toEqual({
					...disegno
				});
			}
			await ctx.close();
		});
