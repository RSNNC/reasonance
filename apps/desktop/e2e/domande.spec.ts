import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { campo, log } from './aiuti';
import {
	chiamate,
	computer,
	finestraDietro,
	notificheDelSistema,
	type Computer
} from './personas/computer';

// La domanda dell'agente (#356) nell'app con il computer finto. Il lato Rust e la CLI li recita `personas/computer.ts`:
// Claude e Antigravity che fanno una domanda a parole (il turno finisce lì), e Claude che chiama lo strumento delle domande
// e, se nessuno lo ferma, va avanti da solo. Qui si prova ciò che è della schermata: «Claude ti chiede: …» al posto
// dell'esito, il punto della linea che aspetta, il campo che diventa «Rispondi a Claude», la risposta che arriva come un
// messaggio qualunque, nessun limite di tempo, nessun pulsante, la notifica («… ti chiede una cosa») e il riavvio.
// Il lato Rust (il flag che toglie lo strumento, il paragrafo per il modello) lo provano `cargo test` e l'app vera
// (`e2e-tauri/specs/domande.e2e.js`).

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/domande');
async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

const CLAUDE: Computer = { cli: { claude: { installata: true, collegata: true } } };
const DOMANDA =
	'Il modulo in inglese lo metto nella stessa pagina, sotto quello in italiano, o in una pagina a parte?';
const SOLA = 'Aggiungi il modulo anche in inglese';
const LUNGA = 'Aggiungi il modulo in inglese';
const STRUMENTO = 'PROVA-DOMANDA-STRUMENTO: aggiungi il modulo in inglese';

/** Reasonance già conosciuta, con Claude collegata. */
async function apri(page: Page, c: Computer = CLAUDE): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, c);
	await page.goto('/');
}

/** Scrive, risponde al nome della cartella se lo chiede, e aspetta la fine del lavoro. */
async function chiedi(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	const chiede = await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => true)
		.catch(() => false);
	if (chiede) await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
}

const carta = (page: Page) => page.locator('#turni .turno__chiede');
const punti = (page: Page) => page.locator('.segno[data-punto]');

test('a parole: «Claude ti chiede: …» al posto dell’esito, il punto aspetta, il campo è «Rispondi a Claude»', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, SOLA);

	await expect(carta(page)).toHaveCount(1);
	await expect(carta(page)).toContainText(`Claude ti chiede: ${DOMANDA}`);
	await expect(carta(page)).toContainText('Rispondi qui sotto: Claude aspetta.');
	// la domanda sta nella carta e basta: non anche sopra come risposta
	await expect(page.locator('#turni')).toContainText(DOMANDA);
	expect(
		((await page.locator('#turni').innerText()).match(/Il modulo in inglese lo metto/g) ?? [])
			.length
	).toBe(1);
	// al posto dell'esito: niente «Fatto», e nessun pulsante dentro la carta (niente risposte già pronte)
	await expect(page.locator('#turni .turno__esito .fatto')).toHaveCount(0);
	await expect(carta(page).getByRole('button')).toHaveCount(0);
	await expect(carta(page).getByRole('link')).toHaveCount(0);
	// una domanda senza lavoro prima non ha niente da raccontare: come nel percorso, nessun «Che cosa ha fatto»
	await expect(page.getByRole('button', { name: 'Che cosa ha fatto' })).toHaveCount(0);
	// il turno è vivo (il filetto e l'ora nell'accento, come nel percorso)
	await expect(page.locator('#turni > li.turno').last()).toHaveAttribute('data-vivo', /^(|true)$/);

	// il punto della linea aspetta: l'anello respira (qui, con meno movimento, resta nell'accento) e lo dice a parole
	const punto = punti(page).last();
	await expect(punto).toHaveAttribute('data-aspetta', /^(|true)$/);
	await expect(punto).toHaveAttribute('aria-label', /aspetta la tua risposta/);

	// il campo è il posto dove rispondere, e ha il fuoco
	const risposta = campo(page);
	await expect(risposta).toHaveAccessibleName('La tua risposta a Claude');
	await expect(risposta).toHaveAttribute('placeholder', 'Rispondi a Claude');
	await expect(risposta).toBeFocused();
	await expect(page.getByRole('button', { name: 'Invia' })).toBeDisabled();

	// la scheda del punto lo dice con le sue parole
	await punto.hover();
	await expect(page.locator('#scheda')).toContainText(
		'ti ha fatto una domanda e aspetta la tua risposta'
	);
	await foto(page, '01-domanda-a-parole');
	await expectNoPageA11yViolations(page);
});

test('nessuna risposta, nessun avanzamento: la domanda aspetta, senza un limite di tempo', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, SOLA);
	const prima = {
		avvii: (await chiamate(page, 'agent_start')).length,
		invii: (await chiamate(page, 'agent_send')).length
	};
	// il minuto dopo il quale Claude Code e Codex rispondevano da soli (claude-code #73125, codex #28969) passa e molto di più
	// (l'orologio della pagina corre in avanti: ogni timer che decidesse qualcosa scatterebbe)
	await page.evaluate(() => {
		const realeNow = Date.now.bind(Date);
		const salto = 20 * 60_000;
		Date.now = () => realeNow() + salto;
	});
	await page.waitForTimeout(1500);
	await expect(carta(page)).toHaveCount(1);
	await expect(carta(page)).toContainText('Claude ti chiede');
	await expect(punti(page).last()).toHaveAttribute('data-aspetta', /^(|true)$/);
	expect(await chiamate(page, 'agent_start')).toHaveLength(prima.avvii);
	expect(await chiamate(page, 'agent_send')).toHaveLength(prima.invii);
	await expect(page.locator('#turni')).not.toContainText('Procedo da solo');
});

test('si risponde scrivendo, come a qualunque messaggio: arriva com’è, e la domanda si chiude', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, SOLA);
	await campo(page).fill('Nella stessa pagina');
	await campo(page).press('Enter');
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });

	// il messaggio dopo la domanda è quello della persona, senza segni né prefissi nostri
	const invii = await chiamate(page, 'agent_send');
	expect(invii).toHaveLength(1);
	expect(invii[0]!.args).toMatchObject({ text: 'Nella stessa pagina' });
	await expect(page.locator('#turni')).toContainText(
		'Ricevuto: «Nella stessa pagina». Metto il modulo come mi hai detto.'
	);

	// la domanda è stata risposta: non aspetta più, ma resta la carta della domanda (decisione dell'08/12/2026, giudizio b8: chi
	// rilegge vede che cosa gli era stato chiesto), senza ciò che dice che aspetta; l'esito dice «Ti ha chiesto», non «Fatto»
	const primo = page.locator('#turni > li.turno').first();
	await expect(carta(page)).toHaveCount(1);
	await expect(carta(page)).toContainText(`Claude ti chiede: ${DOMANDA}`);
	await expect(carta(page)).not.toContainText('aspetta');
	await expect(carta(page).getByRole('button')).toHaveCount(0);
	await expect(punti(page).first()).not.toHaveAttribute('data-aspetta', /^(|true)$/);
	await expect(punti(page).last()).not.toHaveAttribute('data-aspetta', /^(|true)$/);
	await expect(campo(page)).toHaveAttribute('placeholder', /Chiedi una modifica/);
	await expect(primo).not.toHaveAttribute('data-vivo', /.*/);
	await expect(primo.locator('.turno__esito')).toContainText(/^Ti ha chiesto\s*in /);
	await expect(primo.locator('.turno__esito .fatto')).toHaveCount(0);
	// come mentre aspettava: una domanda senza lavoro prima non ha niente da raccontare, nessun «Che cosa ha fatto»
	await expect(primo.getByRole('button', { name: 'Che cosa ha fatto' })).toHaveCount(0);
	// la domanda è nella carta e basta: non anche come testo
	await expect(primo.getByText(DOMANDA)).toHaveCount(1);
	// il turno della risposta della persona, invece, è un turno qualunque: «Fatto»
	await expect(page.locator('#turni .turno__esito .fatto')).toHaveCount(1);
	await foto(page, '02-dopo-la-risposta');
});

test('con una riga prima: la riga resta la risposta, la domanda sta nella carta (una volta sola)', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, LUNGA);
	const turno = page.locator('#turni > li.turno').last();
	await expect(turno.locator('.turno__risposta')).toContainText('Ho guardato la pagina');
	await expect(turno.locator('.turno__risposta code')).toHaveText('index.html');
	await expect(turno.locator('.turno__risposta')).not.toContainText(
		'Il modulo in inglese lo metto'
	);
	await expect(carta(page)).toContainText(`Claude ti chiede: ${DOMANDA}`);
	await expect(turno.getByText(DOMANDA)).toHaveCount(1);
	await foto(page, '03-con-una-riga-prima');
});

test('con lo strumento delle domande: il turno si ferma lì, la domanda si mostra, e l’AI non decide da sola', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, STRUMENTO);

	await expect(carta(page)).toHaveCount(1);
	await expect(carta(page)).toContainText(`Claude ti chiede: ${DOMANDA}`);
	// le scelte che l'AI ha offerto sono parole: niente pulsanti
	await expect(carta(page)).toContainText('Nella stessa pagina · In una pagina a parte');
	await expect(carta(page).getByRole('button')).toHaveCount(0);
	await expect(page.locator('#turni')).toContainText('Prima di cominciare ti faccio una domanda.');
	// il turno si è interrotto subito (la sessione resta), e ciò che la CLI avrebbe fatto dopo non si vede mai
	expect(await chiamate(page, 'agent_interrupt')).toHaveLength(1);
	await page.waitForTimeout(1500);
	await expect(page.locator('#turni')).not.toContainText('Procedo da solo');
	await expect(page.locator('#turni')).not.toContainText('no one is available');
	// non è una «azione» né un errore, e non resta «fermato»
	await expect(page.locator('#turni')).not.toContainText('Fermato');
	await expect(page.locator('#turni .errore-scheda')).toHaveCount(0);
	await expect(punti(page).last()).toHaveAttribute('data-aspetta', /^(|true)$/);
	await expect(campo(page)).toBeFocused();
	await foto(page, '04-domanda-con-lo-strumento');

	// si risponde scrivendo, e la conversazione va avanti dalla stessa sessione
	await campo(page).fill('In una pagina a parte');
	await campo(page).press('Enter');
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(page.locator('#turni')).toContainText('Ricevuto: «In una pagina a parte».');
	expect(await chiamate(page, 'agent_send')).toHaveLength(1);
	// risposta, la carta resta con le scelte che l'AI aveva offerto, senza «Rispondi qui sotto»
	await expect(carta(page)).toHaveCount(1);
	await expect(carta(page)).toContainText('Nella stessa pagina · In una pagina a parte');
	await expect(carta(page)).not.toContainText('Rispondi qui sotto');
	await expect(page.locator('#turni > li.turno').first().locator('.turno__esito')).toContainText(
		/^Ti ha chiesto\s*in /
	);
});

test('una risposta normale non è una domanda: «Fatto», nessuna carta, il punto non aspetta', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, 'Fammi una pagina per il mio ristorante');
	await expect(carta(page)).toHaveCount(0);
	await expect(page.locator('#turni .turno__esito .fatto')).toHaveCount(1);
	await expect(punti(page).last()).not.toHaveAttribute('data-aspetta', /^(|true)$/);
	await expect(campo(page)).toHaveAccessibleName('La tua domanda');
});

test('la domanda c’è ancora dopo il riavvio, con il punto che aspetta', async ({ page }) => {
	await apri(page);
	await chiedi(page, SOLA);
	await expect(carta(page)).toHaveCount(1);
	await page.reload();
	await expect(page.locator('#turni')).toContainText(DOMANDA);
	await expect(carta(page)).toHaveCount(1);
	await expect(carta(page)).toContainText('Rispondi qui sotto: Claude aspetta.');
	await expect(punti(page).last()).toHaveAttribute('data-aspetta', /^(|true)$/);
	await expect(campo(page)).toHaveAccessibleName('La tua risposta a Claude');
});

// Decisione dell'08/12/2026 (giudizio b8): anche la chat riaperta dall'archivio mostra, per ogni domanda a cui si è risposto, la sua
// carta e «Ti ha chiesto»; mai «Rispondi qui sotto: Claude aspetta.» su una domanda che non aspetta più.
test('dopo il riavvio la domanda risposta è ancora la carta, con «Ti ha chiesto»', async ({
	page
}) => {
	await apri(page);
	await chiedi(page, SOLA);
	await campo(page).fill('Nella stessa pagina');
	await campo(page).press('Enter');
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(carta(page)).toHaveCount(1);
	await page.reload();
	await expect(page.locator('#turni')).toContainText('Ricevuto: «Nella stessa pagina».');
	const primo = page.locator('#turni > li.turno').first();
	await expect(carta(page)).toHaveCount(1);
	await expect(carta(page)).toContainText(`Claude ti chiede: ${DOMANDA}`);
	await expect(carta(page)).not.toContainText('Rispondi qui sotto');
	await expect(primo.locator('.turno__esito')).toContainText(/^Ti ha chiesto\s*in /);
	await expect(primo.locator('.turno__esito .fatto')).toHaveCount(0);
	await expect(punti(page).last()).not.toHaveAttribute('data-aspetta', /^(|true)$/);
	await expect(campo(page)).toHaveAccessibleName('La tua domanda');
	await foto(page, '06-riavvio-domanda-risposta');
});

test('con la finestra dietro: «Claude ti chiede una cosa», senza le parole dell’AI; davanti, niente', async ({
	page
}) => {
	await apri(page, CLAUDE);
	// davanti: la schermata chiede, il lato Rust non mostra niente
	await chiedi(page, SOLA);
	await expect.poll(() => chiamate(page, 'notifica_sistema').then((c) => c.length)).toBe(1);
	expect(await notificheDelSistema(page)).toEqual([]);

	await finestraDietro(page);
	await campo(page).fill('Nella stessa pagina');
	await campo(page).press('Enter');
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	await chiedi(page, LUNGA);
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(2);
	const [, domanda] = await notificheDelSistema(page);
	expect(domanda).toMatchObject({
		titolo: expect.stringMatching(/^Claude ti chiede una cosa in .+/),
		testo: 'Rispondi dalla chat: Claude aspetta.'
	});
	// le parole della persona, non quelle dell'AI: la domanda non è nella notifica
	expect(JSON.stringify(domanda)).not.toMatch(/modulo in inglese lo metto|stessa pagina/);
});

test('Antigravity non ha lo strumento delle domande: chiede a parole, e vale lo stesso', async ({
	page
}) => {
	await apri(page, {
		cli: {
			claude: { installata: false, collegata: false },
			antigravity: { installata: true, collegata: true }
		}
	});
	await chiedi(page, SOLA);
	await expect(carta(page)).toHaveCount(1);
	await expect(carta(page)).toContainText(`Antigravity ti chiede: ${DOMANDA}`);
	await expect(campo(page)).toHaveAttribute('placeholder', 'Rispondi ad Antigravity');
	await expect(punti(page).last()).toHaveAttribute('data-aspetta', /^(|true)$/);
	await campo(page).fill('Nella stessa pagina');
	await campo(page).press('Enter');
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(page.locator('#turni')).toContainText('Ricevuto: «Nella stessa pagina».');
	await expect(carta(page)).toHaveCount(1);
	await expect(carta(page)).toContainText(`Antigravity ti chiede: ${DOMANDA}`);
	await expect(carta(page)).not.toContainText('aspetta');
});

test('col testo al 200% la carta, il campo e il punto stanno nella finestra e non si coprono', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('reasonance-font-size', 'double'));
	for (const misura of [
		{ width: 1280, height: 800 },
		{ width: 800, height: 600 },
		{ width: 390, height: 844 }
	]) {
		await page.setViewportSize(misura);
		await apri(page);
		await chiedi(page, SOLA);
		await expect(page.locator('html')).toHaveAttribute('data-misura', '200');
		// la domanda prende il suo posto a passo finito e sale per mezzo secondo (secondo sguardo, N2): si misura a cose posate
		await expect(page.locator('li.turno[data-passo-in-uscita], [data-arriva]')).toHaveCount(0);
		const g = await page.evaluate(() => {
			// la carta che aspetta è l'ultima: le domande a cui si è già risposto (le iterazioni di prima, nella stessa chat) tengono la
			// loro carta, più in alto (decisione dell'08/12/2026)
			const carte = [...document.querySelectorAll('#turni .turno__chiede')];
			const c = carte.at(-1)!.getBoundingClientRect();
			const f = document.querySelector('#campo')!.getBoundingClientRect();
			const radice = document.scrollingElement!;
			const e = document.elementFromPoint((c.left + c.right) / 2, (c.top + c.bottom) / 2);
			return {
				dentroADestra: c.right <= innerWidth + 0.5 && c.left >= 0,
				scorreDiLato: radice.scrollWidth > radice.clientWidth + 1,
				copertaDalCampo: c.bottom > f.top + 1 && c.top < f.bottom,
				visibile: !!e?.closest('.turno__chiede')
			};
		});
		expect(g, `${misura.width}x${misura.height}`).toEqual({
			dentroADestra: true,
			scorreDiLato: false,
			copertaDalCampo: false,
			visibile: true
		});
		await foto(page, `05-testo-al-200-${misura.width}x${misura.height}`);
	}
});

// Secondo sguardo, b N4: al telefono, mentre l'AI aspetta la risposta, il turno finito sopra la domanda tiene «Guarda la
// pagina» (percorso, #domanda-agente a 390): la correzione di b21 vale solo per il turno che aspetta, non per l'ultimo esito.
test.describe('al telefono', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	test('la domanda che aspetta sta da sola; il turno finito sopra tiene «Guarda la pagina»', async ({
		page
	}) => {
		await apri(page);
		await chiedi(page, 'Fammi una pagina per il mio ristorante');
		await chiedi(page, LUNGA);
		await expect(carta(page)).toHaveCount(1);
		const turni = page.locator('#turni > li.turno');
		const guarda = (n: number) => turni.nth(n).getByRole('button', { name: 'Guarda la pagina' });
		// il turno che aspetta: da solo, niente «Guarda la pagina» (b21)
		await expect(guarda(1)).toHaveCount(0);
		// il turno finito sopra la domanda: il comando resta lì, in vista
		await expect(guarda(0)).toHaveCount(1);
		await expect(guarda(0)).toBeVisible();
		// e si può toccare: il risultato prende lo schermo
		await guarda(0).tap();
		await expect(page.locator('#palco')).toBeVisible();
	});
});
