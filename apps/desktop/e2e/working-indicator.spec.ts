import { test, expect } from '@playwright/test';
import { campo, log } from './aiuti';

// Mentre l'agente lavora si vede (design system, il passo in corso): nel turno la frase che riempie l'attesa, poi
// l'azione in corso, il tempo, Pausa (e «Ferma», che dal disegno v1.8.46, #396, sta nel campo accanto a «Invia»), e il turno segnato nell'accento. A turno finito tutto si ferma: «Fatto» e
// niente «al lavoro» orfano. Nel browser lo streaming è quello vero del MockAdapter.

test("al lavoro: la frase d'attesa, l'azione in corso, Pausa nel turno e Ferma nel campo; poi «Fatto», e tutto si ferma", async ({
	page
}) => {
	await page.goto('/');

	await campo(page).fill('ciao, costruiamo qualcosa');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();

	const turno = log(page).locator('li.turno').last();
	const passo = turno.locator('.passo__frase');
	// prima della prima azione: la frase che riempie l'attesa (o la prima azione, se il finto è veloce)
	await expect(passo).toContainText(/\S/);
	await expect(turno).toHaveAttribute('data-vivo');
	await expect(log(page)).toHaveAttribute('aria-busy', 'true');
	// mentre lavora, Pausa sta nel turno e «Ferma» nel campo, accanto a «Invia» (#396); il campo resta aperto, «Invia» si accende con del testo
	await expect(turno.getByRole('button', { name: 'Ferma', exact: true })).toHaveCount(0);
	await expect(
		page.locator('.campo__riga').getByRole('button', { name: 'Ferma', exact: true })
	).toBeVisible();
	await expect(turno.getByRole('button', { name: 'Pausa', exact: true })).toBeVisible();
	await expect(campo(page)).toBeEditable();
	await expect(page.getByRole('button', { name: 'Invia', exact: true })).toBeDisabled(); // il campo è vuoto
	await campo(page).fill('e anche questo');
	await expect(page.getByRole('button', { name: 'Invia', exact: true })).toBeEnabled();
	await campo(page).fill('');

	// a turno finito: «Fatto», il passo e il segno del lavoro in corso se ne vanno
	await expect(turno.locator('.turno__esito .fatto')).toHaveText('Fatto', { timeout: 20_000 });
	await expect(turno.locator('.passo')).toHaveCount(0);
	await expect(turno).not.toHaveAttribute('data-vivo');
	await expect(page.getByRole('button', { name: 'Ferma', exact: true })).toHaveCount(0);
});

// Il MockAdapter finisce in poco più di un secondo: con il movimento ridotto Ferma e Pausa si toccano prima che il
// turno finisca.
test('«Ferma» interrompe il turno e lascia scrivere di nuovo', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await campo(page).fill('un lavoro lungo da fermare');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page.getByRole('button', { name: 'Ferma', exact: true }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 10_000 });
	await expect(page.getByRole('button', { name: 'Ferma', exact: true })).toHaveCount(0);
	await expect(campo(page)).toBeEditable();
	// «Fermato · dopo …» e, sotto, la frase di Reasonance su che cosa è rimasto dei file (decisione dell'08/12/2026, giudizio b24):
	// con o senza una frase dell'AI sopra, sempre la stessa riga, mai due
	const turno = log(page).locator('li.turno').last();
	await expect(turno.locator('.turno__esito')).toContainText(/^Fermato\s*dopo /);
	await expect(turno.locator('.turno__nota')).toHaveCount(1);
	await expect(turno.locator('.turno__nota--rimasto')).toHaveText(
		/^(Nessun file è cambiato\.|Prima del fermo (era|erano) già cambiat[oi] .+\.|Il file cambiato fino a qui resta così\.|I \d+ file cambiati fino a qui restano così\.)$/
	);
});

test('«Pausa» trattiene la risposta e «Riprendi» la lascia arrivare', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await campo(page).fill('mettimi in pausa');
	await page.getByRole('button', { name: 'Invia', exact: true }).click();
	await page.getByRole('button', { name: 'Pausa', exact: true }).click();
	const riprendi = page.getByRole('button', { name: 'Riprendi', exact: true });
	await expect(riprendi).toHaveAttribute('aria-pressed', 'true');
	// in pausa la risposta non avanza (il flusso intanto è finito: tutto aspetta nel buffer); l'orologio sì
	const risposta = () => log(page).locator('li.turno .turno__risposta').allInnerTexts();
	const prima = await risposta();
	await page.waitForTimeout(1500);
	expect(await risposta()).toEqual(prima);
	await expect(log(page)).toHaveAttribute('aria-busy', 'true');
	await riprendi.click();
	await expect(
		log(page)
			.getByText(/Ho letto il file/)
			.first()
	).toBeVisible({ timeout: 10_000 });
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 10_000 });
});
