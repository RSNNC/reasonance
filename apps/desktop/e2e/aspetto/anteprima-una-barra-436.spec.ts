import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer } from '../personas/computer';
import { campo } from '../personas/percorsi';
import { curriculum, pdf } from '../fixtures/documenti';

// L'anteprima di un documento ha una barra di scorrimento sola (#436, punto 14; `percorso-v1.8.35`, `.lettore__corpo--anteprima`). L'anteprima del Word aveva
// due barre una dentro l'altra: scorreva il documento nella sua cornice e, sotto, scorreva anche il pannello. Ora scorre il riquadro della pagina e il pannello sta
// fermo; dove il pannello è troppo basso per un riquadro utile (sotto l'altezza utile del disegno) il riquadro del PDF e del foglio è alto quanto il suo contenuto e
// scorre il pannello. Il Word sta in una cornice isolata e senza script (`sanifica.ts`): la sua altezza dall'esterno non si sa, e la sua cornice riempie ciò che resta
// del pannello, che non scorre. Si conta chi scorre davvero, a tutte le misure del giudizio (1024×768, 800×600, il telefono girato, il testo al 175% e al 200%).
// Foto in `screenshot-app-test/minori-436/foto/anteprima/`.

const FOTO = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/minori-436/foto/anteprima'
);
const CARTELLA = '/home/persona/documenti/pratiche';
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

const MISURE = [
	{ nome: '1440x900', w: 1440, h: 900, tocco: false, testo: '' },
	{ nome: '1024x768', w: 1024, h: 768, tocco: false, testo: '' },
	{ nome: '800x600', w: 800, h: 600, tocco: false, testo: '' },
	{ nome: '800x600-175', w: 800, h: 600, tocco: false, testo: 'xxlarge' },
	{ nome: '1440x900-200', w: 1440, h: 900, tocco: false, testo: 'double' },
	{ nome: '844x390-tocco', w: 844, h: 390, tocco: true, testo: '' },
	{ nome: '390x844-tocco', w: 390, h: 844, tocco: true, testo: '' },
	{ nome: '390x844-tocco-200', w: 390, h: 844, tocco: true, testo: 'double' },
	{ nome: '360x640-tocco', w: 360, h: 640, tocco: true, testo: '' }
] as const;
const TIPI = ['word', 'pdf', 'foglio'] as const;
type Tipo = (typeof TIPI)[number];
const NOME: Record<Tipo, string> = {
	word: 'lettera.docx',
	pdf: 'verbale.pdf',
	foglio: 'spese.xlsx'
};

async function apri(page: Page, tipo: Tipo, testo: string, tocco: boolean): Promise<void> {
	await page.addInitScript((m) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		if (m) localStorage.setItem('reasonance-font-size', m);
	}, testo);
	// il documento da guardare è il primo dell'elenco: «La cartella» lo apre da sola
	const altri = Object.fromEntries(Object.entries(NOME).filter(([t]) => t !== tipo));
	const file: Record<string, string> = { [NOME[tipo]]: '' };
	for (const n of Object.values(altri)) file[n] = '';
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		apertaDa: { cartella: CARTELLA, file },
		documenti: {
			'lettera.docx': { byte: b64(await curriculum()) },
			// un PDF lungo e un foglio lungo: il contenuto supera sempre il riquadro
			'verbale.pdf': {
				byte: b64(
					pdf({ pagine: 4, testo: (n) => [`Verbale, pagina ${n}`, 'Il tetto, le pulizie.'] })
				)
			},
			'spese.xlsx': {
				tabelle: {
					fogli: [
						{
							nome: '',
							righe: [
								['mese', 'casa', 'spesa'],
								...Array.from({ length: 60 }, (_, i) => [`mese ${i + 1}`, '720', '402'])
							],
							righeTotali: 61,
							colonneTotali: 3
						}
					],
					fogliTotali: 1,
					formuleSenzaRisultato: 0
				}
			}
		}
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
	// al telefono e dove la forma è stretta il risultato è un foglio: la tessera lo apre
	if (await page.locator('[data-tessera-progetto]').isVisible()) {
		if (tocco) await page.locator('[data-tessera-progetto]').tap();
		else await page.locator('[data-tessera-progetto]').click();
	}
	await expect(page.locator('#palco')).toBeVisible();
	await expect(page.locator(`#palco [data-percorso="${NOME[tipo]}"]`)).toHaveAttribute(
		'aria-current',
		'true'
	);
}

/** Chi scorre davvero dentro il risultato: gli elementi con una barra (`overflow` auto o scroll) e più contenuto che spazio. */
function chiScorre(
	page: Page
): Promise<{ pannello: boolean; riquadro: boolean; elenco: string[] }> {
	return page.evaluate(() => {
		const scorre = (el: HTMLElement) =>
			/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1;
		const pannello = document.querySelector<HTMLElement>('#palco .lettore__corpo');
		const riquadro = document.querySelector<HTMLElement>(
			'#palco figure.fuori__anteprima .fuori__pagina'
		);
		const elenco: string[] = [];
		for (const el of document.querySelectorAll<HTMLElement>('#palco *')) {
			if (el.closest('iframe') || !scorre(el)) continue;
			// l'albero dei file e simili sono altre colonne: non sono l'anteprima
			if (el.closest('.albero, [role="tree"], .cartella__albero')) continue;
			elenco.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`);
		}
		return {
			pannello: !!pannello && scorre(pannello),
			riquadro: !!riquadro && scorre(riquadro),
			elenco
		};
	});
}

for (const mis of MISURE)
	test.describe(`anteprima, ${mis.nome}`, () => {
		test.use({
			viewport: { width: mis.w, height: mis.h },
			hasTouch: mis.tocco,
			isMobile: mis.tocco
		});
		for (const tipo of TIPI)
			test(`${tipo}: una cosa sola che scorre`, async ({ page }) => {
				await apri(page, tipo, mis.testo, mis.tocco);
				// il contenuto ha il tempo di disegnarsi (le pagine del PDF si disegnano mentre si guardano)
				await page.waitForTimeout(tipo === 'pdf' ? 1500 : 800);
				if (tipo === 'word')
					await expect(page.locator('#palco figure.fuori__anteprima iframe')).toBeVisible({
						timeout: 20_000
					});
				const m = await chiScorre(page);
				mkdirSync(FOTO, { recursive: true });
				await page.screenshot({ path: resolve(FOTO, `${tipo}-${mis.nome}.png`) });
				if (tipo === 'word') {
					const w = await page.evaluate(() => {
						const f = document.querySelector<HTMLElement>(
							'#palco figure.fuori__anteprima .cornice iframe'
						)!;
						const c = document.querySelector<HTMLElement>(
							'#palco figure.fuori__anteprima .cornice'
						)!;
						return {
							iframe: f.getBoundingClientRect().height,
							misurato: Number(f.dataset.altoDocumento ?? 0),
							cornice: getComputedStyle(c).overflowY
						};
					});
					if (w.cornice === 'visible') {
						// il riquadro non scorre (il pannello è basso): la cornice è alta quanto il documento e scorre il pannello
						expect(w.misurato, 'l’altezza del documento si è misurata').toBeGreaterThan(100);
						expect(
							Math.abs(w.iframe - w.misurato),
							'la cornice è alta quanto il documento'
						).toBeLessThanOrEqual(1);
						expect(m.pannello, 'il pannello scorre per arrivare in fondo al documento').toBe(true);
					} else {
						// il documento scorre nella sua cornice: il pannello sta fermo, e nient'altro scorre
						expect(m.pannello, 'il pannello scorre mentre scorre anche la cornice del Word').toBe(
							false
						);
					}
					expect(
						m.elenco.filter((e) => !/lettore__corpo/.test(e)),
						`altro scorre: ${m.elenco.join(', ')}`
					).toEqual([]);
				} else {
					// una cosa sola: o il riquadro della pagina, o (dove non c'è altezza per un riquadro utile) il pannello
					expect(
						m.elenco.filter((e) => !/lettore__corpo|fuori__pagina/.test(e)),
						'altro scorre oltre al riquadro o al pannello'
					).toEqual([]);
					expect(
						Number(m.pannello) + Number(m.riquadro),
						`scorrono insieme il pannello (${m.pannello}) e il riquadro (${m.riquadro})`
					).toBe(1);
				}
			});
	});
