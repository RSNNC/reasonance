import { $, $$, browser, expect } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readlinkSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	aspettaAi,
	campo,
	conClaude,
	ferma,
	log,
	nuovaChat,
	perTesto,
	processiAppServer,
	saltaPerCli,
	sulPath
} from '../aiuti.js';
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
/** Una condizione con la sua spiegazione: `expect` di WebdriverIO non prende un messaggio, e un rosso senza il perché si legge male. */
const assicura = (condizione, messaggio) => {
	if (!condizione) throw new Error(messaggio);
};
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

/**
 * Riaperta nel progetto (`reasonance .`) la casa è quella del progetto, con a destra il suo sito (#426): la chat di prima sta nella tessera di
 * «I tuoi progetti», che si raggiunge dal menu del progetto («Aprirne uno riapre la sua ultima chat»).
 */
async function allaChatDiPrima() {
	await (
		await $('#palco')
	).waitForDisplayed({
		timeout: 20_000,
		timeoutMsg: 'riaperta nel progetto, la destra non mostra il progetto'
	});
	await (await $('.testata__progetto')).click();
	await (await perTesto('#menu-progetto .menu__voce b', 'I tuoi progetti')).click();
	const tessera = await $('button.tessera[title="sito-statico"]');
	await tessera.waitForDisplayed({ timeout: 20_000 });
	await tessera.click();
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

	it('l’app parte dentro il progetto, come da un terminale, e non mostra mai la casa senza cartella (#426, B3)', async () => {
		// dal primo momento in cui la sessione vede la pagina: in nessun fotogramma «I tuoi progetti» né gli esempi di sempre (il lato Rust dice la cartella
		// d'avvio dopo il primo disegno: la casa aspetta, invece di mostrare per un istante proprio ciò che la casa col progetto toglie)
		await browser.execute(() => {
			window.__casaSenzaCartella = [];
			const t0 = performance.now();
			const f = () => {
				const corpo = document.querySelector('#main');
				const visibile = !!corpo && getComputedStyle(corpo).visibility !== 'hidden';
				const progetti = document.querySelector('#progetti-titolo, .casa__progetti');
				const esempi = document.querySelector('[data-esempi]');
				if (visibile && progetti)
					window.__casaSenzaCartella.push(
						`${Math.round(performance.now() - t0)} ms: I tuoi progetti`
					);
				if (
					visibile &&
					esempi &&
					getComputedStyle(esempi).visibility !== 'hidden' &&
					esempi.dataset.esempi === 'generici'
				)
					window.__casaSenzaCartella.push(
						`${Math.round(performance.now() - t0)} ms: esempi di sempre`
					);
				if (performance.now() - t0 < 8000) requestAnimationFrame(f);
			};
			f();
		});
		// la prova stessa: se la cartella di lavoro non fosse il progetto, la giornata tipo non proverebbe niente (#425)
		expect(readlinkSync(`/proc/${pidApp()}/cwd`)).toBe(PROGETTO);
		await campo();
		await browser.waitUntil(
			async () => (await testo(await $('.conversazione__testa'))).includes('sito-statico'),
			{ timeout: 20_000, timeoutMsg: 'la testata non nomina il progetto aperto con «reasonance .»' }
		);
		await foto('apertura');
		await pausa(1500);
		const visti = await browser.execute(() => window.__casaSenzaCartella);
		// (`expect` di WebdriverIO prende un solo argomento: il motivo va nel valore confrontato)
		expect({
			'la casa senza cartella si è vista aprendo l’app dentro il progetto (#426, B3)': visti
		}).toEqual({
			'la casa senza cartella si è vista aprendo l’app dentro il progetto (#426, B3)': []
		});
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

	it('prima della prima domanda a destra c’è il progetto, non «I tuoi progetti» (#426, decisione del 18/12)', async () => {
		// aperta dentro il progetto, la casa non chiede di aprire una cartella: mostra il risultato del progetto
		await browser.waitUntil(async () => await (await $('#palco')).isDisplayed(), {
			timeout: 20_000,
			timeoutMsg:
				'con «reasonance .» la destra non mostra il progetto prima della prima domanda (#426)'
		});
		await expect($('#progetti-titolo')).not.toBeDisplayed({
			message: 'con la cartella già scelta la destra dice ancora «I tuoi progetti» (#426)'
		});
		// un sito statico (ha un `index.html`, nessun server): è spento e si mostra da qui, e gli esempi parlano del progetto
		await browser.waitUntil(
			async () => (await testo(await $('#palco'))).includes('Mostra il sito della cartella'),
			{
				timeout: 20_000,
				timeoutMsg: 'la cartella con un index.html non offre «Mostra il sito della cartella»'
			}
		);
		expect(await testo(await $('#palco'))).toContain('Puoi avviarlo tu, senza chiedere a Claude.');
		expect(await testo(await $('.casa__esempi ul'))).toContain('Spiegami il progetto');
		const storia = await perTesto('#palco [role="tab"]', 'La storia');
		expect(await storia.getAttribute('aria-disabled')).toBe('true');
		await foto('casa-col-progetto');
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

	it('il turno che accende soltanto il sito: la figurina «Adesso» della linea è la foto della pagina, non bianca né «cartella vuota» (#433)', async () => {
		// il turno non ha scritto file: la pagina è arrivata dopo «Fatto», e la foto di fine turno va fatta quando la pagina è pronta
		const figurina = '.segno--adesso .figura--foto img';
		await browser
			.waitUntil(
				async () =>
					browser.execute((sel) => {
						const img = document.querySelector(sel);
						return !!img && img.complete && img.naturalWidth > 0;
					}, figurina),
				{ timeout: 20_000, interval: 500 }
			)
			.catch(async () => {
				await foto('adesso-senza-foto');
				const dentro = await browser.execute(
					() =>
						document.querySelector('.segno--adesso .figura')?.outerHTML ??
						'(nessuna figurina di adesso)'
				);
				throw new Error(
					`la figurina «Adesso» non ha la foto della pagina: ${String(dentro).slice(0, 300)}`
				);
			});
		await foto('adesso-con-la-foto');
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

	// ── La pagina in una finestra sua (#429, #428) ────────────────────────────────────────────────────────────────────────────────
	// La finestra del sistema ha la sua testata con «Riportala nel risultato», e si chiude da sé: dal comando, con Esc (anche col fuoco
	// dentro il sito, che è di un'altra origine e non la raggiunge), con Ctrl W, e con Esc due volte se si stava indicando. Il
	// proprietario, 17/12/2026, su KDE Plasma/Wayland: «In una finestra» si è aperta a tutto schermo e non si chiudeva più.
	let principale;
	/** Le finestre dell'app (quella principale e, se c'è, la staccata). */
	const finestre = () => browser.getWindowHandles();
	/** Chiude le finestre staccate rimaste aperte (un passo caduto a metà non deve far cadere i seguenti per la sua finestra). */
	async function ripulisci() {
		for (const h of await finestre()) {
			if (h === principale) continue;
			await browser.switchToWindow(h);
			await browser.closeWindow();
		}
		await browser.switchToWindow(principale);
	}
	/** La finestra staccata: l'unica che non è la principale. */
	const laStaccata = async () => (await finestre()).find((h) => h !== principale);
	// L'input è quello vero di X11 (xdotool, come `selettore-cartella.e2e.js`): il driver (WebKitWebDriver) non sa mandare azioni a una
	// seconda finestra («no such window»), e comunque Esc e Ctrl W di una persona sono tasti della tastiera, con il fuoco dove sta.
	const xdo = (...a) => execFileSync('xdotool', a, { encoding: 'utf8' }).trim();
	/** Le finestre X11 dell'app con il loro nome e la loro misura (le più grandi per prime). */
	function finestreX() {
		return xdo('search', '--onlyvisible', '--pid', String(pidApp()), '--name', '.')
			.split('\n')
			.filter(Boolean)
			.map((id) => {
				const m = /Geometry: (\d+)x(\d+)/.exec(xdo('getwindowgeometry', id));
				return { id, nome: xdo('getwindowname', id), area: m ? Number(m[1]) * Number(m[2]) : 0 };
			})
			.sort((a, b) => b.area - a.area);
	}
	/** L'id X11 della finestra staccata: «<progetto> · la pagina». */
	function idStaccata() {
		return finestreX().find((f) => f.nome.includes('la pagina'))?.id;
	}
	/** L'id X11 della finestra principale («Reasonance»). */
	function idPrincipale() {
		return finestreX().find((f) => f.nome === 'Reasonance')?.id;
	}
	/** Un tasto della tastiera sulla finestra staccata (o sulla principale), col fuoco dove sta (`xdotool key`: «Escape», «ctrl+w»). */
	function tasto(...tasti) {
		const id = idStaccata();
		assicura(id, 'xdotool non trova la finestra staccata');
		xdo('windowfocus', '--sync', id);
		xdo('key', '--clearmodifiers', ...tasti);
	}
	function tastoPrincipale(...tasti) {
		const id = idPrincipale();
		assicura(id, 'xdotool non trova la finestra principale');
		xdo('windowfocus', '--sync', id);
		xdo('key', '--clearmodifiers', ...tasti);
	}
	/** Un clic vero sul centro di ciò che il selettore trova nella finestra staccata (`dove`: 'centro' o 'angolo', in basso a destra). */
	async function clic(selettore, { dove = 'centro', volte = 1 } = {}) {
		const r = await browser.execute((sel) => {
			const b = document.querySelector(sel).getBoundingClientRect();
			return { x: b.left, y: b.top, l: b.width, a: b.height };
		}, selettore);
		const x = Math.round(dove === 'angolo' ? r.x + r.l - 48 : r.x + r.l / 2);
		const y = Math.round(dove === 'angolo' ? r.y + r.a - 48 : r.y + r.a / 2);
		const id = idStaccata();
		// un clic dà il fuoco alla finestra cliccata: lo fa il gestore delle finestre, che qui (display virtuale) non c'è. Senza, la finestra
		// non è «attiva» e WebKit non sposta il fuoco dentro la cornice del sito (la finestra si apre col fuoco su «Indica una parte»: M4)
		xdo('windowfocus', '--sync', id);
		xdo('mousemove', '--window', id, String(x), String(y));
		xdo('click', '--repeat', String(volte), '--delay', '90', '1');
	}
	/** Un clic vero sul centro di un elemento del sito, dentro la cornice (le coordinate della cornice più quelle dell'elemento). */
	async function clicNelSito(selettore) {
		const cornice = await browser.execute(() => {
			const b = document.querySelector('iframe').getBoundingClientRect();
			return { x: b.left, y: b.top };
		});
		const dentro = await nellaCornice(() =>
			browser.execute((sel) => {
				const b = document.querySelector(sel).getBoundingClientRect();
				return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
			}, selettore)
		);
		xdo('windowfocus', '--sync', idStaccata());
		xdo(
			'mousemove',
			'--window',
			idStaccata(),
			String(Math.round(cornice.x + dentro.x)),
			String(Math.round(cornice.y + dentro.y))
		);
		xdo('click', '1');
	}
	/**
	 * Il fuoco è dentro il sito: il documento della cornice ha il fuoco, e un tasto arriva a lui e non alla finestra. (Non si guarda
	 * `document.activeElement` della finestra: con la finestra aperta sul fuoco di «Indica una parte» (M4) WebKit continua a dire il
	 * bottone anche quando il fuoco è già nella cornice.)
	 */
	async function assicuraFuocoNelSito() {
		const dentro = await nellaCornice(() => browser.execute(() => document.hasFocus()));
		assicura(dentro, 'il fuoco non è dentro la cornice del sito');
		await browser.execute(() => {
			window.__tastiFinestra = [];
			addEventListener('keydown', (e) => window.__tastiFinestra.push(e.key), true);
		});
		await nellaCornice(() =>
			browser.execute(() => {
				window.__tastiSito = [];
				addEventListener('keydown', (e) => window.__tastiSito.push(e.key), true);
			})
		);
		tasto('shift'); // un tasto che non fa niente: dove arriva, il fuoco
		await pausa(300);
		const nelSito = await nellaCornice(() => browser.execute(() => window.__tastiSito));
		const nellaFinestra = await browser.execute(() => window.__tastiFinestra);
		assicura(
			nelSito.length > 0 && nellaFinestra.length === 0,
			`un tasto non arriva al sito: sito ${JSON.stringify(nelSito)}, finestra ${JSON.stringify(nellaFinestra)}`
		);
	}
	/** La pagina del sito dentro la finestra in cui si è (la cornice: il sito è di un'altra origine, ha il suo ponte). */
	const nellaCornice = async (fa) => {
		await browser.switchFrame(await $('iframe'));
		try {
			return await fa();
		} finally {
			await browser.switchFrame(null);
		}
	};
	/** Apre la finestra staccata col comando «In una finestra» e ci passa: aspetta la pagina degli orari o il sito. */
	async function apriLaStaccata() {
		const prima = (await finestre()).length;
		await browser.switchToWindow(principale);
		await (await $('#palco [data-stacca]')).click();
		await browser.waitUntil(async () => (await finestre()).length === prima + 1, {
			timeout: 15_000,
			timeoutMsg: '«In una finestra» non ha aperto la finestra staccata'
		});
		await browser.switchToWindow(await laStaccata());
		await browser.waitUntil(
			async () => {
				const c = await $('iframe');
				if (!(await c.isExisting())) return false;
				const t = await nellaCornice(() => browser.execute(() => document.body?.innerText ?? ''));
				return String(t).length > 0;
			},
			{ timeout: 15_000, timeoutMsg: 'la finestra staccata non mostra la pagina' }
		);
	}
	/** Dopo il ritorno: la finestra è chiusa, la principale è lì, e il fuoco è dove dice il disegno. */
	async function tornataALaPrincipale(prima, { fuoco = '#palco [data-stacca]', dove } = {}) {
		await browser.waitUntil(async () => (await finestre()).length === prima, {
			timeout: 10_000,
			timeoutMsg: `${dove ?? 'il ritorno'} non ha chiuso la finestra staccata`
		});
		await browser.switchToWindow(principale);
		const stacca = await $('#palco [data-stacca]');
		await browser.waitUntil(async () => (await stacca.getAttribute('aria-pressed')) === 'false', {
			timeout: 10_000,
			timeoutMsg: 'tornata la finestra, «In una finestra» è ancora premuto'
		});
		await browser.waitUntil(
			async () => browser.execute((sel) => document.activeElement?.matches(sel) ?? false, fuoco),
			{ timeout: 5000, timeoutMsg: `il fuoco non è su ${fuoco} dopo il ritorno` }
		);
		const annunci = await browser.execute(
			() => document.querySelector('[data-annunciatore]')?.textContent ?? ''
		);
		expect(annunci).toContain('La pagina è di nuovo qui.');
		// la pagina è di nuovo nel risultato; il riquadro «La pagina è in una finestra sua» le resta sotto finché la pagina è arrivata (la
		// dissolvenza del ritorno: una volta sola, e poi se ne va)
		expect(await $('#palco iframe').isExisting()).toBe(true);
		await browser.waitUntil(async () => !(await $('#palco .anteprima__altrove').isExisting()), {
			timeout: 5000,
			timeoutMsg: 'tornata la pagina, il riquadro «La pagina è in una finestra sua» non se ne va'
		});
	}

	it('un link del sito che si apre in un’altra finestra va «In una finestra», con «Riportala nel risultato» nella sua testata (#429, #428)', async () => {
		principale = await browser.getWindowHandle();
		const prima = (await finestre()).length;
		const cornice = await $('#palco iframe');
		await browser.switchFrame(cornice);
		await (await $('a.altrove')).click();
		await browser.switchFrame(null);
		await browser
			.waitUntil(async () => (await finestre()).length === prima + 1, { timeout: 15_000 })
			.catch(async () => {
				await foto('altra-finestra-non-aperta');
				throw new Error('il link con target="_blank" non ha aperto la finestra staccata');
			});
		expect(apertiFuori()).not.toContain('orari');
		await browser.switchToWindow(await laStaccata());
		await browser.waitUntil(
			async () => {
				const c = await $('iframe');
				if (!(await c.isExisting())) return false;
				const t = await nellaCornice(() => browser.execute(() => document.body?.innerText ?? ''));
				return String(t).includes('Dalle 7 alle 19');
			},
			{ timeout: 15_000, timeoutMsg: 'la finestra staccata non mostra la pagina degli orari' }
		);
		// la testata (#428): «Riportala nel risultato» in fondo a destra, dopo la nota, su una riga e dentro la finestra
		const comando = await $('.staccata__fine [data-riporta]');
		await expect(comando).toBeDisplayed({
			message: 'nella testata della finestra non c’è «Riportala nel risultato»'
		});
		expect(await testo(comando)).toBe('Riportala nel risultato');
		const misure = await browser.execute(() => {
			const c = document.querySelector('.staccata__fine [data-riporta]').getBoundingClientRect();
			const n = document.querySelector('.staccata__nota').getBoundingClientRect();
			return {
				larghezza: innerWidth,
				destra: Math.round(innerWidth - c.right),
				alto: Math.round(c.height),
				dopoLaNota: c.left >= n.right - 1,
				rigaDellaNota: Math.abs(c.top + c.height / 2 - (n.top + n.height / 2)) < c.height
			};
		});
		assicura(misure.dopoLaNota, `il comando non sta dopo la nota: ${JSON.stringify(misure)}`);
		assicura(
			misure.rigaDellaNota,
			`il comando non è sulla riga della nota: ${JSON.stringify(misure)}`
		);
		assicura(
			misure.destra >= 0 && misure.destra <= 24,
			`il comando esce dalla finestra o è lontano dal bordo destro: ${JSON.stringify(misure)}`
		);
		assicura(misure.alto <= 40, `il comando non sta su una riga: ${JSON.stringify(misure)}`);
		await browser.saveScreenshot(
			resolve(FOTO, `${String(++n).padStart(2, '0')}-staccata-orari.png`)
		);
		await clic('.staccata__fine [data-riporta]');
		await tornataALaPrincipale(prima, { dove: '«Riportala nel risultato»' });
		await pausa(1500);
		assicura((await finestre()).length === prima, 'dopo il ritorno la finestra si è riaperta');
		await foto('riportata-dal-comando');
	});

	it('un doppio clic su «Riportala nel risultato» (un gesto sbagliato) la riporta una volta sola e la finestra non si riapre (#428)', async () => {
		await ripulisci();
		const prima = (await finestre()).length;
		await apriLaStaccata();
		await clic('.staccata__fine [data-riporta]', { volte: 2 });
		// il fuoco qui non si controlla: il secondo clic, a finestra già chiusa, cade sulla principale che sta sotto (come per una persona)
		await browser.waitUntil(async () => (await finestre()).length === prima, {
			timeout: 10_000,
			timeoutMsg: 'il doppio clic non ha chiuso la finestra staccata'
		});
		await browser.switchToWindow(principale);
		await pausa(1500);
		assicura((await finestre()).length === prima, 'dopo il doppio clic la finestra si è riaperta');
		const stacca = await $('#palco [data-stacca]');
		assicura(
			(await stacca.getAttribute('aria-pressed')) === 'false',
			'dopo il doppio clic «In una finestra» è ancora premuto'
		);
		assicura(
			await $('#palco iframe').isExisting(),
			'dopo il doppio clic la pagina non è nel risultato'
		);
	});

	it('Esc la riporta, anche col fuoco dentro il sito: la finestra si chiude, la principale torna davanti col fuoco su «In una finestra» (#428)', async () => {
		await ripulisci();
		const prima = (await finestre()).length;
		await apriLaStaccata();
		// il fuoco dentro il sito (un'altra origine): lì il tasto non arriva alla finestra, lo dice il ponte
		await clic('iframe', { dove: 'angolo' });
		await assicuraFuocoNelSito();
		tasto('Escape');
		await tornataALaPrincipale(prima, { dove: 'Esc col fuoco dentro il sito' });
		await foto('riportata-con-esc');
	});

	it('Esc che chiude un menu del sito non chiude la finestra; il secondo Esc la riporta (#432)', async () => {
		await ripulisci();
		const prima = (await finestre()).length;
		await apriLaStaccata();
		await clicNelSito('.gusti');
		await browser.waitUntil(
			async () =>
				nellaCornice(() => browser.execute(() => !document.getElementById('gusti').hidden)),
			{ timeout: 5000, timeoutMsg: 'il menu «I gusti» del sito non si è aperto' }
		);
		tasto('Escape');
		await pausa(1500);
		assicura(
			(await finestre()).length === prima + 1,
			'Esc ha chiuso il menu del sito e anche la finestra staccata'
		);
		const chiuso = await nellaCornice(() =>
			browser.execute(() => document.getElementById('gusti').hidden)
		);
		assicura(chiuso, 'Esc non ha chiuso il menu del sito');
		await foto('staccata-menu-del-sito-chiuso');
		tasto('Escape');
		await tornataALaPrincipale(prima, { dove: 'il secondo Esc' });
	});

	it('Ctrl W la riporta (col fuoco nella testata e dentro il sito) (#428)', async () => {
		await ripulisci();
		const prima = (await finestre()).length;
		await apriLaStaccata();
		await clic('[data-indica-staccata]'); // il fuoco nella testata della finestra
		tasto('Escape'); // spegne «Indica una parte», non riporta
		assicura(
			(await finestre()).length === prima + 1,
			'Esc con «Indica una parte» acceso ha chiuso la finestra'
		);
		tasto('ctrl+w');
		await tornataALaPrincipale(prima, { dove: 'Ctrl W' });
		// e col fuoco dentro il sito
		await apriLaStaccata();
		await clic('iframe', { dove: 'angolo' });
		tasto('ctrl+w');
		await tornataALaPrincipale(prima, { dove: 'Ctrl W col fuoco dentro il sito' });
	});

	it('con «Indica una parte» acceso il primo Esc lo spegne e solo il secondo riporta la pagina; le parti restano nel campo (#428)', async () => {
		await ripulisci();
		const prima = (await finestre()).length;
		await apriLaStaccata();
		const indica = await $('[data-indica-staccata]');
		await browser.waitUntil(async () => (await indica.getAttribute('aria-disabled')) !== 'true', {
			timeout: 15_000
		});
		await clic('[data-indica-staccata]');
		await browser.waitUntil(async () => (await indica.getAttribute('aria-pressed')) === 'true', {
			timeout: 5000,
			timeoutMsg: '«Indica una parte» non si è acceso'
		});
		await clicNelSito('h1'); // una parte indicata: il fuoco è dentro il sito
		await pausa(800);
		tasto('Escape');
		await browser.waitUntil(async () => (await indica.getAttribute('aria-pressed')) === 'false', {
			timeout: 5000,
			timeoutMsg: 'il primo Esc non ha spento «Indica una parte»'
		});
		assicura((await finestre()).length === prima + 1, 'il primo Esc ha già chiuso la finestra');
		tasto('Escape');
		// con una parte nel campo il fuoco va al campo (eccezione del disegno), se no su «In una finestra»
		await tornataALaPrincipale(prima, { fuoco: '#domanda', dove: 'il secondo Esc' });
		await foto('riportata-con-una-parte-nel-campo');
		const parti = await browser.execute(
			() =>
				document.querySelectorAll('.campo__parti li, [aria-label="Le parti che hai indicato"] li')
					.length
		);
		assicura(parti > 0, 'la parte indicata non è nel campo');
	});

	it('il «…» della pagina si apre dentro la finestra, allineato al suo comando, e il fuoco entra nel menu (#430)', async () => {
		await ripulisci();
		await browser.switchToWindow(principale);
		// togliere la parte rimasta nel campo: il giro dopo parte pulito
		for (const x of await $$(
			'.campo__parti button, [aria-label="Le parti che hai indicato"] button'
		))
			await x.click().catch(() => {});
		const altro = await $('#palco button[aria-label="Altro sulla pagina"]');
		await expect(altro).toBeDisplayed();
		await altro.click();
		const menu = await $('.menu--comandi');
		await menu.waitForDisplayed({ timeout: 5000 });
		await pausa(500); // entra salendo e sfumando
		const g = await browser.execute(() => {
			const c = document
				.querySelector('#palco button[aria-label="Altro sulla pagina"]')
				.getBoundingClientRect();
			const m = document.querySelector('.menu--comandi');
			const r = m.getBoundingClientRect();
			return {
				comandoDestra: Math.round(c.right),
				menuDestra: Math.round(r.right),
				menuSinistra: Math.round(r.left),
				finestra: innerWidth,
				fuocoDentro: m.contains(document.activeElement),
				voci: [...m.querySelectorAll('.menu__voce')].map((v) => ({
					nome: v.textContent.trim(),
					alto: Math.round(v.getBoundingClientRect().height),
					icona: !!v.querySelector('svg.icona')
				})),
				indirizzo:
					m.querySelector('.menu__indirizzo')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
				ultimo: m.lastElementChild?.classList.contains('menu__indirizzo') ?? false
			};
		});
		assicura(g.fuocoDentro, `il fuoco non è entrato nel menu: ${JSON.stringify(g)}`);
		assicura(
			g.menuDestra <= g.comandoDestra + 1,
			`il menu non è allineato al bordo destro del comando: ${JSON.stringify(g)}`
		);
		assicura(
			g.menuDestra <= g.finestra && g.menuSinistra >= 0,
			`il menu esce dalla finestra: ${JSON.stringify(g)}`
		);
		const nomi = g.voci.map((v) => v.nome);
		expect(nomi).toContain('Ricarica la pagina');
		expect(nomi).toContain('Apri nel browser');
		for (const v of g.voci) {
			assicura(v.icona, `«${v.nome}» senza icona`);
			assicura(v.alto < 40, `«${v.nome}» non sta su una riga (${v.alto} px)`);
		}
		expect(g.indirizzo).toMatch(/^Indirizzo \S+$/);
		expect(g.indirizzo).not.toContain('http');
		assicura(g.ultimo, 'l’indirizzo non è in fondo');
		await foto('menu-altro-sulla-pagina');
		// Esc lo chiude e il fuoco torna al comando
		tastoPrincipale('Escape');
		await browser.waitUntil(async () => !(await $('.menu--comandi').isExisting()), {
			timeout: 5000,
			timeoutMsg: 'Esc non ha chiuso il menu «…»'
		});
		assicura(
			await browser.execute(
				() =>
					document.activeElement ===
					document.querySelector('#palco button[aria-label="Altro sulla pagina"]')
			),
			'chiuso il menu, il fuoco non è tornato al «…»'
		);
		// «Apri nel browser» lo chiede al browser del sistema (l'`xdg-open` finto), con l'indirizzo del sito
		if (APERTI) {
			await altro.click();
			await (await perTesto('.menu--comandi .menu__voce', 'Apri nel browser')).click();
			await browser.waitUntil(async () => apertiFuori().includes(`:${PORTA}`), {
				timeout: 10_000,
				timeoutMsg: '«Apri nel browser» non ha chiesto al browser del sistema il sito'
			});
			// #432 (`percorso-v1.8.33`): con la pagina in vista l'avviso «Ho chiesto al browser di aprirlo» sta DENTRO la finestra della pagina e non copre
			// nessun comando della testata del risultato («Indica una parte», «In una finestra», il «…»); prima compariva in alto a destra sopra di loro,
			// dove la persona aveva il puntatore
			await (await $('.avviso')).waitForDisplayed({ timeout: 5000 });
			// giudizio dell'app (#432, M2): scelta la voce col clic il fuoco torna al «…», come con la tastiera (nel motore dell'app, non solo in Chrome:
			// prima restava sul corpo della pagina)
			assicura(
				await browser.execute(
					() =>
						document.activeElement ===
						document.querySelector('#palco button[aria-label="Altro sulla pagina"]')
				),
				'scelto «Apri nel browser» col mouse, il fuoco non è tornato al «…»'
			);
			await pausa(800); // entra spostandosi, e il posto si assesta
			const posto = await browser.execute(() => {
				const a = document.querySelector('.avviso').getBoundingClientRect();
				const f = document.querySelector('#palco .anteprima__finestra').getBoundingClientRect();
				const visibile = (el) => el.checkVisibility({ visibilityProperty: true });
				return {
					titolo: document.querySelector('.avviso .avviso__titolo')?.textContent.trim(),
					dentro: a.top >= f.top && a.left >= f.left - 1 && a.right <= f.right + 1,
					coperti: [...document.querySelectorAll('#palco .anteprima__testa button')]
						.filter((b) => visibile(b) && b.getBoundingClientRect().height > 0)
						.filter((b) => {
							const r = b.getBoundingClientRect();
							return r.right > a.left && r.left < a.right && r.bottom > a.top && r.top < a.bottom;
						})
						.map((b) => b.getAttribute('aria-label') || b.textContent.trim())
				};
			});
			expect(posto.titolo).toBe('Ho chiesto al browser di aprirlo');
			assicura(
				posto.dentro,
				`l'avviso non sta dentro la finestra della pagina: ${JSON.stringify(posto)}`
			);
			assicura(
				posto.coperti.length === 0,
				`l'avviso copre i comandi della testata del risultato: ${posto.coperti.join(', ')}`
			);
			await foto('avviso-apri-nel-browser');
			// il puntatore resta dove ha cliccato (la voce del menu, che ora è sotto l'avviso o accanto): l'avviso non resta lì finché non lo si muove, va
			// via da solo dopo 5,2 s
			await browser.waitUntil(async () => !(await $('.avviso').isExisting()), {
				timeout: 12_000,
				timeoutMsg:
					'l’avviso «Ho chiesto al browser di aprirlo» non va via da solo, col puntatore fermo'
			});
			// secondo giudizio dell'app (#432, B2): dentro quell'avviso «Copia l'indirizzo» lo chiude e dice «Indirizzo copiato» nello stesso posto. Il
			// riscontro c'è (la persona vede che ha copiato), ma dopo che il primo è uscito: mai le due scritte una sull'altra. Nel motore dell'app
			// (WebKitGTK), con il clic vero e gli appunti veri.
			await altro.click();
			await (await perTesto('.menu--comandi .menu__voce', 'Apri nel browser')).click();
			const copia = await perTesto('.avviso button', 'Copia l’indirizzo');
			await copia.waitForDisplayed({ timeout: 5000 });
			await pausa(700); // l'avviso ha finito di entrare
			await browser.execute(() => {
				const op = (el) => {
					if (!el || el.getBoundingClientRect().width === 0) return 0;
					let o = 1;
					for (let x = el; x && x.nodeType === 1; x = x.parentElement)
						o *= +getComputedStyle(x).opacity;
					return o;
				};
				const w = window;
				w.__copia = { frammi: [], titoli: [] };
				document.addEventListener(
					'click',
					() => {
						const clic = performance.now();
						const f = () => {
							w.__copia.frammi.push({
								t: Math.round(performance.now() - clic),
								visti: [...document.querySelectorAll('.avviso')].map((a) => ({
									titolo: a.querySelector('.avviso__titolo')?.textContent.trim(),
									op: op(a),
									y: (() => {
										const tr = getComputedStyle(a).transform;
										return tr && tr !== 'none' ? new DOMMatrixReadOnly(tr).m42 : 0;
									})()
								}))
							});
							if (performance.now() - clic < 1500) requestAnimationFrame(f);
						};
						requestAnimationFrame(f);
					},
					{ capture: true, once: true }
				);
			});
			await copia.click();
			await browser.waitUntil(
				async () =>
					(await browser.execute(
						() =>
							[...document.querySelectorAll('.avviso .avviso__titolo')]
								.map((t) => t.textContent.trim())
								.join('|') === 'Indirizzo copiato'
					)) === true,
				{
					timeout: 5000,
					timeoutMsg:
						'«Copia l’indirizzo»: l’avviso «Indirizzo copiato» non compare (o c’è ancora l’altro)'
				}
			);
			await foto('avviso-indirizzo-copiato');
			await pausa(1200); // la traccia dei fotogrammi finisce a 1,5 s dal clic
			const tr = await browser.execute(() => window.__copia.frammi);
			const insieme = tr.filter((r) => r.visti.filter((v) => v.op > 0.3).length >= 2);
			assicura(
				insieme.length === 0,
				`«Copia l’indirizzo»: ${insieme.length} fotogrammi con due avvisi sopra il 30% (prima: 7), per esempio ${JSON.stringify(insieme[0])}`
			);
			const nuovo = tr.find((r) =>
				r.visti.some((v) => v.titolo === 'Indirizzo copiato' && v.op > 0.05)
			);
			const vecchioVia = tr.find((r) =>
				r.visti.every((v) => v.titolo !== 'Ho chiesto al browser di aprirlo' || v.op < 0.05)
			);
			assicura(
				nuovo && vecchioVia && nuovo.t >= vecchioVia.t - 40,
				`«Indirizzo copiato» compare prima che l’altro sia uscito: ${JSON.stringify({ nuovo: nuovo?.t, vecchioVia: vecchioVia?.t })}`
			);
			assicura(
				tr.every((r) =>
					r.visti.every((v) => v.titolo !== 'Ho chiesto al browser di aprirlo' || v.y === 0)
				),
				'«Ho chiesto al browser di aprirlo» scende uscendo: deve solo sfumare'
			);
			await browser.waitUntil(async () => !(await $('.avviso').isExisting()), {
				timeout: 10_000,
				timeoutMsg: 'l’avviso «Indirizzo copiato» non va via da solo'
			});
		}
	});

	// Dopo il giudizio dell'app (B1, M3, M4, M8): con la pagina in una finestra la barra del risultato non cambia forma (il «…» resta, «In una
	// finestra» non si sposta), «Ricarica la pagina» arriva alla finestra staccata, la finestra si apre col fuoco su «Indica una parte», e riportandola
	// torna la pagina che era aperta lì, non la prima del sito.
	it('con la pagina in una finestra il «…» resta, «Ricarica la pagina» arriva alla finestra, e riportandola torna la pagina che vi era aperta (B1, M4, M8)', async () => {
		await ripulisci();
		await browser.switchToWindow(principale);
		// l'avviso di un passo prima («Ho chiesto al browser di aprirlo», con «Copia») va via da solo dopo 5,2 s (#432); se c'è ancora, lo si chiude
		// come lo chiuderebbe lei
		for (const x of await $$('[data-avviso] button[aria-label="Chiudi l\'avviso"]'))
			await x.click().catch(() => {});
		await browser.waitUntil(async () => !(await $('[data-avviso]').isExisting()), {
			timeout: 10_000,
			timeoutMsg: 'l’avviso del passo prima non si chiude'
		});
		await laPagina();
		const prima = (await finestre()).length;
		const stacca = '#palco [data-stacca]';
		const altro = '#palco button[aria-label="Altro sulla pagina"]';
		const rette = () =>
			browser.execute(
				(a, b) =>
					[a, b].map((sel) => {
						const r = document.querySelector(sel)?.getBoundingClientRect();
						return r && { x: r.x, y: r.y, w: r.width, h: r.height };
					}),
				stacca,
				altro
			);
		const come = await rette();
		await apriLaStaccata();
		// M4: la finestra si apre con il fuoco su «Indica una parte»
		await browser.waitUntil(
			async () =>
				browser.execute(() => document.activeElement?.matches('[data-indica-staccata]') ?? false),
			{ timeout: 5000, timeoutMsg: 'la finestra staccata non ha il fuoco su «Indica una parte»' }
		);
		// la persona segue il link «Gli orari» nella finestra staccata
		await clicNelSito('a[href="orari.html"]');
		await browser.waitUntil(
			async () =>
				String(
					await nellaCornice(() => browser.execute(() => document.body?.innerText ?? ''))
				).includes('Dalle 7 alle 19'),
			{
				timeout: 15_000,
				timeoutMsg: 'il link «Gli orari» non ha portato la finestra alla pagina degli orari'
			}
		);
		// un osservatore nella finestra staccata: ogni cornice nuova è una pagina (ri)caricata
		await browser.execute(() => {
			window.__cornicheNuove = 0;
			new MutationObserver((ms) => {
				for (const m of ms)
					for (const x of m.addedNodes) if (x.nodeName === 'IFRAME') window.__cornicheNuove++;
			}).observe(document.body, { childList: true, subtree: true });
		});

		// B1: nella principale la barra non è cambiata, e il «…» c'è e funziona
		await browser.switchToWindow(principale);
		const dopo = await rette();
		for (const [i, nome] of ['«In una finestra»', '«…»'].entries())
			for (const lato of ['x', 'y', 'w', 'h'])
				assicura(
					dopo[i] && Math.abs(dopo[i][lato] - come[i][lato]) <= 1,
					`con la pagina in una finestra ${nome} si è spostato (${lato}): prima ${JSON.stringify(come[i])}, dopo ${JSON.stringify(dopo[i])}`
				);
		assicura(
			(await (await $(altro)).getAttribute('aria-disabled')) !== 'true',
			'con la pagina in una finestra il «…» è spento'
		);
		expect(await testo(await $('#palco [data-anteprima-titolo]'))).toBe("com'è adesso");
		await foto('staccata-barra-invariata');
		await (await $(altro)).click();
		await (await perTesto('.menu--comandi .menu__voce', 'Ricarica la pagina')).click();
		// «Ricarica la pagina» arriva alla finestra staccata: la sua pagina si ricarica (una cornice nuova)
		await browser.switchToWindow(await laStaccata());
		await browser.waitUntil(
			async () => Number(await browser.execute(() => window.__cornicheNuove ?? 0)) >= 1,
			{
				timeout: 10_000,
				timeoutMsg:
					'«Ricarica la pagina» dalla principale non ha ricaricato la pagina della finestra staccata'
			}
		);
		await browser.waitUntil(
			async () =>
				String(
					await nellaCornice(() => browser.execute(() => document.body?.innerText ?? ''))
				).includes('Dalle 7 alle 19'),
			{ timeout: 15_000, timeoutMsg: 'ricaricata, la finestra non è più sulla pagina degli orari' }
		);

		// M8: riportata nel risultato torna la pagina degli orari, non la prima del sito
		await clic('.staccata__fine [data-riporta]');
		await tornataALaPrincipale(prima, { dove: '«Riportala nel risultato» dopo il link' });
		await browser
			.waitUntil(async () => (await testoNellAnteprima()).includes('Dalle 7 alle 19'), {
				timeout: 15_000,
				interval: 500
			})
			.catch(async () => {
				await foto('riportata-sulla-prima-pagina');
				throw new Error(
					`riportata, la pagina non è quella degli orari; si vede: «${(await testoNellAnteprima()).slice(0, 200)}»`
				);
			});
		await foto('riportata-sulla-pagina-degli-orari');
		// la barra è com'era prima di staccarla
		const fine = await rette();
		for (const [i, nome] of ['«In una finestra»', '«…»'].entries())
			assicura(
				fine[i] && Math.abs(fine[i].x - come[i].x) <= 1,
				`riportata la pagina, ${nome} non è dov'era`
			);
	});

	it('chiusa e riaperta, la tessera del progetto mostra il sito e riporta alla chat di prima', async () => {
		// chiudere e riaprire: una sessione nuova rilancia il binario, nella stessa cartella e con lo stesso «.»; si apre una chat
		// nuova nel progetto, e la chat di prima sta nella tessera del progetto («Aprirne uno riapre la sua ultima chat»)
		await browser.reloadSession();
		await campo();
		expect(readlinkSync(`/proc/${pidApp()}/cwd`)).toBe(PROGETTO);
		await foto('riaperta');
		await allaChatDiPrima();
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

	// Ultimo passo: spegne il sito (e il server dell'agente, che qui sarebbe subito ritrovato dalla ricerca del server del progetto e la pagina
	// si riaprirebbe da sola); dopo non resta niente da provare. B1 e M3: con la pagina in una finestra «Spegni il sito» funziona, la finestra mostra
	// la pagina spenta (nel disegno la pagina spenta sta dentro la pagina che si sposta), e «Indica una parte» dice perché è spento.
	it('«Spegni il sito» con la pagina in una finestra: la finestra mostra la pagina spenta, «Indica una parte» dice perché, e si riporta lo stesso (B1, M3)', async () => {
		principale = await browser.getWindowHandle();
		await ripulisci();
		await laPagina();
		const prima = (await finestre()).length;
		await apriLaStaccata();
		// il server dell'agente se ne va (come quando l'agente lo spegne a fine turno): «Spegni il sito» resta nel menu, e la ricerca non lo ritrova
		try {
			execFileSync('pkill', ['-f', `http.server ${PORTA}`]);
		} catch {
			/* già spento */
		}
		await browser.switchToWindow(principale);
		await (await $('#palco button[aria-label="Altro sulla pagina"]')).click();
		const spegni = await perTesto('.menu--comandi .menu__voce', 'Spegni il sito', {
			timeout: 5000
		});
		await spegni.click();
		// la finestra staccata mostra la pagina spenta, con le sue scelte (qui il progetto non ha un comando che lo avvii: «Questa cartella non ha una pagina»)
		const spenta = /Il sito è spento|Questa cartella non ha una pagina/;
		await browser.switchToWindow(await laStaccata());
		await browser
			.waitUntil(
				async () =>
					spenta.test(String(await browser.execute(() => document.body?.innerText ?? ''))),
				{ timeout: 15_000 }
			)
			.catch(async () => {
				await foto('staccata-sito-spento-assente');
				throw new Error('spento il sito, la finestra staccata non mostra la pagina spenta');
			});
		const titolo = await browser.execute(
			() => document.querySelector('[data-indica-staccata]')?.getAttribute('title') ?? ''
		);
		assicura(
			/quando il sito è acceso/.test(titolo),
			`col sito spento «Indica una parte» della finestra non dice perché: «${titolo}»`
		);
		assicura(
			!(await $('iframe').isExisting()),
			'col sito spento la finestra staccata ha ancora la pagina'
		);
		await foto('staccata-sito-spento');
		// la principale: titolo «spenta», «…» spento col perché, «In una finestra» premuto e attivo, il riquadro al posto della pagina
		await browser.switchToWindow(principale);
		expect(await testo(await $('#palco [data-anteprima-titolo]'))).toBe('spenta');
		const altro = await $('#palco button[aria-label="Altro sulla pagina"]');
		expect(await altro.getAttribute('aria-disabled')).toBe('true');
		const stacca = await $('#palco [data-stacca]');
		expect(await stacca.getAttribute('aria-pressed')).toBe('true');
		assicura(
			(await stacca.getAttribute('aria-disabled')) !== 'true',
			'col sito spento «In una finestra» (premuto) non è più attivo'
		);
		await foto('principale-sito-spento-pagina-staccata');
		// riportarla dal comando della finestra: il risultato mostra la pagina spenta
		await browser.switchToWindow(await laStaccata());
		await clic('.staccata__fine [data-riporta]');
		await browser.waitUntil(async () => (await finestre()).length === prima, {
			timeout: 10_000,
			timeoutMsg: 'col sito spento «Riportala nel risultato» non ha chiuso la finestra staccata'
		});
		await browser.switchToWindow(principale);
		await browser.waitUntil(async () => spenta.test(await cosaSiVede()), {
			timeout: 10_000,
			timeoutMsg: 'riportata col sito spento, il risultato non mostra la pagina spenta'
		});
		await foto('riportata-sito-spento');
	});

	// #398: la persona dà una chiave. Nella giornata di tutti i giorni l'AI ha bisogno di una chiave (un pagamento, un'email): la carta arriva nel turno, la persona scrive la
	// chiave nel campo privato e la chiave sta solo nel `.env` della cartella, mai nella chat.
	// Il finto modello (`PROVA-CHIAVE`) chiama lo strumento `ask_secret` che Reasonance offre alla CLI vera.
	it('la persona dà una chiave: la carta arriva nel turno, si salva, e il valore sta solo nel .env (#398)', async () => {
		await nuovaChat();
		await conClaude();
		const CHIAVE = 'sk_test_finta_398_giornata_9b2e41d7';
		const carte = () => $$('#turni .chiave:not(.chiave--via)');
		const c = await campo();
		await c.setValue('PROVA-CHIAVE fai pagare la riparazione con la carta');
		await (await $('button[aria-label="Invia"]')).click();
		await browser.waitUntil(async () => (await carte()).length === 1, {
			timeout: 90_000,
			timeoutMsg: 'la carta della chiave non è arrivata nel turno'
		});
		// la carta dice chi chiede, che cosa, e dove va la chiave; il campo ha il fuoco ed è nascosto
		const dice = await testo((await carte())[0]);
		assicura(
			dice.includes('Claude ti chiede una chiave: STRIPE_SECRET_KEY'),
			`la carta dice: «${dice.slice(0, 120)}»`
		);
		assicura(
			dice.includes('Va solo nel file .env della cartella del progetto, non nella chat.'),
			'la carta non dice dove va la chiave'
		);
		const k = await $('#turni .chiave input');
		assicura((await k.getAttribute('type')) === 'password', 'il campo della chiave non è nascosto');
		const chiHaIlFuoco = await browser.execute(() => {
			const e = document.activeElement;
			return `${e?.tagName}#${e?.id} .${String(e?.className).slice(0, 40)}`;
		});
		// il fuoco arriva da sé nel campo della chiave (la pagina può riprenderselo per un attimo mentre il turno nasce): al più un secondo e mezzo
		await browser
			.waitUntil(() => browser.execute(() => document.activeElement?.closest('.chiave') !== null), {
				timeout: 1500,
				interval: 50
			})
			.catch(() => {
				throw new Error(`il fuoco non è nel campo della chiave: ce l'ha ${chiHaIlFuoco}`);
			});
		// la chiave si scrive come si incolla, tutta insieme, e si salva
		await browser.execute(
			(el, v) => {
				el.value = v;
				el.dispatchEvent(new Event('input', { bubbles: true }));
			},
			k,
			CHIAVE
		);
		await (await $('#turni .chiave [data-chiave-salva]')).click();
		await browser.waitUntil(async () => (await carte()).length === 0, {
			timeout: 10_000,
			timeoutMsg: 'la carta non si è chiusa dopo «Salva»'
		});
		const riga = await testo(await $('#turni .chiave-riga'));
		assicura(
			riga === 'STRIPE_SECRET_KEY salvata in .env' ||
				riga.startsWith('STRIPE_SECRET_KEY salvata in .env.'),
			`la riga dice: «${riga}»`
		);
		await foto('chiave-salvata');
		await aspettaRisposta(1, { contiene: 'Ho ricevuto la chiave' });
		await foto('chiave-salvata');
		// sul disco: la chiave è nel .env e solo lì (non nel file della chat, non in ciò che l'app ha scritto nel progetto)
		const env = readFileSync(resolve(PROGETTO, '.env'), 'utf8');
		assicura(env.includes(`STRIPE_SECRET_KEY=${CHIAVE}`), 'la chiave non è nel .env');
		let altrove = '';
		try {
			altrove = execFileSync(
				'grep',
				['-rl', '--exclude=.env', '--exclude-dir=.git', CHIAVE, PROGETTO],
				{
					encoding: 'utf8'
				}
			).trim();
		} catch (e) {
			if (e.status !== 1) throw e; // 1 = nessun file la contiene: è ciò che si vuole
		}
		assicura(altrove === '', `la chiave è anche in: ${altrove}`);
		assicura(
			!(await browser.execute((v) => document.documentElement.outerHTML.includes(v), CHIAVE)),
			'la chiave è rimasta nella pagina'
		);
	});

	// #421: la stessa giornata con Codex, che ora lavora con un processo per chat (`codex app-server`). Una chat nuova nel progetto, una
	// domanda lenta, «Ferma» a metà (un gesto da persona impaziente), un'altra domanda nella stessa chat: un processo solo, sempre lo
	// stesso; poi si cambia chat, e il processo di Codex si spegne (lasciare una chat ferma la sua AI). Alla fine, dopo il resto della
	// giornata: la tessera del progetto riapre la sua ultima chat, e il passo «chiusa e riaperta» vuole quella di Claude.
	const CON_CODEX =
		'una chat con Codex nel progetto: «Ferma» a metà, un’altra domanda nello stesso processo, e cambiando chat si spegne (#421)';
	it(CON_CODEX, async function () {
		if (!sulPath('codex')) saltaPerCli(this, 'codex', CON_CODEX);
		await nuovaChat();
		await campo();
		const pillola = (await $$('.conversazione__dove .testata__scelta'))[1];
		await pillola.waitForClickable({ timeout: 10_000 });
		await pillola.click();
		await (await perTesto('#menu-ai .menu__voce b', 'Codex', { timeout: 30_000 })).click();
		await aspettaAi('Codex');
		const c = await campo();
		await c.setValue('PROVA-LENTO 30 Che cosa c’è in questa cartella?');
		await (await $('button[aria-label="Invia"]')).click();
		await browser.waitUntil(
			async () => (await (await log()).getAttribute('aria-busy')) === 'true',
			{ timeout: 30_000, timeoutMsg: 'Codex non ha cominciato a lavorare' }
		);
		await pausa(1500);
		await ferma();
		await browser.waitUntil(
			async () => (await (await log()).getAttribute('aria-busy')) === 'false',
			{ timeout: 15_000, timeoutMsg: '«Ferma» non ha fermato Codex' }
		);
		const primo = processiAppServer();
		assicura(primo.length === 1, `una chat con Codex, processi app-server: ${primo.length}`);
		await (await campo()).setValue('Allora fammi solo un saluto');
		await (await $('button[aria-label="Invia"]')).click();
		await aspettaRisposta(2, { contiene: 'ok' });
		assicura(
			JSON.stringify(processiAppServer()) === JSON.stringify(primo),
			`il secondo messaggio non è andato allo stesso processo: ${primo} → ${processiAppServer()}`
		);
		await foto('codex-due-domande-un-processo');
		await nuovaChat();
		await browser
			.waitUntil(() => processiAppServer().length === 0, { timeout: 15_000, interval: 300 })
			.catch(() => {
				throw new Error(`cambiata chat, Codex è ancora acceso: ${processiAppServer()}`);
			});
	});
});
