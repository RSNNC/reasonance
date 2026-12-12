import { test, expect, beforeEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import Impostazioni from '../src/lib/interfaccia/Impostazioni.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';

/**
 * Le Impostazioni (`interfaccia/Impostazioni.svelte`, design system `.impostazioni`): una finestra sopra il lavoro, la
 * testa con il titolo e la ×, le cinque sezioni in una `nav` «Sezioni» (la scelta ha `aria-current`, le frecce le
 * scorrono), a destra il pannello della sezione con la sua frase in testa. Solo le sezioni del presente: niente Account né
 * istanze (il deploy è uscito, #294). Esc, il clic fuori e la × chiudono.
 */
beforeEach(async () => {
	await page.viewport(1280, 800);
	document.documentElement.dataset.movimento = 'ridotto';
	ui.impostazioni = { aperta: false, sezione: 'ai' };
	return () => {
		ui.impostazioni = { aperta: false, sezione: 'ai' };
		delete document.documentElement.dataset.movimento;
	};
});

const SEZIONI = ['La tua AI', 'Progetti', 'Aspetto', 'Voce e lettura', 'Aggiornamenti', 'Registro'];
type Schermo = Awaited<ReturnType<typeof render>>;
const sezioni = (s: Schermo) => s.getByRole('navigation', { name: 'Sezioni' });
const voce = (s: Schermo, nome: string) => sezioni(s).getByRole('button', { name: nome });
/** Il pannello della sezione aperta (una `section` col nome della sezione). */
const pannello = () =>
	document
		.querySelector<HTMLElement>('.impostazioni__corpo > .imp-pannello')
		?.getAttribute('aria-label');

test('le sezioni del presente, «La tua AI» per prima; niente deploy; a11y pulita', async () => {
	const screen = await render(Impostazioni);
	ui.apriImpostazioni();
	const finestra = screen.getByRole('dialog', { name: 'Impostazioni' });
	await expect.element(finestra).toBeVisible();
	const nomi = [...document.querySelectorAll('.impostazioni__sezioni [data-sezione]')].map((b) =>
		b.textContent?.trim()
	);
	expect(nomi).toEqual(SEZIONI);
	expect(screen.getByRole('button', { name: 'Account' }).query()).toBeNull();
	expect(screen.getByRole('button', { name: 'Le mie istanze' }).query()).toBeNull();
	expect(screen.getByText(/perk/i).query()).toBeNull();

	await expect.element(voce(screen, 'La tua AI')).toHaveAttribute('aria-current', 'true');
	await expect.poll(pannello).toBe('La tua AI');
	await expect.element(screen.getByRole('region', { name: 'La tua AI' })).toBeVisible();
	await expectNoA11yViolations(document.body);
});

test('si apre sulla sezione chiesta (il piede della colonna porta a «La tua AI», il menu a quella giusta)', async () => {
	const screen = await render(Impostazioni);
	ui.apriImpostazioni('voce');
	await expect.element(voce(screen, 'Voce e lettura')).toHaveAttribute('aria-current', 'true');
	expect(voce(screen, 'La tua AI').element().getAttribute('aria-current')).toBeNull();
	await expect.poll(pannello).toBe('Voce e lettura');
});

test('Aspetto: il tema a tre vie, Come il computer / Giorno / Notte; poi Voce e lettura', async () => {
	const screen = await render(Impostazioni);
	ui.apriImpostazioni();
	await voce(screen, 'Aspetto').click();
	await expect.poll(pannello).toBe('Aspetto');
	const tema = screen.getByRole('radiogroup', { name: 'Tema' });
	for (const t of ['Come il computer', 'Giorno', 'Notte'])
		await expect.element(tema.getByRole('radio', { name: t })).toBeInTheDocument();

	await voce(screen, 'Voce e lettura').click();
	await expect.poll(pannello).toBe('Voce e lettura');
});

test('le frecce scorrono le sezioni (Giù, Su, Fine, Inizio) e il fuoco le segue', async () => {
	const screen = await render(Impostazioni);
	ui.apriImpostazioni();
	const prima = voce(screen, 'La tua AI');
	await expect.element(prima).toBeVisible();
	(prima.element() as HTMLElement).focus();
	await userEvent.keyboard('{ArrowDown}');
	await expect.element(voce(screen, 'Progetti')).toHaveFocus();
	expect(ui.impostazioni.sezione).toBe('progetti');
	await expect.element(voce(screen, 'Progetti')).toHaveAttribute('aria-current', 'true');
	await userEvent.keyboard('{End}');
	await expect.element(voce(screen, 'Registro')).toHaveFocus();
	await userEvent.keyboard('{ArrowDown}');
	await expect.element(voce(screen, 'La tua AI')).toHaveFocus();
	await userEvent.keyboard('{ArrowUp}');
	expect(ui.impostazioni.sezione).toBe('registro');
	await userEvent.keyboard('{Home}');
	expect(ui.impostazioni.sezione).toBe('ai');
	// in fila (al telefono) valgono anche Destra e Sinistra
	await userEvent.keyboard('{ArrowRight}');
	expect(ui.impostazioni.sezione).toBe('progetti');
	await userEvent.keyboard('{ArrowLeft}');
	expect(ui.impostazioni.sezione).toBe('ai');
});

test('la × chiude; anche Esc chiude', async () => {
	const screen = await render(Impostazioni);
	ui.apriImpostazioni();
	await screen.getByRole('button', { name: 'Chiudi le impostazioni' }).click();
	expect(ui.impostazioni.aperta).toBe(false);
	await expect.poll(() => document.querySelector('dialog')?.open).toBe(false);

	ui.apriImpostazioni();
	await expect.element(screen.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	await userEvent.keyboard('{Escape}');
	expect(ui.impostazioni.aperta).toBe(false);
	await expect.poll(() => document.querySelector('dialog')?.open).toBe(false);
});

test('il clic fuori dalla finestra la chiude', async () => {
	const screen = await render(Impostazioni);
	ui.apriImpostazioni();
	await expect.element(screen.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
	// il velo dietro la finestra: un punto nell'angolo, fuori dal riquadro
	(document.querySelector('dialog') as HTMLDialogElement).dispatchEvent(
		new MouseEvent('click', { bubbles: true })
	);
	expect(ui.impostazioni.aperta).toBe(false);
});
