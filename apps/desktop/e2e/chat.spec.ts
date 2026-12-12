import { test, expect } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { campo, invia, log } from './aiuti';

test('chat: invio un messaggio e ricevo una risposta in streaming accessibile', async ({
	page
}) => {
	await page.goto('/');
	await campo(page).fill('Ciao Claude, spiegami i landmark');
	await page.getByRole('button', { name: 'Invia' }).click();

	// la mia domanda apre il turno, nella conversazione
	await expect(
		log(page).getByText('Ciao Claude, spiegami i landmark', { exact: true })
	).toBeVisible();

	// la risposta arriva in streaming, e lo screen reader la sente a frasi intere dall'annunciatore (#379)
	await expect(log(page).getByText(/Procedo in piccoli passi/)).toBeVisible({ timeout: 10_000 });
	await expect(page.locator('.annunci[aria-live="polite"]')).toContainText(
		'Procedo in piccoli passi'
	);

	// la conversazione non è una regione viva (il testo che arriva si sentirebbe a pezzi); a fine turno non è più
	// occupata, e il testo della risposta è uno solo, per tutti
	await expect(log(page)).not.toHaveAttribute('aria-live', /.+/);
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 10_000 });
	for (const md of await log(page).locator('.turno .md').all())
		await expect(md).not.toHaveAttribute('aria-hidden', 'true');

	// a turno finito l'esito dice «Fatto»; «Che cosa ha fatto» apre le azioni con il nome vero dello strumento
	const turno = log(page).locator('li.turno').last();
	await expect(turno.locator('.turno__esito .fatto')).toHaveText('Fatto');
	const dettaglio = turno.getByRole('button', { name: 'Che cosa ha fatto' });
	await expect(dettaglio).toHaveAttribute('aria-expanded', 'false');
	await dettaglio.click();
	await expect(turno.getByRole('button', { name: 'Nascondi i dettagli' })).toHaveAttribute(
		'aria-expanded',
		'true'
	);
	await expect(turno.locator('.dettaglio')).toContainText('README.md');
	await expect(turno.locator('.dettaglio')).toContainText('1 azione');

	await expectNoPageA11yViolations(page);
});

test('chat: Invio nel campo invia il messaggio (tastiera)', async ({ page }) => {
	await page.goto('/');
	await campo(page).fill('messaggio da tastiera');
	await campo(page).press('Enter');
	await expect(log(page).getByText('messaggio da tastiera', { exact: true })).toBeVisible();
});

test('chat: Maiusc+Invio va a capo e non invia', async ({ page }) => {
	await page.goto('/');
	await campo(page).fill('prima riga');
	await campo(page).press('Shift+Enter');
	await campo(page).pressSequentially('seconda riga');
	await expect(campo(page)).toHaveValue('prima riga\nseconda riga');
	await expect(log(page).locator('.turno__domanda')).toHaveCount(0);
	await invia(page, 'adesso sì');
	await expect(log(page).getByText('adesso sì', { exact: true })).toBeVisible();
});
