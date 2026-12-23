import { test, expect, type Page } from '@playwright/test';
import { campo, invia, benvenutoVisto, inMs } from '../aiuti';
import { computer } from '../personas/computer';

/**
 * L'arrivo di ciò che nasce mentre si guarda, e il fuoco che non cade nel vuoto (revisione estetica del 07/12/2026: giudizi b1,
 * b7, b15, a P1, P3, P12). Si guarda ciò che si vede: le animazioni che l'app mette davvero su ciò che arriva (registrate quando
 * partono: `Element.animate`), il titolo della finestra e dove sta il fuoco. Ogni prova cade sulla copia di prima (`main` 41c93e4):
 * lì il turno nuovo, la scheda d'errore, il benvenuto e la Casa comparivano di colpo (nessuna animazione) e il fuoco restava sul
 * corpo della pagina.
 *
 * Col movimento pieno (progetto `movimento-pieno`); `E2E_PORTA=1476 pnpm exec playwright test aspetto/arrivo --workers=2`
 */
test.use({ reducedMotion: 'no-preference', viewport: { width: 1440, height: 900 } });

interface Partita {
	classe: string;
	durata: number;
	ritardo: number;
	conSpostamento: boolean;
	daOpacita: number | null;
}

/** Registra ogni `animate()` che parte, con la classe di chi anima. */
async function registraLeAnimazioni(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const w = window as unknown as { __partite: unknown[] };
		w.__partite = [];
		const originale = Element.prototype.animate;
		Element.prototype.animate = function (
			this: Element,
			kf: Keyframe[] | PropertyIndexedKeyframes | null,
			opz?: number | KeyframeAnimationOptions
		) {
			const o = typeof opz === 'number' ? { duration: opz } : (opz ?? {});
			const k = (Array.isArray(kf) ? kf : []) as Keyframe[];
			w.__partite.push({
				classe: this.className?.toString() ?? '',
				durata: Number(o.duration ?? 0),
				ritardo: Number(o.delay ?? 0),
				conSpostamento: k.some(
					(x) => typeof x.transform === 'string' && /translateY/.test(x.transform)
				),
				daOpacita: k[0] && k[0].opacity !== undefined ? Number(k[0].opacity) : null
			});
			return originale.call(this, kf as Keyframe[], opz);
		} as typeof Element.prototype.animate;
	});
}
const partite = (page: Page) =>
	page.evaluate(() => (window as unknown as { __partite: Partita[] }).__partite);

test('Casa: aprendo l’app la scena arriva a scaglioni e il fuoco è nel campo', async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await registraLeAnimazioni(page);
	await page.goto('/');
	await expect(campo(page)).toBeFocused(); // a P12: prima il fuoco restava sul corpo della pagina
	const p = await partite(page);
	const inizio = p.filter((x) => x.classe.includes('casa__inizio'));
	const testa = p.filter((x) => x.classe.includes('conversazione__testa'));
	const campoArrivo = p.filter((x) => x.classe.includes('conversazione__campo'));
	expect(inizio.length, 'il saluto e gli esempi salgono').toBeGreaterThan(0);
	expect(testa.length, 'la testata sale').toBeGreaterThan(0);
	expect(campoArrivo.length, 'il campo sale').toBeGreaterThan(0);
	// sfalsati: il campo parte dopo la testata (scatti di --t-scatto)
	expect(Math.min(...campoArrivo.map((x) => x.ritardo))).toBeGreaterThan(
		Math.min(...testa.map((x) => x.ritardo))
	);
	// il confine (#423) arriva con i progetti: sfuma, non si sposta, e parte nello stesso scaglione
	const progettiArrivo = p.filter((x) => x.classe.includes('casa__progetti'));
	const confineArrivo = p.filter((x) => /(^|\s)confine(\s|$)/.test(x.classe));
	expect(confineArrivo.length, 'il confine arriva').toBeGreaterThan(0);
	expect(
		confineArrivo.some((x) => x.conSpostamento),
		'il confine non si sposta'
	).toBe(false);
	expect(confineArrivo[0]!.daOpacita, 'sfuma da zero').toBe(0);
	expect(Math.min(...confineArrivo.map((x) => x.ritardo))).toBe(
		Math.min(...progettiArrivo.map((x) => x.ritardo))
	);
	// e la pagina non scorre di lato per colpa dell'arrivo
	expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
});

test('benvenuto: «Benvenuto · Reasonance» e i pezzi salgono uno dopo l’altro, la riga in fondo sfuma', async ({
	page
}) => {
	await computer(page, {
		cli: {
			claude: { installata: true, collegata: true },
			codex: { installata: true, collegata: true }
		}
	});
	await registraLeAnimazioni(page);
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Benvenuto in Reasonance' })).toBeVisible();
	await expect(page).toHaveTitle('Benvenuto · Reasonance'); // a P3: prima «Nuova chat · Reasonance»
	const p = await partite(page);
	const pezzi = p.filter((x) => x.conSpostamento && x.durata >= 700);
	expect(pezzi.length, 'titolo, frase, elenco, chiave e patti salgono').toBeGreaterThanOrEqual(5);
	const ritardi = pezzi.map((x) => x.ritardo).sort((a, b) => a - b);
	expect(new Set(ritardi).size, 'uno dopo l’altro, non insieme').toBe(ritardi.length);
	expect(
		p.some((x) => x.classe.includes('primo__linea')),
		'la riga in fondo sfuma'
	).toBe(true);
	// la riga in fondo dice «con una miniatura di com'era il lavoro» (a P4): l'app qui è «vera» (Tauri finto)
	await expect(page.locator('.primo__linea')).toContainText(
		'con una miniatura di com’era il lavoro'.replace('’', "'")
	);
});

test('turno nuovo: sale e sfuma, e «Ferma» sfuma il passo e riporta il fuoco nel campo', async ({
	page
}) => {
	// il computer finto con le righe lente: con l'adattatore di prova il turno finiva in un secondo, e a macchina carica «Ferma»
	// arrivava a turno finito (3 volte su 10, misurato il 18/12/2026)
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 2500 });
	await page.addInitScript(benvenutoVisto);
	await registraLeAnimazioni(page);
	await page.goto('/');
	const prima = (await partite(page)).length;
	await invia(page, 'Fammi una pagina', { aspetta: false });
	await page.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(page.getByRole('button', { name: 'Ferma', exact: true })).toBeVisible();
	const nuove = (await partite(page)).slice(prima);
	// sale e sfuma con DUE animazioni, ognuna con la sua durata e la sua curva (#434: prima una sola, nella curva d'entrata, e ogni punto
	// passava in 120 ms invece di 166): lo spostamento in --t-entrata, l'opacità in max(0,8 × la durata, --t-dissolvenza)
	const dissolvenza = inMs(
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--t-dissolvenza')
		)
	);
	const delTurno = nuove.filter((x) => x.classe.includes('turno'));
	const sale = delTurno.find((x) => x.conSpostamento);
	const sfuma = delTurno.find((x) => !x.conSpostamento && x.daOpacita === 0);
	expect(sale, 'il turno nuovo sale').toBeTruthy();
	expect(sale!.durata).toBe(500); // --t-entrata
	expect(sale!.daOpacita, 'lo spostamento non porta l’opacità').toBeNull();
	expect(sfuma, 'e sfuma, a parte').toBeTruthy();
	expect(sfuma!.durata).toBe(Math.max(500 * 0.8, dissolvenza));
	expect(sfuma!.ritardo).toBe(sale!.ritardo);
	// «Ferma»: il passo non salta, sfuma; il fuoco non cade sul corpo della pagina
	await page.getByRole('button', { name: 'Ferma', exact: true }).click();
	await expect(campo(page)).toBeFocused();
	expect(
		await page.evaluate(() => document.activeElement === document.body),
		'il fuoco non è sul corpo'
	).toBe(false);
});

test('errore (limite d’uso): la scheda sale, il fuoco va su «Continua con un’altra AI» (#345), «Riprova» è discreto', async ({
	page
}) => {
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		limiteDUso: true
	});
	await page.addInitScript(benvenutoVisto);
	await registraLeAnimazioni(page);
	await page.goto('/');
	await campo(page).fill('Metti gli orari in alto');
	await campo(page).press('Enter');
	await page.getByRole('button', { name: 'Crea e comincia' }).click();
	const scheda = page.locator('.errore-scheda');
	await expect(scheda).toBeVisible();
	await expect(scheda).toContainText('Hai raggiunto il limite del tuo abbonamento con Claude.');
	await expect(scheda.getByRole('button', { name: 'Continua con un’altra AI' })).toBeFocused(); // b7, b3: il primo comando del recupero (#345)
	await expect(scheda.getByRole('button', { name: 'Riprova la stessa domanda' })).toHaveClass(
		/comando--discreto/
	);
	const p = await partite(page);
	expect(
		p.some((x) => x.classe.includes('errore-scheda') && x.conSpostamento && x.durata === 500),
		'la scheda sale e sfuma in --t-entrata'
	).toBe(true);
});

// Secondo sguardo, b15/N2: «Ferma» faceva salire la conversazione di ~130 px e poi la rimetteva giù: i comandi del turno (copia,
// leggi, rifai) finivano in colonna sotto l'esito finché l'esito saliva (aveva un `transform`), e la conversazione, attaccata in
// fondo, saliva della loro altezza; poi il passo si chiudeva in altezza mentre ciò che nasceva già teneva il suo posto. Si
// guarda ciò che si vede: la posizione del turno a ogni fotogramma, dal clic sul comando fino a dopo l'arrivo dell'esito.
test('«Ferma»: il turno non sale e non ridiscende mentre il passo sfuma e l’esito arriva', async ({
	page
}) => {
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 2500 });
	await page.addInitScript(benvenutoVisto);
	await page.goto('/');
	await invia(page, 'Fammi una pagina per la trattoria', { aspetta: false });
	await page.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(page.getByRole('button', { name: 'Ferma', exact: true })).toBeVisible();
	// c'è già una riga di lavoro (come dopo qualche secondo): il turno ha il suo testo, e quando finisce un esito vero
	await expect(page.locator('#turni')).toContainText('Preparo la pagina del ristorante.', {
		timeout: 15_000
	});
	await page.evaluate(() => {
		const w = window as unknown as { __salti: { top: number; alto: number }[]; __fermati: boolean };
		w.__salti = [];
		w.__fermati = false;
		const lista = document.querySelector('#turni')!;
		const passo = () => {
			const d = lista.querySelector('li.turno .turno__domanda');
			if (d) w.__salti.push({ top: d.getBoundingClientRect().top, alto: lista.scrollHeight });
			if (!w.__fermati) requestAnimationFrame(passo);
		};
		passo();
	});
	await page.getByRole('button', { name: 'Ferma', exact: true }).click();
	await expect(page.locator('#turni .turno__esito')).toContainText('Fermato');
	await page.waitForTimeout(1500); // l'esito sale in 500 ms dopo il passo (300 ms), e i comandi compaiono dopo
	const campioni = await page.evaluate(() => {
		const w = window as unknown as { __salti: { top: number; alto: number }[]; __fermati: boolean };
		w.__fermati = true;
		return w.__salti;
	});
	const prima = campioni[0]!;
	const dopo = campioni.at(-1)!;
	// quanto si è mosso il turno rispetto a dove stava, al massimo, e di quanto è cambiata alla fine la sua posizione
	const massimo = Math.max(...campioni.map((c) => Math.abs(c.top - prima.top)));
	const finale = Math.abs(dopo.top - prima.top);
	expect(
		massimo - finale,
		`il turno sale e ridiscende (si è mosso fino a ${massimo.toFixed(0)} px, alla fine ${finale.toFixed(0)})`
	).toBeLessThanOrEqual(12);
	// la conversazione non cresce per i comandi sotto l'esito: l'altezza che scorre non supera quella finale di più di una riga
	const piuAlta = Math.max(...campioni.map((c) => c.alto));
	expect(piuAlta - dopo.alto, 'l’altezza della conversazione non balza').toBeLessThanOrEqual(24);
});
