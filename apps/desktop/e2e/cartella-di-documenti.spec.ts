import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { computer, type Computer } from './personas/computer';
import { campo } from './personas/percorsi';
import { curriculum, pdf } from './fixtures/documenti';

// La cartella di documenti (#436, punti 12 e 13; `percorso-v1.8.35`, `#casa-progetto-documenti`; dalla giornata tipo, #426). Una cartella senza pagina
// né sito ma con documenti (Word, PDF, fogli) aperta come con `reasonance .`: a destra si apre subito «La cartella», col primo documento segnato
// nell'elenco, non «La pagina» con «Questa cartella non ha una pagina»; gli esempi «Per cominciare» sono sui documenti (parole definitive, writer +
// Codex: `porting/minori-436/parole-definitive.md`); al telefono la tessera dice «N documenti» e apre «La cartella». «La pagina» resta raggiungibile
// come prima. Il computer finto recita il lato Rust: `apertaDa` è la cartella chiesta all'avvio, con i suoi file.

const FOTO = resolve(import.meta.dirname, '../../../screenshot-app-test/minori-436/foto');
async function foto(page: Page, nome: string): Promise<void> {
	mkdirSync(FOTO, { recursive: true });
	await page.waitForTimeout(600);
	await page.screenshot({ path: resolve(FOTO, `${nome}.png`) });
}
const CARTELLA = '/home/persona/documenti/condominio';
const DOCUMENTI = {
	'lettera-amministratore.docx': '',
	'preventivo-bianchi.pdf': '',
	'preventivo-edilnord.pdf': '',
	'verbale-assemblea-marzo.pdf': ''
};

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

/** L'app aperta come con `reasonance .` dentro una cartella di documenti, con i documenti che l'anteprima sa leggere. */
async function apri(page: Page, extra: Partial<Computer> = {}): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
	const word = await curriculum();
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 150,
		radiceProgetti: { scelta: CARTELLA },
		apertaDa: { cartella: CARTELLA, file: DOCUMENTI },
		documenti: {
			'lettera-amministratore.docx': { byte: b64(word) },
			'preventivo-bianchi.pdf': { byte: b64(pdf({ pagine: 1 })) },
			'preventivo-edilnord.pdf': { byte: b64(pdf({ pagine: 1 })) },
			'verbale-assemblea-marzo.pdf': { byte: b64(pdf({ pagine: 2 })) }
		},
		...extra
	});
	await page.goto('/');
	await expect(campo(page)).toBeVisible({ timeout: 20_000 });
	await expect(page.locator('[data-esempi]')).not.toHaveAttribute('data-esempi', 'attesa');
}

const palco = (page: Page) => page.locator('#palco');
const esempi = (page: Page) => page.getByRole('list', { name: 'Per cominciare' });
const viste = (page: Page) => palco(page).getByRole('tab');

test.describe('al computer (1440×900)', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('a destra si apre subito «La cartella», col primo documento segnato; «La pagina» in fondo, come prima raggiungibile', async ({
		page
	}) => {
		await apri(page);
		await expect(palco(page)).toBeVisible();
		// la vista aperta è la cartella, non «La pagina» con «Questa cartella non ha una pagina»
		await expect(palco(page).getByRole('tab', { name: 'La cartella' })).toHaveAttribute(
			'aria-selected',
			'true'
		);
		await expect(palco(page)).not.toContainText('Questa cartella non ha una pagina');
		// l'ordine delle viste: la cartella prima, «La pagina» in fondo
		await expect(viste(page)).toHaveText(['La cartella', 'La storia', 'La pagina']);
		// il primo documento dell'elenco è aperto, e l'elenco lo segna (anche per chi non vede)
		const primo = palco(page).locator('[data-percorso="lettera-amministratore.docx"]');
		await expect(primo).toHaveAttribute('aria-current', 'true');
		await expect(
			palco(page).locator('[data-percorso="verbale-assemblea-marzo.pdf"]')
		).not.toHaveAttribute('aria-current', 'true');
		await expect(palco(page).locator('.lettore__corpo--fuori')).toContainText(
			'lettera-amministratore.docx si apre con il programma del computer'
		);
		await foto(page, 'documenti-1440');
		// «La pagina» si raggiunge come prima, e lì c'è la sua frase
		await palco(page).getByRole('tab', { name: 'La pagina' }).click();
		await expect(palco(page)).toContainText('Questa cartella non ha una pagina');
	});

	test('i tre esempi sono sui documenti, con le parole definitive: il riquadro dice l’azione, il campo la richiesta intera', async ({
		page
	}) => {
		await apri(page);
		await expect(esempi(page).getByRole('button')).toHaveText([
			'Riassumi un documento',
			'Confronta due documenti',
			'Scrivi una risposta'
		]);
		const richieste = [
			'Riassumimi un documento. Se assegna compiti, dimmi a chi. Segnala eventuali scadenze.',
			'Chiedimi quali due documenti confrontare. Metti le differenze in una tabella.',
			'Chiedimi a cosa voglio rispondere e che cosa voglio dire. Poi scrivi la risposta.'
		];
		const nomi = ['Riassumi un documento', 'Confronta due documenti', 'Scrivi una risposta'];
		for (const [i, nome] of nomi.entries()) {
			await campo(page).fill('');
			await esempi(page).getByRole('button', { name: nome }).click();
			await expect(campo(page)).toHaveValue(richieste[i]!);
		}
		// nessuna frase di un'altra cartella
		await expect(page.locator('.casa__esempi')).not.toContainText('Una pagina per il negozio');
	});

	test('il campo non invita a indicare una parte di una pagina che non c’è', async ({ page }) => {
		await apri(page);
		// la richiesta che fa scrivere all'agente dei documenti e nessuna pagina (con una pagina la cartella sarebbe un sito)
		await campo(page).fill('Preparami le anteprime dei documenti');
		await campo(page).press('Enter');
		await expect(page.locator('#turni > li.turno').last()).toBeVisible();
		await expect(campo(page)).toHaveAttribute('placeholder', 'Chiedi una modifica');
	});

	test('con una pagina nella cartella è il suo progetto: «La pagina» prima, gli esempi sul progetto', async ({
		page
	}) => {
		await apri(page, {
			apertaDa: {
				cartella: CARTELLA,
				file: { ...DOCUMENTI, 'index.html': '<h1>Condominio</h1>' }
			}
		});
		await expect(viste(page)).toHaveText(['La pagina', 'La cartella', 'La storia']);
		await expect(esempi(page).getByRole('button').first()).toHaveText('Spiegami il progetto');
	});

	test('una cartella di foto con un biglietto in PDF resta una cartella di foto, senza esempi sui documenti', async ({
		page
	}) => {
		await apri(page, {
			apertaDa: {
				cartella: CARTELLA,
				file: { 'a.jpg': '', 'b.jpg': '', 'c.jpg': '', 'biglietto.pdf': '' }
			}
		});
		await expect(viste(page)).toHaveText(['La pagina', 'La cartella', 'La storia']);
		await expect(esempi(page).getByRole('button').first()).toHaveText('Una pagina per il negozio');
	});

	test('anteprima del Word: una cosa sola che scorre, quella della pagina (#436, punto 14)', async ({
		page
	}) => {
		await apri(page);
		await palco(page).locator('[data-percorso="lettera-amministratore.docx"]').click();
		await expect(palco(page).locator('figure.fuori__anteprima iframe')).toBeVisible({
			timeout: 20_000
		});
		const chi = await scorrono(page);
		expect(chi, `a 1440×900 scorre più di una cosa: ${chi.join(', ')}`).toHaveLength(1);
	});
});

/** Chi scorre dentro il risultato: gli elementi con più contenuto che spazio e una barra (`overflow` auto o scroll), più la cornice di Word. */
async function scorrono(page: Page): Promise<string[]> {
	return page.evaluate(() => {
		const out: string[] = [];
		for (const el of document.querySelectorAll<HTMLElement>('#palco *')) {
			if (el.closest('iframe')) continue;
			const s = getComputedStyle(el);
			if (!/(auto|scroll)/.test(s.overflowY)) continue;
			if (el.clientHeight && el.scrollHeight > el.clientHeight + 1)
				out.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}`);
		}
		// la cornice di Word scorre da sola, sempre: è un'altra barra (il suo documento) e conta come una cosa che scorre
		for (const f of document.querySelectorAll<HTMLIFrameElement>(
			'#palco figure.fuori__anteprima iframe'
		))
			if (f.getBoundingClientRect().height > 0) out.push('iframe');
		return out;
	});
}

test.describe('al telefono (390×844, col tocco)', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('la tessera dice «4 documenti» e apre «La cartella»; la testata dice «La cartella»', async ({
		page
	}) => {
		await apri(page);
		const tessera = page.locator('[data-tessera-progetto]');
		await expect(tessera).toBeVisible();
		await expect(tessera).toContainText('4 documenti');
		await expect(tessera).toHaveAccessibleName(
			/^Apri «La cartella» per condominio\. 4 documenti$/i
		);
		await expect(page.locator('.conversazione__testa [data-apri-anteprima]')).toHaveText(
			'La cartella'
		);
		await foto(page, 'documenti-390-casa');
		await tessera.tap();
		await expect(palco(page)).toBeVisible();
		await expect(palco(page).getByRole('tab', { name: 'La cartella' })).toHaveAttribute(
			'aria-selected',
			'true'
		);
		await expect(
			palco(page).locator('[data-percorso="lettera-amministratore.docx"]')
		).toHaveAttribute('aria-current', 'true');
		await foto(page, 'documenti-390-cartella');
	});

	test('con un documento solo la tessera dice «1 documento»', async ({ page }) => {
		await apri(page, {
			apertaDa: { cartella: CARTELLA, file: { 'relazione.docx': '' } },
			documenti: { 'relazione.docx': { byte: b64(await curriculum()) } }
		});
		await expect(page.locator('[data-tessera-progetto]')).toContainText('1 documento');
		await expect(page.locator('[data-tessera-progetto]')).not.toContainText('1 documenti');
	});
});
