import { $, $$, browser, expect } from '@wdio/globals';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	writeFileSync
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { azzeraChat, campo, chatInArchivio, confermaCartella, conClaude } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #353 — «Torna a prima di questa risposta» sull'app vera: il lato Rust fotografa la cartella vera prima del turno, la
// Claude vera (col finto modello, frase-spia PROVA-RIPRISTINO: niente account, niente messaggi spesi) la cambia con UN
// comando nel terminale (riscrive index.html, cancella vecchio.txt, crea nuovo.txt), e il ritorno rimette i file sul
// disco. Il `/rewind` di Claude Code questo non lo riporta indietro: segue solo i suoi strumenti dei file.
//
// Si controlla anche, sui file veri: `.env` (ignorato da git, ma della persona) torna; la `.git` e `node_modules` non si
// toccano; nessuna cartella di appoggio resta nel progetto; «Annulla» rimette il lavoro dell'AI; al messaggio dopo la
// Claude vera riceve la nota (in inglese).
//
// #392 (`percorso-v1.8.17`): «Annulla il ritorno» agisce subito quando i file che tornerebbero sono tutti e soli quelli del ritorno
// (la prima prova, dalla riga della chat e da quella della storia), e se dopo è arrivato altro lavoro (la seconda prova: la Claude vera
// scrive `nota.txt`) lo chiede dentro la sua riga, non in una finestra al centro.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 \
//     pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/ripristino.e2e.js

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/353');
const CORPI = mkdtempSync(join(tmpdir(), 'reasonance-corpi-'));

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const leggi = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
}

async function aspettaFine(n, atteso) {
	await browser.waitUntil(
		async () => {
			const risposte = await $$('#turni > li.turno[data-risposta]');
			return (
				risposte.length >= n &&
				(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false' &&
				(await testo(risposte[n - 1])).includes(atteso)
			);
		},
		{ timeout: 120_000, interval: 500, timeoutMsg: `la risposta ${n} non contiene «${atteso}»` }
	);
}

/** Il pulsante «Torna a prima di questa risposta» della risposta n (compare quando il conto dei file è fatto). */
async function tornaDella(n) {
	let trovato;
	await browser.waitUntil(
		async () => {
			const r = (await $$('#turni > li.turno[data-risposta]'))[n - 1];
			if (!r) return false;
			for (const b of await r.$$('button')) {
				const nome = (await b.getAttribute('aria-label')) ?? (await testo(b));
				if (nome === 'Torna a prima di questa risposta') {
					// il comando sta nel margine del turno, in vista al passaggio: ci si passa sopra
					await r.moveTo();
					trovato = b;
					return true;
				}
			}
			return false;
		},
		{ timeout: 15_000, timeoutMsg: `la risposta ${n} non ha «Torna a prima di questa risposta»` }
	);
	return trovato;
}

/** Un pulsante della finestra aperta, per nome. */
async function nellaFinestra(nome) {
	let trovato;
	await browser.waitUntil(
		async () => {
			// la conferma del ritorno sta nella scheda del punto della linea (porting, passo 3); l'annullamento non ha più una finestra: la domanda sta nella riga (#392, `nellaDomanda`)
			for (const b of await $$('dialog[open] button, #scheda[data-aperta] button')) {
				const t = await testo(b);
				if (
					(t === nome || (nome.endsWith('…') && t.startsWith(nome.slice(0, -1)))) &&
					(await b.isEnabled())
				) {
					trovato = b;
					return true;
				}
			}
			return false;
		},
		{ timeout: 15_000, timeoutMsg: `nella finestra non c'è «${nome}»` }
	);
	return trovato;
}

/** Il comando «Annulla il ritorno» della riga stessa (non quello della domanda): si cerca di nuovo a ogni volta, perché si toglie e si rimette quando la domanda si apre e si chiude. */
async function comandoDellaRiga(riga) {
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const b of await riga.$$('button')) {
				const dellaDomanda = await browser.execute((e) => !!e.closest('.evento-riga__conferma'), b);
				if (!dellaDomanda && (await testo(b)) === 'Annulla il ritorno') {
					trovato = b;
					return true;
				}
			}
			return false;
		},
		{ timeout: 15_000, timeoutMsg: "nella riga non c'è il comando «Annulla il ritorno»" }
	);
	return trovato;
}

/** Un pulsante della domanda di «Annulla il ritorno», dentro la riga del ritorno (#392: `.evento-riga__conferma`, non una finestra). */
async function nellaDomanda(riga, nome) {
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const b of await riga.$$('.evento-riga__conferma button')) {
				if ((await testo(b)) === nome && (await b.isEnabled())) {
					trovato = b;
					return true;
				}
			}
			return false;
		},
		{ timeout: 15_000, timeoutMsg: `nella domanda della riga non c'è «${nome}»` }
	);
	// la domanda si apre in --t-medio (altezza e dissolvenza): si tocca quando ha finito di aprirsi
	await trovato.waitForClickable({ timeout: 5_000 });
	await browser.pause(500);
	return trovato;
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

(attiva ? describe : describe.skip)(
	'Torna a prima di questa risposta, sull’app vera (#353)',
	() => {
		let finto;
		before(async () => {
			finto = await avviaFinto('modello', { corpi: CORPI });
			mkdirSync(FOTO, { recursive: true });
		});
		after(() => finto?.ferma());

		it('un comando nel terminale cambia i file; si torna a prima, si annulla, e la Claude vera lo sa', async function () {
			this.timeout(300_000);
			const inizio = Date.now();
			await azzeraChat();
			await campo();
			await conClaude();
			await invia('hi');
			await aspettaFine(1, 'ok');

			// il progetto della persona, prima del turno che lo cambia
			const progetto = (await chatInArchivio())[0].projectDir;
			expect(progetto).toBeTruthy();
			const qui = (rel) => join(progetto, rel);
			writeFileSync(qui('index.html'), '<h1>Bici</h1>\n');
			writeFileSync(qui('vecchio.txt'), 'da tenere\n');
			writeFileSync(qui('.env'), 'CHIAVE=vera\n');
			writeFileSync(qui('.gitignore'), '.env\nnode_modules\n');
			writeFileSync(qui('package.json'), '{}\n');
			mkdirSync(qui('.git'), { recursive: true });
			writeFileSync(qui('.git/HEAD'), 'ref: refs/heads/main\n');
			mkdirSync(qui('node_modules/x'), { recursive: true });
			writeFileSync(qui('node_modules/x/index.js'), '1\n');

			// il turno: UN comando nel terminale
			await invia('PROVA-RIPRISTINO');
			await aspettaFine(2, 'ok');
			expect(leggi(qui('index.html'))).toBe('<h1>ROVINATA</h1>\n');
			expect(existsSync(qui('vecchio.txt'))).toBe(false);
			expect(leggi(qui('nuovo.txt'))).toBe('nuovo\n');
			// e dopo il turno cambiano anche cose che il ritorno deve (.env) o non deve (.git, node_modules) toccare
			writeFileSync(qui('.env'), 'CHIAVE=cancellata\n');
			writeFileSync(qui('.git/HEAD'), 'ref: refs/heads/altro\n');
			writeFileSync(qui('node_modules/x/nuovo.js'), '2\n');

			// la risposta ricorda il suo punto (nell'archivio vero), e nessun avviso dice che il punto non c'è: senza il
			// permesso del comando, l'app vera lo rifiutava (07/11/2026)
			await browser.waitUntil(
				async () => (await chatInArchivio())[0].messages?.at(-1)?.ripristino?.cambiati === 3,
				{ timeout: 15_000, timeoutMsg: 'la risposta non ricorda il suo punto con 3 file cambiati' }
			);
			for (const a of await $$('.avviso'))
				expect(await testo(a)).not.toContain('punto di ripristino');
			// la conferma dice che cosa cambia
			await (await tornaDella(2)).click();
			const finestra = await $('#scheda[data-aperta]');
			await browser.waitUntil(async () => (await testo(finestra)).includes('2 file tornano'), {
				timeout: 15_000,
				timeoutMsg: 'la conferma non dice che cosa cambia'
			});
			const detto = await testo(finestra);
			expect(detto).toContain('2 file tornano come prima: .env, index.html.');
			expect(detto).toContain('1 file nuovo si toglie: nuovo.txt.');
			expect(detto).toContain('1 file cancellato torna: vecchio.txt.');
			expect(detto).not.toContain('node_modules');
			expect(detto).not.toContain('.git/');
			await new Promise((ok) => setTimeout(ok, 700)); // la foto a movimento finito
			await browser.saveScreenshot(resolve(FOTO, 'app-vera-conferma.png'));

			// il ritorno, sui file veri
			await (await nellaFinestra('Sì, torna alle…')).click();
			await rigaRitorno("Sei tornato a com'era alle");
			expect(await $$('.avviso')).toHaveLength(0);
			expect(leggi(qui('index.html'))).toBe('<h1>Bici</h1>\n');
			expect(leggi(qui('vecchio.txt'))).toBe('da tenere\n');
			expect(existsSync(qui('nuovo.txt'))).toBe(false);
			expect(leggi(qui('.env'))).toBe('CHIAVE=vera\n');
			expect(leggi(qui('.git/HEAD'))).toBe('ref: refs/heads/altro\n');
			expect(leggi(qui('node_modules/x/nuovo.js'))).toBe('2\n');
			expect(readdirSync(progetto).filter((n) => n.includes('.rsn-ripristino'))).toEqual([]);
			await new Promise((ok) => setTimeout(ok, 700)); // la foto a movimento finito
			await browser.saveScreenshot(resolve(FOTO, 'app-vera-tornato.png'));

			// «Annulla»: di nuovo come dopo il turno
			const fatto = await rigaRitorno("Sei tornato a com'era alle");
			await (await fatto.$('button=Annulla il ritorno')).click();
			await rigaRitorno('Ritorno annullato alle');
			expect(leggi(qui('index.html'))).toBe('<h1>ROVINATA</h1>\n');
			expect(existsSync(qui('vecchio.txt'))).toBe(false);
			expect(leggi(qui('nuovo.txt'))).toBe('nuovo\n');
			expect(leggi(qui('.env'))).toBe('CHIAVE=cancellata\n');

			// «Guarda com'era» (#387) sui file veri: il punto del turno (prima di PROVA-RIPRISTINO) mostra la cartella com'era, dal
			// disco di Reasonance (l'archivio dei punti), senza toccare niente. Il progetto ha un package.json: la pagina di
			// allora non si ridisegna dai sorgenti, e la vista si porta da sola sulla cartella com'era.
			const punti = await $$('section.linea button.segno[data-punto]');
			expect(punti.length).toBe(2);
			await punti[1].click();
			const palco = await $('#palco');
			await browser.waitUntil(async () => (await palco.getAttribute('data-passato')) !== null, {
				timeout: 15_000,
				timeoutMsg: 'il risultato non mostra com’era'
			});
			expect(await testo(await $('#palco .anteprima__quando'))).toMatch(/^Com'era alle \d\d:\d\d$/);
			await browser.waitUntil(
				async () =>
					(await testo(await $('#palco .lettore__invito'))).startsWith("Il lavoro com'era alle"),
				{ timeout: 15_000, timeoutMsg: 'la cartella non dice «Il lavoro com’era alle…»' }
			);
			// l'albero di allora: vecchio.txt c'era, nuovo.txt no; node_modules e .git non ci sono (restano fuori dal punto)
			const nomi = [];
			for (const v of await $$('#palco .albero__voce')) nomi.push(await testo(v));
			expect(nomi.join(' ')).toContain('vecchio.txt');
			expect(nomi.join(' ')).not.toContain('nuovo.txt');
			expect(nomi.join(' ')).not.toContain('node_modules');
			// il file di allora, dal punto: index.html era <h1>Bici</h1>
			for (const v of await $$('#palco .albero__voce'))
				if ((await testo(v)).startsWith('index.html')) await v.click();
			await browser.waitUntil(
				async () => (await testo(await $('#palco .lettore__corpo'))).includes('<h1>Bici</h1>'),
				{ timeout: 15_000, timeoutMsg: 'il file di allora non è quello di allora' }
			);
			await new Promise((ok) => setTimeout(ok, 700)); // la foto a movimento finito
			await browser.saveScreenshot(resolve(FOTO, 'app-vera-com-era.png'));
			// guardare non ha toccato i file di adesso
			expect(leggi(qui('index.html'))).toBe('<h1>ROVINATA</h1>\n');
			expect(leggi(qui('nuovo.txt'))).toBe('nuovo\n');
			// Esc torna ad adesso
			await browser.keys('Escape');
			await browser.waitUntil(async () => (await palco.getAttribute('data-passato')) === null, {
				timeout: 15_000,
				timeoutMsg: 'Esc non è tornato ad adesso'
			});

			// di nuovo a prima, poi un messaggio: la Claude vera riceve la nota
			await (await tornaDella(2)).click();
			await (await nellaFinestra('Sì, torna alle…')).click();
			await browser.waitUntil(() => leggi(qui('index.html')) === '<h1>Bici</h1>\n', {
				timeout: 15_000,
				timeoutMsg: 'il secondo ritorno non ha rimesso index.html'
			});
			await invia('hi');
			await aspettaFine(3, 'ok');
			const corpi = readdirSync(CORPI).map((f) => readFileSync(join(CORPI, f), 'utf8'));
			expect(corpi.some((c) => c.includes('[Note from Reasonance, not written by the user'))).toBe(
				true
			);

			// #381 — la storia della chat sull'app vera: dalla risposta, «Che cosa ha fatto» → «Tutte le azioni nella storia»
			const seconda = (await $$('#turni > li.turno[data-risposta]'))[1];
			const testata = await seconda.$('.turno__esito button[aria-controls]');
			if ((await testata.getAttribute('aria-expanded')) !== 'true') await testata.click();
			let tutte;
			await browser.waitUntil(
				async () => {
					for (const b of await seconda.$$('button'))
						if ((await testo(b)) === 'Tutte le azioni nella storia') tutte = b;
					return !!tutte;
				},
				{ timeout: 15_000, timeoutMsg: "«Tutte le azioni nella storia» non c'è" }
			);
			// il dettaglio si apre in --t-medio: si tocca quando ha finito di aprirsi
			await tutte.waitForClickable({ timeout: 5_000 });
			await browser.pause(500);
			await browser.saveScreenshot(resolve(FOTO, 'app-vera-prima-della-storia.png'));
			// da tastiera, come in giro-utente: il clic di WebKitWebDriver su questo comando a volte non arriva
			await browser.execute((b) => b.focus(), tutte);
			await browser.keys('Enter');
			const storia = await $('#palco .storia');
			await storia.waitForDisplayed({ timeout: 15_000 });
			// l'ora della storia è quella del computer, nel suo fuso
			const oraDi = (ms) =>
				new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
			const minuti = new Set();
			for (let t = inizio - 60_000; t <= Date.now() + 60_000; t += 30_000) minuti.add(oraDi(t));
			const ritorni = await storia.$$('[data-ritorno-di]');
			expect(ritorni.length).toBe(2);
			const ultimo = ritorni[1];
			const alle = await testo(await ultimo.$('time'));
			expect(minuti.has(alle)).toBe(true);
			expect(await testo(ultimo)).toContain('Sei tornato a prima di «PROVA-RIPRISTINO»');
			expect(await testo(ritorni[0])).not.toContain('Annulla il ritorno');
			// l'avviso se ne va; «Annulla il ritorno» resta nella storia, e annulla sui file veri
			await browser.waitUntil(async () => (await $$('.avviso')).length === 0, {
				timeout: 20_000,
				timeoutMsg: "l'avviso non se ne va"
			});
			await new Promise((ok) => setTimeout(ok, 700)); // la foto a movimento finito
			await browser.saveScreenshot(resolve(FOTO, 'app-vera-storia.png'));
			for (const b of await ultimo.$$('button'))
				if ((await testo(b)) === 'Annulla il ritorno') await b.click();
			// #392: dopo il ritorno è arrivata una risposta che non ha cambiato file (la nota non è una richiesta): i file che tornerebbero sono tutti e soli
			// quelli del ritorno, e «Annulla il ritorno» agisce subito, senza finestra al centro e senza domanda nella riga
			await browser.waitUntil(() => leggi(qui('index.html')) === '<h1>ROVINATA</h1>\n', {
				timeout: 15_000,
				timeoutMsg: "l'annullamento dalla storia non ha rimesso index.html, senza domanda"
			});
			expect(await $$('dialog[open]')).toHaveLength(0);
			expect(await $$('.evento-riga__conferma')).toHaveLength(0);
			expect(existsSync(qui('vecchio.txt'))).toBe(false);
			expect(leggi(qui('nuovo.txt'))).toBe('nuovo\n');
			await browser.waitUntil(
				async () => (await testo(storia)).includes(`Ritorno delle ${alle} annullato`),
				{
					timeout: 15_000,
					timeoutMsg: "la storia non dice dell'annullamento"
				}
			);
			await new Promise((ok) => setTimeout(ok, 700));
			await browser.saveScreenshot(resolve(FOTO, 'app-vera-storia-annullato.png'));
			// e la Claude vera, al messaggio dopo, sa dell'annullamento
			await invia('hi');
			await aspettaFine(4, 'ok');
			const dopo = readdirSync(CORPI).map((f) => readFileSync(join(CORPI, f), 'utf8'));
			expect(dopo.some((c) => c.includes('the user undid the earlier restore'))).toBe(true);
		});

		// #392 (`percorso-v1.8.17`): dopo il ritorno nella cartella compare un file che il ritorno non aveva toccato (`nota.txt`, aggiunto a mano); annullare il
		// ritorno lo butterebbe via, e il comando lo dice prima, dentro la sua riga (non in una finestra al centro): quale ritorno e che cosa tornerebbe.
		// «Lascia così» ha il fuoco e non cambia niente; «Annulla il ritorno» rimette i file.
		it('dopo il ritorno è comparso altro lavoro: «Annulla il ritorno» lo chiede nella sua riga, non al centro (#392)', async function () {
			this.timeout(300_000);
			await azzeraChat();
			await campo();
			await conClaude();
			await invia('hi');
			await aspettaFine(1, 'ok');
			const progetto = (await chatInArchivio())[0].projectDir;
			expect(progetto).toBeTruthy();
			const qui = (rel) => join(progetto, rel);
			writeFileSync(qui('index.html'), '<h1>Bici</h1>\n');
			writeFileSync(qui('vecchio.txt'), 'da tenere\n');
			writeFileSync(qui('package.json'), '{}\n');
			await invia('PROVA-RIPRISTINO');
			await aspettaFine(2, 'ok');
			expect(leggi(qui('index.html'))).toBe('<h1>ROVINATA</h1>\n');
			expect(existsSync(qui('vecchio.txt'))).toBe(false);

			// si torna a prima; poi arriva altro lavoro: la Claude vera scrive nota.txt, che il ritorno non conosceva
			await (await tornaDella(2)).click();
			await (await nellaFinestra('Sì, torna alle…')).click();
			await rigaRitorno("Sei tornato a com'era alle");
			expect(leggi(qui('index.html'))).toBe('<h1>Bici</h1>\n');
			// dopo il ritorno la persona aggiunge da sé un file che il ritorno non conosceva (il finto modello fa un solo giro di azioni per conversazione:
			// un secondo turno di lavoro dell'AI non c'è; il piano guarda il disco, e un file toccato a mano conta come lavoro da non buttare via)
			writeFileSync(qui('nota.txt'), 'una nota mia\n');

			// «Annulla il ritorno»: la domanda sta nella riga, senza finestra, con ciò che tornerebbe; il fuoco è su «Lascia così»
			const riga = await rigaRitorno("Sei tornato a com'era alle");
			await (await comandoDellaRiga(riga)).click();
			const domanda = await riga.$('.evento-riga__conferma');
			await domanda.waitForDisplayed({ timeout: 15_000 });
			expect(await $$('dialog[open]')).toHaveLength(0);
			const detto = await testo(domanda);
			expect(detto).toMatch(/^Annullare il ritorno delle \d\d:\d\d\?/);
			expect(detto).toContain('nota.txt');
			expect(detto).toContain('index.html');
			// niente è arrivato dopo il ritorno se non un file messo a mano: la domanda non parla di risposte
			expect(detto).toContain('Subito dopo potrai annullare.');
			expect(detto).not.toContain('risposta arrivata dopo il ritorno');
			// il comando della riga non c'è due volte: nella riga resta quello della domanda
			let comandi = 0;
			for (const b of await riga.$$('button'))
				if ((await testo(b)) === 'Annulla il ritorno') comandi++;
			expect(comandi).toBe(1);
			await browser.waitUntil(
				async () =>
					(await browser.execute(() => document.activeElement?.textContent?.trim() ?? '')) ===
					'Lascia così',
				{ timeout: 10_000, timeoutMsg: 'il fuoco non è su «Lascia così»' }
			);
			await new Promise((ok) => setTimeout(ok, 700)); // la foto a movimento finito
			await browser.saveScreenshot(resolve(FOTO, 'app-vera-domanda-nella-riga.png'));

			// «Lascia così»: la domanda si chiude, il comando torna e ha il fuoco, niente è cambiato
			await (await nellaDomanda(riga, 'Lascia così')).click();
			await browser.waitUntil(async () => !(await riga.$('.evento-riga__conferma').isExisting()), {
				timeout: 15_000,
				timeoutMsg: 'la domanda non si chiude'
			});
			await browser.waitUntil(
				async () =>
					(await browser.execute(() => document.activeElement?.textContent?.trim() ?? '')) ===
					'Annulla il ritorno',
				{ timeout: 10_000, timeoutMsg: 'il fuoco non torna al comando della riga' }
			);
			expect(leggi(qui('nota.txt'))).toBe('una nota mia\n');
			expect(leggi(qui('index.html'))).toBe('<h1>Bici</h1>\n');

			// di nuovo, e si conferma: i file tornano come subito prima del ritorno (anche nota.txt, che non c'era, se ne va)
			await (await comandoDellaRiga(riga)).click();
			await (await nellaDomanda(riga, 'Annulla il ritorno')).click();
			await rigaRitorno('Ritorno annullato alle').catch(async (e) => {
				const righe = [];
				for (const r of await $$('#turni li.evento-riga')) righe.push(await testo(r));
				throw new Error(`${e.message}; le righe dicono: ${righe.join(' | ')}`);
			});
			await browser.waitUntil(() => leggi(qui('index.html')) === '<h1>ROVINATA</h1>\n', {
				timeout: 15_000,
				timeoutMsg: "l'annullamento non ha rimesso index.html"
			});
			expect(existsSync(qui('vecchio.txt'))).toBe(false);
			expect(existsSync(qui('nota.txt'))).toBe(false);
			await new Promise((ok) => setTimeout(ok, 700));
			await browser.saveScreenshot(resolve(FOTO, 'app-vera-domanda-annullato.png'));
		});
	}
);
