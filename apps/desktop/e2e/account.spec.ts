import { test, expect, type Page } from '@playwright/test';
import { chiamate, computer, type Computer } from './personas/computer';
import { campo } from './aiuti';
import {
	aggiungiAccount,
	contiDellAi,
	erroriDellaPagina,
	foto,
	menuChiLavora,
	rigaConto
} from './personas/percorsi';

// #373 (D27, `percorso-v1.8.7`): più account per la stessa AI. Un computer finto recita Claude con tre account (quello
// di sempre, uno collegato, uno senza accesso) e `profili.rs` (l'elenco, le cartelle, i comandi con `profile`); che cosa fa
// davvero il lato Rust lo provano `profili.rs` e `e2e-tauri/specs/account.e2e.js`. Qui si prova ciò che la persona vede e
// tocca: Impostazioni, Collega sull'account nuovo, il menu «Chi lavora con te», la frase della testata, gli errori.

const PERSONA = 'account';
const LAVORO = 'p-2f9a1c00';
const SENZA = 'p-8d03be00';

const TRE: Computer = {
	cli: { claude: { installata: true, collegata: true } },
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
const UNO: Computer = {
	cli: { claude: { installata: true, collegata: true } },
	account: {
		claude: {
			base: { email: 'marta@casa.it', piano: 'pro' },
			dopoCollegamento: { email: 'studio@rossi.it', piano: 'pro' }
		}
	}
};

async function apri(page: Page, c: Computer): Promise<string[]> {
	const errori = erroriDellaPagina(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, c);
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	return errori;
}

const dove = (page: Page) => page.locator('.conversazione__dove');

/**
 * Quanti veli si vedono (P19, giudizio 1 e 5): il `::backdrop` di ogni finestra aperta che non è trasparente. Ce ne deve essere
 * uno solo: chi si apre sopra le Impostazioni (la conferma del nome, di «Rimuovi», Collega) non ne porta un secondo, e le
 * Impostazioni restano com'erano (nel percorso `giaVelo`: il velo è uno solo).
 */
const veliVisibili = (page: Page): Promise<number> =>
	page.evaluate(
		() =>
			[...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].filter((d) => {
				const c = getComputedStyle(d, '::backdrop').backgroundColor;
				return c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent';
			}).length
	);

/** Scrive e invia; se la chat è in una cartella nuova, dà il nome proposto (in un progetto già cominciato la finestra non c'è). */
async function avvia(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
}

test.describe('computer', () => {
	test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

	test('con un account solo non cambia niente: né il menu né la frase dicono un account', async ({
		page
	}) => {
		const errori = await apri(page, UNO);
		await expect(dove(page)).toContainText('con Claude');
		await expect(dove(page)).not.toContainText('marta@casa.it');
		const menu = await menuChiLavora(page, 'clic');
		await expect(menu.locator('.menu__voce')).toHaveCount(1);
		await expect(menu).toContainText('pronta · il tuo abbonamento');
		await page.keyboard.press('Escape');
		// nelle Impostazioni la riga degli account c'è, con l'invito
		const { conti } = await contiDellAi(page, 'clic');
		await expect(conti).toContainText(
			'Puoi collegare altri account di Claude e scegliere, chat per chat, con quale lavorare.'
		);
		await expect(conti.locator('.imp-riga')).toHaveCount(1);
		await expect(rigaConto(conti, 'marta@casa.it')).toContainText(
			'Abbonamento Pro · già collegato sul computer'
		);
		// quello di sempre si può rinominare ma non rimuovere: è della CLI
		await expect(
			rigaConto(conti, 'marta@casa.it').getByRole('button', { name: /^Rimuovi/ })
		).toHaveCount(0);
		// le altre AI senza account non hanno la riga (D19): Codex non è installata, ma anche una CLI che c'è e non
		// dichiara la cartella non ne avrebbe
		expect(errori).toEqual([]);
	});

	test('tre account: Impostazioni, menu e frase della testata dicono quale è quale', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const { conti } = await contiDellAi(page, 'clic');
		await expect(conti).toContainText(
			'Scegli con quale account lavora ogni chat dal menu «Chi lavora con te».'
		);
		await expect(rigaConto(conti, 'marta@casa.it')).toContainText(
			'Abbonamento Pro · già collegato sul computer'
		);
		await expect(rigaConto(conti, 'lavoro@studio.it')).toContainText(
			'Abbonamento Max · aggiunto qui'
		);
		const senza = rigaConto(conti, 'Account 3');
		await expect(senza).toContainText("Serve l'accesso.");
		await expect(senza.getByRole('button', { name: 'Collega Account 3' })).toBeVisible();
		await foto(page, PERSONA, '01-impostazioni');
		await page.keyboard.press('Escape');

		// la chat nuova parte con quello di sempre; la frase lo dice
		await expect(dove(page)).toContainText('Claude · marta@casa.it');
		const menu = await menuChiLavora(page, 'clic');
		await expect(menu.locator('.menu__voce')).toHaveCount(3);
		await expect(menu.locator('.menu__voce--ai')).toContainText('pronta · marta@casa.it');
		await expect(menu).toContainText('pronta · lavoro@studio.it');
		await expect(menu).toContainText('da collegare · Account 3');
		await foto(page, PERSONA, '02-chi-lavora');
		// in una chat nuova si sceglie con un tocco, senza note su che cosa riceve l'AI
		await expect(menu).not.toContainText('riceve le parti principali della chat');
		await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).click();
		await expect(menu).toBeHidden();
		await expect(dove(page)).toContainText('Claude · lavoro@studio.it');
		expect(errori).toEqual([]);
	});

	test('la chat parte con l’account scelto e ci resta: l’account va al lato Rust a ogni turno', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const menu = await menuChiLavora(page, 'clic');
		const annunci = page.locator('.annunci');
		await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).click();
		// scegliere un account lo dice una frase viva (C28, P19): prima nel menu tornava solo il fuoco sul comando
		await expect(annunci).toContainText('Claude, con lavoro@studio.it.');
		await avvia(page, 'Fammi una pagina');
		await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
			'aria-busy',
			'false',
			{ timeout: 15_000 }
		);
		const partenze = await chiamate(page, 'agent_start');
		expect(partenze).toHaveLength(1);
		expect(partenze[0]!.args).toMatchObject({ cli: 'claude', profile: LAVORO });
		await expect(dove(page)).toContainText('Claude · lavoro@studio.it');
		await foto(page, PERSONA, '03-chat-con-lavoro');

		// a chat cominciata gli altri account dicono che cosa ricevono (#345: la chat continua con loro), e il «Collega» di quello senza accesso resta
		const dopo = await menuChiLavora(page, 'clic');
		await expect(dopo.locator('.menu__voce--ai')).toContainText('pronta · lavoro@studio.it');
		await expect(dopo.getByRole('button', { name: /pronta · marta@casa\.it/ })).toContainText(
			'riceve le parti principali della chat'
		);
		await expect(dopo.getByRole('button', { name: /da collegare · Account 3/ })).toContainText(
			'Collega'
		);
		// un altro account: la chat continua con lui, e la riga nel punto del cambio lo dice (#345)
		await dopo.getByRole('button', { name: /pronta · marta@casa\.it/ }).click();
		await expect(dove(page)).toContainText('Claude · marta@casa.it');
		await expect(page.locator('[data-cambio-ai]')).toContainText('Da qui risponde Claude');
		await expect(page.locator('[data-cambio-ai]')).toContainText('marta@casa.it');
		await expect(campo(page)).toHaveValue('');
		await avvia(page, 'Un’altra cosa');
		await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
			'aria-busy',
			'false',
			{ timeout: 15_000 }
		);
		const tutte = await chiamate(page, 'agent_start');
		expect(tutte).toHaveLength(2);
		// quello di sempre non porta nessun account: è la sua cartella di serie
		expect(tutte[1]!.args?.['profile'] ?? null).toBeNull();
		expect(errori).toEqual([]);
	});

	test('«Aggiungi un account»: Collega si apre su di lui, dice chi è, e l’account è nel menu', async ({
		page
	}) => {
		const errori = await apri(page, UNO);
		const f = await aggiungiAccount(page, 'clic', PERSONA);
		// l'account nuovo è collegato col login di Collega, nella sua cartella: il lato Rust riceve il suo id
		const partenze = await chiamate(page, 'cli_login_start');
		expect(partenze).toHaveLength(1);
		expect(partenze[0]!.args).toMatchObject({ cli: 'claude', method: 'abbonamento' });
		const id = String(partenze[0]!.args?.['profile']);
		expect(id).toMatch(/^p-[0-9a-f]{8}$/);
		// «Collegata» dice chi è, dove la CLI lo dice
		await expect(f).toContainText('studio@rossi.it è collegato: lo trovi in «Chi lavora con te».');
		await foto(page, PERSONA, '04-collegato');
		await f.getByRole('button', { name: 'Fatto' }).click();
		await expect(f).toBeHidden();
		// il fuoco torna alla riga del nuovo account
		const conti = page.getByRole('group', { name: 'Account di Claude' });
		await expect(rigaConto(conti, 'studio@rossi.it')).toContainText('aggiunto qui');
		await expect(conti.locator('.imp-riga')).toHaveCount(2);
		await expect(conti).toContainText('Scegli con quale account lavora ogni chat');
		await expect(rigaConto(conti, 'studio@rossi.it').locator('.comando').first()).toBeFocused();
		await page.keyboard.press('Escape');
		// e ora la frase e il menu nominano l'account
		await expect(dove(page)).toContainText('Claude · marta@casa.it');
		const menu = await menuChiLavora(page, 'clic');
		await expect(menu).toContainText('pronta · studio@rossi.it');
		expect(errori).toEqual([]);
	});

	test('«Aggiungi un account», chiusa Collega senza finire: l’account nuovo non resta in elenco, e il fuoco torna ad «Aggiungi»', async ({
		page
	}) => {
		const errori = await apri(page, UNO);
		const { conti } = await contiDellAi(page, 'clic');
		// due volte di fila: non si accumulano righe «Serve l'accesso.» né numeri («Account 2», «Account 3»…)
		for (let i = 0; i < 2; i++) {
			await conti.getByRole('button', { name: 'Aggiungi un account di Claude' }).click();
			const f = page.getByRole('dialog', { name: 'Collega un altro account di Claude' });
			await expect(f).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(f).toBeHidden();
			await expect(
				conti.getByRole('button', { name: 'Aggiungi un account di Claude' })
			).toBeFocused();
			await expect(conti.locator('.imp-riga')).toHaveCount(1);
		}
		await expect(conti).not.toContainText("Serve l'accesso.");
		// ciascuno ha avuto la sua cartella, e la cartella si è tolta
		expect(await chiamate(page, 'cli_profilo_nuovo')).toHaveLength(2);
		expect(await chiamate(page, 'cli_profilo_togli')).toHaveLength(2);
		// il menu non offre un account da collegare che nessuno ha chiesto
		await page.keyboard.press('Escape');
		const menu = await menuChiLavora(page, 'clic');
		await expect(menu.getByRole('button', { name: /da collegare/ })).toHaveCount(0);
		expect(errori).toEqual([]);
	});

	test('un solo velo: la conferma del nome e quella di «Rimuovi» non ne mettono un secondo sopra le Impostazioni', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const { conti } = await contiDellAi(page, 'clic');
		await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
		expect(await veliVisibili(page)).toBe(1);
		await conti.getByRole('button', { name: 'Cambia nome di lavoro@studio.it' }).click();
		const nome = page.getByRole('dialog', { name: 'Come chiami questo account?' });
		await expect(nome).toBeVisible();
		expect(await veliVisibili(page), 'veli con la conferma del nome').toBe(1);
		await page.keyboard.press('Escape');
		await expect(nome).toBeHidden();
		await conti.getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
		const rim = page.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' });
		await expect(rim).toBeVisible();
		expect(await veliVisibili(page), 'veli con la conferma di «Rimuovi»').toBe(1);
		await page.keyboard.press('Escape');
		await expect(rim).toBeHidden();
		// e Collega sopra le Impostazioni: «Aggiungi un account», e poi la riga «Collega» di un account senza accesso
		await conti.getByRole('button', { name: 'Collega Account 3' }).click();
		await expect(page.getByRole('dialog', { name: 'Collega Account 3' })).toBeVisible();
		expect(await veliVisibili(page), 'veli con Collega').toBe(1);
		await page.keyboard.press('Escape');
		expect(await veliVisibili(page), 'veli a Impostazioni sole').toBe(1);
		expect(errori).toEqual([]);
	});

	test('lo stesso account collegato due volte: non si crea il doppione, si dice, e si offre di accedere con un altro', async ({
		page
	}) => {
		// la pagina d'accesso dà l'indirizzo di quello di sempre (il browser era già collegato a lui)
		const errori = await apri(page, {
			...UNO,
			account: {
				claude: {
					...UNO.account!['claude']!,
					dopoCollegamento: { email: 'marta@casa.it', piano: 'pro' }
				}
			}
		});
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Aggiungi un account di Claude' }).click();
		const f = page.getByRole('dialog', { name: 'Collega un altro account di Claude' });
		await f.getByRole('button', { name: 'Apri la pagina' }).click();
		await f.getByRole('textbox', { name: "Il codice della pagina d'accesso" }).fill('4/0Ab-doppio');
		await f.getByRole('button', { name: 'Collega', exact: true }).click();
		const errore = f.locator('.passo-c[data-stato="errore"]');
		await expect(errore).toContainText(
			"marta@casa.it c'è già tra i tuoi account di Claude: non l'ho aggiunto di nuovo."
		);
		await foto(page, PERSONA, '11-lo-stesso-account-due-volte');
		// l'account nuovo, con la sua cartella, è stato tolto; nell'elenco c'è un account solo, e il menu non ne ha due uguali
		const partenze = await chiamate(page, 'cli_login_start');
		const tolti = await chiamate(page, 'cli_profilo_togli');
		expect(tolti).toHaveLength(1);
		expect(tolti[0]!.args).toEqual({ cli: 'claude', profile: partenze[0]!.args?.['profile'] });
		await expect(conti.locator('.imp-riga')).toHaveCount(1);
		await expect(f).not.toContainText('è collegato');
		// «Vedi i dettagli» dice quale account lo aveva già; Esc chiude le Impostazioni (sopra Collega) e il fuoco torna lì
		await f.getByRole('button', { name: 'Vedi i dettagli' }).click();
		const reg = page.getByRole('dialog', { name: 'Impostazioni' }).getByRole('region', {
			name: 'Registro'
		});
		await expect(reg.locator('.registro__riga[data-indicata] .registro__vero')).toContainText(
			"marta@casa.it è già l'account «marta@casa.it»: l'account nuovo e la sua cartella sono stati tolti."
		);
		await page.keyboard.press('Escape');
		await expect(f.getByRole('button', { name: 'Vedi i dettagli' })).toBeFocused();
		// le Impostazioni, che stavano sotto Collega, non si sono chiuse: tornano sotto di lei, sulla sezione di prima, e il velo è uno (#392)
		const impostazioni = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(impostazioni).toBeVisible();
		await expect(impostazioni).not.toHaveAttribute('data-sopra', '');
		await expect(conti).toBeVisible();
		await expect(reg).toBeHidden();
		expect(await veliVisibili(page), 'veli con Collega sopra le Impostazioni').toBe(1);
		// il recupero: accedere con un altro account riparte da un account nuovo, nella stessa finestra
		await f.getByRole('button', { name: 'Accedi con un altro account' }).focus();
		await f.getByRole('button', { name: 'Accedi con un altro account' }).click();
		await expect(f.getByRole('button', { name: /^Apri la pagina/ })).toBeVisible();
		await expect(f).toContainText("Accedi con l'account che vuoi aggiungere.");
		expect(await chiamate(page, 'cli_profilo_nuovo')).toHaveLength(2);
		// chiusa Collega su questo account nuovo senza finire, nemmeno lui resta; le Impostazioni sotto restano com'erano
		await f.getByRole('button', { name: 'Chiudi' }).click();
		await expect(f).toBeHidden();
		await expect(impostazioni).toBeVisible();
		await expect.poll(async () => (await chiamate(page, 'cli_profilo_togli')).length).toBe(2);
		expect(errori).toEqual([]);
	});

	test('il registro sopra Collega, con le Impostazioni sotto: chiuso (bottone, velo o Esc) si torna dov’era, ogni volta; la pila si scioglie un livello alla volta (#392)', async ({
		page
	}) => {
		const errori = await apri(page, {
			...UNO,
			account: {
				claude: {
					...UNO.account!['claude']!,
					dopoCollegamento: { email: 'marta@casa.it', piano: 'pro' }
				}
			}
		});
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Aggiungi un account di Claude' }).click();
		const f = page.getByRole('dialog', { name: 'Collega un altro account di Claude' });
		await f.getByRole('button', { name: 'Apri la pagina' }).click();
		await f.getByRole('textbox', { name: "Il codice della pagina d'accesso" }).fill('4/0Ab-doppio');
		await f.getByRole('button', { name: 'Collega', exact: true }).click();
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		const reg = imp.getByRole('region', { name: 'Registro' });
		const vedi = f.getByRole('button', { name: 'Vedi i dettagli' });
		await expect(vedi).toBeVisible();
		// chi sta in cima nel centro di Collega: lei, o le Impostazioni?
		const inCima = () =>
			page.evaluate(() => {
				const r = document.querySelector('dialog.collega')!.getBoundingClientRect();
				const e = document.elementFromPoint(r.left + r.width / 2, r.top + 24);
				return e?.closest('dialog')?.classList.contains('collega') ? 'collega' : 'impostazioni';
			});
		for (const chiudi of ['il bottone', 'il velo', 'Esc']) {
			await vedi.click();
			await expect(reg).toBeVisible();
			await expect(imp).toHaveAttribute('data-sopra', '');
			await expect.poll(inCima).toBe('impostazioni');
			if (chiudi === 'il bottone')
				await imp.getByRole('button', { name: 'Chiudi le impostazioni' }).click();
			else if (chiudi === 'il velo') await page.mouse.click(6, 400);
			else await page.keyboard.press('Escape');
			// le Impostazioni tornano sotto Collega, sulla sezione di prima; il fuoco torna a «Vedi i dettagli»; il velo è uno
			await expect(reg).toBeHidden();
			await expect(imp).toBeVisible();
			await expect(imp).not.toHaveAttribute('data-sopra', '');
			await expect(conti).toBeVisible();
			await expect(f).toBeVisible();
			await expect(vedi).toBeFocused();
			await expect.poll(inCima, `${chiudi}: chi sta in cima`).toBe('collega');
			expect(await veliVisibili(page), `${chiudi}: veli`).toBe(1);
		}
		await foto(page, PERSONA, '12-registro-chiuso-collega-sopra-le-impostazioni');
		// la pila si scioglie un livello alla volta: Esc chiude Collega, e le Impostazioni restano; Esc chiude le Impostazioni
		await page.keyboard.press('Escape');
		await expect(f).toBeHidden();
		await expect(imp).toBeVisible();
		await expect(conti).toBeVisible();
		expect(await veliVisibili(page)).toBe(1);
		await page.keyboard.press('Escape');
		await expect(imp).toBeHidden();
		expect(await veliVisibili(page)).toBe(0);
		expect(errori).toEqual([]);
	});

	test('ricollegare un account che c’è già usa parole che lo nominano, non quelle di un account nuovo', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const { conti } = await contiDellAi(page, 'clic');
		// «Account 3» non ha mai avuto un indirizzo: «Collega Account 3»
		await conti.getByRole('button', { name: 'Collega Account 3' }).click();
		const f = page.getByRole('dialog', { name: 'Collega Account 3' });
		await expect(f).toBeVisible();
		await expect(f).toContainText("Accedi con l'account che vuoi collegare a «Account 3».");
		await expect(f).not.toContainText('vuoi aggiungere');
		await foto(page, PERSONA, '12-ricollega-account-3');
		await page.keyboard.press('Escape');
		// la riga resta (c'era già), con il suo «Collega»
		await expect(rigaConto(conti, 'Account 3')).toContainText("Serve l'accesso.");
		expect(errori).toEqual([]);
	});

	// ── ricollegare un account che c'è già (F22, P20): il login che il browser dà può essere di un altro account ──
	/**
	 * Lavoro@studio.it ha perso l'accesso (la riga dice «Serve l'accesso.»: l'indirizzo si ricorda da un giorno all'altro) e «Collega» dà
	 * `primo`; se la persona accede di nuovo dà `poi` (come la CLI vera: il login è quello che il browser dà).
	 */
	const PERSO = (
		primo: { email: string; piano: string },
		poi?: { email: string; piano: string }
	): Computer => ({
		cli: { claude: { installata: true, collegata: true } },
		account: {
			claude: {
				base: { email: 'marta@casa.it', piano: 'pro' },
				aggiunti: [
					{ id: LAVORO, collegato: false, email: 'lavoro@studio.it', piano: 'max' },
					{ id: SENZA, collegato: false }
				],
				dopoCollegamento: { ...primo, sostituisce: true, ...(poi ? { seguenti: [poi] } : {}) }
			}
		}
	});
	const ricordaLavoro = (page: Page) =>
		page.addInitScript(() => {
			if (!localStorage.getItem('reasonance-account-noti'))
				localStorage.setItem(
					'reasonance-account-noti',
					JSON.stringify({
						'claude|p-2f9a1c00': { email: 'lavoro@studio.it', plan: 'max', organization: null }
					})
				);
		});
	const accedi = async (f: ReturnType<Page['getByRole']>, codice = '4/0Ab-codice') => {
		await f.getByRole('button', { name: 'Apri la pagina' }).click();
		await f.getByRole('textbox', { name: "Il codice della pagina d'accesso" }).fill(codice);
		await f.getByRole('button', { name: 'Collega', exact: true }).click();
	};

	test('ricollegato con l’indirizzo di un altro account: resta «Serve l’accesso.», non si crea il doppione e si può accedere di nuovo', async ({
		page
	}) => {
		await ricordaLavoro(page);
		const errori = await apri(
			page,
			PERSO({ email: 'marta@casa.it', piano: 'pro' }, { email: 'lavoro@studio.it', piano: 'max' })
		);
		const { conti } = await contiDellAi(page, 'clic');
		await expect(rigaConto(conti, 'lavoro@studio.it')).toContainText("Serve l'accesso.");
		await conti.getByRole('button', { name: 'Collega lavoro@studio.it' }).click();
		const f = page.getByRole('dialog', { name: 'Collega lavoro@studio.it' });
		await accedi(f);
		const errore = f.locator('.passo-c[data-stato="errore"]');
		await expect(errore).toContainText(
			"Hai fatto l'accesso con marta@casa.it, che c'è già tra i tuoi account di Claude. lavoro@studio.it è ancora da collegare."
		);
		// le parole non sono quelle dell'account nuovo, e il recupero non ne crea uno
		await expect(errore).not.toContainText("non l'ho aggiunto di nuovo");
		await expect(f.getByRole('button', { name: 'Accedi con un altro account' })).toHaveCount(0);
		await expect(f.getByRole('button', { name: 'Accedi di nuovo' })).toBeFocused();
		await foto(page, PERSONA, '13-ricollega-indirizzo-di-un-altro');
		// l'account non si usa: resta lui, «Serve l'accesso.», con il suo nome; di marta c'è una riga sola
		await expect(rigaConto(conti, 'marta@casa.it')).toHaveCount(1);
		await expect(rigaConto(conti, 'lavoro@studio.it')).toContainText("Serve l'accesso.");
		await expect(rigaConto(conti, 'lavoro@studio.it')).not.toContainText('Abbonamento');
		expect(await chiamate(page, 'cli_profilo_togli')).toHaveLength(0);
		expect(await chiamate(page, 'cli_profilo_nuovo')).toHaveLength(0);
		// «Vedi i dettagli» dice perché
		await f.getByRole('button', { name: 'Vedi i dettagli' }).click();
		const reg = page.getByRole('dialog', { name: 'Impostazioni' }).getByRole('region', {
			name: 'Registro'
		});
		await expect(reg.locator('.registro__riga[data-indicata] .registro__vero')).toContainText(
			'«lavoro@studio.it» resta da collegare e Reasonance non lo usa'
		);
		await page.keyboard.press('Escape');
		// «Accedi di nuovo» riporta al passo «Accedi» dello stesso account; alla seconda volta (browser cambiato) è collegato
		await f.getByRole('button', { name: 'Accedi di nuovo' }).click();
		await expect(f).toContainText(
			'Accedi di nuovo con lavoro@studio.it. Se nel browser hai già effettuato l’accesso con un altro account, cambia account prima di continuare.'
		);
		await accedi(f);
		await expect(f.locator('.passo-c[data-stato="collegata"]')).toContainText(
			'lavoro@studio.it è di nuovo collegato.'
		);
		// (le Impostazioni si erano chiuse con Esc sul registro: si riaprono per guardare le righe)
		await f.getByRole('button', { name: 'Fatto' }).click();
		const dopo = await contiDellAi(page, 'clic');
		await expect(rigaConto(dopo.conti, 'lavoro@studio.it')).toContainText('Abbonamento Max');
		await expect(rigaConto(dopo.conti, 'marta@casa.it')).toHaveCount(1);
		expect(errori).toEqual([]);
	});

	test('«Account 3» ricollegato con l’indirizzo di un altro: resta «Account 3» da collegare, senza indirizzo inventato', async ({
		page
	}) => {
		const errori = await apri(page, {
			...TRE,
			account: {
				claude: {
					...TRE.account!['claude']!,
					dopoCollegamento: { email: 'marta@casa.it', piano: 'pro' }
				}
			}
		});
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Collega Account 3' }).click();
		const f = page.getByRole('dialog', { name: 'Collega Account 3' });
		await accedi(f);
		await expect(f.locator('.passo-c[data-stato="errore"]')).toContainText(
			"Hai fatto l'accesso con marta@casa.it, che c'è già tra i tuoi account di Claude. «Account 3» è ancora da collegare."
		);
		await expect(f.getByRole('button', { name: 'Accedi di nuovo' })).toBeFocused();
		await expect(rigaConto(conti, 'Account 3')).toContainText("Serve l'accesso.");
		await expect(rigaConto(conti, 'marta@casa.it')).toHaveCount(1);
		await foto(page, PERSONA, '14-account-3-indirizzo-di-un-altro');
		expect(errori).toEqual([]);
	});

	test('il login sbagliato resta nella cartella, ma al riavvio l’account non torna «pronto»: il controllo vale a ogni avvio', async ({
		page
	}) => {
		await ricordaLavoro(page);
		const errori = await apri(page, PERSO({ email: 'marta@casa.it', piano: 'pro' }));
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Collega lavoro@studio.it' }).click();
		const f = page.getByRole('dialog', { name: 'Collega lavoro@studio.it' });
		await accedi(f);
		await expect(f.locator('.passo-c[data-stato="errore"]')).toBeVisible();
		await page.reload();
		await expect(campo(page)).toBeVisible();
		const dopo = await contiDellAi(page, 'clic');
		await expect(rigaConto(dopo.conti, 'lavoro@studio.it')).toContainText("Serve l'accesso.");
		await expect(rigaConto(dopo.conti, 'marta@casa.it')).toHaveCount(1);
		// nel menu è «da collegare», non «pronta»: nessuna chat parte con lui
		await page.keyboard.press('Escape');
		const menu = await menuChiLavora(page, 'clic');
		await expect(menu).toContainText('da collegare · lavoro@studio.it');
		await expect(menu).not.toContainText('pronta · lavoro@studio.it');
		expect(errori).toEqual([]);
	});

	test('nessuna chat parte con un account che Reasonance non usa: la scheda è quella dell’accesso perso e l’AI non parte', async ({
		page
	}) => {
		// la chat è con lavoro@studio.it, che perde l'accesso; si ricollega e il browser dà l'indirizzo di marta
		const errori = await apri(page, {
			...TRE,
			accessoPerso: true,
			account: {
				claude: {
					...TRE.account!['claude']!,
					dopoCollegamento: { email: 'marta@casa.it', piano: 'pro', sostituisce: true }
				}
			}
		});
		const menu = await menuChiLavora(page, 'clic');
		await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).click();
		await avvia(page, 'Fammi una pagina');
		const scheda = page.locator('.errore-scheda').last();
		await expect(scheda).toContainText("Claude ha perso l'accesso con lavoro@studio.it.");
		const partenze = (await chiamate(page, 'agent_start')).length;
		await scheda.getByRole('button', { name: 'Collega Claude' }).click();
		const f = page.getByRole('dialog', { name: 'Collega lavoro@studio.it' });
		await accedi(f);
		await expect(f.locator('.passo-c[data-stato="errore"]')).toContainText(
			'lavoro@studio.it è ancora da collegare.'
		);
		await page.keyboard.press('Escape');
		await expect(f).toBeHidden();
		// la scheda dice ancora che non c'è l'accesso (non «è di nuovo collegato»): con quell'account non si lavora
		await expect(scheda).toContainText("Claude ha perso l'accesso con lavoro@studio.it.");
		await expect(scheda.getByRole('button', { name: 'Riprova la stessa domanda' })).toHaveCount(0);
		// scrivere ancora nella stessa chat: l'AI non parte (partirebbe con il login di marta), e lo dice come l'accesso perso
		await campo(page).fill('Riprova adesso');
		await campo(page).press('Enter');
		await expect(page.locator('.errore-scheda')).toHaveCount(2);
		await expect(page.locator('.errore-scheda').last()).toContainText(
			"Claude ha perso l'accesso con lavoro@studio.it."
		);
		await expect(page.locator('.errore-scheda').last()).toContainText(
			'Collegalo di nuovo e riprova la stessa domanda.'
		);
		expect(await chiamate(page, 'agent_start')).toHaveLength(partenze);
		expect(await chiamate(page, 'agent_send')).toHaveLength(0);
		await foto(page, PERSONA, '16-chat-con-account-non-in-uso');
		expect(errori).toEqual([]);
	});

	test('un indirizzo che non è quello di prima e non è di un altro: Collega chiede, e senza risposta l’account non si usa', async ({
		page
	}) => {
		await ricordaLavoro(page);
		const errori = await apri(page, PERSO({ email: 'nuovo@altro.it', piano: 'pro' }));
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Collega lavoro@studio.it' }).click();
		const f = page.getByRole('dialog', { name: 'Collega lavoro@studio.it' });
		await accedi(f);
		const errore = f.locator('.passo-c[data-stato="errore"]');
		await expect(errore).toContainText(
			"Hai fatto l'accesso con nuovo@altro.it, ma questo account era lavoro@studio.it."
		);
		await expect(errore).toContainText(
			"Se lo usi al suo posto, le chat di questo account useranno l'abbonamento di nuovo@altro.it."
		);
		// il comando principale non cambia niente; «Usa …» è accanto
		const comandi = errore.locator('.comando');
		await expect(comandi).toHaveText(['Accedi di nuovo', 'Usa nuovo@altro.it', 'Vedi i dettagli']);
		await expect(f.getByRole('button', { name: 'Accedi di nuovo' })).toBeFocused();
		await foto(page, PERSONA, '17-indirizzo-diverso-chiede');
		// finché non risponde, l'account non cambia nome e non si usa
		await expect(rigaConto(conti, 'lavoro@studio.it')).toContainText("Serve l'accesso.");
		await expect(rigaConto(conti, 'nuovo@altro.it')).toHaveCount(0);
		// Esc: nessuna risposta, l'account resta com'era
		await page.keyboard.press('Escape');
		await expect(f).toBeHidden();
		await expect(rigaConto(conti, 'lavoro@studio.it')).toContainText("Serve l'accesso.");
		// riaperto, e questa volta la persona sceglie «Usa nuovo@altro.it»
		await conti.getByRole('button', { name: 'Collega lavoro@studio.it' }).click();
		await accedi(f);
		await f.getByRole('button', { name: 'Usa nuovo@altro.it' }).click();
		await expect(f.locator('.passo-c[data-stato="collegata"]')).toContainText(
			'nuovo@altro.it è collegato al posto di lavoro@studio.it.'
		);
		await expect(rigaConto(conti, 'nuovo@altro.it')).toContainText('Abbonamento Pro');
		await expect(rigaConto(conti, 'lavoro@studio.it')).toHaveCount(0);
		await f.getByRole('button', { name: 'Fatto' }).click();
		// ora è in uso: il menu lo dà pronto
		await page.keyboard.press('Escape');
		const menu = await menuChiLavora(page, 'clic');
		await expect(menu).toContainText('pronta · nuovo@altro.it');
		expect(errori).toEqual([]);
	});

	test('«Aggiungi un account» che non riesce: lo dice sotto il comando, con i dettagli a un clic, e nessun account è aggiunto', async ({
		page
	}) => {
		const errori = await apri(page, {
			...UNO,
			account: {
				claude: {
					...UNO.account!['claude']!,
					preparaRotto:
						'non riesco a preparare la cartella dell’account: Permission denied (os error 13)'
				}
			}
		});
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Aggiungi un account di Claude' }).click();
		const errore = conti.getByRole('alert');
		await expect(errore).toContainText(
			'Non sono riuscito a preparare un account nuovo di Claude: Reasonance non può scrivere nella sua cartella. Nessun account è stato aggiunto.'
		);
		await expect(errore).not.toContainText('Permission denied');
		await expect(conti.locator('.imp-riga')).toHaveCount(1);
		await expect(page.getByRole('dialog', { name: /Collega/ })).toHaveCount(0);
		await foto(page, PERSONA, '05-non-prepara');
		// «Vedi i dettagli»: le parole del sistema stanno nel registro
		await errore.getByRole('button', { name: 'Vedi i dettagli' }).click();
		const reg = page.getByRole('dialog', { name: 'Impostazioni' }).getByRole('region', {
			name: 'Registro'
		});
		await expect(reg.locator('.registro__riga[data-indicata] .registro__vero')).toContainText(
			'Permission denied'
		);
		expect(errori).toEqual([]);
	});

	test('«Cambia nome»: il nome non può essere vuoto né uguale a un altro; Esc non cambia niente', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Cambia nome di lavoro@studio.it' }).click();
		const d = page.getByRole('dialog', { name: 'Come chiami questo account?' });
		const nome = d.getByRole('textbox', { name: "Nome dell'account" });
		await expect(nome).toBeFocused();
		await expect(nome).toHaveValue('lavoro@studio.it');
		await expect(d).toContainText(
			"Il nome lo vedi solo tu, in Reasonance: non cambia niente nell'account."
		);
		await nome.fill('   ');
		await d.getByRole('button', { name: 'Cambia nome' }).click();
		await expect(d.getByRole('alert')).toHaveText('Scrivi un nome per questo account.');
		await expect(nome).toHaveAttribute('aria-invalid', 'true');
		await expect(nome).toBeFocused();
		await nome.fill('MARTA@casa.it');
		await d.getByRole('button', { name: 'Cambia nome' }).click();
		await expect(d.getByRole('alert')).toHaveText('Un altro account si chiama già così.');
		await foto(page, PERSONA, '06-nome-gia-usato');
		await nome.fill('Studio');
		await expect(d.getByRole('alert')).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(d).toBeHidden();
		await expect(rigaConto(conti, 'lavoro@studio.it')).toBeVisible();
		expect((await chiamate(page, 'cli_profilo_nome')).length).toBe(0);
		// il fuoco torna al comando che ha aperto la finestra
		await expect(
			conti.getByRole('button', { name: 'Cambia nome di lavoro@studio.it' })
		).toBeFocused();

		// poi si cambia davvero: il nome scelto vince, e l'indirizzo passa nella nota
		await conti.getByRole('button', { name: 'Cambia nome di lavoro@studio.it' }).click();
		await nome.fill('  Studio  ');
		await page.keyboard.press('Enter');
		await expect(d).toBeHidden();
		const riga = rigaConto(conti, 'Studio');
		await expect(riga).toContainText('lavoro@studio.it · Abbonamento Max · aggiunto qui');
		const mandate = await chiamate(page, 'cli_profilo_nome');
		expect(mandate).toHaveLength(1);
		expect(mandate[0]!.args).toEqual({ cli: 'claude', profile: LAVORO, nome: 'Studio' });
		// e la frase della testata, il menu, lo dicono col nome
		await page.keyboard.press('Escape');
		const menu = await menuChiLavora(page, 'clic');
		await expect(menu).toContainText('pronta · Studio');
		// resiste al riavvio: il nome lo tiene il lato Rust
		await page.reload();
		await expect(campo(page)).toBeVisible();
		const dopo = await contiDellAi(page, 'clic');
		await expect(rigaConto(dopo.conti, 'Studio')).toBeVisible();
		expect(errori).toEqual([]);
	});

	test('«Rimuovi»: Annulla non toglie niente; «Rimuovi l’account» lo toglie, e il fuoco va ad «Aggiungi un account»', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
		const d = page.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' });
		await expect(d).toContainText(
			"Reasonance smette di usarlo e dimentica l'accesso che aveva. L'account resta dov'è e lo puoi collegare di nuovo."
		);
		await expect(d.getByRole('button', { name: 'Annulla' })).toBeFocused();
		await foto(page, PERSONA, '07-rimuovi');
		await d.getByRole('button', { name: 'Annulla' }).click();
		await expect(d).toBeHidden();
		expect(await chiamate(page, 'cli_profilo_togli')).toHaveLength(0);
		await expect(conti.locator('.imp-riga')).toHaveCount(3);

		await conti.getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
		await d.getByRole('button', { name: "Rimuovi l'account" }).click();
		await expect(d).toBeHidden();
		await expect(conti.locator('.imp-riga')).toHaveCount(2);
		await expect(rigaConto(conti, 'lavoro@studio.it')).toHaveCount(0);
		await expect(
			conti.getByRole('button', { name: 'Aggiungi un account di Claude' })
		).toBeFocused();
		const tolti = await chiamate(page, 'cli_profilo_togli');
		expect(tolti).toHaveLength(1);
		expect(tolti[0]!.args).toEqual({ cli: 'claude', profile: LAVORO });
		expect(errori).toEqual([]);
	});

	test('«Rimuovi» che non riesce: l’account resta in elenco e si può riprovare', async ({
		page
	}) => {
		const errori = await apri(page, {
			...TRE,
			account: {
				claude: {
					...TRE.account!['claude']!,
					togliRotto: 'non riesco a cancellare la cartella dell’account: Permission denied'
				}
			}
		});
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
		const d = page.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' });
		await d.getByRole('button', { name: "Rimuovi l'account" }).click();
		// come «Aggiungi» che non riesce (D23): la causa in parole semplici, che cosa resta com'era, e «Vedi i dettagli»
		await expect(d.getByRole('alert')).toContainText(
			"Non sono riuscito a rimuovere lavoro@studio.it: Reasonance non può scrivere nella sua cartella. L'account è ancora qui."
		);
		await expect(d.getByRole('alert')).not.toContainText('Permission denied');
		await expect(d.getByRole('button', { name: 'Vedi i dettagli' })).toBeFocused();
		await expect(d).toBeVisible();
		await expect(conti.locator('.imp-riga')).toHaveCount(3);
		await expect(d.getByRole('button', { name: "Rimuovi l'account" })).toBeEnabled();
		await foto(page, PERSONA, '13-rimuovi-non-riesce');
		// i dettagli stanno nel registro: la conferma si chiude e le Impostazioni vanno alla sua riga
		await d.getByRole('button', { name: 'Vedi i dettagli' }).click();
		await expect(d).toBeHidden();
		const reg = page.getByRole('dialog', { name: 'Impostazioni' }).getByRole('region', {
			name: 'Registro'
		});
		await expect(reg.locator('.registro__riga[data-indicata] .registro__vero')).toContainText(
			'Permission denied'
		);
		expect(errori).toEqual([]);
	});

	test('«Cambia nome» che non riesce: la causa in parole e «Vedi i dettagli»; il campo non è segnato come sbagliato', async ({
		page
	}) => {
		const errori = await apri(page, {
			...TRE,
			account: {
				claude: { ...TRE.account!['claude']!, nomeRotto: 'Permission denied (os error 13)' }
			}
		});
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Cambia nome di lavoro@studio.it' }).click();
		const d = page.getByRole('dialog', { name: 'Come chiami questo account?' });
		const nome = d.getByRole('textbox', { name: "Nome dell'account" });
		await nome.fill('Studio');
		await d.getByRole('button', { name: 'Cambia nome' }).click();
		await expect(d.getByRole('alert')).toContainText(
			"Non sono riuscito a salvare il nome: Reasonance non può scrivere nella sua cartella. Il nome è rimasto com'era."
		);
		await expect(nome).not.toHaveAttribute('aria-invalid', 'true');
		await expect(d.getByRole('button', { name: 'Vedi i dettagli' })).toBeFocused();
		await expect(d).toBeVisible();
		await foto(page, PERSONA, '14-nome-non-riesce');
		await d.getByRole('button', { name: 'Vedi i dettagli' }).click();
		await expect(d).toBeHidden();
		await expect(
			page
				.getByRole('dialog', { name: 'Impostazioni' })
				.getByRole('region', { name: 'Registro' })
				.locator('.registro__riga[data-indicata] .registro__vero')
		).toContainText('Permission denied');
		// il nome non è cambiato: il lato Rust non ha scritto niente e l'elenco è com'era
		await page
			.getByRole('dialog', { name: 'Impostazioni' })
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'La tua AI' })
			.click();
		await expect(rigaConto(conti, 'lavoro@studio.it')).toBeVisible();
		expect(errori).toEqual([]);
	});

	test('una chat il cui account è stato rimosso: resta da leggere, senza campo, e si apre una chat nuova', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const menu = await menuChiLavora(page, 'clic');
		await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).click();
		await avvia(page, 'Fammi una pagina');
		await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
			'aria-busy',
			'false',
			{ timeout: 15_000 }
		);
		// la persona toglie quell'account dalle Impostazioni, e torna alla chat
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
		await page
			.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' })
			.getByRole('button', { name: "Rimuovi l'account" })
			.click();
		await page.keyboard.press('Escape');
		const scheda = page.locator('.conversazione__campo .errore-scheda');
		await expect(scheda).toContainText("L'account di questa chat non c'è più.");
		await expect(scheda).toContainText(
			'Puoi rileggere questa chat; per continuare apri una chat nuova.'
		);
		await expect(campo(page)).toHaveCount(0);
		// non si sa chi era: la frase dice «Claude» e basta
		await expect(dove(page)).toContainText('con Claude');
		await expect(dove(page)).not.toContainText('lavoro@studio.it');
		await foto(page, PERSONA, '08-account-rimosso');
		// la risposta resta da rileggere, e non si può rifare con un account che non c'è
		await expect(page.getByText(/Fatto: la pagina è pronta/).first()).toBeVisible();
		await scheda.getByRole('button', { name: 'Apri una chat nuova' }).click();
		await expect(campo(page)).toBeVisible();
		expect(errori).toEqual([]);
	});

	test('tolto l’account della chat, con le Impostazioni aperte dal campo: chiuse, il fuoco va su «Apri una chat nuova»', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const menu = await menuChiLavora(page, 'clic');
		await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).click();
		await avvia(page, 'Fammi una pagina');
		await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
			'aria-busy',
			'false',
			{ timeout: 15_000 }
		);
		// Ctrl + virgola dal campo: chiuse le Impostazioni il fuoco tornerebbe al campo, che con l'account tolto non c'è più
		await campo(page).focus();
		await page.keyboard.press('Control+,');
		const imp = page.getByRole('dialog', { name: 'Impostazioni' });
		await expect(imp).toBeVisible();
		await imp
			.getByRole('navigation', { name: 'Sezioni' })
			.getByRole('button', { name: 'La tua AI' })
			.click();
		await imp.getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
		await page
			.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' })
			.getByRole('button', { name: "Rimuovi l'account" })
			.click();
		await page.keyboard.press('Escape');
		await expect(imp).toBeHidden();
		const nuova = page.locator('.conversazione__campo').getByRole('button', {
			name: 'Apri una chat nuova'
		});
		await expect(nuova).toBeVisible();
		// prima il fuoco cadeva sul corpo della pagina (giudizio 8)
		await expect(nuova).toBeFocused();
		expect(errori).toEqual([]);
	});

	test('il limite e l’accesso perso dicono di quale account si parla, e «Collega» si apre su di lui', async ({
		page
	}) => {
		const errori = await apri(page, { ...TRE, limiteDUso: true });
		const menu = await menuChiLavora(page, 'clic');
		await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).click();
		await avvia(page, 'Fammi una pagina');
		const scheda = page.locator('.errore-scheda').last();
		await expect(scheda).toContainText(
			"Hai raggiunto il limite dell'account lavoro@studio.it con Claude."
		);
		await expect(scheda).toContainText(
			"Intanto puoi continuare con un altro account, o con un'altra AI, in una chat nuova."
		);
		await foto(page, PERSONA, '09-limite');
		expect(errori).toEqual([]);
	});

	test('l’accesso perso nomina l’account; «Collega» si apre sul suo, e «Riprova la stessa domanda» riparte da lì', async ({
		page
	}) => {
		const errori = await apri(page, { ...TRE, accessoPerso: true });
		const menu = await menuChiLavora(page, 'clic');
		await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).click();
		await avvia(page, 'Fammi una pagina');
		const scheda = page.locator('.errore-scheda').last();
		await expect(scheda).toContainText("Claude ha perso l'accesso con lavoro@studio.it.");
		// la frase nomina l'account: «Collegalo» (con l'AI sola sarebbe «Collegala», `accesso-perso.spec.ts`)
		await expect(scheda).toContainText('Collegalo di nuovo e riprova la stessa domanda.');
		await foto(page, PERSONA, '10-accesso-perso');
		await scheda.getByRole('button', { name: 'Collega Claude' }).click();
		// un account che c'è già e va ricollegato: parole che lo nominano, non quelle di un account nuovo (P19)
		const f = page.getByRole('dialog', { name: 'Collega lavoro@studio.it' });
		await expect(f).toBeVisible();
		await expect(f).toContainText('Accedi di nuovo con lavoro@studio.it.');
		await expect(f).not.toContainText('vuoi aggiungere');
		await f.getByRole('button', { name: 'Apri la pagina' }).click();
		await f.getByRole('textbox', { name: "Il codice della pagina d'accesso" }).fill('4/0Ab-codice');
		await f.getByRole('button', { name: 'Collega', exact: true }).click();
		// il login è dell'account della chat, non di quello di sempre
		const avvii = await chiamate(page, 'cli_login_start');
		expect(avvii.at(-1)!.args).toMatchObject({ cli: 'claude', profile: LAVORO });
		await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
		await expect(f).toContainText(
			'lavoro@studio.it è di nuovo collegato. Ora puoi riprovare la stessa domanda.'
		);
		expect(errori).toEqual([]);
	});

	test('«Collega» dal menu: un account senza accesso si collega dal suo posto, e la chat nuova non lo sceglie da sola', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const menu = await menuChiLavora(page, 'clic');
		await menu.getByRole('button', { name: /da collegare · Account 3/ }).click();
		const f = page.getByRole('dialog', { name: 'Collega Account 3' });
		await expect(f).toBeVisible();
		await f.getByRole('button', { name: 'Apri la pagina' }).click();
		await f.getByRole('textbox', { name: "Il codice della pagina d'accesso" }).fill('4/0Ab-x');
		await f.getByRole('button', { name: 'Collega', exact: true }).click();
		// non aveva mai avuto un indirizzo: alla fine lo dice come per un account nuovo
		await expect(f).toContainText('studio@rossi.it è collegato');
		const avvii = await chiamate(page, 'cli_login_start');
		expect(avvii[0]!.args).toMatchObject({ cli: 'claude', profile: SENZA });
		expect(errori).toEqual([]);
	});

	test('«Collega» dal menu a chat cominciata: la chat resta com’è, e la frase dice ancora con quale account lavora', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const menu = await menuChiLavora(page, 'clic');
		await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).click();
		await avvia(page, 'Fammi una pagina');
		await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
			'aria-busy',
			'false',
			{ timeout: 15_000 }
		);
		const dopo = await menuChiLavora(page, 'clic');
		await dopo.getByRole('button', { name: /da collegare · Account 3/ }).click();
		const f = page.getByRole('dialog', { name: 'Collega Account 3' });
		await expect(f).toBeVisible();
		// dietro Collega la chat è quella di prima, non una nuova con l'account di sempre nella frase
		await expect(dove(page)).toContainText('Claude · lavoro@studio.it');
		await expect(page.getByRole('list', { name: 'La conversazione' })).toContainText(
			'Fammi una pagina'
		);
		await foto(page, PERSONA, '15-collega-dal-menu-a-chat-cominciata');
		await page.keyboard.press('Escape');
		await expect(f).toBeHidden();
		await expect(dove(page)).toContainText('Claude · lavoro@studio.it');
		expect(await chiamate(page, 'agent_start')).toHaveLength(1);
		expect(errori).toEqual([]);
	});

	test('quello di sempre senza accesso ma un account aggiunto sì: si entra, l’AI è pronta e la chat parte con l’account che c’è', async ({
		page
	}) => {
		const errori = await apri(page, {
			cli: { claude: { installata: true, collegata: false } },
			account: {
				claude: {
					aggiunti: [{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' }]
				}
			}
		});
		// la chat nuova parte con l'unico account pronto; quello di sempre è «da collegare»
		await expect(dove(page)).toContainText('Claude · lavoro@studio.it');
		const menu = await menuChiLavora(page, 'clic');
		await expect(menu).toContainText('da collegare · Account del computer');
		await page.keyboard.press('Escape');
		const { imp, conti } = await contiDellAi(page, 'clic');
		await expect(imp.locator('.ai-riga').filter({ hasText: 'Claude Code' })).toHaveAttribute(
			'data-stato',
			'pronta'
		);
		const base = rigaConto(conti, 'Account del computer');
		await expect(base).toContainText("Serve l'accesso.");
		// il suo «Collega» non è «un altro account»; con più account anche quello di sempre si nomina come gli altri (P21)
		await base.getByRole('button', { name: 'Collega Account del computer' }).click();
		const fb = page.getByRole('dialog', { name: 'Collega Account del computer' });
		await expect(fb).toBeVisible();
		await expect(fb).toContainText(
			"Accedi con l'account che vuoi collegare a «Account del computer»."
		);
		await expect(fb).not.toContainText('vuoi aggiungere');
		await page.keyboard.press('Escape');
		await page.keyboard.press('Escape');
		await avvia(page, 'Fammi una pagina');
		await expect(page.getByRole('list', { name: 'La conversazione' })).toHaveAttribute(
			'aria-busy',
			'false',
			{ timeout: 15_000 }
		);
		expect((await chiamate(page, 'agent_start'))[0]!.args).toMatchObject({ profile: LAVORO });
		expect(errori).toEqual([]);
	});

	test('le altre AI non hanno la riga degli account: solo quelle che dicono come si sceglie la loro cartella', async ({
		page
	}) => {
		const errori = await apri(page, {
			cli: {
				claude: { installata: true, collegata: true },
				codex: { installata: true, collegata: true },
				antigravity: { installata: true, collegata: true }
			}
		});
		const imp = await contiDellAi(page, 'clic');
		await expect(imp.imp.getByRole('group', { name: 'Account di Codex' })).toBeVisible();
		await expect(imp.imp.getByRole('group', { name: /^Account di Antigravity/ })).toHaveCount(0);
		// Codex non dice chi è: «Account del computer»
		const codex = imp.imp.getByRole('group', { name: 'Account di Codex' });
		await expect(rigaConto(codex, 'Account del computer')).toContainText(
			'già collegato sul computer'
		);
		expect((await chiamate(page, 'cli_account')).every((c) => c.args?.['cli'] === 'claude')).toBe(
			true
		);
		expect(errori).toEqual([]);
	});

	// ── l'account di sempre come gli altri (F22, P21, terzo giudizio): una regola sola, per ogni account e per ogni lettura ──
	// Il difetto: ricollegando l'account di sempre con il browser su un altro account già presente nascevano due righe uguali,
	// l'indirizzo di prima spariva, e le chat dell'account di sempre passavano in silenzio a un altro abbonamento (e il vero account
	// aggiunto restava bloccato, «c'è già»).
	const ricordaConti = (page: Page) =>
		page.addInitScript(() => {
			if (!localStorage.getItem('reasonance-account-noti'))
				localStorage.setItem(
					'reasonance-account-noti',
					JSON.stringify({
						'claude|': { email: 'marta@casa.it', plan: 'pro', organization: null },
						'claude|p-2f9a1c00': { email: 'lavoro@studio.it', plan: 'max', organization: null }
					})
				);
		});
	/**
	 * L'account di sempre ha perso l'accesso (marta@casa.it: si ricorda), lavoro@studio.it è collegato. «Collega» sull'account di sempre
	 * dà `primo` (il login che il browser ha), e se la persona accede di nuovo `poi`.
	 */
	const BASE_PERSO = (
		primo: { email: string; piano: string },
		poi?: { email: string; piano: string }
	): Computer => ({
		cli: { claude: { installata: true, collegata: false } },
		account: {
			claude: {
				base: { email: 'marta@casa.it', piano: 'pro' },
				aggiunti: [{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' }],
				baseDopoCollegamento: { ...primo, ...(poi ? { seguenti: [poi] } : {}) }
			}
		}
	});
	/** Marta (di sempre) e lavoro@studio.it sono collegati; poi un login cambia fuori da Reasonance (`__loginDi`). */
	const DUE_PRONTI: Computer = {
		cli: { claude: { installata: true, collegata: true } },
		account: {
			claude: {
				base: { email: 'marta@casa.it', piano: 'pro' },
				aggiunti: [{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' }]
			}
		}
	};
	const loginDi = (page: Page, id: string | null, email: string, piano: string) =>
		page.evaluate(
			([i, e, p]) =>
				(
					window as unknown as {
						__loginDi: (c: string, i: string | null, e: string, p: string) => void;
					}
				).__loginDi('claude', i, e, p),
			[id, email, piano] as const
		);

	test('l’account di sempre ricollegato con l’indirizzo di un altro account: resta «Serve l’accesso.», niente doppione, e l’altro account resta in uso', async ({
		page
	}) => {
		await ricordaConti(page);
		const errori = await apri(
			page,
			BASE_PERSO(
				{ email: 'lavoro@studio.it', piano: 'max' },
				{ email: 'marta@casa.it', piano: 'pro' }
			)
		);
		const { conti } = await contiDellAi(page, 'clic');
		await expect(rigaConto(conti, 'marta@casa.it')).toContainText("Serve l'accesso.");
		// con più account anche quello di sempre ha parole che lo nominano
		await conti.getByRole('button', { name: 'Collega marta@casa.it' }).click();
		const f = page.getByRole('dialog', { name: 'Collega marta@casa.it' });
		await expect(f).toContainText(
			'Accedi di nuovo con marta@casa.it. Se nel browser hai già effettuato l’accesso con un altro account, cambia account prima di continuare.'
		);
		await accedi(f);
		const errore = f.locator('.passo-c[data-stato="errore"]');
		await expect(errore).toContainText(
			"Hai fatto l'accesso con lavoro@studio.it, che c'è già tra i tuoi account di Claude. marta@casa.it è ancora da collegare."
		);
		await expect(errore).not.toContainText("non l'ho aggiunto di nuovo");
		await expect(f.getByRole('button', { name: 'Accedi di nuovo' })).toBeFocused();
		await expect(f.locator('.passo-c[data-stato="collegata"]')).toHaveCount(0);
		await foto(page, PERSONA, '40-di-sempre-indirizzo-di-un-altro');
		// l'account di sempre non si usa e dice perché; l'altro, che ha il suo login, resta in uso (non è «doppio» di quello di sempre)
		await expect(rigaConto(conti, 'lavoro@studio.it')).toHaveCount(1);
		await expect(rigaConto(conti, 'marta@casa.it')).toContainText(
			"Serve l'accesso. È collegato con lavoro@studio.it, che c'è già."
		);
		await expect(rigaConto(conti, 'marta@casa.it')).not.toContainText('già collegato sul computer');
		await expect(
			rigaConto(conti, 'marta@casa.it').getByRole('button', { name: /^Rimuovi/ })
		).toHaveCount(0);
		await expect(rigaConto(conti, 'lavoro@studio.it')).toContainText('Abbonamento Max');
		expect(await chiamate(page, 'cli_profilo_togli')).toHaveLength(0);
		expect(await chiamate(page, 'cli_profilo_nuovo')).toHaveLength(0);
		// «Vedi i dettagli»: il registro dice che è l'account di sempre e che la CLI è collegata a quell'indirizzo anche fuori da Reasonance
		await f.getByRole('button', { name: 'Vedi i dettagli' }).click();
		const reg = page
			.getByRole('dialog', { name: 'Impostazioni' })
			.getByRole('region', { name: 'Registro' });
		await expect(reg.locator('.registro__riga[data-indicata] .registro__vero')).toContainText(
			'«marta@casa.it» resta da collegare e Reasonance non lo usa'
		);
		await page.keyboard.press('Escape');
		// il menu: è «da collegare», e la chat nuova prende l'account che si usa
		await page.keyboard.press('Escape');
		await expect(f).toBeHidden();
		await page.keyboard.press('Escape');
		const menu = await menuChiLavora(page, 'clic');
		await expect(menu).toContainText('da collegare · marta@casa.it');
		await expect(menu).not.toContainText('pronta · marta@casa.it');
		await expect(menu).toContainText('pronta · lavoro@studio.it');
		await page.keyboard.press('Escape');
		await expect(dove(page)).toContainText('lavoro@studio.it');
		// la prima domanda parte con lavoro@studio.it, mai con l'account di sempre
		await avvia(page, 'Fammi una pagina');
		await expect.poll(async () => (await chiamate(page, 'agent_start')).length).toBe(1);
		expect((await chiamate(page, 'agent_start'))[0]!.args?.['profile']).toBe(LAVORO);
		expect(errori).toEqual([]);
	});

	test('…e al riavvio l’account di sempre non torna «pronto»; rifatto l’accesso giusto, sì', async ({
		page
	}) => {
		await ricordaConti(page);
		const errori = await apri(
			page,
			BASE_PERSO(
				{ email: 'lavoro@studio.it', piano: 'max' },
				{ email: 'marta@casa.it', piano: 'pro' }
			)
		);
		let { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Collega marta@casa.it' }).click();
		const f = page.getByRole('dialog', { name: 'Collega marta@casa.it' });
		await accedi(f);
		await expect(f.locator('.passo-c[data-stato="errore"]')).toBeVisible();
		await page.reload();
		await expect(campo(page)).toBeVisible();
		({ conti } = await contiDellAi(page, 'clic'));
		await expect(rigaConto(conti, 'marta@casa.it')).toContainText(
			"Serve l'accesso. È collegato con lavoro@studio.it, che c'è già."
		);
		await expect(rigaConto(conti, 'lavoro@studio.it')).toContainText('Abbonamento Max');
		await expect(rigaConto(conti, 'lavoro@studio.it')).toHaveCount(1);
		// la persona cambia il browser e ricollega: l'account di sempre è di nuovo collegato, e la riga non dice più niente
		await conti.getByRole('button', { name: 'Collega marta@casa.it' }).click();
		const g = page.getByRole('dialog', { name: 'Collega marta@casa.it' });
		await accedi(g);
		await expect(g.locator('.passo-c[data-stato="collegata"]')).toContainText(
			'marta@casa.it è di nuovo collegato.'
		);
		await g.getByRole('button', { name: 'Fatto' }).click();
		({ conti } = await contiDellAi(page, 'clic'));
		await expect(rigaConto(conti, 'marta@casa.it')).toContainText(
			'Abbonamento Pro · già collegato sul computer'
		);
		await expect(rigaConto(conti, 'marta@casa.it')).not.toContainText('È collegato con');
		expect(errori).toEqual([]);
	});

	test('l’account di sempre con un indirizzo che non è quello di prima: Collega chiede, senza risposta non si usa, e «Usa …» lo cambia', async ({
		page
	}) => {
		await ricordaConti(page);
		const errori = await apri(page, BASE_PERSO({ email: 'nuovo@altro.it', piano: 'pro' }));
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Collega marta@casa.it' }).click();
		const f = page.getByRole('dialog', { name: 'Collega marta@casa.it' });
		await accedi(f);
		const errore = f.locator('.passo-c[data-stato="errore"]');
		await expect(errore).toContainText(
			"Hai fatto l'accesso con nuovo@altro.it, ma questo account era marta@casa.it."
		);
		await expect(errore).toContainText(
			"Se lo usi al suo posto, le chat di questo account useranno l'abbonamento di nuovo@altro.it."
		);
		await expect(errore.locator('.comando')).toHaveText([
			'Accedi di nuovo',
			'Usa nuovo@altro.it',
			'Vedi i dettagli'
		]);
		await expect(f.getByRole('button', { name: 'Accedi di nuovo' })).toBeFocused();
		await foto(page, PERSONA, '41-di-sempre-indirizzo-diverso');
		// senza risposta (Esc) resta com'era e non si usa; la riga lo dice
		await page.keyboard.press('Escape');
		await expect(f).toBeHidden();
		await expect(rigaConto(conti, 'marta@casa.it')).toContainText(
			"Serve l'accesso. È collegato con nuovo@altro.it, ma era marta@casa.it."
		);
		// ci si torna: «Usa nuovo@altro.it» lo cambia, e Collega lo dice
		await conti.getByRole('button', { name: 'Collega marta@casa.it' }).click();
		await accedi(f);
		await f.getByRole('button', { name: 'Usa nuovo@altro.it' }).click();
		await expect(f.locator('.passo-c[data-stato="collegata"]')).toContainText(
			'nuovo@altro.it è collegato al posto di marta@casa.it.'
		);
		await f.getByRole('button', { name: 'Fatto' }).click();
		await expect(rigaConto(conti, 'nuovo@altro.it')).toContainText(
			'Abbonamento Pro · già collegato sul computer'
		);
		await expect(rigaConto(conti, 'marta@casa.it')).toHaveCount(0);
		expect(await chiamate(page, 'cli_models')).not.toHaveLength(0);
		expect(errori).toEqual([]);
	});

	test('«Ricontrolla»: il login dell’account di sempre è cambiato fuori da Reasonance e il browser era su un altro account già presente: la chat non passa in silenzio all’altro abbonamento', async ({
		page
	}) => {
		await ricordaConti(page);
		const errori = await apri(page, DUE_PRONTI);
		await expect(dove(page)).toContainText('marta@casa.it');
		// la prima domanda parte con quello di sempre; la chat ci resta
		await avvia(page, 'Fammi una pagina');
		await expect.poll(async () => (await chiamate(page, 'agent_start')).length).toBe(1);
		expect((await chiamate(page, 'agent_start'))[0]!.args?.['profile'] ?? null).toBeNull();
		// la risposta è finita (il campo si riapre): «Rifai» c'è solo a turno finito
		await expect(page.getByRole('button', { name: /^Rifai/ })).toBeVisible();
		await expect(campo(page)).toBeEnabled();
		// `claude /login` nel terminale, con il browser su lavoro@studio.it
		await loginDi(page, null, 'lavoro@studio.it', 'max');
		const { imp, conti } = await contiDellAi(page, 'clic');
		await imp.getByRole('button', { name: 'Ricontrolla', exact: true }).click();
		await expect(rigaConto(conti, 'marta@casa.it')).toContainText(
			"Serve l'accesso. È collegato con lavoro@studio.it, che c'è già."
		);
		await expect(rigaConto(conti, 'lavoro@studio.it')).toHaveCount(1);
		await expect(rigaConto(conti, 'lavoro@studio.it')).toContainText('Abbonamento Max');
		await foto(page, PERSONA, '42-ricontrolla-di-sempre-di-un-altro');
		await page.keyboard.press('Escape');
		await expect(imp).toBeHidden();
		// la stessa chat, con l'account di sempre: non parte (spenderebbe l'abbonamento di lavoro con il nome di marta)
		const prima =
			(await chiamate(page, 'agent_send')).length + (await chiamate(page, 'agent_start')).length;
		await campo(page).fill('Un’altra cosa');
		await campo(page).press('Enter');
		const scheda = page.locator('.errore-scheda').last();
		await expect(scheda).toContainText("Claude ha perso l'accesso con marta@casa.it.");
		await expect(scheda).toContainText('Collegalo di nuovo e riprova la stessa domanda.');
		expect(
			(await chiamate(page, 'agent_send')).length + (await chiamate(page, 'agent_start')).length
		).toBe(prima);
		await foto(page, PERSONA, '43-chat-di-sempre-non-in-uso');
		expect(errori).toEqual([]);
	});

	test('con un solo account chi cambia login dal terminale non si trova fermato: niente da confondere, niente cambia', async ({
		page
	}) => {
		const errori = await apri(page, UNO);
		await loginDi(page, null, 'altro@esempio.it', 'pro');
		const { imp, conti } = await contiDellAi(page, 'clic');
		await imp.getByRole('button', { name: 'Ricontrolla', exact: true }).click();
		await expect(rigaConto(conti, 'altro@esempio.it')).toContainText(
			'Abbonamento Pro · già collegato sul computer'
		);
		await expect(conti).not.toContainText('Serve l’accesso');
		await expect(conti).not.toContainText('È collegato con');
		expect(errori).toEqual([]);
	});

	test('Collega non dice «collegato» finché non ha controllato con quale account: se la CLI risponde piano lo dice, e alla risposta dice l’indirizzo che non torna', async ({
		page
	}) => {
		await ricordaLavoro(page);
		const errori = await apri(page, {
			...PERSO({ email: 'marta@casa.it', piano: 'pro' }),
			account: {
				claude: {
					...PERSO({ email: 'marta@casa.it', piano: 'pro' }).account!['claude']!,
					accountLento: 6500
				}
			}
		});
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Collega lavoro@studio.it' }).click();
		const f = page.getByRole('dialog', { name: 'Collega lavoro@studio.it' });
		await accedi(f);
		const passo = f.locator('.passo-c[data-stato="ora"]');
		await expect(passo).toContainText("L'accesso c'è. Controllo con quale account l'hai fatto.");
		await foto(page, PERSONA, '44-collega-controlla-con-quale-account');
		// niente comandi e niente «collegata» mentre la CLI non ha risposto
		await expect(passo.getByRole('button')).toHaveCount(0);
		await expect(f.locator('.passo-c[data-stato="collegata"]')).toHaveCount(0);
		await expect(passo).not.toContainText('Ci sta mettendo più del solito.');
		// più del solito: lo dice, di seguito
		await expect(passo).toContainText('Ci sta mettendo più del solito.', { timeout: 8000 });
		await expect(f.locator('.passo-c[data-stato="collegata"]')).toHaveCount(0);
		await foto(page, PERSONA, '45-collega-controlla-piu-del-solito');
		// alla risposta: l'indirizzo non torna, e Collega lo dice sullo stesso passo
		await expect(f.locator('.passo-c[data-stato="errore"]')).toContainText(
			"Hai fatto l'accesso con marta@casa.it, che c'è già tra i tuoi account di Claude. lavoro@studio.it è ancora da collegare.",
			{ timeout: 10000 }
		);
		await expect(f.getByRole('button', { name: 'Accedi di nuovo' })).toBeFocused();
		expect(errori).toEqual([]);
	});

	test('chiudere Collega mentre controlla non cambia niente: se poi l’indirizzo non torna, la riga dice perché', async ({
		page
	}) => {
		await ricordaLavoro(page);
		const base = PERSO({ email: 'marta@casa.it', piano: 'pro' });
		const errori = await apri(page, {
			...base,
			account: { claude: { ...base.account!['claude']!, accountLento: 4000 } }
		});
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Collega lavoro@studio.it' }).click();
		const f = page.getByRole('dialog', { name: 'Collega lavoro@studio.it' });
		await accedi(f);
		await expect(f).toContainText("L'accesso c'è. Controllo con quale account l'hai fatto.");
		await page.keyboard.press('Escape'); // chiude Collega, non le Impostazioni
		await expect(f).toBeHidden();
		await expect(rigaConto(conti, 'lavoro@studio.it')).toBeVisible();
		// la CLI risponde dopo: l'account non si usa, e la riga lo dice (non resta un «Serve l'accesso.» senza una parola)
		await expect(rigaConto(conti, 'lavoro@studio.it')).toContainText(
			"Serve l'accesso. È collegato con marta@casa.it, che c'è già.",
			{ timeout: 8000 }
		);
		await expect(rigaConto(conti, 'marta@casa.it')).toHaveCount(1);
		expect(errori).toEqual([]);
	});

	test('Collega sull’account di sempre con una CLI lenta: una chat partita mentre controlla aspetta il giudizio e non usa il login di un altro (giudizio-373-quater)', async ({
		page
	}) => {
		await ricordaConti(page);
		const base = BASE_PERSO({ email: 'lavoro@studio.it', piano: 'max' });
		const errori = await apri(page, {
			...base,
			account: { claude: { ...base.account!['claude']!, accountLento: 4000 } }
		});
		const { conti } = await contiDellAi(page, 'clic');
		await conti.getByRole('button', { name: 'Collega marta@casa.it' }).click();
		const f = page.getByRole('dialog', { name: 'Collega marta@casa.it' });
		await accedi(f);
		await expect(f).toContainText("L'accesso c'è. Controllo con quale account l'hai fatto.");
		// chiude Collega e le Impostazioni mentre controlla, e scrive subito
		await page.keyboard.press('Escape');
		await expect(f).toBeHidden();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog', { name: 'Impostazioni' })).toBeHidden();
		const partenze = (await chiamate(page, 'agent_start')).length;
		await avvia(page, 'Fammi una pagina');
		// alla risposta della CLI l'account di sempre non si usa: la chat non parte con il login di lavoro, e lo dice
		await expect(page.locator('.errore-scheda').last()).toContainText("Claude ha perso l'accesso", {
			timeout: 10000
		});
		expect(await chiamate(page, 'agent_start')).toHaveLength(partenze);
		expect(errori).toEqual([]);
	});
});

test.describe('telefono', () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		reducedMotion: 'reduce'
	});

	test('al tocco: gli account nelle Impostazioni, la scelta nel menu, nessuna pagina che scorre di lato', async ({
		page
	}) => {
		const errori = await apri(page, TRE);
		const { conti } = await contiDellAi(page, 'tocco');
		await expect(rigaConto(conti, 'lavoro@studio.it')).toBeVisible();
		await foto(page, PERSONA, '20-telefono-impostazioni');
		await page
			.getByRole('dialog', { name: 'Impostazioni' })
			.getByRole('button', { name: 'Chiudi' })
			.tap();
		await expect(dove(page)).toContainText('Claude · marta@casa.it');
		const menu = await menuChiLavora(page, 'tocco');
		await menu.getByRole('button', { name: /pronta · lavoro@studio\.it/ }).tap();
		await expect(dove(page)).toContainText('Claude · lavoro@studio.it');
		const largo = await page.evaluate(
			() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
		);
		expect(largo, 'la pagina scorre di lato').toBe(false);
		await foto(page, PERSONA, '21-telefono-chat');
		expect(errori).toEqual([]);
	});

	test('al tocco: ricollegare un account con l’indirizzo di un altro («Accedi di nuovo») e con un indirizzo nuovo («Usa …»), tutto raggiungibile e senza scorrere di lato', async ({
		page
	}) => {
		const PERSO_TOCCO: Computer = {
			cli: { claude: { installata: true, collegata: true } },
			account: {
				claude: {
					base: { email: 'marta@casa.it', piano: 'pro' },
					aggiunti: [{ id: LAVORO, collegato: false, email: 'lavoro@studio.it', piano: 'max' }],
					dopoCollegamento: {
						email: 'marta@casa.it',
						piano: 'pro',
						sostituisce: true,
						// il secondo accesso (browser cambiato) dà un indirizzo che non è né di marta né quello di prima
						seguenti: [{ email: 'nuovo@altro.it', piano: 'pro' }]
					}
				}
			}
		};
		await page.addInitScript(() => {
			if (!localStorage.getItem('reasonance-account-noti'))
				localStorage.setItem(
					'reasonance-account-noti',
					JSON.stringify({
						'claude|p-2f9a1c00': { email: 'lavoro@studio.it', plan: 'max', organization: null }
					})
				);
		});
		const errori = await apri(page, PERSO_TOCCO);
		const { conti } = await contiDellAi(page, 'tocco');
		await conti.getByRole('button', { name: 'Collega lavoro@studio.it' }).tap();
		const f = page.getByRole('dialog', { name: 'Collega lavoro@studio.it' });
		await f.getByRole('button', { name: 'Apri la pagina' }).tap();
		await f.getByRole('textbox', { name: "Il codice della pagina d'accesso" }).fill('4/0Ab-tocco');
		await f.getByRole('button', { name: 'Collega', exact: true }).tap();
		const errore = f.locator('.passo-c[data-stato="errore"]');
		await expect(errore).toContainText("Hai fatto l'accesso con marta@casa.it");
		await foto(page, PERSONA, '22-telefono-indirizzo-di-un-altro');
		// il comando si raggiunge: sta in vista e nessun altro lo copre
		for (const nome of ['Accedi di nuovo', 'Vedi i dettagli']) {
			const b = f.getByRole('button', { name: nome });
			await b.scrollIntoViewIfNeeded();
			const libero = await b.evaluate((el) => {
				const r = el.getBoundingClientRect();
				const sopra = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				return !!sopra && (el === sopra || el.contains(sopra));
			});
			expect(libero, `${nome}: il comando è coperto`).toBe(true);
		}
		await f.getByRole('button', { name: 'Accedi di nuovo' }).tap();
		await f.getByRole('button', { name: 'Apri la pagina' }).tap();
		await f
			.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
			.fill('4/0Ab-tocco-2');
		await f.getByRole('button', { name: 'Collega', exact: true }).tap();
		// la seconda volta dà un indirizzo che non è di nessuno: Collega chiede
		await expect(errore).toContainText(
			"Hai fatto l'accesso con nuovo@altro.it, ma questo account era lavoro@studio.it."
		);
		await foto(page, PERSONA, '23-telefono-indirizzo-diverso');
		await f.getByRole('button', { name: 'Usa nuovo@altro.it' }).tap();
		await expect(f.locator('.passo-c[data-stato="collegata"]')).toContainText(
			'nuovo@altro.it è collegato al posto di lavoro@studio.it.'
		);
		await f.getByRole('button', { name: 'Fatto' }).tap();
		const largo = await page.evaluate(
			() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
		);
		expect(largo, 'la pagina scorre di lato').toBe(false);
		expect(errori).toEqual([]);
	});

	test('un nome di 40 caratteri e un indirizzo lungo: la frase, il menu e le Impostazioni vanno a capo, niente scorre di lato', async ({
		page
	}) => {
		const lungo =
			'dipartimento.di.filosofia.e.comunicazione.molto.lungo@universita-degli-studi.example.it';
		const errori = await apri(page, {
			...TRE,
			account: {
				claude: {
					...TRE.account!['claude']!,
					base: { email: lungo, piano: 'pro' },
					aggiunti: [
						{
							id: LAVORO,
							collegato: true,
							email: 'lavoro@studio.it',
							piano: 'max',
							nome: 'Studio legale Rossi e Associati di Bol'
						}
					]
				}
			}
		});
		const senzaLato = async (dove: string) =>
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
				),
				`${dove}: la pagina scorre di lato`
			).toBe(false);
		await senzaLato('la chat');
		await expect(dove(page)).toContainText(lungo);
		const menu = await menuChiLavora(page, 'tocco');
		await expect(menu).toContainText('Studio legale Rossi e Associati di Bol');
		await senzaLato('il menu');
		await foto(page, PERSONA, '22-telefono-nomi-lunghi-menu');
		await page.keyboard.press('Escape');
		const { conti } = await contiDellAi(page, 'tocco');
		await expect(conti).toContainText(lungo);
		await senzaLato('le Impostazioni');
		// ogni riga sta dentro la finestra: nessun testo esce dal suo bordo destro
		const fuori = await conti.evaluate((el) => {
			const limite = el.getBoundingClientRect().right + 1;
			return [...el.querySelectorAll('.imp-riga *')]
				.filter((n) => n.getBoundingClientRect().right > limite)
				.map((n) => n.textContent?.slice(0, 40) ?? '');
		});
		expect(fuori, 'testi fuori dal bordo').toEqual([]);
		await foto(page, PERSONA, '23-telefono-nomi-lunghi-impostazioni');
		expect(errori).toEqual([]);
	});
});
