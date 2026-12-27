import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { campo, log } from './aiuti';
import {
	chiamate,
	chiaviScadute,
	computer,
	envFinto,
	type ChiaviFinte,
	type Computer
} from './personas/computer';

// La chiave che l'AI chiede (#398) nell'app con il computer finto. Il lato Rust e la CLI li recita `personas/computer.ts`: con la frase-spia
// `PROVA-CHIAVE` Claude chiama `ask_secret` (nel flusso di Claude Code è `mcp__reasonance-browser__ask_secret`) e **aspetta** la persona; il computer
// finto risponde a `chiave_rispondi` come il lato Rust (`chiavi.rs`) e scrive il valore nel suo `.env` (`envFinto`), mai nei registri della prova. Qui si
// prova ciò che è della schermata: la carta al posto del passo, il campo privato, ogni uscita (Salva, Non ora, Ferma, i minuti), la riga che resta, il
// punto della linea che aspetta, l'invito del campo, gli annunci, l'errore di scrittura, il riavvio. Con le CLI vere lo prova `e2e-tauri/specs/chiavi-vere.e2e.js`.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/chiavi-398');
async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

/** Una chiave finta: lo dice il nome. Il valore non è mai quello di un account vero. */
const CHIAVE = 'sk_test_finta_398_AbCdEf0123456789';
/** L'invito del campo della chat in un progetto, a lavoro finito: dopo la carta torna questo. */
const INVITO_DI_SEMPRE = 'Chiedi una modifica, o indica una parte della pagina';
const PROVA = 'PROVA-CHIAVE: fai pagare la riparazione con la carta';
const PROVA_DUE = 'PROVA-CHIAVE-DUE: fai pagare e manda l’email';

const claude = (chiavi?: ChiaviFinte): Computer => ({
	cli: { claude: { installata: true, collegata: true } },
	...(chiavi ? { chiavi } : {})
});

async function apri(page: Page, c: Computer = claude()): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, c);
	await page.goto('/');
}

/** Scrive, risponde al nome della cartella se lo chiede, e aspetta la carta della chiave (non la fine del lavoro: l'AI aspetta). */
async function chiedi(page: Page, testo = PROVA): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	const chiede = await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => true)
		.catch(() => false);
	if (chiede) await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(carta(page)).toBeVisible({ timeout: 15_000 });
}
const finisce = (page: Page) =>
	expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });

const carta = (page: Page) => page.locator('#turni .chiave:not(.chiave--via)');
const riga = (page: Page) => page.locator('#turni .chiave-riga');
const campoChiave = (page: Page) => carta(page).getByLabel('La chiave STRIPE_SECRET_KEY');
const salva = (page: Page) => carta(page).getByRole('button', { name: /^(Salva|Riprova)$/ });
const nonOra = (page: Page) => carta(page).getByRole('button', { name: 'Non ora' });
const punti = (page: Page) => page.locator('.segno[data-punto]');
const annunci = (page: Page) => page.locator('[aria-live]');

/** Dove una chiave non deve mai stare: la pagina, la memoria del browser, le chiamate al computer finto, gli annunci. */
async function nessunaTraccia(page: Page, valore = CHIAVE): Promise<void> {
	const dove = await page.evaluate(() => ({
		testo: document.documentElement.innerText + document.documentElement.outerHTML,
		locale: JSON.stringify({ ...localStorage }),
		sessione: JSON.stringify({ ...sessionStorage }),
		chiamate: JSON.stringify((window as unknown as { __chiamate: unknown }).__chiamate)
	}));
	for (const [luogo, t] of Object.entries(dove)) expect(t, luogo).not.toContain(valore);
}

test('la carta arriva al posto del passo: chi chiede, il nome, a che cosa serve, dove si trova; il campo è privato e ha il fuoco', async ({
	page
}) => {
	await apri(page);
	await chiedi(page);

	const c = carta(page);
	await expect(c).toHaveAttribute('role', 'group');
	await expect(c).toHaveAccessibleName(/Claude ti chiede una chiave: STRIPE_SECRET_KEY/);
	await expect(c.locator('.chiave__nome')).toHaveText('STRIPE_SECRET_KEY');
	await expect(c).toContainText('Serve per far pagare la riparazione con la carta');
	// il link mostra l'indirizzo senza https:// e apre il browser del computer
	await expect(c.getByRole('link', { name: 'dashboard.stripe.com/apikeys' })).toBeVisible();
	// il lucchetto dice dove va la chiave, e la stessa frase descrive il campo
	await expect(c).toContainText(
		'Va solo nel file .env della cartella del progetto, non nella chat.'
	);
	const k = campoChiave(page);
	await expect(k).toHaveAttribute('type', 'password');
	await expect(k).toHaveAttribute('placeholder', 'Incolla la chiave');
	await expect(k).toBeFocused();
	await expect(k).toHaveAccessibleDescription(
		'Va solo nel file .env della cartella del progetto, non nella chat.'
	);
	await expect(salva(page)).toBeDisabled();
	await expect(nonOra(page)).toBeEnabled();
	await expect(c).toContainText('Claude aspetta.');

	// al posto del passo: nessun «Pausa», e il lavoro è fermo
	await expect(page.locator('#turni .passo')).toHaveCount(0);
	// il punto della linea aspetta, con le sue parole
	await expect(punti(page).last()).toHaveAttribute('data-aspetta', /^(|true)$/);
	await expect(punti(page).last()).toHaveAttribute('aria-label', /aspetta una chiave/);
	// il campo della chat non è il posto della chiave, e lo dice
	await expect(campo(page)).toHaveAttribute('placeholder', 'Chiave solo nel riquadro sopra');
	// il lettore di schermo sente la richiesta con il motivo dell'AI e dove va la chiave
	await expect(page.getByRole('status').or(annunci(page)).first()).toBeAttached();
	await expect(page.locator('body')).toContainText(
		'Claude ti chiede una chiave: STRIPE_SECRET_KEY. Serve per far pagare la riparazione con la carta, dal modulo di prenotazione. Va solo nel file .env della cartella del progetto, non nella chat.'
	);
	await foto(page, '01-carta');
	await expectNoPageA11yViolations(page);
});

test('«Salva»: la chiave va nel .env, la carta diventa una riga, l’AI riprende e finisce; il valore non resta da nessuna parte', async ({
	page
}) => {
	await apri(page);
	await chiedi(page);
	const k = campoChiave(page);
	await k.fill(CHIAVE);
	await expect(salva(page)).toBeEnabled();
	// l'occhio la mostra e la nasconde, e lo dice
	const occhio = carta(page).getByRole('button', { name: 'Mostra la chiave' });
	await expect(occhio).toHaveAttribute('aria-pressed', 'false');
	await occhio.click();
	await expect(k).toHaveAttribute('type', 'text');
	await expect(occhio).toHaveAttribute('aria-pressed', 'true');
	await foto(page, '02-chiave-mostrata');
	await occhio.click();
	await expect(k).toHaveAttribute('type', 'password');
	await foto(page, '03-chiave-scritta');

	await salva(page).click();
	await expect(carta(page)).toHaveCount(0);
	await expect(riga(page)).toHaveCount(1);
	await expect(riga(page)).toHaveText('STRIPE_SECRET_KEY salvata in .env');
	// I1: col mouse il fuoco va nel campo della chat, come con la tastiera (il comando premuto si spegne e lo perde)
	await expect(campo(page)).toBeFocused();
	// l'AI riprende (il passo torna sotto la riga) e finisce
	await finisce(page);
	await expect(page.locator('#turni')).toContainText('Ho collegato il modulo a Stripe');
	await expect(page.locator('#turni .turno__esito .fatto')).toHaveText('Fatto');
	// ciò che l'AI dice dopo viene dopo la riga, non prima
	expect(
		await page.evaluate(() => {
			const li = document.querySelector('#turni li.turno:last-child');
			const r = li?.querySelector('.chiave-riga');
			const risposte = li?.querySelectorAll('.turno__risposta');
			const ultima = risposte?.[risposte.length - 1];
			return (
				!!r && !!ultima && !!(r.compareDocumentPosition(ultima) & Node.DOCUMENT_POSITION_FOLLOWING)
			);
		})
	).toBe(true);
	// ciò che il lato Rust ha scritto è la chiave; nessun altro posto la ha
	expect(await envFinto(page)).toEqual({ STRIPE_SECRET_KEY: CHIAVE });
	await nessunaTraccia(page);
	// il campo della chat è tornato quello di sempre
	await expect(campo(page)).toHaveAttribute('placeholder', INVITO_DI_SEMPRE);
	await expect(page.locator('html')).not.toHaveAttribute('data-chiave-aperta', /.*/);
	await foto(page, '04-salvata');
	// la risposta al lato Rust: il valore, una volta, e il segno che c'era
	const risposte = await chiamate(page, 'chiave_rispondi');
	expect(risposte).toHaveLength(1);
	expect(JSON.stringify(risposte)).not.toContain(CHIAVE);
	await expectNoPageA11yViolations(page);
});

test('Invio nel campo salva, come «Salva»; con la tastiera dalla carta alla riga, il fuoco passa al campo della chat', async ({
	page
}) => {
	await apri(page);
	await chiedi(page);
	await expect(campoChiave(page)).toBeFocused();
	await page.keyboard.type(CHIAVE);
	await page.keyboard.press('Enter');
	await expect(riga(page)).toHaveText('STRIPE_SECRET_KEY salvata in .env');
	// il fuoco era nella carta e la carta se n'è andata: va al campo della chat, non cade sulla pagina
	await expect(campo(page)).toBeFocused();
	await finisce(page);
	expect(await envFinto(page)).toEqual({ STRIPE_SECRET_KEY: CHIAVE });
});

test('Tab dalla carta: il campo, l’occhio, «Salva», «Non ora», nell’ordine in cui si leggono', async ({
	page
}) => {
	await apri(page);
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	const nomi: string[] = [];
	for (let i = 0; i < 4; i++) {
		nomi.push(
			await page.evaluate(
				() =>
					document.activeElement?.getAttribute('aria-label') ??
					(document.activeElement as HTMLElement | null)?.innerText ??
					''
			)
		);
		await page.keyboard.press('Tab');
	}
	expect(nomi).toEqual(['', 'Mostra la chiave', 'Salva', 'Non ora']);
});

test('«Non ora»: nessuna chiave, una riga lo dice, l’AI continua senza', async ({ page }) => {
	await apri(page);
	await chiedi(page);
	await nonOra(page).click();
	await expect(carta(page)).toHaveCount(0);
	await expect(riga(page)).toHaveText('Non hai dato STRIPE_SECRET_KEY. Claude continua senza.');
	await expect(campo(page)).toBeFocused();
	// I2: il nome sta nella riga, attaccato al punto: non è un riquadro con il suo spazio (niente chip, niente rientro), e a 1440 la riga è una riga sola
	await expect(page.locator('#turni .chiave-riga .chiave__nome')).toHaveCount(0);
	const nome = await riga(page)
		.locator('code')
		.first()
		.evaluate((e) => {
			const s = getComputedStyle(e);
			return { dentro: s.paddingLeft, fondo: s.backgroundColor, blocco: s.display };
		});
	expect(nome).toEqual({ dentro: '0px', fondo: 'rgba(0, 0, 0, 0)', blocco: 'inline' });
	await finisce(page);
	await expect(page.locator('#turni')).toContainText('senza la chiave non si attiva');
	expect(await envFinto(page)).toEqual({});
	await foto(page, '05-non-ora');
});

test('«Ferma» a carta aperta: niente salvato, la carta si chiude, il turno è fermato', async ({
	page
}) => {
	await apri(page);
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await page.getByRole('button', { name: 'Ferma' }).click();
	await expect(carta(page)).toHaveCount(0);
	await expect(riga(page)).toHaveText('STRIPE_SECRET_KEY non salvata.');
	await finisce(page);
	await expect(page.locator('#turni .turno__esito')).toContainText('Fermato');
	expect(await envFinto(page)).toEqual({});
	// il lato Rust sa che la richiesta è chiusa senza risposta
	const risposte = await chiamate(page, 'chiave_rispondi');
	expect(risposte.every((x) => x.args?.fermata === true)).toBe(true);
	await nessunaTraccia(page);
	await expect(campo(page)).toHaveAttribute('placeholder', INVITO_DI_SEMPRE);
	await foto(page, '06-ferma');
});

test('i minuti passano: il lato Rust chiude la richiesta e la riga lo dice', async ({ page }) => {
	await apri(page);
	await chiedi(page);
	await chiaviScadute(page);
	await expect(carta(page)).toHaveCount(0);
	await expect(riga(page)).toHaveText(
		'Nessuna risposta in 25 minuti. Claude continua senza STRIPE_SECRET_KEY.'
	);
	await expect(riga(page)).toHaveAttribute('data-chiave-riga', 'scaduta');
	expect(await envFinto(page)).toEqual({});
});

test('nel .env c’era già la chiave: la carta lo dice e «Salva» la sostituisce', async ({
	page
}) => {
	await apri(page, claude({ esiste: true }));
	await chiedi(page);
	await expect(carta(page)).toContainText(
		'In .env c’è già la chiave STRIPE_SECRET_KEY. «Salva» la sostituisce.'
	);
	await campoChiave(page).fill(CHIAVE);
	await expect(campoChiave(page)).toHaveAccessibleDescription(/c’è già la chiave/);
	await foto(page, '07-gia');
	await salva(page).click();
	await expect(riga(page)).toHaveText('STRIPE_SECRET_KEY sostituita in .env');
	await finisce(page);
});

test('Reasonance ha aggiunto .env al .gitignore: la riga lo dice, una volta', async ({ page }) => {
	await apri(page, claude({ ignorato: true }));
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	await expect(riga(page)).toHaveText(
		'STRIPE_SECRET_KEY salvata in .env. .env aggiunto a .gitignore.'
	);
	await expect(page.locator('body')).toContainText(
		'STRIPE_SECRET_KEY salvata in .env. .env aggiunto a .gitignore. Claude riprende.'
	);
	await finisce(page);
});

test('.env è già in Git: «Non ora» è il comando principale, «Salva lo stesso» il secondario, Invio non salva ma lo dice', async ({
	page
}) => {
	await apri(page, claude({ tracciato: true }));
	await chiedi(page);
	await expect(carta(page)).toContainText(
		'Se salvi, chi ha accesso alla cronologia del progetto potrebbe vedere la chiave. Premi «Non ora» e chiedi a Claude di togliere .env da Git.'
	);
	await expect(nonOra(page)).toHaveClass(/comando--primario/);
	const stesso = carta(page).getByRole('button', { name: 'Salva lo stesso' });
	await expect(stesso).toHaveClass(/comando--discreto/);
	await expect(campoChiave(page)).toHaveAccessibleDescription(/chi ha accesso alla cronologia/);
	await campoChiave(page).fill(CHIAVE);
	await campoChiave(page).press('Enter');
	// Invio non salva: la carta resta, e chi preme Invio sente l'avviso (n5)
	await expect(carta(page)).toBeVisible();
	expect(await envFinto(page)).toEqual({});
	await expect(page.locator('body')).toContainText(
		'Se salvi, chi ha accesso alla cronologia del progetto potrebbe vedere la chiave. Premi «Non ora» e chiedi a Claude di togliere .env da Git.'
	);
	await foto(page, '08-tracciato');
	await stesso.click();
	await expect(campo(page)).toBeFocused();
	await expect(riga(page)).toHaveText(
		'STRIPE_SECRET_KEY salvata in .env. Chi consulta la cronologia del progetto potrebbe leggerla.'
	);
	await expect(riga(page).locator('.chiave-riga__attenzione')).toHaveText(
		'Chi consulta la cronologia del progetto potrebbe leggerla.'
	);
	expect(await envFinto(page)).toEqual({ STRIPE_SECRET_KEY: CHIAVE });
	await finisce(page);
});

test('la cartella non si scrive: l’errore, la chiave resta nel campo, «Riprova» e poi salva', async ({
	page
}) => {
	await apri(page, claude({ erroreAllaPrima: true }));
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	const errore = carta(page).getByRole('alert');
	await expect(errore).toHaveText(
		'Non sono riuscito a salvare la chiave in .env. È ancora nel campo.'
	);
	await expect(carta(page)).toBeVisible();
	await expect(campoChiave(page)).toHaveValue(CHIAVE);
	await expect(campoChiave(page)).toHaveAttribute('aria-invalid', 'true');
	await expect(campoChiave(page)).toBeFocused();
	await expect(salva(page)).toHaveText('Riprova');
	expect(await envFinto(page)).toEqual({});
	await foto(page, '09-errore');
	await nessunaTraccia(page);
	await salva(page).click();
	await expect(riga(page)).toHaveText('STRIPE_SECRET_KEY salvata in .env');
	await expect(campo(page)).toBeFocused();
	expect(await envFinto(page)).toEqual({ STRIPE_SECRET_KEY: CHIAVE });
	await finisce(page);
});

test('due chiavi di fila: una carta alla volta, la seconda dopo la prima', async ({ page }) => {
	await apri(page);
	await chiedi(page, PROVA_DUE);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	await expect(riga(page)).toHaveCount(1);
	// la seconda carta arriva dopo la prima, con la sua riga sopra
	const seconda = carta(page).filter({ hasText: 'RESEND_API_KEY' });
	await expect(seconda).toBeVisible({ timeout: 10_000 });
	await expect(page.locator('#turni .chiave')).toHaveCount(1);
	await expect(riga(page).first()).toHaveText('STRIPE_SECRET_KEY salvata in .env');
	await seconda.getByRole('button', { name: 'Non ora' }).click();
	await expect(riga(page)).toHaveCount(2);
	await expect(riga(page).last()).toHaveText('Non hai dato RESEND_API_KEY. Claude continua senza.');
	await finisce(page);
	await expect(page.locator('#turni')).toContainText(
		'L’email di conferma senza la sua chiave non parte'
	);
	expect(await envFinto(page)).toEqual({ STRIPE_SECRET_KEY: CHIAVE });
});

test('si ricarica: la riga resta, mai con il valore; una carta rimasta aperta diventa «non salvata»', async ({
	page
}) => {
	await apri(page);
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	await finisce(page);
	await expect(riga(page)).toHaveText('STRIPE_SECRET_KEY salvata in .env');
	await page.reload();
	await expect(riga(page)).toHaveText('STRIPE_SECRET_KEY salvata in .env');
	await expect(carta(page)).toHaveCount(0);
	await nessunaTraccia(page);
	// la richiesta ancora aperta quando si chiude l'app: al ritorno la carta non c'è più, e la riga dice che la chiave non è stata salvata
	await page.reload();
	await campo(page).fill(PROVA);
	await campo(page).press('Enter');
	await expect(carta(page)).toBeVisible({ timeout: 15_000 });
	await campoChiave(page).fill(CHIAVE);
	await page.waitForTimeout(500); // la chat si salva
	await page.reload();
	await expect(carta(page)).toHaveCount(0);
	await expect(riga(page).last()).toHaveText('STRIPE_SECRET_KEY non salvata.');
	await nessunaTraccia(page);
});

test('il passo dello strumento non è un passo: «Che cosa ha fatto» non nomina ask_secret', async ({
	page
}) => {
	await apri(page);
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	await finisce(page);
	await page
		.getByRole('button', { name: 'Che cosa ha fatto' })
		.click()
		.catch(() => undefined);
	await expect(page.locator('#turni')).not.toContainText('ask_secret');
	await expect(page.locator('#turni')).not.toContainText('reasonance-browser');
});

test('l’AI ha già finito quando torna la risposta del comando: la carta si chiude «salvata», non «non salvata»', async ({
	page
}) => {
	// il lato Rust scrive il .env e risponde alla CLI; l'AI riprende e finisce prima che il comando risponda alla pagina (un'AI veloce, un finto modello)
	await apri(page, claude({ rispostaLentaMs: 1500 }));
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	// il turno finisce mentre la risposta del comando non è ancora tornata
	await finisce(page);
	await expect(page.locator('#turni .turno__esito .fatto')).toHaveText('Fatto');
	await expect(riga(page)).toHaveText('STRIPE_SECRET_KEY salvata in .env', { timeout: 5000 });
	expect(await envFinto(page)).toEqual({ STRIPE_SECRET_KEY: CHIAVE });
});

test('a 1440 la riga di «Non ora» sta in una riga sola, con il nome attaccato al punto (I2 del giudizio dell’app)', async ({
	page
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await apri(page);
	await chiedi(page);
	await nonOra(page).click();
	await expect(riga(page)).toHaveText('Non hai dato STRIPE_SECRET_KEY. Claude continua senza.');
	const righe = await riga(page).evaluate((e) => {
		const s = getComputedStyle(e);
		return e.getBoundingClientRect().height / parseFloat(s.lineHeight);
	});
	expect(righe, 'la riga è una riga sola').toBeLessThan(1.5);
});

test('gli annunci della richiesta non attaccano la frase dell’AI alla carta (m2): c’è uno spazio fra le frasi', async ({
	page
}) => {
	await apri(page);
	await chiedi(page);
	const detto = await page.evaluate(() =>
		[...document.querySelectorAll('[aria-live]')].map((e) => e.textContent ?? '').join(' ')
	);
	expect(detto).toContain('ti chiede una chiave: STRIPE_SECRET_KEY');
	expect(detto).not.toMatch(/\.Claude ti chiede/);
});

/** Con un valore che il `.env` non può tenere ritentare fallirebbe di nuovo: il comando non dice «Riprova», non parte (nemmeno con Invio) e torna quando il campo cambia. */
async function ritentareNonServe(page: Page): Promise<void> {
	await expect(carta(page).getByRole('button', { name: 'Riprova' })).toHaveCount(0);
	await expect(salva(page)).toHaveText('Salva');
	await expect(salva(page)).toBeDisabled();
	const prima = (await chiamate(page, 'chiave_rispondi')).length;
	await campoChiave(page).press('Enter');
	await page.waitForTimeout(300);
	expect(
		(await chiamate(page, 'chiave_rispondi')).length,
		'Invio non ripete lo stesso valore'
	).toBe(prima);
	await campoChiave(page).press('End');
	await campoChiave(page).pressSequentially('x');
	await expect(salva(page)).toBeEnabled();
}

// I tre casi limite (27/12, parole 23-25): ognuno ha la sua frase, non «Non sono riuscito a salvare la chiave in .env. È ancora nel campo.»
const FRASE_DI_SCRITTURA = 'Non sono riuscito a salvare la chiave in .env. È ancora nel campo.';

test('un valore che un .env non può tenere senza cambiarlo: la sua frase, la chiave resta nel campo', async ({
	page
}) => {
	await apri(page, claude({ rifiuta: 'valore' }));
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	const errore = carta(page).getByRole('alert');
	await expect(errore).toHaveText(
		'Non posso salvare questa chiave in un file .env senza alterarne alcuni caratteri. È ancora nel campo.'
	);
	await expect(errore).not.toHaveText(FRASE_DI_SCRITTURA);
	await expect(campoChiave(page)).toHaveValue(CHIAVE);
	expect(await envFinto(page)).toEqual({});
	await ritentareNonServe(page);
});

test('un .env con un apice che non si chiude: la sua frase, il file non si tocca, la chiave resta nel campo', async ({
	page
}) => {
	await apri(page, claude({ rifiuta: 'apice' }));
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	const errore = carta(page).getByRole('alert');
	await expect(errore).toHaveText(
		'Non ho salvato la chiave né modificato .env. Nel file c’è un valore senza virgoletta di chiusura. La chiave è ancora nel campo.'
	);
	await expect(errore).not.toHaveText(FRASE_DI_SCRITTURA);
	await expect(campoChiave(page)).toHaveValue(CHIAVE);
	expect(await envFinto(page)).toEqual({});
	// chi sistema il file può salvare di nuovo: il comando è «Salva» (non «Riprova») e resta attivo
	await expect(carta(page).getByRole('button', { name: 'Riprova' })).toHaveCount(0);
	await expect(salva(page)).toHaveText('Salva');
	await expect(salva(page)).toBeEnabled();
});

test('il .gitignore che non si è potuto aggiornare: la riga dice che la chiave potrebbe finire in un commit, e lo sente anche il lettore', async ({
	page
}) => {
	await apri(page, claude({ nonIgnorato: true }));
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	await expect(riga(page)).toHaveText(
		'STRIPE_SECRET_KEY salvata in .env. Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit.'
	);
	await expect(page.locator('body')).toContainText(
		'STRIPE_SECRET_KEY salvata in .env. Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit. Claude riprende.'
	);
	await expect(riga(page).locator('.chiave-riga__attenzione')).toHaveText(
		'Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit.'
	);
	expect(await envFinto(page)).toEqual({ STRIPE_SECRET_KEY: CHIAVE });
	await finisce(page);
});

test('la chiave sostituita con il .gitignore che non si è potuto aggiornare: lo stesso rischio, nella riga in rosso e per il lettore (2º giro, 27/12)', async ({
	page
}) => {
	await apri(page, claude({ esiste: true, nonIgnorato: true }));
	await chiedi(page);
	await campoChiave(page).fill(CHIAVE);
	await salva(page).click();
	await expect(riga(page)).toHaveText(
		'STRIPE_SECRET_KEY sostituita in .env. Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit.'
	);
	const rosso = riga(page).locator('.chiave-riga__attenzione');
	await expect(rosso).toHaveText(
		'Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit.'
	);
	// il rosso è quello dell'avviso, non quello della riga
	const colori = await page.evaluate(() => {
		const r = document.querySelector('#turni .chiave-riga');
		const a = r?.querySelector('.chiave-riga__attenzione');
		return {
			riga: r ? getComputedStyle(r).color : '',
			avviso: a ? getComputedStyle(a).color : ''
		};
	});
	expect(colori.avviso).not.toBe(colori.riga);
	await expect(page.locator('body')).toContainText(
		'STRIPE_SECRET_KEY sostituita in .env. Non sono riuscito ad aggiungere .env a .gitignore. La chiave potrebbe finire in un commit. Claude riprende.'
	);
	expect(await envFinto(page)).toEqual({ STRIPE_SECRET_KEY: CHIAVE });
	await finisce(page);
});
