import { test, expect } from '@playwright/test';
import {
	aspettaIPassaggi,
	axeScanPage,
	expectNoPageA11yViolations
} from '@reasonance/a11y/playwright';

const SHOT = (name: string) => ({ path: `test-results/settings/${name}.png` });

// Le Impostazioni (banco /dev/settings: la finestra vera, aperta da sola su «La tua AI»). Design system `#imp-…`: la
// testa con la ×, le cinque sezioni in una `nav` «Sezioni» (la scelta ha `aria-current`), a destra le righe.
const finestra = (page: import('@playwright/test').Page) =>
	page.getByRole('dialog', { name: 'Impostazioni' });
const sezione = (page: import('@playwright/test').Page, nome: string) =>
	finestra(page).getByRole('navigation', { name: 'Sezioni' }).getByRole('button', { name: nome });
const pannello = (page: import('@playwright/test').Page, nome: string) =>
	finestra(page).getByRole('region', { name: nome });

test('impostazioni: le sei sezioni (la sesta è il registro, D23), niente Account né istanze; si chiude e si riapre', async ({
	page
}) => {
	await page.goto('/dev/settings');
	await expect(finestra(page)).toBeVisible();
	const sezioni = finestra(page).getByRole('navigation', { name: 'Sezioni' }).getByRole('button');
	await expect(sezioni).toHaveText([
		'La tua AI',
		'Progetti',
		'Aspetto',
		'Voce e lettura',
		'Aggiornamenti',
		'Registro'
	]);
	await expect(sezioni.first()).toHaveAttribute('aria-current', 'true');
	await expect(pannello(page, 'La tua AI')).toBeVisible();
	// «Account» e «Le mie istanze» erano del deploy, uscito da Reasonance (#294)
	await expect(page.getByRole('button', { name: 'Account' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Le mie istanze' })).toHaveCount(0);
	await page.screenshot(SHOT('01-ai'));
	await expectNoPageA11yViolations(page);

	// le frecce cambiano sezione
	await sezioni.first().focus();
	await page.keyboard.press('ArrowDown');
	await expect(sezione(page, 'Progetti')).toHaveAttribute('aria-current', 'true');
	await expect(sezione(page, 'Progetti')).toBeFocused();
	await expect(pannello(page, 'Progetti')).toBeVisible();

	await page.getByRole('button', { name: 'Chiudi le impostazioni' }).click();
	await expect(finestra(page)).toBeHidden();
	await page.getByRole('button', { name: 'Apri le Impostazioni' }).click();
	await expect(finestra(page)).toBeVisible();
	// Esc chiude
	await page.keyboard.press('Escape');
	await expect(finestra(page)).toBeHidden();
});

test('impostazioni → Aspetto: tema Come il computer / Giorno / Notte; niente dettagli tecnici', async ({
	page
}) => {
	await page.goto('/dev/settings');
	await sezione(page, 'Aspetto').click();
	await expect(pannello(page, 'Aspetto')).toBeVisible();

	const html = page.locator('html');
	const tema = finestra(page).getByRole('radiogroup', { name: 'Tema' });
	await expect(tema.getByRole('radio')).toHaveText(['Come il computer', 'Giorno', 'Notte']);
	await tema.getByRole('radio', { name: 'Notte' }).click();
	await expect(tema.getByRole('radio', { name: 'Notte' })).toHaveAttribute('aria-checked', 'true');
	await expect(html).toHaveAttribute('data-tema', 'notte');
	await page.screenshot({ ...SHOT('02-aspetto-notte'), animations: 'disabled' });
	await tema.getByRole('radio', { name: 'Giorno' }).click();
	await expect(html).toHaveAttribute('data-tema', 'giorno');

	// i dettagli tecnici non sono più un interruttore: stanno sempre nell'Attività (#377)
	await expect(
		finestra(page).getByRole('switch', { name: 'Dettagli tecnici delle azioni' })
	).toHaveCount(0);
	await expectNoPageA11yViolations(page);
});

// Il controllo dell'accessibilità misura a passaggi finiti (06/11/2026): a metà del cambio di tema i colori sono
// mescolati e il contrasto non è quello vero. Qui il passaggio dura apposta 3 s: misurato subito, è rosso.
test('il controllo dell’accessibilità aspetta che il cambio di tema sia finito', async ({
	page
}) => {
	await page.goto('/dev/settings');
	await sezione(page, 'Aspetto').click();
	const tema = finestra(page).getByRole('radiogroup', { name: 'Tema' });
	await tema.getByRole('radio', { name: 'Notte' }).click();
	await expect(page.locator('html')).toHaveAttribute('data-tema', 'notte');
	await aspettaIPassaggi(page);
	// il tema sfuma per 240 ms (`theme-anim`): qui il passaggio dei colori dura apposta 3 s, con una regola che vince
	await page.addStyleTag({
		content: ':root body * { transition: color 3s linear, background-color 3s linear !important; }'
	});
	await tema.getByRole('radio', { name: 'Giorno' }).click();
	// Il passaggio si ferma a metà, dove i colori del testo e dello sfondo si incontrano e il contrasto è sbagliato di
	// sicuro. Misurare «subito» dipendeva dai tempi: nei primi ~600 ms i colori sono ancora quasi quelli della Notte e il
	// contrasto regge, così con un controllo veloce la prova era rossa a caso (collaudo dell'08/11/2026).
	await page.waitForFunction(() =>
		document.getAnimations().some((a) => a instanceof CSSTransition)
	);
	await page.evaluate(() => {
		for (const a of document.getAnimations()) {
			if (!(a instanceof CSSTransition)) continue;
			a.pause();
			a.currentTime = Number(a.effect?.getComputedTiming().duration ?? 0) / 2;
		}
	});
	const aMeta = await axeScanPage(page);
	expect(
		aMeta.violations.map((v) => v.id),
		'a metà del passaggio il contrasto è sbagliato'
	).toContain('color-contrast');
	// riparte: il controllo vero deve aspettare che finisca (un altro secondo e mezzo) e misurare i colori del Giorno
	await page.evaluate(() => {
		for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.play();
	});
	await expectNoPageA11yViolations(page);
});

test("impostazioni → Aspetto: la misura del testo, in sette passi, scala tutta l'interfaccia", async ({
	page
}) => {
	await page.goto('/dev/settings');
	await sezione(page, 'Aspetto').click();
	const misura = finestra(page).getByRole('group', { name: 'Misura del testo' });
	const html = page.locator('html');
	const valore = misura.locator('output');
	await expect(valore).toHaveText('100%');
	await misura.getByRole('button', { name: 'Più grande' }).click();
	await expect(valore).toHaveText('112,5%');
	await misura.getByRole('button', { name: 'Più grande' }).click();
	await expect(valore).toHaveText('125%');
	await expect(html).toHaveAttribute('data-misura', '125');
	await page.screenshot(SHOT('03-testo-grande'));
	// fino in fondo: al 200% «Più grande» si ferma
	for (let i = 0; i < 3; i++) await misura.getByRole('button', { name: 'Più grande' }).click();
	await expect(valore).toHaveText('200%');
	await expect(misura.getByRole('button', { name: 'Più grande' })).toHaveAttribute(
		'aria-disabled',
		'true'
	);
	// e si torna indietro un passo alla volta (Ctrl + − 0 sono della finestra: requisiti.spec.ts)
	await misura.getByRole('button', { name: 'Più piccolo' }).click();
	await expect(valore).toHaveText('175%');
});

test('impostazioni → Voce e lettura: lettura, dettatura, suoni, il lettore di schermo', async ({
	page
}) => {
	await page.goto('/dev/settings');
	await sezione(page, 'Voce e lettura').click();
	await expect(pannello(page, 'Voce e lettura')).toBeVisible();
	await expect(
		finestra(page).getByRole('switch', { name: 'Leggi le risposte ad alta voce' })
	).toBeVisible();
	const dettatura = finestra(page).getByRole('radiogroup', { name: 'Quando detti' });
	await dettatura.getByRole('radio', { name: 'Parliamo' }).click();
	expect(await page.evaluate(() => localStorage.getItem('reasonance-dictation-mode'))).toBe(
		'conversation'
	);
	await expect(
		finestra(page).getByRole('switch', { name: "Suoni quando l'AI finisce o si ferma" })
	).toBeVisible();
	await expect(
		finestra(page).getByRole('radiogroup', { name: 'Il lettore di schermo annuncia' })
	).toBeVisible();
	// il pacchetto voce si scarica solo nell'app desktop: qui lo dice
	await expect(finestra(page).getByText("Si scarica nell'app desktop.")).toBeVisible();
	await expectNoPageA11yViolations(page);
});

test("impostazioni → Progetti e Aggiornamenti: fuori dall'app desktop lo dicono", async ({
	page
}) => {
	await page.goto('/dev/settings');
	await sezione(page, 'Progetti').click();
	await expect(pannello(page, 'Progetti')).toBeVisible();
	await expect(finestra(page).getByText(/Si sceglie nell'app desktop/)).toBeVisible();
	await expectNoPageA11yViolations(page);
	await sezione(page, 'Aggiornamenti').click();
	await expect(pannello(page, 'Aggiornamenti')).toBeVisible();
	await expect(
		finestra(page).getByText('Gli aggiornamenti funzionano nell’app installata.')
	).toBeVisible();
	await expectNoPageA11yViolations(page);
});

// Al telefono la finestra è tutto lo schermo e il corpo scorre: il fondo di ogni sezione si raggiunge (giro 2 del passo 4:
// con «bottom: auto» sul <dialog> la finestra era più alta dello schermo e «Aggiungi una chiave» restava fuori, irraggiungibile).
test('al telefono le Impostazioni stanno nello schermo e il fondo di ogni sezione si raggiunge', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/dev/settings');
	await expect(finestra(page)).toBeVisible();
	const box = await finestra(page).boundingBox();
	expect(box && Math.round(box.y + box.height)).toBeLessThanOrEqual(844);
	for (const nome of ['La tua AI', 'Voce e lettura']) {
		await sezione(page, nome).click();
		const ultimo = pannello(page, nome).locator(':scope > *').last();
		await ultimo.scrollIntoViewIfNeeded();
		await expect(ultimo).toBeInViewport();
	}
});
