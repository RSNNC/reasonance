import { test, expect, type Page } from '@playwright/test';
import { campo } from '../aiuti';
import { computer, type Computer } from '../personas/computer';

/**
 * Un velo solo (#373, correzione dopo il giudizio del 03/12/2026, difetti 1 e 5): la conferma del nome, quella di «Rimuovi» e
 * Collega, aperte sopra le Impostazioni, non mettono un secondo velo (`giaVelo` del percorso: il velo è quello delle
 * Impostazioni, e chi si apre sopra sfuma e sale da sé). Prima ogni `<dialog>` modale portava il suo `::backdrop`: quello di
 * chi stava sopra copriva tutta la finestra di sotto, che sbiadiva fino al bianco e saltava di colpo (80% dei punti in entrata,
 * 100% in uscita: `porting/giudizio-373/misure/`). La prova campiona a ogni fotogramma quanti veli si vedono, in entrata e in
 * uscita, con il movimento pieno; e che l'uscita non lasci una copia del velo (`.velo[data-fantasma]`) sopra le Impostazioni.
 * Deve fallire sulla copia di prima: `lavoro/P19` e `porting/correzioni-373`.
 *
 * `E2E_PORTA=1466 pnpm exec playwright test aspetto/velo-unico --workers=1`
 */

test.use({ reducedMotion: 'no-preference', viewport: { width: 1440, height: 900 } });

const LAVORO = 'p-2f9a1c00';
const SENZA = 'p-8d03be00';
const TRE: Partial<Computer> = {
	cli: {
		claude: { installata: true, collegata: true },
		codex: { installata: true, collegata: false }
	},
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

async function apri(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: {}, ...TRE, ritmo: 400 });
	await page.goto('/');
	await expect(campo(page)).toBeVisible();
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: 'Impostazioni' });
	await expect(imp).toBeVisible();
	await imp
		.getByRole('navigation', { name: 'Sezioni' })
		.getByRole('button', { name: 'La tua AI' })
		.click();
	await expect(page.getByRole('group', { name: 'Account di Claude' })).toBeVisible();
	// le Impostazioni sono entrate: il «prima» è ferma
	await page.evaluate(
		() =>
			new Promise<void>((ok) => {
				const t0 = performance.now();
				const f = () =>
					document.getAnimations().some((a) => a.playState === 'running') &&
					performance.now() - t0 < 3000
						? requestAnimationFrame(f)
						: ok();
				f();
			})
	);
}

/**
 * Per `durata` ms, a ogni fotogramma: quanti `::backdrop` non trasparenti ci sono, l'opacità del velo delle Impostazioni, e
 * se c'è la copia di un velo che sfuma. Parte prima del gesto e si legge dopo.
 */
async function campiona(page: Page, durata: number): Promise<void> {
	await page.evaluate((ms) => {
		const w = window as unknown as {
			__veli: { t: number; veli: number; imp: number; copie: number; sopra: number }[];
		};
		w.__veli = [];
		const t0 = performance.now();
		const f = () => {
			// le finestre modali e le immagini che sfumano nel livello superiore (popover): ognuna ha il suo `::backdrop`
			const aperte = [
				...document.querySelectorAll<HTMLElement>('dialog[open], [popover]:popover-open')
			];
			const veli = aperte.filter((d) => {
				const c = getComputedStyle(d, '::backdrop').backgroundColor;
				return c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent';
			}).length;
			const imp = document.querySelector<HTMLDialogElement>('dialog.impostazioni[open]');
			w.__veli.push({
				t: Math.round(performance.now() - t0),
				veli,
				imp: imp ? Number(getComputedStyle(imp, '::backdrop').opacity) : -1,
				copie: document.querySelectorAll('.velo[data-fantasma]').length,
				// l'immagine di una finestra che sfuma, nel livello superiore e ancora visibile (Collega sopra le Impostazioni)
				sopra: [...document.querySelectorAll<HTMLElement>('[data-fantasma]:popover-open')].filter(
					(e) => Number(getComputedStyle(e).opacity) > 0.05
				).length
			});
			if (performance.now() - t0 < ms) requestAnimationFrame(f);
		};
		requestAnimationFrame(f);
	}, durata);
}

async function letti(page: Page, durata: number) {
	await page.waitForTimeout(durata + 200);
	return page.evaluate(
		() =>
			(
				window as unknown as {
					__veli: { t: number; veli: number; imp: number; copie: number; sopra: number }[];
				}
			).__veli
	);
}

function verifica(
	campioni: { t: number; veli: number; imp: number; copie: number; sopra: number }[],
	dove: string,
	{ immagineInCima = false }: { immagineInCima?: boolean } = {}
): void {
	expect(campioni.length, `${dove}: fotogrammi letti`).toBeGreaterThan(10);
	expect(
		Math.max(...campioni.map((c) => c.veli)),
		`${dove}: veli visibili insieme`
	).toBeLessThanOrEqual(1);
	// il velo delle Impostazioni non cambia mai: né si rifà né sfuma mentre chi sta sopra entra o esce
	const imp = campioni.map((c) => c.imp).filter((x) => x >= 0);
	expect(Math.min(...imp), `${dove}: il velo delle Impostazioni`).toBeGreaterThanOrEqual(0.99);
	expect(Math.max(...campioni.map((c) => c.copie)), `${dove}: copie del velo che sfuma`).toBe(0);
	// Una finestra modale sta nel livello superiore: la sua immagine che sfuma deve starci anche lei, se no resta dietro le
	// Impostazioni e la finestra «esce in un fotogramma» (misurato: 66 ms, tutti i punti di colpo). In 300 ms a 60 Hz
	// i fotogrammi con l'immagine ancora visibile sono quasi venti.
	if (immagineInCima)
		expect(
			campioni.filter((c) => c.sopra > 0).length,
			`${dove}: fotogrammi con l'immagine che sfuma in cima`
		).toBeGreaterThan(8);
}

test('la conferma del nome sopra le Impostazioni: un velo solo, in entrata e in uscita', async ({
	page
}) => {
	await apri(page);
	const conti = page.getByRole('group', { name: 'Account di Claude' });
	await campiona(page, 1400);
	await conti.getByRole('button', { name: 'Cambia nome di lavoro@studio.it' }).click();
	await expect(page.getByRole('dialog', { name: 'Come chiami questo account?' })).toBeVisible();
	await page.waitForTimeout(700);
	await page.keyboard.press('Escape');
	verifica(await letti(page, 1400), 'conferma del nome');
});

test('la conferma di «Rimuovi» sopra le Impostazioni: un velo solo, in entrata e in uscita', async ({
	page
}) => {
	await apri(page);
	const conti = page.getByRole('group', { name: 'Account di Claude' });
	await campiona(page, 1400);
	await conti.getByRole('button', { name: 'Rimuovi lavoro@studio.it' }).click();
	await expect(page.getByRole('dialog', { name: 'Rimuovere lavoro@studio.it?' })).toBeVisible();
	await page.waitForTimeout(700);
	await page.keyboard.press('Escape');
	verifica(await letti(page, 1400), 'conferma di «Rimuovi»');
});

test('Collega sopra le Impostazioni: un velo solo, e chiusa con Esc non esce in un fotogramma', async ({
	page
}) => {
	await apri(page);
	const conti = page.getByRole('group', { name: 'Account di Claude' });
	await campiona(page, 1500);
	await conti.getByRole('button', { name: 'Collega Account 3' }).click();
	await expect(page.getByRole('dialog', { name: 'Collega Account 3' })).toBeVisible();
	await page.waitForTimeout(700);
	await page.keyboard.press('Escape');
	verifica(await letti(page, 1500), 'Collega di un account', { immagineInCima: true });
});

test('Collega di un’AI sopra le Impostazioni (c’era già in main): un velo solo', async ({
	page
}) => {
	await apri(page);
	await campiona(page, 1500);
	await page.getByRole('button', { name: 'Collega Codex' }).click();
	await expect(page.getByRole('dialog', { name: 'Collega Codex' })).toBeVisible();
	await page.waitForTimeout(700);
	await page.keyboard.press('Escape');
	verifica(await letti(page, 1500), 'Collega di Codex', { immagineInCima: true });
});

test('le Impostazioni sole: il velo c’è, e chiuse sfumano con la loro immagine e il loro velo', async ({
	page
}) => {
	await apri(page);
	await campiona(page, 900);
	await page.keyboard.press('Escape');
	const c = await letti(page, 900);
	// qui la copia del velo c'è (le Impostazioni sono sole: il velo è il loro) e il velo delle Impostazioni sfuma
	expect(
		Math.max(...c.map((x) => x.copie)),
		'copia del velo dell’uscita delle Impostazioni sole'
	).toBe(1);
});
