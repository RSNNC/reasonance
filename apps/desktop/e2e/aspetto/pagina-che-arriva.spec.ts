import { test, expect, type Page } from '@playwright/test';
import { inMs } from '../aiuti';
import { computer } from '../personas/computer';
import { campo } from '../personas/percorsi';

// La pagina che arriva dove c'era un pannello (#434, `percorso-v1.8.33`; progetto «movimento-pieno»). Dopo «Avvia il progetto» il pannello «Il sito è
// spento» lasciava il posto a un riquadro bianco per due fotogrammi, poi la pagina compariva di colpo (c'era già nella 2.2.1). Ora il pannello sfuma via
// (`--t-uscita`, `--curva-sfuma-via`) e la pagina, che finché non è caricata non si vede, entra con la sola opacità (`--t-dissolvenza`,
// `--curva-dissolvenza`) quando il pannello ha finito, come ogni pagina nuova del disegno e come la pagina che torna dalla finestra staccata (#432).
// Si guarda ciò che si vede, fotogramma per fotogramma: l'opacità del pannello e quella della pagina. Il cambio di versione resta un taglio (N2), e la
// pagina di una cartella che si apre con la sua pagina non sfuma. Uguale con meno movimento: le dissolvenze restano.

const CARTELLA = '/home/persona/progetti/ciclofficina';
test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });

async function apri(page: Page, spento: boolean): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		progettoAvviabile: 'npm run dev',
		progettoSpento: spento,
		apertaDa: { cartella: CARTELLA }
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('#palco .spento[data-cerca]')).toHaveCount(0);
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
}

interface Campione {
	t: number;
	pannello: number;
	pagina: number;
	inArrivo: boolean;
}

/** Cosa si vede a ogni fotogramma dopo `gesto`: l'opacità del pannello (0 se non c'è) e quella della cornice davanti, e se aspetta la sua pagina. */
function campiona(page: Page, gesto: () => Promise<void>, ms: number): Promise<Campione[]> {
	return page
		.evaluate((durata) => {
			(window as unknown as { __campioni: Campione[] }).__campioni = [];
			const inizio = performance.now();
			const giro = () => {
				const t = performance.now() - inizio;
				const pannello = document.querySelector<HTMLElement>('#palco .spento');
				const cornice = document.querySelector<HTMLElement>(
					'#palco iframe.pagina__cornice:not([data-dietro])'
				);
				(window as unknown as { __campioni: Campione[] }).__campioni.push({
					t,
					pannello: pannello ? Number(getComputedStyle(pannello).opacity) : 0,
					pagina: cornice ? Number(getComputedStyle(cornice).opacity) : 0,
					inArrivo: !!cornice?.hasAttribute('data-in-arrivo')
				});
				// almeno `durata`; poi finché la pagina non è arrivata e piena (si carica quando il server risponde: su una macchina lenta
				// dopo la finestra fissa), al più 6 s
				const fermo =
					t >= durata &&
					(!cornice ||
						(!cornice.hasAttribute('data-in-arrivo') &&
							Number(getComputedStyle(cornice).opacity) === 1));
				if (!fermo && t < 6000) requestAnimationFrame(giro);
				else (window as unknown as { __finiti: boolean }).__finiti = true;
			};
			(window as unknown as { __finiti: boolean }).__finiti = false;
			giro();
		}, ms)
		.then(gesto)
		.then(() =>
			page.waitForFunction(() => (window as unknown as { __finiti: boolean }).__finiti, null, {
				timeout: 8000
			})
		)
		.then(() => page.evaluate(() => (window as unknown as { __campioni: Campione[] }).__campioni));
}

for (const [nome, movimento] of [
	['movimento pieno', 'no-preference'],
	['meno movimento', 'reduce']
] as const)
	test(`dopo «Avvia il progetto» il pannello sfuma via e la pagina entra dopo, dissolvendo, mai insieme (${nome})`, async ({
		page
	}) => {
		await page.emulateMedia({ reducedMotion: movimento });
		await apri(page, true);
		const dissolvenza = inMs(
			await page.evaluate(() =>
				getComputedStyle(document.documentElement).getPropertyValue('--t-dissolvenza')
			)
		);
		const uscita = inMs(
			await page.evaluate(() =>
				getComputedStyle(document.documentElement).getPropertyValue('--t-uscita')
			)
		);
		await expect(page.locator('#palco .spento')).toBeVisible();
		const campioni = await campiona(
			page,
			() =>
				page
					.locator('#palco')
					.getByRole('button', { name: /Avvia il progetto/ })
					.click(),
			uscita + dissolvenza + 900
		);
		await expect(
			page.frameLocator('iframe[title^="La pagina, com"]').getByRole('heading', {
				name: 'Benvenuto nel sito'
			})
		).toBeVisible();
		// il pannello c'è all'inizio, pieno, e sfuma via (non sparisce di colpo)
		const conPannello = campioni.filter((c) => c.pannello > 0);
		expect(conPannello.length, 'il pannello si vede').toBeGreaterThan(3);
		const meta = campioni.filter((c) => c.pannello > 0.05 && c.pannello < 0.95);
		expect(meta.length, 'e sfuma: fotogrammi a metà dell’uscita').toBeGreaterThan(2);
		// la pagina non compare di colpo: fotogrammi a metà dell'entrata
		const entra = campioni.filter((c) => c.pagina > 0.05 && c.pagina < 0.95);
		expect(
			entra.length,
			'la pagina entra dissolvendo: fotogrammi a metà dell’entrata'
		).toBeGreaterThan(3);
		// mai il pannello e la pagina leggibili insieme (due testi uno sull'altro), e mai un riquadro bianco in attesa
		const insieme = campioni.filter((c) => Math.min(c.pannello, c.pagina) > 0.05);
		expect(insieme, 'fotogrammi con il pannello e la pagina insieme').toEqual([]);
		// finché non è caricata la pagina non si vede (un riquadro bianco non è una pagina), poi sì
		expect(
			campioni.some((c) => c.inArrivo && c.pagina === 0),
			'la cornice aspetta nascosta'
		).toBe(true);
		expect(campioni.at(-1)!.inArrivo, 'alla fine non aspetta più').toBe(false);
		expect(campioni.at(-1)!.pagina).toBe(1);
		expect(campioni.at(-1)!.pannello).toBe(0);
		// il pannello non si legge più prima che la pagina cominci: attesa zero
		const pannelloFinito = campioni.find((c) => c.t > 50 && c.pannello < 0.02)!;
		const paginaInizia = campioni.find((c) => c.pagina > 0.05)!;
		expect(paginaInizia.t).toBeGreaterThanOrEqual(pannelloFinito.t - 40);
	});

test('il pannello che esce non si può più premere (è inerte), e il fuoco va alla pagina', async ({
	page
}) => {
	await apri(page, true);
	await page
		.locator('#palco')
		.getByRole('button', { name: /Avvia il progetto/ })
		.click();
	await expect(page.locator('#palco .spento[inert]')).toHaveCount(1);
	await expect(page.locator('#palco .spento')).toHaveCount(0, { timeout: 3000 });
	await expect(page.locator('#palco iframe.pagina__cornice:not([data-dietro])')).toBeFocused();
});

test('il cambio di versione resta un taglio: «Ricarica la pagina» non sfuma e non nasconde la pagina', async ({
	page
}) => {
	await apri(page, false);
	await expect(
		page.frameLocator('iframe[title^="La pagina, com"]').getByRole('heading', {
			name: 'Benvenuto nel sito'
		})
	).toBeVisible();
	const campioni = await campiona(
		page,
		async () => {
			await page.locator('#palco').getByRole('button', { name: 'Altro sulla pagina' }).click();
			await page
				.getByRole('dialog', { name: 'Altro sulla pagina' })
				.getByRole('button', { name: /Ricarica la pagina/ })
				.click();
		},
		2500
	);
	// la pagina non sfuma e non aspetta: sempre piena
	expect(
		campioni.filter((c) => c.pagina < 1),
		'fotogrammi con la pagina non piena'
	).toEqual([]);
	expect(campioni.some((c) => c.inArrivo)).toBe(false);
});

test('una cartella che si apre con la sua pagina già accesa non sfuma: il risultato nasce con la sua pagina', async ({
	page
}) => {
	await page.addInitScript(() => {
		const w = window as unknown as { __aspettata: boolean };
		w.__aspettata = false;
		new MutationObserver(() => {
			if (document.querySelector('iframe.pagina__cornice[data-in-arrivo]')) w.__aspettata = true;
		}).observe(document, { subtree: true, childList: true, attributes: true });
	});
	await apri(page, false);
	await expect(page.locator('iframe.pagina__cornice').first()).toBeVisible();
	await page.waitForTimeout(800);
	expect(
		await page.evaluate(() => (window as unknown as { __aspettata: boolean }).__aspettata),
		'la cornice non ha mai aspettato la sua pagina'
	).toBe(false);
});
