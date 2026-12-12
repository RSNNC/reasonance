import { test, expect, type Page } from '@playwright/test';
import { dividiNome } from '../../src/lib/file/percorsi';
import { computer } from '../personas/computer';
import { campo, conversazione, erroriDellaPagina } from '../personas/percorsi';

/**
 * Il nome del file nella testata del lettore (revisione estetica del 07/12/2026, c P10 → `percorso-v1.8.11`, B9 del porto). Prima il
 * nome perdeva qualche pixel mentre la cartella ne aveva ancora («04.j…» a 1440 con la cartella a 76 px; a 390 anche «index.html»,
 * «cane.png»): la sua quota di restringimento era piccola ma non zero. Ora il nome tiene la sua misura e si accorcia prima la
 * cartella; solo se il nome da solo non entra si taglia, a metà: l'inizio con i puntini e la fine (gli ultimi quattro caratteri
 * prima dell'estensione e l'estensione) sempre intera. Il lettore di schermo legge il nome intero, una volta.
 *
 * Il nome è in due pezzi (`.lettore__nome-inizio`, `.lettore__nome-fine`, disegno) più un `.solo-lettore` col nome intero.
 *
 * `E2E_PORTA=<porta> pnpm exec playwright test aspetto/nome-file-testata --workers=1`
 */

const CARTELLE = 'Foto della Sardegna del 2026 per il catalogo/Estate lunga/';
const LUNGO = '2026-08-11 Sardegna 04.pdf';
const CORTO = 'dati.csv';
const ROVINATO = { errore: 'il file è rovinato: non riesco a leggerlo' };

async function apri(page: Page) {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		documenti: { [`${CARTELLE}${LUNGO}`]: ROVINATO, [`${CARTELLE}${CORTO}`]: ROVINATO }
	});
	await page.goto('/');
	await campo(page).fill('Mostrami le anteprime dei documenti');
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	return errori;
}

/** Apre «La cartella» e il file chiesto, e dice com'è fatta la testata. */
async function testata(page: Page, nome: string, stretta: boolean) {
	// nella forma stretta (telefono, testo grande) il risultato è un foglio a tutto schermo: lo apre «La pagina» della testata
	if (!(await page.locator('#palco').isVisible()))
		await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).click();
	await page.locator('#palco').getByRole('tab', { name: 'La cartella' }).click();
	const vista = page.locator('#vista-cartella');
	// con l'albero chiuso (finestra piccola, telefono) lo si riapre per scegliere il file
	if ((await vista.getAttribute('data-senza-albero')) !== null || stretta)
		await vista.getByRole('button', { name: "Mostra l'albero dei file" }).click();
	await vista.locator('.albero__voce', { hasText: nome }).first().click();
	await expect(vista.locator('.lettore__nome')).toBeVisible();
	return misura(page);
}

/** Com'è fatta la testata adesso (di nuovo, se la finestra cambia misura). */
function misura(page: Page) {
	return page.locator('#vista-cartella').evaluate((v) => {
		const q = (s: string) => v.querySelector<HTMLElement>(s)!;
		const percorso = q('.lettore__percorso');
		const inizio = q('.lettore__nome-inizio');
		const fine = q('.lettore__nome-fine');
		const nomeEl = q('.lettore__nome');
		const cartelle = q('.lettore__cartelle');
		// quanto sarebbero larghi per intero (un clone fuori dal flusso, con lo stesso carattere: non dipende dal CSS in prova)
		const naturale = (el: HTMLElement, testo: string) => {
			const c = document.createElement('span');
			c.textContent = testo;
			c.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;left:0;top:0';
			const cs = getComputedStyle(el);
			c.style.font = cs.font;
			c.style.letterSpacing = cs.letterSpacing;
			el.parentElement!.append(c);
			const w = c.getBoundingClientRect().width;
			c.remove();
			return w;
		};
		const intero = (inizio.textContent ?? '') + (fine.textContent ?? '');
		return {
			percorsoLargo: percorso.clientWidth,
			cartelleLarga: cartelle.clientWidth,
			cartelleNaturale: naturale(cartelle, cartelle.textContent ?? ''),
			nomeLargo: nomeEl.getBoundingClientRect().width,
			nomeNaturale: naturale(nomeEl, intero),
			inizioTagliato: inizio.scrollWidth > inizio.clientWidth,
			fineIntera: fine.scrollWidth <= fine.clientWidth,
			fineTesto: fine.textContent,
			inizioTesto: inizio.textContent,
			nascosti: [inizio, fine].map((e) => e.getAttribute('aria-hidden')),
			perIlLettore: q('.lettore__nome .solo-lettore').textContent,
			puntini: getComputedStyle(inizio).textOverflow,
			scorreDiLato: document.documentElement.scrollWidth > innerWidth,
			testo: percorso.textContent
		};
	});
}

const MISURE = [
	{
		nome: '1440×900',
		width: 1440,
		height: 900,
		stretta: false,
		testo: false,
		stringe: [1440, 1300, 1200, 1100, 1000, 900, 820]
	},
	{
		nome: '1100×800',
		width: 1100,
		height: 800,
		stretta: false,
		testo: false,
		stringe: [1100, 1020, 940, 860]
	},
	{
		nome: '800×600',
		width: 800,
		height: 600,
		stretta: true,
		testo: false,
		stringe: [800, 760, 720]
	},
	{
		nome: '390×844',
		width: 390,
		height: 844,
		stretta: true,
		testo: false,
		stringe: [390, 360, 340]
	},
	{
		nome: '1366×768 col testo al 200%',
		width: 1366,
		height: 768,
		stretta: true,
		testo: true,
		stringe: [1366, 1200, 1000, 800]
	}
] as const;

for (const v of MISURE)
	test.describe(v.nome, () => {
		test.use({ viewport: { width: v.width, height: v.height } });
		test.beforeEach(async ({ page }) => {
			if (v.testo)
				await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
		});

		test('un nome breve non si accorcia mai, la cartella sì: la finestra si stringe e il nome tiene la sua misura (c P10)', async ({
			page
		}) => {
			const errori = await apri(page);
			await testata(page, CORTO, v.stretta);
			let incontratoIlRestringimento = false;
			for (const larghezza of v.stringe) {
				await page.setViewportSize({ width: larghezza, height: v.height });
				// la finestra ha cambiato misura: il lettore si assesta prima di misurare
				await page.waitForTimeout(150);
				const t = await misura(page);
				if (t.cartelleLarga < t.cartelleNaturale - 0.5) incontratoIlRestringimento = true;
				expect(
					t.nomeLargo,
					`a ${larghezza} px «${CORTO}» (largo ${t.nomeNaturale}) perde pixel mentre la cartella ne ha ancora (${t.cartelleLarga} su ${t.cartelleNaturale})`
				).toBeGreaterThanOrEqual(t.nomeNaturale - 0.5);
				expect(t.inizioTagliato, `a ${larghezza} px «${CORTO}» si chiude coi puntini`).toBe(false);
				expect(t.scorreDiLato).toBe(false);
			}
			expect(
				incontratoIlRestringimento,
				'a nessuna di queste larghezze la cartella si accorcia: la prova non guarda il caso del difetto'
			).toBe(true);
			expect(errori).toEqual([]);
		});

		test('un nome lungo si taglia a metà solo se da solo non entra: l’inizio coi puntini, la fine intera', async ({
			page
		}) => {
			await apri(page);
			const t = await testata(page, LUNGO, v.stretta);
			const { inizio, fine } = dividiNome(LUNGO);
			// i due pezzi sono quelli della regola, e insieme dicono il nome intero
			expect(t.inizioTesto).toBe(inizio);
			expect(t.fineTesto).toBe(fine);
			expect(fine).toBe('a 04.pdf');
			expect(t.fineIntera, 'la fine (gli ultimi 4 caratteri e l’estensione) è sempre intera').toBe(
				true
			);
			if (t.nomeNaturale <= t.percorsoLargo + 0.5)
				expect(t.inizioTagliato, 'il nome da solo entra: non si taglia').toBe(false);
			else {
				expect(t.inizioTagliato, 'il nome da solo non entra: l’inizio si chiude coi puntini').toBe(
					true
				);
				expect(t.puntini).toBe('ellipsis');
			}
			// prima della cartella: se il nome si taglia, la cartella non ha più niente da dare
			if (t.inizioTagliato) expect(t.cartelleLarga).toBeLessThanOrEqual(24);
			expect(t.scorreDiLato).toBe(false);
		});

		test('il lettore di schermo legge il nome intero, una volta', async ({ page }) => {
			await apri(page);
			const t = await testata(page, LUNGO, v.stretta);
			expect(t.perIlLettore).toBe(LUNGO);
			expect(t.nascosti, 'i due pezzi del disegno non si leggono').toEqual(['true', 'true']);
		});
	});
