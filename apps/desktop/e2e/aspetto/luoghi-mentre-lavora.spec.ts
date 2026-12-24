import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer, type Computer } from '../personas/computer';
import { controllaIlDisegno } from './controlli-skill';

/**
 * I luoghi di «scrivere mentre l'AI lavora» (#396, `percorso-v1.8.47`): il campo aperto con «Ferma» e «Invia», un messaggio in attesa, tre in attesa, l'AI che li ha
 * presi, «Ferma» che li rimette nel campo, la CLI di un messaggio per volta, gli allegati. Con il computer finto (Claude Code com'è, Antigravity), alle quattro
 * misure del percorso e nei due temi, e al testo al 200%, con più contrasto e con i colori forzati. In ogni stato: niente scorrimento di lato, nessun pezzo del messaggio
 * o dei suoi comandi fuori dallo schermo, i comandi sono bersagli da toccare dove si tocca, il campo e i comandi del messaggio stanno dentro la finestra; a 1440×900
 * di giorno anche axe; i controlli della skill. Le foto in `screenshot-app-test/mentre-lavora-396/luoghi/`.
 *
 * `pnpm exec playwright test aspetto/luoghi-mentre-lavora --workers=2 --project=chromium`.
 */

const FOTO = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/mentre-lavora-396/luoghi'
);
const MISURE = [
	{ nome: '1440x900', width: 1440, height: 900 },
	{ nome: '800x600', width: 800, height: 600 },
	{ nome: '1366x640', width: 1366, height: 640 },
	{ nome: '390x844', width: 390, height: 844 }
] as const;
const TEMI = ['giorno', 'notte'] as const;
type Misura = (typeof MISURE)[number];
type Tema = (typeof TEMI)[number];

// una riga ogni 2,2 s: il primo passo (la scrittura di index.html) finisce a 8,8 s, e fino ad allora ciò che si scrive aspetta
const CLAUDE: Computer = { cli: { claude: { installata: true, collegata: true } }, ritmo: 2200 };
const ANTIGRAVITY: Computer = {
	cli: {
		antigravity: { installata: true, collegata: true },
		claude: { installata: false, collegata: false }
	},
	ritmo: 1500
};
const T1 = 'Già che ci sei, metti anche il numero di telefono in alto.';
const T2 = 'E scrivi «chiuso ad agosto» sotto gli orari.';
const T3 = 'Il prezzo della foratura ora è 9 €.';

type Modo = 'normale' | 'testo-200' | 'contrasto' | 'colori-forzati';

async function apri(
	page: Page,
	tema: Tema,
	m: Misura,
	computerFinto: Computer = CLAUDE,
	modo: Modo = 'normale'
) {
	const errori: string[] = [];
	page.on('pageerror', (e) => errori.push(e.message));
	await page.addInitScript(
		(v) => {
			localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-theme', v.tema);
			if (v.modo === 'testo-200') localStorage.setItem('reasonance-font-size', 'double');
			if (v.modo === 'contrasto') localStorage.setItem('reasonance-contrast', 'more');
		},
		{ tema: tema === 'notte' ? 'dark' : 'light', modo }
	);
	if (modo === 'colori-forzati') await page.emulateMedia({ forcedColors: 'active' });
	await computer(page, computerFinto);
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.goto('/');
	await page.evaluate((t) => document.documentElement.setAttribute('data-tema', t), tema);
	return errori;
}
const campo = (page: Page) =>
	page.getByRole('textbox', { name: /^La tua (domanda|risposta ad? .+)$/ });
const log = (page: Page) => page.getByRole('list', { name: 'La conversazione' });
async function manda(page: Page, testo: string, primo = false) {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	if (!primo) return;
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella
			.waitFor({ state: 'visible', timeout: 1500 })
			.then(() => true)
			.catch(() => false)
	)
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
}
const inAttesa = (page: Page) => page.locator('#turni .attesa:not(.attesa--presa)');
const presi = (page: Page) => page.locator('#turni .attesa--presa');

/** Ciò che vale in ogni luogo. */
async function controlla(
	page: Page,
	stato: string,
	tema: Tema,
	m: Misura,
	errori: string[],
	nome = ''
) {
	await page.waitForTimeout(700); // le cose salgono e sfumano: si misura dove si fermano
	const misure = await page.evaluate(() => {
		const el = document.documentElement;
		const tocca = matchMedia('(pointer: coarse)').matches;
		const fuori = [...document.querySelectorAll('.attesa *, .campo__riga *, .campo__avviso')]
			.filter((x) => {
				const r = x.getBoundingClientRect();
				return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1);
			})
			.map((x) => x.textContent?.trim().slice(0, 30) ?? '');
		// i comandi del messaggio in attesa e «Ferma»: bersagli da toccare (44 px) dove si tocca
		const piccoli = tocca
			? [
					...document.querySelectorAll(
						'.attesa__comandi button, .campo__ferma, .campo__riga button'
					)
				]
					.filter((b) => {
						const r = b.getBoundingClientRect();
						return r.width > 0 && (r.height < 43 || r.width < 43);
					})
					.map(
						(b) =>
							`${b.textContent?.trim() || b.getAttribute('aria-label')} ${Math.round(b.getBoundingClientRect().width)}×${Math.round(b.getBoundingClientRect().height)}`
					)
			: [];
		return { sfora: el.scrollWidth > el.clientWidth, fuori, piccoli };
	});
	expect(misure, `${stato} a ${m.nome} (${tema}) ${nome}`).toEqual({
		sfora: false,
		fuori: [],
		piccoli: []
	});
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({
		path: resolve(FOTO, `${stato}${nome ? `-${nome}` : ''}-${tema}-${m.nome}.png`)
	});
	if (tema === 'giorno' && m.nome === '1440x900' && !nome) await expectNoPageA11yViolations(page);
	await controllaIlDisegno(page, `${stato}${nome ? `-${nome}` : ''}`, tema, m.nome);
	expect(errori, 'errori della pagina').toEqual([]);
}

for (const tema of TEMI)
	for (const m of MISURE) {
		test(`i luoghi di «scrivere mentre l'AI lavora»: il campo aperto, uno, tre in attesa e la presa (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(90_000);
			const errori = await apri(page, tema, m);
			await manda(page, 'Fammi una pagina per il mio ristorante', true);
			await expect(
				page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true })
			).toBeVisible({ timeout: 15_000 });
			// il campo aperto: si è scritto qualcosa, «Invia» è acceso, «Ferma» c'è
			await campo(page).fill(T1);
			await controlla(page, 'mentre-lavora-campo', tema, m, errori);
			await campo(page).press('Enter');
			await expect(inAttesa(page)).toHaveCount(1);
			await controlla(page, 'mentre-lavora-attesa', tema, m, errori);
			await manda(page, T2);
			await manda(page, T3);
			await expect(inAttesa(page)).toHaveCount(3);
			await controlla(page, 'mentre-lavora-tre', tema, m, errori);
			// al passo dopo l'AI li legge: salgono nel turno, e il passo continua
			await expect(presi(page)).toHaveCount(3, { timeout: 20_000 });
			await controlla(page, 'mentre-lavora-presi', tema, m, errori);
			await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 30_000 });
			await controlla(page, 'mentre-lavora-fatto', tema, m, errori);
		});

		test(`i luoghi di «scrivere mentre l'AI lavora»: «Ferma» con due messaggi in attesa, e gli allegati (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(90_000);
			const errori = await apri(page, tema, m);
			await manda(page, 'Fammi una pagina per il mio ristorante', true);
			await expect(
				page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true })
			).toBeVisible({ timeout: 15_000 });
			// un allegato: l'immagine di prova, dalla graffetta
			await page
				.locator('input[type="file"]')
				.setInputFiles(resolve(import.meta.dirname, '../fixtures/paesaggio.png'));
			await manda(page, 'Metti il numero accanto al titolo, come in questa foto.');
			await manda(page, T2);
			await expect(inAttesa(page)).toHaveCount(2);
			await expect(inAttesa(page).first().locator('.attesa__allegati .allegato')).toHaveCount(1);
			await controlla(page, 'mentre-lavora-attesa-allegati', tema, m, errori);
			await page
				.locator('.campo__riga')
				.getByRole('button', { name: 'Ferma', exact: true })
				.click();
			await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
			await expect(page.locator('.campo__avviso[data-ritorno]')).toBeVisible();
			await controlla(page, 'mentre-lavora-ferma', tema, m, errori);
		});

		test(`i luoghi di «scrivere mentre l'AI lavora»: la CLI di un messaggio per volta aspetta la fine (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(90_000);
			const errori = await apri(page, tema, m, ANTIGRAVITY);
			await manda(page, 'Fammi una pagina per il mio ristorante', true);
			await expect(
				page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true })
			).toBeVisible({ timeout: 15_000 });
			await manda(page, T1);
			await expect(page.locator('#turni > li.attesa--fila')).toHaveCount(1);
			await controlla(page, 'mentre-lavora-fila', tema, m, errori);
		});
	}

// le scelte che cambiano tutto: il testo al 200%, più contrasto, i colori forzati
const MODI: { modo: Modo; misure: Misura['nome'][] }[] = [
	{ modo: 'testo-200', misure: ['1440x900', '390x844'] },
	{ modo: 'contrasto', misure: ['1440x900', '390x844'] },
	{ modo: 'colori-forzati', misure: ['1440x900', '390x844'] }
];
for (const { modo, misure } of MODI)
	for (const nome of misure) {
		const m = MISURE.find((x) => x.nome === nome)!;
		test(`i luoghi di «scrivere mentre l'AI lavora» con ${modo}: tre in attesa (${nome})`, async ({
			page
		}) => {
			test.setTimeout(90_000);
			const errori = await apri(page, 'giorno', m, CLAUDE, modo);
			await manda(page, 'Fammi una pagina per il mio ristorante', true);
			await expect(
				page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true })
			).toBeVisible({ timeout: 15_000 });
			await manda(page, T1);
			await manda(page, T2);
			await manda(page, T3);
			await expect(inAttesa(page)).toHaveCount(3);
			await controlla(page, 'mentre-lavora-tre', 'giorno', m, errori, modo);
		});
	}
