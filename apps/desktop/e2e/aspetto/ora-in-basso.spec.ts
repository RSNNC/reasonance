import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { computer, type Computer } from '../personas/computer';
import { campo, log } from '../aiuti';

// L'ora dei messaggi in basso a destra (#354, `percorso-v1.8.41`, «l'ora in basso»): la colonna delle ore non c'è più, e l'ora è l'ultima cosa
// della riga che chiude ogni blocco, a destra: l'esito col gruppo dei comandi, i comandi del turno in corso, la scheda d'errore e quella del
// limite, l'avviso nella chat, la riga del ritorno, «Da qui risponde …». Le prove guardano ciò che la persona vede, sulla pagina vera:
// - il testo parte dal margine (niente colonna a sinistra: `.turno__domanda`, la risposta e l'esito stanno sulla stessa linea) e il turno non
//   ha più un `<time>` prima della domanda: il lettore di schermo sente l'ora alla fine del blocco, non prima della domanda;
// - l'ora è l'ultima cosa visibile della riga e sta a destra; tutte le ore del turno (esito, scheda, avviso) sullo stesso bordo destro;
// - al telefono l'ora del turno in corso sta in fondo alla frase, e dei due `<time>` del markup uno solo si vede (e si sente);
// - i comandi della risposta stanno su una carta sotto il turno a ogni misura col puntatore, e con il tocco nella riga dell'esito, prima dell'ora.
// Cadono tutte su e91092b (2.3.1), dove l'ora stava in una colonna a sinistra: sono la prova dello spostamento.
// Le foto: `screenshot-app-test/quanto-resta-354/ora-in-basso/`.

const FOTO = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/quanto-resta-354/ora-in-basso'
);
const foto = async (page: Page, nome: string) => {
	mkdirSync(FOTO, { recursive: true });
	await page.waitForTimeout(250);
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
};

const COMPUTER_SEMPLICE: Computer = {
	cli: { claude: { installata: true, collegata: true } },
	ritmo: 40
};

async function apri(page: Page, c: Computer): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, c);
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
}

/** Scrive e invia; se la chat è in una cartella nuova, dà il nome proposto. Aspetta che l'AI finisca (se `aspetta`). */
async function chiedi(page: Page, testo: string, { aspetta = true } = {}): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
	if (aspetta) {
		await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		// il passo che finisce sfuma e, finché sfuma, ciò che arriva sta fuori dal flusso (`aspetto.css`, b15): si misura a passo uscito
		await expect(page.locator('li.turno[data-passo-in-uscita]')).toHaveCount(0);
	}
}

/** L'ultima cosa che si vede in un blocco è la sua ora, a destra; quante ore si vedono; dove stanno. */
interface OraDelBlocco {
	/** quante ore si vedono nel blocco (la copia nascosta con `display: none` non conta: non si vede e non si sente) */
	visibili: number;
	/** l'ultimo pezzo visibile del blocco è l'ora (o ci sta dentro) */
	ultima: boolean;
	/** distanza fra il bordo destro del blocco e quello dell'ora, in px */
	aDestra: number;
	/** il bordo destro dell'ora */
	destra: number;
	/** l'ora sta su una riga sola */
	unaRiga: boolean;
}
const oraDelBlocco = (blocco: Locator): Promise<OraDelBlocco> =>
	blocco.evaluate((b) => {
		const visibile = (e: Element): boolean =>
			e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
		const tempi = [...b.querySelectorAll('time')].filter(visibile);
		const ora = tempi.at(-1);
		if (!ora) return { visibili: 0, ultima: false, aDestra: NaN, destra: NaN, unaRiga: false };
		let ultimo: Element = b;
		for (;;) {
			const figli = [...ultimo.children].filter(visibile);
			const f = figli.at(-1);
			if (!f) break;
			ultimo = f;
		}
		const rb = b.getBoundingClientRect();
		const ro = ora.getBoundingClientRect();
		const riga = parseFloat(getComputedStyle(ora).lineHeight) || ro.height;
		return {
			visibili: tempi.length,
			ultima: ora === ultimo || ora.contains(ultimo),
			aDestra: Math.round((rb.right - ro.right) * 10) / 10,
			destra: Math.round(ro.right * 10) / 10,
			unaRiga: ro.height <= riga * 1.6
		};
	});

/** Dove sta il testo del turno rispetto al suo margine: la domanda, la risposta e l'esito sulla stessa linea, e nessun `<time>` prima della domanda. */
async function colonnaDelTurno(turno: Locator) {
	return turno.evaluate((t) => {
		const sinistra = (s: string): number | null =>
			t.querySelector(s)?.getBoundingClientRect().left ?? null;
		const riempimento = parseFloat(getComputedStyle(t).paddingInlineStart);
		const dom = t.querySelector('.turno__domanda')!;
		const prima = [...t.querySelectorAll('time')].filter(
			(x) => !!(x.compareDocumentPosition(dom) & Node.DOCUMENT_POSITION_FOLLOWING)
		).length;
		const turnoSinistra = t.getBoundingClientRect().left;
		return {
			domanda: Math.round(sinistra('.turno__domanda')! - turnoSinistra - riempimento),
			risposta: Math.round((sinistra('.turno__risposta') ?? NaN) - turnoSinistra - riempimento),
			esito: Math.round((sinistra('.turno__esito') ?? NaN) - turnoSinistra - riempimento),
			oreAncheDiFiglio: t.querySelectorAll(':scope > time.ora, :scope > .ora').length,
			oreInTestaAlTurno: prima
		};
	});
}

const MISURE_COMPUTER = [
	{ nome: '1440x900', w: 1440, h: 900 },
	{ nome: '1024x768', w: 1024, h: 768 },
	{ nome: '800x600', w: 800, h: 600 }
];

for (const m of MISURE_COMPUTER) {
	test.describe(`ora in basso, al computer ${m.nome}`, () => {
		test.use({ viewport: { width: m.w, height: m.h }, reducedMotion: 'reduce' });

		test('turno finito: niente colonna a sinistra, l’ora è l’ultima cosa dell’esito, a destra, e il lettore la sente dopo il testo', async ({
			page
		}) => {
			await apri(page, COMPUTER_SEMPLICE);
			await chiedi(page, 'Fammi una pagina per il mio ristorante');
			const turno = log(page).locator('li.turno').last();
			const colonna = await colonnaDelTurno(turno);
			// il testo parte dal margine: tutto sulla stessa linea, e nessuna ora prima della domanda
			expect(colonna.domanda, 'la domanda parte dal margine del turno').toBe(0);
			expect(colonna.risposta).toBe(0);
			expect(colonna.esito).toBe(0);
			expect(colonna.oreAncheDiFiglio, 'nessuna ora figlia diretta del turno').toBe(0);
			expect(colonna.oreInTestaAlTurno, 'nessun <time> prima della domanda').toBe(0);
			const ora = await oraDelBlocco(turno.locator('.turno__esito'));
			expect(ora.visibili).toBe(1);
			expect(ora.ultima, 'l’ora chiude la riga dell’esito').toBe(true);
			expect(Math.abs(ora.aDestra), 'a destra della riga').toBeLessThanOrEqual(1.5);
			expect(ora.unaRiga).toBe(true);
			// il lettore di schermo: l'ora è l'ultima cosa che sente del turno, dopo il testo e i comandi
			const albero = (await turno.ariaSnapshot()).trim().split('\n');
			expect(albero.at(-1), albero.join(' | ')).toMatch(/\d\d:\d\d/);
			expect(albero.findIndex((r) => /\d\d:\d\d/.test(r))).toBe(albero.length - 1);
			await foto(page, `fatto-${m.nome}`);
		});

		test('la carta dei comandi della risposta sta sotto il turno, a destra, a ogni misura; si vede col puntatore e si ritira', async ({
			page
		}) => {
			await apri(page, COMPUTER_SEMPLICE);
			await chiedi(page, 'Fammi una pagina per il mio ristorante');
			const turno = log(page).locator('li.turno').last();
			const carta = turno.locator('.turno__azioni');
			await page.mouse.move(2, 2);
			await expect(carta).toHaveCSS('opacity', '0');
			await turno.hover();
			await expect(carta).toHaveCSS('opacity', '1');
			const g = await turno.evaluate((t) => {
				const c = t.querySelector('.turno__azioni')!.getBoundingClientRect();
				const e = t.querySelector('.turno__esito')!.getBoundingClientRect();
				const tr = t.getBoundingClientRect();
				return {
					posizione: getComputedStyle(t.querySelector('.turno__azioni')!).position,
					sotto: Math.round(c.top - e.bottom),
					destra: Math.round(tr.right - c.right)
				};
			});
			expect(g.posizione).toBe('absolute');
			expect(g.sotto, 'la carta sta sotto la riga dell’esito').toBeGreaterThanOrEqual(-1);
			expect(g.destra, 'la carta sta sul bordo destro del turno').toBeLessThanOrEqual(1);
			// l'ora non è coperta dalla carta: la carta sta sotto, l'ora nella riga sopra
			const ora = turno.locator('.turno__esito time');
			await expect(ora).toBeVisible();
			await foto(page, `carta-comandi-${m.nome}`);
			await page.mouse.move(2, 2);
			await expect(carta).toHaveCSS('opacity', '0');
		});

		test('turno in corso: l’ora chiude la riga dei comandi, a destra, e dell’altra copia nel testo non ne resta una che si veda', async ({
			page
		}) => {
			await apri(page, { ...COMPUTER_SEMPLICE, ritmo: 700 });
			await chiedi(page, 'Fammi una pagina per il mio ristorante', { aspetta: false });
			const passo = log(page).locator('li.turno').last().locator('.passo');
			await expect(passo.getByRole('button', { name: 'Ferma', exact: true })).toBeVisible();
			const ora = await oraDelBlocco(passo.locator('.passo__comandi'));
			expect(ora.visibili).toBe(1);
			expect(ora.ultima).toBe(true);
			expect(Math.abs(ora.aDestra)).toBeLessThanOrEqual(1.5);
			const copiaNelTesto = await passo.locator('.ora--testo').evaluate((e) => ({
				mostrata: getComputedStyle(e).display,
				visibile: e.checkVisibility({ visibilityProperty: true })
			}));
			expect(copiaNelTesto.mostrata).toBe('none');
			expect(copiaNelTesto.visibile).toBe(false);
			await foto(page, `in-corso-${m.nome}`);
			await page.getByRole('button', { name: 'Ferma', exact: true }).click();
			await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		});
	});
}

test.describe('ora in basso, al telefono 390x844', () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		reducedMotion: 'reduce'
	});

	test('turno finito: l’ora sta in fondo all’esito, a destra; i comandi della risposta stanno nella stessa riga, prima dell’ora', async ({
		page
	}) => {
		await apri(page, COMPUTER_SEMPLICE);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		const turno = log(page).locator('li.turno').last();
		const colonna = await colonnaDelTurno(turno);
		expect(colonna.domanda).toBe(0);
		expect(colonna.esito).toBe(0);
		expect(colonna.oreInTestaAlTurno).toBe(0);
		const ora = await oraDelBlocco(turno.locator('.turno__esito'));
		expect(ora.visibili).toBe(1);
		expect(ora.ultima).toBe(true);
		expect(Math.abs(ora.aDestra)).toBeLessThanOrEqual(1.5);
		// i comandi stanno nella riga, sempre in vista (niente passaggio del puntatore), e vengono prima dell'ora
		const g = await turno.evaluate((t) => {
			const c = t.querySelector('.turno__azioni')!;
			const o = t.querySelector('.turno__esito time')!;
			const rc = c.getBoundingClientRect();
			const ro = o.getBoundingClientRect();
			return {
				posizione: getComputedStyle(c).position,
				opacita: getComputedStyle(c).opacity,
				prima: rc.right <= ro.left + 1 || rc.bottom <= ro.top + 1,
				dentro: c.parentElement?.classList.contains('turno__fine') ?? false
			};
		});
		expect(g).toEqual({ posizione: 'static', opacita: '1', prima: true, dentro: true });
		await foto(page, 'fatto-390x844');
	});

	test('turno in corso: l’ora sta in fondo alla frase del passo, una sola si vede, e i comandi restano senza ora', async ({
		page
	}) => {
		await apri(page, { ...COMPUTER_SEMPLICE, ritmo: 700 });
		await chiedi(page, 'Fammi una pagina per il mio ristorante', { aspetta: false });
		const passo = log(page).locator('li.turno').last().locator('.passo');
		await expect(passo.getByRole('button', { name: 'Ferma', exact: true })).toBeVisible();
		const g = await passo.evaluate((p) => {
			const visibile = (e: Element) =>
				e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
			const tempi = [...p.querySelectorAll('time')];
			const nellaFrase = p.querySelector('.passo__frase time');
			const neiComandi = p.querySelector('.passo__comandi time');
			return {
				nelMarkup: tempi.length,
				visibili: tempi.filter(visibile).length,
				fraseVisibile: nellaFrase ? visibile(nellaFrase) : false,
				comandiVisibile: neiComandi ? visibile(neiComandi) : true,
				// la copia nella frase è l'ultima cosa del suo testo
				inFondoAllaFrase:
					p.querySelector('.passo__frase')?.lastElementChild === nellaFrase ||
					p.querySelector('.passo__frase')?.lastElementChild?.tagName === 'TIME'
			};
		});
		expect(g).toEqual({
			nelMarkup: 2,
			visibili: 1,
			fraseVisibile: true,
			comandiVisibile: false,
			inFondoAllaFrase: true
		});
		await foto(page, 'in-corso-390x844');
		await page.getByRole('button', { name: 'Ferma', exact: true }).click();
		await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
	});
});

test.describe('ora in basso, col testo al 200%', () => {
	test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });

	test('la riga che chiude il turno non è più larga di 32 rem e l’ora sta al suo bordo; la lista tiene il posto della barra', async ({
		page
	}) => {
		await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
		await apri(page, COMPUTER_SEMPLICE);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		const turno = log(page).locator('li.turno').last();
		const g = await turno.evaluate((t) => {
			const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
			const e = t.querySelector('.turno__esito')!.getBoundingClientRect();
			const o = t.querySelector('.turno__esito time')!.getBoundingClientRect();
			return {
				rem,
				larghezzaInRem: Math.round((e.width / rem) * 10) / 10,
				colonnaInRem:
					Math.round(
						(t.querySelector('.turno__domanda')!.getBoundingClientRect().width / rem) * 10
					) / 10,
				ora: Math.round((e.right - o.right) * 10) / 10,
				barra: getComputedStyle(document.querySelector('#turni')!).scrollbarGutter
			};
		});
		expect(g.rem).toBeGreaterThanOrEqual(30);
		// dalla v1.8.42 la riga è larga almeno 32 rem (o la colonna) e, se le sue parole sono più lunghe, quanto loro
		expect(
			g.larghezzaInRem,
			'la riga dell’esito è larga almeno 32 rem o la colonna'
		).toBeGreaterThanOrEqual(Math.min(32, g.colonnaInRem) - 0.1);
		expect(Math.abs(g.ora), 'l’ora sta al bordo della riga').toBeLessThanOrEqual(1.5);
		expect(g.barra, 'il posto della barra è sempre tenuto').toContain('stable');
		await foto(page, 'fatto-1440x900-testo-200');
	});

	test('a 1366×768 l’ora dell’esito non va a capo da sola: sta sulla riga di «Che cosa ha fatto» e «Guarda la pagina» (v1.8.42)', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1366, height: 768 });
		await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
		await apri(page, COMPUTER_SEMPLICE);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		const turno = log(page).locator('li.turno').last();
		const g = await turno.evaluate((t) => {
			const esito = t.querySelector('.turno__esito')!;
			const ora = esito.querySelector('time')!.getBoundingClientRect();
			const ultimoComando = [...esito.querySelectorAll('button.comando')]
				.filter((b) => !b.closest('.turno__azioni'))
				.at(-1)!
				.getBoundingClientRect();
			return {
				// il centro dell'ora e quello dell'ultimo comando stanno sulla stessa riga
				scarto: Math.round(
					Math.abs(ora.top + ora.height / 2 - (ultimoComando.top + ultimoComando.height / 2))
				),
				righe: new Set(
					[...esito.children]
						.filter((c) => c.getBoundingClientRect().width > 0)
						.map((c) => Math.round(c.getBoundingClientRect().top / 8))
				).size
			};
		});
		expect(g.scarto, 'l’ora è sulla riga dei comandi').toBeLessThanOrEqual(12);
		await foto(page, 'fatto-1366x768-testo-200');
	});
});

const LIMITE_E_AVVISO: Computer = {
	cli: { claude: { installata: true, collegata: true } },
	ritmo: 40,
	limitiClaude: {
		base: [
			{
				finestre: {
					seven_day: { usata: 0.48, tornaTraMin: 3000 },
					five_hour: { usata: 0.82, tornaTraMin: 100, stato: 'allowed_warning' }
				},
				stato: 'allowed_warning'
			},
			{
				finestre: {
					seven_day: { usata: 0.52, tornaTraMin: 3000 },
					five_hour: { usata: 1, tornaTraMin: 40, stato: 'rejected' }
				},
				stato: 'rejected',
				finisceConErrore: true
			}
		]
	}
};

for (const m of [...MISURE_COMPUTER, { nome: '390x844', w: 390, h: 844 }]) {
	test.describe(`ora in basso, le schede e l'avviso, ${m.nome}`, () => {
		test.use({
			viewport: { width: m.w, height: m.h },
			reducedMotion: 'reduce',
			...(m.w < 500 ? { hasTouch: true, isMobile: true } : {})
		});

		test('l’avviso «resta poco» e la scheda del limite portano l’ora in fondo, a destra, sullo stesso bordo dell’esito', async ({
			page
		}) => {
			await apri(page, LIMITE_E_AVVISO);
			await chiedi(page, 'Fammi una pagina per la trattoria');
			const avviso = page.locator('[data-avviso-quota]');
			await expect(avviso).toHaveCount(1);
			// l'avviso si misura ora: alla risposta dopo la finestra è finita, e al suo posto c'è l'errore del limite (sparisce da sola)
			const nellAvviso = await oraDelBlocco(avviso.locator('.avviso-chat__comandi'));
			await chiedi(page, 'Aggiungi il menù del giorno');
			const scheda = page.locator('.errore-scheda').last();
			await expect(scheda).toBeVisible();
			await expect(avviso, 'finita la finestra, «resta poco» non c’è più').toHaveCount(0);

			const esito = await oraDelBlocco(
				log(page).locator('li.turno').first().locator('.turno__esito')
			);
			// al telefono l'ora della scheda sta in fondo alla sua frase (la riga dei comandi non ne ha: `.ora--testo`), altrove nei comandi
			const nellaScheda = await oraDelBlocco(
				scheda.locator(m.w < 500 ? ':scope > p' : '.errore-scheda__comandi')
			);
			for (const [nome, o] of [
				['avviso', nellAvviso],
				['scheda', nellaScheda]
			] as const) {
				expect(o.visibili, `${nome}: un'ora sola si vede`).toBe(1);
				expect(o.ultima, `${nome}: l'ora chiude la riga dei comandi`).toBe(true);
				expect(o.unaRiga).toBe(true);
				// lo stesso bordo destro dell'esito: i bordi delle ore sono una linea sola
				expect(
					Math.abs(o.destra - esito.destra),
					`${nome}: l'ora sul bordo destro dell'esito (${o.destra} contro ${esito.destra})`
				).toBeLessThanOrEqual(1.5);
			}
			await foto(page, `schede-${m.nome}`);
		});
	});
}

for (const m of [...MISURE_COMPUTER.slice(0, 2), { nome: '390x844', w: 390, h: 844 }]) {
	test.describe(`ora in basso, la riga del ritorno e «Da qui risponde», ${m.nome}`, () => {
		test.use({
			viewport: { width: m.w, height: m.h },
			reducedMotion: 'reduce',
			...(m.w < 500 ? { hasTouch: true, isMobile: true } : {})
		});

		test('la riga del ritorno e «Da qui risponde» finiscono con l’ora, a destra, sullo stesso bordo dell’esito', async ({
			page
		}) => {
			const tocco = m.w < 500;
			await apri(page, COMPUTER_SEMPLICE);
			await chiedi(page, 'Fammi una pagina per il mio ristorante');
			await chiedi(page, 'Fai tutto rosso');
			const turni = log(page).locator('li.turno');
			const esito = await oraDelBlocco(turni.first().locator('.turno__esito'));

			// «Torna a prima di questa risposta»: il comando sta nel margine, in vista al passaggio (al tocco sempre)
			const ultimo = turni.last();
			const torna = ultimo.getByRole('button', { name: 'Torna a prima di questa risposta' });
			await torna.scrollIntoViewIfNeeded();
			if (!tocco) await ultimo.hover();
			await (tocco ? torna.tap() : torna.click());
			const conferma = page.locator('#scheda[data-aperta]');
			await (tocco
				? conferma.getByRole('button', { name: /^Sì, torna alle/ }).tap()
				: conferma.getByRole('button', { name: /^Sì, torna alle/ }).click());
			const riga = log(page).locator('li.evento-riga[data-ritorno-di]').last();
			await expect(riga).toContainText(/Sei tornato a com'era alle \d\d:\d\d\./);
			const ritorno = await oraDelBlocco(riga);
			expect(ritorno.visibili).toBe(1);
			expect(ritorno.ultima, 'l’ora chiude la riga del ritorno').toBe(true);
			expect(Math.abs(ritorno.aDestra)).toBeLessThanOrEqual(8);
			expect(ritorno.unaRiga).toBe(true);
			expect(
				Math.abs(ritorno.destra - esito.destra),
				`la riga del ritorno e l'esito sullo stesso bordo (${ritorno.destra} contro ${esito.destra})`
			).toBeLessThanOrEqual(1.5);
			await foto(page, `ritorno-${m.nome}`);
		});

		test('la riga «Da qui risponde …» finisce con l’ora, senza segnaposto a sinistra', async ({
			page
		}) => {
			test.skip(m.w < 500, 'al telefono la scelta del modello sta nel foglio: la riga è in luoghi');
			await apri(page, COMPUTER_SEMPLICE);
			await chiedi(page, 'Chi mi risponde?');
			await page.locator('.conversazione__dove .testata__scelta').nth(1).click();
			const menu = page.getByRole('dialog', { name: 'Chi lavora con te' });
			await menu
				.getByRole('radiogroup', { name: 'Modelli di Claude' })
				.getByRole('radio', { name: 'Sonnet' })
				.click();
			await expect(menu).toBeHidden();
			await chiedi(page, 'E adesso?');
			const riga = page.locator('.evento-riga--modello');
			await expect(riga).toHaveText(/^Da qui risponde Sonnet/);
			const ora = await oraDelBlocco(riga);
			expect(ora.visibili).toBe(1);
			expect(ora.ultima).toBe(true);
			expect(Math.abs(ora.aDestra)).toBeLessThanOrEqual(1.5);
			// niente segnaposto vuoto davanti: la riga comincia con le sue parole, al margine del testo
			const inizio = await riga.evaluate((r) => {
				const prima = r.firstElementChild!;
				const t = r.closest('li')?.getBoundingClientRect().left ?? 0;
				return {
					segnaposto: r.querySelectorAll(':scope > span[aria-hidden]').length,
					sinistra: Math.round(prima.getBoundingClientRect().left - t)
				};
			});
			expect(inizio.segnaposto).toBe(0);
			await foto(page, `da-qui-risponde-${m.nome}`);
		});
	});
}

// Le larghezze a cui il disegno cambia l'impaginazione del turno (`soglie.mjs` su `percorso-v1.8.41`: 319, 341, 385, 477, 501, 596, 661, 769 px, e i
// 1025 e 1177 del layout): ogni soglia e il pixel prima, a 900 px d'altezza, col mouse. A ognuna: la pagina non scorre di lato; un turno finito (il
// testo dal margine, l'ora in fondo all'esito a destra, una sola); un turno in corso (una sola ora si vede: nei comandi, o in fondo alla frase
// sotto i 769 px); l'avviso e la scheda del limite con l'ora sullo stesso bordo dell'esito.
const SOGLIE = [
	319, 320, 340, 341, 384, 385, 476, 477, 500, 501, 596, 660, 661, 768, 769, 1024, 1025, 1176, 1177
];
for (const w of SOGLIE) {
	test.describe(`ora in basso, alla soglia ${w} px`, () => {
		test.use({ viewport: { width: w, height: 900 }, reducedMotion: 'reduce' });

		test('il turno finito, quello in corso, l’avviso e la scheda del limite hanno l’ora al loro posto', async ({
			page
		}) => {
			await apri(page, { ...LIMITE_E_AVVISO, ritmo: 350 });
			await chiedi(page, 'Fammi una pagina per la trattoria', { aspetta: false });
			const passo = log(page).locator('li.turno').last().locator('.passo');
			await expect(passo.getByRole('button', { name: 'Ferma', exact: true })).toBeVisible({
				timeout: 20_000
			});
			const inCorso = await passo.evaluate((p) => {
				const visibile = (e: Element) =>
					e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
				return {
					visibili: [...p.querySelectorAll('time')].filter(visibile).length,
					nellaFrase:
						!!p.querySelector('.passo__frase time.ora--testo') &&
						visibile(p.querySelector('.passo__frase time.ora--testo')!)
				};
			});
			expect(inCorso.visibili, 'in corso: un’ora sola si vede').toBe(1);
			// sotto i 769 px (48 rem) l'ora sta in fondo alla frase, sopra nei comandi
			expect(inCorso.nellaFrase, 'in corso: dove sta l’ora').toBe(w <= 768);
			await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
			await expect(page.locator('li.turno[data-passo-in-uscita]')).toHaveCount(0);

			const turno = log(page).locator('li.turno').first();
			const colonna = await colonnaDelTurno(turno);
			expect(colonna.domanda).toBe(0);
			expect(colonna.esito).toBe(0);
			expect(colonna.oreInTestaAlTurno).toBe(0);
			const esito = await oraDelBlocco(turno.locator('.turno__esito'));
			expect(esito.visibili, 'finito: un’ora sola').toBe(1);
			expect(esito.ultima).toBe(true);
			expect(Math.abs(esito.aDestra)).toBeLessThanOrEqual(1.5);

			// l'avviso (c'è dal primo messaggio) si misura prima del secondo: alla risposta dopo la finestra è finita, e al suo posto c'è
			// l'errore del limite («resta poco» sparisce da sola)
			const avviso = page.locator('[data-avviso-quota]');
			await expect(avviso).toHaveCount(1);
			const nellAvviso = await oraDelBlocco(avviso.locator('.avviso-chat__comandi'));
			await chiedi(page, 'Aggiungi il menù del giorno', { aspetta: false });
			const scheda = page.locator('.errore-scheda').last();
			await expect(scheda).toBeVisible({ timeout: 30_000 });
			await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
			await expect(avviso, 'finita la finestra, «resta poco» non c’è più').toHaveCount(0);
			const nellaScheda = await oraDelBlocco(
				scheda.locator(w <= 768 ? ':scope > p' : '.errore-scheda__comandi')
			);
			for (const [nome, o] of [
				['avviso', nellAvviso],
				['scheda', nellaScheda]
			] as const) {
				expect(o.visibili, `${nome}: un’ora sola si vede`).toBe(1);
				expect(o.ultima, `${nome}: l’ora chiude il blocco`).toBe(true);
				expect(
					Math.abs(o.destra - esito.destra),
					`${nome}: l'ora sul bordo destro dell'esito (${o.destra} contro ${esito.destra})`
				).toBeLessThanOrEqual(1.5);
			}
			const diLato = await page.evaluate(
				() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
			);
			expect(diLato, 'la pagina scorre di lato').toBe(false);
			if ([319, 341, 385, 477, 501, 661, 769, 1025].includes(w)) await foto(page, `soglia-${w}`);
		});
	});
}
