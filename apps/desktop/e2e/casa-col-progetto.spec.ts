import { test, expect, type Page } from '@playwright/test';
import { chiamate, computer, type Computer } from './personas/computer';
import { campo, conversazione } from './personas/percorsi';

// La casa col progetto (#426, `percorso-v1.8.29`, «porting/casa-col-progetto-426»). Una chat nuova che ha già la sua cartella (l'app aperta con
// `reasonance .`, «Apri una cartella» nella casa, una chat nuova dentro un progetto) mostra a destra il risultato del progetto, non «I tuoi
// progetti»: il sito acceso, «Avvia il progetto», la cartella con un `index.html`, la cartella senza pagina. La prima domanda non lo tocca. Il
// computer finto recita il lato Rust: `apertaDa` è la cartella chiesta all'avvio (`da_fuori_iniziale`), con i suoi file.

// `E2E_MOVIMENTO=1`: la stessa suite col movimento pieno (di serie, come ogni prova, con meno movimento): i passaggi si fanno davvero, con le loro uscite
test.use({
	viewport: { width: 1440, height: 900 },
	reducedMotion: process.env.E2E_MOVIMENTO ? 'no-preference' : 'reduce'
});

const CARTELLA = '/home/persona/progetti/ciclofficina';
const PAGINA = { 'index.html': '<h1>Ciclofficina</h1>' };

type Stato = 'sito' | 'avvia' | 'pagina' | 'vuota';
const STATI: Record<Stato, Partial<Computer>> = {
	sito: { progettoAvviabile: 'npm run dev', apertaDa: { cartella: CARTELLA } },
	avvia: {
		progettoAvviabile: 'npm run dev',
		progettoSpento: true,
		apertaDa: { cartella: CARTELLA }
	},
	pagina: { apertaDa: { cartella: CARTELLA, file: PAGINA } },
	vuota: { apertaDa: { cartella: CARTELLA } }
};

/** L'app aperta come con `reasonance .` dentro il progetto (o, senza `stato`, come dal menu: nessuna cartella). */
async function apri(
	page: Page,
	stato?: Stato,
	extra: Partial<Computer> = {},
	{ aspetta = true }: { aspetta?: boolean } = {}
): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		...(stato ? STATI[stato] : {}),
		...extra
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	// aperta dentro il progetto: la cartella arriva dal lato Rust a finestra aperta, e il risultato dice che cosa c'è quando la ricerca è finita
	if (stato && aspetta) {
		await expect(palco(page)).toBeVisible();
		await expect(page.locator('#palco .spento[data-cerca]')).toHaveCount(0);
		await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
	}
}

const palco = (page: Page) => page.locator('#palco');
const progetti = (page: Page) => page.getByRole('region', { name: 'I tuoi progetti' });
const esempi = (page: Page) => page.getByRole('list', { name: 'Per cominciare' });
const nomiEsempi = (page: Page) => esempi(page).getByRole('button').allTextContents();
const storia = (page: Page) => palco(page).getByRole('tab', { name: 'La storia' });
const indica = (page: Page) => palco(page).getByRole('button', { name: 'Indica una parte' });
const radice = (page: Page) => page.locator('html');

const DEL_PROGETTO = [
	'Spiegami il progetto',
	'Cambia i colori della pagina',
	'Aggiungi una pagina dei contatti'
];
const GENERICI = [
	'Una pagina per il negozio',
	'Riordina le foto di una cartella',
	'Fai i conti dal file della banca'
];

/** Aspetta che ciò che entra abbia finito (con il movimento pieno la pagina arriva da `scale(0.985)`): le animazioni infinite (il respiro) no. */
const quieto = (page: Page) =>
	page.evaluate(async () => {
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const inCorsa = document
				.getAnimations()
				.filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
			if (!inCorsa.length) return;
			await Promise.race([
				Promise.all(inCorsa.map((a) => a.finished.catch(() => undefined))),
				new Promise((r) => setTimeout(r, 1500))
			]);
		}
	});

/** Ciò che a destra non deve muoversi alla prima domanda: la scatola del risultato e quella della linea. */
const scatole = async (page: Page) => {
	await quieto(page);
	return page.evaluate(() => {
		const r = (s: string) => {
			const b = document.querySelector(s)?.getBoundingClientRect();
			return b ? [b.x, b.y, b.width, b.height].map((n) => Math.round(n * 10) / 10) : null;
		};
		return {
			palco: r('#palco'),
			finestra: r('#palco .anteprima__finestra'),
			linea: r('section.linea')
		};
	});
};

test.describe('prima della prima domanda, a destra c’è il progetto (non «I tuoi progetti»)', () => {
	test('il sito acceso trovato nella cartella: la pagina com’è, con la sua testata', async ({
		page
	}) => {
		await apri(page, 'sito');
		await expect(palco(page)).toBeVisible();
		await expect(progetti(page)).toHaveCount(0);
		await expect(page.locator('#palco iframe')).toBeVisible();
		await expect(radice(page)).toHaveAttribute('data-prima-domanda', '');
		await expect(radice(page)).toHaveAttribute('data-scena', 'lavoro');
		// la testata col suo stato: «La storia» spenta col suo perché, «Indica una parte» e «In una finestra» accesi
		await expect(storia(page)).toHaveAttribute('aria-disabled', 'true');
		await expect(storia(page)).toHaveAttribute(
			'title',
			'La storia comincia con la prima richiesta'
		);
		await expect(palco(page).locator('.anteprima__titolo')).toHaveText("com'è adesso");
		await expect(palco(page).getByRole('button', { name: 'In una finestra' })).not.toHaveAttribute(
			'aria-disabled',
			'true'
		);
		// la frase della linea sta in cima alla linea, accanto al risultato
		await expect(page.locator('.linea__vuota')).toBeVisible();
		// a sinistra la casa, con gli esempi sul progetto; la testata dice la cartella
		await expect(page.locator('#casa-saluto')).toBeVisible();
		await expect(nomiEsempi(page)).resolves.toEqual(DEL_PROGETTO);
		await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
		// il confine, e il comando che mostra solo la chat, come nel lavoro (#423)
		await expect(page.getByRole('separator', { name: 'Larghezza della chat' })).toBeVisible();
		await expect(page.getByRole('button', { name: /^Mostra solo la chat/ })).toBeVisible();
	});

	test('un progetto che si avvia: «Il sito è spento», «Avvia il progetto» col comando, e «Puoi avviarlo tu»', async ({
		page
	}) => {
		await apri(page, 'avvia');
		await expect(palco(page).getByText('Il sito è spento', { exact: true })).toBeVisible();
		await expect(page.getByText('Puoi avviarlo tu, senza chiedere a Claude.')).toBeVisible();
		await expect(page.getByText('Puoi riaccenderlo tu')).toHaveCount(0);
		await expect(palco(page).getByRole('button', { name: /^Avvia il progetto/ })).toBeVisible();
		await expect(
			palco(page).getByRole('button', { name: /^Mostra il sito della cartella/ })
		).toBeVisible();
		await expect(palco(page).locator('.anteprima__titolo')).toHaveText('spenta');
		// «Indica una parte» spento dice quando serve; «La storia» pure
		await expect(indica(page)).toHaveAttribute('aria-disabled', 'true');
		await expect(indica(page)).toHaveAttribute(
			'title',
			'Indica una parte, quando il sito è acceso'
		);
		await expect(storia(page)).toHaveAttribute('aria-disabled', 'true');
		await expect(nomiEsempi(page)).resolves.toEqual(DEL_PROGETTO);
		// «Avvia il progetto»: il sito si accende e la pagina arriva, senza chiedere a Claude
		await palco(page)
			.getByRole('button', { name: /^Avvia il progetto/ })
			.click();
		await expect(page.locator('#palco iframe')).toBeVisible();
		await expect(indica(page)).not.toHaveAttribute('aria-disabled', 'true');
	});

	test('una cartella con un index.html: «Mostra il sito della cartella», senza «Avvia il progetto»', async ({
		page
	}) => {
		await apri(page, 'pagina');
		await expect(palco(page).getByText('Il sito è spento', { exact: true })).toBeVisible();
		await expect(page.getByText('Puoi avviarlo tu, senza chiedere a Claude.')).toBeVisible();
		await expect(palco(page).getByRole('button', { name: /^Avvia il progetto/ })).toHaveCount(0);
		await expect(palco(page).getByText('Il comando', { exact: true })).toHaveCount(0);
		await expect(nomiEsempi(page)).resolves.toEqual(DEL_PROGETTO);
		await palco(page)
			.getByRole('button', { name: /^Mostra il sito della cartella/ })
			.click();
		await expect(page.locator('#palco iframe')).toBeVisible();
		// il sito è in vista: gli esempi restano sul progetto
		await expect(nomiEsempi(page)).resolves.toEqual(DEL_PROGETTO);
	});

	test('una cartella senza pagina: «Questa cartella non ha una pagina», e gli esempi di sempre', async ({
		page
	}) => {
		await apri(page, 'vuota');
		await expect(page.getByText('Questa cartella non ha una pagina')).toBeVisible();
		await expect(
			page.getByText(
				'I file li trovi in «La cartella». Se Claude fa una pagina, compare qui da sola.'
			)
		).toBeVisible();
		await expect(page.getByText('ha lavorato sui file')).toHaveCount(0);
		await expect(palco(page).getByRole('button', { name: 'Vai alla cartella' })).toBeVisible();
		await expect(nomiEsempi(page)).resolves.toEqual(GENERICI);
		// «Indica una parte» spento dice che serve una pagina, non un sito acceso
		await expect(indica(page)).toHaveAttribute('aria-disabled', 'true');
		await expect(indica(page)).toHaveAttribute('title', 'Quando c’è una pagina');
		await expect(storia(page)).toHaveAttribute('aria-disabled', 'true');
	});

	test('senza cartella la casa è quella di sempre: «I tuoi progetti», niente risultato, esempi di sempre', async ({
		page
	}) => {
		await apri(page);
		await expect(progetti(page)).toBeVisible();
		await expect(palco(page)).toHaveCount(0);
		await expect(radice(page)).not.toHaveAttribute('data-prima-domanda', '');
		await expect(radice(page)).toHaveAttribute('data-scena', 'casa');
		await expect(nomiEsempi(page)).resolves.toEqual(GENERICI);
		await expect(page.locator('[data-tessera-progetto]')).toHaveCount(0);
	});

	test('un esempio sul progetto mette la frase nel campo, ci porta il cursore e non invia niente', async ({
		page
	}) => {
		await apri(page, 'sito');
		await esempi(page).getByRole('button', { name: 'Aggiungi una pagina dei contatti' }).click();
		await expect(campo(page)).toHaveValue(
			'Aggiungi una pagina dei contatti e metti un link nella pagina principale. Chiedimi quali recapiti inserire e, se ti do un indirizzo, aggiungi una mappa.'
		);
		await expect(campo(page)).toBeFocused();
		expect(await chiamate(page, 'agent_start')).toHaveLength(0);
	});

	test('«La storia» spenta non si apre: il clic non fa niente e la testata resta sulla pagina', async ({
		page
	}) => {
		await apri(page, 'sito');
		await storia(page).click({ force: true }); // spento: Playwright non lo clicca senza `force`, una persona sì
		await expect(palco(page).getByRole('tab', { name: 'La pagina' })).toHaveAttribute(
			'aria-selected',
			'true'
		);
		await expect(storia(page)).toHaveAttribute('aria-selected', 'false');
	});

	test('una cartella che si cerca ancora non dice «non ha una pagina» e non sceglie gli esempi', async ({
		page
	}) => {
		// la ricerca del server non risponde per un po': il risultato tace e gli esempi aspettano (nascosti, senza essere letti)
		await page.addInitScript(() => {
			const w = window as unknown as {
				__TAURI_INTERNALS__?: { invoke: (c: string, a?: unknown) => Promise<unknown> };
			};
			let giro = 0;
			const aspetta = () => {
				const t = w.__TAURI_INTERNALS__;
				if (!t) return void setTimeout(aspetta, 0);
				const vero = t.invoke.bind(t);
				t.invoke = (cmd, args) =>
					cmd === 'dev_server_find' && giro++ === 0
						? new Promise((ok) => setTimeout(() => ok(vero(cmd, args)), 1500))
						: vero(cmd, args);
			};
			aspetta();
		});
		await apri(page, 'vuota', {}, { aspetta: false });
		await expect(page.getByText('Questa cartella non ha una pagina')).toHaveCount(0);
		await expect(page.locator('#palco .spento[data-cerca]')).toBeAttached();
		// (nascosta non è nell'albero dell'accessibilità: si cerca per l'attributo)
		await expect(page.locator('[data-esempi]')).toHaveAttribute('data-esempi', 'attesa');
		await expect(page.locator('[data-esempi]')).toBeHidden();
		// finita la ricerca: lo stato giusto, e gli esempi
		await expect(page.getByText('Questa cartella non ha una pagina')).toBeVisible({
			timeout: 8000
		});
		await expect(nomiEsempi(page)).resolves.toEqual(GENERICI);
	});
});

test.describe('la prima domanda non tocca il risultato', () => {
	test('con la cartella già scelta la domanda parte subito, e a destra niente si muove né si ricarica', async ({
		page
	}) => {
		await apri(page, 'sito');
		await expect(page.locator('#palco iframe')).toBeVisible();
		const prima = await scatole(page);
		// la pagina si guarda nel momento in cui nasce il turno (nella pagina stessa, non dopo i miei controlli: più tardi l'agente accende il suo sito, e se la macchina è
		// carica i controlli arrivano a quel punto)
		await page.evaluate(() => {
			const w = window as unknown as { __corniceAlTurno?: boolean };
			const cornice = document.querySelector('#palco iframe');
			const guarda = () => {
				if (w.__corniceAlTurno !== undefined || !document.querySelector('#turni > li.turno'))
					return;
				w.__corniceAlTurno = !!cornice?.isConnected;
				osservatore.disconnect();
			};
			const osservatore = new MutationObserver(guarda);
			osservatore.observe(document.body, { childList: true, subtree: true });
		});
		await campo(page).fill('Metti gli orari della domenica in evidenza');
		await campo(page).press('Enter');
		// nessuna domanda sul nome di una cartella: la cartella c'è
		await expect(page.getByRole('dialog', { name: 'Come chiamo la cartella?' })).toHaveCount(0);
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
		await expect(page.locator('#turni > li.turno')).toHaveCount(1);
		await expect(radice(page)).not.toHaveAttribute('data-prima-domanda', '');
		await expect(page.locator('#casa-saluto')).toHaveCount(0);
		// la pagina è la stessa nel momento in cui la domanda è partita
		expect(
			await page.evaluate(
				() => (window as unknown as { __corniceAlTurno?: boolean }).__corniceAlTurno
			)
		).toBe(true);
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		// la destra com'era: le stesse scatole, e la stessa pagina (la cornice non è stata rifatta)
		expect(await scatole(page)).toEqual(prima);
		await expect(storia(page)).not.toHaveAttribute('aria-disabled', 'true');
		await expect(page.locator('.linea__vuota')).toBeHidden();
		// il lavoro è andato nella cartella aperta, non in una nuova
		const avvio = (await chiamate(page, 'agent_start'))[0];
		expect(JSON.stringify(avvio?.args)).toContain(CARTELLA);
		expect(await chiamate(page, 'project_create')).toHaveLength(0);
	});

	test('nella cartella vuota la pagina arriva da sola, dopo la richiesta, e la storia si accende', async ({
		page
	}) => {
		await apri(page, 'vuota');
		const prima = await scatole(page);
		await campo(page).fill('Fammi una pagina per la Ciclofficina Rossi');
		await campo(page).press('Enter');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
		// la cornice del risultato non cambia misura: dentro, la frase della cartella lascia il posto all'attesa della pagina
		expect((await scatole(page)).palco).toEqual(prima.palco);
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await expect(page.locator('#palco iframe')).toBeVisible({ timeout: 10_000 });
		await expect(storia(page)).not.toHaveAttribute('aria-disabled', 'true');
	});
});

test.describe('«Nuova chat» e Ctrl N dentro un progetto tengono la cartella e il sito', () => {
	test('Ctrl N dalla casa col progetto: la chat è la stessa, la cartella resta, il sito non si spegne', async ({
		page
	}) => {
		await apri(page, 'sito');
		const cornice = await page.locator('#palco iframe').elementHandle();
		await page.keyboard.press('Control+n');
		await expect(palco(page)).toBeVisible();
		await expect(progetti(page)).toHaveCount(0);
		await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
		await expect(page.locator('#palco iframe')).toBeVisible();
		expect(await cornice!.evaluate((n) => n.isConnected), 'la pagina non è stata rifatta').toBe(
			true
		);
		await expect(nomiEsempi(page)).resolves.toEqual(DEL_PROGETTO);
	});

	test('«Nuova chat» del menu del progetto, dalla casa col progetto: lo stesso', async ({
		page
	}) => {
		await apri(page, 'sito');
		await page.locator('.testata__progetto').click();
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: /^Nuova chat/ })
			.click();
		await expect(palco(page)).toBeVisible();
		await expect(page.locator('#palco iframe')).toBeVisible();
		await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
		await expect(progetti(page)).toHaveCount(0);
	});

	test('Ctrl N da una chat cominciata nel progetto: una chat vuota nella stessa cartella, il sito resta', async ({
		page
	}) => {
		await apri(page, 'sito');
		await campo(page).fill('Metti gli orari in evidenza');
		await campo(page).press('Enter');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await expect(page.locator('#palco iframe')).toBeVisible();
		await page.keyboard.press('Control+n');
		await expect(page.locator('#casa-saluto')).toBeVisible();
		await expect(radice(page)).toHaveAttribute('data-prima-domanda', '');
		await expect(page.locator('#palco iframe')).toBeVisible();
		await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
	});

	test('«I tuoi progetti» del menu porta alla casa senza cartella, con i progetti; «Apri una cartella» torna al progetto', async ({
		page
	}) => {
		await apri(page, 'sito');
		await page.locator('.testata__progetto').click();
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: /^I tuoi progetti/ })
			.click();
		await expect(progetti(page)).toBeVisible();
		await expect(palco(page)).toHaveCount(0);
		await expect(radice(page)).toHaveAttribute('data-scena', 'casa');
		await expect(page.locator('.conversazione__dove')).toContainText('una cartella nuova');
		await expect(nomiEsempi(page)).resolves.toEqual(GENERICI);
		// e da lì la cartella si riapre: il progetto torna a destra
		await progetti(page)
			.getByRole('button', { name: /Apri una cartella/ })
			.click();
		await expect(palco(page)).toBeVisible();
		await expect(progetti(page)).toHaveCount(0);
		await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
		await expect(nomiEsempi(page)).resolves.toEqual(DEL_PROGETTO);
	});

	test('«Una cartella nuova» in «Dove lavoriamo» torna alla casa senza cartella', async ({
		page
	}) => {
		await apri(page, 'sito');
		await page.locator('.conversazione__dove .testata__scelta').first().click();
		const dove = page.getByRole('dialog', { name: 'Dove lavoriamo' });
		await dove.getByRole('radio', { name: /Una cartella nuova/ }).click();
		await expect(progetti(page)).toBeVisible();
		await expect(palco(page)).toHaveCount(0);
		await expect(radice(page)).toHaveAttribute('data-scena', 'casa');
	});
});

test.describe('«Apri una cartella» nella casa', () => {
	test('la cartella scelta diventa il progetto: a destra il risultato, e il lavoro va lì', async ({
		page
	}) => {
		await apri(page, undefined, { progettoAvviabile: 'npm run dev' });
		await expect(progetti(page)).toBeVisible();
		await progetti(page)
			.getByRole('button', { name: /Apri una cartella/ })
			.click();
		await expect(palco(page)).toBeVisible();
		await expect(progetti(page)).toHaveCount(0);
		await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
		await expect(page.locator('#palco iframe')).toBeVisible();
		await expect(radice(page)).toHaveAttribute('data-prima-domanda', '');
		await campo(page).fill('Metti gli orari in evidenza');
		await campo(page).press('Enter');
		await expect(page.getByRole('dialog', { name: 'Come chiamo la cartella?' })).toHaveCount(0);
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		expect(JSON.stringify((await chiamate(page, 'agent_start'))[0]?.args)).toContain(CARTELLA);
	});
});

test.describe('«Mostra solo la chat» e il confine nella casa col progetto', () => {
	test('Ctrl B nasconde il risultato e lo riapre; la prima domanda col risultato nascosto va', async ({
		page
	}) => {
		await apri(page, 'sito');
		await page.keyboard.press('Control+b');
		await expect(radice(page)).toHaveAttribute('data-senza-risultato', '');
		await expect(palco(page)).toBeHidden();
		await expect(page.locator('#casa-saluto')).toBeVisible();
		await page.keyboard.press('Control+b');
		await expect(radice(page)).not.toHaveAttribute('data-senza-risultato', '');
		await expect(palco(page)).toBeVisible();
		await page.keyboard.press('Control+b');
		await expect(palco(page)).toBeHidden();
		await campo(page).fill('Metti gli orari in evidenza');
		await campo(page).press('Enter');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		await expect(page.locator('#turni > li.turno')).toHaveCount(1);
	});

	test('il confine si sposta con le frecce e la misura resta alla prima domanda', async ({
		page
	}) => {
		await apri(page, 'sito');
		const separatore = page.getByRole('separator', { name: 'Larghezza della chat' });
		await separatore.focus();
		const larga = () =>
			page
				.locator('.app__corpo')
				.evaluate((e) => parseFloat(getComputedStyle(e).gridTemplateColumns));
		const prima = await larga();
		await page.keyboard.press('ArrowRight');
		await page.waitForTimeout(500);
		const dopo = await larga();
		expect(dopo).toBeGreaterThan(prima);
		await campo(page).fill('Metti gli orari in evidenza');
		await campo(page).press('Enter');
		await expect(page.locator('#turni > li.turno')).toHaveCount(1);
		await page.waitForTimeout(600);
		expect(Math.abs((await larga()) - dopo)).toBeLessThan(2);
	});
});

test.describe('gli stati che una persona provoca senza volerlo', () => {
	test('ricaricata la pagina (il riavvio), la chat vuota ha ancora la sua cartella: la casa col progetto torna', async ({
		page
	}) => {
		await apri(page, 'sito');
		await page.reload();
		await expect(campo(page)).toBeVisible({ timeout: 20_000 });
		await expect(palco(page)).toBeVisible();
		await expect(radice(page)).toHaveAttribute('data-prima-domanda', '');
		await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
		await expect(progetti(page)).toHaveCount(0);
	});

	test('in una scheda in secondo piano il passaggio non aspetta niente: la scena è subito quella giusta', async ({
		page
	}) => {
		await apri(page, 'sito');
		await page.evaluate(() => {
			// la scheda è dietro: i fotogrammi non arrivano, e un passaggio che li aspettasse resterebbe a metà
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
		});
		await page.locator('.testata__progetto').click();
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: /^I tuoi progetti/ })
			.click();
		await expect(progetti(page)).toBeVisible();
		await expect(palco(page)).toHaveCount(0);
		await expect(radice(page)).toHaveAttribute('data-scena', 'casa');
	});

	test('due gesti uno dopo l’altro, «I tuoi progetti» e «Apri una cartella», non lasciano la finestra a metà', async ({
		page
	}) => {
		await apri(page, 'sito');
		await page.locator('.testata__progetto').click();
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: /^I tuoi progetti/ })
			.click();
		// subito, senza aspettare che il passaggio finisca
		await progetti(page)
			.getByRole('button', { name: /Apri una cartella/ })
			.click();
		await expect(palco(page)).toBeVisible();
		await expect(progetti(page)).toHaveCount(0);
		await expect(radice(page)).toHaveAttribute('data-prima-domanda', '');
		await expect(page.locator('.conversazione__dove')).toContainText('ciclofficina');
		await expect(nomiEsempi(page)).resolves.toEqual(DEL_PROGETTO);
	});
});

// Il giudizio dell'app (#426, giudizio-app.md): alla prima domanda la destra non cambia in un fotogramma (B1), l'app aperta con `reasonance .` non
// mostra mai la casa senza cartella (B3), e dopo «Avvia il progetto» il fuoco va alla pagina (M3).
test.describe('alla prima domanda, a destra, in ogni stato', () => {
	for (const stato of ['avvia', 'pagina'] as const)
		test(`${stato}: il pannello del sito spento resta com’è mentre Claude lavora, con i suoi comandi (B1)`, async ({
			page
		}) => {
			await apri(page, stato);
			const comando = palco(page).getByRole('button', {
				name: stato === 'avvia' ? /^Avvia il progetto/ : /^Mostra il sito della cartella/
			});
			await expect(comando).toBeVisible();
			const prima = await palco(page).innerText();
			// il palco si guarda nel momento in cui nasce il turno, nella pagina stessa: più tardi l'agente accende il suo sito, e il pannello se ne va davvero
			// (con la macchina carica i miei controlli arriverebbero a quel punto)
			await page.evaluate(() => {
				const w = window as unknown as { __alTurno?: { testo: string; attesa: boolean } };
				const guarda = () => {
					if (w.__alTurno || !document.querySelector('#turni > li.turno')) return;
					const testo = (document.querySelector('#palco') as HTMLElement).innerText;
					w.__alTurno = {
						testo,
						attesa: testo.includes('La pagina arriva appena il sito è pronto.')
					};
					osservatore.disconnect();
				};
				const osservatore = new MutationObserver(guarda);
				osservatore.observe(document.body, { childList: true, subtree: true, characterData: true });
			});
			await campo(page).fill('Metti gli orari della domenica in evidenza');
			await campo(page).press('Enter');
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
			await expect(page.locator('#turni > li.turno')).toHaveCount(1);
			// la persona può ancora accendere il sito mentre Claude lavora: il pannello e il suo comando sono lì, e nessuna frase d'attesa al loro posto
			const alTurno = await page.evaluate(
				() => (window as unknown as { __alTurno?: { testo: string; attesa: boolean } }).__alTurno
			);
			expect(alTurno?.attesa, 'nessuna frase d’attesa al posto del pannello').toBe(false);
			expect(alTurno?.testo, 'il pannello è com’era, coi suoi comandi').toBe(prima);
		});

	test('vuota: la frase della cartella lascia il posto all’attesa della pagina, e questa arriva (B1)', async ({
		page
	}) => {
		await apri(page, 'vuota');
		await expect(palco(page).getByText('Questa cartella non ha una pagina')).toBeVisible();
		await campo(page).fill('Fammi una pagina per la Ciclofficina Rossi');
		await campo(page).press('Enter');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
		await expect(palco(page).getByText('La pagina arriva appena il sito è pronto.')).toBeVisible();
		await expect(palco(page).getByText('Questa cartella non ha una pagina')).toHaveCount(0);
	});
});

test.describe('aperta con `reasonance .`', () => {
	test('con la cartella d’avvio che arriva in ritardo non si vede mai la casa senza cartella (B3)', async ({
		page
	}) => {
		// il lato Rust risponde a `da_fuori_iniziale` dopo il primo disegno: in nessun fotogramma «I tuoi progetti», e gli esempi di sempre mai
		await page.addInitScript(() => {
			const w = window as unknown as { __visti: string[] };
			w.__visti = [];
			const f = () => {
				const progetti = document.querySelector('.casa__progetti, #progetti-titolo');
				const corpo = document.querySelector<HTMLElement>('#main');
				const visibile = !!corpo && getComputedStyle(corpo).visibility !== 'hidden';
				if (progetti && visibile) w.__visti.push('progetti');
				const esempi = document.querySelector('[data-esempi]');
				if (esempi && visibile && getComputedStyle(esempi).visibility !== 'hidden')
					w.__visti.push(`esempi:${esempi.getAttribute('data-esempi')}`);
				requestAnimationFrame(f);
			};
			f();
		});
		await apri(page, 'sito', { daFuoriRitardoMs: 800 });
		await expect(page.locator('#palco iframe')).toBeVisible();
		await page.waitForTimeout(600);
		const visti = await page.evaluate(() => [
			...new Set((window as unknown as { __visti: string[] }).__visti)
		]);
		expect(visti, 'nessun fotogramma della casa senza cartella').not.toContain('progetti');
		expect(visti, 'e nessun esempio di sempre').not.toContain('esempi:generici');
		expect(visti).toContain('esempi:progetto');
	});

	test('senza una cartella d’avvio la casa arriva con i suoi progetti, anche se il lato Rust risponde tardi', async ({
		page
	}) => {
		await apri(page, undefined, { daFuoriRitardoMs: 600 });
		await expect(progetti(page)).toBeVisible();
		await expect(radice(page)).toHaveAttribute('data-scena', 'casa');
		await expect(nomiEsempi(page)).resolves.toEqual(GENERICI);
		await expect(palco(page)).toHaveCount(0);
	});
});

test('dopo «Avvia il progetto» (anche da tastiera) il fuoco va alla pagina, non sul corpo (M3)', async ({
	page
}) => {
	await apri(page, 'avvia');
	const avvia = palco(page).getByRole('button', { name: /^Avvia il progetto/ });
	await avvia.focus();
	await page.keyboard.press('Enter');
	await expect(page.locator('#palco iframe')).toBeVisible();
	await expect
		.poll(() =>
			page.evaluate(() => {
				const a = document.activeElement;
				return a?.tagName === 'IFRAME' ? (a.getAttribute('title') ?? '') : (a?.tagName ?? '');
			})
		)
		.toMatch(/^La pagina, com/);
});

/** Al telefono il risultato è un foglio chiuso: si aspetta la figurina, e che la ricerca del progetto sia finita. */
async function apriAlTelefono(
	page: Page,
	stato: Stato,
	extra: Partial<Computer> = {}
): Promise<void> {
	await apri(page, stato, extra, { aspetta: false });
	await expect(page.locator('[data-tessera-progetto]')).toBeVisible();
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
}
// Percorso v1.8.31 (giudizio dell'app M2): al telefono, col sito acceso, finché l'app non ha la foto della pagina la figurina è la riga; con la foto è la figurina.
const PNG_UN_PIXEL =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
test.describe('al telefono, la figurina del sito acceso', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	const figurina = (page: Page) => page.locator('[data-tessera-progetto]');
	const laFiguraSiVede = (page: Page) =>
		page.evaluate(
			() =>
				getComputedStyle(document.querySelector('[data-tessera-progetto] .tessera__figura')!)
					.display !== 'none'
		);

	test('senza la foto della pagina è la riga: il segno, il nome, lo stato; non un riquadro vuoto con l’occhio (M2)', async ({
		page
	}) => {
		await apriAlTelefono(page, 'sito');
		await expect(figurina(page)).toBeVisible();
		await expect(figurina(page)).toHaveAttribute('data-senza-foto', '');
		expect(await laFiguraSiVede(page), 'niente riquadro grande').toBe(false);
		await expect(figurina(page)).toContainText('La pagina, com’è adesso');
		const r = (await figurina(page).boundingBox())!;
		expect(r.height, 'una riga, non una figurina alta').toBeLessThan(80);
		expect(r.height).toBeGreaterThanOrEqual(44); // si prende col dito
		// larga quanto la colonna (#434, `percorso-v1.8.33`): la riga sta in cima, subito sotto la frase della cartella di cui mostra la pagina, e prende
		// tutta la colonna. Prima era larga come la figurina che la sostituirà (una tessera e mezza, 264 px) e, senza foto, restava in basso attaccata al
		// saluto con un vuoto sopra (390×844: 210 px)
		const colonna = (await page.locator('#casa-saluto').boundingBox())!.width;
		expect(Math.round(r.width)).toBe(Math.round(colonna));
		// e sta sotto la frase della cartella, non in basso: il vuoto sta fra la riga e il saluto, che resta vicino al campo
		const frase = (await page.locator('.testata__progetto').boundingBox())!;
		expect(
			r.y - (frase.y + frase.height),
			'la riga sta subito sotto la testata, non lontano'
		).toBeLessThan(120);
		await figurina(page).tap();
		await expect(palco(page)).toBeVisible();
	});

	test('con la foto della pagina è la figurina, con la pagina in piccolo', async ({ page }) => {
		await page.addInitScript(
			({ cartella, png }) =>
				localStorage.setItem(
					'reasonance.miniature',
					JSON.stringify({ [cartella]: { png, quando: Date.now() } })
				),
			{ cartella: CARTELLA, png: PNG_UN_PIXEL }
		);
		await apriAlTelefono(page, 'sito');
		await expect(figurina(page)).toBeVisible();
		await expect(figurina(page)).not.toHaveAttribute('data-senza-foto', '');
		expect(await laFiguraSiVede(page)).toBe(true);
		await expect(figurina(page).locator('.tessera__figura img')).toBeVisible();
	});

	test('la foto arriva dopo (il sito si vede in grande): la riga lascia il posto alla figurina, e il saluto non salta', async ({
		page
	}) => {
		await apriAlTelefono(page, 'sito', { fotoDellaPagina: true });
		await expect(figurina(page)).toBeVisible();
		await expect(figurina(page)).not.toHaveAttribute('data-senza-foto', '', { timeout: 15_000 });
		await expect(figurina(page).locator('.tessera__figura img')).toBeVisible();
		expect(await laFiguraSiVede(page)).toBe(true);
	});

	for (const stato of ['avvia', 'pagina', 'vuota'] as const)
		test(`${stato}: la figurina ha il suo segno (spegni o cartella), non la riga, e non cambia quando arriva una foto`, async ({
			page
		}) => {
			await apriAlTelefono(page, stato);
			await expect(figurina(page)).toBeVisible();
			await expect(figurina(page)).not.toHaveAttribute('data-senza-foto', '');
			expect(await laFiguraSiVede(page)).toBe(true);
			await expect(figurina(page).locator('.tessera__figura--apri')).toBeVisible();
		});
});

test.describe('su uno schermo basso la figurina resta la riga, anche con la foto', () => {
	test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
	test('360×640 con la foto: la riga, senza lampeggi', async ({ page }) => {
		await page.addInitScript(
			({ cartella, png }) =>
				localStorage.setItem(
					'reasonance.miniature',
					JSON.stringify({ [cartella]: { png, quando: Date.now() } })
				),
			{ cartella: CARTELLA, png: PNG_UN_PIXEL }
		);
		await apriAlTelefono(page, 'sito');
		const fig = page.locator('[data-tessera-progetto]');
		await expect(fig).toBeVisible();
		expect(
			await fig.evaluate(
				(e) => getComputedStyle(e.querySelector('.tessera__figura')!).display === 'none'
			)
		).toBe(true);
		expect((await fig.boundingBox())!.height).toBeLessThan(80);
	});
});

// Giudizio dell'app #436 (m-app1): «all'avvio gli esempi possono cambiare sotto gli occhi». Il campionatore del giudizio contava anche la lista nascosta (finché non si sa che
// cosa c'è nella cartella la lista tiene le parole di sempre, ma è `visibility: hidden` e `inert`): visibile, la persona vede soltanto quelli del progetto. Si guarda ciò che si
// vede, a ogni fotogramma dalla nascita della pagina, con meno movimento, al telefono e al computer. È lo stesso nella 2.2.5 (`e452754`): non c'è un lampo, né nuovo né vecchio.
for (const [nome, viewport, tocco] of [
	['390×844', { width: 390, height: 844 }, true],
	['1440×900', { width: 1440, height: 900 }, false]
] as const)
	test(`all’avvio dentro un progetto la lista mostra solo gli esempi del progetto, mai quelli di sempre, nemmeno per un fotogramma (${nome}, meno movimento)`, async ({
		browser
	}) => {
		const contesto = await browser.newContext({
			viewport,
			hasTouch: tocco,
			isMobile: tocco,
			reducedMotion: 'reduce'
		});
		const page = await contesto.newPage();
		await page.addInitScript(() => {
			const w = window as unknown as { __visti: string[] };
			w.__visti = [];
			const t0 = performance.now();
			let ultimo = '';
			const giro = (): void => {
				const ul = document.querySelector<HTMLElement>('.casa__esempi ul');
				if (ul) {
					let o = 1;
					for (let n: Element | null = ul; n; n = n.parentElement)
						o *= +getComputedStyle(n).opacity;
					const si =
						getComputedStyle(ul).visibility !== 'hidden' && o > 0.05 && ul.offsetParent !== null;
					const nomi = si
						? [...ul.querySelectorAll('.esempio__nome')].map((e) => e.textContent).join('|')
						: '';
					if (nomi !== ultimo) {
						w.__visti.push(`${Math.round(performance.now() - t0)} ms: ${nomi || '(niente)'}`);
						ultimo = nomi;
					}
				}
				requestAnimationFrame(giro);
			};
			requestAnimationFrame(giro);
		});
		if (tocco) await apriAlTelefono(page, 'sito');
		else await apri(page, 'sito');
		await page.waitForTimeout(1500);
		const visti = await page.evaluate(() => (window as unknown as { __visti: string[] }).__visti);
		const nomi = visti.filter((v) => !v.endsWith('(niente)'));
		expect(nomi, `ciò che si è visto: ${visti.join(' → ')}`).toHaveLength(1);
		expect(nomi[0]).toMatch(
			/Spiegami il progetto\|Cambia i colori della pagina\|Aggiungi una pagina dei contatti$/
		);
		await contesto.close();
	});
