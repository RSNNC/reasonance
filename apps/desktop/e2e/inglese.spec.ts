import { test, expect as expectDiBase, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expectNoPageA11yViolations } from '@reasonance/a11y/playwright';
import { chiamate, computer, notificheDelSistema, type Computer } from './personas/computer';
import { curriculum, pdf } from './fixtures/documenti';
import {
	DA_CORREGGERE_AXE,
	E,
	k,
	kIn,
	prefisso,
	frase,
	LINGUA,
	controllaITesti,
	controllaLaLingua,
	frasiInItaliano,
	trovaITagli,
	foto,
	noteUsate,
	rapporto,
	trovati
} from './inglese';

/**
 * L'interfaccia in inglese (#383, terzo passo): i luoghi principali che le prove esistenti sanno raggiungere, con la
 * lingua inglese scelta come la sceglie la persona (`PARAGLIDE_LOCALE` = `en`), a 1440×900 e 390×844, di giorno e di notte.
 * In ogni luogo (`controllaLaLingua`, `inglese.ts`): nessuna frase rimasta in italiano, `<html lang="en">`, nessun testo
 * tagliato o fuori dal suo riquadro; a 1440×900 e 390×844 di giorno anche axe. Le foto vanno in `INGLESE_FOTO` (di serie
 * `screenshot-app-test/inglese/`).
 *
 * `pnpm exec playwright test inglese --workers=2`
 */

const MISURE = [
	{ nome: '1440x900', width: 1440, height: 900 },
	{ nome: '390x844', width: 390, height: 844 }
] as const;
const TEMI = ['giorno', 'notte'] as const;
type Misura = (typeof MISURE)[number];
type Tema = (typeof TEMI)[number];

// l'ora che l'app mostra: «02:17» in italiano, «02:17 PM» in inglese con lo spazio che non va a capo (U+00A0, `chat/ore.ts`)
const ORA_VISTA = '\\d\\d:\\d\\d(\u00a0[AP]M)?';

test.use({ reducedMotion: 'reduce' });

// la macchina delle prove è condivisa e a volte è satura: ogni attesa di un'asserzione ha 10 s invece di 5 (nessuna prova
// aspetta un'assenza con questo tempo: quelle hanno il loro `timeout`)
const expect = expectDiBase.configure({ timeout: 10_000 });

/** Apre l'app (nel browser, con il computer finto) in inglese, nel tema e alla misura chiesti. */
async function apri(
	page: Page,
	tema: Tema,
	m: Misura,
	opz: { benvenuto?: boolean; computer?: Partial<Computer> } = {}
) {
	await page.setViewportSize({ width: m.width, height: m.height });
	await page.addInitScript(
		([t, visto, lingua]) => {
			localStorage.setItem('PARAGLIDE_LOCALE', lingua);
			if (visto) localStorage.setItem('reasonance.benvenuto', 'si');
			localStorage.setItem('reasonance-theme', t === 'notte' ? 'dark' : 'light');
		},
		[tema, !opz.benvenuto, LINGUA] as const
	);
	await computer(page, {
		cli: { claude: { installata: true, collegata: true } },
		ritmo: 400,
		...opz.computer
	});
	await page.goto('/');
}

/** Un luogo: la lingua, i tagli, axe (di giorno), la foto. */
async function guarda(page: Page, luogo: string, tema: Tema, m: Misura) {
	await controllaLaLingua(page, `${luogo} (${tema}, ${m.nome})`);
	// axe guarda l'interfaccia, non il sito della persona nella cornice (la pagina d'esempio ha un link di 22 px: a 390 lo dice
	// anche in italiano, e non è di Reasonance)
	if (tema === 'giorno')
		await expectNoPageA11yViolations(page, undefined, ['iframe', ...DA_CORREGGERE_AXE]);
	await foto(page, `${luogo}-${tema}-${m.nome}`);
}

const campo = (page: Page) => page.getByRole('textbox', { name: E('La tua domanda') });
const conversazione = (page: Page) => page.getByRole('list', { name: E('La conversazione') });
const sceltaAi = (page: Page) => page.locator('.conversazione__dove .testata__scelta').nth(1);
const sceltaCartella = (page: Page) =>
	page.locator('.conversazione__dove .testata__scelta').first();
const elencoDelleChat = (page: Page) =>
	page.getByRole('complementary', { name: k('elenco_titolo') });
/** «Projects and chats»: sale dal nome del progetto, con «All chats». */
async function colonnaDelleChat(page: Page) {
	await page.locator('.testata__progetto').click();
	await page
		.getByRole('dialog', { name: k('menu_progetto_titolo') })
		.getByRole('button', { name: prefisso('menu_progetto_tutte_le_chat') })
		.click();
	await expect(elencoDelleChat(page)).toBeVisible();
}
const nuovaChat = (page: Page) =>
	elencoDelleChat(page).getByRole('link', { name: prefisso('elenco_nuova_chat') });
const invia = (page: Page) => page.getByRole('button', { name: E('Invia'), exact: true });

test.afterAll(() => {
	// le frasi che il secondo sguardo (le parole che in inglese non ci sono) ha trovato fuori dalle voci: si riferiscono
	if (rapporto.length) console.log('SOSPETTE', JSON.stringify(rapporto, null, 1));
	// i difetti di spazio dell'inglese già conosciuti (NOTI, «da-correggere»): non fanno cadere la prova, ma si dicono
	for (const n of noteUsate) console.log(`DA CORREGGERE: ${n}`);
	if (trovati.length) console.log('TROVATI\n' + [...new Set(trovati)].join('\n'));
});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`la casa, i menu, il lavoro e le chat (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await apri(page, tema, m);
			await expect(campo(page)).toBeVisible();
			await expect(page.locator('form.campo .campo__nota')).not.toHaveText(
				prefisso('chat_turno_controllo')
			);
			await guarda(page, 'casa', tema, m);

			await sceltaCartella(page).click();
			await expect(page.getByRole('dialog', { name: k('menu_dove_titolo') })).toBeVisible();
			await guarda(page, 'casa-cartella', tema, m);
			await page.keyboard.press('Escape');

			await sceltaAi(page).click();
			await expect(page.getByRole('dialog', { name: k('menu_chi_titolo') })).toBeVisible();
			await guarda(page, 'casa-chi', tema, m);
			await page.keyboard.press('Escape');

			await campo(page).fill(
				'Fammi una pagina per il mio ristorante: orari, menù e come prenotare'
			);
			await invia(page).click();
			const nome = page.getByRole('dialog', { name: k('casa_primo_invio_titolo') });
			await expect(nome).toBeVisible();
			await guarda(page, 'primo-invio', tema, m);
			await nome.getByRole('button', { name: k('casa_primo_invio_crea') }).click();

			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
			await expect(page.locator('.turno[data-vivo] .passo__frase')).toContainText(/\S/);
			await page.waitForTimeout(900);
			await guarda(page, 'lavoro', tema, m);

			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			await guarda(page, 'fatto', tema, m);

			const turno = conversazione(page).locator('li.turno').last();
			await turno.getByRole('button', { name: k('conversazione_turno_cosa_ha_fatto') }).click();
			await page.waitForTimeout(350);
			await guarda(page, 'dettaglio', tema, m);

			// gli allegati: un'immagine e un documento sopra il testo, ognuno si toglie
			await page.locator('form.campo input[type=file]').setInputFiles([
				{
					name: 'officina.png',
					mimeType: 'image/png',
					buffer: readFileSync(resolve(import.meta.dirname, '../static/favicon.png'))
				},
				{ name: 'listino-2026.txt', mimeType: 'text/plain', buffer: Buffer.from('prezzi') }
			]);
			await expect(
				page.getByRole('list', { name: k('campo_allegati') }).getByRole('listitem')
			).toHaveCount(2);
			await campo(page).fill('Metti questa foto in alto e aggiorna i prezzi');
			await guarda(page, 'allegati', tema, m);
			const togli = page.getByRole('button', { name: prefisso('campo_togli_file') });
			const tolgiImmagine = page.getByRole('button', { name: prefisso('campo_togli_immagine') });
			while (await tolgiImmagine.count()) await tolgiImmagine.first().click();
			while (await togli.count()) await togli.first().click();
			await campo(page).fill('');

			// la dettatura senza il pacchetto voce: il campo dice dove scaricarlo
			await page.getByRole('button', { name: prefisso('campo_detta_aria') }).click();
			await expect(page.locator('.campo__avviso')).toBeVisible();
			await guarda(page, 'detta', tema, m);

			// «Stop» a metà del turno
			await campo(page).fill('Fammi anche la pagina dei contatti');
			await invia(page).click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'true');
			await expect(page.locator('.turno[data-vivo="true"]')).toContainText('Preparo la pagina');
			// «Stop» sta nel campo, accanto a «Send» (#396, percorso-v1.8.46)
			await page
				.locator('.campo__riga')
				.getByRole('button', { name: k('conversazione_turno_ferma'), exact: true })
				.click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			await expect(page.locator('.turno__esito').last()).toContainText(
				k('conversazione_turno_fermato')
			);
			await guarda(page, 'fermato', tema, m);

			// le immagini della risposta in miniatura, sotto la riga dei file
			await campo(page).fill('Scrivimi una relazione sui cani, con due immagini');
			await invia(page).click();
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
			const relazione = page.locator('#turni > li.turno').last();
			await expect(relazione.locator('.miniatura img').first()).toHaveAttribute('src', /^blob:/);
			await relazione.locator('.turno__immagini').scrollIntoViewIfNeeded();
			await guarda(page, 'miniature', tema, m);

			// tre avvisi insieme: il documento che si apre col programma del computer, il programma che non parte, il file
			// fuori dalla cartella (il più nuovo in cima)
			for (const nome of ['Disputatio_Canina.docx', 'installa.AppImage', 'modello.docx'])
				await relazione.locator('.md a', { hasText: nome }).click();
			await expect(page.locator('.avviso')).toHaveCount(3);
			await guarda(page, 'avvisi', tema, m);
			const chiudi = page.getByRole('button', { name: k('avvisi_chiudi') });
			// se ne vanno anche da soli (5,2 s): uno può sparire fra il conto e il clic
			while (await chiudi.count())
				await chiudi
					.first()
					.click({ timeout: 2000 })
					.catch(() => {});
			await expect(page.locator('.avviso')).toHaveCount(0);

			await page.locator('.testata__progetto').click();
			await page
				.getByRole('dialog', { name: k('menu_progetto_titolo') })
				.getByRole('button', { name: prefisso('menu_progetto_tutte_le_chat') })
				.click();
			const elenco = page.getByRole('complementary', { name: k('elenco_titolo') });
			await expect(elenco).toBeVisible();
			await guarda(page, 'chat', tema, m);

			await elenco.getByRole('searchbox', { name: k('elenco_cerca') }).fill('ristorante');
			await guarda(page, 'chat-cerca', tema, m);
			await elenco.getByRole('button', { name: k('elenco_svuota_ricerca') }).click();

			await elenco
				.getByRole('button', { name: prefisso('elenco_azioni_su') })
				.first()
				.click();
			await page
				.getByRole('dialog', { name: k('elenco_azioni_sulla_chat') })
				.getByRole('button', { name: prefisso('elenco_elimina') })
				.click();
			await expect(
				page.getByRole('dialog', { name: prefisso('elenco_elimina_titolo') })
			).toBeVisible();
			await guarda(page, 'chat-elimina', tema, m);
			await page.getByRole('button', { name: k('elenco_annulla') }).click();
		});

/** Al telefono il risultato è un foglio: si apre dalla testata («Page») e si richiude con «Back to chat». */
async function vista(
	page: Page,
	m: Misura,
	nome: 'app_palco_vista_pagina' | 'app_palco_vista_cartella' | 'app_palco_vista_storia'
) {
	if (m.width < 768 && !(await page.locator('#palco[data-aperta]').count()))
		await page
			.locator('.conversazione__testa')
			.getByRole('button', { name: k('conversazione_testata_la_pagina') })
			.click();
	await page
		.getByRole('tablist', { name: k('app_palco_che_cosa_guardare') })
		.getByRole('tab', { name: k(nome) })
		.click();
}
async function allaChat(page: Page, m: Misura) {
	if (m.width < 768 && (await page.locator('#palco[data-aperta]').count()))
		await page.getByRole('button', { name: k('app_palco_torna_alla_chat') }).click();
}

/** Una richiesta intera: la cartella nuova, il lavoro, la risposta. */
async function primaRichiesta(page: Page, testo: string) {
	await campo(page).fill(testo);
	await invia(page).click();
	const cartella = page.getByRole('dialog', { name: k('casa_primo_invio_titolo') });
	if (await cartella.isVisible().catch(() => false))
		await cartella.getByRole('button', { name: k('casa_primo_invio_crea') }).click();
	await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
}

for (const tema of TEMI)
	for (const m of MISURE)
		test(`il risultato: cartella, file, storia e linea (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await apri(page, tema, m);
			await primaRichiesta(
				page,
				'Fammi una pagina per il mio ristorante: orari, menù e come prenotare'
			);

			// la cartella senza un file aperto: il lavoro com'è adesso (l'ultima richiesta e i file che ha cambiato)
			await vista(page, m, 'app_palco_vista_cartella');
			await expect(page.locator('.lettore__corpo--esito')).toBeVisible();
			await guarda(page, 'cartella-vuota', tema, m);
			// il codice (di un sito la carta è il file toccato, `index.html`: c P9)
			await page.locator('.esito__grande').first().click();
			await expect(page.locator('.lettore__corpo .sorgente .cod-k').first()).toBeVisible();
			await guarda(page, 'cartella', tema, m);
			await allaChat(page, m);

			// i file di una relazione: il markdown letto e com'è scritto, l'immagine, il documento e il programma
			await primaRichiesta(page, 'Scrivimi una relazione sui cani, con due immagini');
			await vista(page, m, 'app_palco_vista_cartella');
			const apriNellAlbero = async (nome: string) => {
				if (!(await page.getByRole('tree').isVisible()))
					await page.getByRole('button', { name: k('risultato_cartella_mostra_albero') }).click();
				await page.getByRole('treeitem', { name: nome }).click();
			};
			await apriNellAlbero('appunti.md');
			await expect(page.locator('.lettore__corpo--carta .prosa h1')).toHaveText('Appunti');
			await guarda(page, 'letto', tema, m);
			await page.getByRole('radio', { name: k('risultato_cartella_come_scritto') }).click();
			await expect(page.locator('.lettore__corpo .sorgente')).toBeVisible();
			await guarda(page, 'scritto', tema, m);
			await apriNellAlbero('cane.png');
			await expect(page.locator('.lettore__corpo--figura img')).toBeVisible();
			await guarda(page, 'immagine', tema, m);
			await apriNellAlbero('Disputatio_Canina.docx');
			await expect(page.locator('.lettore__corpo--fuori > .fuori').first()).toBeVisible();
			await guarda(page, 'fuori-programma', tema, m);
			await apriNellAlbero('installa.AppImage');
			await expect(page.locator('.fuori')).toContainText(
				k('risultato_cartella_e_programma', { nome: 'installa.AppImage' })
			);
			await guarda(page, 'programma', tema, m);

			// la storia della chat
			await vista(page, m, 'app_palco_vista_storia');
			await expect(page.locator('.storia__turno')).toHaveCount(2);
			await guarda(page, 'storia', tema, m);
			await allaChat(page, m);
			if (m.width >= 768) await vista(page, m, 'app_palco_vista_pagina');

			// la linea: la scheda del primo punto, «Go back here», la conferma, il ritorno con «Undo going back»
			const primo = page.locator('.linea .segno').first();
			// al computer la scheda si apre col fuoco (o al passaggio); al telefono al tocco, come un foglio
			if (m.width < 768) await primo.click();
			else await primo.focus();
			const scheda = page.locator('#scheda');
			await expect(scheda).toHaveAttribute('data-aperta');
			await guarda(page, 'scheda', tema, m);
			await scheda.getByRole('button', { name: k('linea_scheda_torna_qui') }).click();
			await expect(
				scheda.getByRole('button', { name: prefisso('linea_scheda_si_torna') })
			).not.toHaveAttribute('aria-disabled', 'true');
			await guarda(page, 'conferma', tema, m);
			await scheda.getByRole('button', { name: prefisso('linea_scheda_si_torna') }).click();
			await expect(page.locator('.linea .evento:not(.evento--modello)')).toHaveCount(1);
			await expect(
				page.getByRole('button', { name: k('conversazione_turno_annulla_ritorno') }).first()
			).toBeVisible();
			await page.waitForTimeout(400);
			await guarda(page, 'ritorno', tema, m);
		});

// ───────────────────────── il primo avvio, Collega, le Impostazioni ─────────────────────────

/** Il computer del percorso: Claude pronta, Antigravity e opencode da collegare, Qwen troppo vecchia. */
const DEL_PERCORSO: Computer['cli'] = {
	claude: { installata: true, collegata: true },
	codex: { installata: true, collegata: true },
	antigravity: { installata: true, collegata: false },
	opencode: { installata: true, collegata: false },
	qwen: { installata: true, collegata: false, versione: '0.0.1' }
};

const benvenuto = (page: Page) =>
	page.getByRole('heading', { level: 1, name: k('primo_benvenuto') });
const finitaLaRicerca = (page: Page) =>
	expect(page.locator('.ai-riga[data-stato="cerca"]')).toHaveCount(0);
const apriImpostazioni = async (page: Page) => {
	await page.keyboard.press('Control+,');
	const imp = page.getByRole('dialog', { name: k('impostazioni_titolo') });
	await expect(imp).toBeVisible();
	return imp;
};
const sezioneDi = (imp: Locator, chiave: string) =>
	imp
		.getByRole('navigation', { name: k('impostazioni_sezioni') })
		.getByRole('button', { name: k(chiave) });

for (const tema of TEMI)
	for (const m of MISURE)
		test(`il primo avvio e Collega (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, { benvenuto: true, computer: { cli: {} } });
			await expect(benvenuto(page)).toBeVisible();
			await finitaLaRicerca(page);
			await guarda(page, 'primo-avvio-nessuna', tema, m);

			// il computer con le AI: la prima pagina ha il computer senza AI, la seconda apertura gli sovrappone il suo
			await apri(page, tema, m, { benvenuto: true, computer: { cli: DEL_PERCORSO } });
			const seconda = page;
			await expect(benvenuto(seconda)).toBeVisible();
			await finitaLaRicerca(seconda);
			await expect(seconda.locator('.ai-riga').first()).toHaveAttribute('data-stato', 'pronta');
			await guarda(seconda, 'primo-avvio', tema, m);

			const nome = 'Antigravity CLI';
			await seconda.getByRole('button', { name: k('primo_collega_aria', { nome }) }).click();
			const f = seconda.getByRole('dialog', { name: k('primo_collega_titolo', { nome }) });
			await expect(f.getByRole('button', { name: k('primo_collega_apri_pagina') })).toBeFocused();
			await guarda(seconda, 'collega', tema, m);

			await f.getByRole('button', { name: k('primo_collega_apri_pagina') }).click();
			await f.getByRole('button', { name: k('primo_collega_collega'), exact: true }).click();
			await expect(f.getByRole('alert')).toBeVisible();
			await guarda(seconda, 'collega-codice-vuoto', tema, m);

			await f
				.getByRole('textbox', { name: k('primo_collega_codice_etichetta') })
				.fill('4/0AeanS0b…Xk2Q');
			await guarda(seconda, 'collega-codice', tema, m);

			await f.getByRole('button', { name: k('primo_collega_collega'), exact: true }).click();
			await expect(f.locator('.passo-c[data-stato="collegata"]')).toBeVisible();
			await guarda(seconda, 'collega-fatto', tema, m);
		});

// #405 (09/12/2026): Collega Codex annullato da un altro accesso, in inglese: le due righe (il perché e che cosa fare) sono quelle di
// Codex, e nessuna frase resta in italiano, né le parole della CLI («Login cancelled») sono sulla pagina
for (const tema of TEMI)
	for (const m of MISURE)
		test(`Collega Codex annullato da un altro accesso (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				benvenuto: true,
				computer: {
					cli: { codex: { installata: true, collegata: false } },
					loginCade: { codex: 'annullato' }
				}
			});
			await finitaLaRicerca(page);
			const nome = 'Codex';
			await page.getByRole('button', { name: k('primo_collega_aria', { nome }) }).click();
			const f = page.getByRole('dialog', { name: k('primo_collega_titolo', { nome }) });
			await f.getByRole('button', { name: k('primo_collega_continua') }).click();
			const apriPagina = f.getByRole('button', { name: k('primo_collega_apri_pagina') });
			await expect(apriPagina).not.toHaveAttribute('aria-disabled', 'true');
			await apriPagina.click();
			await page.evaluate(() =>
				(window as unknown as { __altroAccessoAvviato: (c: string) => void }).__altroAccessoAvviato(
					'codex'
				)
			);
			await expect(f.getByRole('alert')).toHaveText([
				k('transport_collega_altro_accesso_titolo', { nome }),
				k('transport_collega_altro_accesso_frase')
			]);
			await expect(f).not.toContainText('Login cancelled');
			await guarda(page, 'collega-codex-altro-accesso', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`le Impostazioni, sezione per sezione (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, { computer: { cli: DEL_PERCORSO } });
			await expect(campo(page)).toBeVisible();
			const imp = await apriImpostazioni(page);
			const sezioni: [string, string][] = [
				['imp-ai', 'impostazioni_sezione_ai'],
				['imp-progetti', 'impostazioni_sezione_progetti'],
				['imp-aspetto', 'impostazioni_sezione_aspetto'],
				['imp-voce', 'impostazioni_sezione_voce'],
				['imp-aggiornamenti', 'impostazioni_sezione_aggiornamenti'],
				['imp-registro', 'impostazioni_sezione_registro']
			];
			for (const [luogo, chiave] of sezioni) {
				await sezioneDi(imp, chiave).click();
				await expect(imp.getByRole('region', { name: k(chiave) })).toBeVisible();
				await guarda(page, luogo, tema, m);
			}
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`la chiave, il pacchetto voce, il gestore di pacchetti (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				computer: {
					cli: DEL_PERCORSO,
					chiaviValide: ['sk-ant-api03-giusta'],
					// `debole`: il computer è al limite, e il pacchetto lo dice sotto «Download» (08/12/2026)
					voce: { fermaA: 0.4, debole: true },
					gestitoDalSistema: true
				}
			});
			await expect(campo(page)).toBeVisible();
			const imp = await apriImpostazioni(page);
			await imp.getByRole('button', { name: k('impostazioni_ai_aggiungi') }).click();
			await expect(
				imp.getByRole('region', { name: k('impostazioni_chiave_aggiungi') })
			).toBeVisible();
			await imp
				.getByLabel(k('impostazioni_chiave_la_chiave'), { exact: true })
				.fill('sk-ant-api03-sbagliata');
			await guarda(page, 'imp-chiave', tema, m);
			await imp.getByRole('button', { name: k('impostazioni_chiave_prova_e_salva') }).click();
			await expect(imp.getByRole('alert')).toBeVisible();
			await guarda(page, 'imp-chiave-rifiutata', tema, m);
			await imp
				.getByLabel(k('impostazioni_chiave_la_chiave'), { exact: true })
				.fill('sk-ant-api03-giusta');
			await imp.getByRole('button', { name: k('impostazioni_chiave_prova_e_salva') }).click();
			await expect(
				imp.getByRole('region', { name: k('impostazioni_chiave_di', { nome: 'Anthropic' }) })
			).toBeVisible();
			await guarda(page, 'imp-chiave-modelli', tema, m);

			await sezioneDi(imp, 'impostazioni_sezione_voce').click();
			// un pacchetto solo: il peso da scaricare nella riga di stato, e la frase del computer al limite sotto il comando
			await expect(
				imp.getByText(frase('impostazioni_pacchetto_da_scaricare', { mb: '\\d+' }))
			).toBeVisible();
			await expect(imp.getByText(k('impostazioni_pacchetto_computer_al_limite'))).toBeVisible();
			await guarda(page, 'imp-voce-pacchetto', tema, m);
			await imp
				.getByRole('button', { name: prefisso('impostazioni_pacchetto_scarica_aria') })
				.click();
			await expect(
				imp.getByRole('progressbar', { name: k('impostazioni_pacchetto_scaricamento') })
			).toBeVisible();
			// quello che si vede (`innerText`, con gli spazi a posto: Chromium mette un a capo davanti al pezzo che cambia, che per lui è un blocco):
			// dopo la frase, nello stesso elemento, c'è il fantasma che tiene la larghezza del pezzo («000 of 587 MB», `visibility: hidden` e
			// `aria-hidden`, percorso-v1.8.16): sta in `textContent` ma non si vede e non si legge
			const scarico = imp.locator('.pacchetto__stato > span').first();
			await expect
				.poll(async () => (await scarico.innerText()).replace(/\s+/g, ' ').trim())
				.toMatch(frase('impostazioni_pacchetto_scarico', { fatti: '[1-9]\\d*', totale: '\\d+' }));
			await guarda(page, 'imp-voce-scarica', tema, m);

			await sezioneDi(imp, 'impostazioni_sezione_aggiornamenti').click();
			await expect(imp.getByText(k('impostazioni_agg_gestito'))).toBeVisible();
			await guarda(page, 'imp-aggiornamenti-gestore', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`Collega di Codex, il registro, gli avvisi fermi (${tema}, ${m.nome})`, async ({
			page
		}) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				computer: {
					cli: { ...DEL_PERCORSO, codex: { installata: true, collegata: false } },
					chiaviValide: ['sk-proj-giusta'],
					aggiornamento: { versione: '2.1.0', note: 'Il registro' },
					archivioRotto: 'Error: database or disk is full (SQLITE_FULL)'
				}
			});
			await expect(campo(page)).toBeVisible();
			// gli avvisi fermi: l'archivio che non salva e l'aggiornamento pronto, nella pila
			const archivio = page.locator('.avviso[data-fermo][data-errore]');
			const agg = page
				.locator('.avviso[data-fermo]')
				.filter({ hasText: k('app_aggiornamento_pronto_titolo') });
			await expect(archivio).toBeVisible({ timeout: 10_000 });
			await expect(agg).toBeVisible({ timeout: 10_000 });
			await guarda(page, 'archivio-avviso', tema, m);
			await page.getByRole('button', { name: k('app_aggiornamento_alla_chiusura') }).click();
			await expect(agg).toHaveCount(0);

			const imp = await apriImpostazioni(page);
			await imp
				.getByRole('button', {
					name: new RegExp(`^${k('impostazioni_ai_collega_aria', { nome: 'Codex' })}`)
				})
				.click();
			const f = page.getByRole('dialog', { name: k('primo_collega_titolo', { nome: 'Codex' }) });
			await expect(
				f.getByRole('radiogroup', { name: k('primo_collega_come_accedi', { nome: 'Codex' }) })
			).toBeVisible();
			await guarda(page, 'collega-codex', tema, m);
			await f
				.getByRole('radio', { name: prefisso('transport_ricetta_codex_accesso_chiave_etichetta') })
				.click();
			await f.getByRole('button', { name: k('primo_collega_continua') }).click();
			await f
				.getByRole('textbox', { name: k('primo_collega_chiave') })
				.fill('sk-proj-sbagliata-0123456789');
			await f.getByRole('button', { name: k('primo_collega_salva') }).click();
			await expect(f.getByRole('alert')).toHaveText(k('transport_collega_chiave_non_accettata'));
			await guarda(page, 'collega-codex-chiave-rifiutata', tema, m);
			await f.getByRole('button', { name: k('primo_collega_vedi_i_dettagli') }).click();
			const riga = imp.locator('.registro__riga[data-indicata]');
			await expect(riga.locator('.registro__vero')).toContainText('Incorrect API key provided');
			// la chiave che la CLI ripete nel suo errore non c'è: c'è ‹removed›
			await expect(riga.locator('.registro__vero')).not.toContainText('sk-proj-sbagliata');
			await expect(riga.locator('.registro__vero')).toContainText(k('registro_tolto'));
			await guarda(page, 'collega-dettagli', tema, m);
			await page.keyboard.press('Escape');
			await expect(f).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(f).toBeHidden();

			await apriImpostazioni(page);
			await sezioneDi(imp, 'impostazioni_sezione_registro').click();
			const reg = imp.getByRole('region', { name: k('impostazioni_sezione_registro') });
			await expect(reg).toBeVisible();
			// il segno che sta al posto dei segreti è lo stesso nella garanzia e nelle righe (c'era scritto «‹tolto›» a mano)
			await expect(reg.locator('.registro__garanzia .file')).toHaveText(k('registro_tolto'));
			await guarda(page, 'registro', tema, m);
			await reg.getByRole('radio', { name: k('impostazioni_registro_solo_errori') }).click();
			await guarda(page, 'registro-errori', tema, m);
			await reg.locator('.registro__riga button.registro__apri').first().click();
			await expect(reg.locator('.registro__dettaglio').first()).toBeVisible();
			await guarda(page, 'registro-aperta', tema, m);
		});

// ───────────────────────── «Guarda com'era», la pagina, gli errori, la domanda dell'AI ─────────────────────────

// «Guarda com'era» (#387): la linea con le figurine, la scheda con la miniatura, il risultato com'era (la pagina di allora,
// o la cartella com'era) col suo chip, e il ritorno ad adesso.
for (const tema of TEMI)
	for (const m of MISURE)
		test(`com'era (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await apri(page, tema, m, { computer: { fotoDellaPagina: true } });
			for (const testo of ['Fammi una pagina per il mio ristorante', 'Fai tutto rosso'])
				await primaRichiesta(page, testo);
			const punti = page.locator('.linea button.segno[data-punto]');
			await expect(punti).toHaveCount(2);
			await page.waitForTimeout(2600); // la foto della pagina nasce 1,8 s dopo la fine del turno
			await guarda(page, 'com-era-linea', tema, m);

			// il punto «prima di “Fai tutto rosso”»: la scheda con la miniatura e «See how it looked»
			if (m.width < 768) await punti.nth(1).click();
			else await punti.nth(1).focus();
			const scheda = page.locator('#scheda');
			await expect(
				scheda.getByRole('button', { name: k('linea_scheda_guarda_comera') })
			).toBeVisible();
			await guarda(page, 'com-era-scheda', tema, m);

			// guardare: il risultato com'era, col chip e l'anello; al telefono a tutto schermo
			await scheda.getByRole('button', { name: k('linea_scheda_guarda_comera') }).click();
			await expect(page.locator('#palco[data-passato]')).toBeVisible();
			await expect(page.locator('#palco .anteprima__quando')).toHaveText(
				frase('app_palco_comera_alle', { ora: ORA_VISTA })
			);
			await expect(
				page
					.frameLocator('iframe.pagina__passato')
					.getByRole('heading', { name: 'Trattoria da Marta' })
			).toBeVisible();
			await guarda(page, 'com-era', tema, m);

			// la cartella com'era: l'albero di allora (solo index.html) e «The work as it looked at…»; al telefono l'albero parte chiuso
			await vista(page, m, 'app_palco_vista_cartella');
			await expect(page.locator('.lettore__invito')).toHaveText(
				frase('risultato_cartella_lavoro_comera_alle', { ora: ORA_VISTA })
			);
			if (!(await page.getByRole('tree').isVisible()))
				await page.getByRole('button', { name: k('risultato_cartella_mostra_albero') }).click();
			await expect(page.getByRole('tree').getByRole('treeitem')).toHaveCount(1);
			await guarda(page, 'com-era-cartella', tema, m);

			// si torna ad adesso («Back to now» al computer, «Back to chat» al telefono)
			if (m.width < 768)
				await page.getByRole('button', { name: k('app_palco_torna_alla_chat') }).click();
			// il pulsante del palco (`data-adesso`): in inglese «Back to now» è anche quello della scheda del punto e quello del
			// lettore, e il primo della pagina non è sempre lui
			else
				await page
					.locator('#palco [data-adesso]')
					.getByText(k('app_palco_torna_ad_adesso'), { exact: true })
					.click();
			await expect(page.locator('#palco[data-passato]')).toHaveCount(0);
		});

// la pagina: le parti indicate nel campo, la pagina in una finestra sua (al computer), la pagina spenta; poi la linea dei
// giorni: la prima richiesta ieri sera, la seconda stamattina (le date in inglese: «Yesterday», «Today», il mese)
const PAGINA = (page: Page) => page.frameLocator(`iframe[title="${k('risultato_pagina_adesso')}"]`);
for (const tema of TEMI)
	for (const m of MISURE)
		test(`la pagina e i giorni (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(180_000);
			await page.clock.install({ time: new Date('2026-11-29T19:30:00') });
			await apri(page, tema, m, { computer: { progettoAvviabile: 'pnpm run dev' } });
			await primaRichiesta(
				page,
				'Fammi una pagina per il mio ristorante: orari, menù e come prenotare'
			);

			// «Point to part of the page»: due parti nel campo, con la cornice nella pagina
			await vista(page, m, 'app_palco_vista_pagina');
			const pagina = PAGINA(page);
			await expect(pagina.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
			const indica = page.locator('#palco').getByRole('button', { name: k('app_palco_indica') });
			await expect(indica).not.toHaveAttribute('aria-disabled', 'true');
			await indica.click();
			await pagina.locator('#title').click();
			await pagina.locator('#buy').dispatchEvent('click');
			const parti = page.getByRole('list', { name: k('campo_parti') }).getByRole('listitem');
			await expect(parti).toHaveCount(2);
			await guarda(page, 'indica', tema, m);
			await page.keyboard.press('Escape');
			await expect(indica).toHaveAttribute('aria-pressed', 'false');

			// «In a separate window»: al posto della pagina, «Return the page to the result» (al telefono non c'è)
			if (m.width >= 768) {
				await page
					.locator('#palco')
					.getByRole('button', { name: k('app_palco_in_finestra') })
					.click();
				await expect(page.getByText(k('app_palco_altrove_titolo'))).toBeVisible();
				await guarda(page, 'finestra', tema, m);
				await page.getByRole('button', { name: k('app_palco_riportala') }).click();
				await expect(pagina.getByRole('heading', { name: 'Benvenuto nel sito' })).toBeVisible();
			}

			// la pagina spenta: «More about the page» → «Stop the site», e che cosa si può fare senza l'AI
			await page
				.locator('#palco')
				.getByRole('button', { name: k('app_palco_altro_sulla_pagina') })
				.click();
			await page.getByRole('button', { name: prefisso('app_palco_spegni') }).click();
			// nel risultato: l'annuncio al lettore (`annuncia`, dal fuoco dopo «Spegni il sito», #432) dice la stessa frase fuori dal risultato
			await expect(
				page.locator('#palco').getByText(k('risultato_spenta_sito_spento'))
			).toBeVisible();
			await expect(
				page.getByRole('button', { name: prefisso('risultato_spenta_avvia') })
			).toBeVisible();
			await guarda(page, 'sito-spento', tema, m);

			// il giorno dopo: una richiesta nuova, e la linea salta la notte («yesterday at …» · oggi)
			await allaChat(page, m);
			await page.clock.fastForward('14:00:00');
			await primaRichiesta(page, 'Metti gli orari in evidenza e aggiungi un modulo per prenotare');
			await expect(page.locator('.linea')).toContainText(k('linea_ieri_ora', { ora: '' }).trim());
			await guarda(page, 'giorni', tema, m);
		});

for (const tema of TEMI)
	for (const m of MISURE)
		test(`la scheda d'errore (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				computer: { avvioRotto: 'spawn /usr/bin/claude: EACCES (permesso negato)' }
			});
			await campo(page).fill('Fammi una pagina per il mio ristorante');
			await invia(page).click();
			await page
				.getByRole('dialog', { name: k('casa_primo_invio_titolo') })
				.getByRole('button', { name: k('casa_primo_invio_crea') })
				.click();
			await expect(page.locator('.errore-scheda')).toBeVisible();
			await guarda(page, 'errore', tema, m);
		});

// la domanda dell'agente (#356): «Claude asks you: …» al posto dell'esito, il campo «Reply to Claude»
for (const tema of TEMI)
	for (const m of MISURE)
		test(`la domanda dell'agente (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m);
			await campo(page).fill('Aggiungi il modulo anche in inglese');
			await campo(page).press('Enter');
			const cartella = page.getByRole('dialog', { name: k('casa_primo_invio_titolo') });
			if (
				await cartella.waitFor({ state: 'visible', timeout: 2000 }).then(
					() => true,
					() => false
				)
			)
				await cartella.getByRole('button', { name: k('casa_primo_invio_crea') }).click();
			await expect(page.locator('#turni .turno__chiede')).toBeVisible({ timeout: 15_000 });
			await expect(conversazione(page)).toHaveAttribute('aria-busy', 'false');
			await expect(
				page.getByRole('textbox', { name: k('campo_etichetta_risposta_a', { nome: 'Claude' }) })
			).toBeFocused();
			await guarda(page, 'domanda', tema, m);
		});

// ───────────────────────── la ritirata, le notifiche e la voce, le date ─────────────────────────

/** Una chat già nell'archivio, di un giorno e un'ora scelti. */
const chatDi = (id: string, titolo: string, at: number, cli = 'claude') => ({
	id,
	title: titolo,
	createdAt: at,
	updatedAt: at,
	sessionId: `${id}-0000-4000-8000-000000000001`,
	projectDir: `/home/persona/progetti/${id}`,
	modelSel: { channel: 'cli', cli, model: 'default' },
	messages: [
		{
			id: 'm1',
			role: 'user',
			scelta: `cli:${cli}:default`,
			blocks: [{ kind: 'text', id: 'b1', role: 'user', sentences: [titolo], draft: '' }]
		},
		{
			id: 'm2',
			role: 'assistant',
			scelta: `cli:${cli}:default`,
			blocks: [{ kind: 'text', id: 'b2', role: 'assistant', sentences: ['Fatto.'], draft: '' }]
		}
	]
});

// una chat di una CLI ritirata (Gemini CLI): si rilegge, e si continua con un'altra (#359)
for (const tema of TEMI)
	for (const m of MISURE)
		test(`la chat di una AI ritirata (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				computer: {
					cli: {
						claude: { installata: true, collegata: true },
						antigravity: { installata: true, collegata: true }
					},
					chatSalvate: [
						chatDi('vecchia-gemini', 'Script di backup', Date.now() - 3 * 86_400_000, 'gemini')
					]
				}
			});
			const avviso = page
				.getByRole('status')
				.filter({ hasText: k('conversazione_ritirata_continua', { nome: 'Antigravity' }) });
			await expect(avviso).toBeVisible();
			await guarda(page, 'ritirata', tema, m);
		});

// le notifiche del sistema e la voce: i testi che non stanno nella pagina (la notifica «partita», ciò che si legge ad alta
// voce) sono in inglese, e il lato Rust sa la lingua (`parole_imposta_lingua`, `tts_speak`)
test('le notifiche del sistema, la voce e il lato Rust parlano inglese', async ({ page }) => {
	test.skip(
		LINGUA === 'it',
		'cerca la lingua inglese data al lato Rust e le sue frasi: in italiano non ha senso'
	);
	test.setTimeout(120_000);
	await apri(page, 'giorno', MISURE[0], {
		computer: {
			notifiche: { dietro: true },
			cli: { claude: { installata: true, collegata: true } }
		}
	});
	await expect(campo(page)).toBeVisible();
	expect(await chiamate(page, 'parole_imposta_lingua')).toMatchObject([{ args: { lingua: 'en' } }]);

	await primaRichiesta(page, 'Fammi una pagina per il mio ristorante');
	await expect.poll(() => notificheDelSistema(page)).toHaveLength(1);
	const [notifica] = await notificheDelSistema(page);
	expect(notifica!.titolo).toBe(
		k('notifiche_finito_in', { ai: 'Claude', lavoro: 'Pagina per il mio ristorante' })
	);
	await controllaITesti(page, 'la notifica del sistema', [notifica!.titolo, notifica!.testo]);

	const turno = conversazione(page).locator('li.turno').last();
	await turno.hover();
	await turno.getByRole('button', { name: prefisso('conversazione_turno_leggi') }).click();
	await expect.poll(async () => (await chiamate(page, 'tts_speak')).length).toBe(1);
	expect((await chiamate(page, 'tts_speak'))[0]!.args).toMatchObject({ lang: 'en' });

	// il limite d'uso: la notifica dice dove e che cosa fare
	const seconda = await page.context().newPage();
	await apri(seconda, 'giorno', MISURE[0], {
		computer: {
			cli: { claude: { installata: true, collegata: true } },
			limiteDUso: true,
			notifiche: { dietro: true }
		}
	});
	await primaRichiesta(seconda, 'Fammi una pagina per il mio ristorante');
	await expect.poll(() => notificheDelSistema(seconda)).toHaveLength(1);
	const [limite] = await notificheDelSistema(seconda);
	expect(limite!.titolo).toBe(k('notifiche_limite_titolo', { ai: 'Claude' }));
	await controllaITesti(seconda, 'la notifica del limite d’uso', [limite!.titolo, limite!.testo]);
});

// le date e le ore escono all'inglese dove l'app le mostra: l'elenco delle chat («just now», «04:30 PM», «yesterday», il
// giorno, il mese), il titolo dell'ora, la linea, la storia e il registro
test('le date e le ore in inglese', async ({ page }) => {
	test.skip(
		LINGUA === 'it',
		'cerca le date e le ore scritte all’inglese («04:30 PM», «Thu», «Nov 9»)'
	);
	test.setTimeout(180_000);
	const T = new Date('2026-11-29T19:30:00').getTime();
	await page.clock.install({ time: new Date(T) });
	await apri(page, 'giorno', MISURE[0], {
		computer: {
			chatSalvate: [
				chatDi('c-adesso', 'Pagina uno', T - 10 * 60_000),
				chatDi('c-oggi', 'Pagina due', T - 3 * 3_600_000),
				chatDi('c-ieri', 'Pagina tre', T - 24 * 3_600_000),
				chatDi('c-3g', 'Pagina quattro', T - 3 * 86_400_000),
				chatDi('c-20g', 'Pagina cinque', T - 20 * 86_400_000)
			],
			registroGiorni: [
				{ giorniFa: 1, area: 'Connect', testo: 'test', ora: '09:15' },
				{ giorniFa: 3, area: 'Connect', testo: 'test', ora: '18:45' }
			],
			cli: { claude: { installata: true, collegata: true } }
		}
	});
	await expect(campo(page)).toBeVisible();
	await colonnaDelleChat(page);
	const elenco = elencoDelleChat(page);
	const quando = async (titolo: string) =>
		(await elenco.getByRole('link', { name: new RegExp(`^${titolo}`) }).innerText())
			.split('\n')
			.filter(Boolean)
			.pop();
	expect(await quando('Pagina uno'), 'dieci minuti fa').toBe(k('progetto_quando_ora'));
	// «oggi alle …» (percorso): l'ora dentro resta intera, con lo spazio che non si spezza
	expect(await quando('Pagina due'), 'oggi, l’ora').toMatch(/04:30\u00a0PM$/);
	expect(await quando('Pagina tre'), 'ieri').toBe(k('progetto_quando_ieri'));
	expect(
		await quando('Pagina quattro'),
		'tre giorni fa: il giorno della settimana, per intero'
	).toBe('Thursday');
	expect(await quando('Pagina cinque'), 'venti giorni fa: giorno e mese, per intero').toBe(
		'November 9'
	);
	await controllaLaLingua(page, 'le chat con le date (giorno, 1440x900)');

	// la prima richiesta, ieri sera; la seconda stamattina: le ore, il titolo dell'ora, la linea e la storia
	await nuovaChat(page).click();
	await primaRichiesta(page, 'Fammi una pagina per il mio ristorante');
	await expect(page.locator('.linea')).toContainText(`${k('chat_ore_oggi')}, Sunday, November 29`);
	await page.clock.fastForward('14:00:00');
	await primaRichiesta(page, 'Metti gli orari in evidenza');
	const ore = page.locator('#turni time.ora');
	await expect(ore.first()).toHaveText(/^07:3\d\u00a0PM$/);
	await expect(ore.first()).toHaveAttribute(
		'title',
		/^Sunday, November 29, 2026 at 07:3\d\u00a0PM$/
	);
	await expect(ore.last()).toHaveText(/^0[89]:\d\d\u00a0AM$/);
	await expect(page.locator('.linea')).toContainText(k('linea_ieri_ora', { ora: '' }).trim());
	await expect(page.locator('.linea')).toContainText('Yesterday and today');
	await vista(page, MISURE[0], 'app_palco_vista_storia');
	const giorni = page.locator('.storia__testo').first();
	await expect(giorni).toContainText(k('chat_ore_ieri'));
	await expect(giorni).toContainText(k('chat_ore_oggi'));
	await controllaLaLingua(page, 'la storia con i giorni (giorno, 1440x900)');

	// il registro: i giorni con il mese in inglese
	const imp = await apriImpostazioni(page);
	await sezioneDi(imp, 'impostazioni_sezione_registro').click();
	const reg = imp.getByRole('region', { name: k('impostazioni_sezione_registro') });
	await expect(reg.locator('.registro__data').first()).toBeVisible();
	const date = await reg.locator('.registro__data').allInnerTexts();
	expect(date.join(' | ')).toMatch(
		/Sunday, November 29|Saturday, November 28|Thursday, November 26/
	);
	expect(date.join(' ')).not.toMatch(/novembre|domenica|sabato|giovedì/i);
	await controllaLaLingua(page, 'il registro con le date (giorno, 1440x900)');
});

// la lingua si sceglie dalle Impostazioni → Aspetto: Italiano → English, l'app si riapre in inglese (con la chat di prima), e di
// nuovo Italiano. Non usa l'apertura di sopra: la lingua parte da quella di base, come per chi ha appena installato l'app.
for (const m of MISURE)
	test(`il passaggio da Italiano a English e ritorno (${m.nome})`, async ({ page }) => {
		test.skip(
			LINGUA === 'it',
			'questa prova sceglie la lingua da sé, in entrambi i versi: gira una volta, senza INGLESE_LINGUA'
		);
		test.setTimeout(120_000);
		await page.setViewportSize({ width: m.width, height: m.height });
		await page.addInitScript(() => localStorage.setItem('reasonance.benvenuto', 'si'));
		await computer(page, { cli: { claude: { installata: true, collegata: true } }, ritmo: 300 });
		await page.goto('/');
		const lang = () => page.evaluate(() => document.documentElement.lang);
		const scelta = () => page.evaluate(() => localStorage.getItem('PARAGLIDE_LOCALE'));
		const campoIn = (l: 'it' | 'en') =>
			page.getByRole('textbox', { name: kIn(l, 'campo_etichetta_domanda') });
		const turniIn = (l: 'it' | 'en') =>
			page.getByRole('list', { name: kIn(l, 'conversazione_titolo') });
		const lingueNelleImpostazioni = async (l: 'it' | 'en') => {
			await page.keyboard.press('Control+,');
			const imp = page.getByRole('dialog', { name: kIn(l, 'impostazioni_titolo') });
			await expect(imp).toBeVisible();
			await imp
				.getByRole('navigation', { name: kIn(l, 'impostazioni_sezioni') })
				.getByRole('button', { name: kIn(l, 'impostazioni_sezione_aspetto') })
				.click();
			return imp.getByRole('radiogroup', { name: kIn(l, 'impostazioni_aspetto_lingua') });
		};

		// l'ora del turno (#354, `percorso-v1.8.40`): la colonna a sinistra non c'è più (un turno è una colonna sola); l'ora è l'ultima cosa
		// della riga dell'esito, a destra, su una riga sola: in italiano «10:42», in inglese «10:42 PM», con lo spazio che non va a capo
		// (`chat/ore.ts`). Prima la colonna era larga 44 px in italiano e 60 in inglese (`aspetto.css`, `--colonna-ora`): ora l'ora non la allarga nessuno.
		const colonnaOre = async () => {
			// il passo che finisce sfuma e ha la sua ora (nei comandi): si guarda l'ora dell'esito, a passo uscito
			await expect(page.locator('#turni .turno[data-passo-in-uscita]')).toHaveCount(0);
			return page
				.locator('#turni .turno')
				.first()
				.evaluate((t) => {
					const o = t.querySelector('.turno__esito time.ora')!;
					const r = o.getBoundingClientRect();
					const e = o.closest('.turno__esito')!.getBoundingClientRect();
					return {
						colonne: getComputedStyle(t).gridTemplateColumns.split(' ').length,
						ora: o.textContent ?? '',
						unaRiga: o.getClientRects().length === 1,
						aDestra: Math.abs(e.right - r.right) <= 2
					};
				});
		};

		// all'inizio: italiano (la lingua di base, nessuna scelta dell'inglese)
		await expect(campoIn('it')).toBeVisible();
		expect(await lang()).toBe('it');
		expect(await scelta()).not.toBe('en');
		await campoIn('it').fill('Fammi una pagina per il mio ristorante');
		await campoIn('it').press('Enter');
		await page
			.getByRole('dialog', { name: kIn('it', 'casa_primo_invio_titolo') })
			.getByRole('button', { name: kIn('it', 'casa_primo_invio_crea') })
			.click();
		await expect(turniIn('it')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
		const inItaliano = await colonnaOre();
		expect(inItaliano.colonne, 'il turno ha una colonna sola, in italiano').toBe(1);
		expect(inItaliano.ora, 'l’ora in italiano').toMatch(/^\d\d:\d\d$/);
		expect(inItaliano.unaRiga, 'l’ora in italiano sta su una riga').toBe(true);
		expect(inItaliano.aDestra, 'l’ora è in fondo a destra della riga dell’esito').toBe(true);

		// Italiano → English: la scelta vale subito, l'app si riapre in inglese (la strategia ricarica la pagina)
		let lingue = await lingueNelleImpostazioni('it');
		await expect(lingue.getByRole('radio', { name: 'Italiano' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		await Promise.all([
			page.waitForEvent('load'),
			lingue.getByRole('radio', { name: 'English' }).click()
		]);
		await expect(campoIn('en')).toBeVisible();
		expect(await lang()).toBe('en');
		expect(await scelta()).toBe('en');
		// la chat di prima è dov'era, e le parole della persona sono le sue
		await expect(page.locator('#turni .turno__domanda').first()).toContainText(
			'Fammi una pagina per il mio ristorante'
		);
		await expect(
			page
				.locator('#turni .turno__esito .fatto')
				.last()
				.filter({ hasText: kIn('en', 'conversazione_turno_fatto') })
		).toBeVisible();
		lingue = await lingueNelleImpostazioni('en');
		await expect(lingue.getByRole('radio', { name: 'English' })).toHaveAttribute(
			'aria-checked',
			'true'
		);
		const inInglese = await colonnaOre();
		expect(inInglese.colonne, 'il turno ha una colonna sola, in inglese').toBe(1);
		expect(inInglese.ora, 'l’ora in inglese: lo spazio non va a capo').toMatch(
			/^\d\d:\d\d\u00a0[AP]M$/
		);
		expect(inInglese.unaRiga, 'l’ora in inglese sta su una riga').toBe(true);
		expect(inInglese.aDestra, 'l’ora è in fondo a destra della riga dell’esito').toBe(true);
		await controllaLaLingua(page, `il passaggio a English (${m.nome})`);

		// riaprendo l'app resta in inglese
		await page.reload();
		await expect(campoIn('en')).toBeVisible();
		expect(await lang()).toBe('en');

		// English → Italiano: di nuovo l'italiano, e la scelta resta
		lingue = await lingueNelleImpostazioni('en');
		await Promise.all([
			page.waitForEvent('load'),
			lingue.getByRole('radio', { name: 'Italiano' }).click()
		]);
		await expect(campoIn('it')).toBeVisible();
		expect(await lang()).toBe('it');
		expect(await scelta()).toBe('it');
		await page.reload();
		await expect(campoIn('it')).toBeVisible();
		expect(await lang()).toBe('it');
		const dinuovo = await colonnaOre();
		expect(dinuovo.colonne, 'di nuovo italiano: il turno ha una colonna sola').toBe(1);
		expect(dinuovo.ora, 'di nuovo italiano: l’ora è quella di sempre').toMatch(/^\d\d:\d\d$/);
		await expect(
			page
				.locator('#turni .turno__esito .fatto')
				.last()
				.filter({ hasText: kIn('it', 'conversazione_turno_fatto') })
		).toBeVisible();
	});

// ───────────────────────── la prova scatta sul difetto vero ─────────────────────────

// Come `controlli-skill.spec.ts`: un controllo che non sa trovare il difetto non serve. Qui la stessa app si apre in italiano
// (la lingua sbagliata, come se l'inglese non fosse arrivato) e i tre difetti si fabbricano nella pagina inglese.
test.describe('la prova scatta sul difetto vero', () => {
	test.skip(LINGUA === 'it', 'questa parte prova i controlli dell’inglese');

	test('una pagina rimasta in italiano cade: la lingua, le frasi, gli attributi', async ({
		page
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.addInitScript(() => {
			localStorage.setItem('PARAGLIDE_LOCALE', 'it');
			localStorage.setItem('reasonance.benvenuto', 'si');
		});
		await computer(page, { cli: { claude: { installata: true, collegata: true } } });
		await page.goto('/');
		await expect(
			page.getByRole('textbox', { name: kIn('it', 'campo_etichetta_domanda') })
		).toBeVisible();
		const { voci } = await frasiInItaliano(page);
		const testi = voci.map((v) => v.testo);
		// il saluto, l'etichetta del campo (aria-label), il segnaposto, il pulsante
		expect(testi).toContain(kIn('it', 'campo_etichetta_domanda'));
		expect(voci.some((v) => v.tipo === 'placeholder')).toBe(true);
		expect(voci.length, 'le frasi italiane trovate').toBeGreaterThan(8);
		await expect(controllaLaLingua(page, 'pagina italiana')).rejects.toThrow(/lang|italiano/);
	});

	test('un testo tagliato, un’ora spezzata e un testo fuori dalla finestra cadono', async ({
		page
	}) => {
		await apri(page, 'giorno', MISURE[0]);
		await expect(campo(page)).toBeVisible();
		await page.evaluate(() => {
			const box = document.createElement('div');
			box.id = 'difetti';
			box.style.cssText = 'position:fixed;top:120px;left:600px;z-index:9;background:#fff';
			box.innerHTML = `
				<span style="display:inline-block;width:40px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Remove the attachment</span>
				<div style="width:30px"><time>12:27 PM</time></div>
				<time style="display:block;width:30px">01:29&nbsp;PM</time>
				<div style="position:fixed;left:-30px;top:300px;white-space:nowrap">A label that starts outside the window</div>
				<button style="width:50px">A button label that is too long</button>`;
			document.body.append(box);
		});
		const tagli = await trovaITagli(page);
		const cosa = tagli.map((t) => t.cosa);
		expect(cosa).toEqual(
			expect.arrayContaining(['puntini', 'ora-spezzata', 'oltre-il-bordo', 'esce-dal-riquadro'])
		);
		// l'ora con lo spazio che non va a capo non si spezza, ma in una colonna troppo stretta esce dal suo riquadro: cade anche lei
		expect(
			tagli.some((t) => t.cosa === 'esce-dal-riquadro' && t.testo.startsWith('01:29')),
			'«01:29 PM» in una colonna di 30 px'
		).toBe(true);
	});
});

// ───────────────────────── i documenti che l'AI prepara (#388) ─────────────────────────

// Word, foglio e PDF nel risultato: la frase che dice dove si lavora, la didascalia, la tabella, le pagine
for (const tema of TEMI)
	for (const m of MISURE)
		test(`i documenti: Word, foglio e PDF nel risultato (${tema}, ${m.nome})`, async ({ page }) => {
			test.setTimeout(120_000);
			await apri(page, tema, m, {
				computer: {
					documenti: {
						'curriculum.docx': { byte: Buffer.from(await curriculum()).toString('base64') },
						'totali-per-mese.xlsx': {
							tabelle: {
								fogli: [
									{
										nome: 'Mesi',
										righe: [
											['mese', 'casa', 'spesa'],
											['gennaio', '720', '402'],
											['febbraio', '720', '388']
										],
										righeTotali: 3,
										colonneTotali: 3
									}
								],
								fogliTotali: 1,
								formuleSenzaRisultato: 0
							}
						},
						'curriculum-2019.pdf': { byte: Buffer.from(pdf({ pagine: 2 })).toString('base64') }
					}
				}
			});
			await primaRichiesta(page, 'Preparami le anteprime dei documenti');
			await vista(page, m, 'app_palco_vista_cartella');
			const palco = page.locator('#palco');
			const apriNelloAlbero = async (nome: RegExp) => {
				if (!(await page.getByRole('tree').isVisible()))
					await page.getByRole('button', { name: k('risultato_cartella_mostra_albero') }).click();
				await palco.getByRole('treeitem', { name: nome }).click();
			};
			await guarda(page, 'documenti-cartella', tema, m);

			await apriNelloAlbero(/curriculum\.docx/);
			await expect(
				page
					.frameLocator(
						`iframe[title="${k('risultato_anteprima_di', { nome: 'curriculum.docx' })}"]`
					)
					.getByText('Ciclofficina Rossi')
			).toBeVisible();
			await guarda(page, 'documenti-word', tema, m);

			await apriNelloAlbero(/totali-per-mese\.xlsx/);
			await expect(palco.getByRole('columnheader', { name: 'casa' })).toBeVisible();
			await guarda(page, 'documenti-foglio', tema, m);

			await apriNelloAlbero(/curriculum-2019\.pdf/);
			await expect(
				palco.getByRole('group', { name: k('risultato_anteprima_pagina', { n: 1, totale: 2 }) })
			).toBeVisible({ timeout: 15_000 });
			await guarda(page, 'documenti-pdf', tema, m);
		});
