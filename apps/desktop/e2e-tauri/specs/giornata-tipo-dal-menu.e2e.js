import { $, $$, browser, expect } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import { readlinkSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	aspettaAi,
	campo,
	conClaude,
	log,
	nuovaChat,
	perTesto,
	processiAppServer,
	saltaPerCli,
	sulPath
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// La giornata tipo (#426), la seconda strada: l'app aperta **dal menu** del computer, come la apre chi non usa il terminale. Nessuna
// cartella: l'app parte nella casa della persona, senza argomenti, e il progetto nasce con la prima domanda («Come chiamo la
// cartella?»). Come nella prima giornata (`giornata-tipo.e2e.js`): Claude vera col finto modello, i gesti sbagliati (Invia a campo
// vuoto, doppio clic su «Crea e comincia», la finestra stretta a metà lavoro), e si guarda ciò che vede la persona.

const CASA = process.env.REASONANCE_E2E_GIORNATA_CASA;
/** Una cartella (un sito statico, copia fresca) da scegliere nel selettore del sistema: «Apri una cartella» nella casa (#426). */
const DA_APRIRE = process.env.REASONANCE_E2E_CARTELLA_DA_APRIRE;
const PORTA = 18791;
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/giornata-tipo-dal-menu');

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

let n = 0;
async function foto(nome) {
	await pausa(400);
	n++;
	await browser.saveScreenshot(resolve(FOTO, `${String(n).padStart(2, '0')}-${nome}.png`));
}

function pidApp() {
	const righe = execFileSync('pgrep', ['-n', '-f', 'target/debug/reasonance'], {
		encoding: 'utf8'
	}).trim();
	return Number(righe.split('\n').at(-1));
}

const risposte = () => $$('#turni > li.turno[data-risposta]');
const domande = () => $$('#turni .turno__domanda');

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

/** Quanto la pagina dell'app scorre di lato (0 = niente barra orizzontale). */
const scorreDiLato = () =>
	browser.execute(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);

describe('La giornata tipo dal menu (#426): l’app aperta senza cartella, il progetto nasce dalla prima domanda', () => {
	let finto;

	before(async function () {
		if (!CASA) this.skip();
		rmSync(FOTO, { recursive: true, force: true });
		finto = await avviaFinto('modello');
	});

	after(async () => {
		await finto?.ferma();
		try {
			execFileSync('pkill', ['-f', `http.server ${PORTA}`]);
		} catch {
			/* già spento */
		}
	});

	it('dal menu l’app parte nella casa della persona, senza un progetto aperto', async () => {
		expect(readlinkSync(`/proc/${pidApp()}/cwd`)).toBe(CASA);
		await campo();
		await foto('apertura');
		// la casa: i progetti (nessuno ancora) e la chat nuova; nessun progetto nella testata
		expect(await $$('#turni .turno__domanda')).toHaveLength(0);
	});

	it('la prima volta «Progetti e chat» è vuoto e lo dice; una ricerca che non trova niente dice un’altra cosa (#441)', async () => {
		await (await $('.testata__progetto')).click();
		await (await perTesto('#menu-progetto .menu__voce b', 'Tutte le chat')).click();
		const vuoto = await $('aside.elenco .elenco__vuoto');
		await vuoto.waitForDisplayed({
			timeout: 10_000,
			timeoutMsg: '«Progetti e chat» non dice che è vuoto'
		});
		expect(await testo(vuoto)).toBe('Ancora nessuna chat.');
		await foto('progetti-e-chat-vuoto');
		await (
			await $('aside.elenco input[type="search"], aside.elenco .elenco__cerca')
		).setValue('bollo auto');
		await browser.waitUntil(
			async () =>
				(await testo(await $('aside.elenco .elenco__vuoto'))) === 'Nessuna chat con queste parole.',
			{
				timeout: 5000,
				timeoutMsg: 'con una ricerca che non trova niente la frase non cambia'
			}
		);
		await browser.keys('Escape');
		await vuoto.waitForDisplayed({ reverse: true, timeout: 10_000 });
		await campo();
	});

	it('«Apri una cartella» nella casa: il progetto scelto arriva a destra al posto di «I tuoi progetti», e «I tuoi progetti» del menu riporta alla casa (#426)', async function () {
		// il selettore è una finestra GTK: la si guida con xdotool, come `selettore-cartella.e2e.js` (solo su X11, che qui c'è: display virtuale)
		let xdotool = false;
		try {
			execFileSync('xdotool', ['version']);
			xdotool = true;
		} catch {
			/* manca */
		}
		if (!xdotool || !DA_APRIRE) this.skip(); // saltata: manca xdotool o la cartella da aprire (lo dice senza-account.mjs)
		const x = (...args) => execFileSync('xdotool', args, { encoding: 'utf8' });
		const finestre = () => {
			try {
				return new Set(x('search', '--onlyvisible', '--name', '').split('\n').filter(Boolean));
			} catch {
				return new Set();
			}
		};
		await expect($('#progetti-titolo')).toBeDisplayed();
		const prima = finestre();
		await (await perTesto('.casa__progetti button.tessera b', 'Apri una cartella')).click();
		let selettore = '';
		await browser.waitUntil(
			async () => {
				selettore = [...finestre()].find((w) => !prima.has(w)) ?? '';
				return selettore !== '';
			},
			{ timeout: 20_000, interval: 250, timeoutMsg: 'il selettore del sistema non si è aperto' }
		);
		// la colonna a sinistra si misura a ogni fotogramma da qui in poi: negli esempi cambiano solo le parole, la colonna non si stringe mai (giudizio dell'app, M1)
		const campionaLaColonna = () =>
			browser.execute(() => {
				const w = window;
				w.__colonna = [];
				w.__frase = [];
				w.__colonnaFerma = false;
				const larg = (s) =>
					Math.round((document.querySelector(s)?.getBoundingClientRect().width ?? 0) * 10) / 10;
				const f = () => {
					w.__colonna.push(
						JSON.stringify([larg('#casa-inizio'), larg('.casa__domanda'), larg('.casa__esempi li')])
					);
					// la frase della linea vuota: le parole e quanto si vedono (opacità di sé e di chi la contiene)
					const frase = document.querySelector('.linea__vuota-testo');
					let o = 1;
					for (let e = frase; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
					w.__frase.push([
						frase?.textContent ?? '',
						Math.round(o * 100) / 100,
						Math.round(performance.now())
					]);
					if (!w.__colonnaFerma) requestAnimationFrame(f);
				};
				f();
			});
		const colonnaVista = () =>
			browser.execute(() => {
				window.__colonnaFerma = true;
				return { larghezze: [...new Set(window.__colonna)], frase: window.__frase };
			});
		// la frase cambia solo mentre non si vede (le vecchie parole sono già sfumate, le nuove arrivano da trasparenti), e cambia davvero (N1, secondo giudizio dell'app)
		const frasiCambiate = (frase) => {
			const cambi = [];
			for (let i = 1; i < frase.length; i++)
				if (frase[i][0] !== frase[i - 1][0])
					cambi.push([frase[i - 1][1], frase[i][1], frase[i][2] - frase[i - 1][2]]);
			// a vista: le parole nuove si vedono, o le vecchie si vedevano nel fotogramma subito prima. A macchina carica i fotogrammi si diradano
			// (giro intero del 18/12: 132 ms fra due campioni): le vecchie, al 26% nell'ultimo disegnato, finiscono di sparire senza che nessun
			// fotogramma lo mostri, e le nuove arrivano da trasparenti; quel cambio non l'ha visto nessuno
			const UN_FOTOGRAMMA = 40;
			const aVista = cambi.filter(
				([prima, dopo, ms]) => dopo > 0.15 || (prima > 0.15 && ms <= UN_FOTOGRAMMA)
			);
			// chi legge un rosso vede le opacità attorno al cambio
			if (aVista.length) console.log('frase della linea, cambi a vista:', JSON.stringify(aVista));
			return { cambi: cambi.length, aVista: aVista.length };
		};
		await campionaLaColonna();
		x('windowfocus', '--sync', selettore);
		await pausa(1000); // la finestra del sistema ha bisogno di un attimo prima di ascoltare la tastiera
		// la persona scrive il percorso («/» apre la riga dell'indirizzo) e conferma con Invio, che sceglie la cartella
		x('type', '--delay', '40', `${DA_APRIRE}/`);
		await pausa(600);
		x('key', '--clearmodifiers', 'Return');
		await pausa(1200);
		// se la finestra c'è ancora (entrata nella cartella senza sceglierla) un secondo Invio la sceglie
		if ([...finestre()].includes(selettore)) {
			x('key', '--clearmodifiers', 'Return');
			await pausa(1200);
		}
		await foto('apri-una-cartella-scelta');
		// a destra il progetto, non «I tuoi progetti»; la testata dice la cartella
		await browser.waitUntil(
			async () =>
				(await (await $('#palco')).isDisplayed().catch(() => false)) &&
				!(await (await $('#progetti-titolo')).isDisplayed().catch(() => false)),
			{ timeout: 20_000, timeoutMsg: 'scelta la cartella, a destra non arriva il progetto' }
		);
		expect(await testo(await $('.conversazione__testa'))).toContain('sito-statico');
		await pausa(1500);
		const { larghezze: larghezzeAllaScelta, frase: fraseAllaScelta } = await colonnaVista();
		await foto('la-casa-col-progetto');
		// il menu del progetto → «I tuoi progetti»: la casa senza cartella, con i progetti
		await (await $('.testata__progetto')).click();
		await campionaLaColonna();
		await (await perTesto('#menu-progetto .menu__voce b', 'I tuoi progetti')).click();
		await (await $('#progetti-titolo')).waitForDisplayed({ timeout: 10_000 });
		await pausa(1500);
		const { larghezze: larghezzeAlRitorno, frase: fraseAlRitorno } = await colonnaVista();
		// (`expect` di WebdriverIO prende un solo argomento: il motivo va nel valore confrontato)
		expect({
			'la colonna non cambia larghezza scegliendo la cartella (M1)': larghezzeAllaScelta.length
		}).toEqual({
			'la colonna non cambia larghezza scegliendo la cartella (M1)': 1
		});
		expect({
			'la colonna non cambia larghezza tornando ai progetti (M1)': larghezzeAlRitorno.length
		}).toEqual({
			'la colonna non cambia larghezza tornando ai progetti (M1)': 1
		});
		const unaVolta = { cambi: 1, aVista: 0 };
		expect({
			'la frase della linea scegliendo la cartella': frasiCambiate(fraseAllaScelta)
		}).toEqual({
			'la frase della linea scegliendo la cartella': unaVolta
		});
		expect({ 'la frase della linea tornando ai progetti': frasiCambiate(fraseAlRitorno) }).toEqual({
			'la frase della linea tornando ai progetti': unaVolta
		});
		await expect($('#palco')).not.toBeDisplayed();
		await foto('di-nuovo-la-casa');
	});

	it('Invia a campo vuoto non fa niente e non rompe niente', async () => {
		await conClaude();
		const invia = await $('button[aria-label="Invia"]');
		if (await invia.isClickable().catch(() => false)) await invia.click();
		await pausa(800);
		expect(
			await browser.execute(() => document.querySelector('dialog[open]')?.textContent ?? '')
		).toBe('');
		expect(await domande()).toHaveLength(0);
	});

	it('la prima domanda chiede il nome della cartella; il doppio clic su «Crea e comincia» fa un progetto e una domanda', async () => {
		const c = await campo();
		await c.setValue(`PROVA-SITO ${PORTA} fammi il sito della pasticceria e accendilo`);
		await (await $('button[aria-label="Invia"]')).click();
		const crea = await perTesto('dialog[open] button', 'Crea e comincia', { timeout: 10_000 });
		await foto('come-chiamo-la-cartella');
		await crea.doubleClick().catch(() => crea.click());
		await aspettaRisposta(1, { contiene: `localhost:${PORTA}` });
		expect(await domande()).toHaveLength(1);
		expect(await $$('dialog[open]')).toHaveLength(0);
		await foto('prima-risposta');
	});

	it('l’anteprima mostra il sito che l’agente ha acceso nella cartella nuova', async () => {
		await (await perTesto('#palco [role="tab"]', 'La pagina', { timeout: 15_000 })).click();
		// la cartella nuova è vuota: il server dell'agente mostra l'elenco dei file, e mai Reasonance stessa (#425)
		await browser
			.waitUntil(async () => /Directory listing/.test(await testoNellAnteprima()), {
				timeout: 30_000,
				interval: 1000
			})
			.catch(async () => {
				await foto('il-sito-non-si-vede');
				throw new Error(
					`l’anteprima non mostra il sito acceso dall’agente su ${PORTA}: «${(await testoNellAnteprima()).slice(0, 200)}»`
				);
			});
		expect(await testoNellAnteprima()).not.toContain('POST /mcp');
		await foto('il-sito-nell-anteprima');
	});

	it('la finestra stretta a 800×600 a metà lavoro: niente barra di lato, il campo resta raggiungibile', async () => {
		await browser.setWindowSize(800, 600);
		await pausa(1200);
		const c = await campo();
		await c.setValue('Grazie, e adesso?');
		await (await $('button[aria-label="Invia"]')).click();
		await pausa(300);
		expect(await scorreDiLato()).toBeLessThanOrEqual(0);
		await foto('stretta-mentre-lavora');
		await aspettaRisposta(2);
		expect(await scorreDiLato()).toBeLessThanOrEqual(0);
		await foto('stretta-finito');
		await browser.setWindowSize(1440, 900);
	});

	it('chiusa e riaperta dal menu, torna la sua chat; nella casa c’è la tessera del progetto nuovo', async () => {
		// riaprendo l'app torna la chat aperta (#382): la persona ritrova dove era rimasta
		await browser.reloadSession();
		await campo();
		expect(readlinkSync(`/proc/${pidApp()}/cwd`)).toBe(CASA);
		await browser.waitUntil(async () => (await domande()).length === 2, {
			timeout: 20_000,
			timeoutMsg: 'riaperta dal menu, l’app non riporta la chat di prima con le sue due domande'
		});
		await foto('riaperta-la-chat');
		// la casa con i progetti: dal menu del progetto («I tuoi progetti»; «Nuova chat» resta nel progetto, #426), con la tessera del progetto nato
		// dalla prima domanda, che riporta alla sua chat
		await (await $('.testata__progetto')).click();
		await (await perTesto('#menu-progetto .menu__voce b', 'I tuoi progetti')).click();
		// la tessera del progetto (l'altra tessera della casa è «Apri una cartella»): il nome è quello confermato alla prima domanda
		const tessera = await $('button.tessera[title^="PROVA-SITO"]');
		await tessera.waitForDisplayed({
			timeout: 20_000,
			timeoutMsg: 'nella casa non c’è la tessera del progetto creato'
		});
		expect(await $$('button.tessera[title^="PROVA-SITO"]')).toHaveLength(1);
		await foto('la-casa-col-progetto');
		await tessera.click();
		await browser.waitUntil(async () => (await domande()).length === 2, {
			timeout: 20_000,
			timeoutMsg: 'la tessera non riporta alla chat del progetto con le sue due domande'
		});
	});

	// #421, #396: nel progetto nato dalla prima domanda, una chat con Codex (un processo per chat, `codex app-server`): la seconda domanda scritta mentre la prima è in corso
	// non aspetta nel campo, entra nel lavoro (Codex la legge subito, `turn/steer`) senza aprire un secondo processo; e una domanda dopo il lavoro va allo stesso processo.
	const CON_CODEX =
		'una chat con Codex nel progetto nuovo: la domanda scritta mentre lavora entra nel lavoro, e una dopo va nello stesso processo (#421, #396)';
	it(CON_CODEX, async function () {
		if (!sulPath('codex')) saltaPerCli(this, 'codex', CON_CODEX);
		await nuovaChat();
		await campo();
		const pillola = (await $$('.conversazione__dove .testata__scelta'))[1];
		await pillola.waitForClickable({ timeout: 10_000 });
		await pillola.click();
		await (await perTesto('#menu-ai .menu__voce b', 'Codex', { timeout: 30_000 })).click();
		await aspettaAi('Codex');
		await (await campo()).setValue('PROVA-LENTO 4 Come si chiama questa cartella?');
		await (await $('button[aria-label="Invia"]')).click();
		await browser.waitUntil(
			async () => (await (await log()).getAttribute('aria-busy')) === 'true',
			{ timeout: 30_000, timeoutMsg: 'Codex non ha cominciato a lavorare' }
		);
		// la seconda domanda scritta mentre lavora, e Invio: entra nel lavoro, il campo è libero, e il processo è sempre quello
		await (await campo()).setValue('E quanti file ci sono?');
		await browser.keys('Enter');
		await aspettaRisposta(1, { contiene: 'ok' });
		expect(await (await campo()).getValue()).toBe('');
		const testi = [];
		for (const d of await domande()) testi.push(await testo(d));
		expect(testi.filter((t) => t.includes('E quanti file ci sono?'))).toHaveLength(1);
		const primo = processiAppServer();
		expect(primo).toHaveLength(1);
		// una domanda dopo il lavoro è una risposta nuova, allo stesso processo
		await (await campo()).setValue('E di che colore è?');
		await (await $('button[aria-label="Invia"]')).click();
		await aspettaRisposta(2, { contiene: 'ok' });
		expect(processiAppServer()).toEqual(primo);
		await foto('codex-nel-progetto-nuovo');
		await nuovaChat();
		await browser
			.waitUntil(() => processiAppServer().length === 0, { timeout: 15_000, interval: 300 })
			.catch(() => {
				throw new Error(`cambiata chat, Codex è ancora acceso: ${processiAppServer()}`);
			});
	});
});
