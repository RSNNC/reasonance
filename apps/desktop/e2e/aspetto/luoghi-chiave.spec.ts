import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer, type ChiaviFinte, type Computer } from '../personas/computer';
import { controllaIlDisegno } from './controlli-skill';

/**
 * I luoghi della chiave che l'AI chiede (#398, `percorso-v1.8.49`): la carta col pozzetto, la chiave scritta (nascosta e mostrata), «c'è già», `.env` già in Git, l'errore di
 * scrittura, e le righe che restano (salvata, «Non ora», «Ferma», i minuti). Con il computer finto, alle quattro misure del percorso e nei due temi, al testo al 200% (anche a
 * 320×568, dove la carta non ci sta), con più contrasto e con i colori forzati. In ogni stato: niente scorrimento di lato, nessun pezzo della carta fuori dallo schermo, il campo
 * della chiave (dove sta il fuoco) in vista e non coperto dal campo della chat né dalla linea (I1 del secondo giudizio), i comandi sono bersagli da toccare dove si tocca; a
 * 1440×900 di giorno anche axe; i controlli della skill. Le foto in `screenshot-app-test/chiavi-398/luoghi/`.
 *
 * `pnpm exec playwright test aspetto/luoghi-chiave --workers=2 --project=chromium`.
 */

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/chiavi-398/luoghi');
const MISURE = [
	{ nome: '1440x900', width: 1440, height: 900 },
	{ nome: '800x600', width: 800, height: 600 },
	{ nome: '1366x640', width: 1366, height: 640 },
	{ nome: '390x844', width: 390, height: 844 }
] as const;
const TEMI = ['giorno', 'notte'] as const;
type Misura = { nome: string; width: number; height: number };
type Tema = (typeof TEMI)[number];
type Modo = 'normale' | 'testo-200' | 'contrasto' | 'colori-forzati';

const CHIAVE = 'sk_test_finta_398_AbCdEf0123456789';
const PROVA = 'PROVA-CHIAVE: fai pagare la riparazione con la carta';

async function apri(
	page: Page,
	tema: Tema,
	m: Misura,
	chiavi: ChiaviFinte = {},
	modo: Modo = 'normale'
): Promise<string[]> {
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
	const c: Computer = {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		chiavi
	};
	await computer(page, c);
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.goto('/');
	await page.evaluate((t) => document.documentElement.setAttribute('data-tema', t), tema);
	return errori;
}
const campoChat = (page: Page) =>
	page.getByRole('textbox', { name: /^La tua (domanda|risposta ad? .+)$/ });
const carta = (page: Page) => page.locator('#turni .chiave:not(.chiave--via)');
const campoChiave = (page: Page) => carta(page).getByLabel('La chiave STRIPE_SECRET_KEY');
const riga = (page: Page) => page.locator('#turni .chiave-riga');

async function chiedi(page: Page): Promise<void> {
	await campoChat(page).fill(PROVA);
	await campoChat(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	if (
		await cartella
			.waitFor({ state: 'visible', timeout: 1500 })
			.then(() => true)
			.catch(() => false)
	)
		await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(carta(page)).toBeVisible({ timeout: 15_000 });
}

/** Ciò che vale in ogni luogo. `conCarta`: la carta è aperta, e il campo della chiave deve essere in vista e non coperto (I1). */
async function controlla(
	page: Page,
	stato: string,
	tema: Tema,
	m: Misura,
	errori: string[],
	{ conCarta = true, nome = '' } = {}
) {
	await page.waitForTimeout(900); // le cose salgono e sfumano: si misura dove si fermano
	const misure = await page.evaluate((conCarta) => {
		const el = document.documentElement;
		const tocca = matchMedia('(pointer: coarse)').matches;
		const fuori = [...document.querySelectorAll('.chiave *, .chiave-riga *')]
			.filter((x) => {
				const r = x.getBoundingClientRect();
				return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1);
			})
			.map((x) => x.textContent?.trim().slice(0, 30) ?? '');
		const piccoli = tocca
			? [...document.querySelectorAll('.chiave button')]
					.filter((b) => {
						const r = b.getBoundingClientRect();
						return r.width > 0 && (r.height < 43 || r.width < 43);
					})
					.map(
						(b) =>
							`${b.textContent?.trim() || b.getAttribute('aria-label')} ${Math.round(b.getBoundingClientRect().width)}×${Math.round(b.getBoundingClientRect().height)}`
					)
			: [];
		// I1: il campo della chiave sta in vista e non è coperto dal campo della chat né dalla linea
		let coperto = '';
		if (conCarta) {
			const k = document.querySelector('.chiave:not(.chiave--via) input')?.getBoundingClientRect();
			if (!k) coperto = 'nessun campo';
			else {
				const sopra = [
					document.querySelector('.conversazione__campo'),
					document.querySelector('section.linea')
				]
					.filter((x): x is Element => !!x && (x as HTMLElement).offsetParent !== null)
					.map((x) => x.getBoundingClientRect());
				const lista = document.querySelector('#turni')?.getBoundingClientRect();
				const colonna = getComputedStyle(document.querySelector('#turni')!).overflowY === 'visible';
				const alto = colonna ? 0 : (lista?.top ?? 0);
				if (k.top < alto - 1 || k.bottom > innerHeight + 1)
					coperto = `fuori dalla lista (campo ${Math.round(k.top)}-${Math.round(k.bottom)}, lista da ${Math.round(alto)}, schermo ${innerHeight})`;
				for (const r of sopra)
					if (k.bottom > r.top + 1 && k.top < r.bottom - 1)
						coperto = 'sotto il campo della chat o la linea';
			}
		}
		// n7: a carta aperta l'invito del campo della chat («Chiave solo nel riquadro sopra») sta in due righe al più, anche al 200% a 320×568 e 390×844 (con le parole di prima erano quattro).
		// In una riga non ci sta: 398 px di testo in 210-280 px di campo al 200%, 213 px in 190 px a 800×600
		let invito = '';
		const ta = document.querySelector<HTMLTextAreaElement>('#domanda');
		if (conCarta && ta) {
			const cs = getComputedStyle(ta);
			const prova = document.createElement('span');
			prova.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font}`;
			prova.textContent = ta.placeholder;
			document.body.append(prova);
			const larghezza = prova.getBoundingClientRect().width;
			prova.remove();
			const utile = ta.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
			if (larghezza > 2 * utile + 1)
				invito = `su più righe: ${Math.round(larghezza)} px in ${Math.round(utile)}`;
		}
		return { sfora: el.scrollWidth > el.clientWidth, fuori, piccoli, coperto, invito };
	}, conCarta);
	expect(misure, `${stato} a ${m.nome} (${tema}) ${nome}`).toEqual({
		sfora: false,
		fuori: [],
		piccoli: [],
		coperto: '',
		invito: ''
	});
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({
		path: resolve(FOTO, `${stato}${nome ? `-${nome}` : ''}-${tema}-${m.nome}.png`)
	});
	if (tema === 'giorno' && m.nome === '1440x900' && !nome) await expectNoPageA11yViolations(page);
	await controllaIlDisegno(page, `chiave-${stato}${nome ? `-${nome}` : ''}`, tema, m.nome);
	expect(errori, 'errori della pagina').toEqual([]);
}

for (const tema of TEMI)
	for (const m of MISURE) {
		test(`i luoghi della chiave: la carta, scritta, mostrata, «c'è già» (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(90_000);
			const errori = await apri(page, tema, m, { esiste: true });
			await chiedi(page);
			await controlla(page, 'carta', tema, m, errori);
			await campoChiave(page).fill(CHIAVE);
			await controlla(page, 'scritta', tema, m, errori);
			await carta(page).getByRole('button', { name: 'Mostra la chiave' }).click();
			await controlla(page, 'mostrata', tema, m, errori);
			await carta(page).getByRole('button', { name: 'Salva' }).click();
			await expect(riga(page)).toHaveText('STRIPE_SECRET_KEY sostituita in .env');
			await controlla(page, 'sostituita', tema, m, errori, { conCarta: false });
		});

		test(`i luoghi della chiave: .env già in Git e l'errore di scrittura (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(90_000);
			const errori = await apri(page, tema, m, { tracciato: true, erroreAllaPrima: true });
			await chiedi(page);
			await campoChiave(page).fill(CHIAVE);
			await controlla(page, 'tracciato', tema, m, errori);
			await carta(page).getByRole('button', { name: 'Salva lo stesso' }).click();
			await expect(carta(page).getByRole('alert')).toContainText(
				'Non sono riuscito a salvare la chiave'
			);
			await controlla(page, 'errore', tema, m, errori);
			await carta(page).getByRole('button', { name: 'Riprova' }).click();
			await expect(riga(page)).toContainText('salvata in .env');
			await controlla(page, 'tracciato-salvata', tema, m, errori, { conCarta: false });
		});

		test(`i luoghi della chiave: le righe che restano, «Non ora», «Ferma», i minuti (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			// «Non ora»
			let errori = await apri(page, tema, m);
			await chiedi(page);
			await carta(page).getByRole('button', { name: 'Non ora' }).click();
			await expect(riga(page)).toContainText('Non hai dato');
			await controlla(page, 'non-ora', tema, m, errori, { conCarta: false });
			// «Ferma» con la carta aperta
			await page.reload();
			errori = [];
			await chiedi(page);
			await page.getByRole('button', { name: 'Ferma' }).click();
			await expect(riga(page).last()).toContainText('non salvata');
			await controlla(page, 'ferma', tema, m, errori, { conCarta: false });
		});
	}

// le scelte che cambiano tutto: il testo al 200% (anche dove la carta non ci sta), più contrasto, i colori forzati
const PICCOLI: Misura[] = [
	{ nome: '320x568', width: 320, height: 568 },
	{ nome: '360x740', width: 360, height: 740 },
	{ nome: '1024x768', width: 1024, height: 768 }
];
const MODI: { modo: Modo; misure: Misura[] }[] = [
	{
		modo: 'testo-200',
		misure: [MISURE[0], MISURE[1], MISURE[3], ...PICCOLI]
	},
	{ modo: 'contrasto', misure: [MISURE[0], MISURE[3]] },
	{ modo: 'colori-forzati', misure: [MISURE[0], MISURE[3]] }
];
for (const { modo, misure } of MODI)
	for (const m of misure)
		test(`i luoghi della chiave con ${modo}: la carta e .env già in Git (${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(90_000);
			const errori = await apri(page, 'giorno', m, { tracciato: true }, modo);
			await chiedi(page);
			await controlla(page, 'carta', 'giorno', m, errori, { nome: modo });
			await campoChiave(page).fill(CHIAVE);
			await controlla(page, 'scritta', 'giorno', m, errori, { nome: modo });
		});
