import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { WCAG_TAGS } from '../../../packages/a11y/src/wcag-tags';
import { formatViolations } from '../../../packages/a11y/src/format';
import { aspettaIPassaggi, expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { chiamate, computer, type Computer } from './personas/computer';
import { campo, conversazione, erroriDellaPagina } from './personas/percorsi';
import { curriculum, docx, docxCattivo, pdf } from './fixtures/documenti';

/**
 * Le anteprime di PDF e CSV nel Risultato (#388, D13, D20): sotto «Apri con il programma del computer», la pagina bianca da
 * guardare. Computer finto (`personas/computer.ts`, `documenti`): i comandi `anteprima_*` rispondono con i byte e le tabelle
 * che diamo; il PDF è un PDF vero (fabbricato a mano, `fixtures/documenti.ts`) e pdf.js lo disegna davvero, qui in Chromium.
 * Il lato Rust ha le sue prove (`cargo test anteprime`), l'app vera (WebKitGTK) le sue (`e2e-tauri/anteprime-vere.sh`).
 *
 * Foto in `screenshot-app-test/anteprime/`.
 */

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/anteprime');
async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.waitForTimeout(450); // la dissolvenza dell'anteprima e le tele
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

const SPESE = {
	fogli: [
		{
			nome: '',
			righe: [
				['mese', 'casa', 'spesa', 'auto'],
				['gennaio', '720', '402', '251'],
				['febbraio', '720', '388', '233'],
				['marzo', '720', '431', '219']
			],
			righeTotali: 4,
			colonneTotali: 4
		}
	],
	fogliTotali: 1,
	formuleSenzaRisultato: 0
};

/** Dall'inizio: Claude prepara i documenti, e si apre «La cartella» (il file lo sceglie la prova). */
async function prepara(page: Page, documenti: NonNullable<Computer['documenti']>): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 40,
		documenti
	});
	await page.goto('/');
	await campo(page).fill('Preparami le anteprime dei documenti');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await page.locator('#palco').getByRole('tab', { name: 'La cartella' }).click();
}

const palco = (page: Page) => page.locator('#palco');

/**
 * Gli errori della pagina, meno quelli che le prove stesse mettono nella cornice di Word: gli script d'avvio di Playwright e del
 * computer finto girano in ogni cornice, e in una cornice isolata non possono leggere `localStorage` («the document is sandboxed»).
 * È il banco di prova, non l'app: nell'app nella cornice non gira niente.
 */
const senzaRumoreDelBanco = (errori: string[]) =>
	errori.filter((e) => !/document is sandboxed/.test(e));

/**
 * Axe sulla pagina, **senza il contenuto della cornice di Word**: è il documento della persona, non la nostra interfaccia, e una
 * cornice senza script non risponde ad axe (aspetterebbe un minuto). La cornice come pezzo di pagina (titolo, nome) si controlla qui.
 */
async function axeSenzaCornice(page: Page): Promise<void> {
	await aspettaIPassaggi(page);
	const { violations } = await new AxeBuilder({ page })
		.withTags([...WCAG_TAGS])
		.exclude('iframe[sandbox]')
		.analyze();
	if (violations.length) throw new Error(`Violazioni a11y:\n${formatViolations(violations)}`);
}
async function apri(page: Page, nome: string): Promise<void> {
	await palco(page).locator(`[data-percorso="${nome}"]`).click();
}
const anteprima = (page: Page) => palco(page).locator('figure.fuori__anteprima');

test('un CSV: la tabella sotto «Apri con il programma del computer», con la frase del percorso', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await prepara(page, { 'spese.csv': { tabelle: SPESE } });
	await apri(page, 'spese.csv');

	const corpo = palco(page).getByRole('region', { name: 'Il file aperto' });
	// la frase di `#spese-foglio`: il nome, dove si apre, e che programma
	await expect(corpo.locator('.fuori').first().locator('p')).toHaveText(
		'spese.csv si apre con il programma del computer, il foglio di calcolo: lì lo leggi e lo modifichi.'
	);
	await expect(
		corpo.getByRole('button', { name: 'Apri con il programma del computer' })
	).toBeVisible();
	// l'anteprima: didascalia e tabella (la prima riga è l'intestazione)
	await expect(anteprima(page).locator('figcaption')).toHaveText(
		'Questa è un’anteprima. Per lavorare sul file, aprilo con il programma del computer.'
	);
	await expect(anteprima(page).getByRole('columnheader')).toHaveText([
		'mese',
		'casa',
		'spesa',
		'auto'
	]);
	await expect(anteprima(page).getByRole('row')).toHaveCount(4);
	await expect(anteprima(page).getByRole('cell', { name: 'febbraio' })).toBeVisible();
	// nel percorso quel «da fare» era l'impalcatura: nell'app la funzione c'è
	await expect(corpo).not.toContainText('da fare');
	await foto(page, 'csv-tabella');

	// il bottone apre col programma del computer, come prima
	await corpo.getByRole('button', { name: 'Apri con il programma del computer' }).click();
	expect((await chiamate(page, 'files_apri_fuori')).at(-1)?.args).toMatchObject({
		rel: 'spese.csv'
	});
	await expectNoPageA11yViolations(page);
	expect(errori).toEqual([]);
});

test('la finestra dell’anteprima si raggiunge e si scorre da tastiera, ed è nominata', async ({
	page
}) => {
	const righe = Array.from({ length: 60 }, (_, i) => [`riga ${i + 1}`, String(i * 3)]);
	await prepara(page, {
		'lungo.csv': {
			tabelle: {
				fogli: [
					{ nome: '', righe: [['voce', 'importo'], ...righe], righeTotali: 61, colonneTotali: 2 }
				],
				fogliTotali: 1,
				formuleSenzaRisultato: 0
			}
		}
	});
	await apri(page, 'lungo.csv');
	const finestra = anteprima(page).getByRole('region', { name: 'Anteprima di lungo.csv' });
	await expect(finestra).toBeVisible();
	await finestra.focus();
	await expect(finestra).toBeFocused();
	// scorre una cosa sola (#436, punto 14): il riquadro, o (sotto l'altezza utile del disegno, a 1280×800) il pannello che lo contiene
	const scorre = () =>
		finestra.evaluate((e) => {
			const chi = getComputedStyle(e).overflowY === 'visible' ? e.closest('.lettore__corpo')! : e;
			return chi.scrollTop;
		});
	const prima = await scorre();
	await page.keyboard.press('PageDown');
	await expect.poll(scorre).toBeGreaterThan(prima);
	// l'intestazione resta in alto mentre si scorre
	await expect(anteprima(page).getByRole('columnheader', { name: 'voce' })).toBeInViewport();
	await foto(page, 'csv-scorre');
});

test('un foglio più grande di ciò che si mostra lo dice, e le colonne vuote non rompono la tabella', async ({
	page
}) => {
	await prepara(page, {
		'banca.csv': {
			tabelle: {
				fogli: [
					{
						nome: '',
						righe: [
							['data', 'importo', ''],
							['02/01', '12,50'],
							['03/01', '8,00', 'x']
						],
						righeTotali: 12345,
						colonneTotali: 52
					}
				],
				fogliTotali: 1,
				formuleSenzaRisultato: 0
			}
		}
	});
	await apri(page, 'banca.csv');
	await expect(anteprima(page).locator('.nota')).toHaveText(
		'Mostro le prime 3 righe di 12.345. Mostro le prime 3 colonne di 52. Il resto lo vedi nel programma del computer.'
	);
	// la riga più corta si completa: ogni riga ha tre celle; l'intestazione vuota ha un nome per il lettore di schermo
	for (const riga of await anteprima(page).locator('tbody tr').all())
		await expect(riga.locator('td')).toHaveCount(3);
	await expect(anteprima(page).getByRole('columnheader', { name: 'colonna 3' })).toBeAttached();
	await foto(page, 'csv-oltre-i-limiti');
});

test('un CSV che il lato Rust rifiuta: la frase, e «Apri con il programma del computer» resta', async ({
	page
}) => {
	await prepara(page, {
		'enorme.csv': { errore: 'è troppo grande per l’anteprima (40 MB, al massimo 32 MB)' }
	});
	await apri(page, 'enorme.csv');
	const corpo = palco(page).getByRole('region', { name: 'Il file aperto' });
	await expect(corpo.getByRole('status')).toHaveText(
		"Non riesco a mostrare l'anteprima: è troppo grande per l’anteprima (40 MB, al massimo 32 MB). Per guardarlo, aprilo con il programma del computer."
	);
	await expect(
		corpo.getByRole('button', { name: 'Apri con il programma del computer' })
	).toBeVisible();
	await expect(anteprima(page)).toHaveCount(0);
	await foto(page, 'csv-troppo-grande');
});

test("l’attesa: «Preparo l'anteprima…» e poi la tabella; cambiando file l’attesa non porta il file sbagliato", async ({
	page
}) => {
	await prepara(page, {
		'lento.csv': { tabelle: SPESE, ritardoMs: 900 },
		'veloce.csv': {
			tabelle: {
				fogli: [{ nome: '', righe: [['solo'], ['questo']], righeTotali: 2, colonneTotali: 1 }],
				fogliTotali: 1,
				formuleSenzaRisultato: 0
			}
		}
	});
	await apri(page, 'lento.csv');
	await expect(palco(page).locator('.fuori[aria-busy="true"]')).toHaveText("Preparo l'anteprima…");
	// si cambia file mentre il primo ancora carica: arriva solo il secondo
	await apri(page, 'veloce.csv');
	await expect(anteprima(page).getByRole('columnheader')).toHaveText(['solo']);
	await page.waitForTimeout(1200);
	await expect(anteprima(page).getByRole('columnheader')).toHaveText(['solo']);
	await expect(anteprima(page).getByRole('cell', { name: 'febbraio' })).toHaveCount(0);
});

// ---------- PDF ----------

test('un PDF vero: pdf.js disegna le pagine, con il testo per il lettore di schermo', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await prepara(page, {
		'curriculum.pdf': {
			byte: b64(
				pdf({
					pagine: 3,
					testo: (n) => [
						`Curriculum di Maria Rossi`,
						`Pagina ${n}: esperienze e lingue (è già così)`
					]
				})
			)
		}
	});
	await apri(page, 'curriculum.pdf');
	const corpo = palco(page).getByRole('region', { name: 'Il file aperto' });
	await expect(corpo.locator('.fuori').first().locator('p')).toHaveText(
		'curriculum.pdf si apre con il programma del computer, il lettore di PDF: lì lo leggi e lo modifichi.'
	);
	const finestra = anteprima(page).getByRole('region', { name: 'Anteprima di curriculum.pdf' });
	await expect(finestra).toBeVisible();
	await expect(finestra.getByRole('group')).toHaveCount(3);
	await expect(finestra.getByRole('group', { name: 'Pagina 1 di 3' })).toBeVisible();
	// la prima pagina è davvero disegnata: la tela non è bianca
	const tela = finestra.locator('.pagina').first().locator('canvas');
	await expect
		.poll(
			() =>
				tela.evaluate((c: HTMLCanvasElement) => {
					const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
					let scuri = 0;
					for (let i = 0; i < d.length; i += 4) if (d[i]! < 128 && d[i + 3]! > 0) scuri++;
					return scuri;
				}),
			{ timeout: 15_000 }
		)
		.toBeGreaterThan(200);
	// il testo della pagina c'è per chi non vede la tela (è nascosto alla vista, non al lettore)
	await expect(finestra.getByRole('group', { name: 'Pagina 1 di 3' })).toContainText(
		'Pagina 1: esperienze e lingue (è già così)'
	);
	await foto(page, 'pdf-pagine');
	await expectNoPageA11yViolations(page);
	expect(errori).toEqual([]);
});

test('un PDF con migliaia di pagine mostra le prime 30 e lo dice', async ({ page }) => {
	await prepara(page, { 'enorme.pdf': { byte: b64(pdf({ pagine: 3000 })) } });
	await apri(page, 'enorme.pdf');
	const finestra = anteprima(page).getByRole('region', { name: 'Anteprima di enorme.pdf' });
	await expect(finestra.getByRole('group')).toHaveCount(30);
	await expect(anteprima(page).locator('.nota')).toHaveText(
		'Mostro le prime 30 pagine di 3000. Il resto lo vedi nel programma del computer.'
	);
	// scorrendo tutte le 30 pagine una dopo l'altra, quelle già passate si liberano: alla fine non restano più di una manciata di tele
	// con dentro qualcosa (senza la liberazione resterebbero tutte e 30)
	// (scorre il riquadro, o il pannello che lo contiene dove il riquadro non scorre: #436, punto 14)
	const alto = await finestra.evaluate((f) => {
		const chi = getComputedStyle(f).overflowY === 'visible' ? f.closest('.lettore__corpo')! : f;
		return chi.scrollHeight;
	});
	for (let y = 0; y < alto; y += 250) {
		await finestra.evaluate((f, dy) => {
			const chi = getComputedStyle(f).overflowY === 'visible' ? f.closest('.lettore__corpo')! : f;
			chi.scrollTo(0, dy);
		}, y);
		await page.waitForTimeout(40);
	}
	await page.waitForTimeout(800);
	const disegnate = await finestra.evaluate(
		(f) => f.querySelectorAll('canvas[data-disegnata]').length
	);
	expect(disegnate, 'tele con dentro una pagina dopo averle scorse tutte').toBeLessThan(12);
	expect(disegnate, 'almeno quelle in vista').toBeGreaterThan(0);
	await foto(page, 'pdf-molte-pagine');
});

test('un PDF rovinato, o che il lato Rust rifiuta: la frase, e il programma del computer resta', async ({
	page
}) => {
	await prepara(page, {
		'rovinato.pdf': { byte: b64(new TextEncoder().encode('%PDF-1.7\nquesto non è un pdf vero\n')) },
		'enorme.pdf': { errore: 'è troppo grande per l’anteprima (88 MB, al massimo 40 MB)' }
	});
	await apri(page, 'rovinato.pdf');
	const corpo = palco(page).getByRole('region', { name: 'Il file aperto' });
	await expect(corpo.getByRole('status')).toContainText(
		"Non riesco a mostrare l'anteprima: il file è rovinato",
		{
			timeout: 15_000
		}
	);
	await expect(
		corpo.getByRole('button', { name: 'Apri con il programma del computer' })
	).toBeVisible();
	await foto(page, 'pdf-rovinato');
	await apri(page, 'enorme.pdf');
	await expect(corpo.getByRole('status')).toContainText('è troppo grande per l’anteprima (88 MB');
});

// ---------- Word ----------

test('un documento Word: il testo nella cornice isolata, con la frase del percorso', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await prepara(page, { 'curriculum.docx': { byte: b64(await curriculum()) } });
	await apri(page, 'curriculum.docx');
	const corpo = palco(page).getByRole('region', { name: 'Il file aperto' });
	// la frase di `#curriculum-docx`
	await expect(corpo.locator('.fuori').first().locator('p')).toHaveText(
		'curriculum.docx si apre con il programma del computer, il programma di scrittura: lì lo leggi e lo modifichi.'
	);
	const cornice = anteprima(page).locator('iframe[title="Anteprima di curriculum.docx"]');
	await expect(cornice).toBeVisible();
	// la cornice è isolata: `sandbox` vuoto (niente script, origine opaca), e la sua CSP dentro la pagina
	await expect(cornice).toHaveAttribute('sandbox', '');
	expect(await cornice.getAttribute('srcdoc')).toContain("default-src 'none'");
	const dentro = page.frameLocator('iframe[title="Anteprima di curriculum.docx"]');
	await expect(dentro.getByText('Maria Rossi')).toBeVisible();
	await expect(dentro.getByText('Ciclofficina Rossi')).toBeVisible();
	await expect(dentro.getByRole('table')).toBeVisible();
	await expect(dentro.getByRole('row')).toHaveCount(3);
	await expect(dentro.locator('img')).toHaveCount(1);
	await expect(dentro.getByText('Inglese, buono')).toBeVisible();
	await expect(dentro.getByRole('link')).toHaveCount(0);
	// la didascalia e la pagina bianca del percorso
	await expect(anteprima(page).locator('figcaption')).toContainText('Questa è un’anteprima');
	await expect(anteprima(page).locator('.fuori__pagina')).toHaveCSS(
		'background-color',
		'rgb(255, 255, 255)'
	);
	await foto(page, 'word-curriculum');
	await axeSenzaCornice(page);
	expect(senzaRumoreDelBanco(errori)).toEqual([]);
});

test('un documento Word cattivo: il testo c’è, i link non sono link, niente parte', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => {
		(window as unknown as { __eseguito: string[] }).__eseguito = [];
		window.addEventListener('message', (e) => {
			// solo ciò che arriva da una cornice (Vite e Playwright se la mandano da soli)
			if (e.source !== window)
				(window as unknown as { __eseguito: string[] }).__eseguito.push(String(e.data));
		});
	});
	await prepara(page, { 'cattivo.docx': { byte: b64(await docxCattivo()) } });
	await apri(page, 'cattivo.docx');
	const dentro = page.frameLocator('iframe[title="Anteprima di cattivo.docx"]');
	await expect(dentro.getByText('Testo normale che deve restare.')).toBeVisible();
	await expect(dentro.getByText('link-javascript')).toBeVisible();
	await expect(dentro.getByRole('link')).toHaveCount(0);
	await expect(dentro.locator('script, iframe, object, embed, form, svg')).toHaveCount(0);
	// nessun clic sul «link» porta da qualche parte: la cornice non cambia
	await dentro.getByText('link-javascript').click();
	await dentro.getByText('link-web').click();
	await page.waitForTimeout(500);
	await expect(dentro.getByText('Testo normale che deve restare.')).toBeVisible();
	expect(page.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
	expect(
		await page.evaluate(() => (window as unknown as { __eseguito: string[] }).__eseguito)
	).toEqual([]);
	expect(
		await page.evaluate(() => (window as unknown as { sporco?: number }).sporco)
	).toBeUndefined();
	await foto(page, 'word-cattivo');
	expect(senzaRumoreDelBanco(errori)).toEqual([]);
});

test('un documento Word rovinato, o che il lato Rust rifiuta: la frase, e il programma del computer resta', async ({
	page
}) => {
	await prepara(page, {
		'rovinato.docx': { byte: b64(new TextEncoder().encode('PK non è uno zip vero')) },
		'bomba.docx': {
			errore: "una volta aperto è troppo grande per l'anteprima (al massimo 100 MB)"
		},
		'password.docx': {
			errore: "è protetto da una password, o è un documento Word di un'altra epoca"
		}
	});
	const corpo = palco(page).getByRole('region', { name: 'Il file aperto' });
	await apri(page, 'rovinato.docx');
	await expect(corpo.getByRole('status')).toContainText(
		"Non riesco a mostrare l'anteprima: il lettore non riesce ad aprirlo"
	);
	await apri(page, 'bomba.docx');
	await expect(corpo.getByRole('status')).toContainText('una volta aperto è troppo grande');
	await foto(page, 'word-bomba');
	await apri(page, 'password.docx');
	await expect(corpo.getByRole('status')).toContainText('è protetto da una password');
	await expect(
		corpo.getByRole('button', { name: 'Apri con il programma del computer' })
	).toBeVisible();
	expect(await page.evaluate(() => document.querySelector('[data-ospite-word]'))).toBeNull();
});

test('un documento Word lunghissimo mostra l’inizio e lo dice', async ({ page }) => {
	await prepara(page, {
		'lungo.docx': { byte: b64(await docx({ titolo: 'Lungo', riempimento: 30_000 })) }
	});
	await apri(page, 'lungo.docx');
	await expect(anteprima(page).locator('.nota')).toHaveText(
		"Mostro l'inizio del documento. Il resto lo vedi nel programma del computer.",
		{ timeout: 30_000 }
	);
	await expect(
		page
			.frameLocator('iframe[title="Anteprima di lungo.docx"]')
			.getByText('Riga di riempimento numero 1,')
	).toBeVisible();
});

// ---------- Fogli (xlsx, ods): le tabelle del lato Rust, con le schede ----------

test('un foglio con due schede (`#spese-foglio`): la tabella dei mesi, e le schede che cambiano', async ({
	page
}) => {
	const errori = erroriDellaPagina(page);
	await prepara(page, {
		'totali-per-mese.xlsx': {
			tabelle: {
				fogli: [
					{
						nome: 'Mesi',
						righe: [
							['mese', 'casa', 'spesa', 'auto', 'bollette', 'svago', 'salute'],
							['gennaio', '720', '402', '251', '298', '96', '40'],
							['febbraio', '720', '388', '233', '276', '120', '58'],
							['marzo', '720', '431', '219', '188', '104', '61'],
							['aprile', '720', '409', '240', '164', '131', '55'],
							['maggio', '720', '420', '228', '151', '118', '72']
						],
						righeTotali: 6,
						colonneTotali: 7
					},
					{
						nome: 'Categorie',
						righe: [
							['categoria', 'totale'],
							['casa', '3600'],
							['spesa', '2050']
						],
						righeTotali: 3,
						colonneTotali: 2
					}
				],
				fogliTotali: 2,
				formuleSenzaRisultato: 2
			}
		}
	});
	await apri(page, 'totali-per-mese.xlsx');
	const corpo = palco(page).getByRole('region', { name: 'Il file aperto' });
	await expect(corpo.locator('.fuori').first().locator('p')).toHaveText(
		'totali-per-mese.xlsx si apre con il programma del computer, il foglio di calcolo: lì lo leggi e lo modifichi.'
	);
	// le schede: un gruppo di scelta, la prima è scelta
	const schede = anteprima(page).getByRole('radiogroup', { name: 'Scheda del foglio' });
	await expect(schede.getByRole('radio', { name: 'Mesi' })).toHaveAttribute('aria-checked', 'true');
	await expect(anteprima(page).getByRole('columnheader')).toHaveText([
		'mese',
		'casa',
		'spesa',
		'auto',
		'bollette',
		'svago',
		'salute'
	]);
	await expect(anteprima(page).getByRole('row')).toHaveCount(6);
	// le formule senza risultato salvato: lo si dice, e dove si vedono
	await expect(anteprima(page).locator('.nota')).toHaveText(
		'2 celle hanno una formula senza risultato salvato: si calcolano nel programma del computer. Il resto lo vedi nel programma del computer.'
	);
	await foto(page, 'foglio-mesi');
	// da tastiera: la freccia sceglie la scheda dopo
	await schede.getByRole('radio', { name: 'Mesi' }).focus();
	await page.keyboard.press('ArrowRight');
	await expect(schede.getByRole('radio', { name: 'Categorie' })).toHaveAttribute(
		'aria-checked',
		'true'
	);
	await expect(anteprima(page).getByRole('columnheader')).toHaveText(['categoria', 'totale']);
	await expect(
		anteprima(page).getByRole('region', {
			name: 'Anteprima di totali-per-mese.xlsx, scheda Categorie'
		})
	).toBeVisible();
	await foto(page, 'foglio-categorie');
	await expectNoPageA11yViolations(page);
	expect(errori).toEqual([]);
});

test('un foglio che il lato Rust rifiuta: la frase, e il programma del computer resta', async ({
	page
}) => {
	await prepara(page, {
		'rovinato.xlsx': { errore: 'il file è rovinato, o non è un foglio di calcolo' },
		'password.xlsx': { errore: 'è protetto da una password' },
		'bomba.xlsx': { errore: "una volta aperto è troppo grande per l'anteprima (al massimo 150 MB)" }
	});
	const corpo = palco(page).getByRole('region', { name: 'Il file aperto' });
	for (const [file, parte] of [
		['rovinato.xlsx', 'il file è rovinato'],
		['password.xlsx', 'è protetto da una password'],
		['bomba.xlsx', 'una volta aperto è troppo grande']
	] as const) {
		await apri(page, file);
		await expect(corpo.getByRole('status')).toContainText(parte);
		await expect(
			corpo.getByRole('button', { name: 'Apri con il programma del computer' })
		).toBeVisible();
	}
	await foto(page, 'foglio-rifiutato');
});
