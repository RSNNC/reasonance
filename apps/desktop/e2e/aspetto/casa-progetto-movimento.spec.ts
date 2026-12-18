import { test, expect, chromium, type Page } from '@playwright/test';
import { computer, type Computer } from '../personas/computer';
import { campo } from '../personas/percorsi';
import { curvaNorma } from '../aiuti';

// Il movimento pieno della casa col progetto (#426, `percorso-v1.8.30`; progetto «movimento-pieno» di playwright.config.ts), letto dal runtime
// (`getAnimations()`) come lo fa il percorso (`porting/casa-col-progetto-426/misure/`): tre passaggi, nessun tempo né curva nuovi.
//   1. dalla casa alla casa col progetto («Apri una cartella»): «I tuoi progetti» sfumano via (`--t-uscita`, `--curva-sfuma-via`), poi il risultato
//      arriva come all'apertura (`--t-lungo`, `--curva-arrivo`, `scale(0.985)`) e la colonna di sinistra scivola insieme (`--t-colonne`);
//   2. dalla casa col progetto alla casa («I tuoi progetti» del menu): il risultato si fa da parte (`--t-breve`, `--spostamento-ritorno`), poi i
//      progetti entrano (`--t-entrata`);
//   3. la prima domanda: la casa e la frase della linea sfumano da ferme (`--t-uscita`), il turno sale dopo di loro, **a destra niente si muove**.
// Con meno movimento solo dissolvenze. Nessun valore scritto qui: i tempi sono quelli dei token.

test.use({ viewport: { width: 1440, height: 900 } });

const CARTELLA = '/home/persona/progetti/ciclofficina';

async function apri(page: Page, c: Partial<Computer> = {}): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		progettoAvviabile: 'npm run dev',
		...c
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
}

/** La finestra aperta dentro il progetto, ferma: l'arrivo è finito. */
async function apriNelProgetto(page: Page): Promise<void> {
	await apri(page, { apertaDa: { cartella: CARTELLA } });
	await expect(page.locator('#palco iframe')).toBeVisible();
	await quieto(page);
}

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

interface Moto {
	props: string[];
	durata: number;
	ritardo: number;
	curva: string;
	da: Record<string, string | number | null>;
}

/** Le animazioni di un elemento (solo lui): che cosa si muove, quanto dura, con quale curva, da dove parte. */
const moti = (page: Page, selettore: string): Promise<Moto[]> =>
	page.evaluate((s) => {
		const el = document.querySelector(s);
		if (!el) return [];
		return (
			el
				.getAnimations()
				.map((a) => {
					const e = a.effect as KeyframeEffect;
					const t = e.getTiming();
					const k = e.getKeyframes();
					return {
						props: Object.keys(k[0] ?? {}).filter(
							(x) => !['offset', 'computedOffset', 'easing', 'composite'].includes(x)
						),
						durata: Number(t.duration),
						ritardo: Number(t.delay),
						curva: String(t.easing),
						da: k[0] as Moto['da']
					};
				})
				// le transizioni CSS delle barre di scorrimento (casa.css) non sono il passaggio
				.filter((m) => m.props.length > 0 && !m.props.includes('scrollbarColor'))
		);
	}, selettore);

/**
 * Aspetta che la radice cambi scena (`data-scena` o `data-prima-domanda`) e legge subito ciò che si muove nei selettori dati: il momento in cui
 * il passaggio ha finito di far uscire e comincia a far arrivare.
 */
const alloScambio = (page: Page, selettori: string[], quando: 'scena' | 'prima-domanda-via') =>
	page.evaluate(
		async ({ selettori, quando }) => {
			const r = document.documentElement;
			const inizio = {
				scena: r.dataset.scena,
				prima: r.hasAttribute('data-prima-domanda')
			};
			await new Promise<void>((ok) => {
				const f = () => {
					const cambiata =
						quando === 'scena'
							? r.dataset.scena !== inizio.scena
							: r.hasAttribute('data-prima-domanda') !== inizio.prima;
					if (cambiata) ok();
					else requestAnimationFrame(f);
				};
				f();
			});
			// un fotogramma dopo il cambio: le animazioni di arrivo sono partite
			await new Promise((ok) => requestAnimationFrame(() => ok(null)));
			const leggi = (s: string) => {
				const el = document.querySelector(s);
				return el
					? el
							.getAnimations()
							.map((a) => {
								const e = a.effect as KeyframeEffect;
								const t = e.getTiming();
								const k = e.getKeyframes();
								return {
									props: Object.keys(k[0] ?? {}).filter(
										(x) => !['offset', 'computedOffset', 'easing', 'composite'].includes(x)
									),
									durata: Number(t.duration),
									ritardo: Number(t.delay),
									curva: String(t.easing),
									da: k[0] as Record<string, string | number | null>
								};
							})
							.filter((m) => !m.props.includes('scrollbarColor'))
					: [];
			};
			return Object.fromEntries(selettori.map((s) => [s, leggi(s)]));
		},
		{ selettori, quando }
	);

/**
 * Registra, a ogni fotogramma, la prima animazione che un elemento ha (chi parte da sé dopo un'attesa, come il passaggio che aspetta l'apertura
 * del selettore delle cartelle, non si legge «subito dopo il clic»). `registrati` dà ciò che l'elemento aveva al primo fotogramma in cui si muoveva.
 */
async function registra(page: Page, selettori: string[]): Promise<void> {
	await page.evaluate((selettori) => {
		const w = window as unknown as { __moti: Record<string, unknown> };
		w.__moti = {};
		const f = () => {
			for (const s of selettori) {
				if (w.__moti[s]) continue;
				const el = document.querySelector(s);
				if (!el) continue;
				const tutte = el
					.getAnimations()
					.map((a) => {
						const e = a.effect as KeyframeEffect;
						const t = e.getTiming();
						const k = e.getKeyframes();
						return {
							props: Object.keys(k[0] ?? {}).filter(
								(x) => !['offset', 'computedOffset', 'easing', 'composite'].includes(x)
							),
							durata: Number(t.duration),
							ritardo: Number(t.delay),
							curva: String(t.easing),
							da: k[0]
						};
					})
					.filter((m) => m.props.length > 0 && !m.props.includes('scrollbarColor'));
				if (tutte.length) w.__moti[s] = tutte;
			}
			requestAnimationFrame(f);
		};
		f();
	}, selettori);
}
const registrati = async (page: Page, selettore: string): Promise<Moto[]> => {
	await expect
		.poll(() =>
			page.evaluate(
				(s) => !!(window as unknown as { __moti: Record<string, unknown> }).__moti[s],
				selettore
			)
		)
		.toBe(true);
	return page.evaluate(
		(s) => (window as unknown as { __moti: Record<string, Moto[]> }).__moti[s]!,
		selettore
	);
};

const tempo = (page: Page, nome: string): Promise<number> =>
	page.evaluate((n) => {
		const v = getComputedStyle(document.documentElement).getPropertyValue(n).trim();
		return v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000;
	}, nome);
const curva = (page: Page, nome: string): Promise<string> =>
	page
		.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n), nome)
		.then(curvaNorma);
const progetti = (page: Page) => page.getByRole('region', { name: 'I tuoi progetti' });

test('dalla casa al progetto: «I tuoi progetti» sfumano via, poi il risultato arriva come all’apertura e la colonna scivola', async ({
	page
}) => {
	await apri(page, { progettoAvviabile: 'npm run dev' });
	await expect(progetti(page)).toBeVisible();
	await quieto(page);
	const uscita = await tempo(page, '--t-uscita');
	const lungo = await tempo(page, '--t-lungo');
	const scatto = await tempo(page, '--t-scatto');
	const entrata = await tempo(page, '--t-entrata');
	const colonne = await tempo(page, '--t-colonne');
	const dissolvenza = await tempo(page, '--t-dissolvenza');
	const sfumaVia = await curva(page, '--curva-sfuma-via');
	const arrivo = await curva(page, '--curva-arrivo');
	const curvaEntrata = await curva(page, '--curva-entrata');

	await registra(page, ['.casa__progetti']);
	// il saluto e il campo, fotogramma per fotogramma, da dopo il cambio di scena: scivolano insieme (giudizio #426 M1: non devono spezzarsi)
	await page.evaluate(() => {
		const w = window as unknown as {
			__colonna: [number, number][];
			__fermoColonna: boolean;
			__esempi: string[];
		};
		w.__colonna = [];
		w.__esempi = [];
		w.__fermoColonna = false;
		const f = () => {
			// finché la scena è la casa (i progetti sfumano) gli esempi sono quelli di sempre: non spariscono e non cambiano sotto gli occhi
			if (document.documentElement.dataset.scena === 'casa')
				w.__esempi.push(
					document.querySelector('[data-esempi]')?.getAttribute('data-esempi') ?? 'nessuno'
				);
			const saluto = document.querySelector('#casa-saluto');
			const campo = document.querySelector('.conversazione__campo');
			if (document.documentElement.hasAttribute('data-prima-domanda') && saluto && campo)
				w.__colonna.push([saluto.getBoundingClientRect().top, campo.getBoundingClientRect().top]);
			if (!w.__fermoColonna) requestAnimationFrame(f);
		};
		f();
	});
	await progetti(page)
		.getByRole('button', { name: /Apri una cartella/ })
		.click();
	// primo tempo: i progetti sfumano via, e la scena è ancora la casa (il risultato non c'è ancora)
	const via = await registrati(page, '.casa__progetti');
	expect(via).toHaveLength(1);
	expect(via[0]!.props).toEqual(['opacity']);
	expect(via[0]!.durata).toBe(uscita);
	expect(curvaNorma(via[0]!.curva)).toBe(sfumaVia);
	expect(await page.locator('html').getAttribute('data-scena')).toBe('casa');
	expect(await page.locator('#palco').isVisible()).toBe(false);
	// secondo tempo: la scena cambia, il risultato arriva e la colonna di sinistra scivola insieme
	const due = await alloScambio(
		page,
		[
			'#palco .anteprima__testa',
			'#palco .anteprima__finestra',
			'#casa-saluto',
			'.conversazione__campo'
		],
		'scena'
	);
	expect(await page.locator('html').getAttribute('data-prima-domanda')).toBe('');
	const testa = due['#palco .anteprima__testa']!;
	expect(testa.find((m) => m.props.includes('opacity'))!.durata).toBe(entrata);
	expect(testa.find((m) => m.props.includes('opacity'))!.ritardo).toBe(scatto);
	const finestra = due['#palco .anteprima__finestra']!;
	const scala = finestra.find((m) => m.props.includes('transform'))!;
	expect(scala.durata).toBe(lungo);
	expect(norma(scala.curva)).toBe(arrivo);
	expect(String(scala.da.transform)).toBe('scale(0.985)');
	const sfuma = finestra.find((m) => m.props.includes('opacity'))!;
	expect(sfuma.durata).toBe(Math.max(lungo * 0.8, dissolvenza));
	// la colonna di sinistra: il saluto e il campo scorrono dal posto di prima, con il tempo e la curva delle colonne
	const campoAnim = due['.conversazione__campo']!.find((m) => m.props.includes('translate'));
	expect(campoAnim, 'il campo scivola').toBeTruthy();
	expect(campoAnim!.durata).toBe(colonne);
	expect(norma(campoAnim!.curva)).toBe(curvaEntrata);
	const salutoAnim = (await moti(page, '#casa-saluto')).find((m) => m.props.includes('translate'));
	expect(salutoAnim, 'il contenuto della casa scivola insieme').toBeTruthy();
	// la colonna scivola tutta insieme: a ogni fotogramma il saluto e il campo sono lontani dal loro posto di arrivo della stessa misura
	await page.waitForTimeout(colonne + 300);
	const { colonna, esempi } = await page.evaluate(() => {
		const w = window as unknown as {
			__colonna: [number, number][];
			__fermoColonna: boolean;
			__esempi: string[];
		};
		w.__fermoColonna = true;
		return { colonna: w.__colonna, esempi: [...new Set(w.__esempi)] };
	});
	expect(esempi, 'prima del cambio di scena gli esempi sono quelli di sempre').toEqual([
		'generici'
	]);
	expect(colonna.length, 'si è guardata la colonna a ogni fotogramma').toBeGreaterThan(5);
	const posto = colonna.at(-1)!;
	for (const [saluto, campo] of colonna)
		expect(
			Math.abs(saluto - posto[0] - (campo - posto[1])),
			'saluto e campo si muovono insieme'
		).toBeLessThanOrEqual(2);
	// il risultato è davvero arrivato: la pagina, e niente più «I tuoi progetti»
	await expect(page.locator('#palco iframe')).toBeVisible();
	await expect(progetti(page)).toHaveCount(0);
});

test('il progetto torna alla casa: il risultato si fa da parte e i progetti entrano, con i tempi dei token', async ({
	page
}) => {
	await apriNelProgetto(page);
	const breve = await tempo(page, '--t-breve');
	const entrata = await tempo(page, '--t-entrata');
	const sfumaVia = await curva(page, '--curva-sfuma-via');
	const curvaEntrata = await curva(page, '--curva-entrata');
	await page.locator('.testata__progetto').click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^I tuoi progetti/ })
		.click();
	// il risultato esce con il comando e il confine: sfuma e scivola di `--spostamento-ritorno`; la scena è ancora quella del progetto
	const esce = await moti(page, '#palco');
	expect(esce.map((m) => m.props.sort())).toContainEqual(['opacity', 'translate']);
	const m = esce.find((x) => x.props.includes('translate'))!;
	expect(m.durata).toBe(breve);
	expect(norma(m.curva)).toBe(sfumaVia);
	expect(String(m.da.translate)).toMatch(/^0/); // parte da fermo e va di `--spostamento-ritorno` (il token)
	expect(await page.locator('html').getAttribute('data-prima-domanda')).toBe('');
	// poi la scena cambia e i progetti entrano
	const dopo = await alloScambio(page, ['.casa__progetti'], 'scena');
	const entra = dopo['.casa__progetti']!;
	const sale = entra.find((x) => x.props.includes('transform'))!;
	expect(sale.durata).toBe(entrata);
	expect(norma(sale.curva)).toBe(curvaEntrata);
	expect(String(sale.da.transform)).toMatch(/^translateY\(\d/);
	expect(Number(sale.da.opacity)).toBe(0);
	await expect(page.locator('#palco')).toHaveCount(0);
	await expect(progetti(page)).toBeVisible();
});

test('la prima domanda: la casa sfuma da ferma, il turno sale dopo, e a destra non si muove niente', async ({
	page
}) => {
	await apriNelProgetto(page);
	const uscita = await tempo(page, '--t-uscita');
	const sfumaVia = await curva(page, '--curva-sfuma-via');
	// il risultato, fotogramma per fotogramma, dal clic su Invia fino a dopo l'arrivo del turno: stessa scatola, nessuna animazione, opacità piena
	await page.evaluate(() => {
		const w = window as unknown as {
			__destra: string[];
			__sinistra: string[];
			__fermo: boolean;
			__invio: boolean;
		};
		w.__invio = false;
		w.__destra = [];
		w.__sinistra = [];
		w.__fermo = false;
		const palco = document.querySelector<HTMLElement>('#palco')!;
		const f = () => {
			// a sinistra, finché la casa c'è: il saluto non si sposta (il campo che si svuota non la fa salire né scendere) e gli esempi non cambiano
			const saluto = document.querySelector('#casa-saluto');
			if (saluto && w.__invio)
				w.__sinistra.push(
					JSON.stringify([
						Math.round(saluto.getBoundingClientRect().top),
						[...document.querySelectorAll('#casa-inizio .esempio')].map((e) => e.textContent)
					])
				);
			const r = palco.getBoundingClientRect();
			const finestra = palco.querySelector('.anteprima__finestra')!.getBoundingClientRect();
			// ciò che si muove o sfuma sotto il risultato: non i colori che cambiano (la scheda «La storia» che si accende)
			const sotto = palco
				.getAnimations({ subtree: true })
				.filter((a) =>
					Object.keys((a.effect as KeyframeEffect).getKeyframes()[0] ?? {}).some((k) =>
						[
							'transform',
							'translate',
							'scale',
							'opacity',
							'top',
							'left',
							'width',
							'height',
							'marginInlineStart'
						].includes(k)
					)
				).length;
			w.__destra.push(
				JSON.stringify([
					r.x,
					r.y,
					r.width,
					r.height,
					finestra.x,
					finestra.y,
					finestra.width,
					finestra.height,
					sotto,
					getComputedStyle(palco).opacity
				])
			);
			if (!w.__fermo) requestAnimationFrame(f);
		};
		f();
	});
	await campo(page).fill('Metti gli orari della domenica in evidenza');
	await registra(page, ['#casa-inizio', '.linea__vuota', '#turni > li.turno']);
	// da qui si guarda la casa: scrivere nel campo l'ha già fatta salire (il campo cresce), l'invio e ciò che segue no
	await page.evaluate(() => ((window as unknown as { __invio: boolean }).__invio = true));
	await campo(page).press('Enter');
	// la casa sfuma via con la sua frase della linea, e resta dov'è (parte appena la domanda è nella chat)
	const casa = await registrati(page, '#casa-inizio');
	expect(casa).toHaveLength(1);
	expect(casa[0]!.props).toEqual(['opacity']); // la posizione si tiene a ogni fotogramma (sotto), non con un'animazione
	expect(casa[0]!.durata).toBe(uscita);
	expect(norma(casa[0]!.curva)).toBe(sfumaVia);
	expect(Number(casa[0]!.da.opacity)).toBe(1);
	const frase = await registrati(page, '.linea__vuota');
	expect(frase.find((m) => m.props.includes('opacity'))!.durata).toBe(uscita);
	expect(await page.locator('html').getAttribute('data-prima-domanda')).toBe('');
	// il turno aspetta l'uscita, poi sale
	const turno = (await registrati(page, '#turni > li.turno'))[0];
	expect(turno?.ritardo, 'il turno sale quando la casa ha finito di sfumare').toBe(uscita);
	// finito il passaggio la scena è quella del lavoro
	await expect(page.locator('html')).not.toHaveAttribute('data-prima-domanda', '');
	await page.waitForTimeout(1200);
	const { destra, sinistra } = await page.evaluate(() => {
		const w = window as unknown as { __destra: string[]; __sinistra: string[]; __fermo: boolean };
		w.__fermo = true;
		return { destra: w.__destra, sinistra: w.__sinistra };
	});
	// a sinistra la casa esce da ferma: stessa altezza del saluto (a meno di un pixel), stessi esempi, dal primo all'ultimo fotogramma in cui c'è
	expect(sinistra.length, 'la casa si è vista sfumare').toBeGreaterThan(3);
	const quote = sinistra.map((x) => (JSON.parse(x) as [number, string[]])[0]);
	expect(
		Math.max(...quote) - Math.min(...quote),
		'la casa non sale né scende mentre sfuma'
	).toBeLessThanOrEqual(1);
	expect(
		new Set(sinistra.map((x) => JSON.stringify((JSON.parse(x) as [number, string[]])[1]))).size,
		'gli esempi non cambiano mentre la casa sfuma'
	).toBe(1);
	expect(destra.length, 'si è guardato a ogni fotogramma').toBeGreaterThan(10);
	// tutti i fotogrammi hanno la stessa scatola, nessuna animazione sotto il risultato, opacità piena
	expect([...new Set(destra)], 'a destra non si muove niente').toHaveLength(1);
	const [, , , , , , , , sotto, opacita] = JSON.parse(destra[0]!) as number[];
	expect(sotto).toBe(0);
	expect(Number(opacita)).toBe(1);
});

test.describe('con meno movimento', () => {
	test.use({ reducedMotion: 'reduce' });

	test('dalla casa al progetto: solo dissolvenze, il risultato non scala né scivola', async ({
		page
	}) => {
		await apri(page, { progettoAvviabile: 'npm run dev' });
		await expect(progetti(page)).toBeVisible();
		await quieto(page);
		await registra(page, ['.casa__progetti']);
		await progetti(page)
			.getByRole('button', { name: /Apri una cartella/ })
			.click();
		const via = await registrati(page, '.casa__progetti');
		expect(via[0]!.props).toEqual(['opacity']);
		const due = await alloScambio(
			page,
			['#palco .anteprima__finestra', '#palco .anteprima__testa', '.conversazione__campo'],
			'scena'
		);
		for (const s of ['#palco .anteprima__finestra', '#palco .anteprima__testa'])
			for (const m of due[s]!) expect(m.props, s).toEqual(['opacity']);
		const campoAnim = due['.conversazione__campo']!;
		for (const m of campoAnim) expect(m.props, 'il campo non scivola').toEqual(['opacity']);
	});

	test('il progetto torna alla casa: dissolvenze, senza scivolare', async ({ page }) => {
		await apriNelProgetto(page);
		await page.locator('.testata__progetto').click();
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: /^I tuoi progetti/ })
			.click();
		for (const m of await moti(page, '#palco')) expect(m.props).toEqual(['opacity']);
		const dopo = await alloScambio(page, ['.casa__progetti'], 'scena');
		for (const m of dopo['.casa__progetti']!) expect(m.props).toEqual(['opacity']);
	});
});

// ---------- Il giudizio dell'app (#426, giudizio-app.md): B1 e B2, in ogni stato del risultato ----------

const STATI_DEL_RISULTATO = {
	sito: {},
	avvia: { progettoSpento: true },
	pagina: {
		progettoAvviabile: undefined,
		apertaDa: { cartella: CARTELLA, file: { 'index.html': '<h1>x</h1>' } }
	},
	vuota: { progettoAvviabile: undefined }
} as const;
type StatoDelRisultato = keyof typeof STATI_DEL_RISULTATO;

async function apriNello(page: Page, stato: StatoDelRisultato): Promise<void> {
	const c = STATI_DEL_RISULTATO[stato] as Partial<Computer>;
	// le righe dell'agente arrivano piano: la pagina che l'agente accende non arriva mentre si guarda
	await apri(page, { ritmo: 700, apertaDa: { cartella: CARTELLA }, ...c });
	await expect(page.locator('#palco')).toBeVisible();
	if (stato === 'sito') await expect(page.locator('#palco iframe')).toBeVisible();
	else await expect(page.locator('#palco .spento:not([data-cerca])')).toBeVisible();
	await quieto(page);
}

/** Ciò che il risultato mostra a ogni fotogramma: la scatola, se c'è la pagina, e i pannelli del sito spento con il loro testo e la loro opacità. */
const registraIlRisultato = (page: Page) =>
	page.evaluate(() => {
		const w = window as unknown as { __risultato: string[]; __fermoRisultato: boolean };
		w.__risultato = [];
		w.__fermoRisultato = false;
		const f = () => {
			const palco = document.querySelector('#palco');
			if (!palco) w.__risultato.push('niente');
			else {
				const r = palco.getBoundingClientRect();
				w.__risultato.push(
					JSON.stringify({
						scatola: [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10),
						pagina: !!palco.querySelector('iframe'),
						// la frase della linea vuota: non cambia parole mentre il risultato esce (giudizio dell'app, N1)
						linea: (document.querySelector('.linea__vuota')?.textContent ?? '').trim(),
						pannelli: [...palco.querySelectorAll('.spento')].map((e) => [
							(e.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 70),
							Math.round(+getComputedStyle(e).opacity * 100) / 100
						])
					})
				);
			}
			if (!w.__fermoRisultato) requestAnimationFrame(f);
		};
		f();
	});
const fotogrammiDelRisultato = async (page: Page) =>
	(
		await page.evaluate(() => {
			const w = window as unknown as { __risultato: string[]; __fermoRisultato: boolean };
			w.__fermoRisultato = true;
			return w.__risultato;
		})
	).map((x) =>
		x === 'niente'
			? null
			: (JSON.parse(x) as {
					scatola: number[];
					pagina: boolean;
					linea: string;
					pannelli: [string, number][];
				})
	);

for (const stato of ['sito', 'avvia', 'pagina'] as const)
	test(`la prima domanda, ${stato}: a destra non si muove niente, fotogramma per fotogramma (B1)`, async ({
		page
	}) => {
		await apriNello(page, stato);
		await registraIlRisultato(page);
		await campo(page).fill('Metti gli orari della domenica in evidenza');
		await campo(page).press('Enter');
		await expect(page.locator('#turni > li.turno')).toHaveCount(1);
		await page.waitForTimeout(1500);
		const f = await fotogrammiDelRisultato(page);
		expect(f.length, 'si è guardato a ogni fotogramma').toBeGreaterThan(30);
		expect(
			[...new Set(f.map((x) => JSON.stringify(x)))],
			"il risultato è identico dal primo fotogramma all'ultimo (la scatola, la pagina, i pannelli, la loro opacità)"
		).toHaveLength(1);
	});

test('la prima domanda, cartella vuota: la frase della cartella sfuma e l’attesa arriva dopo, senza un cambio in un fotogramma (B1)', async ({
	page
}) => {
	await apriNello(page, 'vuota');
	const uscita = await tempo(page, '--t-uscita');
	const dissolvenza = await tempo(page, '--t-dissolvenza');
	await registraIlRisultato(page);
	await campo(page).fill('Fammi una pagina per la Ciclofficina Rossi');
	await campo(page).press('Enter');
	await expect(page.locator('#turni > li.turno')).toHaveCount(1);
	await page.waitForTimeout(uscita + dissolvenza + 600);
	const f = await fotogrammiDelRisultato(page);
	const senzaPagina = (x: (typeof f)[number], parte: number, da: number, a: number) =>
		!!x?.pannelli.some(([t, o]) => t.startsWith('Questa cartella') && o > da && o < a) ||
		(parte < 0 && false);
	// la frase della cartella passa per le opacità di mezzo (sfuma), l'attesa pure (arriva), e mai da piena a assente in un fotogramma
	expect(
		f.some((x) => senzaPagina(x, 0, 0.05, 0.95)),
		'la frase della cartella sfuma'
	).toBe(true);
	expect(
		f.some((x) =>
			x?.pannelli.some(([t, o]) => t.startsWith('La pagina arriva') && o > 0.05 && o < 0.95)
		),
		'l’attesa arriva sfumando'
	).toBe(true);
	for (let i = 1; i < f.length; i++) {
		const prima = f[i - 1]?.pannelli.find(([t]) => t.startsWith('Questa cartella'));
		const dopo = f[i]?.pannelli.find(([t]) => t.startsWith('Questa cartella'));
		if (prima && prima[1] >= 0.98)
			expect(
				dopo,
				`fotogramma ${i}: la frase della cartella non sparisce da piena in un fotogramma`
			).toBeTruthy();
	}
	// e la scatola del risultato non si è mai mossa
	expect(new Set(f.map((x) => JSON.stringify(x?.scatola))).size).toBe(1);
});

for (const stato of ['sito', 'avvia', 'pagina', 'vuota'] as const)
	test(`verso «I tuoi progetti», ${stato}: il risultato esce com’era, mai «Questa cartella non ha una pagina» (B2)`, async ({
		page
	}) => {
		await apriNello(page, stato);
		await registraIlRisultato(page);
		await page.locator('.testata__progetto').click();
		await page
			.getByRole('dialog', { name: 'Il progetto' })
			.getByRole('button', { name: /^I tuoi progetti/ })
			.click();
		await expect(page.locator('#palco')).toHaveCount(0);
		await page.waitForTimeout(200);
		const f = (await fotogrammiDelRisultato(page)).filter((x) => x !== null);
		expect(f.length).toBeGreaterThan(3);
		expect(
			new Set(f.map((x) => x!.linea)).size,
			'la frase della linea non cambia parole mentre il risultato esce'
		).toBe(1);
		const testi = f.flatMap((x) => x!.pannelli.map(([t]) => t));
		if (stato === 'vuota')
			expect(
				new Set(testi),
				'la cartella senza pagina esce con la sua frase, senza cambiarla'
			).toEqual(new Set([testi[0]]));
		else
			expect(
				testi.filter((t) => t.startsWith('Questa cartella non ha una pagina')),
				'una cartella che ha un sito, o una pagina, non dice per un istante di non averne'
			).toEqual([]);
		if (stato === 'sito')
			expect(
				f.every((x) => x!.pagina),
				'la pagina c’è in ogni fotogramma finché esce'
			).toBe(true);
		if (stato === 'avvia' || stato === 'pagina')
			expect(
				new Set(testi.map((t) => t.slice(0, 20))).size,
				'il pannello è sempre lo stesso mentre esce'
			).toBe(1);
	});

// ---------- Percorso v1.8.31 (giudizio dell'app M1): gli esempi cambiano parole nei riquadri, la colonna non si muove ----------

const FRASE_SENZA_MINIATURE =
	'La linea comincia con la prima richiesta: ogni richiesta lascia qui un punto a cui puoi tornare.';
const FRASE_CON_MINIATURE =
	"La linea comincia con la prima richiesta: ogni richiesta lascia qui un punto a cui puoi tornare, con una miniatura di com'era il lavoro.";

/** A ogni fotogramma: la larghezza della colonna e dei riquadri, e le parole degli esempi con la loro opacità. */
const registraGliEsempi = (page: Page) =>
	page.evaluate(() => {
		const w = window as unknown as { __esempi2: string[]; __fermoEsempi: boolean };
		w.__esempi2 = [];
		w.__fermoEsempi = false;
		const f = () => {
			const larg = (s: string) =>
				Math.round((document.querySelector(s)?.getBoundingClientRect().width ?? 0) * 10) / 10;
			w.__esempi2.push(
				JSON.stringify({
					colonna: larg('#casa-inizio'),
					frase: larg('.casa__domanda'),
					riquadri: [...document.querySelectorAll('.casa__esempi li')].map(
						(e) => Math.round(e.getBoundingClientRect().width * 10) / 10
					),
					parole: [
						...document.querySelectorAll('.casa__esempi .esempio__nome, .linea__vuota-testo')
					].map((e) => [e.textContent, Math.round(+getComputedStyle(e).opacity * 100) / 100])
				})
			);
			if (!w.__fermoEsempi) requestAnimationFrame(f);
		};
		f();
	});
const fotogrammiGliEsempi = async (page: Page) =>
	(
		await page.evaluate(() => {
			const w = window as unknown as { __esempi2: string[]; __fermoEsempi: boolean };
			w.__fermoEsempi = true;
			return w.__esempi2;
		})
	).map(
		(x) =>
			JSON.parse(x) as {
				colonna: number;
				frase: number;
				riquadri: number[];
				parole: [string, number][];
			}
	);

/** La colonna e i riquadri non cambiano misura; le parole cambiano quando sono sfumate (mai da piene a piene in un fotogramma). */
function esempiFermiEParoleSfumate(f: Awaited<ReturnType<typeof fotogrammiGliEsempi>>): void {
	expect(f.length).toBeGreaterThan(30);
	expect(
		[...new Set(f.map((x) => JSON.stringify([x.colonna, x.frase, x.riquadri])))],
		'la colonna, la frase e i tre riquadri hanno la stessa larghezza a ogni fotogramma'
	).toHaveLength(1);
	const iniziali = f[0]!.parole.map(([t]) => t);
	const primo = f.findIndex((x) => x.parole.some(([t], i) => t !== iniziali[i]));
	expect(primo, 'le parole sono cambiate').toBeGreaterThan(0);
	for (const [t, o] of f[primo]!.parole)
		expect(o, `«${t}»: arriva da trasparente, non da piena`).toBeLessThan(0.1);
	for (const [t, o] of f[primo - 1]!.parole)
		expect(o, `«${t}»: le parole di prima sono già sfumate`).toBeLessThan(0.1);
	// e prima sfumano davvero (opacità di mezzo), poi arrivano
	expect(
		f.slice(0, primo).some((x) => x.parole.some(([, o]) => o > 0.05 && o < 0.95)),
		'le parole di prima sfumano via'
	).toBe(true);
	expect(
		f.slice(primo).some((x) => x.parole.some(([, o]) => o > 0.05 && o < 0.95)),
		'le nuove arrivano sfumando'
	).toBe(true);
}

test('dalla casa al progetto: le parole degli esempi sfumano e arrivano nei riquadri fermi, la colonna non si muove (M1)', async ({
	page
}) => {
	await apri(page, { progettoAvviabile: 'npm run dev' });
	await expect(progetti(page)).toBeVisible();
	await quieto(page);
	await registraGliEsempi(page);
	await progetti(page)
		.getByRole('button', { name: /Apri una cartella/ })
		.click();
	await expect(page.locator('#palco iframe')).toBeVisible();
	await page.waitForTimeout(1500);
	const f = await fotogrammiGliEsempi(page);
	esempiFermiEParoleSfumate(f);
	expect(f.at(-1)!.parole.map(([t]) => t)).toEqual([
		'Spiegami il progetto',
		'Cambia i colori della pagina',
		'Aggiungi una pagina dei contatti',
		// la frase della linea cambia con loro (N1 del secondo giudizio dell'app)
		FRASE_CON_MINIATURE
	]);
});

test('dal progetto alla casa: le parole degli esempi sfumano col risultato e arrivano nei riquadri fermi (M1)', async ({
	page
}) => {
	await apriNelProgetto(page);
	await registraGliEsempi(page);
	await page.locator('.testata__progetto').click();
	await page
		.getByRole('dialog', { name: 'Il progetto' })
		.getByRole('button', { name: /^I tuoi progetti/ })
		.click();
	await expect(progetti(page)).toBeVisible();
	await page.waitForTimeout(1500);
	const f = await fotogrammiGliEsempi(page);
	esempiFermiEParoleSfumate(f);
	expect(f.at(-1)!.parole.map(([t]) => t)).toEqual([
		'Una pagina per il negozio',
		'Riordina le foto di una cartella',
		'Fai i conti dal file della banca',
		FRASE_SENZA_MINIATURE
	]);
});

// La colonna con le barre di scorrimento vere (Windows, Linux): Playwright le nasconde di serie. Un pezzo che scivola in giù allunga per un attimo ciò che c'è da
// scorrere, la barra compariva e stringeva la colonna di un fotogramma, e il testo andava a capo altrove (giudizio dell'app M1: «la colonna si stringe e poi torna»).
for (const [larghezza, altezza] of [
	[1440, 900],
	[1100, 640]
] as const)
	test(`con le barre di scorrimento vere, ${larghezza}×${altezza}: la colonna non si stringe mai, nei due versi (M1)`, async ({
		baseURL
	}) => {
		const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
		const contesto = await browser.newContext({
			viewport: { width: larghezza, height: altezza },
			reducedMotion: 'no-preference',
			baseURL
		});
		const page = await contesto.newPage();
		try {
			await apri(page, { progettoAvviabile: 'npm run dev' });
			await expect(progetti(page)).toBeVisible();
			await quieto(page);
			await registraGliEsempi(page);
			await progetti(page)
				.getByRole('button', { name: /Apri una cartella/ })
				.click();
			await expect(page.locator('#palco iframe')).toBeVisible();
			await page.waitForTimeout(1500);
			const andata = await fotogrammiGliEsempi(page);
			expect(
				[...new Set(andata.map((x) => JSON.stringify([x.colonna, x.frase, x.riquadri])))],
				'andata: la colonna, la frase e i riquadri hanno la stessa larghezza a ogni fotogramma'
			).toHaveLength(1);
			await registraGliEsempi(page);
			await page.locator('.testata__progetto').click();
			await page
				.getByRole('dialog', { name: 'Il progetto' })
				.getByRole('button', { name: /^I tuoi progetti/ })
				.click();
			await expect(progetti(page)).toBeVisible();
			await page.waitForTimeout(1500);
			const ritorno = await fotogrammiGliEsempi(page);
			expect(
				[...new Set(ritorno.map((x) => JSON.stringify([x.colonna, x.frase, x.riquadri])))],
				'ritorno: la colonna, la frase e i riquadri hanno la stessa larghezza a ogni fotogramma'
			).toHaveLength(1);
		} finally {
			await contesto.close();
			await browser.close();
		}
	});

test.describe('al telefono', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('la foto della pagina arriva dopo: la riga sfuma via (--t-breve), poi la figurina arriva sfumando e salendo, e il resto della colonna scivola (M2)', async ({
		page
	}) => {
		await apri(page, { progettoAvviabile: 'npm run dev', fotoDellaPagina: true });
		await expect(progetti(page)).toBeVisible();
		await quieto(page);
		await page.evaluate(() => {
			const w = window as unknown as { __fig: string[]; __figFerma: boolean };
			w.__fig = [];
			w.__figFerma = false;
			const f = () => {
				const el = document.querySelector('[data-tessera-progetto]') as HTMLElement | null;
				if (el)
					w.__fig.push(
						JSON.stringify({
							riga: el.hasAttribute('data-senza-foto'),
							opacita: Math.round(+getComputedStyle(el).opacity * 100) / 100,
							altezza: Math.round(el.getBoundingClientRect().height)
						})
					);
				if (!w.__figFerma) requestAnimationFrame(f);
			};
			f();
		});
		await progetti(page)
			.getByRole('button', { name: /Apri una cartella/ })
			.tap();
		await expect(page.locator('[data-tessera-progetto]')).not.toHaveAttribute(
			'data-senza-foto',
			'',
			{ timeout: 15_000 }
		);
		await page.waitForTimeout(1500);
		const f = (
			await page.evaluate(() => {
				const w = window as unknown as { __fig: string[]; __figFerma: boolean };
				w.__figFerma = true;
				return w.__fig;
			})
		).map((x) => JSON.parse(x) as { riga: boolean; opacita: number; altezza: number });
		const ultimaRiga = f.map((x) => x.riga).lastIndexOf(true);
		expect(ultimaRiga, 'la figurina è stata una riga prima').toBeGreaterThan(0);
		const rigaAlta = f[ultimaRiga]!.altezza;
		// la riga sfuma via: opacità di mezzo mentre è ancora la riga, e a fine uscita è trasparente
		expect(
			f.slice(0, ultimaRiga + 1).some((x) => x.opacita > 0.05 && x.opacita < 0.95),
			'la riga sfuma via'
		).toBe(true);
		// poi la figurina (più alta della riga) arriva sfumando, non di colpo
		const dopo = f.slice(ultimaRiga + 1);
		expect(dopo.some((x) => x.opacita > 0.05 && x.opacita < 0.95)).toBe(true);
		expect(dopo.at(-1)!.opacita).toBe(1);
		expect(dopo.at(-1)!.altezza, 'la figurina è più alta della riga').toBeGreaterThan(
			rigaAlta + 20
		);
	});

	test('dalla casa al progetto: la colonna non si muove, e la figurina arriva dopo che il saluto le è passato sotto (M1)', async ({
		page
	}) => {
		await apri(page, { progettoAvviabile: 'npm run dev' });
		await expect(progetti(page)).toBeVisible();
		await quieto(page);
		const breve = await tempo(page, '--t-breve');
		await registra(page, ['[data-tessera-progetto]']);
		await registraGliEsempi(page);
		await progetti(page)
			.getByRole('button', { name: /Apri una cartella/ })
			.tap();
		const figurina = await registrati(page, '[data-tessera-progetto]');
		// la figurina (e il suo movimento) aspettano `--t-breve`: prima di lei il saluto, che scivola giù, le passerebbe attraverso
		for (const m of figurina) expect(m.ritardo, m.props.join()).toBeGreaterThanOrEqual(breve);
		await expect(page.locator('[data-tessera-progetto]')).toBeVisible();
		await page.waitForTimeout(1500);
		esempiFermiEParoleSfumate(await fotogrammiGliEsempi(page));
	});
});

const norma = curvaNorma;
