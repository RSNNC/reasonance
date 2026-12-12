import { test, expect } from '@playwright/test';
import { impostazioni, invia } from './aiuti';

/**
 * Non è una prova: è il banco per GUARDARE le schermate dell'interfaccia nuova nei due temi. Gli scatti finiscono in
 * `screenshot-app-test/collaudo/` (fuori da git, su disco). Si guardano a grandezza vera, uno per uno.
 *
 * `pnpm exec playwright test scatti-collaudo --workers=1`
 */
const CARTELLA = '../../screenshot-app-test/collaudo';

for (const tema of ['dark', 'light'] as const) {
	test(`scatti (${tema}): casa, risposta e risultato, che cosa ha fatto, la storia, impostazioni`, async ({
		page
	}) => {
		await page.emulateMedia({ colorScheme: tema });
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/');
		await expect(page.getByRole('heading', { level: 1, name: 'Nuova chat' })).toBeVisible();
		await page.screenshot({ path: `${CARTELLA}/${tema}-1-home.png` });

		await invia(page, 'Ciao, dai un’occhiata al progetto');
		await page.screenshot({ path: `${CARTELLA}/${tema}-2-risposta-e-palco.png` });
		await page.getByRole('button', { name: 'Che cosa ha fatto' }).first().click();
		await page.screenshot({ path: `${CARTELLA}/${tema}-3-lavoro-aperto.png` });

		// i dettagli esatti e il ragionamento stanno nella storia (#377)
		await page.getByRole('button', { name: 'Tutte le azioni nella storia' }).first().click();
		const attivita = page.getByRole('region', { name: 'Il risultato' });
		await attivita.getByRole('button', { name: 'Dettagli' }).first().click();
		await page.screenshot({ path: `${CARTELLA}/${tema}-4-attivita-dettagli.png` });

		await impostazioni(page, 'Voce e lettura');
		await expect(
			page.getByRole('switch', { name: "Suoni quando l'AI finisce o si ferma" })
		).toBeVisible();
		await page.screenshot({ path: `${CARTELLA}/${tema}-5-voce-e-lettura.png` });
	});
}
