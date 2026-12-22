import { test, expect, type Page } from '@playwright/test';
import { computer } from '../personas/computer';
import { campo, conversazione } from '../personas/percorsi';

/**
 * Le quattro regole che l'app tiene in `aspetto/aspetto.css` «in attesa del disegno» (revisione estetica del 07/12/2026: a P2, b10,
 * a P14 con b22, d14) non litigano con i fogli di `percorso-v1.8.11`: dopo il porto le regole nuove del disegno (colori forzati,
 * pacchetto voce, comando discreto a capo, nome del file) toccano pezzi vicini, e a parità di peso vince l'ultima scritta.
 * Qui si guarda l'effetto reso di ciascuna, con i fogli nuovi, nelle condizioni in cui le regole nuove cambiano qualcosa: anche
 * con i colori forzati, anche in inglese.
 *
 * `E2E_PORTA=<porta> pnpm exec playwright test aspetto/regole-in-attesa --workers=1`
 */

async function apri(
	page: Page,
	opzioni: { inglese?: boolean; forzati?: boolean; lavoro?: boolean } = {}
) {
	await page.emulateMedia({
		forcedColors: opzioni.forzati ? 'active' : 'none',
		reducedMotion: 'reduce'
	});
	await page.addInitScript((inglese) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('PARAGLIDE_LOCALE', inglese ? 'en' : 'it');
	}, !!opzioni.inglese);
	await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 60 });
	await page.goto('/');
	// il campo della domanda, in qualunque lingua
	await expect(page.locator('form.campo textarea')).toBeVisible({ timeout: 20_000 });
	if (opzioni.lavoro) {
		await campo(page).fill('Fammi una pagina per il mio ristorante');
		await campo(page).press('Enter');
		const cartella = page.getByRole('dialog', {
			name: opzioni.inglese ? /folder/i : 'Come chiamo la cartella?'
		});
		if (await cartella.isVisible().catch(() => false)) await page.keyboard.press('Enter');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
		await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	}
}

const stile = (page: Page, selettore: string, proprieta: string[]) =>
	page
		.locator(selettore)
		.first()
		.evaluate((el, ps) => {
			const cs = getComputedStyle(el);
			return Object.fromEntries(ps.map((p) => [p, cs.getPropertyValue(p)]));
		}, proprieta);

test.describe('a P2: il comando discreto spento non ha il bordo', () => {
	for (const forzati of [false, true])
		test(`${forzati ? 'con i colori forzati' : 'di serie'}: spento è senza bordo, acceso o premuto no`, async ({
			page
		}) => {
			await apri(page, { forzati });
			// un comando discreto spento (come «Impostazioni» nel benvenuto): senza bordo, anche con le regole nuove del disegno
			const r = await page.evaluate(() => {
				const f = (spento: boolean, premuto = false) => {
					const b = document.createElement('button');
					b.type = 'button';
					b.className = 'comando comando--discreto';
					b.textContent = 'Prova';
					b.disabled = spento;
					if (premuto) b.setAttribute('aria-pressed', 'true');
					document.body.append(b);
					const cs = getComputedStyle(b);
					const o = {
						variabile: cs.getPropertyValue('--comando-bordo').trim(),
						colore: cs.borderTopColor,
						spessore: cs.borderTopWidth
					};
					b.remove();
					return o;
				};
				return { spento: f(true), normale: f(false), premuto: f(false, true) };
			});
			if (!forzati) {
				expect(r.spento.variabile, 'il bordo del discreto spento è trasparente').toBe(
					'transparent'
				);
				// spento e normale hanno lo stesso bordo (nessuno): il comando spento non si vede più di uno acceso
				expect(r.spento.colore).toBe(r.normale.colore);
			} else {
				// coi colori forzati il sistema rende visibili tutti i bordi (anche i trasparenti) e dà ai comandi spenti il suo colore:
				// la regola dell'app non c'entra; resta che il comando premuto ha il colore d'evidenza (la regola nuova del disegno)
				expect(r.premuto.colore, 'il premuto ha il suo colore, non quello dello spento').not.toBe(
					r.spento.colore
				);
				expect(r.premuto.colore).not.toBe(r.normale.colore);
			}
		});
});

test.describe('b10: i margini di 20 px nella forma stretta', () => {
	for (const v of [
		{ width: 390, height: 844, nome: '390×844' },
		{ width: 700, height: 800, nome: '700×800' }
	]) {
		test(`${v.nome}: i progetti della casa partono a 20 px, come la testata`, async ({ page }) => {
			await page.setViewportSize(v);
			await apri(page);
			const progetti = await stile(page, '.casa__progetti', ['padding-left', 'padding-right']);
			expect(progetti['padding-left']).toBe('20px');
			expect(progetti['padding-right']).toBe('20px');
		});

		test(`${v.nome}: la linea parte a 20 px, come la testata e la conversazione`, async ({
			page
		}) => {
			await page.setViewportSize(v);
			await apri(page, { lavoro: true });
			const linea = await stile(page, '.linea', ['padding-left', 'padding-right']);
			const testata = await stile(page, '.conversazione__testa', ['padding-left']);
			expect(linea['padding-left'], 'la linea').toBe('20px');
			expect(linea['padding-right']).toBe('20px');
			expect(linea['padding-left'], 'come la testata').toBe(testata['padding-left']);
		});
	}
});

test.describe('a P14 e b22: il nome del progetto non alza la riga', () => {
	test('un nome di progetto lungo sta in due righe con i puntini (anche con i colori forzati, che toccano la figurina)', async ({
		page
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await apri(page, { forzati: true });
		const r = await page.evaluate(() => {
			const t = document.createElement('button');
			t.className = 'tessera';
			t.innerHTML =
				'<span class="tessera__figura" aria-hidden="true"></span><b>archivio-storico-dell-associazione-culturale-amici-della-bicicletta-di-quartiere</b>';
			document.querySelector('.casa__progetti')!.append(t);
			const b = t.querySelector('b')!;
			const cs = getComputedStyle(b);
			const riga = parseFloat(cs.lineHeight);
			const o = {
				display: cs.display,
				clamp: cs.getPropertyValue('-webkit-line-clamp'),
				righe: Math.round(b.getBoundingClientRect().height / riga),
				figuraBordo: parseFloat(
					getComputedStyle(t.querySelector('.tessera__figura')!).borderTopWidth
				)
			};
			t.remove();
			return o;
		});
		expect(r.clamp, 'il nome si taglia a due righe').toBe('2');
		expect(r.righe).toBeLessThanOrEqual(2);
		// la regola nuova dei colori forzati (bordo alla figurina) c'è, e non ha toccato il nome
		expect(r.figuraBordo).toBeGreaterThanOrEqual(1);
	});

	test('390×844: il nome del progetto prende lo spazio che resta nella testata e «La pagina» resta sulla sua riga', async ({
		page
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await apri(page, { lavoro: true });
		const h1 = await stile(page, '.conversazione__progetto h1', [
			'flex-grow',
			'flex-shrink',
			'flex-basis',
			'min-width'
		]);
		expect(h1['flex-grow']).toBe('1');
		expect(h1['flex-shrink']).toBe('1');
		expect(['0px', '0%']).toContain(h1['flex-basis']);
		const nome = await stile(page, '.testata__progetto', ['max-width', 'text-align']);
		// #441 (punto 4, `percorso-v1.8.37`): il bottone del nome non ha più `max-width: 100%`: col margine negativo del foglio per la freccia toglieva 8 px
		// alla riga e mandava la freccia a capo da sola (360×640 al 200%). Il bottone è un blocco in `h1`, che ha già `min-width: 0` e il suo spazio: non esce
		expect(nome['max-width']).toBe('none');
		expect(nome['text-align']).toMatch(/^(start|left)$/);
		// il bottone ha un margine negativo (la sua zona di tocco): oltre quello non esce dal suo h1
		const sulla = await page.evaluate(() => {
			const el = document.querySelector<HTMLElement>('.testata__progetto')!;
			const bottone = el.getBoundingClientRect();
			const h1 = document.querySelector('.conversazione__progetto h1')!.getBoundingClientRect();
			const cs = getComputedStyle(el);
			const fuori = Math.max(0, -parseFloat(cs.marginRight) || 0, -parseFloat(cs.marginLeft) || 0);
			return {
				dentro: bottone.right <= h1.right + fuori + 0.5 && bottone.left >= h1.left - fuori - 0.5
			};
		});
		expect(sulla.dentro, 'il bottone del nome non esce dal suo h1').toBe(true);
	});
});

test.describe("d14: in inglese le righe delle Impostazioni mettono il comando dove lo mette l'italiano", () => {
	// riga per riga, in Aspetto e in Voce: il comando sta sulla riga del nome o sotto come nella lingua di base. Prima di d14
	// «Text size» e «When you dictate» andavano sotto; dopo la prima correzione «Contrast» e «Motion» salivano a destra con la
	// nota schiacciata su tre righe (secondo sguardo, d N1)
	const posti = async (page: Page, inglese: boolean) => {
		await apri(page, { inglese });
		const sezioni = inglese
			? ['Appearance', 'Voice and read aloud']
			: ['Aspetto', 'Voce e lettura'];
		await page
			.getByRole('banner')
			.getByRole('button', { name: inglese ? 'Settings' : 'Impostazioni' })
			.click();
		const finestra = page.getByRole('dialog', { name: inglese ? 'Settings' : 'Impostazioni' });
		await expect(finestra).toBeVisible();
		const tutte: { stessaRiga: boolean; base: string }[] = [];
		for (const sezione of sezioni) {
			await finestra.getByRole('navigation').getByRole('button', { name: sezione }).click();
			await page.waitForTimeout(100);
			tutte.push(
				...(await page.evaluate(() =>
					[...document.querySelectorAll<HTMLElement>('.imp-riga:not(.imp-riga--pacchetto)')]
						.map((r) => {
							const nome = r.querySelector<HTMLElement>(':scope > .imp-riga__nome');
							const com = r.querySelector<HTMLElement>(':scope > .imp-riga__comandi');
							if (!nome || !com) return null;
							return {
								stessaRiga: com.getBoundingClientRect().top < nome.getBoundingClientRect().bottom,
								base: getComputedStyle(nome).flexBasis
							};
						})
						.filter((x): x is { stessaRiga: boolean; base: string } => !!x)
				))
			);
		}
		return tutte;
	};

	test('a 1440 ogni riga in inglese tiene il comando dove lo tiene in italiano; il pacchetto voce ha la sua larghezza', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		const it = await posti(page, false);
		const en = await posti(page, true);
		expect(en.length).toBe(it.length);
		expect(it.length).toBeGreaterThan(4);
		expect(
			en.map((r) => r.stessaRiga),
			'in inglese il comando sta sulla riga del nome o sotto come in italiano'
		).toEqual(it.map((r) => r.stessaRiga));
		const pacchetto = await page.evaluate(() => {
			const riga = document.querySelector<HTMLElement>('.imp-riga--pacchetto')!;
			const nome = riga.querySelector<HTMLElement>(':scope > .imp-riga__nome')!;
			const blocco = riga.querySelector<HTMLElement>('.pacchetto')!;
			return {
				base: getComputedStyle(nome).flexBasis,
				largo: Math.round(blocco.getBoundingClientRect().width),
				ventotto: Math.round(28 * parseFloat(getComputedStyle(document.documentElement).fontSize)),
				sotto: blocco.getBoundingClientRect().top >= nome.getBoundingClientRect().bottom - 1
			};
		});
		expect(pacchetto.base, 'il pacchetto tiene il nome su una riga sola, come il disegno').toBe(
			'100%'
		);
		expect(pacchetto.largo, 'e la sua larghezza (28 rem)').toBe(pacchetto.ventotto);
		expect(pacchetto.sotto, 'il blocco sta sotto il nome').toBe(true);
	});
});
