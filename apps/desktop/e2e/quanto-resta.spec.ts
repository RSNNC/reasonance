import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { computer, type Computer } from './personas/computer';
import { campo, fissaLOra, log } from './aiuti';
import { apriLaTuaAi, erroriDellaPagina, menuChiLavora } from './personas/percorsi';

// #354 (`percorso-v1.8.39`): quanto resta dell'abbonamento, e quanto costa una risposta. Il computer finto recita ciò che dicono le CLI
// vere (verificato il 23/12/2026 con gli account veri; i valori qui sono finti, la forma no): Claude manda il `rate_limit_event` dopo
// ogni risposta, e prima della prima non dice niente; Codex dice i limiti senza che si scriva (`account/rateLimits/read`).
// Qui si prova ciò che la persona vede e tocca: il menu «Chi lavora con te», le Impostazioni, l'avviso nella chat, il limite raggiunto.
// Il lato Rust (`limiti_codex.rs`) lo prova `cargo test`; le CLI vere col finto modello, `e2e-tauri/specs/quanto-resta.e2e.js`.

const FOTO = resolve(
	import.meta.dirname,
	'../../../screenshot-app-test/quanto-resta-354/playwright'
);
const foto = async (page: Page, nome: string) => {
	mkdirSync(FOTO, { recursive: true });
	// le animazioni che finiscono, finite (quelle infinite, come il segno del lavoro, no): la foto è di com'è quando si ferma
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getTiming().iterations !== Infinity)
				.map((a) => a.finished.catch(() => undefined))
		)
	);
	await page.waitForTimeout(150);
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
};

const LAVORO = 'p-2f9a1c00';
const SENZA = 'p-8d03be00';

const SOLO_CLAUDE = (limiti: NonNullable<Computer['limitiClaude']>): Computer => ({
	cli: { claude: { installata: true, collegata: true } },
	limitiClaude: limiti
});

async function apri(page: Page, c: Computer): Promise<string[]> {
	const errori = erroriDellaPagina(page);
	await fissaLOra(page);
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, c);
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	return errori;
}

/** Scrive e invia; se la chat è in una cartella nuova, dà il nome proposto. Aspetta che l'AI finisca. */
async function avvia(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => cartella.getByRole('button', { name: 'Crea e comincia' }).click())
		.catch(() => {});
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
}

const testo = async (l: Locator) => ((await l.textContent()) ?? '').replace(/\s+/g, ' ').trim();
const quota = (menu: Locator) => menu.locator('[data-quota]');
const NBSP = '\u00a0';

test.describe('Claude', () => {
	test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

	test('prima della prima risposta il menu non dice niente; dopo, quanto resta e quando si rinnova, come un orario', async ({
		page
	}) => {
		const errori = await apri(
			page,
			SOLO_CLAUDE({ base: [{ finestre: { seven_day: { usata: 0.23, tornaTraMin: 3000 } } }] })
		);
		// la riga di oggi: né segnaposto né «—»
		let menu = await menuChiLavora(page, 'clic');
		await expect(quota(menu)).toHaveCount(0);
		await expect(menu).toContainText('pronta · il tuo abbonamento');
		await page.keyboard.press('Escape');

		await avvia(page, 'Fammi una pagina per la trattoria');
		menu = await menuChiLavora(page, 'clic');
		const finestra = quota(menu).locator('.quota__finestra');
		await expect(finestra).toHaveCount(1);
		// «Settimana, fino a venerdì alle 4» + «resta il 77%»: quanto resta, mai quanto è usato
		await expect(finestra.locator('.quota__quando')).toHaveText(
			/^Settimana, fino a (lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica) (alle\s|all’)\d{1,2}(:\d{2})?$/u
		);
		await expect(finestra.locator('.quota__resta')).toHaveText('resta il 77%');
		await expect(quota(menu)).not.toContainText(/usat/i);
		// il filo è lungo quanto resta e non si dice a nessun lettore: le parole ci sono già
		await expect(finestra).toHaveAttribute('data-resta', '77');
		await expect(finestra.locator('.quota__filo')).toHaveAttribute('aria-hidden', 'true');
		expect(await finestra.getAttribute('style')).toContain('--resta: 77%');
		// il resto del menu è com'era: le AI sulla stessa riga, lo stato in parole
		await expect(menu.locator('.menu__voce--ai .menu__stato')).toHaveText(
			/^pronta · il tuo abbonamento/
		);
		await foto(page, 'menu-una-finestra');
		await page.keyboard.press('Escape');
		expect(errori).toEqual([]);
	});

	test('due finestre: prima quella che si rinnova prima; oltre l’80% la riga parla col colore del testo, e la chat lo dice una volta sola', async ({
		page
	}) => {
		const errori = await apri(
			page,
			SOLO_CLAUDE({
				base: [
					{
						finestre: {
							seven_day: { usata: 0.48, tornaTraMin: 3000 },
							five_hour: { usata: 0.82, tornaTraMin: 100, stato: 'allowed_warning' }
						},
						stato: 'allowed_warning'
					}
				]
			})
		);
		await avvia(page, 'Fammi una pagina per la trattoria');
		// l'avviso: calmo, nella chat, con il comando discreto
		const avviso = page.locator('[data-avviso-quota]');
		await expect(avviso).toHaveCount(1);
		await expect(avviso.getByRole('status')).toBeVisible();
		await expect(avviso.locator('.avviso-chat__titolo')).toHaveText('Resta poco con Claude');
		const frase = await testo(avviso.locator('.avviso-chat__testo'));
		expect(frase).toMatch(
			/^Per queste 5 ore resta il 18%\. Il prossimo periodo inizia ((alle |all’)\d{1,2}(:\d{2})?|domani (alle |all’)\d{1,2}(:\d{2})?)\. Se raggiungi il limite, puoi continuare questa chat con un’altra AI\.$/u
		);
		// parla della finestra, non dell'abbonamento: il 18% è delle 5 ore
		expect(frase).not.toContain('abbonamento');
		// #345: «Continua con un’altra AI» è il comando normale, la chat nuova resta discreta
		await expect(avviso.getByRole('button', { name: 'Continua con un’altra AI' })).not.toHaveClass(
			/comando--discreto/
		);
		const comando = avviso.getByRole('button', { name: 'Apri una chat nuova' });
		await expect(comando).toHaveClass(/comando--discreto/);
		await foto(page, 'avviso-nella-chat');

		// una seconda risposta con la stessa finestra e lo stesso rinnovo non lo ripete
		await avvia(page, 'Aggiungi il menù del giorno');
		await expect(page.locator('[data-avviso-quota]')).toHaveCount(1);

		const menu = await menuChiLavora(page, 'clic');
		const finestre = quota(menu).locator('.quota__finestra');
		await expect(finestre).toHaveCount(2);
		await expect(finestre.nth(0).locator('.quota__quando')).toHaveText(/^5 ore, fino /);
		await expect(finestre.nth(1).locator('.quota__quando')).toHaveText(/^Settimana, fino /);
		await expect(finestre.nth(0)).toHaveAttribute('data-poco', '');
		await expect(finestre.nth(1)).not.toHaveAttribute('data-poco', '');
		// resta poco: la riga e il filo passano al colore del testo; a riposo restano nel grigio delle note
		const colori = await finestre.evaluateAll((els) =>
			els.map((e) => ({
				resta: getComputedStyle(e.querySelector('.quota__resta')!).color,
				filo: getComputedStyle(e.querySelector('.quota__filo > span')!).backgroundColor
			}))
		);
		expect(colori[0]!.resta).not.toBe(colori[1]!.resta);
		expect(colori[0]!.filo).not.toBe(colori[1]!.filo);
		await foto(page, 'menu-due-finestre');
		await page.keyboard.press('Escape');
		// «Apri una chat nuova» porta alla chat nuova
		await comando.click();
		await expect(page.getByText('Che cosa facciamo?')).toBeVisible();
		expect(errori).toEqual([]);
	});

	test('il limite raggiunto: la riga non dice «pronta», dice quando torna, e la chat dice la stessa ora', async ({
		page
	}) => {
		const errori = await apri(
			page,
			SOLO_CLAUDE({
				base: [
					{
						finestre: {
							seven_day: { usata: 0.52, tornaTraMin: 3000 },
							five_hour: { usata: 1, tornaTraMin: 40, stato: 'rejected' }
						},
						stato: 'rejected',
						finisceConErrore: true
					}
				]
			})
		);
		await avvia(page, 'Fammi una pagina per la trattoria');
		const scheda = page.locator('.errore-scheda, .scheda-errore, [data-errore]').first();
		await expect(
			page.getByText(/Hai raggiunto il limite del tuo abbonamento con Claude\./)
		).toBeVisible();
		const frase = await testo(page.locator('.turno').last());
		// «Torna disponibile alle 10:43» (l'ora vera, con i minuti): lo stesso orario del menu
		const ora = /Torna disponibile (?:alle |all’)(\d{1,2}(?::\d{2})?)\./u.exec(frase)?.[1];
		expect(ora, frase).toBeTruthy();
		void scheda;
		await foto(page, 'limite-nella-chat');
		const menu = await menuChiLavora(page, 'clic');
		const stato = await testo(menu.locator('.menu__voce--ai .menu__stato'));
		expect(stato).toMatch(
			new RegExp(`^ferma fino (alle\\s|all’)${ora} · il tuo abbonamento$`, 'u')
		);
		const finestre = quota(menu).locator('.quota__finestra');
		await expect(finestre.nth(0)).toHaveAttribute('data-finita', '');
		await expect(finestre.nth(0).locator('.quota__resta')).toHaveText('non resta nulla');
		await expect(finestre.nth(0).locator('.quota__quando')).toHaveText(
			new RegExp(`^5 ore, puoi riprovare (alle\\s|all’)${ora!}$`, 'u')
		);
		await expect(finestre.nth(0)).toHaveAttribute('data-resta', '0');
		await foto(page, 'menu-al-limite');
		await page.keyboard.press('Escape');
		expect(errori).toEqual([]);
		void NBSP;
	});
});

test.describe('account e Impostazioni', () => {
	test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
	const DUE: Computer = {
		cli: { claude: { installata: true, collegata: true } },
		account: {
			claude: {
				base: { email: 'marta@casa.it', piano: 'pro' },
				aggiunti: [
					{ id: LAVORO, collegato: true, email: 'lavoro@studio.it', piano: 'max' },
					{ id: SENZA, collegato: false }
				]
			}
		},
		limitiClaude: {
			base: [{ finestre: { seven_day: { usata: 0.6, tornaTraMin: 2000 } } }]
		}
	};

	test('le Impostazioni dicono la misura di ogni account che ne ha una, e di quando è', async ({
		page
	}) => {
		const errori = await apri(page, DUE);
		await avvia(page, 'Fammi una pagina per la trattoria'); // l'account di sempre dà la sua misura
		const imp = await apriLaTuaAi(page, 'clic');
		const conti = imp.getByRole('group', { name: 'Account di Claude' });
		const riga = conti.locator('.imp-riga[data-conto="base"]');
		await expect(riga.locator('.quota__finestra')).toHaveCount(1);
		await expect(riga.locator('.quota__resta')).toHaveText('resta il 40%');
		await expect(riga.locator('.quota-nota')).toHaveText('Aggiornato adesso.');
		// gli altri account non hanno ancora detto niente: niente misura e niente nota
		await expect(conti.locator(`.imp-riga[data-conto="${LAVORO}"] .quota`)).toHaveCount(0);
		await expect(conti.locator(`.imp-riga[data-conto="${SENZA}"] .quota-nota`)).toHaveCount(0);
		await foto(page, 'impostazioni-account');
		expect(errori).toEqual([]);
	});
});

test.describe('Codex', () => {
	test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
	test('dice quanto resta già nella casa, prima di scrivere, con i crediti; l’altra AI non dice niente finché non risponde', async ({
		page
	}) => {
		const errori = await apri(page, {
			cli: {
				claude: { installata: true, collegata: true },
				codex: { installata: true, collegata: true }
			},
			limitiCodex: {
				base: {
					primary: { usata: 9, minuti: 300, tornaTraMin: 200 },
					secondary: { usata: 23, minuti: 10080, tornaTraMin: 3500 },
					crediti: { saldo: '120' }
				}
			}
		});
		const imp = await apriLaTuaAi(page, 'clic');
		// la lettura è partita da sola all'avvio (le Impostazioni la chiedono anche loro): Codex ha le sue due finestre
		const riga = imp
			.locator('.ai-riga')
			.filter({ hasText: 'Codex' })
			.locator('.imp-riga[data-conto="base"]');
		await expect(riga.locator('.quota__finestra')).toHaveCount(2, { timeout: 10_000 });
		await expect(riga.locator('.quota__finestra').nth(0).locator('.quota__resta')).toHaveText(
			'resta il 91%'
		);
		await expect(riga.locator('.quota__finestra').nth(1).locator('.quota__resta')).toHaveText(
			'resta il 77%'
		);
		await expect(riga.locator('.quota__crediti')).toHaveText('Crediti dopo il limite120 crediti');
		await page.keyboard.press('Escape');
		expect(errori).toEqual([]);
	});
});
