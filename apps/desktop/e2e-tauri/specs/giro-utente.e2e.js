import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
	apriChat,
	azzeraChat,
	chatInArchivio,
	campo,
	colonna,
	confermaCartella,
	conClaude,
	log,
	perTesto,
	titoliNellaColonna
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// Il giro dell'app COME UN UTENTE, sull'app vera (binario, WebKitGTK, lato Rust, la CLI `claude` vera col finto modello:
// niente account, niente messaggi spesi). Una persona apre l'app e usa le funzioni una dopo l'altra, con clic e tasti
// veri: la casa e gli esempi, una domanda che fa lavorare l'AI (scrive un file, esegue un comando), Copia, Rifai, il
// palco (Anteprima, Codice, Attività), «Torna a prima» e «Annulla», la storia della chat, la bozza che resta anche dopo
// il riavvio, una seconda chat rinominata, cercata ed eliminata, le Impostazioni sezione per sezione, la barra del
// titolo. Ogni passo ha la sua foto in screenshot-app-test/giro-utente/.
//
// Frasi-spia del finto modello (finto-modello.mjs): PROVA-AZIONI (Write nota.txt, Bash, lo strumento dell'anteprima),
// PROVA-RIPRISTINO (un comando che riscrive index.html, cancella vecchio.txt, crea nuovo.txt).
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 \
//     pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/giro-utente.e2e.js

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/giro-utente');
const CORPI = mkdtempSync(join(tmpdir(), 'reasonance-corpi-'));

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const leggi = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

let n = 0;
/** La foto del passo, a movimento finito. */
async function foto(nome) {
	await pausa(500);
	n++;
	await browser.saveScreenshot(resolve(FOTO, `${String(n).padStart(2, '0')}-${nome}.png`));
}

/** Un pulsante per nome (aria-label o testo), dentro `dentro` (un selettore), aspettandolo abilitato. */
async function tasto(nome, { dentro = 'body', timeout = 15_000 } = {}) {
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const b of await $$(`${dentro} button`)) {
				const etichetta = (await b.getAttribute('aria-label')) ?? (await testo(b));
				if (etichetta === nome && (await b.isEnabled()) && (await b.isDisplayed())) {
					trovato = b;
					return true;
				}
			}
			return false;
		},
		{ timeout, timeoutMsg: `nessun pulsante «${nome}» in ${dentro}` }
	);
	return trovato;
}

/** Il valore del campo della domanda. */
const valoreDomanda = async () => String(await (await campo()).getProperty('value'));

/** Svuota il campo della domanda come una persona: tutto selezionato, poi cancellato. */
async function svuota(el) {
	await el.click();
	await browser.keys(['Control', 'a']);
	await browser.keys('Backspace');
}

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
}

/** Aspetta che la risposta numero `k` ci sia, il turno sia finito e dica `atteso`. */
async function aspettaFine(k, atteso) {
	await browser.waitUntil(
		async () => {
			const risposte = await $$('#turni > li.turno[data-risposta]');
			return (
				risposte.length >= k &&
				(await (await log()).getAttribute('aria-busy')) === 'false' &&
				(await testo(risposte[k - 1])).includes(atteso)
			);
		},
		{ timeout: 120_000, interval: 500, timeoutMsg: `la risposta ${k} non contiene «${atteso}»` }
	);
}

// il ritorno è una riga in fondo alla conversazione (percorso, revisione estetica c P6-P7), non un avviso: «Annulla il ritorno»
// sta nella riga e agisce subito, e la stessa riga dice poi «Ritorno annullato alle …»
async function rigaRitorno(parte) {
	let trovata;
	await browser.waitUntil(
		async () => {
			for (const r of await $$('#turni li.evento-riga[data-ritorno-di]')) {
				if ((await testo(r)).includes(parte)) {
					trovata = r;
					return true;
				}
			}
			return false;
		},
		{ timeout: 15_000, timeoutMsg: `nessuna riga del ritorno «${parte}» nella conversazione` }
	);
	return trovata;
}

/** Un pulsante della risposta `k` per testo o nome. */
async function nellaRisposta(k, nome) {
	let trovato;
	await browser.waitUntil(
		async () => {
			const r = (await $$('#turni > li.turno[data-risposta]'))[k - 1];
			if (!r) return false;
			for (const b of await r.$$('button')) {
				const etichetta = (await b.getAttribute('aria-label')) ?? (await testo(b));
				if (etichetta === nome) {
					// i comandi della risposta stanno nel margine del turno, in vista al passaggio
					await r.moveTo();
					trovato = b;
					return true;
				}
			}
			return false;
		},
		{ timeout: 15_000, timeoutMsg: `la risposta ${k} non ha «${nome}»` }
	);
	return trovato;
}

/** Un'azione dal menu «…» di una chat in «Progetti e chat» (Rinomina, Elimina). */
async function azioneChat(titolo, cosa) {
	// il «…» di una chat si vede passando sulla sua riga (o col fuoco): ci si passa sopra, come una persona
	let riga;
	await browser.waitUntil(
		async () => {
			for (const a of await $$('aside.elenco a[data-chat]'))
				if ((await testo(await a.$('.elenco__nome'))) === titolo) riga = a;
			return !!riga;
		},
		{ timeout: 10_000, timeoutMsg: `«${titolo}» non è nell'elenco` }
	);
	await riga.moveTo();
	await (await tasto(`Azioni su «${titolo}»`, { dentro: 'aside.elenco' })).click();
	let voce;
	await browser.waitUntil(
		async () => {
			for (const b of await $$('.menu[aria-label="Azioni sulla chat"] button'))
				if ((await testo(b)).startsWith(cosa)) voce = b;
			return !!voce;
		},
		{ timeout: 5_000, timeoutMsg: `nel menu della chat non c'è «${cosa}»` }
	);
	await voce.click();
}

/** Una vista del risultato, per il nome («La pagina», «La cartella», «La storia»). */
async function schedaDelPalco(nome) {
	let trovata;
	await browser.waitUntil(
		async () => {
			for (const t of await $$('#palco [role="tab"]'))
				if ((await testo(t)).startsWith(nome)) {
					trovata = t;
					return true;
				}
			return false;
		},
		{ timeout: 10_000, timeoutMsg: `il palco non ha la scheda «${nome}»` }
	);
	return trovata;
}

/** Una scelta di un gruppo delle Impostazioni (Tema, Misura del testo, Contrasto, Movimento). */
async function scelta(gruppo, nome) {
	const r = await perTesto(
		`dialog.impostazioni [role="radiogroup"][aria-label="${gruppo}"] [role="radio"]`,
		nome
	);
	await r.scrollIntoView({ block: 'center' });
	await r.click();
	await browser.waitUntil(async () => (await r.getAttribute('aria-checked')) === 'true', {
		timeout: 5_000,
		timeoutMsg: `«${nome}» di «${gruppo}» non si sceglie`
	});
}

const suHtml = (attr) => browser.execute((a) => document.documentElement.getAttribute(a), attr);

(attiva ? describe : describe.skip)('Il giro di una persona, sull’app vera', () => {
	let finto;
	let titoloA = '';
	let progetto = '';

	before(async () => {
		finto = await avviaFinto('modello', { corpi: CORPI });
		mkdirSync(FOTO, { recursive: true });
	});
	after(() => finto?.ferma());

	it('1. la casa: «Nuova chat», «Lavoriamo in … con …», gli esempi riempiono la domanda', async () => {
		await azzeraChat();
		await campo();
		await conClaude();
		await perTesto('h1', 'Nuova chat');
		const frase = await testo(await $('.conversazione__dove'));
		expect(frase).toMatch(/^Lavoriamo in .+ con Claude$/);
		const esempi = await $$('ul[aria-labelledby="esempi-titolo"] button');
		expect(esempi.length).toBe(3);
		await foto('casa');
		await (await tasto('Una pagina per il negozio', { dentro: '.casa__esempi' })).click();
		await browser.waitUntil(
			async () =>
				(await valoreDomanda()) ===
				'Fammi una pagina per il mio negozio: orari, prezzi e come prenotare.',
			{
				timeout: 5_000,
				timeoutMsg: "l'esempio non riempie la domanda"
			}
		);
		await foto('esempio-nella-domanda');
		await svuota(await campo());
		expect(await valoreDomanda()).toBe('');
		expect(await (await $('button[aria-label="Invia"]')).isEnabled()).toBe(false);
	});

	it('2. una domanda: la cartella, il lavoro in corso, la risposta, i file cambiati; Copia; Rifai', async function () {
		this.timeout(240_000);
		await (await campo()).setValue('PROVA-AZIONI scrivi una nota');
		expect(await (await $('button[aria-label="Invia"]')).isEnabled()).toBe(true);
		await (await $('button[aria-label="Invia"]')).click();
		// il nome della cartella: proposto dalla domanda, si accetta
		const nome = await $('dialog[open] input');
		await nome.waitForExist({ timeout: 10_000 });
		expect(String(await nome.getProperty('value')).length).toBeGreaterThan(0);
		await foto('nome-della-cartella');
		await confermaCartella();

		// mentre lavora: la conversazione è occupata, nel turno c'è il passo in corso con «Ferma»
		await browser.waitUntil(
			async () => (await (await log()).getAttribute('aria-busy')) === 'true',
			{
				timeout: 15_000,
				timeoutMsg: 'il lavoro in corso non si vede'
			}
		);
		await expect($('.turno[data-vivo] .passo__comandi')).toBeExisting();
		await expect($('.turno[data-vivo] .passo__frase')).toBeExisting();
		await foto('al-lavoro');

		await aspettaFine(1, 'ok');
		const risposta = (await $$('#turni > li.turno[data-risposta]'))[0];
		// il file scritto: il suo nome nella risposta, che dice dove si apre; quanti file in «Che cosa ha fatto»
		await browser.waitUntil(async () => (await testo(risposta)).includes('nota.txt'), {
			timeout: 15_000,
			timeoutMsg: `la risposta non nomina nota.txt: ${await testo(risposta)}`
		});
		expect(await testo(await risposta.$('.dettaglio'))).toMatch(/1 file/);
		const chat = (await chatInArchivio())[0];
		progetto = chat.projectDir;
		titoloA = chat.title;
		expect(leggi(join(progetto, 'nota.txt'))).toBe('hello\n');
		await expect($('button[aria-label="Invia"]')).toBeExisting();
		await foto('risposta');

		// Copia: il comando dice «Copiata»
		await (await nellaRisposta(1, 'Copia la risposta')).click();
		await nellaRisposta(1, 'Copiata');
		await foto('copiato');

		// Rifai: la stessa domanda, un turno nuovo
		await (await nellaRisposta(1, 'Rifai: la stessa domanda come turno nuovo')).click();
		await aspettaFine(2, 'ok');
		const domande = await $$('.turno__domanda');
		expect(domande.length).toBe(2);
		expect(await testo(domande[1])).toContain('PROVA-AZIONI scrivi una nota');
		await foto('rifatta');
	});

	it('3. il risultato: la pagina, la cartella con il file scritto, la storia con le azioni', async () => {
		await $('#palco').waitForDisplayed({ timeout: 10_000 });
		const anteprima = await schedaDelPalco('La pagina');
		await anteprima.click();
		expect(await anteprima.getAttribute('aria-selected')).toBe('true');
		await foto('palco-anteprima');

		const codice = await schedaDelPalco('La cartella');
		await codice.click();
		expect(await codice.getAttribute('aria-selected')).toBe('true');
		// la voce dell'albero dice anche le righe cambiate («nota.txt+1»)
		let file;
		await browser.waitUntil(
			async () => {
				for (const v of await $$('#palco .albero__voce'))
					if ((await testo(v)).startsWith('nota.txt')) file = v;
				return !!file;
			},
			{ timeout: 15_000, timeoutMsg: "nell'albero del Codice non c'è nota.txt" }
		);
		await file.click();
		await browser.waitUntil(
			async () => {
				for (const p of await $$('#palco pre, #palco code'))
					if ((await testo(p)).includes('hello')) return true;
				return false;
			},
			{ timeout: 10_000, timeoutMsg: 'nel Codice nota.txt non mostra «hello»' }
		);
		await foto('palco-codice');

		const attivita = await schedaDelPalco('La storia');
		await attivita.click();
		expect(await attivita.getAttribute('aria-selected')).toBe('true');
		await browser.waitUntil(async () => (await $$('#palco .storia__azioni li')).length >= 2, {
			timeout: 10_000,
			timeoutMsg: 'la storia non elenca le azioni'
		});
		const azioni = [];
		for (const a of await $$('#palco .storia__azioni li')) azioni.push(await testo(a));
		expect(azioni.some((a) => a.includes('nota.txt'))).toBe(true);
		await foto('palco-attivita');
		await (await schedaDelPalco('La pagina')).click();
	});

	it('4. «Torna a prima di questa risposta», poi «Annulla»: i file veri vanno e tornano', async function () {
		this.timeout(240_000);
		const qui = (rel) => join(progetto, rel);
		writeFileSync(qui('index.html'), '<h1>Bici</h1>\n');
		writeFileSync(qui('vecchio.txt'), 'da tenere\n');
		await invia('PROVA-RIPRISTINO');
		await aspettaFine(3, 'ok');
		expect(leggi(qui('index.html'))).toBe('<h1>ROVINATA</h1>\n');
		expect(existsSync(qui('vecchio.txt'))).toBe(false);

		await (await nellaRisposta(3, 'Torna a prima di questa risposta')).click();
		// la conferma sta nella scheda del punto della linea (porting, passo 3)
		const finestra = await $('#scheda[data-aperta]');
		await browser.waitUntil(async () => (await testo(finestra)).includes('torna'), {
			timeout: 15_000,
			timeoutMsg: 'la conferma non dice che cosa cambia'
		});
		expect(await testo(finestra)).toContain('1 file nuovo si toglie: nuovo.txt.');
		expect(await testo(finestra)).toContain('1 file cancellato torna: vecchio.txt.');
		await foto('conferma-ritorno');
		const si = await $('#scheda[data-aperta] [data-torna]');
		// mentre conta i file il comando c'è già (ha il fuoco) ma non fa niente: si aspetta che li abbia contati
		await browser.waitUntil(async () => (await si.getAttribute('aria-disabled')) !== 'true', {
			timeout: 15_000,
			timeoutMsg: '«Sì, torna alle …» non è pronto'
		});
		await si.click();
		const fatto = await rigaRitorno("Sei tornato a com'era alle");
		expect(await $$('.avviso')).toHaveLength(0);
		expect(leggi(qui('index.html'))).toBe('<h1>Bici</h1>\n');
		expect(leggi(qui('vecchio.txt'))).toBe('da tenere\n');
		expect(existsSync(qui('nuovo.txt'))).toBe(false);
		await foto('tornati-a-prima');

		await (await fatto.$('button=Annulla il ritorno')).click();
		await rigaRitorno('Ritorno annullato alle');
		expect(leggi(qui('index.html'))).toBe('<h1>ROVINATA</h1>\n');
		expect(existsSync(qui('vecchio.txt'))).toBe(false);
		expect(leggi(qui('nuovo.txt'))).toBe('nuovo\n');
		await foto('ritorno-annullato');
	});

	it('5. la storia della chat: il ritorno con l’ora del computer', async () => {
		const terza = (await $$('#turni > li.turno[data-risposta]'))[2];
		const testata = await terza.$('.turno__esito button[aria-controls]');
		if ((await testata.getAttribute('aria-expanded')) !== 'true') await testata.click();
		await browser.pause(500); // il dettaglio si apre in --t-medio
		// da tastiera (fuoco e Invio): col puntatore di WebKitWebDriver il clic su questo comando, appena aperto il
		// dettaglio, a volte non arriva (2 giri su 4 il 28/11; in Playwright WebKit 4 su 4 sì): da guardare sul computer vero
		const tutte = await nellaRisposta(3, 'Tutte le azioni nella storia');
		await browser.execute((b) => b.focus(), tutte);
		await browser.keys('Enter');
		const storia = await $('#palco .storia');
		await storia.waitForDisplayed({ timeout: 15_000 }).catch(async (e) => {
			// per capire che cosa c'era al posto della storia (una volta su due nel giro del 28/11)
			await browser.saveScreenshot(resolve(FOTO, 'storia-non-aperta.png'));
			const stato = await browser.execute(() => ({
				vista: document.querySelector('#palco [role="tab"][aria-selected="true"]')?.textContent,
				fuoco: document.activeElement?.outerHTML.slice(0, 160),
				attivita: !!document.querySelector('#palco .storia')
			}));
			throw new Error(`${e.message} — ${JSON.stringify(stato)}`);
		});
		const ritorni = await storia.$$('[data-ritorno-di]');
		expect(ritorni.length).toBe(1);
		const ora = await testo(await ritorni[0].$('time'));
		expect(ora).toMatch(/^\d\d:\d\d$/);
		expect(await testo(ritorni[0])).toContain('PROVA-RIPRISTINO');
		await foto('storia');
		await (await schedaDelPalco('La pagina')).click();
	});

	it('6. la bozza non mandata resta: cambiando chat e dopo il riavvio', async () => {
		const c = await campo();
		await c.setValue('bozza da ricordare');
		await pausa(800);
		await browser.keys(['Control', 'n']);
		await perTesto('h1', 'Nuova chat');
		expect(await valoreDomanda()).toBe('');
		await apriChat(titoloA);
		await browser.waitUntil(async () => (await valoreDomanda()) === 'bozza da ricordare', {
			timeout: 10_000,
			timeoutMsg: `tornati alla chat, la bozza non c'è: «${await valoreDomanda()}»`
		});
		await foto('bozza-ritrovata');

		await browser.refresh();
		await campo();
		if ((await valoreDomanda()) !== 'bozza da ricordare') await apriChat(titoloA);
		await browser.waitUntil(async () => (await valoreDomanda()) === 'bozza da ricordare', {
			timeout: 10_000,
			timeoutMsg: `dopo il riavvio la bozza non c'è: «${await valoreDomanda()}»`
		});
		await foto('bozza-dopo-il-riavvio');
		await svuota(await campo());
	});

	it('7. una seconda chat: Ctrl+N, poi rinominata, cercata ed eliminata con la conferma', async function () {
		this.timeout(180_000);
		await browser.keys(['Control', 'n']);
		await perTesto('h1', 'Nuova chat');
		await invia('seconda chat');
		await aspettaFine(1, 'ok');
		await colonna();
		await browser.waitUntil(async () => (await titoliNellaColonna()).includes('seconda chat'), {
			timeout: 10_000,
			timeoutMsg: `«seconda chat» non è nell'elenco: ${(await titoliNellaColonna()).join(' | ')}`
		});

		await azioneChat('seconda chat', 'Rinomina');
		const nome = await $('aside.elenco input[aria-label="Nuovo nome della chat"]');
		await nome.waitForExist({ timeout: 5_000 });
		// come una persona: il nome è già selezionato, si scrive sopra. (setValue di WebDriver svuota il campo togliendogli
		// il fuoco, e il campo che perde il fuoco conferma il nome: la prova scriverebbe in un campo che non c'è più)
		await browser.waitUntil(
			async () =>
				browser.execute(
					() => document.activeElement?.getAttribute('aria-label') === 'Nuovo nome della chat'
				),
			{ timeout: 5_000, timeoutMsg: 'il campo del nome nuovo non ha il fuoco' }
		);
		await browser.keys('Chat rinominata');
		await foto('rinomina');
		await browser.keys('Enter');
		await browser.waitUntil(async () => (await titoliNellaColonna()).includes('Chat rinominata'), {
			timeout: 10_000,
			timeoutMsg: "il nome nuovo non è nell'elenco"
		});
		expect((await chatInArchivio()).some((c) => c.title === 'Chat rinominata')).toBe(true);

		const cerca = await $('aside.elenco input[type="search"]');
		await cerca.setValue('rinominata');
		await browser.waitUntil(
			async () => JSON.stringify(await titoliNellaColonna()) === '["Chat rinominata"]',
			{
				timeout: 5_000,
				timeoutMsg: `la ricerca non filtra: ${(await titoliNellaColonna()).join(' | ')}`
			}
		);
		await foto('cerca');
		await cerca.setValue('zzz-niente');
		await perTesto('aside.elenco .elenco__vuoto', 'Nessuna chat con queste parole.');
		await svuota(cerca);
		await browser.waitUntil(async () => (await titoliNellaColonna()).length === 2, {
			timeout: 5_000,
			timeoutMsg: 'svuotata la ricerca, le chat non tornano tutte'
		});

		await azioneChat('Chat rinominata', 'Elimina');
		const conferma = await $('dialog[open]');
		await browser.waitUntil(
			async () => (await testo(conferma)).includes('Elimina «Chat rinominata»?'),
			{
				timeout: 5_000,
				timeoutMsg: "la conferma dell'eliminazione non c'è"
			}
		);
		await foto('conferma-elimina');
		await (await tasto('Elimina la chat', { dentro: 'dialog[open]' })).click();
		await browser.waitUntil(async () => !(await titoliNellaColonna()).includes('Chat rinominata'), {
			timeout: 10_000,
			timeoutMsg: "la chat eliminata è ancora nell'elenco"
		});
		expect((await chatInArchivio()).some((c) => c.title === 'Chat rinominata')).toBe(false);
		expect(await titoliNellaColonna()).toContain(titoloA);
		await foto('chat-eliminata');
	});

	it('8. le Impostazioni con Ctrl+,: ogni sezione; l’aspetto cambia subito; Esc chiude', async () => {
		await campo();
		await browser.keys(['Control', ',']);
		await $('dialog.impostazioni[open]').waitForExist({ timeout: 10_000 });
		for (const scheda of ['La tua AI', 'Progetti', 'Voce e lettura', 'Aggiornamenti', 'Aspetto']) {
			const tab = await perTesto('dialog.impostazioni .impostazioni__sezioni button', scheda);
			await tab.click();
			await browser.waitUntil(async () => (await tab.getAttribute('aria-current')) === 'true', {
				timeout: 5_000,
				timeoutMsg: `la sezione «${scheda}» non si apre`
			});
			await browser.waitUntil(
				async () =>
					(await $('dialog.impostazioni .impostazioni__corpo > .imp-pannello').getAttribute(
						'aria-label'
					)) === scheda,
				{ timeout: 5_000, timeoutMsg: `il pannello di «${scheda}» non arriva` }
			);
			await foto(`impostazioni-${scheda.toLowerCase().replace(/\s+/g, '-')}`);
		}

		// l'aspetto: ogni scelta vale subito
		await scelta('Tema', 'Notte');
		expect(await suHtml('data-tema')).toBe('notte');
		await foto('aspetto-notte');
		await scelta('Tema', 'Giorno');
		expect(await suHtml('data-tema')).toBe('giorno');
		const piu = await $('dialog.impostazioni button[aria-label="Più grande"]');
		await piu.click();
		await piu.click();
		expect(await suHtml('data-misura')).toBe('125');
		await foto('testo-grande');
		const meno = await $('dialog.impostazioni button[aria-label="Più piccolo"]');
		await meno.click();
		await meno.click();
		expect(await suHtml('data-misura')).toBe(null);
		await scelta('Contrasto', 'Più contrasto');
		expect(await suHtml('data-contrasto')).toBe('alto');
		await foto('piu-contrasto');
		await scelta('Contrasto', 'Come il computer');
		expect(await suHtml('data-contrasto')).toBe(null);
		await scelta('Movimento', 'Meno movimento');
		expect(await suHtml('data-movimento')).toBe('ridotto');
		await scelta('Movimento', 'Come il computer');
		expect(await suHtml('data-movimento')).toBe(null);
		await scelta('Tema', 'Come il computer');

		await browser.keys('Escape');
		await browser.waitUntil(async () => !(await $('dialog.impostazioni[open]').isExisting()), {
			timeout: 5_000,
			timeoutMsg: 'Esc non chiude le Impostazioni'
		});
		await foto('impostazioni-chiuse');
	});

	// Ctrl/Cmd + − 0 per la misura del testo (#383, docs/cosa-fa-reasonance.md). Si preme «+», non «=»: questa tastiera è
	// italiana, dove «=» è Maiusc+0, e WebKitWebDriver manda il tasto fisico SENZA Maiusc. Così «Ctrl+=» arrivava all'app
	// come «Ctrl+0» (key «0», code «Digit0»: misurato l'08/11/2026) e la misura tornava normale invece di crescere.
	it('8b. Ctrl + / − / 0 cambiano la misura del testo (#383)', async () => {
		await campo();
		const misura = () => browser.execute(() => getComputedStyle(document.documentElement).fontSize);
		expect(await misura()).toBe('16px');
		await browser.keys(['Control', '+']);
		await browser.waitUntil(async () => (await misura()) === '18px', {
			timeout: 3_000,
			timeoutMsg: 'Ctrl + non ingrandisce il testo'
		});
		await browser.keys(['Control', '+']);
		await browser.waitUntil(async () => (await misura()) === '20px', {
			timeout: 3_000,
			timeoutMsg: 'il secondo Ctrl + non ingrandisce ancora'
		});
		await foto('testo-ctrl-piu');
		await browser.keys(['Control', '-']);
		await browser.waitUntil(async () => (await misura()) === '18px', {
			timeout: 3_000,
			timeoutMsg: 'Ctrl − non rimpicciolisce il testo'
		});
		await browser.keys(['Control', '0']);
		await browser.waitUntil(async () => (await misura()) === '16px', {
			timeout: 3_000,
			timeoutMsg: 'Ctrl 0 non rimette la misura normale'
		});
	});

	it('9. la barra del titolo: Riduci, Ingrandisci e Chiudi ci sono e si toccano', async () => {
		await campo();
		const comandi = await $('.barra-titolo [role="group"][aria-label="Finestra"]');
		await expect(comandi).toBeDisplayed();
		for (const nome of ['Riduci', 'Ingrandisci', 'Chiudi']) {
			const b = await comandi.$(`button[aria-label="${nome}"]`);
			await expect(b).toBeDisplayed();
			await expect(b).toBeClickable();
		}
		// si vede che cosa fa ogni tasto: l'icona del design system (porting, passo 1), o la parola dove l'icona non c'è
		const visto = await browser.execute(() =>
			[...document.querySelectorAll('.barra-titolo [aria-label="Finestra"] button')].map(
				(b) =>
					!!b.querySelector('svg[data-icona]') ||
					!['none', 'normal', ''].includes(getComputedStyle(b, '::before').content)
			)
		);
		expect(visto).toEqual([true, true, true]);
		await foto('barra-del-titolo');
	});
});
