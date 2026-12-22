import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { campo, conClaude, log, perTesto } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// La giornata tipo in una cartella di documenti (#426, regola 9 di CLAUDE.md): chi non fa siti apre Reasonance dove tiene le sue
// carte (`cd ~/Documenti/pratiche-di-casa && reasonance .`): un curriculum in Word, un PDF vecchio, il CSV della banca, un foglio dei
// mesi. Prima della prima domanda a destra c'è la cartella e non un errore; i documenti si guardano dall'app; l'agente scrive un
// foglio, il suo nome nella risposta lo passa al programma del computer (D13: documenti e fogli si aprono lì), in «La cartella» si
// guarda.
//
// Gruppo «la giornata tipo in una cartella di documenti» di `senza-account.mjs` (i documenti li fabbrica `documentiDiCasa`); Claude
// vera col finto modello: `PROVA-DOCUMENTO` fa scrivere all'agente `spese-dicembre.csv` con lo strumento dei comandi.

const PROGETTO = process.env.REASONANCE_E2E_GIORNATA;
const APRI = process.env.REASONANCE_E2E_APRI;
const FOTO = resolve(
	import.meta.dirname,
	'../../../../screenshot-app-test/giornata-tipo-documenti'
);
const GERGO =
	/os error|No such file|ENOENT|Could not connect|Connection refused|undefined|\[object|NaN/;

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const aperti = () => (APRI && existsSync(APRI) ? readFileSync(APRI, 'utf8') : '');

let n = 0;
async function foto(nome) {
	await pausa(400);
	n++;
	await browser.saveScreenshot(resolve(FOTO, `${String(n).padStart(2, '0')}-${nome}.png`));
}

const risposte = () => $$('#turni > li.turno[data-risposta]');
async function aspettaRisposte(k) {
	await browser.waitUntil(
		async () =>
			(await risposte()).length >= k && (await (await log()).getAttribute('aria-busy')) === 'false',
		{ timeout: 120_000, interval: 500, timeoutMsg: `le risposte non sono arrivate a ${k}` }
	);
}
async function invia(domanda) {
	const c = await campo();
	await c.setValue(domanda);
	await (await $('button[aria-label="Invia"]')).click();
}
const scheda = async (nome) =>
	(await perTesto('#palco [role="tab"]', nome, { timeout: 15_000 })).click();

/** Un documento della cartella, aperto dalla scheda «La cartella» del risultato. */
async function apriDallaCartella(nome) {
	await scheda('La cartella');
	const voce = await $(`#palco [data-percorso="${nome}"]`);
	await voce.waitForClickable({
		timeout: 15_000,
		timeoutMsg: `«${nome}» non c’è in «La cartella»`
	});
	await voce.click();
}

/** Le righe della tabella che l'anteprima di un foglio mostra. */
const righe = () =>
	browser.execute(() =>
		[...document.querySelectorAll('figure.fuori__anteprima tbody tr')].map((r) =>
			[...r.children].map((c) => c.textContent?.trim())
		)
	);

describe('La giornata tipo in una cartella di documenti (#426)', () => {
	let finto;

	before(async function () {
		if (!PROGETTO) this.skip();
		rmSync(FOTO, { recursive: true, force: true });
		finto = await avviaFinto('modello');
	});

	after(async () => {
		await finto?.ferma();
	});

	it('prima della prima domanda a destra si apre subito «La cartella», col primo documento segnato, senza un errore (#436)', async () => {
		const pid = Number(
			execFileSync('pgrep', ['-n', '-f', 'target/debug/reasonance'], { encoding: 'utf8' }).trim()
		);
		expect(readlinkSync(`/proc/${pid}/cwd`)).toBe(PROGETTO);
		await campo();
		await browser.waitUntil(async () => await (await $('#palco')).isDisplayed(), {
			timeout: 20_000,
			timeoutMsg: 'aperta nella cartella dei documenti, la destra non mostra la cartella'
		});
		await expect($('#progetti-titolo')).not.toBeDisplayed();
		// a destra c'è «La cartella», non «La pagina» con la frase della cartella senza pagina (#436, punto 12)
		await browser.waitUntil(
			async () =>
				(await (
					await perTesto('#palco [role="tab"]', 'La cartella')
				).getAttribute('aria-selected')) === 'true',
			{ timeout: 20_000, timeoutMsg: 'la vista aperta non è «La cartella»' }
		);
		expect(await testo(await $('#palco'))).not.toContain('Questa cartella non ha una pagina');
		expect(await testo(await $('#palco'))).not.toMatch(GERGO);
		expect(await testo(await $('.conversazione__testa'))).toContain('pratiche-di-casa');
		// l'ordine delle viste: «La pagina» in fondo; il primo documento dell'elenco è aperto e l'elenco lo segna
		expect(
			await browser.execute(() =>
				[...document.querySelectorAll('#palco [role="tab"]')].map((t) => t.textContent?.trim())
			)
		).toEqual(['La cartella', 'La storia', 'La pagina']);
		const primo = await $('#palco [data-percorso="curriculum-2019.pdf"]');
		await primo.waitForExist({
			timeout: 15_000,
			timeoutMsg: 'il primo documento non è in «La cartella»'
		});
		expect(await primo.getAttribute('aria-current')).toBe('true');
		// gli esempi «Per cominciare» sono sui documenti (#436, punto 13)
		expect(
			await browser.execute(() =>
				[...document.querySelectorAll('.casa__esempi .esempio__nome')].map((e) =>
					e.textContent?.trim()
				)
			)
		).toEqual(['Riassumi un documento', 'Confronta due documenti', 'Scrivi una risposta']);
		await foto('apertura');
	});

	it('col testo al 200% (la forma del telefono, la finestra non scende sotto 800×600) il progetto di documenti è una riga col segno della cartella (#441)', async function () {
		this.timeout(90_000);
		// la finestra dell'app non va sotto 800×600 (`minWidth`): la forma stretta si ha col testo grande, come per chi ingrandisce
		await browser.execute(() => localStorage.setItem('reasonance-font-size', 'double'));
		await browser.refresh();
		await campo();
		await pausa(2000);
		const riga = await browser.execute(() => {
			const t = document.querySelector('[data-tessera-progetto]');
			const segno = t?.querySelector('.tessera__segno');
			const figura = t?.querySelector('.tessera__figura');
			const casa = document.querySelector('#casa-inizio');
			return {
				stretta: document.documentElement.hasAttribute('data-stretta'),
				documenti: !!t?.hasAttribute('data-documenti'),
				visibile: !!t && t.getClientRects().length > 0,
				altaPerLoSchermo: (t?.getBoundingClientRect().height ?? 1e9) < innerHeight / 3,
				segno: segno?.getAttribute('data-icona') ?? '',
				segnoVisto: !!segno && getComputedStyle(segno).display !== 'none',
				figuraVista: !!figura && getComputedStyle(figura).display !== 'none',
				scorreDaSe:
					!!casa &&
					casa.scrollHeight > casa.clientHeight + 1 &&
					/(auto|scroll)/.test(getComputedStyle(casa).overflowY),
				scorreDiLato: document.documentElement.scrollWidth > innerWidth + 1
			};
		});
		await foto('testo-grande-la-riga-dei-documenti');
		// il testo torna normale anche se una verifica cade: le prove dopo girano a testo normale
		await browser.execute(() => localStorage.removeItem('reasonance-font-size'));
		await browser.refresh();
		await campo();
		await pausa(1500);
		// (`expect` di WebdriverIO prende un solo argomento: il motivo sta nei nomi delle voci)
		expect({
			'la forma stretta': riga.stretta,
			'data-documenti': riga.documenti,
			'la tessera si vede': riga.visibile,
			'il riquadro con l’icona no': !riga.figuraVista,
			'il segno della cartella': riga.segnoVisto ? riga.segno : 'nessuno',
			'una riga, non un riquadro (meno di un terzo dello schermo)': riga.altaPerLoSchermo,
			'la colonna non scorre da sé': !riga.scorreDaSe,
			'niente barra di lato': !riga.scorreDiLato
		}).toEqual({
			'la forma stretta': true,
			'data-documenti': true,
			'la tessera si vede': true,
			'il riquadro con l’icona no': true,
			'il segno della cartella': 'cartella',
			'una riga, non un riquadro (meno di un terzo dello schermo)': true,
			'la colonna non scorre da sé': true,
			'niente barra di lato': true
		});
	});

	it('i documenti si guardano dall’app: Word, PDF, il foglio dei mesi e il CSV della banca', async function () {
		this.timeout(180_000);
		await apriDallaCartella('curriculum.docx');
		const cornice = await $('figure.fuori__anteprima iframe');
		await cornice.waitForExist({ timeout: 30_000, timeoutMsg: 'il Word non si vede' });
		await browser.switchFrame(cornice);
		await browser.waitUntil(
			async () =>
				String(await browser.execute(() => document.body?.textContent ?? '')).includes(
					'Maria Rossi'
				),
			{ timeout: 20_000, timeoutMsg: 'il testo del curriculum non c’è' }
		);
		await browser.switchFrame(null);
		// una barra sola (#436, punto 14): dove la cornice riempie il pannello il pannello sta fermo; dove il pannello è basso la cornice è alta quanto il documento
		const barre = await browser.execute(() => {
			const p = document.querySelector('#palco .lettore__corpo');
			const c = document.querySelector('#palco figure.fuori__anteprima .cornice');
			return {
				pannelloScorre: !!p && p.scrollHeight > p.clientHeight + 1,
				riquadro: c ? getComputedStyle(c).overflowY : '',
				misurato: Number(
					document.querySelector('#palco figure.fuori__anteprima .cornice iframe')?.dataset
						.altoDocumento ?? 0
				)
			};
		});
		if (barre.riquadro === 'visible') {
			// la cornice di Word è alta quanto il documento: l'altezza si è misurata
			expect(barre.misurato).toBeGreaterThan(100);
		} else {
			// il documento scorre nella sua cornice: il pannello sta fermo (altrimenti sono due barre una dentro l'altra)
			expect(barre.pannelloScorre).toBe(false);
		}
		await foto('il-curriculum');

		await apriDallaCartella('curriculum-2019.pdf');
		await browser.waitUntil(
			() =>
				browser.execute(
					() => document.querySelectorAll('figure.fuori__anteprima .pagina').length === 2
				),
			{ timeout: 30_000, timeoutMsg: 'le due pagine del PDF non ci sono' }
		);
		await foto('il-pdf');

		await apriDallaCartella('totali-per-mese.xlsx');
		await browser.waitUntil(async () => (await righe()).length === 5, {
			timeout: 30_000,
			timeoutMsg: 'la tabella dei mesi non c’è'
		});
		expect((await righe())[0][0]).toBe('gennaio');
		await foto('il-foglio');

		await apriDallaCartella('movimenti-2026.csv');
		await browser.waitUntil(async () => (await righe()).length === 3, {
			timeout: 30_000,
			timeoutMsg: 'la tabella della banca non c’è'
		});
		expect((await righe()).flat().join(' ')).toContain('Supermercato');
		expect(await testo(await $('#palco'))).not.toMatch(GERGO);
		await foto('il-csv-della-banca');
	});

	it('la prima domanda lavora nella cartella dei documenti, senza chiederne una nuova', async () => {
		await conClaude();
		await invia('Che cosa c’è in questa cartella?');
		await pausa(1500);
		const finestra = await browser.execute(
			() => document.querySelector('dialog[open]')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
		);
		expect(finestra).toBe('');
		await aspettaRisposte(1);
		expect(await testo(await $('.conversazione__testa'))).toContain('pratiche-di-casa');
	});

	it('l’agente scrive un foglio: il suo nome nella risposta dice dove si apre e lo passa al programma del computer; in «La cartella» si guarda', async function () {
		this.timeout(180_000);
		await invia('PROVA-DOCUMENTO mettimi in un foglio le spese di dicembre');
		await aspettaRisposte(2);
		expect(existsSync(join(PROGETTO, 'spese-dicembre.csv'))).toBe(true);
		let link;
		await browser.waitUntil(
			async () => {
				for (const a of await $$('#turni > li.turno[data-risposta]:last-of-type .md a'))
					if ((await testo(a)).includes('spese-dicembre.csv')) link = a;
				return !!link;
			},
			{ timeout: 15_000, timeoutMsg: '«spese-dicembre.csv» nella risposta non è un link' }
		);
		// un foglio si apre nel programma del computer (D13, D11 del design system), e il nome lo dice prima di cliccarlo
		expect(await testo(await $('#turni > li.turno[data-risposta]:last-of-type'))).toContain(
			'con il programma del computer'
		);
		await link.click();
		await browser.waitUntil(() => aperti().includes(join(PROGETTO, 'spese-dicembre.csv')), {
			timeout: 10_000,
			timeoutMsg: `dalla risposta il foglio non è arrivato al programma del computer (registro: «${aperti()}»)`
		});
		await foto('il-foglio-dell-agente-al-programma');
		// è nella cartella, con gli altri
		await scheda('La cartella');
		await (
			await $('#palco [data-percorso="spese-dicembre.csv"]')
		).waitForExist({
			timeout: 15_000,
			timeoutMsg: 'il foglio nuovo non c’è in «La cartella»'
		});
		// lì si guarda (la tabella di prima, della banca, ha anche lei tre righe: si aspetta il contenuto del foglio nuovo)
		await apriDallaCartella('spese-dicembre.csv');
		await browser
			.waitUntil(async () => (await righe()).flat().includes('regali'), {
				timeout: 30_000,
				timeoutMsg: 'il foglio scritto dall’agente non si vede in «La cartella»'
			})
			.catch(async (e) => {
				await foto('il-foglio-dell-agente-non-si-vede');
				throw e;
			});
		expect(await righe()).toHaveLength(3);
		await foto('il-foglio-dell-agente');
		// e da lì, di nuovo, al programma del computer
		const prima = aperti().split('\n').filter(Boolean).length;
		await (await $('#palco .fuori button.comando--pieno')).waitForClickable({ timeout: 15_000 });
		await (await $('#palco .fuori button.comando--pieno')).click();
		await browser.waitUntil(() => aperti().split('\n').filter(Boolean).length > prima, {
			timeout: 10_000,
			timeoutMsg: `da «La cartella» il foglio non è arrivato al programma del computer (registro: «${aperti()}»)`
		});
		expect(await testo(await $('#palco'))).not.toMatch(GERGO);
		await foto('aperto-col-programma-del-computer');
	});
	it('col testo al 200%, da una chat con le sue risposte «Nuova chat» (Ctrl N) riporta alla casa dall’inizio: la testata si vede (#441, B-app1)', async function () {
		this.timeout(90_000);
		await browser.execute(() => localStorage.setItem('reasonance-font-size', 'double'));
		await browser.refresh();
		await campo();
		await pausa(2500);
		// la chat delle due risposte: a testo grande scorre tutta la finestra, e si ferma sull'ultima richiesta
		const nelLavoro = await browser.execute(() => ({
			righe: document.querySelectorAll('#turni > li.turno').length,
			scorsa: document.querySelector('.app__corpo')?.scrollTop ?? 0
		}));
		await foto('testo-grande-la-chat');
		await browser.keys(['Control', 'n']);
		await pausa(2500);
		const casa = await browser.execute(() => {
			const c = document.querySelector('#casa-inizio');
			return {
				inVista: !!c && c.getClientRects().length > 0,
				scorsa: document.querySelector('.app__corpo')?.scrollTop ?? -1,
				testata:
					document.querySelector('.conversazione__testa')?.getBoundingClientRect().top ?? -999
			};
		});
		await foto('testo-grande-la-casa-di-ritorno');
		// il testo torna normale anche se una verifica cade
		await browser.execute(() => localStorage.removeItem('reasonance-font-size'));
		await browser.refresh();
		await campo();
		await pausa(1000);
		// (`expect` di WebdriverIO prende un solo argomento: il motivo sta nei nomi delle voci)
		expect({
			'la chat aveva le sue risposte': nelLavoro.righe >= 2,
			'la casa è in vista': casa.inVista,
			'la casa è in cima': casa.scorsa === 0,
			'la testata si vede': casa.testata >= 0
		}).toEqual({
			'la chat aveva le sue risposte': true,
			'la casa è in vista': true,
			'la casa è in cima': true,
			'la testata si vede': true
		});
	});
});
