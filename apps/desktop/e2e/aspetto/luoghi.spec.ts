import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { chiamate, computer, MODELLI_CON_LIVELLI, type Computer } from '../personas/computer';
import { controllaIlDisegno } from './controlli-skill';

/**
 * I luoghi del disegno nell'app (porting, PIANO §3, «Strumenti di prova comuni»): con il computer finto l'app va in ogni
 * stato della mappatura del passo 2 (la casa, i menu della testata, il primo invio, il turno in corso e finito, «Che cosa
 * ha fatto», gli allegati, il trascinamento, la dettatura senza voce, «Ferma», le miniature sotto la risposta, più
 * avvisi insieme, la scheda d'errore, «Progetti e chat» con la ricerca, la conferma di eliminazione), alle quattro misure del percorso
 * (1440×900, 800×600, 1366×640, 390×844) e nei due temi. In ogni stato: niente scorrimento di lato; a 1440×900 di giorno
 * anche l'accessibilità (axe). Le foto vanno in `screenshot-app-test/luoghi/`; se la pagina viva del percorso risponde
 * (`http://127.0.0.1:4310/percorso/`), la foto dello stesso stato le sta accanto in
 * `screenshot-app-test/fianco-a-fianco/`, per la revisione di ogni stato (regola 6) e per il giudice del design.
 *
 * Gira nel progetto `chromium` con meno movimento: `pnpm exec playwright test aspetto/luoghi --workers=1`.
 */

const RADICE = resolve(import.meta.dirname, '../../../../screenshot-app-test');
const LUOGHI = resolve(RADICE, 'luoghi');
/** L'etichetta del disegno nell'app (src/lib/aspetto/ORIGINE.json), per la didascalia delle foto fianco a fianco. */
const VERSIONE = (
	JSON.parse(
		readFileSync(resolve(import.meta.dirname, '../../src/lib/aspetto/ORIGINE.json'), 'utf8')
	) as { versione: string }
).versione;
const FIANCO = resolve(RADICE, 'fianco-a-fianco');
// E2E_PERCORSO: un'altra copia della pagina viva (per esempio un'etichetta precisa, servita su un'altra porta)
const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4310/percorso/index.html';

const MISURE = [
	{ nome: '1440x900', width: 1440, height: 900 },
	{ nome: '800x600', width: 800, height: 600 },
	{ nome: '1366x640', width: 1366, height: 640 },
	{ nome: '390x844', width: 390, height: 844 }
] as const;
const TEMI = ['giorno', 'notte'] as const;
type Misura = (typeof MISURE)[number];
type Tema = (typeof TEMI)[number];

/** Gli stati di questo passo: il nome della foto e l'indirizzo dello stesso stato nel percorso. */
const STATI = {
	// la casa del computer finto non ha progetti: è la casa della prima volta (percorso-v1.2)
	casa: '#casa-vuota',
	'casa-cartella': '#casa-cartella',
	'casa-chi': '#casa-chi',
	'primo-invio': '#primo-invio',
	lavoro: '#lavoro',
	fatto: '#fatto',
	// «Che cosa ha fatto» con «Tutte le azioni nella storia» in fondo (percorso-v1.2)
	dettaglio: '#tutte-le-azioni',
	allegati: '#allegati',
	trascina: '#trascina',
	detta: '#detta-manca',
	fermato: '#fermato',
	miniature: '#foto-miniature',
	avvisi: '#avvisi',
	chat: '#chat',
	'chat-cerca': '#chat-cerca',
	'chat-elimina': '#chat-elimina',
	errore: '#errore',
	// passo 3: il risultato (la cartella, il lettore, la storia) e la linea con il ritorno
	'cartella-vuota': '#cartella-vuota',
	cartella: '#cartella',
	letto: '#curriculum-letto',
	scritto: '#curriculum-scritto',
	immagine: '#foto-immagine',
	'fuori-programma': '#curriculum-docx',
	programma: '#foto-programma',
	storia: '#storia',
	scheda: '#scheda',
	conferma: '#foto-conferma',
	ritorno: '#annulla-piu-tardi',
	giorni: '#giorni',
	// passo 3, la pagina: le parti indicate, la pagina spenta, la pagina in una finestra sua
	indica: '#indica',
	'sito-spento': '#sito-spento',
	finestra: '#finestra',
	// «Guarda com'era» (#387, issue #387): la linea con le figurine, la scheda con la miniatura, il risultato com'era
	'com-era-linea': '#fatto',
	'com-era-scheda': '#scheda',
	'com-era': '#com-era',
	'com-era-cartella': '#cartella',
	// «Quanto ragiona» (#417, percorso-v1.8.24): il menu col gruppo dei livelli, il livello che il nuovo modello non ha, un modello senza livelli,
	// la frase della testata col livello scelto
	'casa-chi-livelli': '#casa-chi-livello',
	'casa-chi-livello-automatico': '#casa-chi-livello-automatico',
	'casa-chi-livello-perso': '#casa-chi-livello-perso',
	'casa-chi-livelli-nessuno': '#casa-chi-livelli-nessuno',
	'casa-livello-testata': '#casa-livello-testata',
	// «La chat più grande» (#418, percorso-v1.8.25): il risultato nascosto, e la chat ai due limiti (al telefono niente cambia)
	'colonne-nascosto': '#senza-risultato',
	'colonne-larga': '#colonna-larga',
	'colonne-minima': '#colonna-minima',
	// il confine anche nella casa (#423, percorso-v1.8.26): la casa a riposo è `casa` (qui sopra, col confine); la chat ai due limiti
	'casa-colonne-larga': '#casa-colonna-larga',
	'casa-colonne-minima': '#casa-colonna-minima',
	// la casa col progetto (#426, percorso-v1.8.30): prima della prima domanda a destra c'è il progetto, nei quattro stati del risultato
	// il computer finto non ha la foto della pagina: al telefono la figurina è la riga (percorso-v1.8.31, M2), come nella scena «senza foto» del disegno
	'casa-progetto': '#casa-progetto-senza-foto',
	'casa-progetto-avvia': '#casa-progetto-avvia',
	'casa-progetto-index': '#casa-progetto-index',
	'casa-progetto-vuota': '#casa-progetto-vuota'
} as const;
type Stato = keyof typeof STATI;

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ mode: 'serial' });

let conPercorso = false;
test.beforeAll(async ({ request }) => {
	mkdirSync(LUOGHI, { recursive: true });
	mkdirSync(FIANCO, { recursive: true });
	conPercorso = await request
		.get(PERCORSO, { timeout: 2000 })
		.then((r) => r.ok())
		.catch(() => false);
});

const nomeFoto = (stato: Stato, tema: Tema, m: Misura) => `${stato}-${tema}-${m.nome}.png`;

/** Le cose che ogni stato deve reggere, e la sua foto. */
async function guarda(page: Page, stato: Stato, tema: Tema, m: Misura): Promise<void> {
	// ciò che entra (con meno movimento, una dissolvenza breve) finisce: le animazioni infinite (il respiro) no. Le
	// transizioni di Svelte partono un fotogramma dopo l'elemento: si guarda finché non ne resta nessuna in corsa (al primo
	// colpo, a 390, il menu «Dove lavoriamo» era fotografato a metà dissolvenza, con la casa che si vedeva sotto)
	await page.evaluate(async () => {
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const inCorsa = document
				.getAnimations()
				.filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
			if (!inCorsa.length) return;
			// al più un secondo per giro: con l'orologio finto (page.clock) un'animazione può non finire mai da sola
			await Promise.race([
				Promise.all(inCorsa.map((a) => a.finished.catch(() => undefined))),
				new Promise((r) => setTimeout(r, 1000))
			]);
		}
	});
	await page.waitForTimeout(100);
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, `${stato} a ${m.nome}: scorre di lato`).toBe(false);
	// l'etichetta «dopo» non sfuma più (percorso-v1.8.6): passa il contrasto come ogni altro testo
	// con la chat al limite più largo il risultato è al suo minimo (26 rem) e la pagina d'esempio nella cornice, che è una pagina di
	// chiunque e va a capo come ogni pagina stretta, ha un suo collegamento sotto i 24 px (iframe #info, 167×22): non è
	// l'interfaccia di Reasonance, e il resto della finestra si controlla
	if (tema === 'giorno' && m.nome === '1440x900')
		await expectNoPageA11yViolations(page, undefined, stato === 'colonne-larga' ? ['iframe'] : []);
	// i controlli della skill del design system (`controlli-skill.ts`): ciò che sembra un pulsante lo è, una transizione nuova
	// non ne cancella un'altra, un link dentro una frase si vede
	await controllaIlDisegno(page, stato, tema, m.nome);
	await page.screenshot({ path: resolve(LUOGHI, nomeFoto(stato, tema, m)) });
}

/** Apre l'app vera (nel browser, con il computer finto) nel tema e alla misura chiesti. */
async function apri(
	page: Page,
	tema: Tema,
	m: Misura,
	opz: Partial<
		Pick<
			Computer,
			| 'avvioRotto'
			| 'fotoDellaPagina'
			| 'modelliCli'
			| 'apertaDa'
			| 'progettoAvviabile'
			| 'progettoSpento'
			| 'radiceProgetti'
		>
	> = {}
) {
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.addInitScript((t) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
	}, tema);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 400,
		...opz
	});
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	await expect(page.locator('form.campo .campo__nota')).not.toHaveText(/^Controllo/);
}

const campo = (page: Page) => page.getByRole('textbox', { name: 'La tua domanda' });
const sceltaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const sceltaCartella = (page: Page) =>
	page.locator('.conversazione__dove .testata__scelta').first();
const conversazione = (page: Page) => page.getByRole('list', { name: 'La conversazione' });

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi del passo 2 (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await apri(page, tema, m);
			await guarda(page, 'casa', tema, m);

			await sceltaCartella(page).click();
			await expect(page.getByRole('dialog', { name: 'Dove lavoriamo' })).toBeVisible();
			await guarda(page, 'casa-cartella', tema, m);
			await page.keyboard.press('Escape');

			await sceltaAi(page).click();
			await expect(page.getByRole('dialog', { name: 'Chi lavora con te' })).toBeVisible();
			await guarda(page, 'casa-chi', tema, m);
			await page.keyboard.press('Escape');

			await campo(page).fill(
				'Fammi una pagina per il mio ristorante: orari, menù e come prenotare'
			);
			await page.getByRole('button', { name: 'Invia', exact: true }).click();
			const nome = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
			await expect(nome).toBeVisible();
			await guarda(page, 'primo-invio', tema, m);
			await nome.getByRole('button', { name: 'Crea e comincia' }).click();

			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
			await expect(page.locator('.turno[data-vivo] .passo__frase')).toContainText(/\S/);
			await page.waitForTimeout(900);
			await guarda(page, 'lavoro', tema, m);

			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			await guarda(page, 'fatto', tema, m);

			const turno = conversazione(page).locator('li.turno').last();
			await turno.getByRole('button', { name: 'Che cosa ha fatto' }).click();
			await page.waitForTimeout(350);
			await guarda(page, 'dettaglio', tema, m);

			// gli allegati: un'immagine e un documento sopra il testo, ognuno si toglie
			await page.locator('form.campo input[type=file]').setInputFiles([
				{
					name: 'officina.png',
					mimeType: 'image/png',
					buffer: readFileSync(resolve(import.meta.dirname, '../../static/favicon.png'))
				},
				{ name: 'listino-2026.txt', mimeType: 'text/plain', buffer: Buffer.from('prezzi') }
			]);
			await expect(
				page.getByRole('list', { name: 'Gli allegati' }).getByRole('listitem')
			).toHaveCount(2);
			await campo(page).fill('Metti questa foto in alto e aggiorna i prezzi');
			await guarda(page, 'allegati', tema, m);
			const togli = page.getByRole('button', { name: /^Togli / });
			while (await togli.count()) await togli.first().click();
			await campo(page).fill('');

			// la dettatura senza il pacchetto voce: il campo dice dove scaricarlo
			await page.getByRole('button', { name: /^Detta a voce/ }).click();
			await expect(page.locator('.campo__avviso')).toBeVisible();
			await guarda(page, 'detta', tema, m);

			// «Ferma» a metà del turno
			await campo(page).fill('Fammi anche la pagina dei contatti');
			await page.getByRole('button', { name: 'Invia', exact: true }).click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
			// fermato dopo la prima frase, come nel disegno («Fermato», «dopo N s»)
			await expect(page.locator('.turno[data-vivo="true"]')).toContainText('Preparo la pagina');
			// «Ferma» sta nel campo, accanto a «Invia» (#396, percorso-v1.8.46)
			await page
				.locator('.campo__riga')
				.getByRole('button', { name: 'Ferma', exact: true })
				.click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			await expect(page.locator('.turno__esito').last()).toContainText('Fermato');
			await guarda(page, 'fermato', tema, m);

			// le immagini della risposta in miniatura, sotto la riga dei file
			await campo(page).fill('Scrivimi una relazione sui cani, con due immagini');
			await page.getByRole('button', { name: 'Invia', exact: true }).click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			const relazione = page.locator('#turni > li.turno').last();
			await expect(relazione.locator('.miniatura img').first()).toHaveAttribute('src', /^blob:/);
			await relazione.locator('.turno__immagini').scrollIntoViewIfNeeded();
			await guarda(page, 'miniature', tema, m);

			// tre avvisi insieme: il documento che si apre col programma del computer, il programma che non parte, il file
			// fuori dalla cartella (il più nuovo in cima)
			for (const nome of ['Disputatio_Canina.docx', 'installa.AppImage', 'modello.docx'])
				await relazione.locator('.md a', { hasText: nome }).click();
			await expect(page.locator('.avviso')).toHaveCount(3);
			await guarda(page, 'avvisi', tema, m);
			const chiudi = page.getByRole('button', { name: "Chiudi l'avviso" });
			// se ne vanno anche da soli (5,2 s): uno può sparire fra il conto e il clic
			while (await chiudi.count())
				await chiudi
					.first()
					.click({ timeout: 2000 })
					.catch(() => {});
			await expect(page.locator('.avviso')).toHaveCount(0);

			await page.locator('.testata__progetto').click();
			await page
				.getByRole('dialog', { name: 'Il progetto' })
				.getByRole('button', { name: /^Tutte le chat/ })
				.click();
			const elenco = page.getByRole('complementary', { name: 'Progetti e chat' });
			await expect(elenco).toBeVisible();
			await guarda(page, 'chat', tema, m);

			await elenco.getByRole('searchbox', { name: 'Cerca nelle chat' }).fill('ristorante');
			await guarda(page, 'chat-cerca', tema, m);
			await elenco.getByRole('button', { name: 'Svuota la ricerca' }).click();

			await elenco
				.getByRole('button', { name: /^Azioni su/ })
				.first()
				.click();
			await page
				.getByRole('dialog', { name: 'Azioni sulla chat' })
				.getByRole('button', { name: /^Elimina/ })
				.click();
			await expect(page.getByRole('dialog', { name: /^Elimina «/ })).toBeVisible();
			await guarda(page, 'chat-elimina', tema, m);
			await page.getByRole('button', { name: 'Annulla' }).click();
		});

// «Quanto ragiona» (#417, `percorso-v1.8.24`): il menu «Chi lavora con te» col gruppo dei livelli, in ogni stato che il disegno ha, e la frase
// della testata col livello. Le CLI dicono i livelli (il computer finto li recita come le vere: `MODELLI_CON_LIVELLI`).
for (const tema of TEMI)
	for (const m of MISURE)
		test(`«Quanto ragiona» (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, { modelliCli: MODELLI_CON_LIVELLI });
			await expect.poll(async () => (await chiamate(page, 'cli_models')).length).toBeGreaterThan(0);
			await page.waitForTimeout(150);
			const menu = page.getByRole('dialog', { name: 'Chi lavora con te' });
			const gruppo = menu.getByRole('radiogroup', { name: 'Quanto ragiona Claude' });
			const apriMenu = async () => {
				await sceltaAi(page).click();
				await expect(menu).toBeVisible();
			};

			// il modello «Automatico» e sotto il livello «Decide l’AI»: due scelte con due nomi (I1), la frase non dice niente
			await apriMenu();
			await expect(gruppo).toBeVisible();
			await expect(menu.getByRole('radio', { name: 'Automatico', exact: true })).toHaveCount(1);
			await guarda(page, 'casa-chi-livello-automatico', tema, m);
			// «Molto alto» (il caso del percorso `#casa-chi-livello`: il livello scelto ha la sua voce piena)
			await gruppo.getByRole('radio', { name: 'Molto alto' }).click();
			await expect(menu).toBeHidden();
			await guarda(page, 'casa-livello-testata', tema, m);
			await apriMenu();
			await guarda(page, 'casa-chi-livelli', tema, m);

			// Sonnet non ha «Molto alto»: torna Automatico
			await menu.getByRole('radio', { name: 'Sonnet 5.5' }).click();
			await expect(menu).toBeHidden();
			await apriMenu();
			await expect(gruppo.getByRole('radio', { name: 'Decide l’AI' })).toHaveAttribute(
				'aria-checked',
				'true'
			);
			await guarda(page, 'casa-chi-livello-perso', tema, m);

			// Haiku non ha livelli: niente gruppo
			await menu.getByRole('radio', { name: 'Haiku 4.5' }).click();
			await expect(menu).toBeHidden();
			await apriMenu();
			await expect(gruppo).toHaveCount(0);
			await guarda(page, 'casa-chi-livelli-nessuno', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`la scheda d'errore (${tema}, ${m.nome})`, async ({ page }) => {
			await apri(page, tema, m, {
				avvioRotto: 'spawn /usr/bin/claude: EACCES (permesso negato)'
			});
			await campo(page).fill('Fammi una pagina per il mio ristorante');
			await page.getByRole('button', { name: 'Invia', exact: true }).click();
			await page
				.getByRole('dialog', { name: 'Come chiamo la cartella?' })
				.getByRole('button', { name: 'Crea e comincia' })
				.click();
			await expect(page.locator('.errore-scheda')).toBeVisible();
			await guarda(page, 'errore', tema, m);
		});

/** Al telefono il risultato è un foglio: si apre dalla testata («La pagina») e si richiude con «Torna alla chat». */
async function vista(page: Page, m: Misura, nome: 'La pagina' | 'La cartella' | 'La storia') {
	if (m.width < 768 && !(await page.locator('#palco[data-aperta]').count()))
		await page.locator('.conversazione__testa').getByRole('button', { name: 'La pagina' }).click();
	await page
		.getByRole('tablist', { name: 'Che cosa guardare' })
		.getByRole('tab', { name: nome })
		.click();
}
async function allaChat(page: Page, m: Misura) {
	if (m.width < 768 && (await page.locator('#palco[data-aperta]').count()))
		await page.getByRole('button', { name: 'Torna alla chat' }).click();
}

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi del passo 3 (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await apri(page, tema, m);
			await campo(page).fill(
				'Fammi una pagina per il mio ristorante: orari, menù e come prenotare'
			);
			await page.getByRole('button', { name: 'Invia', exact: true }).click();
			await page
				.getByRole('dialog', { name: 'Come chiamo la cartella?' })
				.getByRole('button', { name: 'Crea e comincia' })
				.click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });

			// la cartella senza un file aperto: il lavoro com'è adesso (l'ultima richiesta e i file che ha cambiato)
			await vista(page, m, 'La cartella');
			await expect(page.locator('.lettore__corpo--esito')).toBeVisible();
			await guarda(page, 'cartella-vuota', tema, m);
			// il codice, con i tre colori del disegno (di un sito la carta è il file toccato, `index.html`: c P9)
			await page.locator('.esito__grande').first().click();
			await expect(page.locator('.lettore__corpo .sorgente .cod-k').first()).toBeVisible();
			await guarda(page, 'cartella', tema, m);
			await allaChat(page, m);

			// i file di una relazione: il markdown letto e com'è scritto, l'immagine, il documento e il programma
			await campo(page).fill('Scrivimi una relazione sui cani, con due immagini');
			await page.getByRole('button', { name: 'Invia', exact: true }).click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			await vista(page, m, 'La cartella');
			const apriNellAlbero = async (nome: string) => {
				if (!(await page.getByRole('tree').isVisible()))
					await page.getByRole('button', { name: "Mostra l'albero dei file" }).click();
				await page.getByRole('treeitem', { name: nome }).click();
			};
			await apriNellAlbero('appunti.md');
			await expect(page.locator('.lettore__corpo--carta .prosa h1')).toHaveText('Appunti');
			await guarda(page, 'letto', tema, m);
			await page.getByRole('radio', { name: "Com'è scritto" }).click();
			await expect(page.locator('.lettore__corpo .sorgente')).toBeVisible();
			await guarda(page, 'scritto', tema, m);
			await apriNellAlbero('cane.png');
			await expect(page.locator('.lettore__corpo--figura img')).toBeVisible();
			await guarda(page, 'immagine', tema, m);
			await apriNellAlbero('Disputatio_Canina.docx');
			await expect(page.locator('.lettore__corpo--fuori > .fuori').first()).toBeVisible();
			await guarda(page, 'fuori-programma', tema, m);
			await apriNellAlbero('installa.AppImage');
			await expect(page.locator('.fuori')).toContainText('è un programma');
			await guarda(page, 'programma', tema, m);

			// la storia della chat
			await vista(page, m, 'La storia');
			await expect(page.locator('.storia__turno')).toHaveCount(2);
			await guarda(page, 'storia', tema, m);
			await allaChat(page, m);
			if (m.width >= 768) await vista(page, m, 'La pagina');

			// la linea: la scheda del primo punto, «Torna qui», la conferma, il ritorno con il rombo e «Annulla il ritorno»
			const primo = page.locator('.linea .segno').first();
			// al computer la scheda si apre col fuoco (o al passaggio); al telefono al tocco, come un foglio
			if (m.width < 768) await primo.click();
			else await primo.focus();
			const scheda = page.locator('#scheda');
			await expect(scheda).toHaveAttribute('data-aperta');
			await guarda(page, 'scheda', tema, m);
			await scheda.getByRole('button', { name: 'Torna qui' }).click();
			await expect(scheda.getByRole('button', { name: /^Sì, torna alle/ })).not.toHaveAttribute(
				'aria-disabled',
				'true'
			);
			await guarda(page, 'conferma', tema, m);
			await scheda.getByRole('button', { name: /^Sì, torna alle/ }).click();
			await expect(page.locator('.linea .evento:not(.evento--modello)')).toHaveCount(1);
			await expect(page.getByRole('button', { name: 'Annulla il ritorno' }).first()).toBeVisible();
			await page.waitForTimeout(400);
			await guarda(page, 'ritorno', tema, m);
		});

// «Guarda com'era» (#387): la linea con le figurine (e la foto della pagina, dove c'è), la scheda con la miniatura, il
// risultato com'era alle 18:36 (la pagina di allora, o la cartella com'era) con l'anello e il chip, e il ritorno ad adesso.
for (const tema of TEMI)
	for (const m of MISURE)
		test(`com'era (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await apri(page, tema, m, { fotoDellaPagina: true });
			for (const testo of ['Fammi una pagina per il mio ristorante', 'Fai tutto rosso']) {
				await campo(page).fill(testo);
				await page.getByRole('button', { name: 'Invia', exact: true }).click();
				const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
				if (await cartella.isVisible().catch(() => false))
					await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
				await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', {
					timeout: 20_000
				});
			}
			const punti = page.locator('.linea button.segno[data-punto]');
			await expect(punti).toHaveCount(2);
			// la linea: figurine, o punti e ore se non ci stanno (il testo grande, la finestra bassa, il telefono)
			await page.waitForTimeout(2600); // la foto della pagina nasce 1,8 s dopo la fine del turno
			await guarda(page, 'com-era-linea', tema, m);

			// il punto «prima di “Fai tutto rosso”»: la scheda con la miniatura e «Guarda com'era»
			if (m.width < 768) await punti.nth(1).click();
			else await punti.nth(1).focus();
			const scheda = page.locator('#scheda');
			await expect(scheda.getByRole('button', { name: "Guarda com'era" })).toBeVisible();
			await guarda(page, 'com-era-scheda', tema, m);

			// guardare: il risultato com'era, col chip e l'anello; al telefono a tutto schermo
			await scheda.getByRole('button', { name: "Guarda com'era" }).click();
			await expect(page.locator('#palco[data-passato]')).toBeVisible();
			await expect(page.locator('#palco .anteprima__quando')).toHaveText(
				/^Com'era alle \d\d:\d\d$/
			);
			await expect(
				page
					.frameLocator('iframe.pagina__passato')
					.getByRole('heading', { name: 'Trattoria da Marta' })
			).toBeVisible();
			await guarda(page, 'com-era', tema, m);

			// la cartella com'era: l'albero di allora (solo index.html) e «Il lavoro com'era alle…»; alla finestra piccola l'albero parte chiuso
			await vista(page, m, 'La cartella');
			await expect(page.locator('.lettore__invito')).toHaveText(
				/^Il lavoro com'era alle \d\d:\d\d$/
			);
			if (!(await page.getByRole('tree').isVisible()))
				await page.getByRole('button', { name: "Mostra l'albero dei file" }).click();
			await expect(page.getByRole('tree').getByRole('treeitem')).toHaveCount(1);
			await guarda(page, 'com-era-cartella', tema, m);

			// si torna ad adesso («Torna ad adesso» al computer, «Torna alla chat» al telefono)
			if (m.width < 768) await page.getByRole('button', { name: 'Torna alla chat' }).click();
			else await page.getByRole('button', { name: 'Torna ad adesso', exact: true }).first().click();
			await expect(page.locator('#palco[data-passato]')).toHaveCount(0);
		});

// la pagina (passo 3, giro 2): le parti indicate nel campo, la pagina in una finestra sua (al computer), la pagina spenta;
// poi la linea dei giorni: la prima richiesta ieri sera, la seconda stamattina
const PAGINA = 'iframe[title="La pagina, com\'è adesso"]';
for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi della pagina (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await page.clock.install({ time: new Date('2026-11-29T19:30:00') });
			await apri(page, tema, m, { progettoAvviabile: 'pnpm run dev' });
			await campo(page).fill(
				'Fammi una pagina per il mio ristorante: orari, menù e come prenotare'
			);
			await page.getByRole('button', { name: 'Invia', exact: true }).click();
			await page
				.getByRole('dialog', { name: 'Come chiamo la cartella?' })
				.getByRole('button', { name: 'Crea e comincia' })
				.click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });

			// «Indica una parte»: due parti nel campo, con la cornice nella pagina
			await vista(page, m, 'La pagina');
			const pagina = page.frameLocator(PAGINA);
			await expect(pagina.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
			const indica = page.locator('#palco').getByRole('button', { name: 'Indica una parte' });
			await expect(indica).not.toHaveAttribute('aria-disabled', 'true');
			await indica.click();
			await pagina.locator('#title').click();
			// alle misure piccole il commento della prima parte (dentro la pagina, #222) copre la seconda: il clic arriva dal ponte
			await pagina.locator('#buy').dispatchEvent('click');
			const parti = page
				.getByRole('list', { name: 'Le parti che hai indicato' })
				.getByRole('listitem');
			await expect(parti).toHaveCount(2);
			await guarda(page, 'indica', tema, m);
			await page.keyboard.press('Escape');
			await expect(indica).toHaveAttribute('aria-pressed', 'false');

			// «In una finestra»: premuto, e al posto della pagina «Riportala nel risultato» (al telefono non c'è)
			if (m.width >= 768) {
				const inFinestra = page.locator('#palco').getByRole('button', { name: 'In una finestra' });
				await inFinestra.click();
				await expect(page.getByText('La pagina è in una finestra sua')).toBeVisible();
				await expect(inFinestra).toHaveAttribute('aria-pressed', 'true');
				await guarda(page, 'finestra', tema, m);
				await page.getByRole('button', { name: 'Riportala nel risultato' }).click();
				// la pagina è tornata; nel campo aspettano le due parti indicate, e il fuoco va al campo, dove si scrive (eccezione
				// del disegno, giudizio #428/#430 M2: senza parti andrebbe su «In una finestra», e lo prova la persona non aziendale)
				await expect(inFinestra).toHaveAttribute('aria-pressed', 'false');
				await expect(campo(page)).toBeFocused();
				await expect(pagina.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
			}

			// la pagina spenta: «Altro sulla pagina» → «Spegni il sito», e che cosa si può fare senza l'AI
			await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
			await page.getByRole('button', { name: /Spegni il sito/ }).click();
			await expect(page.locator('#palco').getByText('Il sito è spento')).toBeVisible();
			await expect(page.getByRole('button', { name: /Avvia il progetto/ })).toBeVisible();
			await guarda(page, 'sito-spento', tema, m);

			// il giorno dopo: una richiesta nuova, e la linea salta la notte («ieri · oggi»)
			await allaChat(page, m);
			await page.clock.fastForward('14:00:00');
			await campo(page).fill('Metti gli orari in evidenza e aggiungi un modulo per prenotare');
			await page.getByRole('button', { name: 'Invia', exact: true }).click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			await expect(page.locator('.linea')).toContainText('ieri');
			await guarda(page, 'giorni', tema, m);
		});

// il trascinamento di un file sulla finestra: nel browser è quello del DOM (nell'app vera lo manda Tauri, che il computer
// finto non recita), quindi qui senza il computer finto
for (const tema of TEMI)
	for (const m of MISURE)
		test(`il trascinamento (${tema}, ${m.nome})`, async ({ page }) => {
			await page.setViewportSize({ width: m.width, height: m.height });
			await page.addInitScript((t) => {
				localStorage.setItem('reasonance.benvenuto', 'si');
				localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
			}, tema);
			await page.goto('/');
			await campo(page).fill('Fammi una pagina per il mio ristorante');
			await campo(page).press('Enter');
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			const dt = await page.evaluateHandle(() => {
				const d = new DataTransfer();
				d.items.add(new File(['x'], 'officina.png', { type: 'image/png' }));
				return d;
			});
			await page.locator('form.campo').dispatchEvent('dragenter', { dataTransfer: dt });
			await expect(page.locator('.trascina')).toBeVisible();
			await guarda(page, 'trascina', tema, m);
		});

// «La chat più grande» (#418, percorso-v1.8.25), alle quattro misure e nei due temi: il risultato nascosto (la chat al centro, la
// linea sotto il campo, compatta a schermo basso), la chat al limite più largo e al più stretto; al telefono una scelta ricordata
// dal computer non cambia niente (il confine e «Mostra solo la chat» non ci sono).
for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi delle colonne (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			const telefono = m.width <= 768;
			if (telefono)
				await page.addInitScript(() => {
					localStorage.setItem('reasonance-risultato', 'nascosto');
					localStorage.setItem('reasonance-colonna', '40');
				});
			await apri(page, tema, m, { fotoDellaPagina: true });
			await campo(page).fill(
				'Fammi una pagina per il mio ristorante: orari, menù e come prenotare'
			);
			await page.getByRole('button', { name: 'Invia', exact: true }).click();
			const nome = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
			await expect(nome).toBeVisible();
			await nome.getByRole('button', { name: 'Crea e comincia' }).click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			const html = page.locator('html');
			const separatore = page.getByRole('separator', { name: 'Larghezza della chat' });
			if (telefono) {
				await expect(separatore).toBeHidden();
				await expect(page.getByRole('button', { name: 'Mostra solo la chat' })).toBeHidden();
				await guarda(page, 'colonne-nascosto', tema, m);
				return;
			}
			await separatore.focus();
			await page.keyboard.press('End');
			await page.waitForTimeout(700);
			await guarda(page, 'colonne-larga', tema, m);
			await page.keyboard.press('Home');
			await page.waitForTimeout(700);
			await guarda(page, 'colonne-minima', tema, m);
			await page.keyboard.press('Control+b');
			await expect(html).toHaveAttribute('data-senza-risultato', '');
			await expect(page.locator('#palco')).toBeHidden();
			await page.waitForTimeout(500);
			await guarda(page, 'colonne-nascosto', tema, m);
		});

// Il confine nella casa (#423, percorso-v1.8.26), alle quattro misure e nei due temi: a riposo (`casa`, qui sopra), la chat al limite più
// largo (a destra «I tuoi progetti» a 26 rem, due tessere per riga) e al più stretto; al telefono e nella finestra stretta niente cambia.
for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi del confine nella casa (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m);
			const separatore = page.getByRole('separator', { name: 'Larghezza della chat' });
			if (m.width <= 768) {
				await expect(separatore).toBeHidden();
				await guarda(page, 'casa', tema, m);
				return;
			}
			await expect(separatore).toBeVisible();
			await separatore.focus();
			await page.keyboard.press('End');
			await page.waitForTimeout(700);
			await guarda(page, 'casa-colonne-larga', tema, m);
			await page.keyboard.press('Home');
			await page.waitForTimeout(700);
			await guarda(page, 'casa-colonne-minima', tema, m);
		});

// La casa col progetto (#426, percorso-v1.8.30), alle quattro misure e nei due temi: l'app aperta con `reasonance .` dentro un progetto, nei quattro stati del
// risultato (il sito acceso, «Avvia il progetto», una cartella con un `index.html`, una cartella senza pagina). Al telefono e nella finestra stretta il
// risultato non è in vista e c'è il progetto in figurina (sugli schermi bassi una riga). In ogni stato: niente scorrimento di lato, axe, i controlli della skill.
const CARTELLA_APERTA = '/home/persona/progetti/ciclofficina';
const STATI_CASA_COL_PROGETTO = {
	'casa-progetto': { progettoAvviabile: 'npm run dev', apertaDa: { cartella: CARTELLA_APERTA } },
	'casa-progetto-avvia': {
		progettoAvviabile: 'npm run dev',
		progettoSpento: true,
		apertaDa: { cartella: CARTELLA_APERTA }
	},
	'casa-progetto-index': {
		apertaDa: { cartella: CARTELLA_APERTA, file: { 'index.html': '<h1>Ciclofficina</h1>' } }
	},
	'casa-progetto-vuota': { apertaDa: { cartella: CARTELLA_APERTA } }
} as const;
for (const tema of TEMI)
	for (const m of MISURE)
		for (const [stato, computerFinto] of Object.entries(STATI_CASA_COL_PROGETTO) as [
			keyof typeof STATI_CASA_COL_PROGETTO,
			(typeof STATI_CASA_COL_PROGETTO)[keyof typeof STATI_CASA_COL_PROGETTO]
		][])
			test(`la casa col progetto, ${stato} (${tema}, ${m.nome})`, async ({ page }) => {
				await apri(page, tema, m, computerFinto as Parameters<typeof apri>[3]);
				// la ricerca del progetto è finita e il risultato ha detto che cosa c'è
				await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa', {
					timeout: 15_000
				});
				await expect(page.locator('html')).toHaveAttribute('data-prima-domanda', '');
				if (m.width > 768) await expect(page.locator('#palco')).toBeVisible();
				else await expect(page.locator('[data-tessera-progetto]')).toBeVisible();
				await guarda(page, stato, tema, m);
			});

/** Le foto dello stesso stato nella pagina viva del percorso, e le due insieme, fianco a fianco. */
test('fianco a fianco con il percorso', async ({ browser }) => {
	test.skip(!conPercorso, 'la pagina viva del percorso (http://127.0.0.1:4310) non risponde');
	test.setTimeout(1_800_000); // gli stati sono cresciuti (anche «com'era»): 600 s non bastavano nemmeno prima, con il percorso acceso
	for (const tema of TEMI)
		for (const m of MISURE) {
			const ctx = await browser.newContext({
				viewport: { width: m.width, height: m.height },
				reducedMotion: 'reduce'
			});
			await ctx.addInitScript((t) => {
				localStorage.setItem('reasonance-tema', t);
				localStorage.setItem('reasonance-movimento', 'ridotto');
			}, tema);
			const p = await ctx.newPage();
			for (const [stato, indirizzo] of Object.entries(STATI) as [Stato, string][]) {
				// la scena si legge al caricamento, e l'indirizzo cambia solo dopo il cancelletto: si passa da una pagina vuota
				await p.goto('about:blank');
				await p.goto(`${PERCORSO}${indirizzo}`);
				// il lavoro arriva in due secondi; nel percorso «fermato» preme Ferma 1,2 s dopo l'arrivo; gli avvisi arrivano
				// uno dopo l'altro a 3,6, 4,8 e 6 s (primo.js)
				const attesa: Partial<Record<Stato, number>> = {
					lavoro: 2500,
					fermato: 5000,
					avvisi: 7000,
					ritorno: 3000,
					storia: 3000,
					// la scheda del punto si apre 0,9 s dopo l'arrivo, la conferma subito dopo (app.js)
					scheda: 3000,
					conferma: 3000,
					giorni: 3000
				};
				await p.waitForTimeout(attesa[stato] ?? 1200);
				const percorso = await p.screenshot();
				let app: Buffer;
				try {
					app = readFileSync(resolve(LUOGHI, nomeFoto(stato, tema, m)));
				} catch {
					continue; // lo stato dell'app non è stato fotografato in questo giro
				}
				const doppia = await ctx.newPage();
				await doppia.setViewportSize({ width: m.width * 2 + 48, height: m.height + 72 });
				await doppia.setContent(`<!doctype html><meta charset="utf-8">
					<body style="margin:0;padding:12px;display:flex;gap:24px;background:#777;font:600 15px system-ui;color:#fff">
					<figure style="margin:0"><figcaption style="padding:0 0 8px">App · ${stato} · ${tema} · ${m.nome}</figcaption>
					<img src="data:image/png;base64,${app.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
					<figure style="margin:0"><figcaption style="padding:0 0 8px">${VERSIONE} · ${STATI[stato]}</figcaption>
					<img src="data:image/png;base64,${percorso.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
					</body>`);
				await doppia.screenshot({ path: resolve(FIANCO, nomeFoto(stato, tema, m)) });
				await doppia.close();
			}
			await ctx.close();
		}
});
