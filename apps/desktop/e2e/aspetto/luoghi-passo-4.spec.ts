import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { computer, type Computer } from '../personas/computer';
import { controllaIlDisegno } from './controlli-skill';

/**
 * I luoghi del passo 4 (porting, PIANO §3, «Strumenti di prova comuni»), in un file loro accanto a `luoghi.spec.ts` (che è
 * in comune con il passo 3): il primo avvio, Collega, le Impostazioni a righe, gli avvisi fermi. Con il computer finto,
 * alle quattro misure del percorso e nei due temi; in ogni stato niente scorrimento di lato, a 1440×900 di giorno anche
 * axe. Le foto in `screenshot-app-test/luoghi/`, e accanto a quelle del percorso in `screenshot-app-test/fianco-a-fianco/`
 * se la pagina viva risponde (`http://127.0.0.1:4310/percorso/`).
 *
 * `pnpm exec playwright test aspetto/luoghi-passo-4 --workers=1 --project=chromium`.
 */

const RADICE = resolve(import.meta.dirname, '../../../../screenshot-app-test');
const LUOGHI = resolve(RADICE, 'luoghi');
const FIANCO = resolve(RADICE, 'fianco-a-fianco');
// E2E_PERCORSO: un'altra copia della pagina viva (come nelle altre prove dei luoghi), per esempio un'etichetta precisa su un'altra porta
const PERCORSO = process.env.E2E_PERCORSO || 'http://127.0.0.1:4310/percorso/index.html';

const MISURE = [
	{ nome: '1440x900', width: 1440, height: 900 },
	{ nome: '800x600', width: 800, height: 600 },
	{ nome: '1366x640', width: 1366, height: 640 },
	{ nome: '390x844', width: 390, height: 844 }
] as const;
const TEMI = ['giorno', 'notte'] as const;
type Misura = (typeof MISURE)[number];
type Tema = (typeof TEMI)[number];

/** Gli stati di questo passo: il nome della foto e l'indirizzo dello stesso stato nel percorso. */
const STATI = {
	'primo-avvio': '#primo-avvio',
	'primo-avvio-nessuna': '#primo-avvio-nessuna',
	collega: '#collega',
	'collega-codice': '#collega-codice',
	'collega-codice-vuoto': '#collega-codice-vuoto',
	'collega-fatto': '#collega-fatto',
	'collega-browser': '#collega-browser',
	'imp-ai': '#imp-ai',
	'imp-progetti': '#imp-progetti',
	// percorso-v1.8.19: «Reasonance fra gli autori dei commit» spenta (la riga accanto alla cartella, in Progetti)
	'imp-coautore-spento': '#imp-coautore-spento',
	'imp-aspetto': '#imp-aspetto',
	'imp-voce': '#imp-voce',
	'imp-aggiornamenti': '#imp-aggiornamenti',
	'imp-chiave': '#imp-chiave',
	'imp-chiave-rifiutata': '#imp-chiave-rifiutata',
	'imp-chiave-modelli': '#imp-chiave-modelli',
	'imp-voce-scarica': '#imp-voce-scarica',
	// percorso-v1.8.14 (RSNNC/reasonance#408): il computer al limite (la riga resta in ogni stato tranne l'errore), il pacchetto pronto, la prova della voce e dopo «Elimina» (la riga d'esito)
	'imp-voce-limite': '#imp-voce-limite',
	'imp-voce-pronto': '#imp-voce-pronto',
	'imp-voce-prova': '#imp-voce-prova',
	'imp-voce-eliminato': '#imp-voce-eliminato',
	'imp-aggiornamenti-gestore': '#imp-aggiornamenti-gestore',
	// percorso-v1.5.1 (P11): Collega uguale per tutte (D24), il registro (D23), gli avvisi fermi
	'collega-codex': '#collega-codex',
	'collega-codex-chiave-rifiutata': '#collega-codex-chiave-rifiutata',
	'collega-dettagli': '#collega-dettagli',
	registro: '#registro',
	'registro-errori': '#registro-errori',
	'registro-aperta': '#registro-aperta',
	aggiornamento: '#aggiornamento',
	'archivio-avviso': '#archivio-avviso'
} as const;
type Stato = keyof typeof STATI;

test.use({ reducedMotion: 'reduce' });
test.describe.configure({ mode: 'serial' });

let conPercorso = false;
test.beforeAll(async ({ request }) => {
	mkdirSync(LUOGHI, { recursive: true });
	mkdirSync(FIANCO, { recursive: true });
	conPercorso = await request
		.get(PERCORSO, { timeout: 2000 })
		.then((r) => r.ok())
		.catch(() => false);
});

const nomeFoto = (stato: Stato, tema: Tema, m: Misura) => `${stato}-${tema}-${m.nome}.png`;

/** Le cose che ogni stato deve reggere, e la sua foto (come in `luoghi.spec.ts`). */
async function guarda(page: Page, stato: Stato, tema: Tema, m: Misura): Promise<void> {
	await page.evaluate(async () => {
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const inCorsa = document
				.getAnimations()
				.filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
			if (!inCorsa.length) return;
			await Promise.all(inCorsa.map((a) => a.finished.catch(() => undefined)));
		}
	});
	await page.waitForTimeout(100);
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	expect(diLato, `${stato} a ${m.nome}: scorre di lato`).toBe(false);
	if (tema === 'giorno' && m.nome === '1440x900') await expectNoPageA11yViolations(page);
	// i controlli della skill del design system (`controlli-skill.ts`)
	await controllaIlDisegno(page, stato, tema, m.nome);
	await page.screenshot({ path: resolve(LUOGHI, nomeFoto(stato, tema, m)) });
}

/** Il computer del percorso: Claude pronta, Antigravity e opencode da collegare, Qwen troppo vecchia. */
const DEL_PERCORSO: Computer['cli'] = {
	claude: { installata: true, collegata: true },
	codex: { installata: true, collegata: true },
	antigravity: { installata: true, collegata: false },
	opencode: { installata: true, collegata: false },
	qwen: { installata: true, collegata: false, versione: '0.0.1' }
};

async function apri(
	page: Page,
	tema: Tema,
	m: Misura,
	opz: { benvenuto?: boolean; cli?: Computer['cli'] } & Partial<Omit<Computer, 'cli'>> = {}
) {
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.addInitScript(
		([t, visto]) => {
			if (visto) localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
		},
		[tema, !opz.benvenuto] as const
	);
	const { benvenuto: _b, cli, ...resto } = opz;
	await computer(page, { ...resto, cli: cli ?? DEL_PERCORSO, ritmo: 400 });
	await page.goto('/');
}
const benvenuto = (page: Page) =>
	page.getByRole('heading', { level: 1, name: 'Benvenuto in Reasonance' });
const finitaLaRicerca = (page: Page) =>
	expect(page.locator('.ai-riga[data-stato="cerca"]')).toHaveCount(0);

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi del passo 4: primo avvio e Collega (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, { cli: {}, benvenuto: true });
			await expect(benvenuto(page)).toBeVisible();
			await finitaLaRicerca(page);
			await guarda(page, 'primo-avvio-nessuna', tema, m);

			await apri(page, tema, m, { benvenuto: true });
			await expect(benvenuto(page)).toBeVisible();
			await finitaLaRicerca(page);
			await expect(page.locator('.ai-riga').first()).toHaveAttribute('data-stato', 'pronta');
			await guarda(page, 'primo-avvio', tema, m);

			await page.getByRole('button', { name: 'Collega Antigravity CLI' }).click();
			const f = page.getByRole('dialog', { name: 'Collega Antigravity CLI' });
			await expect(f.getByRole('button', { name: "Apri la pagina d'accesso" })).toBeFocused();
			await guarda(page, 'collega', tema, m);

			await f.getByRole('button', { name: 'Apri la pagina' }).click();
			await f.getByRole('button', { name: 'Collega', exact: true }).click();
			await expect(f.getByRole('alert')).toBeVisible();
			await guarda(page, 'collega-codice-vuoto', tema, m);

			await f
				.getByRole('textbox', { name: "Il codice della pagina d'accesso" })
				.fill('4/0AeanS0b…Xk2Q');
			await guarda(page, 'collega-codice', tema, m);

			await f.getByRole('button', { name: 'Collega', exact: true }).click();
			await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
			await guarda(page, 'collega-fatto', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi del passo 4: le Impostazioni (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m);
			await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
				timeout: 20_000
			});
			await page.keyboard.press('Control+,');
			const imp = page.getByRole('dialog', { name: 'Impostazioni' });
			await expect(imp).toBeVisible();
			const sezioni: [Stato, string][] = [
				['imp-ai', 'La tua AI'],
				['imp-progetti', 'Progetti'],
				['imp-aspetto', 'Aspetto'],
				['imp-voce', 'Voce e lettura'],
				['imp-aggiornamenti', 'Aggiornamenti']
			];
			for (const [stato, nome] of sezioni) {
				await imp
					.getByRole('navigation', { name: 'Sezioni' })
					.getByRole('button', { name: nome })
					.click();
				await expect(imp.getByRole('region', { name: nome })).toBeVisible();
				await guarda(page, stato, tema, m);
			}
			// «Reasonance fra gli autori dei commit» (percorso-v1.8.19): spenta, nella sezione Progetti
			await imp
				.getByRole('navigation', { name: 'Sezioni' })
				.getByRole('button', { name: 'Progetti' })
				.click();
			await imp.getByRole('switch', { name: 'Reasonance fra gli autori dei commit' }).uncheck();
			await guarda(page, 'imp-coautore-spento', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi del passo 4: la chiave, il pacchetto voce, il gestore di pacchetti (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				chiaviValide: ['sk-ant-api03-giusta'],
				voce: { fermaA: 0.4 },
				gestitoDalSistema: true
			});
			await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
				timeout: 20_000
			});
			await page.keyboard.press('Control+,');
			const imp = page.getByRole('dialog', { name: 'Impostazioni' });
			await imp.getByRole('button', { name: 'Aggiungi una chiave' }).click();
			await expect(imp.getByRole('region', { name: 'Aggiungi una chiave' })).toBeVisible();
			await imp.getByLabel('La chiave', { exact: true }).fill('sk-ant-api03-sbagliata');
			await guarda(page, 'imp-chiave', tema, m);
			await imp.getByRole('button', { name: 'Prova e salva' }).click();
			await expect(imp.getByRole('alert')).toBeVisible();
			await guarda(page, 'imp-chiave-rifiutata', tema, m);
			await imp.getByLabel('La chiave', { exact: true }).fill('sk-ant-api03-giusta');
			await imp.getByRole('button', { name: 'Prova e salva' }).click();
			await expect(imp.getByRole('region', { name: 'La chiave di Anthropic' })).toBeVisible();
			await guarda(page, 'imp-chiave-modelli', tema, m);

			const sezione = (nome: string) =>
				imp.getByRole('navigation', { name: 'Sezioni' }).getByRole('button', { name: nome });
			await sezione('Voce e lettura').click();
			await imp.getByRole('button', { name: /^Scarica il pacchetto voce/ }).click();
			await expect(
				imp.getByRole('progressbar', { name: 'Scaricamento del pacchetto voce' })
			).toBeVisible();
			await expect(imp.getByText(/Scarico il pacchetto voce: [1-9]\d* di/)).toBeVisible();
			await guarda(page, 'imp-voce-scarica', tema, m);

			await sezione('Aggiornamenti').click();
			await expect(imp.getByText(/gestore di pacchetti \(AUR\)/)).toBeVisible();
			await guarda(page, 'imp-aggiornamenti-gestore', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi del pacchetto voce: il computer al limite, pronto, la prova, dopo «Elimina» (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, { voce: { debole: true, ritmo: 20 } });
			await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
				timeout: 20_000
			});
			await page.keyboard.press('Control+,');
			const imp = page.getByRole('dialog', { name: 'Impostazioni' });
			await expect(imp).toBeVisible();
			await imp
				.getByRole('navigation', { name: 'Sezioni' })
				.getByRole('button', { name: 'Voce e lettura' })
				.click();
			const al_limite =
				'Questo computer è al limite: la dettatura può andare lenta. Per ascoltare le risposte puoi usare la voce di sistema.';
			await expect(imp.getByText(al_limite)).toBeVisible();
			await guarda(page, 'imp-voce-limite', tema, m);
			await imp.getByRole('button', { name: /^Scarica il pacchetto voce/ }).click();
			await expect(imp.getByText(/^Pronta · \d+ MB sul computer$/)).toBeVisible({
				timeout: 15_000
			});
			await expect(
				imp.getByText(al_limite),
				'da pronto la riga del computer al limite resta'
			).toBeVisible();
			await guarda(page, 'imp-voce-pronto', tema, m);
			await imp.getByRole('button', { name: 'Prova la voce' }).click();
			// la riga d'esito visibile (la stessa frase la dice anche la regione per il lettore di schermo, nascosta)
			await expect(imp.locator('.pacchetto .imp-nota')).toHaveText(
				'La voce naturale funziona: è quella che hai appena sentito.'
			);
			await guarda(page, 'imp-voce-prova', tema, m);
			await imp.getByRole('button', { name: 'Elimina il pacchetto voce' }).click();
			await expect(imp.locator('.pacchetto .imp-nota')).toHaveText('Pacchetto voce eliminato.');
			await expect(imp.getByText(al_limite)).toBeVisible();
			await guarda(page, 'imp-voce-eliminato', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`i luoghi del passo 4: Collega di Codex, il registro, gli avvisi fermi (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				cli: { ...DEL_PERCORSO, codex: { installata: true, collegata: false } },
				chiaviValide: ['sk-proj-giusta'],
				aggiornamento: { versione: '2.1.0', note: 'Il registro' },
				archivioRotto: 'Error: database or disk is full (SQLITE_FULL)'
			});
			await expect(page.getByRole('textbox', { name: 'La tua domanda' })).toBeVisible({
				timeout: 20_000
			});
			// gli avvisi fermi: l'archivio che non salva e l'aggiornamento pronto, nella pila
			const archivio = page.locator('.avviso[data-fermo][data-errore]');
			const agg = page.locator('.avviso[data-fermo]').filter({ hasText: 'Aggiornamento pronto' });
			await expect(archivio).toBeVisible({ timeout: 10_000 });
			await expect(agg).toBeVisible({ timeout: 10_000 });
			await guarda(page, 'archivio-avviso', tema, m);
			await page.getByRole('button', { name: 'Alla chiusura' }).click();
			await expect(agg).toHaveCount(0);

			await page.keyboard.press('Control+,');
			const imp = page.getByRole('dialog', { name: 'Impostazioni' });
			await expect(imp).toBeVisible();
			await imp.getByRole('button', { name: /^Collega Codex/ }).click();
			const f = page.getByRole('dialog', { name: 'Collega Codex' });
			await expect(f.getByRole('radiogroup', { name: 'Come accedi a Codex' })).toBeVisible();
			await guarda(page, 'collega-codex', tema, m);
			await f.getByRole('radio', { name: /Con una chiave OpenAI/ }).click();
			await f.getByRole('button', { name: 'Continua' }).click();
			await f.getByRole('textbox', { name: 'La chiave' }).fill('sk-proj-sbagliata-0123456789');
			await f.getByRole('button', { name: 'Salva e collega' }).click();
			await expect(f.getByRole('alert')).toHaveText('La chiave non è stata accettata.');
			await guarda(page, 'collega-codex-chiave-rifiutata', tema, m);
			await f.getByRole('button', { name: 'Vedi i dettagli' }).click();
			const riga = imp.locator('.registro__riga[data-indicata]');
			await expect(riga.locator('.registro__vero')).toContainText('Incorrect API key provided');
			// la chiave che la CLI ripete nel suo errore non c'è: c'è ‹tolto›
			await expect(riga.locator('.registro__vero')).not.toContainText('sk-proj-sbagliata');
			await expect(riga.locator('.registro__vero')).toContainText('‹tolto›');
			await guarda(page, 'collega-dettagli', tema, m);
			await page.keyboard.press('Escape');
			await expect(f).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(f).toBeHidden();

			await page.keyboard.press('Control+,');
			await imp
				.getByRole('navigation', { name: 'Sezioni' })
				.getByRole('button', { name: 'Registro' })
				.click();
			const reg = imp.getByRole('region', { name: 'Registro' });
			await expect(reg).toBeVisible();
			await guarda(page, 'registro', tema, m);
			await reg.getByRole('radio', { name: /Solo gli errori/ }).click();
			await guarda(page, 'registro-errori', tema, m);
			await reg.locator('.registro__riga button.registro__apri').first().click();
			await expect(reg.locator('.registro__dettaglio').first()).toBeVisible();
			await guarda(page, 'registro-aperta', tema, m);
		});

/** Le foto dello stesso stato nella pagina viva del percorso, e le due insieme, fianco a fianco. */
test('fianco a fianco con il percorso (passo 4)', async ({ browser }) => {
	test.skip(!conPercorso, 'la pagina viva del percorso (http://127.0.0.1:4310) non risponde');
	// 31 stati × 8 combinazioni (4 misure × 2 temi) × 4 s di attesa per stato = 992 s, prima di ogni foto: 900 s non bastavano mai (#354)
	test.setTimeout(1_800_000);
	for (const tema of TEMI)
		for (const m of MISURE) {
			const ctx = await browser.newContext({
				viewport: { width: m.width, height: m.height },
				reducedMotion: 'reduce'
			});
			await ctx.addInitScript((t) => {
				localStorage.setItem('reasonance-tema', t);
				localStorage.setItem('reasonance-movimento', 'ridotto');
			}, tema);
			const p = await ctx.newPage();
			for (const [stato, indirizzo] of Object.entries(STATI) as [Stato, string][]) {
				await p.goto('about:blank');
				await p.goto(`${PERCORSO}${indirizzo}`);
				// le AI rispondono entro 1,7 s e si riordinano; Collega e le Impostazioni si aprono a 2,6 s (primo.js)
				await p.waitForTimeout(stato.startsWith('primo') ? 3200 : 4000);
				const percorso = await p.screenshot();
				let app: Buffer;
				try {
					app = readFileSync(resolve(LUOGHI, nomeFoto(stato, tema, m)));
				} catch {
					continue;
				}
				const doppia = await ctx.newPage();
				await doppia.setViewportSize({ width: m.width * 2 + 48, height: m.height + 72 });
				await doppia.setContent(`<!doctype html><meta charset="utf-8">
					<body style="margin:0;padding:12px;display:flex;gap:24px;background:#777;font:600 15px system-ui;color:#fff">
					<figure style="margin:0"><figcaption style="padding:0 0 8px">App · passo 4 · ${stato} · ${tema} · ${m.nome}</figcaption>
					<img src="data:image/png;base64,${app.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
					<figure style="margin:0"><figcaption style="padding:0 0 8px">Percorso v1.5.1 · ${STATI[stato]}</figcaption>
					<img src="data:image/png;base64,${percorso.toString('base64')}" width="${m.width}" height="${m.height}"></figure>
					</body>`);
				await doppia.screenshot({ path: resolve(FIANCO, nomeFoto(stato, tema, m)) });
				await doppia.close();
			}
			await ctx.close();
		}
});
