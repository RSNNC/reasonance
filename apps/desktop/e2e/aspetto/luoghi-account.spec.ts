import { test, expect, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer, type Computer } from '../personas/computer';
import { controllaIlDisegno } from './controlli-skill';

/**
 * I luoghi degli account (#373, D27; `percorso-v1.8.7`): più account della stessa AI. Con il computer finto, alle quattro
 * misure del percorso e nei due temi: le Impostazioni con tre account, le due conferme (il nome già usato, rimuovi),
 * Collega sull'account nuovo e la sua fine, «Aggiungi un account» che non riesce, il menu «Chi lavora con te» con una riga
 * per account (in una chat nuova e in una cominciata), la frase della testata con l'account, il limite e l'accesso perso
 * che lo nominano, la chat il cui account non c'è più. In ogni stato niente scorrimento di lato; a 1440×900 di giorno anche
 * axe. Le foto in `screenshot-app-test/luoghi/`, e accanto a quelle del percorso in `screenshot-app-test/fianco-a-fianco/`
 * se la pagina viva risponde (`E2E_PERCORSO`, di serie `http://127.0.0.1:4310/percorso/index.html`).
 *
 * `pnpm exec playwright test aspetto/luoghi-account --workers=1 --project=chromium`.
 */

const RADICE = resolve(import.meta.dirname, '../../../../screenshot-app-test');
const LUOGHI = resolve(RADICE, 'luoghi');
const FIANCO = resolve(RADICE, 'fianco-a-fianco');
const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4310/percorso/index.html';
const VERSIONE = (
	JSON.parse(
		readFileSync(resolve(import.meta.dirname, '../../src/lib/aspetto/ORIGINE.json'), 'utf8')
	) as { versione: string }
).versione;

const MISURE = [
	{ nome: '1440x900', width: 1440, height: 900 },
	{ nome: '800x600', width: 800, height: 600 },
	{ nome: '1366x640', width: 1366, height: 640 },
	{ nome: '390x844', width: 390, height: 844 }
] as const;
const TEMI = ['giorno', 'notte'] as const;
type Misura = (typeof MISURE)[number];
type Tema = (typeof TEMI)[number];

/** Gli stati di questo passo: il nome della foto e l'indirizzo dello stesso stato nel percorso. */
const STATI = {
	'imp-ai-account': '#imp-ai-account',
	'imp-account-nome-errore': '#imp-account-nome-errore',
	'imp-account-rimuovi': '#imp-account-rimuovi',
	'imp-account-collega': '#imp-account-collega',
	'imp-account-collega-fatto': '#imp-account-collega-fatto',
	'imp-account-errore': '#imp-account-errore',
	'imp-account-nome-non-riesce': '#imp-account-nome-non-riesce',
	'imp-account-rimuovi-non-riesce': '#imp-account-rimuovi-non-riesce',
	'imp-account-collega-doppio': '#imp-account-collega-doppio',
	'imp-account-ricollega': '#imp-account-ricollega',
	'imp-account-ricollega-doppio': '#imp-account-ricollega-doppio',
	'imp-account-ricollega-lavoro-doppio': '#imp-account-ricollega-lavoro-doppio',
	'imp-account-ricollega-diverso': '#imp-account-ricollega-diverso',
	'imp-account-ricollega-base-doppio': '#imp-account-ricollega-base-doppio',
	'imp-account-ricollega-base-diverso': '#imp-account-ricollega-base-diverso',
	'imp-account-ricollega-controllo-lento': '#imp-account-ricollega-controllo-lento',
	'imp-account-non-in-uso': '#imp-account-non-in-uso',
	'imp-account-non-in-uso-diverso': '#imp-account-non-in-uso-diverso',
	'imp-account-base-non-in-uso': '#imp-account-base-non-in-uso',
	'chi-lavora-account': '#chi-lavora-account',
	'casa-chi-account': '#casa-chi-account',
	'account-chat': '#account-chat',
	'account-accesso-perso': '#account-accesso-perso',
	'account-limite': '#account-limite',
	'account-rimossa': '#account-rimossa'
} as const;
type Stato = keyof typeof STATI;

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ mode: 'serial' });

let conPercorso = false;
test.beforeAll(async ({ request }) => {
	mkdirSync(LUOGHI, { recursive: true });
	mkdirSync(FIANCO, { recursive: true });
	conPercorso = await request
		.get(PERCORSO, { timeout: 2000 })
		.then((r) => r.ok())
		.catch(() => false);
});

const nomeFoto = (stato: Stato, tema: Tema, m: Misura) => `${stato}-${tema}-${m.nome}.png`;

/** Le cose che ogni stato deve reggere, e la sua foto (come in `luoghi-passo-4.spec.ts`). */
async function guarda(page: Page, stato: Stato, tema: Tema, m: Misura): Promise<void> {
	await page.evaluate(async () => {
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const inCorsa = document
				.getAnimations()
				.filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
			if (!inCorsa.length) return;
			await Promise.race([
				Promise.all(inCorsa.map((a) => a.finished.catch(() => undefined))),
				new Promise((r) => setTimeout(r, 1000))
			]);
		}
	});
	await page.waitForTimeout(100);
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, `${stato} a ${m.nome}: scorre di lato`).toBe(false);
	if (tema === 'giorno' && m.nome === '1440x900') await expectNoPageA11yViolations(page);
	await controllaIlDisegno(page, stato, tema, m.nome);
	await page.screenshot({ path: resolve(LUOGHI, nomeFoto(stato, tema, m)) });
}

/** Il comando si raggiunge: scorrendo la lista della conversazione sta in vista e nessun altro lo copre (il campo, la linea). */
async function raggiungibile(page: Page, pulsante: Locator, dove: string): Promise<void> {
	await pulsante.scrollIntoViewIfNeeded();
	await page.waitForTimeout(150);
	const libero = await pulsante.evaluate((el) => {
		const r = el.getBoundingClientRect();
		const sopra = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return !!sopra && (el === sopra || el.contains(sopra));
	});
	expect(libero, `${dove}: il comando è coperto`).toBe(true);
}

const LAVORO = 'p-2f9a1c00';
const SENZA = 'p-8d03be00';
/** Claude con tre account (quello di sempre, uno collegato, uno senza accesso) e Codex: il computer del percorso. */
const TRE: Partial<Computer> = {
	cli: {
		claude: { installata: true, collegata: true },
		codex: { installata: true, collegata: true }
	},
	account: {
		claude: {
			base: { email: 'marta@casa.it', piano: 'pro' },
			aggiunti: [
				{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' },
				{ id: SENZA, collegato: false }
			],
			dopoCollegamento: { email: 'studio@rossi.it', piano: 'pro' }
		}
	}
};

async function apri(page: Page, tema: Tema, m: Misura, opz: Partial<Computer> = {}) {
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.addInitScript((t) => {
		localStorage.setItem('reasonance.benvenuto', 'si');
		localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
	}, tema);
	await computer(page, { cli: {}, ...TRE, ritmo: 400, ...opz });
	await page.goto('/');
	await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
		timeout: 20_000
	});
}

const campo = (page: Page) => page.getByRole('textbox', { name: 'La tua domanda' });
const sceltaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const conversazione = (page: Page) => page.getByRole('list', { name: 'La conversazione' });
const contiDi = (page: Page) =>
	page
		.getByRole('dialog', { name: 'Impostazioni' })
		.getByRole('group', { name: 'Account di Claude' });

async function impostazioni(page: Page) {
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await imp
		.getByRole('navigation', { name: 'Sezioni' })
		.getByRole('button', { name: 'La tua AI' })
		.click();
	await expect(contiDi(page)).toBeVisible();
	await expect(contiDi(page).locator('.imp-riga')).toHaveCount(3);
	return imp;
}

/** Una chat già cominciata con l'account di lavoro (la sua frase dice «Claude · lavoro@studio.it»). */
async function chatConLavoro(page: Page) {
	await sceltaAi(page).click();
	await page
		.getByRole('dialog', { name: 'Chi lavora con te' })
		.getByRole('button', { name: /pronta · lavoro@studio\.it/ })
		.click();
	await campo(page).fill('Fammi una pagina per il mio ristorante');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'Come chiamo la cartella?' })
		.getByRole('button', { name: 'Crea e comincia' })
		.click();
}

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: le Impostazioni, le conferme, Collega (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m);
			const imp = await impostazioni(page);
			await guarda(page, 'imp-ai-account', tema, m);

			// il nome già usato
			await contiDi(page).getByRole('button', { name: 'Cambia nome di lavoro@studio.it' }).click();
			const nome = page.getByRole('dialog', { name: 'Come chiami questo account?' });
			await nome.getByRole('textbox', { name: "Nome dell'account" }).fill('marta@casa.it');
			await nome.getByRole('button', { name: 'Cambia nome' }).click();
			await expect(nome.getByRole('alert')).toHaveText('Un altro account si chiama già così.');
			await guarda(page, 'imp-account-nome-errore', tema, m);
			await page.keyboard.press('Escape');
			await expect(nome).toBeHidden();

			// rimuovere
			await contiDi(page).getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
			await expect(page.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' })).toBeVisible();
			await guarda(page, 'imp-account-rimuovi', tema, m);
			await page.keyboard.press('Escape');

			// Collega sull'account nuovo, e la sua fine
			await contiDi(page).getByRole('button', { name: 'Aggiungi un account di Claude' }).click();
			const f = page.getByRole('dialog', { name: 'Collega un altro account di Claude' });
			await expect(f).toBeVisible();
			await guarda(page, 'imp-account-collega', tema, m);
			await f.getByRole('button', { name: 'Apri la pagina' }).click();
			await f
				.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
				.fill('4/0AeanS0b…Xk2Q');
			await f.getByRole('button', { name: 'Collega', exact: true }).click();
			await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
			await expect(f).toContainText('studio@rossi.it è collegato');
			await guarda(page, 'imp-account-collega-fatto', tema, m);
			await f.getByRole('button', { name: 'Fatto' }).click();
			await expect(imp).toBeVisible();
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: «Aggiungi un account» che non riesce (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				account: {
					claude: {
						...TRE.account!['claude']!,
						preparaRotto: 'non riesco a preparare la cartella: Permission denied (os error 13)'
					}
				}
			});
			await impostazioni(page);
			await contiDi(page).getByRole('button', { name: 'Aggiungi un account di Claude' }).click();
			await expect(contiDi(page).getByRole('alert')).toContainText(
				'Non sono riuscito a preparare un account nuovo di Claude'
			);
			await guarda(page, 'imp-account-errore', tema, m);
		});

// dopo il giudizio (P19, `percorso-v1.8.8`): il nome e «Rimuovi» che non riescono a scrivere sul disco (come «Aggiungi» che non
// riesce), ricollegare un account che c'è già, lo stesso account collegato due volte
for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: il nome e «Rimuovi» che non riescono, e ricollegare (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				account: {
					claude: {
						...TRE.account!['claude']!,
						nomeRotto: 'Permission denied (os error 13)',
						togliRotto: 'Permission denied (os error 13)'
					}
				}
			});
			await impostazioni(page);
			await contiDi(page).getByRole('button', { name: 'Cambia nome di lavoro@studio.it' }).click();
			const nome = page.getByRole('dialog', { name: 'Come chiami questo account?' });
			await nome.getByRole('textbox', { name: "Nome dell'account" }).fill('Studio');
			await nome.getByRole('button', { name: 'Cambia nome' }).click();
			await expect(nome.getByRole('alert')).toContainText('Non sono riuscito a salvare il nome');
			await expect(nome.getByRole('textbox', { name: "Nome dell'account" })).not.toHaveAttribute(
				'aria-invalid',
				'true'
			);
			await expect(nome.getByRole('button', { name: 'Vedi i dettagli' })).toBeVisible();
			await guarda(page, 'imp-account-nome-non-riesce', tema, m);
			await page.keyboard.press('Escape');
			await expect(nome).toBeHidden();

			await contiDi(page).getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
			const togli = page.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' });
			await togli.getByRole('button', { name: "Rimuovi l'account" }).click();
			await expect(togli.getByRole('alert')).toContainText(
				'Non sono riuscito a rimuovere lavoro@studio.it'
			);
			await guarda(page, 'imp-account-rimuovi-non-riesce', tema, m);
			// il pulsante rosso, puntato col mouse, resta leggibile (prima: bianco su bianco)
			if (m.nome !== '390x844') {
				const rosso = togli.getByRole('button', { name: "Rimuovi l'account" });
				await rosso.hover();
				const c = await rosso.evaluate((el) => {
					const st = getComputedStyle(el);
					return { fondo: st.backgroundColor, testo: st.color };
				});
				expect(c.fondo, 'il fondo del pulsante rosso sotto il mouse').not.toBe(c.testo);
			}
			await page.keyboard.press('Escape');
			await expect(togli).toBeHidden();

			// ricollegare un account che c'è già: le parole lo nominano
			await contiDi(page).getByRole('button', { name: 'Collega Account 3' }).click();
			const f = page.getByRole('dialog', { name: 'Collega Account 3' });
			await expect(f).toBeVisible();
			await expect(f).toContainText("Accedi con l'account che vuoi collegare a «Account 3».");
			await guarda(page, 'imp-account-ricollega', tema, m);
			await page.keyboard.press('Escape');
			await expect(f).toBeHidden();
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: lo stesso account collegato due volte (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				account: {
					claude: {
						...TRE.account!['claude']!,
						dopoCollegamento: { email: 'marta@casa.it', piano: 'pro' }
					}
				}
			});
			await impostazioni(page);
			await contiDi(page).getByRole('button', { name: 'Aggiungi un account di Claude' }).click();
			const f = page.getByRole('dialog', { name: 'Collega un altro account di Claude' });
			await f.getByRole('button', { name: 'Apri la pagina' }).click();
			await f
				.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
				.fill('4/0AeanS0b…Xk2Q');
			await f.getByRole('button', { name: 'Collega', exact: true }).click();
			await expect(f).toContainText(
				"marta@casa.it c'è già tra i tuoi account di Claude: non l'ho aggiunto di nuovo."
			);
			await expect(f.getByRole('button', { name: 'Accedi con un altro account' })).toBeVisible();
			await guarda(page, 'imp-account-collega-doppio', tema, m);
			// il doppione non c'è: restano i tre di prima
			await expect(contiDi(page).locator('.imp-riga')).toHaveCount(3);
		});

/**
 * Ricollegare un account che c'è già (F22, P20; `percorso-v1.8.9`): lavoro@studio.it ha perso l'accesso (l'indirizzo si ricorda) e la
 * pagina d'accesso dà `dopo`; oppure «Account 3», che non ne ha mai avuto uno, e la pagina dà quello di marta.
 */
async function ricollegaConIndirizzo(
	page: Page,
	tema: Tema,
	m: Misura,
	chi: 'lavoro' | 'account-3',
	dopo: { email: string; piano: string }
) {
	await page.addInitScript(() => {
		if (!localStorage.getItem('reasonance-account-noti'))
			localStorage.setItem(
				'reasonance-account-noti',
				JSON.stringify({
					'claude|p-2f9a1c00': { email: 'lavoro@studio.it', plan: 'max', organization: null }
				})
			);
	});
	await apri(page, tema, m, {
		account: {
			claude: {
				base: { email: 'marta@casa.it', piano: 'pro' },
				aggiunti: [
					{
						id: LAVORO,
						collegato: chi === 'lavoro' ? false : true,
						email: 'lavoro@studio.it',
						piano: 'max'
					},
					{ id: SENZA, collegato: false }
				],
				dopoCollegamento: { ...dopo, sostituisce: true }
			}
		}
	});
	await impostazioni(page);
	const nome = chi === 'lavoro' ? 'lavoro@studio.it' : 'Account 3';
	await contiDi(page)
		.getByRole('button', { name: `Collega ${nome}` })
		.click();
	const f = page.getByRole('dialog', { name: `Collega ${nome}` });
	await f.getByRole('button', { name: 'Apri la pagina' }).click();
	await f
		.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
		.fill('4/0AeanS0b…Xk2Q');
	await f.getByRole('button', { name: 'Collega', exact: true }).click();
	return f;
}

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: ricollegato con l'indirizzo di un altro account (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			// «Account 3», che non ha mai avuto un indirizzo
			const f3 = await ricollegaConIndirizzo(page, tema, m, 'account-3', {
				email: 'marta@casa.it',
				piano: 'pro'
			});
			await expect(f3).toContainText(
				"Hai fatto l'accesso con marta@casa.it, che c'è già tra i tuoi account di Claude. «Account 3» è ancora da collegare."
			);
			await expect(f3.getByRole('button', { name: 'Accedi di nuovo' })).toBeVisible();
			await guarda(page, 'imp-account-ricollega-doppio', tema, m);
			await expect(contiDi(page).locator('.imp-riga')).toHaveCount(3);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: lavoro@studio.it ricollegato con l'indirizzo di marta (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			const f = await ricollegaConIndirizzo(page, tema, m, 'lavoro', {
				email: 'marta@casa.it',
				piano: 'pro'
			});
			await expect(f).toContainText(
				"Hai fatto l'accesso con marta@casa.it, che c'è già tra i tuoi account di Claude. lavoro@studio.it è ancora da collegare."
			);
			await expect(f.getByRole('button', { name: 'Accedi di nuovo' })).toBeVisible();
			await guarda(page, 'imp-account-ricollega-lavoro-doppio', tema, m);
			// non si crea il doppione e l'account resta da collegare
			await expect(contiDi(page).locator('.imp-riga')).toHaveCount(3);
			// (una riga che si chiama marta@casa.it: la nota di lavoro@studio.it che lo nomina non conta, P21)
			await expect(
				contiDi(page).locator('.imp-riga', { hasText: /^\s*marta@casa\.it/ })
			).toHaveCount(1);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: lavoro@studio.it con un indirizzo che non è il suo, Collega chiede (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			const f = await ricollegaConIndirizzo(page, tema, m, 'lavoro', {
				email: 'nuovo@altro.it',
				piano: 'pro'
			});
			await expect(f).toContainText(
				"Hai fatto l'accesso con nuovo@altro.it, ma questo account era lavoro@studio.it."
			);
			await expect(f.getByRole('button', { name: 'Usa nuovo@altro.it' })).toBeVisible();
			await guarda(page, 'imp-account-ricollega-diverso', tema, m);
			await expect(contiDi(page).locator('.imp-riga')).toHaveCount(3);
		});

/**
 * L'account di sempre come gli altri (F22, P21; `percorso-v1.8.10`): marta@casa.it (di sempre) e lavoro@studio.it. Le Impostazioni con due
 * righe, non tre: nel percorso gli stati di P21 non hanno «Account 3».
 */
async function impostazioniDue(page: Page) {
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await imp
		.getByRole('navigation', { name: 'Sezioni' })
		.getByRole('button', { name: 'La tua AI' })
		.click();
	await expect(contiDi(page)).toBeVisible();
	await expect(contiDi(page).locator('.imp-riga')).toHaveCount(2);
	return imp;
}
/** Si apre l'app con due account e la memoria di chi erano (`reasonance-account-noti`). */
async function apriDue(
	page: Page,
	tema: Tema,
	m: Misura,
	claude: NonNullable<Computer['account']>[string],
	collegata = true
) {
	await page.addInitScript(() => {
		if (!localStorage.getItem('reasonance-account-noti'))
			localStorage.setItem(
				'reasonance-account-noti',
				JSON.stringify({
					'claude|': { email: 'marta@casa.it', plan: 'pro', organization: null },
					'claude|p-2f9a1c00': { email: 'lavoro@studio.it', plan: 'max', organization: null }
				})
			);
	});
	await apri(page, tema, m, {
		cli: { claude: { installata: true, collegata }, codex: { installata: true, collegata: true } },
		account: { claude }
	});
}
async function accediIn(f: Locator) {
	await f.getByRole('button', { name: 'Apri la pagina' }).click();
	await f
		.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
		.fill('4/0AeanS0b…Xk2Q');
	await f.getByRole('button', { name: 'Collega', exact: true }).click();
}

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: l'account di sempre ricollegato con l'indirizzo di lavoro (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apriDue(
				page,
				tema,
				m,
				{
					base: { email: 'marta@casa.it', piano: 'pro' },
					aggiunti: [{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' }],
					baseDopoCollegamento: { email: 'lavoro@studio.it', piano: 'max' }
				},
				false // l'account di sempre ha perso l'accesso
			);
			await impostazioniDue(page);
			await contiDi(page).getByRole('button', { name: 'Collega marta@casa.it' }).click();
			const f = page.getByRole('dialog', { name: 'Collega marta@casa.it' });
			await accediIn(f);
			await expect(f).toContainText(
				"Hai fatto l'accesso con lavoro@studio.it, che c'è già tra i tuoi account di Claude. marta@casa.it è ancora da collegare."
			);
			await expect(f.getByRole('button', { name: 'Accedi di nuovo' })).toBeVisible();
			await guarda(page, 'imp-account-ricollega-base-doppio', tema, m);
			// niente doppione: una riga per indirizzo, e quella di sempre dice perché non si usa
			await expect(contiDi(page).locator('.imp-riga')).toHaveCount(2);
			await expect(
				contiDi(page).locator('.imp-riga', { hasText: /^\s*lavoro@studio\.it/ })
			).toHaveCount(1); // una riga sola che si chiama lavoro@studio.it; quella di sempre lo nomina nella nota
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: l'account di sempre con un indirizzo che non è il suo, Collega chiede (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apriDue(
				page,
				tema,
				m,
				{
					base: { email: 'marta@casa.it', piano: 'pro' },
					aggiunti: [{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' }],
					baseDopoCollegamento: { email: 'nuovo@altro.it', piano: 'pro' }
				},
				false
			);
			await impostazioniDue(page);
			await contiDi(page).getByRole('button', { name: 'Collega marta@casa.it' }).click();
			const f = page.getByRole('dialog', { name: 'Collega marta@casa.it' });
			await accediIn(f);
			await expect(f).toContainText(
				"Hai fatto l'accesso con nuovo@altro.it, ma questo account era marta@casa.it."
			);
			await expect(f.getByRole('button', { name: 'Usa nuovo@altro.it' })).toBeVisible();
			await guarda(page, 'imp-account-ricollega-base-diverso', tema, m);
			await expect(contiDi(page).locator('.imp-riga')).toHaveCount(2);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: Collega controlla con quale account, più del solito (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apriDue(page, tema, m, {
				base: { email: 'marta@casa.it', piano: 'pro' },
				aggiunti: [{ id: LAVORO, collegato: false, email: 'lavoro@studio.it', piano: 'max' }],
				dopoCollegamento: { email: 'lavoro@studio.it', piano: 'max', sostituisce: true },
				accountLento: 15_000
			});
			await impostazioniDue(page);
			await contiDi(page).getByRole('button', { name: 'Collega lavoro@studio.it' }).click();
			const f = page.getByRole('dialog', { name: 'Collega lavoro@studio.it' });
			await accediIn(f);
			await expect(f).toContainText("L'accesso c'è. Controllo con quale account l'hai fatto.");
			await expect(f).toContainText('Ci sta mettendo più del solito.', { timeout: 9000 });
			await expect(f.locator('.passo-c[data-stato="collegata"]')).toHaveCount(0);
			await guarda(page, 'imp-account-ricollega-controllo-lento', tema, m);
		});

for (const [stato, comeStato] of [
	['imp-account-non-in-uso', 'è di un altro account'],
	['imp-account-non-in-uso-diverso', 'non è quello di prima'],
	['imp-account-base-non-in-uso', "è di un altro account, per l'account di sempre"]
] as const)
	for (const tema of TEMI)
		for (const m of MISURE)
			test(`i luoghi degli account: la riga dice perché non si usa, ${comeStato} (${tema}, ${m.nome})`, async ({
				page
			}) => {
				test.setTimeout(120_000);
				const claude =
					stato === 'imp-account-non-in-uso'
						? {
								// lavoro@studio.it ha il login di marta (il browser era su di lei)
								base: { email: 'marta@casa.it', piano: 'pro' },
								aggiunti: [{ id: LAVORO, collegato: true, email: 'marta@casa.it', piano: 'pro' }]
							}
						: stato === 'imp-account-non-in-uso-diverso'
							? {
									base: { email: 'marta@casa.it', piano: 'pro' },
									aggiunti: [{ id: LAVORO, collegato: true, email: 'nuovo@altro.it', piano: 'pro' }]
								}
							: {
									// l'account di sempre ha il login di lavoro (il browser era su di lui)
									base: { email: 'lavoro@studio.it', piano: 'max' },
									aggiunti: [
										{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' }
									]
								};
				await apriDue(page, tema, m, claude);
				await impostazioniDue(page);
				const righe = contiDi(page).locator('.imp-riga');
				const dice =
					stato === 'imp-account-non-in-uso'
						? "Serve l'accesso. È collegato con marta@casa.it, che c'è già."
						: stato === 'imp-account-non-in-uso-diverso'
							? "Serve l'accesso. È collegato con nuovo@altro.it, ma era lavoro@studio.it."
							: "Serve l'accesso. È collegato con lavoro@studio.it, che c'è già.";
				await expect(righe.nth(stato === 'imp-account-base-non-in-uso' ? 0 : 1)).toContainText(
					dice
				);
				// l'altro account resta in uso
				await expect(righe.nth(stato === 'imp-account-base-non-in-uso' ? 1 : 0)).toContainText(
					'Abbonamento'
				);
				await guarda(page, stato, tema, m);
			});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: il menu «Chi lavora con te» e la chat (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m);
			// una chat nuova: una riga per account, si sceglie con un tocco
			await sceltaAi(page).click();
			await expect(page.getByRole('dialog', { name: 'Chi lavora con te' })).toBeVisible();
			await guarda(page, 'casa-chi-account', tema, m);
			await page.keyboard.press('Escape');

			// una chat cominciata con l'account di lavoro: la frase lo dice, gli altri «aprono una chat nuova»
			await chatConLavoro(page);
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			await expect(page.locator('.conversazione__dove')).toContainText('Claude · lavoro@studio.it');
			await guarda(page, 'account-chat', tema, m);
			await sceltaAi(page).click();
			await expect(page.getByRole('dialog', { name: 'Chi lavora con te' })).toBeVisible();
			await guarda(page, 'chi-lavora-account', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: l'accesso perso nomina l'account (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			// l'accesso perso
			await apri(page, tema, m, { accessoPerso: true });
			await chatConLavoro(page);
			await expect(page.locator('.errore-scheda').last()).toContainText(
				"Claude ha perso l'accesso con lavoro@studio.it."
			);
			await guarda(page, 'account-accesso-perso', tema, m);
			const scheda = page.locator('.errore-scheda').last();
			await raggiungibile(page, scheda.getByRole('button', { name: 'Collega Claude' }), 'Collega');
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: il limite (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, { limiteDUso: true });
			await chatConLavoro(page);
			await expect(page.locator('.errore-scheda').last()).toContainText(
				"Hai raggiunto il limite dell'account lavoro@studio.it con Claude."
			);
			await guarda(page, 'account-limite', tema, m);
			const scheda = page.locator('.errore-scheda').last();
			await raggiungibile(
				page,
				scheda.getByRole('button', { name: 'Vedi i dettagli' }),
				'Vedi i dettagli'
			);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi degli account: la chat il cui account non c'è più (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m);
			await chatConLavoro(page);
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			await impostazioni(page);
			await contiDi(page).getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
			await page
				.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' })
				.getByRole('button', { name: "Rimuovi l'account" })
				.click();
			await page.keyboard.press('Escape');
			await expect(page.locator('.conversazione__campo .errore-scheda')).toContainText(
				"L'account di questa chat non c'è più."
			);
			await guarda(page, 'account-rimossa', tema, m);
			await raggiungibile(
				page,
				page
					.locator('.conversazione__campo .errore-scheda')
					.getByRole('button', { name: 'Apri una chat nuova' }),
				'Apri una chat nuova'
			);
		});

/** Le foto dello stesso stato nella pagina viva del percorso, e le due insieme, fianco a fianco. */
test('fianco a fianco con il percorso (account)', async ({ browser }) => {
	test.skip(!conPercorso, 'la pagina viva del percorso (http://127.0.0.1:4310) non risponde');
	test.setTimeout(2_400_000);
	for (const tema of TEMI)
		for (const m of MISURE) {
			const ctx = await browser.newContext({
				viewport: { width: m.width, height: m.height },
				reducedMotion: 'reduce'
			});
			await ctx.addInitScript((t) => {
				localStorage.setItem('reasonance-tema', t);
				localStorage.setItem('reasonance-movimento', 'ridotto');
			}, tema);
			const p = await ctx.newPage();
			for (const [stato, indirizzo] of Object.entries(STATI) as [Stato, string][]) {
				await p.goto('about:blank');
				await p.goto(`${PERCORSO}${indirizzo}`);
				// gli stati in cui il controllo dell'accesso trova da solo l'indirizzo (3 secondi dopo Collega) arrivano più tardi
				await p.waitForTimeout(
					/doppio|diverso/.test(stato)
						? 11500
						: stato.startsWith('account-') || stato.endsWith('-account')
							? 9000
							: 7500
				);
				const percorso = await p.screenshot();
				let app: Buffer;
				try {
					app = readFileSync(resolve(LUOGHI, nomeFoto(stato, tema, m)));
				} catch {
					continue;
				}
				const doppia = await ctx.newPage();
				await doppia.setViewportSize({ width: m.width * 2 + 48, height: m.height + 72 });
				await doppia.setContent(`<!doctype html><meta charset="utf-8">
					<body style="margin:0;padding:12px;display:flex;gap:24px;background:#777;font:600 15px system-ui;color:#fff">
					<figure style="margin:0"><figcaption style="padding:0 0 8px">App · account · ${stato} · ${tema} · ${m.nome}</figcaption>
					<img src="data:image/png;base64,${app.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
					<figure style="margin:0"><figcaption style="padding:0 0 8px">Percorso ${VERSIONE} · ${STATI[stato]}</figcaption>
					<img src="data:image/png;base64,${percorso.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
					</body>`);
				await doppia.screenshot({ path: resolve(FIANCO, nomeFoto(stato, tema, m)) });
				await doppia.close();
			}
			await ctx.close();
		}
});
