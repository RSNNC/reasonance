import { test, expect, type Locator, type Page } from '@playwright/test';
import { benvenutoVisto, impostazioni } from '../aiuti';
import { computer, type Computer } from '../personas/computer';
import { EN, IT } from '../inglese';

/**
 * Il pacchetto voce sta fermo (revisione estetica del 07/12/2026, d2 → `percorso-v1.8.11`, B3 del porto). Nel disegno di prima il
 * blocco (le due schede e la riga di stato) era largo quanto il suo contenuto e andava a destra: da fermo le schede stavano
 * a sinistra, appena si premeva «Scarica» il blocco si allargava alla riga di stato e le schede saltavano di 140 px a destra
 * (da 552 a 694 a 1440), da pronto restavano a mezz'aria. Ora il blocco sta sempre sotto il nome, allineato al suo testo, largo
 * `--pacchetto-larghezza` (28 rem, meno se lo spazio non basta) in ogni stato; cambia soltanto la riga di stato.
 *
 * 08/12/2026: il pacchetto è uno solo (Parakeet al posto delle due qualità di Whisper), e le due schede non ci sono più: il blocco è
 * la sola riga di stato (con, su un computer al limite, la sua frase in fondo, che resta da fermo, in corso e da pronto e la toglie solo
 * l'errore). Le invarianti restano: il blocco non cambia
 * né posto né larghezza, la riga di stato parte dal suo bordo e non esce mai.
 *
 * Qui lo si guarda come lo vede la persona, in ogni stato (fermo, scarica, pronto, non riuscito, e dopo «Riprova»), alle misure
 * del computer (1440×900, 800×600), al telefono col tocco (390×844) e a testo grande (200%, 1366×768): il blocco non cambia
 * né posto né larghezza, parte dal testo del nome, e la riga di stato non esce dal blocco.
 *
 * `E2E_PORTA=<porta> pnpm exec playwright test aspetto/pacchetto-voce-forma --workers=1`
 */

type Rettangolo = { x: number; y: number; w: number; h: number };
type Foto = {
	nome: Rettangolo;
	blocco: Rettangolo;
	/** Il primo pezzo della riga di stato (il testo o il comando): è lì che l'occhio comincia a leggere. */
	primoDellaRiga: Rettangolo;
	stato: Rettangolo;
	/** Il rettangolo di ciò che sporge dalla riga di stato a destra del blocco. */
	fuoriDalBlocco: string[];
	scorreDiLato: boolean;
};

const SCARICA = (page: Page) => page.getByRole('button', { name: /^Scarica il pacchetto voce/ });
const ANNULLA = (page: Page) =>
	page.getByRole('button', { name: 'Annulla lo scaricamento del pacchetto voce' });

const foto = (page: Page): Promise<Foto> =>
	page.evaluate(() => {
		const r = (e: Element): Rettangolo => {
			const b = e.getBoundingClientRect();
			return {
				x: Math.round(b.x * 10) / 10,
				y: Math.round(b.y * 10) / 10,
				w: Math.round(b.width * 10) / 10,
				h: Math.round(b.height * 10) / 10
			};
		};
		const blocco = document.querySelector('.pacchetto')!;
		const b = blocco.getBoundingClientRect();
		const stato = document.querySelector('.pacchetto__stato')!;
		return {
			nome: r(document.querySelector('.imp-riga--pacchetto .imp-riga__nome > span')!),
			blocco: r(blocco),
			primoDellaRiga: r(stato.firstElementChild!),
			stato: r(stato),
			fuoriDalBlocco: [...stato.children]
				.filter((f) => f.getBoundingClientRect().right > b.right + 0.5)
				.map((f) => (f.textContent ?? '').trim()),
			scorreDiLato: document.documentElement.scrollWidth > innerWidth
		};
	});

/** Il blocco non si è mosso, la riga di stato parte dal suo bordo, e parte dal testo del nome. */
function stannoFermi(prima: Foto, dopo: Foto, dove: string) {
	expect(dopo.blocco.x, `${dove}: il blocco parte dove parte il testo del nome`).toBeCloseTo(
		dopo.nome.x,
		0
	);
	expect(dopo.blocco.x, `${dove}: il blocco non si è spostato`).toBeCloseTo(prima.blocco.x, 0);
	expect(dopo.blocco.w, `${dove}: il blocco ha la stessa larghezza`).toBeCloseTo(prima.blocco.w, 0);
	expect(
		dopo.primoDellaRiga.x,
		`${dove}: la riga di stato parte dal bordo del blocco, come prima`
	).toBeCloseTo(prima.primoDellaRiga.x, 0);
	expect(dopo.primoDellaRiga.x, `${dove}: la riga di stato parte dal bordo del blocco`).toBeCloseTo(
		dopo.blocco.x,
		0
	);
	expect(dopo.fuoriDalBlocco, `${dove}: la riga di stato resta dentro il blocco`).toEqual([]);
	expect(dopo.scorreDiLato, `${dove}: la pagina non scorre di lato`).toBe(false);
}

async function apri(
	page: Page,
	voce: NonNullable<Computer['voce']>,
	via: 'barra' | 'scorciatoia' | 'telefono' = 'barra'
) {
	await page.addInitScript(benvenutoVisto);
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, voce });
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
	if (via === 'telefono') {
		await page.getByRole('heading', { level: 1 }).getByRole('button').tap();
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: 'Impostazioni' })
			.tap();
		await page
			.getByRole('dialog', { name: 'Impostazioni' })
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'Voce e lettura' })
			.tap();
	} else if (via === 'scorciatoia') {
		// a testo grande la finestra è nella forma stretta e la barra non c'è: Ctrl + ,
		await page.keyboard.press('Control+,');
		const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(finestra).toBeVisible();
		await finestra
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'Voce e lettura' })
			.click();
	} else await impostazioni(page, 'Voce e lettura');
	await expect(SCARICA(page)).toBeEnabled({ timeout: 15_000 });
}

const premi = (tocco: boolean, el: Locator) => (tocco ? el.tap() : el.click());

const MISURE = [
	{ nome: '1440×900 al computer', width: 1440, height: 900, tocco: false, testo: '' },
	{ nome: '800×600 al computer', width: 800, height: 600, tocco: false, testo: '' },
	{ nome: '390×844 al telefono, col tocco', width: 390, height: 844, tocco: true, testo: '' },
	{ nome: '1366×768 col testo al 200%', width: 1366, height: 768, tocco: false, testo: 'double' }
] as const;

for (const v of MISURE) {
	test.describe(v.nome, () => {
		test.use({
			viewport: { width: v.width, height: v.height },
			hasTouch: v.tocco,
			isMobile: v.tocco
		});

		const via = v.tocco ? 'telefono' : v.testo ? 'scorciatoia' : 'barra';
		test.beforeEach(async ({ page }) => {
			if (v.testo)
				await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
		});

		test('premuto «Scarica» il blocco non si muove: cambia solo la riga di stato', async ({
			page
		}) => {
			await apri(page, { fermaA: 0.4 }, via);
			const fermo = await foto(page);
			// da fermo: il blocco parte dal testo del nome
			stannoFermi(fermo, fermo, 'da fermo');
			await premi(v.tocco, SCARICA(page));
			await expect(ANNULLA(page)).toBeVisible();
			// il pacchetto è uno solo: non ci sono schede da scegliere, né ferme né spente
			await expect(page.locator('.pacchetto__scelta')).toHaveCount(0);
			stannoFermi(fermo, await foto(page), 'mentre scarica');
		});

		test('un computer al limite: la frase sta nel blocco, sotto il comando, e il blocco non si muove scaricando', async ({
			page
		}) => {
			await apri(page, { debole: true, fermaA: 0.4 }, via);
			const fermo = await foto(page);
			stannoFermi(fermo, fermo, 'da fermo, computer al limite');
			const frase = page.locator('.pacchetto .pacchetto__frase');
			await expect(frase).toBeVisible();
			const dentro = await page.evaluate(() => {
				const f = document.querySelector('.pacchetto .pacchetto__frase')!.getBoundingClientRect();
				const b = document.querySelector('.pacchetto')!.getBoundingClientRect();
				const c = document.querySelector('.pacchetto__stato button')!.getBoundingClientRect();
				return {
					dentro: f.left >= b.left - 0.5 && f.right <= b.right + 0.5,
					sotto: f.top >= c.bottom - 0.5
				};
			});
			expect(dentro, 'la frase è nel blocco e sotto il comando').toEqual({
				dentro: true,
				sotto: true
			});
			// la riga parla del computer, non dello scaricamento (09/12/2026, giudizio del disegno, RG23): al clic su «Scarica» non sparisce,
			// resta in fondo alla riga di stato e, dove la riga di stato non va a capo (non al telefono, non a testo grande), non sposta
			// ciò che sta sotto il pacchetto
			const sotto = () =>
				page.evaluate(
					() =>
						document
							.querySelector('.imp-riga--pacchetto')!
							.nextElementSibling!.getBoundingClientRect().top
				);
			const sottoPrima = await sotto();
			await premi(v.tocco, SCARICA(page));
			await expect(ANNULLA(page)).toBeVisible();
			stannoFermi(fermo, await foto(page), 'mentre scarica, computer al limite');
			await expect(frase, 'mentre scarica la riga del computer al limite resta').toBeVisible();
			const resta = await page.evaluate(() => {
				const f = document.querySelector('.pacchetto .pacchetto__frase')!.getBoundingClientRect();
				const comandi = [...document.querySelectorAll('.pacchetto__stato button')].map(
					(b) => b.getBoundingClientRect().bottom
				);
				return { sotto: f.top >= Math.max(...comandi) - 0.5 };
			});
			expect(resta, 'la riga resta in fondo alla riga di stato, sotto «Annulla»').toEqual({
				sotto: true
			});
			if (!v.tocco && !v.testo)
				expect(
					await sotto(),
					'il clic su «Scarica» non sposta ciò che sta sotto il pacchetto'
				).toBeCloseTo(sottoPrima, 0);
		});

		test('pronto: il blocco resta dov’era, non a mezz’aria fra le due colonne', async ({
			page
		}) => {
			await apri(page, {}, via);
			const fermo = await foto(page);
			await premi(v.tocco, SCARICA(page));
			await expect(page.getByText(/^Pronta · \d+ MB sul computer$/)).toBeVisible({
				timeout: 15_000
			});
			stannoFermi(fermo, await foto(page), 'pronto');
		});

		test('non riuscito, e poi «Riprova»: il blocco resta dov’era', async ({ page }) => {
			await apri(page, { fallisce: 'HTTP 404 Not Found', ritmo: 150 }, via);
			const fermo = await foto(page);
			await premi(v.tocco, SCARICA(page));
			const riprova = page.getByRole('button', { name: 'Riprova' });
			await expect(riprova).toBeVisible({ timeout: 15_000 });
			stannoFermi(fermo, await foto(page), 'non riuscito');
			await premi(v.tocco, riprova);
			await expect(ANNULLA(page)).toBeVisible();
			await expect(riprova).toBeVisible({ timeout: 15_000 });
			stannoFermi(fermo, await foto(page), 'di nuovo non riuscito, dopo «Riprova»');
		});
	});
}

/**
 * La barra dello scaricamento in colori forzati (09/12/2026, `percorso-v1.8.14`; RG22): il sistema toglie i fondi, e la pista e il
 * riempito sparivano (restava il vuoto fra «Scarico il pacchetto voce: …» e «Annulla»). Ora la pista ha un contorno e il riempito prende il
 * colore d'evidenza del sistema.
 */
test.describe('1440×900 con i colori forzati', () => {
	test.use({ viewport: { width: 1440, height: 900 }, forcedColors: 'active' });

	test('la barra dello scaricamento si vede: contorno sulla pista, riempito nel colore d’evidenza', async ({
		page
	}) => {
		await apri(page, { fermaA: 0.4 }, 'barra');
		await premi(false, SCARICA(page));
		const barra = page.getByRole('progressbar', { name: 'Scaricamento del pacchetto voce' });
		await expect(barra).toBeVisible();
		const m = await barra.evaluate((e) => {
			const pista = getComputedStyle(e);
			const pieno = getComputedStyle(e.firstElementChild!);
			return {
				contorno: parseFloat(pista.borderTopWidth),
				altezza: e.getBoundingClientRect().height,
				riempitoNonAdattato: pieno.forcedColorAdjust,
				riempito: pieno.backgroundColor,
				pista: pista.backgroundColor
			};
		});
		expect(m.contorno, 'la pista ha un contorno').toBeGreaterThanOrEqual(1);
		expect(
			m.altezza,
			'abbastanza alta perché il contorno non mangi il riempito'
		).toBeGreaterThanOrEqual(8);
		expect(m.riempitoNonAdattato, 'il riempito tiene il colore d’evidenza').toBe('none');
		expect(m.riempito, 'il riempito si distingue dalla pista').not.toBe(m.pista);
	});
});

/**
 * La riga di scaricamento non cambia composizione mentre i numeri crescono (09/12/2026, `percorso-v1.8.15`; RG25). Nel disegno di prima il
 * testo («Scarico il pacchetto voce: 235 di 587 MB»), la barra e «Annulla» stavano in una riga flessibile che andava a capo secondo la larghezza
 * del testo, e il testo cambiava larghezza a ogni numero perché le cifre di DM Sans sono proporzionali («1» 4,4 px, «0» 8,5 px a 13 px; il
 * `tabular-nums` della v1.8.14 non faceva niente, il font non ha `tnum`). A 390 px il testo e la barra stavano in 350 px con 3 px di margine:
 * in WebKit la barra andava a capo e tornava mentre si scaricava, e con altre larghezze (360, 375, 414, 430, in inglese anche 768) lo stesso.
 *
 * Qui si guarda ogni fotogramma di uno scaricamento fatto a un centesimo alla volta (cento numeri diversi, da «0» a «587»), a molte larghezze
 * e nelle due lingue: quali pezzi della riga stanno sulla stessa riga non cambia mai, la barra non si muove di lato né cambia lunghezza, e
 * la riga non esce dalla colonna. E si guarda che sia quella del disegno: a 390 e a 320 px (italiano) il testo sta solo e la barra con «Annulla» sotto. E (`percorso-v1.8.16`, giudizio della v1.8.15) il vuoto che manca quando il numero ha meno cifre
 * non sta in mezzo alla frase, fra «Scarico il pacchetto voce:» e il numero (nella v1.8.15 fino a 20 px: sembrava un errore): fra il testo e il numero c'è uno spazio di parola.
 */
type Fotogramma = {
	/** Quello che si vede (`innerText`: il fantasma di larghezza è nascosto). */
	testo: string;
	pezzi: { x: number; y: number; w: number; h: number }[];
	destra: number;
	/** Il vuoto, in px, fra il testo («Scarico il pacchetto voce:») e il pezzo che cambia («N di 587 MB») se stanno sulla stessa riga; altrimenti `null`. */
	spazio: number | null;
	/** La grandezza del carattere in px (13 al 100%, 26 al 200%): lo spazio di una parola è circa un quarto. */
	corpo: number;
};

const LARGHEZZE_DELLA_RIGA = [320, 360, 375, 390, 414, 430, 768, 1440] as const;

/** Per ogni pezzo della riga di stato, il numero della riga (0, 1, 2…) su cui sta: «001» = i primi due insieme, il terzo sotto. */
const composizione = (f: Fotogramma): string => {
	const righe: { a: number; b: number }[] = [];
	return f.pezzi
		.map((p) => {
			let i = righe.findIndex((r) => p.y < r.b && p.y + p.h > r.a);
			if (i < 0) i = righe.push({ a: p.y, b: p.y + p.h }) - 1;
			else {
				righe[i].a = Math.min(righe[i].a, p.y);
				righe[i].b = Math.max(righe[i].b, p.y + p.h);
			}
			return i;
		})
		.join('');
};

/** Il fotogramma di ogni disegno dello schermo, finché la pagina non dice «fine»: il testo e la geometria dei pezzi della riga di stato. */
const registraLaRiga = (page: Page) =>
	page.evaluate(() => {
		const w = window as unknown as { __fotogrammi: unknown[]; __fine?: boolean };
		w.__fotogrammi = [];
		w.__fine = false;
		const giro = () => {
			const stato = document.querySelector('.pacchetto__stato');
			if (stato) {
				const blocco = document.querySelector('.pacchetto')!.getBoundingClientRect();
				// il vuoto fra il testo prima del numero e il numero: una parola, non il vuoto di una scatola (percorso-v1.8.15: fino a 20 px).
				// Si misura sul testo che si vede, qualunque sia la struttura (il fantasma di larghezza è fuori): l'ultima lettera prima del numero e la prima cifra.
				const primo = stato.firstElementChild as HTMLElement | null;
				let spazio: number | null = null;
				if (primo) {
					const camminatore = document.createTreeWalker(primo, NodeFilter.SHOW_TEXT, {
						acceptNode: (n) =>
							n.parentElement?.closest('[aria-hidden="true"]')
								? NodeFilter.FILTER_REJECT
								: NodeFilter.FILTER_ACCEPT
					});
					const nodi: Text[] = [];
					while (camminatore.nextNode()) nodi.push(camminatore.currentNode as Text);
					const k = nodi.findIndex((n) => /\d/.test(n.data));
					const prima = k > 0 ? nodi[k - 1] : undefined;
					if (prima && k >= 0) {
						const fineTesto = prima.data.replace(/\s+$/, '').length;
						const a = document.createRange();
						a.setStart(prima, fineTesto - 1);
						a.setEnd(prima, fineTesto);
						const b = document.createRange();
						const cifra = nodi[k].data.search(/\d/);
						b.setStart(nodi[k], cifra);
						b.setEnd(nodi[k], cifra + 1);
						const ra = a.getBoundingClientRect();
						const rb = b.getBoundingClientRect();
						if (rb.top < ra.bottom && rb.bottom > ra.top) spazio = rb.left - ra.right;
					}
				}
				w.__fotogrammi.push({
					spazio,
					corpo: primo ? parseFloat(getComputedStyle(primo).fontSize) : 0,
					testo: (primo?.innerText ?? '').trim(),
					pezzi: [...stato.children].map((e) => {
						const b = e.getBoundingClientRect();
						return { x: b.x, y: b.y, w: b.width, h: b.height };
					}),
					destra: blocco.right
				});
			}
			if (!w.__fine) requestAnimationFrame(giro);
		};
		giro();
	});
const fineDellaRegistrazione = (page: Page) =>
	page.evaluate(() => {
		const w = window as unknown as { __fotogrammi: Fotogramma[]; __fine?: boolean };
		w.__fine = true;
		return w.__fotogrammi;
	});

for (const lingua of ['it', 'en'] as const) {
	const parole = lingua === 'it' ? IT : EN;
	for (const v of [
		...LARGHEZZE_DELLA_RIGA.map((w) => ({ w, testo: '' })),
		{ w: 390, testo: 'double' },
		// a testo grande la riga sta su una riga solo al computer: è lì che si misura il vuoto fra il testo e il numero
		{ w: 1366, testo: 'double' }
	]) {
		test.describe(`la riga di scaricamento a ${v.w} px${v.testo ? ' con il testo al 200%' : ''}, in ${lingua === 'it' ? 'italiano' : 'inglese'}`, () => {
			const tocco = v.w < 800;
			test.use({
				viewport: { width: v.w, height: v.w < 500 ? 844 : 900 },
				hasTouch: tocco,
				isMobile: tocco
			});

			test('non cambia composizione né misura mentre i numeri crescono', async ({ page }) => {
				await page.addInitScript(benvenutoVisto);
				await page.addInitScript(
					([l, t]) => {
						if (l === 'en') localStorage.setItem('PARAGLIDE_LOCALE', 'en');
						if (t) localStorage.setItem('reasonance-font-size', t);
					},
					[lingua, v.testo]
				);
				// cento numeri, uno ogni 40 ms: da «0 di 587» a «587 di 587»
				await computer(page, {
					cli: { claude: { installata: true, collegata: true } },
					voce: { passo: 1, ritmo: 40 }
				});
				await page.goto('/');
				await expect(
					page.getByRole('textbox', { name: parole.campo_etichetta_domanda })
				).toBeVisible({
					timeout: 20_000
				});
				await page.keyboard.press('Control+,');
				const finestra = page.getByRole('dialog', { name: parole.impostazioni_titolo });
				await expect(finestra).toBeVisible({ timeout: 20_000 });
				await finestra
					.getByRole('navigation')
					.getByRole('button', { name: parole.impostazioni_sezione_voce })
					.click();
				const scarica = page.locator('.pacchetto__stato button.comando--primario');
				await expect(scarica).toBeEnabled({ timeout: 15_000 });
				await registraLaRiga(page);
				await premi(tocco, scarica);
				// finito: «Pronta · 587 MB» / «Ready · 587 MB» (la riga di stato non ha più la barra)
				await expect(page.locator('.pacchetto__stato .avanzamento')).toHaveCount(0, {
					timeout: 30_000
				});
				const tutti = await fineDellaRegistrazione(page);

				const inCorso = tutti.filter(
					(f) => /^(Scarico|Downloading)/.test(f.testo) && f.pezzi.length >= 3
				);
				expect(inCorso.length, 'fotogrammi dello scaricamento').toBeGreaterThan(30);
				const numeri = new Set(inCorso.map((f) => f.testo));
				expect(numeri.size, 'numeri diversi visti nella riga').toBeGreaterThan(25);

				// 1. quali pezzi stanno insieme non cambia mai
				const composizioni = new Map<string, string>();
				for (const f of inCorso)
					if (!composizioni.has(composizione(f))) composizioni.set(composizione(f), f.testo);
				expect(
					[...composizioni].map(([c, t]) => `${c} («${t}»)`),
					'la composizione della riga (riga di ciascuno fra testo, barra e «Annulla») cambia mentre si scarica'
				).toHaveLength(1);

				// 2. il testo non cambia larghezza, la barra non cambia posto né lunghezza
				const [primo] = inCorso;
				for (const f of inCorso) {
					expect(f.pezzi[0].w, `larghezza del testo a «${f.testo}»`).toBeCloseTo(
						primo.pezzi[0].w,
						0
					);
					expect(f.pezzi[1].x, `posto della barra a «${f.testo}»`).toBeCloseTo(primo.pezzi[1].x, 0);
					expect(f.pezzi[1].w, `lunghezza della barra a «${f.testo}»`).toBeCloseTo(
						primo.pezzi[1].w,
						0
					);
					// 3. dentro la colonna
					for (const [i, p] of f.pezzi.entries())
						expect(
							p.x + p.w,
							`il pezzo ${i} della riga esce dalla colonna a «${f.testo}»`
						).toBeLessThanOrEqual(f.destra + 0.5);
				}
				expect(
					await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
					'la pagina scorre di lato'
				).toBe(false);

				// 3b. il vuoto che manca sta dopo «MB», non in mezzo alla frase: fra il testo e il numero c'è uno spazio di parola (3-4 px)
				for (const f of inCorso)
					if (f.spazio !== null)
						expect(
							f.spazio,
							`il vuoto fra il testo e il numero a «${f.testo}» (una parola: circa un quarto del corpo, ${f.corpo} px)`
						).toBeLessThanOrEqual(f.corpo * 0.45);

				// 4. è la composizione del disegno
				// dal 12/12/2026 la frase è «Scarico il pacchetto voce:», più lunga: a 390 px ha la composizione dei 320 px
				if (lingua === 'it' && !v.testo && v.w === 390)
					expect(
						composizione(primo),
						'a 390 px il testo sta solo, la barra con «Annulla» sotto'
					).toBe('011');
				if (lingua === 'it' && !v.testo && v.w === 320)
					expect(
						composizione(primo),
						'a 320 px il testo sta solo, la barra con «Annulla» sotto'
					).toBe('011');
				if (v.w === 1440 && !v.testo)
					expect(composizione(primo), 'al computer tutto sta in una riga').toBe('000');
			});
		});
	}
}

/**
 * Il pezzo che cambia ha una larghezza sola, e il fantasma che la tiene non si legge (`percorso-v1.8.16`, giudizio della v1.8.15): «N di 587 MB»
 * sta in una cella con un fantasma, «000 di 587 MB» (tanti «0» quante le cifre del totale, poi ciò che la frase dice dopo il numero), invisibile e
 * `aria-hidden`: non si vede, non è nell'albero dell'accessibilità e non è in `innerText`. La larghezza del pezzo è quella del fantasma con «6»,
 * con «59», con «235» e con «587»; il pezzo non va a capo, nemmeno a testo grande («587 MB» non si separa).
 */
for (const lingua of ['it', 'en'] as const) {
	const parole = lingua === 'it' ? IT : EN;
	for (const testo of ['', 'double'] as const) {
		test.describe(`il fantasma di larghezza, in ${lingua === 'it' ? 'italiano' : 'inglese'}${testo ? ', testo al 200%' : ''}`, () => {
			test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

			test('il pezzo ha la larghezza del fantasma e il fantasma non si legge', async ({ page }) => {
				await page.addInitScript(benvenutoVisto);
				await page.addInitScript(
					([l, t]) => {
						if (l === 'en') localStorage.setItem('PARAGLIDE_LOCALE', 'en');
						if (t) localStorage.setItem('reasonance-font-size', t);
					},
					[lingua, testo]
				);
				await computer(page, {
					cli: { claude: { installata: true, collegata: true } },
					voce: { fermaA: 0.4 }
				});
				await page.goto('/');
				await expect(
					page.getByRole('textbox', { name: parole.campo_etichetta_domanda })
				).toBeVisible({ timeout: 20_000 });
				await page.keyboard.press('Control+,');
				const finestra = page.getByRole('dialog', { name: parole.impostazioni_titolo });
				await expect(finestra).toBeVisible({ timeout: 20_000 });
				await finestra
					.getByRole('navigation')
					.getByRole('button', { name: parole.impostazioni_sezione_voce })
					.click();
				const scarica = page.locator('.pacchetto__stato button.comando--primario');
				await expect(scarica).toBeEnabled({ timeout: 15_000 });
				await scarica.tap();
				const quanto = page.locator('.pacchetto__stato .pacchetto__quanto');
				await expect(quanto).toHaveCount(1);
				const fantasma = quanto.locator('> [aria-hidden="true"]');
				await expect(fantasma).toHaveCount(1);
				// non si vede, e non è nell'albero dell'accessibilità
				await expect(fantasma).toBeHidden();
				expect(await fantasma.evaluate((e) => getComputedStyle(e).visibility)).toBe('hidden');
				const stato = page.locator('.pacchetto__stato');
				const albero = await stato.ariaSnapshot();
				expect(albero, 'il fantasma è nell’albero dell’accessibilità').not.toMatch(/\b0{3}\b/);
				expect(albero).toMatch(/\d+ (di|of) 587 MB/);
				expect(await stato.evaluate((e) => (e as HTMLElement).innerText)).not.toMatch(/\b0{3}\b/);
				// il testo del fantasma: «0» per ogni cifra del totale, poi ciò che dice la frase
				expect(await fantasma.textContent()).toMatch(/^000 (di|of) 587 MB$/);
				// la larghezza del pezzo è quella del fantasma con ogni numero, e il pezzo non va a capo
				const misura = () =>
					quanto.evaluate((e) => {
						const [visibile, fantasma] = [...e.children] as HTMLElement[];
						const r = e.getBoundingClientRect();
						return {
							pezzo: r.width,
							fantasma: fantasma.getBoundingClientRect().width,
							unaRiga: r.height < parseFloat(getComputedStyle(visibile).fontSize) * 2,
							nowrap: getComputedStyle(e).whiteSpace
						};
					});
				const base = await misura();
				expect(base.nowrap).toBe('nowrap');
				expect(base.unaRiga, 'il pezzo è su una riga').toBe(true);
				for (const n of ['6', '59', '235', '587']) {
					await quanto.evaluate((e, cifre) => {
						const v = e.children[0] as HTMLElement;
						v.textContent = v.textContent!.replace(/^\d+/, cifre);
					}, n);
					const m = await misura();
					expect(m.pezzo, `larghezza del pezzo con «${n}»`).toBeCloseTo(m.fantasma, 0);
					expect(m.pezzo, `larghezza del pezzo con «${n}» contro quella di prima`).toBeCloseTo(
						base.pezzo,
						0
					);
					expect(m.unaRiga, `il pezzo con «${n}» è su una riga`).toBe(true);
				}
			});
		});
	}
}
