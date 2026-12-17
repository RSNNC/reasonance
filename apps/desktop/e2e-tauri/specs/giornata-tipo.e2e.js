import { $, $$, browser, expect } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { campo, conClaude, log, perTesto } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// La giornata tipo (#426, regola 9 di CLAUDE.md): l'app VERA usata come la usa una persona, non come la prepara chi scrive la prova.
// Il proprietario, 17/12/2026: «alle prove aggiungiamo come si usa effettivamente l'app, altrimenti come fai a provarla come un
// utente deficiente?». Due difetti della 2.2.0 li ha trovati lui in pochi minuti e nessuna prova: il confine che nella schermata
// iniziale non c'è (#423), l'anteprima agganciata a Reasonance stessa («usa POST /mcp») quando l'app parte dentro il progetto (#425).
//
// - **Avvio**: dal terminale, dentro la cartella del progetto (`cd sito-statico && reasonance .`): la cartella di lavoro dell'app è il
//   progetto (un lanciatore fa `cd` e `exec`, `REASONANCE_E2E_BINARIO`), l'argomento è «.». Lo prepara il gruppo «la giornata tipo» di `senza-account.mjs`.
// - **Progetto**: una copia fresca di `e2e-tauri/progetti/sito-statico`, senza file di prova dentro.
// - **CLI**: Claude Code vera col finto modello (gratis, ripetibile). Il finto fa ciò che fa un agente vero: con `PROVA-SITO <porta>`
//   avvia `python3 -m http.server <porta>` in sottofondo e risponde con il link `http://localhost:<porta>/`.
// - **Si guarda ciò che vede la persona**: una foto per passo in `screenshot-app-test/giornata-tipo/`, e la pagina dentro l'anteprima.
// - **I gesti sbagliati**: il doppio clic su Invia, il clic sul link mentre si guarda altro, l'app chiusa e riaperta.
//
// Ogni difetto che una persona trova da sola entra qui come un passo, prima di correggerlo.

const PROGETTO = process.env.REASONANCE_E2E_GIORNATA;
const APERTI = process.env.REASONANCE_E2E_APRI;
const PORTA = 18790;
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/giornata-tipo');
const SPIA = 'GIORNATA-TIPO-SITO';

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

let n = 0;
async function foto(nome) {
	await pausa(400);
	n++;
	await browser.saveScreenshot(resolve(FOTO, `${String(n).padStart(2, '0')}-${nome}.png`));
}

/** La larghezza della chat: la prima colonna del corpo. */
const larghezzaChat = () =>
	browser.execute(() =>
		parseFloat(getComputedStyle(document.querySelector('.app__corpo')).gridTemplateColumns)
	);

/** Il processo dell'app sotto prova: l'ultimo `reasonance` partito dal binario di debug. */
function pidApp() {
	const righe = execFileSync('pgrep', ['-n', '-f', 'target/debug/reasonance'], {
		encoding: 'utf8'
	}).trim();
	return Number(righe.split('\n').at(-1));
}

/** Che cosa il «browser del sistema» (l'`xdg-open` finto) ha ricevuto da aprire. */
const apertiFuori = () => (APERTI && existsSync(APERTI) ? readFileSync(APERTI, 'utf8') : '');

/** Le risposte di Claude nella conversazione. */
const risposte = () => $$('#turni > li.turno[data-risposta]');
const domande = () => $$('#turni .turno__domanda');

/** Aspetta la risposta numero `k`, a turno finito. */
async function aspettaRisposta(k, { contiene } = {}) {
	await browser.waitUntil(
		async () => {
			const r = await risposte();
			return (
				r.length >= k &&
				(await (await log()).getAttribute('aria-busy')) === 'false' &&
				(!contiene || (await testo(r[k - 1])).includes(contiene))
			);
		},
		{
			timeout: 120_000,
			interval: 500,
			timeoutMsg: `la risposta ${k}${contiene ? ` con «${contiene}»` : ''} non è arrivata`
		}
	);
}

/** «La pagina» del risultato, come la apre una persona: la sua scheda. */
async function laPagina() {
	await (await perTesto('#palco [role="tab"]', 'La pagina', { timeout: 15_000 })).click();
}

/** Ciò che si legge nella pagina dentro l'anteprima ('' se l'anteprima non ha una pagina). */
async function testoNellAnteprima() {
	const cornice = await $('#palco iframe');
	if (!(await cornice.isExisting())) return '';
	try {
		await browser.switchFrame(cornice);
		return String(await browser.execute(() => document.body?.innerText ?? ''));
	} catch {
		return '';
	} finally {
		await browser.switchFrame(null);
	}
}

/** Ciò che la persona vede in «La pagina»: il palco e la pagina dentro. */
async function cosaSiVede() {
	return `${await testo(await $('#palco'))}\n${await testoNellAnteprima()}`;
}

describe('La giornata tipo (#426): dal terminale dentro un progetto, con Claude', () => {
	let finto;

	before(async function () {
		if (!PROGETTO) this.skip();
		// le foto di questo giro e basta: quelle di un giro di prima, con gli stessi numeri, confonderebbero chi le guarda
		rmSync(FOTO, { recursive: true, force: true });
		finto = await avviaFinto('modello');
	});

	after(async () => {
		await finto?.ferma();
		// il server che ha acceso l'agente: una persona lo lascerebbe acceso, qui si spegne
		try {
			execFileSync('pkill', ['-f', `http.server ${PORTA}`]);
		} catch {
			/* già spento */
		}
	});

	it('l’app parte dentro il progetto, come da un terminale', async () => {
		// la prova stessa: se la cartella di lavoro non fosse il progetto, la giornata tipo non proverebbe niente (#425)
		expect(readlinkSync(`/proc/${pidApp()}/cwd`)).toBe(PROGETTO);
		await campo();
		await browser.waitUntil(
			async () => (await testo(await $('.conversazione__testa'))).includes('sito-statico'),
			{ timeout: 20_000, timeoutMsg: 'la testata non nomina il progetto aperto con «reasonance .»' }
		);
		await foto('apertura');
	});

	let larghezzaCasa;
	it('nella schermata iniziale il confine fra la chat e la destra c’è e si vede (#423)', async () => {
		const confine = await $('[data-confine]');
		await expect(confine).toBeDisplayed({
			message: 'nella schermata iniziale non c’è il confine da trascinare (#423)'
		});
		// da fermo si vede: la pastiglia (e la riga) del disegno, non un trattino che a occhio nudo non c'è (la 2.2.0)
		const pastiglia = await browser.execute(() => {
			const p = getComputedStyle(document.querySelector('[data-confine]'), '::after');
			return [p.width, p.height];
		});
		expect(pastiglia).toEqual(['6px', '56px']);
		larghezzaCasa = await larghezzaChat();
		await foto('casa-con-il-confine');
	});

	it('il doppio clic su Invia manda la domanda una volta sola', async () => {
		await conClaude();
		const c = await campo();
		await c.setValue('Che cosa c’è in questa cartella?');
		const invia = await $('button[aria-label="Invia"]');
		await invia.doubleClick();
		// la cartella c'è (l'app è stata aperta dentro il progetto): nessuna domanda sul nome di una cartella nuova (#426)
		await pausa(1500);
		const finestraAperta = await browser.execute(
			() => document.querySelector('dialog[open]')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
		);
		if (finestraAperta) await foto('chiede-una-cartella-nuova');
		expect(finestraAperta).toBe('');
		await aspettaRisposta(1);
		expect((await domande()).length).toBe(1);
		await foto('prima-risposta');
		// la chat non salta passando dalla casa al lavoro (la stessa misura ricordata, #423)
		const dopo = await larghezzaChat();
		expect(
			Math.abs(dopo - larghezzaCasa) < 2 ? 'uguale' : `casa ${larghezzaCasa}px, lavoro ${dopo}px`
		).toBe('uguale');
	});

	it('l’anteprima non mostra mai Reasonance stessa («usa POST /mcp», #425)', async () => {
		await laPagina();
		// la ricerca dei server del progetto gira ogni 4-10 secondi (`Finestra.#cercaServer`): se ne lasciano passare due
		await pausa(12_000);
		const visto = await cosaSiVede();
		await foto('la-pagina-prima-del-sito');
		expect(visto).not.toContain('POST /mcp');
		// né un altro programma che ascolta lì accanto (il 17/12 la prova stessa aveva messo il suo driver nel progetto:
		// l'anteprima mostrava «Unknown command: /»)
		expect(visto).not.toMatch(/Unknown command|"error"/);
	});

	it('chiesto il sito, l’agente lo accende e l’anteprima lo mostra da sola (#425)', async () => {
		const c = await campo();
		await c.setValue(`PROVA-SITO ${PORTA} puoi accendermi il sito per vederlo?`);
		await (await $('button[aria-label="Invia"]')).click();
		await aspettaRisposta(2, { contiene: `localhost:${PORTA}` });
		await laPagina();
		await browser
			.waitUntil(async () => (await cosaSiVede()).includes(SPIA), {
				timeout: 30_000,
				interval: 1000
			})
			.catch(async () => {
				await foto('il-sito-non-si-vede');
				throw new Error(
					`l’anteprima non mostra il sito acceso dall’agente su ${PORTA}; si vede: «${(await cosaSiVede()).slice(0, 300)}»`
				);
			});
		await foto('il-sito-nell-anteprima');
	});

	it('il link al sito nella risposta apre l’anteprima, non il browser del sistema (#425)', async () => {
		// prima si guarda altro (la cartella), poi si clicca il link: deve tornare la pagina del sito
		const cartella = await perTesto('#palco [role="tab"]', 'La cartella').catch(() => null);
		if (cartella) await cartella.click();
		const r = await risposte();
		const link = await r[1].$(`a[href*=":${PORTA}"]`);
		await link.waitForExist({ timeout: 5000 });
		await link.click();
		await pausa(2000);
		expect(apertiFuori()).not.toContain(`:${PORTA}`);
		await browser
			.waitUntil(
				async () =>
					(
						await browser.execute(
							() =>
								document.querySelector('#palco [role="tab"][aria-selected="true"]')?.textContent ??
								''
						)
					).includes('La pagina') && (await cosaSiVede()).includes(SPIA),
				{ timeout: 15_000, interval: 500 }
			)
			.catch(async () => {
				await foto('il-link-non-apre-l-anteprima');
				throw new Error('il clic sul link del sito non ha portato al sito nell’anteprima');
			});
		await foto('il-link-nell-anteprima');
	});

	it('un link del sito che si apre in un’altra finestra va «In una finestra», e «Riportala qui» la chiude (#429)', async () => {
		const prima = (await browser.getWindowHandles()).length;
		const cornice = await $('#palco iframe');
		await browser.switchFrame(cornice);
		await (await $('a.altrove')).click();
		await browser.switchFrame(null);
		await browser
			.waitUntil(async () => (await browser.getWindowHandles()).length === prima + 1, {
				timeout: 15_000
			})
			.catch(async () => {
				await foto('altra-finestra-non-aperta');
				throw new Error('il link con target="_blank" non ha aperto la finestra staccata');
			});
		expect(apertiFuori()).not.toContain('orari');
		const principale = await browser.getWindowHandle();
		const staccata = (await browser.getWindowHandles()).find((h) => h !== principale);
		await browser.switchToWindow(staccata);
		await browser.waitUntil(
			async () => {
				const c = await $('iframe');
				if (!(await c.isExisting())) return false;
				await browser.switchFrame(c);
				const t = String(await browser.execute(() => document.body?.innerText ?? ''));
				await browser.switchFrame(null);
				return t.includes('Dalle 7 alle 19');
			},
			{ timeout: 15_000, timeoutMsg: 'la finestra staccata non mostra la pagina degli orari' }
		);
		await browser.saveScreenshot(
			resolve(FOTO, `${String(++n).padStart(2, '0')}-staccata-orari.png`)
		);
		await browser.switchToWindow(principale);
		await (await perTesto('#palco button', 'Riportala qui', { timeout: 10_000 })).click();
		await browser.waitUntil(async () => (await browser.getWindowHandles()).length === prima, {
			timeout: 10_000,
			timeoutMsg: '«Riportala qui» non ha chiuso la finestra staccata'
		});
	});

	it('chiusa e riaperta, la tessera del progetto mostra il sito e riporta alla chat di prima', async () => {
		// chiudere e riaprire: una sessione nuova rilancia il binario, nella stessa cartella e con lo stesso «.»; si apre una chat
		// nuova nel progetto, e la chat di prima sta nella tessera del progetto («Aprirne uno riapre la sua ultima chat»)
		await browser.reloadSession();
		await campo();
		expect(readlinkSync(`/proc/${pidApp()}/cwd`)).toBe(PROGETTO);
		await foto('riaperta');
		const tessera = await $('button.tessera[title="sito-statico"]');
		await tessera.waitForDisplayed({ timeout: 20_000 });
		await tessera.click();
		await browser.waitUntil(async () => (await domande()).length === 2, {
			timeout: 15_000,
			timeoutMsg: 'la tessera del progetto non ha riportato alla chat con le due domande'
		});
		await laPagina();
		await browser
			.waitUntil(async () => (await cosaSiVede()).includes(SPIA), {
				timeout: 30_000,
				interval: 1000
			})
			.catch(async () => {
				await foto('riaperta-senza-sito');
				throw new Error(
					`riaperta, la chat di prima non mostra il sito; si vede: «${(await cosaSiVede()).slice(0, 300)}»`
				);
			});
		expect(await cosaSiVede()).not.toContain('POST /mcp');
		await foto('riaperta-la-chat-di-prima');
	});
});
