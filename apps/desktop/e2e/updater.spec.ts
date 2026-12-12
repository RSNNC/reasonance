import { test, expect, type Page } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { benvenutoVisto, campo, impostazioni } from './aiuti';

// Gli aggiornamenti automatici (#331). Un IPC Tauri finto rende vero `inTauri()`: `check_update` dice se c'è una
// versione nuova, `apply_update` la «scarica» (o fallisce), `riavvia_app` registra il riavvio. Ogni comando finisce in
// `window.__chiamate`. La crittografia è dei test Rust e dell'app vera; qui ciò che la persona vede e fa: l'avviso fermo
// nella pila degli avvisi (design system `percorso-v1.5.1`, #aggiornamento) e la sezione Aggiornamenti.

type Scenario = {
	novita: boolean;
	scaricoFallisce?: boolean;
	automatici?: boolean;
	gestito?: boolean;
	/** Il salvataggio delle bozze fallisce (disco pieno, cartella non scrivibile): #391. */
	bozzeFalliscono?: boolean;
};

async function avvia(page: Page, s: Scenario) {
	await page.addInitScript(benvenutoVisto);
	await page.addInitScript((s: Scenario) => {
		if (s.automatici === false)
			localStorage.setItem('reasonance-aggiornamenti-automatici', 'false');
		const w = window as unknown as {
			__chiamate: string[];
			__bozzeSulDisco: string[];
			__sulDiscoAlRiavvio: string[] | null;
			__TAURI_INTERNALS__: unknown;
		};
		w.__chiamate = [];
		// #391: le bozze che il lato Rust ha FINITO di scrivere (il salvataggio è lento apposta: 150 ms) e quelle che
		// c'erano sul disco nell'istante in cui è partito il riavvio
		w.__bozzeSulDisco = [];
		w.__sulDiscoAlRiavvio = null;
		w.__TAURI_INTERNALS__ = {
			invoke: (cmd: string, args?: { bozze?: Record<string, string> }) => {
				w.__chiamate.push(cmd);
				switch (cmd) {
					case 'archivio_salva_bozze':
						if (s.bozzeFalliscono)
							return Promise.reject(new Error('No space left on device (os error 28)'));
						return new Promise((fatto) =>
							setTimeout(() => {
								w.__bozzeSulDisco = Object.values(args?.bozze ?? {});
								fatto(null);
							}, 150)
						);
					case 'riavvia_app':
						w.__sulDiscoAlRiavvio = [...w.__bozzeSulDisco];
						return Promise.resolve(null);
					case 'archivio_carica':
						return Promise.resolve({ chats: [], bozze: {}, illeggibili: [] });
					case 'updater_uses_tauri':
						return Promise.resolve(false);
					case 'updater_gestito_dal_sistema':
						return Promise.resolve(s.gestito === true);
					case 'cli_detect':
						return Promise.resolve({
							installed: true,
							path: '/usr/local/bin/claude',
							version: '2.1.195'
						});
					case 'cli_access':
						return Promise.resolve({ ready: true, detail: null });
					case 'check_update':
						return Promise.resolve(
							s.novita ? { version: '0.0.2', current: '0.0.1', notes: 'novità' } : null
						);
					case 'apply_update':
						return s.scaricoFallisce
							? Promise.reject(new Error('firma NON verificata: aggiornamento rifiutato'))
							: Promise.resolve('0.0.2');
					default:
						return Promise.resolve(null);
				}
			}
		};
	}, s);
	await page.goto('/');
}

const chiamate = (page: Page) =>
	page.evaluate(() => (window as unknown as { __chiamate: string[] }).__chiamate);
const avviso = (page: Page) => page.locator('.avviso[data-fermo]');

test('automatici (di serie): scarica da sola, dice che è pronta, riavvia solo se glielo chiedi', async ({
	page
}) => {
	await avvia(page, { novita: true });
	await expect(avviso(page)).toContainText('Aggiornamento pronto');
	await expect(avviso(page)).toContainText(
		'Reasonance 0.0.2 è scaricata e la firma è controllata. Le bozze si salvano prima di riavviare.'
	);
	await expect(avviso(page)).toHaveAttribute('role', 'alert');
	await expect(avviso(page).getByRole('button', { name: 'Alla chiusura' })).toBeVisible();
	// fermo: niente ×, e Esc non lo chiude
	await expect(avviso(page).getByRole('button', { name: "Chiudi l'avviso" })).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(avviso(page)).toBeVisible();
	expect(await chiamate(page)).toContain('apply_update');
	expect(await chiamate(page)).not.toContain('riavvia_app');
	// niente «Aggiorna» da premere: il download l'ha già fatto
	await expect(page.getByRole('button', { name: 'Aggiorna', exact: true })).toHaveCount(0);

	await avviso(page).getByRole('button', { name: 'Riavvia adesso' }).click();
	await expect.poll(() => chiamate(page)).toContain('riavvia_app');
});

test('#391 «Riavvia adesso» (Linux): la bozza è già sul disco quando parte il riavvio, anche con un salvataggio lento', async ({
	page
}) => {
	// la frase dell'avviso («Le bozze si salvano prima di riavviare») è vera solo se `riavvia_app` parte DOPO che il lato
	// Rust ha finito di scrivere la bozza. Si scrive e si preme «Riavvia adesso» entro 60 ms: il salvataggio ritardato
	// della bozza (400 ms) non ha ancora lavorato, quindi a salvarla è il riavvio stesso, non il caso.
	await avvia(page, { novita: true });
	await expect(avviso(page)).toContainText('Aggiornamento pronto');
	await campo(page).evaluate(async (el) => {
		const t = el as HTMLTextAreaElement;
		t.value = 'Una bozza non ancora mandata';
		t.dispatchEvent(new Event('input', { bubbles: true }));
		await new Promise((r) => setTimeout(r, 60));
		const bottone = [
			...document.querySelectorAll<HTMLButtonElement>('.avviso[data-fermo] button')
		].find((b) => b.textContent?.trim() === 'Riavvia adesso');
		bottone?.click();
	});
	await expect.poll(() => chiamate(page)).toContain('riavvia_app');
	const alRiavvio = await page.evaluate(
		() => (window as unknown as { __sulDiscoAlRiavvio: string[] | null }).__sulDiscoAlRiavvio
	);
	expect(alRiavvio, 'al riavvio la bozza non era ancora sul disco').toEqual([
		'Una bozza non ancora mandata'
	]);
});

test('se le bozze non si salvano «Riavvia adesso» non riavvia, e lo dice (#391)', async ({
	page
}) => {
	await avvia(page, { novita: true, bozzeFalliscono: true });
	await expect(avviso(page).first()).toContainText('Aggiornamento pronto');
	await campo(page).fill('una richiesta a metà');
	await page
		.locator('.avviso[data-fermo]', { hasText: 'Aggiornamento pronto' })
		.getByRole('button', { name: 'Riavvia adesso' })
		.click();
	// l'avviso fermo del salvataggio fallito dice perché, e il riavvio non parte
	await expect(page.locator('.avviso[data-fermo][data-errore]')).toBeVisible();
	await expect(page.locator('.avviso[data-fermo][data-errore]')).toHaveAttribute('role', 'alert');
	expect(await chiamate(page)).toContain('archivio_salva_bozze');
	expect(await chiamate(page)).not.toContain('riavvia_app');
	await expect(
		page
			.locator('.avviso[data-fermo]', { hasText: 'Aggiornamento pronto' })
			.getByRole('button', { name: 'Riavvia adesso' })
	).toBeVisible();
	await expect(campo(page)).toHaveValue('una richiesta a metà');
});

test('automatici spenti: avvisa e aspetta; scarica solo su «Aggiorna»', async ({ page }) => {
	await avvia(page, { novita: true, automatici: false });
	await expect(avviso(page)).toContainText("C'è Reasonance 0.0.2");
	await expect(avviso(page)).toContainText('Hai la 0.0.1 · novità');
	expect(await chiamate(page)).not.toContain('apply_update');

	await avviso(page).getByRole('button', { name: 'Aggiorna', exact: true }).click();
	await expect(avviso(page)).toContainText('Aggiornamento pronto');
	expect(await chiamate(page)).toContain('apply_update');
});

test("«Più tardi» chiude l'avviso senza aggiornare", async ({ page }) => {
	await avvia(page, { novita: true, automatici: false });
	await expect(avviso(page)).toBeVisible();
	await avviso(page).getByRole('button', { name: 'Più tardi' }).click();
	await expect(avviso(page)).toHaveCount(0);
	expect(await chiamate(page)).not.toContain('apply_update');
});

test("nessun avviso se hai già l'ultima versione", async ({ page }) => {
	await avvia(page, { novita: false });
	await expect(campo(page)).toBeVisible();
	await expect.poll(() => chiamate(page)).toContain('check_update');
	await expect(avviso(page)).toHaveCount(0);
});

test('un download fallito si dice con la frase breve, si può riprovare, e il motivo sta nel registro (D23)', async ({
	page
}) => {
	await avvia(page, { novita: true, scaricoFallisce: true });
	await expect(avviso(page)).toContainText("L'aggiornamento a 0.0.2 non è riuscito");
	await expect(avviso(page)).not.toContainText('firma NON verificata');
	await expect(avviso(page)).toHaveAttribute('data-errore', '');
	await expect(avviso(page).getByRole('button', { name: 'Riprova' })).toBeVisible();
	await avviso(page).getByRole('button', { name: 'Vedi i dettagli' }).click();
	const riga = page
		.getByRole('dialog', { name: 'Impostazioni' })
		.locator('.registro__riga[data-indicata]');
	await expect(riga.locator('.registro__vero')).toContainText('firma NON verificata');
});

test('Impostazioni › Aggiornamenti: stato, interruttore, nessuna violazione a11y', async ({
	page
}) => {
	await avvia(page, { novita: true });
	await expect(avviso(page)).toContainText('Aggiornamento pronto');
	await impostazioni(page, 'Aggiornamenti');
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(finestra.getByRole('region', { name: 'Aggiornamenti' })).toBeVisible();
	await expect(finestra.getByText('La 0.0.2 è pronta: vale dal prossimo avvio.')).toBeVisible();
	await expect(finestra.getByText('novità')).toBeVisible();
	await expect(finestra.getByRole('button', { name: 'Riavvia adesso' })).toBeVisible();

	const interruttore = finestra.getByRole('switch', { name: 'Aggiornamenti automatici' });
	await expect(interruttore).toBeChecked();
	await interruttore.uncheck();
	expect(
		await page.evaluate(() => localStorage.getItem('reasonance-aggiornamenti-automatici'))
	).toBe('false');
	await expectNoPageA11yViolations(page);
});

test('installata da AUR: niente controlli né avvisi; le impostazioni dicono da dove arrivano', async ({
	page
}) => {
	await avvia(page, { novita: true, gestito: true });
	await expect(campo(page)).toBeVisible();
	await expect.poll(() => chiamate(page)).toContain('updater_gestito_dal_sistema');
	expect(await chiamate(page)).not.toContain('check_update');
	await expect(avviso(page)).toHaveCount(0);

	await impostazioni(page, 'Aggiornamenti');
	const finestra = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(
		finestra.getByText(
			/L’hai installata con un gestore di pacchetti \(AUR\): l’aggiornamento arriva da lì/
		)
	).toBeVisible();
	// l'interruttore resta, spento e fermo (design system, `#imp-aggiornamenti-gestore`)
	const automatici = finestra.getByRole('switch', { name: 'Aggiornamenti automatici' });
	await expect(automatici).toBeDisabled();
	await expect(automatici).not.toBeChecked();
	await expect(finestra.getByRole('button', { name: 'Controlla adesso' })).toHaveCount(0);
	await expectNoPageA11yViolations(page);
});
