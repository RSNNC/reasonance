import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { campo, log } from './aiuti';
import { chiamate, computer, type Computer } from './personas/computer';

// Dopo «Ferma», che cosa è rimasto (decisione del proprietario, 08/12/2026; giudizio b24 della revisione estetica): sotto «Fermato
// dopo N secondi» una riga dell'app, secondo i file che il turno ha cambiato. Con il computer finto, che recita Claude con il suo
// `Write` di index.html e il punto di ripristino della cartella. Il caso «nessun file» lo provano `working-indicator.spec.ts` (il
// MockAdapter, senza cartella) e `tests/decisioni-turno.test.ts` (tutte e tre le frasi, e il conto del punto che non c'è ancora).

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/decisioni');
async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}

test.use({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });

// una riga dell'agente ogni 1,5 s: il tempo di vedere «Scrivo index.html» e premere «Ferma» prima che il lavoro finisca
const CLAUDE: Computer = { cli: { claude: { installata: true, collegata: true } }, ritmo: 1500 };

async function apri(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, CLAUDE);
	await page.goto('/');
}

/** Scrive, risponde al nome della cartella se lo chiede, e lascia il turno in corso. */
async function manda(page: Page, testo: string): Promise<void> {
	await campo(page).fill(testo);
	await campo(page).press('Enter');
	const cartella = page.getByRole('dialog', { name: 'Come chiamo la cartella?' });
	const chiede = await cartella
		.waitFor({ state: 'visible', timeout: 2000 })
		.then(() => true)
		.catch(() => false);
	if (chiede) await cartella.getByRole('button', { name: 'Crea e comincia' }).click();
}

const UN_FILE =
	/^Prima del fermo era già cambiato un file, index\.html(: con il punto sulla linea torni a com.era)?\.$/;

test('fermato dopo aver scritto un file: la nota nomina il file, sotto «Fermato dopo N secondi»; la frase dell’AI resta sopra', async ({
	page
}) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante');
	const turno = log(page).locator('li.turno').last();
	// l'AI ha scritto la sua frase e sta scrivendo index.html
	await expect(turno.locator('.passo__frase')).toContainText('index.html', { timeout: 15_000 });
	await page.getByRole('button', { name: 'Ferma', exact: true }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	expect((await chiamate(page, 'agent_interrupt')).length).toBe(1);

	// «Fermato · dopo N s» e, sotto, che cosa è rimasto
	await expect(turno.locator('.turno__esito')).toContainText(/^Fermato\s*dopo /);
	const riga = turno.locator('.turno__nota--rimasto');
	await expect(riga).toHaveText(UN_FILE);
	// una riga sola dell'app, nel posto giusto: la frase dell'AI, l'esito, la riga
	await expect(turno.locator('.turno__nota')).toHaveCount(1);
	const ordine = await turno.evaluate((t) =>
		[...t.querySelectorAll('.turno__risposta, .turno__esito, .turno__nota--rimasto')].map((e) =>
			e.classList.contains('turno__risposta')
				? 'risposta'
				: e.classList.contains('turno__esito')
					? 'esito'
					: 'rimasto'
		)
	);
	expect(ordine).toEqual(['risposta', 'esito', 'rimasto']);
	await expect(turno.locator('.turno__risposta')).toHaveText('Preparo la pagina del ristorante.');
	// la riga sta sotto l'esito, nella colonna del testo. Dalla v1.8.41 (l'ora in basso, #354) il turno è una colonna sola e senza
	// la colonna delle ore il pezzo che nasce a passo ancora in uscita (fuori dal flusso, largo zero: `aspetto.css`, b15) sta sul
	// bordo del turno e non più in una colonna sua: si misura a passo uscito, com'è quando la persona lo guarda.
	await expect(turno).not.toHaveAttribute('data-passo-in-uscita');
	const g = await turno.evaluate((t) => {
		const e = t.querySelector('.turno__esito')!.getBoundingClientRect();
		const r = t.querySelector('.turno__nota--rimasto')!.getBoundingClientRect();
		const d = t.querySelector('.turno__domanda')!.getBoundingClientRect();
		return { sotto: r.top >= e.bottom - 1, stessaColonna: Math.abs(r.left - d.left) < 1 };
	});
	expect(g).toEqual({ sotto: true, stessaColonna: true });
	await foto(page, '01-fermato-un-file');
});

test('la riga resta com’è dopo il riavvio (la chat riaperta dall’archivio)', async ({ page }) => {
	await apri(page);
	await manda(page, 'Fammi una pagina per il mio ristorante');
	const turno = log(page).locator('li.turno').last();
	await expect(turno.locator('.passo__frase')).toContainText('index.html', { timeout: 15_000 });
	await page.getByRole('button', { name: 'Ferma', exact: true }).click();
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	await expect(turno.locator('.turno__nota--rimasto')).toHaveText(UN_FILE);
	await page.reload();
	const riaperto = log(page).locator('li.turno').last();
	await expect(riaperto.locator('.turno__esito')).toContainText(/^Fermato\s*dopo /);
	await expect(riaperto.locator('.turno__nota--rimasto')).toHaveText(UN_FILE);
});

test('un turno finito da sé non ha la riga', async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	await computer(page, { cli: { claude: { installata: true, collegata: true } } });
	await page.goto('/');
	await manda(page, 'Fammi una pagina per il mio ristorante');
	await expect(log(page)).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 });
	const turno = log(page).locator('li.turno').last();
	await expect(turno.locator('.turno__esito .fatto')).toHaveText('Fatto');
	await expect(turno.locator('.turno__nota--rimasto')).toHaveCount(0);
});
