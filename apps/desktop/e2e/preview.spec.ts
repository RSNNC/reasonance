import { test, expect } from '@playwright/test';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';

const SHOT = (name: string) => ({ path: `test-results/preview/${name}.png` });
const FRAME = 'iframe[title="La pagina, com\'è adesso"]';

// La pagina in una finestra sua (luogo 18, D5), sul banco /dev/preview: la stessa pagina della rotta `anteprima`, con il
// sito d'esempio della stessa origine e il ponte dentro come lo inietta il server Rust. Le parti indicate vanno nel campo
// finto della chat, come nell'app vanno nel campo della chat da cui la pagina viene.
test('finestra staccata: «Indica una parte» → le parti arrivano nel campo della chat', async ({
	page
}) => {
	await page.goto('/dev/preview');
	await expect(
		page.frameLocator(FRAME).getByRole('heading', { name: 'Benvenuto nel sito' })
	).toBeVisible();
	await expect(page.getByText('La richiesta va nella chat di')).toContainText('Ciclofficina Rossi');
	const indica = page.getByRole('button', { name: 'Indica una parte' });
	await expect(indica).toHaveAttribute('aria-pressed', 'false');
	await expect(indica).not.toHaveAttribute('aria-disabled', 'true');
	await page.screenshot(SHOT('01-guarda'));
	await expectNoPageA11yViolations(page);

	await indica.click();
	await expect(indica).toHaveAttribute('aria-pressed', 'true');
	await page.frameLocator(FRAME).locator('#buy').click();
	await page.frameLocator(FRAME).locator('#title').click();

	const campo = page.getByRole('list', { name: 'Parti nel campo' });
	await expect(campo.getByRole('listitem')).toHaveCount(2);
	await expect(campo).toContainText('il pulsante');
	await expect(campo).toContainText('il titolo');
	const prefill = page.getByTestId('prefill');
	await expect(prefill).toContainText('#buy');
	await expect(prefill).toContainText('#title');
	await page.screenshot(SHOT('02-indicate'));
	await expectNoPageA11yViolations(page);

	// un secondo clic su #buy lo toglie anche dal campo; un terzo lo rimette
	await page.frameLocator(FRAME).locator('#buy').click();
	await expect(campo.getByRole('listitem')).toHaveCount(1);
	await page.frameLocator(FRAME).locator('#buy').click();
	await expect(campo.getByRole('listitem')).toHaveCount(2);

	// Esc smette di indicare; le parti restano nel campo
	await page.keyboard.press('Escape');
	await expect(indica).toHaveAttribute('aria-pressed', 'false');
	await expect(campo.getByRole('listitem')).toHaveCount(2);
});

test('finestra staccata: una parte tolta dal campo perde anche il suo segno nella pagina', async ({
	page
}) => {
	await page.goto('/dev/preview');
	await page.getByRole('button', { name: 'Indica una parte' }).click();
	await page.frameLocator(FRAME).locator('#buy').click();
	await page.frameLocator(FRAME).locator('#title').click();
	const campo = page.getByRole('list', { name: 'Parti nel campo' });
	await expect(campo.getByRole('listitem')).toHaveCount(2);
	await campo.getByRole('button', { name: 'Togli il titolo' }).click();
	await expect(campo.getByRole('listitem')).toHaveCount(1);
	// ritoccato, #title torna nel campo: il segno era stato tolto davvero (altrimenti il clic lo toglierebbe)
	await page.frameLocator(FRAME).locator('#title').click();
	await expect(campo.getByRole('listitem')).toHaveCount(2);
});

// Revisione estetica, c P1: dentro il sito non c'è più il fumetto «Commento» (la domanda si scrive nel campo della chat): la parte
// indicata ha solo la sua cornice con il nome, e la richiesta non porta un commento della pagina.
test('finestra staccata: la parte indicata ha la sua cornice, senza fumetto di commento nel sito', async ({
	page
}) => {
	await page.goto('/dev/preview');
	await page.getByRole('button', { name: 'Indica una parte' }).click();
	await page.frameLocator(FRAME).locator('#buy').click();
	await expect(page.frameLocator(FRAME).locator('.rzp-cornice .rzp-nome')).toHaveText(
		'Il pulsante'
	);
	await expect(page.frameLocator(FRAME).getByPlaceholder('Cosa modificare qui…')).toHaveCount(0);
	await expect(page.getByTestId('prefill')).not.toContainText('<commento>');
});

// #222 slice-1b: la foto della regione viaggia con la parte e la richiesta la cita come «Immagine 1».
test('#222 finestra staccata: la foto della parte → la richiesta cita «Immagine 1»', async ({
	page
}) => {
	await page.goto('/dev/preview');
	await page.getByRole('button', { name: 'Indica una parte' }).click();
	await page.frameLocator(FRAME).locator('#buy').click();
	await expect(page.getByTestId('prefill')).toContainText('Immagine 1', { timeout: 10_000 });
	await expect(page.getByTestId('immagini')).toHaveText('1 immagini');
});

// Porting, passo 6b (difetto 9 del giudice): con «Come il computer» nessun attributo della radice cambia quando il computer
// passa dal giorno alla notte, e l'osservatore degli attributi non vede niente: i segni dentro la pagina
// restavano nei colori di prima. L'app ascolta anche il tema del computer (`prefers-color-scheme`) e rimanda i colori.
test('«Come il computer»: se il computer cambia tema ad app aperta, la pagina riceve i colori nuovi', async ({
	page
}) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await page.goto('/dev/preview');
	const frameEl = await page.locator(FRAME).elementHandle();
	const frame = (await frameEl!.contentFrame())!;
	await expect(frame.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
	// nessuna scelta: il tema lo dà il computer, e la radice non ha nessun attributo del tema
	await expect(page.locator('html')).not.toHaveAttribute('data-tema');
	const chiaro = await page.evaluate(() =>
		getComputedStyle(document.documentElement).getPropertyValue('--c-accento').trim()
	);

	// dentro la pagina si raccolgono i colori che il ponte riceve
	await frame.evaluate(() => {
		const w = window as unknown as { __temi: Record<string, string>[] };
		w.__temi = [];
		window.addEventListener('message', (e) => {
			if (e.data?.type === 'preview:theme') w.__temi.push(e.data.theme);
		});
	});

	// il computer passa alla notte
	await page.emulateMedia({ colorScheme: 'dark' });
	const scuro = await page.evaluate(() =>
		getComputedStyle(document.documentElement).getPropertyValue('--c-accento').trim()
	);
	expect(scuro, 'il tema del disegno cambia da sé, senza attributi').not.toBe(chiaro);
	await expect(page.locator('html')).not.toHaveAttribute('data-tema');
	await expect
		.poll(
			() =>
				frame.evaluate(() => {
					const t = (window as unknown as { __temi: Record<string, string>[] }).__temi;
					return t.at(-1)?.accent;
				}),
			{ message: 'la pagina riceve i colori della notte' }
		)
		.toBe(scuro);

	// e al ritorno del giorno
	await page.emulateMedia({ colorScheme: 'light' });
	await expect
		.poll(() =>
			frame.evaluate(
				() => (window as unknown as { __temi: Record<string, string>[] }).__temi.at(-1)?.accent
			)
		)
		.toBe(chiaro);
});

test('«Come il computer»: se il computer chiede più contrasto ad app aperta, la pagina riceve i colori nuovi', async ({
	page
}) => {
	await page.emulateMedia({ contrast: 'no-preference' });
	await page.goto('/dev/preview');
	const frameEl = await page.locator(FRAME).elementHandle();
	const frame = (await frameEl!.contentFrame())!;
	await expect(frame.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
	await expect(page.locator('html')).not.toHaveAttribute('data-contrasto');
	await frame.evaluate(() => {
		const w = window as unknown as { __temi: Record<string, string>[] };
		w.__temi = [];
		window.addEventListener('message', (e) => {
			if (e.data?.type === 'preview:theme') w.__temi.push(e.data.theme);
		});
	});

	await page.emulateMedia({ contrast: 'more' });
	// i colori che la cornice usa non cambiano con più contrasto, ma la pagina li riceve di nuovo: il tema si rimanda a ogni
	// cambio di contrasto del computer, e uno nuovo (un accento che cambiasse) la raggiungerebbe
	await expect
		.poll(() => frame.evaluate(() => (window as unknown as { __temi: unknown[] }).__temi.length))
		.toBeGreaterThan(0);
	expect(
		await frame.evaluate(
			() => (window as unknown as { __temi: Record<string, string>[] }).__temi.at(-1)?.accent
		)
	).toBe(
		await page.evaluate(() =>
			getComputedStyle(document.documentElement).getPropertyValue('--c-accento').trim()
		)
	);
});

// RSNNC/reasonance#3, il proprietario 14/12/2026: «i siti esterni si aprono con il browser di sistema. Ovunque». Un link
// verso un sito su internet, cliccato nella pagina, non cambia l'anteprima: va al browser della persona (nel banco,
// `openExternal` apre una scheda nuova con `window.open`). Le pagine del progetto restano nell'anteprima.
test('un sito su internet cliccato nella pagina si apre nel browser della persona, non nell’anteprima', async ({
	page
}) => {
	await page.addInitScript(() => {
		const w = window as unknown as { __aperti: string[] };
		w.__aperti = [];
		window.open = ((url?: string | URL) => {
			w.__aperti.push(String(url));
			return null;
		}) as typeof window.open;
	});
	await page.goto('/dev/preview');
	const pagina = page.frameLocator(FRAME);
	await expect(pagina.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
	const cornice = page.frame({ url: /preview-fixture/ })!;
	await cornice.evaluate(() => {
		const a = document.createElement('a');
		a.href = 'https://example.com/prezzi';
		a.id = 'fuori';
		a.textContent = 'I prezzi del fornitore';
		document.body.append(a);
	});
	await pagina.locator('#fuori').click();
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __aperti: string[] }).__aperti))
		.toEqual(['https://example.com/prezzi']);
	// l'anteprima è rimasta sulla pagina del progetto
	await expect(pagina.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();

	// anche un `window.open` della pagina verso un sito esterno
	await cornice.evaluate(() => window.open('https://example.org/', '_blank'));
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { __aperti: string[] }).__aperti))
		.toEqual(['https://example.com/prezzi', 'https://example.org/']);

	// mentre si indica una parte, il clic indica e non apre niente
	await page.getByRole('button', { name: 'Indica una parte' }).click();
	await pagina.locator('#fuori').click();
	await expect(
		page.getByRole('list', { name: 'Parti nel campo' }).getByRole('listitem')
	).toHaveCount(1);
	expect(
		await page.evaluate(() => (window as unknown as { __aperti: string[] }).__aperti)
	).toHaveLength(2);
});

// #428: la finestra staccata si chiude da sé, sempre. Sul banco, «Riportala nel risultato» (il comando nella testata, Esc, Ctrl W)
// conta quante volte la finestra l'ha chiesto; nell'app lo ascolta la finestra principale, che chiude questa e riporta la pagina.
test('finestra staccata: «Riportala nel risultato», Esc e Ctrl W la riportano, anche col fuoco dentro il sito (#428)', async ({
	page
}) => {
	await page.goto('/dev/preview');
	const sito = page.frameLocator(FRAME);
	await expect(sito.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
	const riportata = page.getByTestId('riportata');
	const quante = async () => Number(await riportata.textContent());
	await expect(riportata).toHaveText('0');

	// il comando, in fondo alla testata
	const comando = page.getByRole('button', { name: 'Riportala nel risultato' });
	await expect(comando).toBeVisible();
	await comando.click();
	await expect(riportata).toHaveText('1');

	// Esc e Ctrl W col fuoco fuori dal sito (nella testata)
	await page.getByRole('button', { name: 'Indica una parte' }).focus();
	await page.keyboard.press('Escape');
	await expect(riportata).toHaveText('2');
	await page.keyboard.press('Control+w');
	await expect(riportata).toHaveText('3');

	// … e col fuoco dentro il sito, di un'altra origine nell'app: lo dice il ponte
	await sito.locator('#title').click();
	await page.keyboard.press('Escape');
	await expect.poll(quante).toBe(4);
	await page.keyboard.press('Control+w');
	await expect.poll(quante).toBe(5);
	await page.keyboard.press('Meta+w');
	await expect.poll(quante).toBe(6);
});

test('finestra staccata: con «Indica una parte» acceso il primo Esc lo spegne, anche dentro il sito, e solo il secondo riporta la pagina (#428)', async ({
	page
}) => {
	await page.goto('/dev/preview');
	const sito = page.frameLocator(FRAME);
	const indica = page.getByRole('button', { name: 'Indica una parte' });
	await expect(sito.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
	await indica.click();
	await expect(indica).toHaveAttribute('aria-pressed', 'true');
	await sito.locator('#buy').click(); // il fuoco è dentro il sito
	await page.keyboard.press('Escape');
	await expect(indica).toHaveAttribute('aria-pressed', 'false');
	await expect(page.getByTestId('riportata')).toHaveText('0');
	await page.keyboard.press('Escape');
	await expect(page.getByTestId('riportata')).toHaveText('1');
	// le parti indicate restano nel campo: tornare non le perde
	await expect(
		page.getByRole('list', { name: 'Parti nel campo' }).getByRole('listitem')
	).toHaveCount(1);
});
