import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer, type Computer } from '../personas/computer';
import { campo } from '../personas/percorsi';
import { allaCasaConIProgetti, colonna, elenco, invia } from '../aiuti';

// La casa e gli avvisi col testo grande (#441, `percorso-v1.8.37`): i sette punti dell'incarico della direzione e le correzioni dopo il giudizio, sulla pagina
// vera. Si guarda ciò che si vede (rettangoli, scorrimento, fuoco), non il testo del documento. Ogni prova cade sulla 2.2.6 (`af6280a`) per il difetto che
// cura: l'elenco sta in `screenshot-app-test/testo-grande-441/giri/` (la 2.2.6 in `prima/`). Foto in `screenshot-app-test/testo-grande-441/foto/`.
//
//  1  la riga dell'archivio non si restringe (già nell'app; avvisi-minori-436.spec.ts): qui il suo posto
//  2  360×640: la casa non ha un riquadro che scorre da sé, con e senza l'avviso; sopra il campo il saluto e il primo esempio interi
//  3  520×740 (anche nella cartella di documenti con l'avviso): nessun riquadro che scorre da sé, almeno un esempio intero sopra il campo
//  4  360×640 al 200%: la testata non va su tre righe e la freccia non resta sola; «La pagina» è solo l'occhio dove non c'è posto
//  5  «Progetti e chat» senza chat: «Ancora nessuna chat.»; «Nessuna chat con queste parole.» solo con una ricerca
//  6  la cartella di documenti al telefono è una riga col segno della cartella, non il riquadro dell'icona
//  7  1440×900 al 200%: l'avviso nel lavoro non copre la fine di un link nel turno
//  m2 un occhio solo; m-n2 nella cartella di documenti con l'avviso la carta sta attaccata alla testata; V5 il fuoco dopo la × col mouse

const FOTO = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/testo-grande-441/foto/prove'
);
const CARTELLA = '/home/persona/progetti/ciclofficina';
const DISCO = 'Error: database or disk is full (SQLITE_FULL)';
const DOCUMENTI = { 'lettera.docx': '', 'preventivo.pdf': '', 'verbale.pdf': '' };

type Scena = 'casa' | 'casa-avviso' | 'sito' | 'sito-avviso' | 'documenti' | 'documenti-avviso';
const SCENE: Record<Scena, Partial<Computer>> = {
	casa: {},
	'casa-avviso': { archivioRotto: DISCO },
	sito: { progettoAvviabile: 'npm run dev', apertaDa: { cartella: CARTELLA } },
	'sito-avviso': {
		progettoAvviabile: 'npm run dev',
		apertaDa: { cartella: CARTELLA },
		archivioRotto: DISCO
	},
	documenti: { apertaDa: { cartella: CARTELLA, file: DOCUMENTI } },
	'documenti-avviso': {
		apertaDa: { cartella: CARTELLA, file: DOCUMENTI },
		archivioRotto: DISCO
	}
};
const MISURE: Record<string, string> = {
	'100': '',
	'150': 'xlarge',
	'175': 'xxlarge',
	'200': 'double'
};

async function apri(page: Page, scena: Scena, misura = '100', extra: Partial<Computer> = {}) {
	await page.addInitScript((m) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		if (m) localStorage.setItem('reasonance-font-size', m);
	}, MISURE[misura]!);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		...SCENE[scena],
		...extra
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
	if (scena.endsWith('avviso')) {
		await expect(page.locator('.avviso[data-fermo]')).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(1400); // la casa gli fa posto, poi la carta entra; i posti si assestano
	} else await page.waitForTimeout(500);
}

async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

interface Scatola {
	top: number;
	bottom: number;
	left: number;
	right: number;
}
/** Dove sta ciò che conta, con la pagina ferma in cima; null se non si vede. */
const dove = (page: Page) =>
	page.evaluate(() => {
		document.querySelector('.app__corpo')?.scrollTo(0, 0);
		const R = (s: string): Scatola | null => {
			const e = document.querySelector<HTMLElement>(s);
			if (!e || !e.getClientRects().length || e.hidden) return null;
			const r = e.getBoundingClientRect();
			return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
		};
		const radice = document.documentElement;
		const casa = document.querySelector<HTMLElement>('#casa-inizio');
		const corpo = document.querySelector<HTMLElement>('.app__corpo');
		const stile = casa ? getComputedStyle(casa) : null;
		const scorreDaSe = (el: HTMLElement | null): boolean =>
			!!el &&
			/(auto|scroll)/.test(getComputedStyle(el).overflowY) &&
			el.scrollHeight > el.clientHeight + 1;
		return {
			casaScorreDaSe: scorreDaSe(casa),
			casaSh: casa?.scrollHeight ?? 0,
			casaCh: casa?.clientHeight ?? 0,
			casaOv: stile?.overflowY ?? '',
			corpoScorre: !!corpo && corpo.scrollHeight > corpo.clientHeight + 1,
			finestraScorreInOrizzontale: radice.scrollWidth > innerWidth + 1,
			scorre: radice.hasAttribute('data-casa-scorre'),
			occhio: radice.hasAttribute('data-testata-occhio'),
			testata: R('.conversazione__testa'),
			avviso: R('.avviso[data-fermo]'),
			tessera: R('[data-tessera-progetto]'),
			saluto: R('.casa__saluto'),
			esempi: [...document.querySelectorAll<HTMLElement>('.casa__esempi li')]
				.filter((li) => !li.hidden && li.getClientRects().length)
				.map((li) => {
					const r = li.getBoundingClientRect();
					return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
				}),
			progetti: R('.casa__progetti'),
			campo: R('.conversazione__campo')
		};
	});

// ---------- 2 e 3: la casa non ha un riquadro che scorre da sé ----------

for (const f of [
	{ nome: '360x640', w: 360, h: 640 },
	{ nome: '520x740', w: 520, h: 740 }
] as const)
	test.describe(`punti 2 e 3: la casa a ${f.nome} col tocco`, () => {
		test.use({
			viewport: { width: f.w, height: f.h },
			hasTouch: true,
			isMobile: true,
			deviceScaleFactor: 2
		});
		const scene: Scena[] =
			f.nome === '360x640'
				? ['casa', 'casa-avviso', 'sito', 'sito-avviso']
				: ['casa', 'casa-avviso', 'sito', 'documenti', 'documenti-avviso'];
		for (const scena of scene)
			test(`${scena}: nessun riquadro che scorre da sé; il saluto e almeno un esempio interi sopra il campo`, async ({
				page
			}) => {
				await apri(page, scena);
				const d = await dove(page);
				await foto(page, `casa-${scena}-${f.nome}`);
				expect(
					d.casaScorreDaSe,
					`la colonna scorre da sé (${d.casaSh} su ${d.casaCh}, ${d.casaOv})`
				).toBe(false);
				expect(d.finestraScorreInOrizzontale, 'scorre in orizzontale').toBe(false);
				// sopra il campo: il saluto intero e almeno un esempio intero (mai un riquadro alto 192 px con la frase tagliata)
				const cima = d.campo!.top;
				expect(d.saluto!.bottom, 'il saluto è sopra il campo').toBeLessThanOrEqual(cima + 0.5);
				expect(d.saluto!.top, 'il saluto si vede dall’alto').toBeGreaterThanOrEqual(
					d.testata!.bottom - 1
				);
				expect(
					d.esempi.filter((e) => e.bottom <= cima + 0.5).length,
					'esempi interi sopra il campo'
				).toBeGreaterThanOrEqual(1);
				// l'avviso è per intero sopra il campo, nella pagina (una riga della colonna)
				if (d.avviso) expect(d.avviso.bottom).toBeLessThanOrEqual(cima + 0.5);
				// «I tuoi progetti»: sopra il campo come prima, o sotto il campo se la colonna non ci sta (la finestra scorre tutta)
				if (d.progetti) {
					if (d.scorre)
						expect(d.progetti.top, 'i progetti vanno sotto il campo').toBeGreaterThanOrEqual(
							cima - 0.5
						);
					else expect(d.progetti.bottom, 'i progetti sopra il campo').toBeLessThanOrEqual(cima + 1);
				}
			});
		if (f.nome === '360x640') {
			test('dalla casa con la finestra che scorre (`data-casa-scorre`) alla prima domanda: nel lavoro l’attributo non resta, e il campo sta in fondo allo schermo', async ({
				page
			}) => {
				await apri(page, 'casa-avviso');
				expect((await dove(page)).scorre, 'nella casa la finestra scorre').toBe(true);
				await campo(page).fill('Fammi una pagina di benvenuto');
				await campo(page).press('Enter');
				// la cartella nuova ha bisogno del suo nome: si accetta quello proposto
				await page
					.getByRole('dialog', { name: 'Come chiamo la cartella?' })
					.getByRole('button', { name: /Crea e comincia/ })
					.tap();
				await expect(page.locator('#turni > li.turno').last()).toBeVisible({ timeout: 15_000 });
				await expect(page.locator('html')).not.toHaveAttribute('data-scena', 'casa');
				await page.waitForTimeout(1500);
				const lavoro = await page.evaluate(() => ({
					scorre: document.documentElement.hasAttribute('data-casa-scorre'),
					campoFondo: document.querySelector('.conversazione__campo')!.getBoundingClientRect()
						.bottom,
					campoAlto: document.querySelector('.conversazione__campo')!.getBoundingClientRect()
						.height,
					altezza: innerHeight
				}));
				await foto(page, 'casa-avviso-360x640-nel-lavoro');
				expect(lavoro.scorre, 'data-casa-scorre resta nel lavoro').toBe(false);
				expect(lavoro.campoAlto, 'il campo non è schiacciato').toBeGreaterThan(60);
				expect(lavoro.campoFondo, 'il campo sta in fondo allo schermo').toBeGreaterThanOrEqual(
					lavoro.altezza - 2
				);
			});
			test('la casa senza l’avviso resta com’era: i progetti sopra il campo, la finestra non scorre', async ({
				page
			}) => {
				await apri(page, 'casa');
				const d = await dove(page);
				expect(d.scorre).toBe(false);
				expect(d.corpoScorre).toBe(false);
				expect(d.progetti!.bottom).toBeLessThanOrEqual(d.campo!.top + 1);
			});
			test('con l’avviso la finestra scorre tutta e «I tuoi progetti» si raggiungono sotto il campo', async ({
				page
			}) => {
				await apri(page, 'casa-avviso');
				const d = await dove(page);
				expect(d.scorre, 'data-casa-scorre').toBe(true);
				expect(d.corpoScorre, 'scorre il corpo').toBe(true);
				// fra gli esempi e il campo non resta una fascia vuota di 100 px o più
				const ultimo = d.esempi.at(-1)!;
				expect(d.campo!.top - ultimo.bottom, 'fascia fra l’ultimo esempio e il campo').toBeLessThan(
					100
				);
				// i progetti sono dopo il campo: si raggiungono scorrendo
				await page.evaluate(() =>
					document
						.querySelector('.app__corpo')!
						.scrollTo(0, document.querySelector('.app__corpo')!.scrollHeight)
				);
				const fine = await page.evaluate(() => {
					const r = document.querySelector('.casa__progetti')!.getBoundingClientRect();
					return { top: r.top, bottom: r.bottom, h: innerHeight };
				});
				expect(fine.bottom).toBeLessThanOrEqual(fine.h + 1);
				await foto(page, 'casa-avviso-360x640-in-fondo');
			});
		}
	});

// ---------- 4: la testata col testo grande ----------

test.describe('punto 4: la testata a 360×640 al 200%', () => {
	test.use({
		viewport: { width: 360, height: 640 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 2
	});
	test('non va su tre righe, la freccia del menu non resta sola e «La pagina» è solo l’occhio, che ha ancora il suo nome', async ({
		page
	}) => {
		await apri(page, 'sito', '200');
		await foto(page, 'testata-360x640-200');
		const t = await page.evaluate(() => {
			const nome = document.querySelector<HTMLElement>('.testata__progetto > span')!;
			const freccia = document.querySelector<HTMLElement>('.testata__progetto > .icona')!;
			const range = document.createRange();
			range.selectNodeContents(nome);
			const righe = [...range.getClientRects()].filter((r) => r.width > 0);
			const ultima = righe.at(-1)!;
			const fr = freccia.getBoundingClientRect();
			const pagina = document.querySelector<HTMLElement>('[data-apri-anteprima]')!;
			const rp = pagina.getBoundingClientRect();
			const tocco =
				parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--comando-tocco')) *
				parseFloat(getComputedStyle(document.documentElement).fontSize);
			return {
				righeDelNome: new Set(righe.map((r) => Math.round(r.top))).size,
				ultimaTop: ultima.top,
				ultimaBottom: ultima.bottom,
				ultimaRight: ultima.right,
				frTop: fr.top,
				frBottom: fr.bottom,
				frLeft: fr.left,
				testataH: document.querySelector('.conversazione__testa')!.getBoundingClientRect().height,
				paginaW: rp.width,
				paginaFont: parseFloat(getComputedStyle(pagina).fontSize),
				paginaVisibile: pagina.getClientRects().length > 0,
				tocco
			};
		});
		expect(t.righeDelNome, 'il nome su al massimo due righe').toBeLessThanOrEqual(2);
		// la freccia è sulla riga dell'ultima parola del nome, a destra di lei: non sola sotto
		expect(t.frTop, 'la freccia sta sulla riga dell’ultima parola').toBeLessThan(
			t.ultimaBottom - 2
		);
		expect(t.frBottom).toBeGreaterThan(t.ultimaTop + 2);
		expect(t.frLeft, 'a destra dell’ultima parola').toBeGreaterThanOrEqual(t.ultimaRight - 2);
		// «La pagina» è solo l'occhio, alto un tocco; il nome resta (misura del testo zero)
		expect(t.paginaVisibile).toBe(true);
		expect(t.paginaFont, 'il testo è a misura zero').toBe(0);
		expect(t.paginaW, 'largo al massimo un tocco e mezzo').toBeLessThanOrEqual(t.tocco * 1.5);
		await expect(page.getByRole('button', { name: 'La pagina' }).first()).toBeVisible();
	});
});

// ---------- m2: un occhio solo ----------

test.describe('m2: a 520×740 al 200% l’occhio in testata e quello della riga del progetto non stanno uno sotto l’altro', () => {
	test.use({
		viewport: { width: 520, height: 740 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 2
	});
	test('con l’occhio in testata la riga del progetto non ha il suo', async ({ page }) => {
		await apri(page, 'sito', '200');
		const d = await page.evaluate(() => ({
			occhio: document.documentElement.hasAttribute('data-testata-occhio'),
			inTestata: (() => {
				const e = document.querySelector<HTMLElement>('[data-apri-anteprima]');
				return (
					!!e && e.getClientRects().length > 0 && parseFloat(getComputedStyle(e).fontSize) === 0
				);
			})(),
			segnoDellaRiga: (() => {
				const e = document.querySelector<HTMLElement>('[data-tessera-progetto] .tessera__segno');
				return !!e && getComputedStyle(e).display !== 'none';
			})()
		}));
		await foto(page, 'occhio-solo-520x740-200');
		// dove la testata è solo l'occhio la riga non lo ripete; dove la testata ha anche il nome, la riga può averlo
		if (d.inTestata) {
			expect(d.occhio, 'data-testata-occhio').toBe(true);
			expect(d.segnoDellaRiga, 'l’occhio della riga').toBe(false);
		} else expect(d.occhio).toBe(false);
		expect(d.inTestata, 'a 520×740 al 200% in testata c’è solo l’occhio').toBe(true);
	});
});

// ---------- 5: «Progetti e chat» senza chat ----------

test.describe('punto 5: «Progetti e chat» senza chat', () => {
	test.use({ viewport: { width: 1440, height: 900 } });
	test('senza ricerca dice «Ancora nessuna chat.»; «Nessuna chat con queste parole.» solo quando c’è una ricerca', async ({
		page
	}) => {
		await apri(page, 'casa');
		await colonna(page);
		const vuoto = elenco(page).locator('.elenco__vuoto');
		await expect(vuoto).toHaveText('Ancora nessuna chat.');
		await foto(page, 'elenco-vuoto');
		await elenco(page).getByRole('searchbox').fill('bollo auto');
		await expect(vuoto).toHaveText('Nessuna chat con queste parole.');
		// svuotata la ricerca torna la frase del vuoto; una ricerca di soli spazi non è una ricerca
		await elenco(page).getByRole('searchbox').fill('   ');
		await expect(vuoto).toHaveText('Ancora nessuna chat.');
	});
});

// ---------- 6 e m-n2: la cartella di documenti al telefono ----------

test.describe('punto 6 e m-n2: la cartella di documenti a 390×844', () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 2
	});
	test('punto 6: il progetto è una riga col segno della cartella, non il riquadro con l’icona', async ({
		page
	}) => {
		await apri(page, 'documenti');
		const t = await page.evaluate(() => {
			const e = document.querySelector<HTMLElement>('[data-tessera-progetto]')!;
			const figura = e.querySelector<HTMLElement>('.tessera__figura')!;
			const segno = e.querySelector<HTMLElement>('.tessera__segno')!;
			return {
				documenti: e.hasAttribute('data-documenti'),
				altezza: e.getBoundingClientRect().height,
				figuraVista: getComputedStyle(figura).display !== 'none',
				segnoVisto: getComputedStyle(segno).display !== 'none',
				segnoIcona: segno.getAttribute('data-icona') ?? '',
				etichetta: e.getAttribute('aria-label') ?? ''
			};
		});
		await foto(page, 'documenti-riga-390x844');
		expect(t.documenti, 'data-documenti').toBe(true);
		expect(t.figuraVista, 'il riquadro con l’icona non si vede').toBe(false);
		expect(t.segnoVisto, 'il segno della riga').toBe(true);
		expect(t.segnoIcona, 'il segno è la cartella').toBe('cartella');
		expect(t.altezza, 'una riga, non un riquadro alto 140 px').toBeLessThan(70);
		expect(t.etichetta).toContain('La cartella');
	});

	test('m-n2: con l’avviso la carta sta attaccata alla testata (nessun vuoto di 105 px), e il posto che avanza sta fra la carta e la riga', async ({
		page
	}) => {
		await apri(page, 'documenti-avviso');
		const d = await dove(page);
		await foto(page, 'documenti-avviso-390x844');
		const passo = await page.evaluate(
			() =>
				parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--s-4')) *
				parseFloat(getComputedStyle(document.documentElement).fontSize)
		);
		expect(d.avviso!.top - d.testata!.bottom, 'fra la testata e la carta').toBeLessThanOrEqual(
			passo
		);
		// la riga resta attaccata al saluto
		expect(d.saluto!.top - d.tessera!.bottom, 'fra la riga e il saluto').toBeLessThanOrEqual(
			passo * 2
		);
	});
});

// ---------- 7: 1440×900 al 200%, l'avviso nel lavoro ----------

test.describe('punto 7 e V5: 1440×900 al 200%, l’avviso fermo nel lavoro', () => {
	test.use({ viewport: { width: 1440, height: 900 } });
	async function allaRelazione(page: Page): Promise<void> {
		await apri(page, 'sito-avviso', '200');
		await invia(page, 'Scrivimi una relazione sui cani, con due immagini');
		await expect(page.locator('.avviso[data-fermo]')).toBeVisible();
		await page.waitForTimeout(1500);
	}
	test('la fine dell’ultimo turno e il suo link non restano sotto la carta: la chat finisce sopra di lei', async ({
		page
	}) => {
		await allaRelazione(page);
		// com'è finita da sola: la finestra si è portata sull'ultima richiesta (la testata è uscita dalla vista), la carta sta in basso sopra il campo
		// e non sotto la testata, che ora è sopra la cima (a 159 px dalla cima di una pagina scorsa copriva il turno)
		const subito = await page.evaluate(() => ({
			lato: document.documentElement.hasAttribute('data-avvisi-in-basso')
				? 'basso'
				: document.documentElement.hasAttribute('data-avvisi-sotto')
					? 'sotto'
					: 'nessuno',
			scorsa: document.querySelector('.app__corpo')!.scrollTop
		}));
		expect(subito.scorsa, 'la finestra si è portata sulla richiesta').toBeGreaterThan(0);
		expect(subito.lato, 'la carta sta in basso, non sotto una testata che non si vede').toBe(
			'basso'
		);
		// in fondo alla chat
		await page.evaluate(() => {
			const c = document.querySelector('.app__corpo') as HTMLElement;
			c.scrollTo(0, c.scrollHeight);
			const t = document.querySelector('#turni') as HTMLElement;
			t.scrollTo(0, t.scrollHeight);
		});
		await page.waitForTimeout(400);
		const m = await page.evaluate(() => {
			const a = document.querySelector('.avviso[data-fermo]')!.getBoundingClientRect();
			const link = [
				...document.querySelectorAll<HTMLElement>('#turni a[href^="https://www.fci.be"]')
			].at(-1);
			const l = link?.getBoundingClientRect();
			const turni = document.querySelector('#turni')!.getBoundingClientRect();
			const ultimo = document.querySelector('#turni')!.lastElementChild!.getBoundingClientRect();
			return {
				avviso: { top: a.top, bottom: a.bottom, left: a.left, right: a.right },
				link: l ? { top: l.top, bottom: l.bottom, left: l.left, right: l.right } : null,
				turniBottom: turni.bottom,
				ultimoBottom: ultimo.bottom,
				riserva: document.documentElement.style.getPropertyValue('--avvisi-riserva')
			};
		});
		await foto(page, 'lavoro-1440-200-avviso');
		expect(m.link, 'il link nel turno').not.toBeNull();
		const coperto =
			m.link!.right > m.avviso.left &&
			m.link!.left < m.avviso.right &&
			m.link!.bottom > m.avviso.top &&
			m.link!.top < m.avviso.bottom;
		expect(coperto, 'la carta copre il link').toBe(false);
		expect(m.ultimoBottom, 'la fine dell’ultimo turno sta sopra la carta').toBeLessThanOrEqual(
			m.avviso.top + 1
		);
		expect(parseFloat(m.riserva), 'il posto riservato alla carta').toBeGreaterThan(0);
	});

	test('V5: con un clic del mouse sulla × il fuoco non resta sul corpo: va alla conversazione, senza anello; Tab porta al primo comando dopo', async ({
		page
	}) => {
		await apri(page, 'sito-avviso', '200');
		await invia(page, 'Scrivimi una relazione sui cani, con due immagini');
		const carta = page.locator('.avviso[data-fermo]');
		await expect(carta).toBeVisible();
		await page.waitForTimeout(1200);
		// senza un fuoco prima (il corpo): come chi ha appena guardato la pagina
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await carta.getByRole('button', { name: "Chiudi l'avviso" }).click();
		await expect(carta).toHaveCount(0);
		const f = await page.evaluate(() => ({
			id: document.activeElement?.id ?? '',
			corpo: document.activeElement === document.body,
			anello: document.activeElement?.matches(':focus-visible') ?? false
		}));
		expect(f.corpo, 'il fuoco non è sul corpo').toBe(false);
		expect(f.id, 'sulla conversazione').toBe('turni');
		expect(f.anello, 'senza anello').toBe(false);
		await page.keyboard.press('Tab');
		const dopo = await page.evaluate(() => document.activeElement?.tagName ?? '');
		expect(['BUTTON', 'A', 'TEXTAREA', 'SUMMARY']).toContain(dopo);
	});
});

// ---------- B-app1 (giudizio dell'app): tornando alla casa dopo una chat, la casa riparte dall'inizio, sempre ----------

for (const f of [
	{ nome: '390x844', w: 390, h: 844 },
	{ nome: '520x740', w: 520, h: 740 }
] as const)
	test.describe(`B-app1: tornare alla casa dopo una chat, al 200%, a ${f.nome}`, () => {
		test.use({
			viewport: { width: f.w, height: f.h },
			hasTouch: true,
			isMobile: true,
			deviceScaleFactor: 2
		});
		for (const scena of ['sito-avviso', 'casa-avviso', 'sito'] as const)
			test(`${scena}: con Ctrl N la casa riparte dall'inizio, la testata si vede, e nessun fotogramma ha la casa scorsa`, async ({
				page
			}) => {
				await apri(page, scena, '200');
				await campo(page).fill('Fammi una pagina di benvenuto');
				await campo(page).press('Enter');
				const dlg = page.getByRole('button', { name: /Crea e comincia/ });
				await page.waitForTimeout(800);
				if (await dlg.isVisible().catch(() => false)) await dlg.click();
				await expect(page.locator('#turni > li.turno').last()).toBeVisible({ timeout: 15_000 });
				await page.waitForTimeout(3000);
				// il lavoro è scorso fino all'ultima richiesta
				expect(
					await page.evaluate(() => document.querySelector('.app__corpo')!.scrollTop),
					'nel lavoro la finestra è scorsa'
				).toBeGreaterThan(100);
				// a ogni fotogramma, da Ctrl N in poi: la casa in vista non è mai scorsa
				await page.evaluate(() => {
					const w = window as unknown as { __casa: number[]; __fine: boolean };
					w.__casa = [];
					w.__fine = false;
					const f = (): void => {
						const casa = document.querySelector<HTMLElement>('#casa-inizio');
						if (casa?.getClientRects().length)
							w.__casa.push(Math.round(document.querySelector('.app__corpo')!.scrollTop));
						if (!w.__fine) requestAnimationFrame(f);
					};
					requestAnimationFrame(f);
				});
				await page.keyboard.press('Control+n');
				await expect(page.locator('#casa-inizio')).toBeVisible({ timeout: 10_000 });
				await page.waitForTimeout(2500);
				const dopo = await page.evaluate(() => {
					const w = window as unknown as { __casa: number[]; __fine: boolean };
					w.__fine = true;
					const t = document.querySelector('.conversazione__testa')!.getBoundingClientRect();
					return {
						fotogrammi: w.__casa,
						scorsa: document.querySelector('.app__corpo')!.scrollTop,
						testataTop: t.top,
						inBasso: document.documentElement.hasAttribute('data-avvisi-in-basso'),
						riserva: document.documentElement.style.getPropertyValue('--avvisi-riserva')
					};
				});
				await foto(page, `ritorno-${scena}-${f.nome}`);
				expect(dopo.fotogrammi.length, 'ho visto la casa').toBeGreaterThan(5);
				expect(
					dopo.fotogrammi.filter((y) => y !== 0),
					'fotogrammi con la casa scorsa'
				).toEqual([]);
				expect(dopo.scorsa, 'la casa è in cima').toBe(0);
				expect(dopo.testataTop, 'la testata si vede').toBeGreaterThanOrEqual(0);
				expect(dopo.inBasso, 'il posto del lavoro non resta nella casa').toBe(false);
				expect(parseFloat(dopo.riserva || '0'), 'il posto riservato non resta nella casa').toBe(0);
			});
	});

test('B-app1: dal menu «I tuoi progetti» la casa riparte dall’inizio, anche con l’avviso fermo al 200% (390×844)', async ({
	browser
}) => {
	const contesto = await browser.newContext({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 2,
		reducedMotion: 'reduce'
	});
	const page = await contesto.newPage();
	await apri(page, 'sito-avviso', '200');
	await campo(page).fill('Fammi una pagina di benvenuto');
	await campo(page).press('Enter');
	await expect(page.locator('#turni > li.turno').last()).toBeVisible({ timeout: 15_000 });
	await page.waitForTimeout(3000);
	await allaCasaConIProgetti(page);
	await page.waitForTimeout(2500);
	const dopo = await page.evaluate(() => ({
		scorsa: document.querySelector('.app__corpo')!.scrollTop,
		testataTop: document.querySelector('.conversazione__testa')!.getBoundingClientRect().top
	}));
	expect(dopo.scorsa, 'la casa è in cima').toBe(0);
	expect(dopo.testataTop, 'la testata si vede').toBeGreaterThanOrEqual(0);
	await contesto.close();
});
