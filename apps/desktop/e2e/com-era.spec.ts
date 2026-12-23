import { test, expect, type Page } from '@playwright/test';
import { aspettaIPassaggi, expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer, type Computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';
import { curvaNorma, inMs } from './aiuti';

// «Guarda com'era» (#387): ogni punto della linea ha la sua figurina, e la persona può guardare com'era il lavoro in
// quel momento (la pagina, la cartella) prima di tornarci. Qui il lato Rust lo recita il computer finto: i punti sono
// copie dei file finti del progetto, la foto della pagina è un'immagine di prova (`fotoDellaPagina`); i file veri, le
// figurine salvate e la pagina servita in sola lettura le provano `ripristino.rs` e `static-server`.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/com-era');
test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await aspettaIPassaggi(page); // la foto si fa a passaggi finiti: a metà di un'entrata la scheda è mezza sfumata
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

async function apri(page: Page, c: Partial<Computer> = {}): Promise<string[]> {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 60,
		fotoDellaPagina: true,
		...c
	});
	await page.goto('/');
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

const linea = (page: Page) => page.locator('section.linea');
const punti = (page: Page) => linea(page).locator('button.segno[data-punto]');
const adesso = (page: Page) => linea(page).locator('button.segno--adesso');
const scheda = (page: Page) => page.locator('#scheda[data-aperta]');
const palco = (page: Page) => page.locator('#palco');
const chip = (page: Page) => palco(page).locator('.anteprima__quando');
const tornaAdesso = (page: Page) =>
	palco(page).getByRole('button', { name: 'Torna ad adesso', exact: true });
const pagina = (page: Page) => page.locator('iframe.pagina__cornice.pagina__passato');
/** La foto della pagina arriva 1,8 secondi dopo la fine del turno (la pagina nuova si assesta). */
const aspettaLaFoto = (page: Page) =>
	expect(adesso(page).locator('.figura--foto img')).toBeVisible({ timeout: 8000 });

/** Due richieste: la pagina, poi «tutto rosso». Ne vengono tre punti di ripristino ma due punti sulla linea. */
async function dueRichieste(page: Page): Promise<void> {
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await aspettaLaFoto(page);
	await chiedi(page, 'Fai tutto rosso');
	await aspettaLaFoto(page);
}

test('la pagina arriva dopo «Fatto»: la figurina di adesso ha lo stesso la foto della pagina (#433)', async ({
	page
}) => {
	// il turno che accende soltanto un server finisce prima che la pagina sia pronta: la foto di fine turno si fa quando arriva
	const errori = await apri(page, { paginaInRitardoMs: 4500 });
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await expect(adesso(page).locator('.figura--foto img')).toBeVisible({ timeout: 12_000 });
	await expect(adesso(page).locator('.figura__vuota')).toHaveCount(0);
	expect(errori).toEqual([]);
});

test('ogni punto ha la sua figurina, e in fondo quella di adesso', async ({ page }) => {
	const errori = await apri(page);
	await dueRichieste(page);
	await expect(punti(page)).toHaveCount(2);
	await expect(linea(page)).not.toHaveAttribute('data-compatta', '');
	// la prima richiesta è partita dalla cartella vuota; la seconda, dalla pagina che la prima aveva fatto (la sua foto)
	await expect(punti(page).nth(0).locator('.figura__vuota')).toHaveAttribute(
		'data-t',
		'La cartella era ancora vuota.'
	);
	await expect(punti(page).nth(1).locator('.figura--foto img')).toBeVisible();
	await expect(adesso(page).locator('.figura--foto img')).toBeVisible();
	// la figurina è un disegno: fuori dal lettore di schermo e dal giro del Tab
	await expect(punti(page).nth(1).locator('.sito.figura')).toHaveAttribute('aria-hidden', 'true');
	await expect(punti(page).nth(1).locator('.sito.figura')).toHaveJSProperty('inert', true);
	await expect(punti(page).nth(1)).toHaveAttribute(
		'aria-label',
		/^\d\d:\d\d, prima di «Tutto rosso»\. Invio per vedere com'era$/
	);
	await expect(punti(page).nth(1)).toHaveAttribute('aria-pressed', 'false');
	// sotto ogni punto il titolo corto della richiesta (la regola del disegno, v1.8.6), mai la richiesta tagliata, mai i puntini;
	// quando fra mezz'ora lo spazio non basterebbe (due richieste a mezzo minuto una dall'altra) resta l'ora sola
	const sotto = await linea(page).locator('.segno__etichetta > span').allTextContents();
	expect(sotto.length).toBeGreaterThanOrEqual(1);
	for (const t of sotto) expect(['Pagina per il mio ristorante', 'Tutto rosso']).toContain(t);
	await expect(
		linea(page).locator('.segno__etichetta:not(.segno__etichetta--adesso) b')
	).toHaveText([/^\d\d:\d\d$/, /^\d\d:\d\d$/]);
	// la riga sopra la linea: il giorno e l'invito a fermarsi su un punto (nel disegno, con le figurine)
	await expect(linea(page).locator('.linea__giorno')).toHaveText(/^Oggi, \p{L}+ \d+ \p{L}+$/u);
	await expect(linea(page).locator('.linea__aiuto-testo')).toHaveText(
		"Fermati su un punto per vedere com'era, e tornarci"
	);
	await foto(page, '01-la-linea-con-le-figurine');
	await expectNoPageA11yViolations(page);
	expect(errori).toEqual([]);
});

test('guardare com’era: il chip, l’anello, la pagina di allora, e da lì si torna ad adesso', async ({
	page
}) => {
	const errori = await apri(page);
	await dueRichieste(page);

	// il secondo punto è «prima di Fai tutto rosso»: la pagina com'era, non ancora rossa
	await punti(page).nth(1).click();
	await expect(palco(page)).toHaveAttribute('data-passato', '');
	await expect(chip(page)).toHaveText(/^Com'era alle \d\d:\d\d$/);
	await expect(tornaAdesso(page)).toBeVisible();
	await expect(pagina(page)).toBeVisible();
	await expect(pagina(page)).toHaveAttribute('title', /^La pagina, com'era alle \d\d:\d\d$/);
	const dentro = page.frameLocator('iframe.pagina__passato');
	await expect(dentro.getByRole('heading', { name: 'Trattoria da Marta' })).toBeVisible();
	await expect(dentro.locator('h1.rosso')).toHaveCount(0);
	// la pagina di adesso non si tocca e non si raggiunge: sotto, spenta al fuoco e al lettore di schermo
	await expect(page.locator('iframe[title="La pagina, com\'è adesso"]')).toHaveJSProperty(
		'inert',
		true
	);
	// il punto e il suo turno dicono che è quello che si guarda; la testina va sul punto; i dopo sbiadiscono
	await expect(punti(page).nth(1)).toHaveAttribute('aria-pressed', 'true');
	await expect(conversazione(page).locator('li.turno[data-guardato]')).toHaveCount(1);
	await expect(linea(page).locator('.testina')).toHaveAttribute('data-passato');
	// «Adesso» non si spegne mai (nel disegno è la strada per tornare): né la figurina né la sua etichetta
	await expect(adesso(page)).not.toHaveAttribute('data-dopo');
	await expect(linea(page).locator('.segno__etichetta--adesso')).not.toHaveAttribute('data-dopo');
	await expect(adesso(page)).toHaveCSS('opacity', '1');
	await expect(linea(page).locator('.segno__etichetta--adesso')).toHaveCSS('opacity', '1');
	await expect(linea(page).locator('.segno__etichetta--adesso b')).toHaveCSS(
		'font-weight',
		/^(500|600|700)$/
	);
	// il punto guardato dice come tornare, non «Invio per vedere com'era» (che è ciò che sta già facendo)
	await expect(punti(page).nth(1)).toHaveAttribute(
		'aria-label',
		/lo stai guardando com'era\. Invio per tornare ad adesso$/
	);
	await foto(page, '02-guardato-la-pagina');
	// l'etichetta «dopo» (v1.8.6) non sfuma più: piena, l'ora in grigio e più sottile; la prova di contrasto la conta
	await expectNoPageA11yViolations(page);

	// il primo punto: la cartella era ancora vuota
	await punti(page).nth(0).click();
	await expect(chip(page)).toHaveText(/^Com'era alle \d\d:\d\d$/);
	await expect(palco(page).getByText(/la cartella era ancora vuota/)).toBeVisible();
	await expect(pagina(page)).toHaveCount(0);
	await foto(page, '03-guardato-la-cartella-vuota');

	// Esc torna ad adesso: il chip e il comando se ne vanno, la pagina di adesso è di nuovo viva
	// un Esc, una cosa sola: il primo chiude la scheda del punto, il secondo torna ad adesso
	await page.keyboard.press('Escape');
	await expect(scheda(page)).toHaveCount(0);
	await expect(palco(page)).toHaveAttribute('data-passato', '');
	await page.keyboard.press('Escape');
	await expect(palco(page)).not.toHaveAttribute('data-passato', '');
	await expect(chip(page)).toHaveCount(0);
	await expect(tornaAdesso(page)).toHaveCount(0);
	await expect(page.locator('iframe[title="La pagina, com\'è adesso"]')).toHaveJSProperty(
		'inert',
		false
	);
	await expect(linea(page).locator('.testina')).not.toHaveAttribute('data-passato');
	expect(errori).toEqual([]);
});

test('«Guarda com’era» dalla scheda del punto, con la tastiera; «Torna ad adesso» dalla testata', async ({
	page
}) => {
	const errori = await apri(page);
	await dueRichieste(page);

	// Tab nella linea: il fuoco arriva sull'ultimo punto, e la scheda si apre con la miniatura e i due comandi
	await punti(page).nth(1).focus();
	await expect(scheda(page)).toBeVisible();
	await expect(scheda(page).locator('.scheda__miniatura .sito.figura')).toBeVisible();
	await expect(scheda(page).getByRole('button', { name: "Guarda com'era" })).toBeVisible();
	await expect(scheda(page).getByRole('button', { name: 'Torna qui' })).toBeVisible();
	await foto(page, '04-la-scheda-con-la-miniatura');
	await page.keyboard.press('Tab');
	await expect(scheda(page).getByRole('button', { name: "Guarda com'era" })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(palco(page)).toHaveAttribute('data-passato', '');
	// sul punto che il risultato mostra, la scheda resta corta: niente miniatura, e il comando dice come tornare
	await expect(scheda(page).locator('.scheda__miniatura')).toHaveCount(0);
	await expect(scheda(page).getByRole('button', { name: 'Torna ad adesso' })).toBeVisible();
	await page.keyboard.press('Escape'); // chiude la scheda
	await expect(scheda(page)).toHaveCount(0);
	await expect(palco(page)).toHaveAttribute('data-passato', ''); // un Esc, una cosa sola
	await tornaAdesso(page).click();
	await expect(palco(page)).not.toHaveAttribute('data-passato', '');
	expect(errori).toEqual([]);
});

test('la cartella com’era: l’albero e i file di allora, e un file che allora non c’era lo dice', async ({
	page
}) => {
	const errori = await apri(page);
	await dueRichieste(page);
	await palco(page).getByRole('tab', { name: 'La cartella' }).click();
	const albero = palco(page).getByRole('tree');
	await expect(albero.getByRole('treeitem', { name: /stile\.css/ })).toBeVisible();
	await albero.getByRole('treeitem', { name: /stile\.css/ }).click();

	// com'era prima di «tutto rosso»: stile.css non c'era, index.html non era rosso
	await punti(page).nth(1).click();
	await expect(chip(page)).toBeVisible();
	await expect(palco(page).getByText(/questo file non c'era ancora/)).toBeVisible();
	await expect(albero.getByRole('treeitem', { name: /stile\.css/ })).toHaveCount(0);
	await albero.getByRole('treeitem', { name: /index\.html/ }).click();
	await expect(
		palco(page).getByRole('region', { name: /^Il file aperto, com'era alle/ })
	).toContainText('Trattoria da Marta');
	await expect(palco(page).getByRole('region')).not.toContainText('rosso');
	await foto(page, '05-la-cartella-com-era');

	// tornando ad adesso, il file di prima è di nuovo com'è
	await tornaAdesso(page).click();
	await expect(albero.getByRole('treeitem', { name: /stile\.css/ })).toBeVisible();
	expect(errori).toEqual([]);
});

test('«Il lavoro com’è adesso» ha le figurine dei file toccati dall’ultima richiesta', async ({
	page
}) => {
	const errori = await apri(page);
	await dueRichieste(page);
	await palco(page).getByRole('tab', { name: 'La cartella' }).click();
	const corpo = palco(page).getByRole('region', { name: "Il lavoro com'è adesso" });
	// un sito: la carta grande è il file toccato (il codice) e basta, come il percorso (`#fatto`); la colonna «L'ultima richiesta»
	// con i file cambiati è dei progetti senza sito, e non ripete lo stesso `index.html` (revisione estetica, c P9)
	await expect(corpo.locator('.esito__grande .sito.figura')).toBeVisible();
	await expect(corpo.locator('.esito__file')).toHaveCount(0);
	await expect(corpo.locator('.esito__grande', { hasText: 'index.html' })).toBeVisible();
	await foto(page, '06-il-lavoro-com-e-adesso');
	expect(errori).toEqual([]);
});

test('senza la foto (Windows, macOS) la figurina è il file di allora', async ({ page }) => {
	const errori = await apri(page, { fotoDellaPagina: false });
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await chiedi(page, 'Fai tutto rosso');
	await expect(punti(page)).toHaveCount(2);
	await expect(punti(page).nth(1).locator('.figura--codice')).toBeVisible();
	await expect(punti(page).nth(1).locator('.figura--foto')).toHaveCount(0);
	await expect(punti(page).nth(1).locator('.figura__nome')).toHaveAttribute('data-t', 'index.html');
	expect(errori).toEqual([]);
});

test('col testo al 200%: la linea resta punti e ore, «Guarda com’era» c’è e il chip sta nella testata', async ({
	page
}) => {
	await page.setViewportSize({ width: 1366, height: 768 });
	await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
	const errori = await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await chiedi(page, 'Fai tutto rosso');
	await expect(punti(page)).toHaveCount(2);
	// al 200% la finestra è bassa (24 rem): la linea è punti e ore, e le figurine restano nella scheda del punto (il disegno,
	// N5): la figurina non c'è nel punto e il punto è un segno piccolo, non un fotogramma
	await expect(punti(page).nth(1).locator('.segno__pagina')).toBeHidden();
	await expect(punti(page).nth(1).locator('.sito.figura')).toHaveCount(0);
	// le ore della linea restano sopra il campo della domanda (con la finestra che scorre il campo è attaccato in fondo e
	// ne tagliava a metà le ore: giudizio di «Guarda com'era», importante 4)
	// Dalla v1.8.41 (l'ora in basso, #354) la finestra di 768 px al 200% (24 rem) ha 68 px di più sotto la richiesta: l'ora del turno
	// a capo da sola sotto la riga dell'esito (la riga è piena) e lo spazio per la carta dei comandi in fondo alla lista. La richiesta
	// vince sulla linea (`sopraIlCampo`, Conversazione.svelte) e il riquadro delle ore sfiora il campo (6 px su 31): si legge ancora
	// per intero. Il difetto di «Guarda com'era» (importante 4) era la riga tagliata a metà: si chiede che se ne veda almeno
	// tre quarti. Il margine stretto va al disegno (nota nel diario di #354, foto sonda-200).
	await expect
		.poll(async () => {
			const ora = await linea(page).locator('.segno__etichetta').first().boundingBox();
			const campoDomanda = await page.locator('.conversazione__campo').boundingBox();
			return ora && campoDomanda ? (campoDomanda.y - ora.y) / ora.height : -1;
		})
		.toBeGreaterThanOrEqual(0.75);
	expect((await punti(page).nth(1).boundingBox())!.width).toBeLessThan(40);
	await punti(page).nth(1).click();
	// nella forma stretta (il testo grande) il punto apre il foglio, come al telefono: «Guarda com'era» lo dice il foglio
	await expect(scheda(page).getByRole('button', { name: "Guarda com'era" })).toBeVisible();
	await expect(palco(page)).not.toHaveAttribute('data-passato');
	await scheda(page).getByRole('button', { name: "Guarda com'era" }).click();
	await expect(palco(page)).toHaveAttribute('data-passato', '');
	// il risultato è a tutto schermo con questo testo (forma stretta): il chip e «Torna alla chat» ci sono
	await expect(chip(page)).toBeInViewport();
	await expect(palco(page).getByRole('button', { name: 'Torna alla chat' })).toBeInViewport();
	await foto(page, '07-testo-200');
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, 'scorre di lato').toBe(false);
	await palco(page).getByRole('button', { name: 'Torna alla chat' }).click();
	await expect(palco(page)).not.toHaveAttribute('data-passato', '');
	expect(errori).toEqual([]);
});

test('ricaricando la pagina mentre si guarda com’era si torna ad adesso, e i punti sono ancora lì', async ({
	page
}) => {
	const errori = await apri(page);
	await dueRichieste(page);
	await punti(page).nth(1).click();
	await expect(palco(page)).toHaveAttribute('data-passato', '');
	await page.reload();
	await expect(palco(page)).not.toHaveAttribute('data-passato');
	await expect(punti(page)).toHaveCount(2);
	// guardare di nuovo funziona dopo il ricaricamento (i punti vengono dalla chat salvata)
	await punti(page).nth(1).click();
	await expect(palco(page)).toHaveAttribute('data-passato', '');
	await expect(chip(page)).toHaveText(/^Com'era alle \d\d:\d\d$/);
	expect(errori).toEqual([]);
});

test('con la tastiera a passo svelto: Invio, Esc, Esc di fila non lasciano né la scheda né il passato aperti', async ({
	page
}) => {
	const errori = await apri(page);
	await dueRichieste(page);
	await punti(page).nth(1).focus();
	await expect(scheda(page)).toBeVisible();
	// senza aspettare niente: Tab, Invio (guarda), Esc (chiude la scheda), Esc (torna ad adesso)
	for (const tasto of ['Tab', 'Enter', 'Escape', 'Escape']) await page.keyboard.press(tasto);
	await expect(palco(page)).not.toHaveAttribute('data-passato', '');
	await expect(scheda(page)).toHaveCount(0);
	// e il fuoco sta dove la persona lo aveva, non nel vuoto
	await expect(punti(page).nth(1)).toBeFocused();
	// di nuovo, ma Esc subito dopo Invio (la pagina di allora ancora in arrivo)
	await page.keyboard.press('Enter');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Escape');
	await expect(palco(page)).not.toHaveAttribute('data-passato', '');
	expect(errori).toEqual([]);
});

// ---------- Il giudizio di «Guarda com'era» sull'app, con il movimento pieno (percorso-v1.8.6) ----------
test.describe('con il movimento pieno', () => {
	test.use({ reducedMotion: 'no-preference' });

	test('la scheda del punto, chiudendosi, sfuma con il suo contenuto: non si svuota di colpo', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		await punti(page).nth(1).hover();
		await expect(scheda(page)).toBeVisible();
		await expect(scheda(page).locator('.scheda__titolo')).toHaveText('Tutto rosso');
		await page.mouse.move(5, 5);
		// appena la scheda non è più «aperta» (data-aperta tolto) l'uscita è in corso: la scheda ha ancora ciò che diceva
		await page.waitForFunction(() => !document.querySelector('#scheda[data-aperta]'));
		const durante = await page.evaluate(() => {
			const s = document.querySelector<HTMLElement>('#scheda')!;
			return {
				figli: s.childElementCount,
				titolo: s.querySelector('.scheda__titolo')?.textContent ?? '',
				miniatura: !!s.querySelector('.scheda__miniatura'),
				opacita: parseFloat(getComputedStyle(s).opacity)
			};
		});
		expect(durante.titolo).toBe('Tutto rosso');
		expect(durante.figli).toBeGreaterThan(2);
		expect(durante.miniatura).toBe(true);
		expect(durante.opacita).toBeGreaterThan(0);
		expect(durante.opacita).toBeLessThan(1);
		await expect(scheda(page)).toHaveCount(0);
		expect(errori).toEqual([]);
	});

	test('dopo «Torna ad adesso» il fuoco sta sul punto che si guardava, e la scheda non si riapre da sola', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		// col mouse: il chip «Torna ad adesso» sparisce uscendo, il fuoco va sul punto (senza anello e senza scheda)
		await punti(page).nth(1).click();
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await page.mouse.move(5, 5);
		await tornaAdesso(page).click();
		await expect(palco(page)).not.toHaveAttribute('data-passato', '');
		await expect(punti(page).nth(1)).toBeFocused();
		await expect(scheda(page)).toHaveCount(0);
		// con Esc dal corpo della pagina: lo stesso
		await punti(page).nth(0).click();
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.mouse.move(5, 5);
		await expect(scheda(page)).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(palco(page)).not.toHaveAttribute('data-passato', '');
		await expect(punti(page).nth(0)).toBeFocused();
		expect(errori).toEqual([]);
	});

	test('Esc dentro la pagina di allora torna ad adesso; un messaggio di un’altra finestra non fa niente', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		await punti(page).nth(1).click();
		await expect(pagina(page)).toBeVisible();
		await page.mouse.move(5, 5);
		// non è la pagina di allora: il messaggio, mandato da noi stessi, non vale
		await page.evaluate(() =>
			window.postMessage({ type: 'reasonance:passato-esc' }, window.location.origin)
		);
		await page.waitForTimeout(300);
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		// la pagina di allora lo manda dal suo interno (il lato Rust le mette il ponte di una riga)
		const cornice = page.frames().find((f) => f.url().includes('/dev/com-era/'))!;
		await cornice.evaluate(() => parent.postMessage({ type: 'reasonance:passato-esc' }, '*'));
		await expect(palco(page)).not.toHaveAttribute('data-passato', '');
		expect(errori).toEqual([]);
	});

	test('col sito di adesso spento la pagina di allora si vede: il riquadro «spento» non la copre', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		// riaperta la chat, il sito di adesso non c'è più (il caso di chi riprende il lavoro del giorno prima)
		await page.reload();
		await expect(punti(page)).toHaveCount(2);
		const spento = palco(page).locator('.spento:not(.pagina__passato-nota)');
		await expect(spento).toBeVisible();
		// la cartella ha la sua pagina (l'agente l'ha scritta) e nessun sito è acceso: «Il sito è spento», con «Mostra il sito della cartella» (#426)
		await expect(palco(page).getByText('Il sito è spento', { exact: true })).toBeVisible();
		await punti(page).nth(1).click();
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await expect(pagina(page)).toBeVisible();
		await expect(spento).toBeHidden();
		await expect(palco(page).getByText('Il sito è spento', { exact: true })).toBeHidden();
		await expect(
			page
				.frameLocator('iframe.pagina__passato')
				.getByRole('heading', { name: 'Trattoria da Marta' })
		).toBeVisible();
		// tornando ad adesso il riquadro torna com'era
		await tornaAdesso(page).click();
		await expect(spento).toBeVisible();
		expect(errori).toEqual([]);
	});

	test('com’era, a cartella vuota, una riga quieta al centro: grigia e piccola, non un titolo nero (P4)', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		await punti(page).nth(0).click();
		const nota = palco(page).locator('.pagina__passato-vuoto');
		await expect(nota).toBeVisible();
		await expect(nota).toHaveText(/^Alle \d\d:\d\d la cartella era ancora vuota\.$/);
		// una riga sola: niente titolo grande, niente seconda frase
		await expect(palco(page).locator('.pagina__passato-nota')).toHaveCount(0);
		const stile = await nota.evaluate((e) => {
			const s = getComputedStyle(e);
			const r = e.getBoundingClientRect();
			const p = e.parentElement!.getBoundingClientRect();
			return {
				peso: Number(s.fontWeight),
				misura: parseFloat(s.fontSize),
				centro: Math.abs(r.left + r.width / 2 - (p.left + p.width / 2)) < 2,
				colore: s.color
			};
		});
		expect(stile.peso).toBeLessThanOrEqual(400);
		expect(stile.misura).toBeLessThanOrEqual(16);
		expect(stile.centro).toBe(true);
		expect(stile.colore).not.toBe('rgb(27, 26, 23)');
		expect(errori).toEqual([]);
	});

	test('com’era, se la pagina di allora non si carica: uno stato di Reasonance, mai la pagina d’errore del server (P18)', async ({
		page
	}) => {
		const errori = await apri(page);
		// il server risponde «404 Not Found» alla pagina di allora (il banco di prova di prima lo faceva senza accorgersene)
		await page.route('**/dev/com-era/**', (r) => r.fulfill({ status: 404, body: 'Not Found' }));
		await dueRichieste(page);
		await punti(page).nth(1).click();
		await expect(chip(page)).toHaveText(/^Com'era alle \d\d:\d\d$/);
		const nota = palco(page).locator('.pagina__passato-nota');
		await expect(nota).toBeVisible();
		await expect(nota).toContainText("Non so com'era.");
		await expect(nota.getByRole('button', { name: "Guarda i file com'erano" })).toBeVisible();
		// la pagina d'errore del server non è in vista
		await expect(pagina(page)).toHaveCount(0);
		// da lì si torna ad adesso, e la cartella com'era si guarda lo stesso
		await nota.getByRole('button', { name: "Guarda i file com'erano" }).click();
		await expect(palco(page).locator('#vista-cartella')).toBeVisible();
		await expect(palco(page).locator('.albero__voce', { hasText: 'index.html' })).toBeVisible();
		expect(errori).toEqual([]);
	});

	// Secondo sguardo, c N4: guardando com'era, «Torna qui» → «Sì, torna alle …» con Invio vero: il fuoco va ad «Annulla il ritorno»
	// (percorso), non al punto della linea. Il fuoco al punto lo dava l'uscita dal passato («Torna ad adesso») che il ritorno
	// faceva da sé, come se la persona l'avesse chiesta.
	test('guardando com’era, «Sì, torna» da tastiera porta il fuoco su «Annulla il ritorno», non sul punto', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		await punti(page).nth(1).focus();
		await page.keyboard.press('Tab');
		await expect(scheda(page).getByRole('button', { name: "Guarda com'era" })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await page.keyboard.press('Tab');
		await expect(scheda(page).getByRole('button', { name: 'Torna qui' })).toBeFocused();
		await page.keyboard.press('Enter');
		const si = scheda(page).getByRole('button', { name: /^Sì, torna alle \d\d:\d\d$/ });
		await expect(si).toBeFocused();
		await page.keyboard.press('Enter');
		// la riga del ritorno è nella conversazione, e il fuoco è sul suo comando, e ci resta
		const annulla = conversazione(page).getByRole('button', { name: 'Annulla il ritorno' });
		await expect(annulla).toBeFocused();
		await page.waitForTimeout(1200);
		await expect(annulla).toBeFocused();
		await expect(palco(page)).not.toHaveAttribute('data-passato', '');
		expect(errori).toEqual([]);
	});

	// c P3 (Esc): guardando com'era, Esc nella conferma del ritorno torna alla scheda (con «Torna qui»), un passo alla volta;
	// il secondo Esc chiude la scheda. Prima chiudeva la conferma e la scheda insieme.
	test('guardando com’era, Esc nella conferma torna alla scheda; un secondo Esc la chiude', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		await punti(page).nth(1).focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Enter'); // Guarda com'era
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await page.keyboard.press('Tab');
		await page.keyboard.press('Enter'); // Torna qui
		await expect(
			scheda(page).getByRole('button', { name: /^Sì, torna alle \d\d:\d\d$/ })
		).toBeFocused();
		await page.keyboard.press('Escape');
		// la conferma si chiude, la scheda resta, con «Torna qui»; si continua a guardare com'era
		await expect(scheda(page)).toBeVisible();
		await expect(scheda(page).getByRole('button', { name: /^Sì, torna alle/ })).toHaveCount(0);
		await expect(scheda(page).getByRole('button', { name: 'Torna qui' })).toBeVisible();
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await expect(punti(page).nth(1)).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(scheda(page)).toHaveCount(0);
		await expect(palco(page)).toHaveAttribute('data-passato', ''); // un Esc, una cosa sola
		expect(errori).toEqual([]);
	});

	// lo stesso con il mouse: la persona clicca il punto e «Torna qui», poi preme Esc con il puntatore fermo sulla scheda. Il
	// comando col fuoco («Sì, torna») sparisce e il fuoco perso faceva chiudere la scheda un attimo dopo (300 ms).
	test('guardando com’era, Esc nella conferma dopo i clic del mouse: la scheda resta aperta', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		await punti(page).nth(1).click();
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await scheda(page).getByRole('button', { name: 'Torna qui' }).click();
		await expect(
			scheda(page).getByRole('button', { name: /^Sì, torna alle \d\d:\d\d$/ })
		).toBeFocused();
		await page.keyboard.press('Escape');
		await page.waitForTimeout(1000); // più della chiusura a tempo (300 ms) e del suo ritardo
		await expect(scheda(page)).toBeVisible();
		await expect(scheda(page).getByRole('button', { name: 'Torna qui' })).toBeVisible();
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await expect(punti(page).nth(1)).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(scheda(page)).toHaveCount(0);
		expect(errori).toEqual([]);
	});

	// «Lascia stare» con il mouse: stessa cosa, la scheda resta con «Torna qui» e il fuoco lì
	test('guardando com’era, «Lascia stare» col mouse: la scheda resta aperta, col fuoco su «Torna qui»', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		await punti(page).nth(1).click();
		await scheda(page).getByRole('button', { name: 'Torna qui' }).click();
		await scheda(page).getByRole('button', { name: 'Lascia stare' }).click();
		await page.waitForTimeout(1000);
		await expect(scheda(page)).toBeVisible();
		await expect(scheda(page).getByRole('button', { name: 'Torna qui' })).toBeFocused();
		expect(errori).toEqual([]);
	});

	test('guardando com’era, la conferma del ritorno dice ancora quanti file tornano e quanti si tolgono (P3)', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		// il punto prima di «Fai tutto rosso»: si guarda com'era (la scheda resta corta), poi «Torna qui»
		await punti(page).nth(1).click();
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await scheda(page).getByRole('button', { name: 'Torna qui' }).click();
		const conferma = scheda(page);
		await expect(conferma.getByRole('button', { name: /^Sì, torna alle/ })).toBeFocused();
		await expect(conferma.getByText('1 file torna come prima:')).toBeVisible();
		await expect(conferma.getByText('1 file nuovo si toglie:')).toBeVisible();
		// l'ordine del percorso: «Sì, torna» prima di «Lascia stare»
		const nomi = await conferma.locator('.scheda__comandi .comando').allInnerTexts();
		expect(nomi.findIndex((n) => /^Sì, torna/.test(n.trim()))).toBeLessThan(
			nomi.findIndex((n) => n.trim() === 'Lascia stare')
		);
		expect(errori).toEqual([]);
	});

	test('la scheda che cambia 6 file ne nomina tre e dice «e altri 3» (P5)', async ({ page }) => {
		const errori = await apri(page);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		await chiedi(page, 'Scrivimi una relazione sui cani e sui gatti, con due immagini');
		await punti(page).nth(1).focus();
		const aperta = scheda(page);
		await expect(aperta).toContainText(/Da qui Claude ha cambiato 6 file/);
		const voci = aperta.locator('.scheda__file ul li');
		const testi = (await voci.allInnerTexts()).map((t) => t.trim());
		expect(testi).toHaveLength(4);
		expect(testi[3]).toBe('e altri 3');
		expect(errori).toEqual([]);
	});

	test('il chip «Com’era alle…» entra e esce insieme a «Torna ad adesso»; «com’è adesso» torna a uscita finita', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		await expect(palco(page).locator('[data-anteprima-titolo]')).toHaveText("com'è adesso");
		await punti(page).nth(1).click();
		await expect(chip(page)).toBeVisible();
		await expect(palco(page).locator('[data-anteprima-titolo]')).toHaveCount(0);
		await tornaAdesso(page).click();
		// mentre il chip esce (--t-uscita) il titolo di adesso non c'è ancora: prima si leggevano tutti e due
		const insieme = await page.evaluate(
			() =>
				!!document.querySelector('.anteprima__quando') &&
				!!document.querySelector('[data-anteprima-titolo]')
		);
		expect(insieme).toBe(false);
		await expect(chip(page)).toHaveCount(0);
		await expect(palco(page).locator('[data-anteprima-titolo]')).toHaveText("com'è adesso");
		expect(errori).toEqual([]);
	});

	test('l’anello giallo sulla finestra arriva con una transizione di box-shadow in --t-medio, e se ne va allo stesso modo', async ({
		page
	}) => {
		const errori = await apri(page);
		await dueRichieste(page);
		const anello = () =>
			page.evaluate(() =>
				document
					.querySelector('#palco .anteprima__finestra')!
					.getAnimations()
					.filter((a) => (a as CSSTransition).transitionProperty === 'box-shadow')
					.map((a) => Number(a.effect!.getTiming().duration))
			);
		await punti(page).nth(1).click();
		await expect.poll(anello).toEqual([300]);
		await expect(palco(page)).toHaveAttribute('data-passato', '');
		await page.mouse.move(5, 5);
		await tornaAdesso(page).click();
		await expect.poll(anello).toEqual([300]);
		expect(errori).toEqual([]);
	});

	test('il tempo passa: le tacche delle ore compaiono e i punti si spostano piano, non a scatti', async ({
		page
	}) => {
		await page.clock.install({ time: new Date(2026, 11, 2, 18, 28, 5) });
		const errori = await apri(page);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		await page.clock.fastForward('04:10');
		await chiedi(page, 'Fai tutto rosso');
		await aspettaLaFoto(page);
		await expect(linea(page).locator('.linea__ora-tacca').first()).toBeAttached();
		const tacche = await linea(page).locator('.linea__ora-tacca').count();
		expect(tacche).toBeGreaterThanOrEqual(4);
		// ogni cinque minuti una tacca più alta
		await expect(linea(page).locator('.linea__ora-tacca[data-cinque]').first()).toBeAttached();
		const x0 = (await punti(page).nth(1).boundingBox())!.x;
		const titoliPrima = await linea(page).locator('.segno__etichetta > span').allTextContents();
		await page.clock.fastForward('02:00');
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						document
							.querySelector('section.linea')!
							.getAnimations({ subtree: true })
							.filter((a) => (a as CSSTransition).transitionProperty === 'left').length
				)
			)
			.toBeGreaterThan(0);
		await expect(linea(page)).not.toHaveAttribute('data-si-muove');
		const x1 = (await punti(page).nth(1).boundingBox())!.x;
		expect(Math.abs(x1 - x0)).toBeGreaterThan(0);
		// l'etichetta non cambia da sola col passare dei minuti: il titolo o l'ora, come prima
		expect(await linea(page).locator('.segno__etichetta > span').allTextContents()).toEqual(
			titoliPrima
		);
		expect(errori).toEqual([]);
	});
});

test.describe('al telefono, con il movimento pieno', () => {
	test.use({
		reducedMotion: 'no-preference',
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true
	});

	test('«Guarda com’era» sale dal basso; «Torna alla chat» lo fa scendere, riporta ad adesso e il fuoco va al punto', async ({
		page
	}) => {
		const errori = await apri(page);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		await chiedi(page, 'Fai tutto rosso');
		// al telefono sotto i punti c'è l'ora sola (nessun titolo)
		await expect(linea(page).locator('.segno__etichetta > span')).toHaveCount(0);
		await punti(page).nth(1).tap();
		await scheda(page).getByRole('button', { name: "Guarda com'era" }).tap();
		// il foglio sale (opacità e spostamento): non compare di colpo
		const sale = await palco(page).evaluate((el) =>
			el
				.getAnimations()
				.some((a) =>
					JSON.stringify((a.effect as KeyframeEffect).getKeyframes()).includes('translateY(100%)')
				)
		);
		expect(sale).toBe(true);
		await expect(chip(page)).toBeVisible();
		await expect(pagina(page)).toBeVisible();
		await palco(page).getByRole('button', { name: 'Torna alla chat' }).tap();
		// il foglio scende mostrando ancora com'era; solo dopo si torna ad adesso
		await expect(palco(page)).not.toHaveAttribute('data-passato', '');
		await expect(punti(page).nth(1)).toBeFocused();
		await expect(scheda(page)).toHaveCount(0);
		expect(errori).toEqual([]);
	});

	// c P20 (secondo sguardo): «Guarda la pagina» al telefono. Il foglio sale come nel percorso (`apriAnteprima`: dal basso in
	// --t-entrata, 500 ms, con --curva-entrata) e scende come nel percorso (`chiudiAnteprima`: in --t-dissolvenza, 400 ms, con
	// --curva-uscita, e resta com'è finché ha finito), e la conversazione dietro non sparisce né sfuma: resta lì, coperta.
	test('«Guarda la pagina»: il foglio sale in 500 ms e scende in 400 ms come il percorso, con la conversazione ferma sotto', async ({
		page
	}) => {
		await page.addInitScript(() => {
			const w = window as unknown as { __fogli: Record<string, unknown>[] };
			w.__fogli = [];
			const originale = Element.prototype.animate;
			Element.prototype.animate = function (
				this: Element,
				kf: Keyframe[] | PropertyIndexedKeyframes | null,
				opz?: number | KeyframeAnimationOptions
			) {
				const o = typeof opz === 'number' ? { duration: opz } : (opz ?? {});
				if (this.id === 'palco')
					w.__fogli.push({
						kf: JSON.stringify(kf),
						durata: Number(o.duration ?? 0),
						curva: String(o.easing ?? ''),
						fill: String(o.fill ?? '')
					});
				return originale.call(this, kf as Keyframe[], opz);
			} as typeof Element.prototype.animate;
		});
		const errori = await apri(page);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		const token = (nome: string) =>
			page.evaluate(
				(n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(),
				nome
			);
		await page.getByRole('button', { name: 'Guarda la pagina' }).tap();
		await expect(palco(page)).toBeVisible();
		await page.waitForTimeout(700);
		await palco(page).getByRole('button', { name: 'Torna alla chat' }).tap();
		// a metà discesa la conversazione sta lì sotto, intera e visibile (inerte, coperta dal foglio che se ne va)
		await page.waitForTimeout(120);
		const sotto = await page.evaluate(() => {
			const t = document.querySelector('#turni')!;
			const c = getComputedStyle(t);
			return {
				opacita: c.opacity,
				visibilita: c.visibility,
				alto: t.getBoundingClientRect().height
			};
		});
		expect(sotto.opacita).toBe('1');
		expect(sotto.visibilita).toBe('visible');
		expect(sotto.alto).toBeGreaterThan(100);
		await page.waitForTimeout(600);
		const fogli = await page.evaluate(
			() => (window as unknown as { __fogli: Record<string, string | number>[] }).__fogli
		);
		const sale = fogli.find((f) => String(f.kf).startsWith('[{"transform":"translateY(100%)"'));
		const scende = fogli.find((f) => String(f.kf).startsWith('[{"transform":"none"}'));
		expect(sale, 'il foglio sale dal basso').toBeTruthy();
		expect(sale!.durata).toBe(inMs(await token('--t-entrata')));
		expect(curvaNorma(String(sale!.curva))).toBe(curvaNorma(await token('--curva-entrata')));
		expect(scende, 'il foglio scende').toBeTruthy();
		expect(scende!.durata).toBe(inMs(await token('--t-dissolvenza')));
		expect(curvaNorma(String(scende!.curva))).toBe(curvaNorma(await token('--curva-uscita')));
		expect(scende!.fill).toBe('forwards');
		expect(errori).toEqual([]);
	});
});
