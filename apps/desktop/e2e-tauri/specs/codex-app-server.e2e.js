import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
	aspettaAi,
	azzeraChat,
	campo,
	chatInArchivio,
	confermaCartella,
	itConCli,
	nuovaChat,
	perTesto,
	processiAppServer
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';
import { STRUMENTI } from '../strumenti-offerti.mjs';

// #421 — Codex con `codex app-server` sull'app VERA, col finto modello nella casa di prova (niente account): UN processo per chat,
// acceso per tutta la chat. Due messaggi nella stessa chat vanno allo stesso processo (lo si conta: i processi `codex app-server` con
// la casa di prova); «Ferma» a metà ferma il turno e il processo resta, e il messaggio dopo va ancora a lui; chiusa l'app con la ×
// della barra il processo si spegne (`RunEvent::Exit`), e riaperta la chat continua nello stesso thread (`thread/resume`: la richiesta
// che arriva al «modello» porta le domande di prima).
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/specs/codex-app-server.e2e.js
// (dentro `senza-account.mjs`, nel gruppo del finto modello: `--solo codex-app-server`)

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const risposte = () => $$('#turni > li.turno[data-risposta]');
const occupata = async () =>
	(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'true';

const vivo = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

const appServer = () => processiAppServer();

/** Le richieste arrivate al finto modello dall'API Responses (Codex), in ordine. */
const richieste = (dir) =>
	existsSync(dir)
		? readdirSync(dir)
				.filter((f) => f.endsWith('.json') && f.includes('responses'))
				.sort()
				.map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8') || '{}'))
		: [];
/** Le domande della persona dentro una richiesta (i messaggi `user`, senza il contesto che Codex aggiunge). */
const domandeNella = (r) =>
	(r.input ?? [])
		.filter((m) => m.role === 'user')
		.flatMap((m) => (m.content ?? []).map((c) => c.text ?? ''))
		.filter((t) => !t.startsWith('<'));

async function chatConCodex() {
	await azzeraChat();
	await campo();
	await browser.waitUntil(
		async () =>
			!/^Controllo/.test(
				String(await $('form.campo .campo__nota').getProperty('textContent')).trim()
			),
		{ timeout: 60_000, timeoutMsg: "il controllo dell'AI della chat nuova non ha risposto" }
	);
	const pillola = (await $$('.conversazione__dove .testata__scelta'))[1];
	await pillola.waitForClickable({ timeout: 10_000 });
	await pillola.click();
	await (await perTesto('#menu-ai .menu__voce b', 'Codex', { timeout: 30_000 })).click();
	await aspettaAi('Codex', {
		timeout: 10_000,
		timeoutMsg: 'la chat nuova non è con Codex (la chiave finta è arrivata?)'
	});
}

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
}

/** Aspetta che la conversazione abbia `n` risposte e non lavori più; un errore dell'agente ferma subito. */
async function aspettaRisposte(n, atteso = 'ok') {
	await browser.waitUntil(
		async () => {
			if ((await $$('#turni .errore-scheda')).length > 0)
				throw new Error(`Codex si è fermato: ${await testo(await $('#turni .errore-scheda'))}`);
			const r = await risposte();
			return r.length >= n && !(await occupata()) && (await testo(r[n - 1])).includes(atteso);
		},
		{
			timeout: 120_000,
			interval: 500,
			timeoutMsg: `Codex non ha dato la risposta ${n} («${atteso}»)`
		}
	);
}

(attiva ? describe : describe.skip)(
	'Codex col processo della chat, `codex app-server` (#421)',
	() => {
		const dir = mkdtempSync(join(tmpdir(), 'reasonance-corpi-app-server-'));
		let finto;
		let pid;
		before(async () => {
			finto = await avviaFinto('modello', { corpi: dir });
		});
		after(() => finto?.ferma());

		itConCli(
			'codex',
			'due messaggi nella stessa chat: un solo processo `codex app-server`',
			async function () {
				this.timeout(300_000);
				expect(appServer()).toEqual([]);
				await chatConCodex();
				await invia('hi');
				await aspettaRisposte(1);
				const dopoIlPrimo = appServer();
				expect(dopoIlPrimo).toHaveLength(1);
				pid = dopoIlPrimo[0];

				await invia('PROVA-AZIONI scrivi una nota');
				await aspettaRisposte(2);
				expect(appServer()).toEqual([pid]);
				// lo stesso thread: la richiesta del secondo messaggio porta anche il primo
				const ultima = richieste(dir).at(-1);
				expect(domandeNella(ultima)).toEqual(['hi', 'PROVA-AZIONI scrivi una nota']);
				// le istruzioni di Reasonance e lo strumento dell'anteprima arrivano col thread (non più con `-c` di `exec`), e si guardano
				// nella richiesta del primo messaggio. «Automatico» passa il primo modello dell'elenco della CLI quando l'elenco è arrivato
				// (a macchina carica anche prima del primo messaggio): è un modello in «code mode», e lì Codex non mette lo strumento in
				// `tools` ma elenca il server nel blocco `<tools>`. `STRUMENTI.codex` guarda in tutti e due i posti (22/12/2026)
				const prima = richieste(dir).find((r) => domandeNella(r).includes('hi'));
				expect(JSON.stringify((prima.input ?? []).filter((m) => m.role === 'developer'))).toContain(
					'# Working inside Reasonance'
				);
				// il modello nel confronto: se manca, il rosso dice con quale forma della richiesta
				expect({ modello: prima.model, strumenti: STRUMENTI.codex(prima) }).toEqual({
					modello: prima.model,
					strumenti: true
				});
				// la nota l'ha scritta Codex, e «Che cosa ha fatto» lo dice come con `exec` (#374): il file e il comando
				const progetto = (await chatInArchivio())[0].projectDir;
				expect(readFileSync(join(progetto, 'nota.txt'), 'utf8')).toBe('hello\n');
				const r2 = (await risposte())[1];
				await (await r2.$('.turno__esito button[aria-controls]')).click();
				const dettaglio = await testo(await r2.$('.dettaglio'));
				expect(dettaglio).toMatch(/nota\.txt/);
				expect(dettaglio).toMatch(/Eseguo un comando/);
				expect(dettaglio).toMatch(/2 azioni, 1 file/);
			}
		);

		itConCli(
			'codex',
			'«Ferma» a metà: il turno si ferma, il processo resta, e il messaggio dopo va a lui',
			async function () {
				this.timeout(300_000);
				if (!pid) throw new Error('la prova di prima non ha lasciato una chat con Codex');
				const prima = richieste(dir).length;
				await invia('PROVA-LENTO 40 rifai la pagina');
				await browser.waitUntil(async () => richieste(dir).length > prima, {
					timeout: 30_000,
					timeoutMsg: 'la richiesta lenta non è arrivata al modello'
				});
				await browser.waitUntil(occupata, { timeout: 10_000, timeoutMsg: 'la chat non lavora' });
				const t0 = Date.now();
				await (await perTesto('#turni button', 'Ferma')).click();
				await browser.waitUntil(async () => !(await occupata()), {
					timeout: 15_000,
					timeoutMsg: '«Ferma» non ha fermato il turno in 15 s'
				});
				// fermato da `turn/interrupt`, non dalla fine della risposta lenta (40 s)
				expect(Date.now() - t0).toBeLessThan(15_000);
				expect(await testo((await risposte())[2])).toContain('Fermato');
				expect(appServer()).toEqual([pid]);

				await invia('ancora qui?');
				await aspettaRisposte(4);
				expect(appServer()).toEqual([pid]);
				expect(domandeNella(richieste(dir).at(-1))).toContain('ancora qui?');
			}
		);

		itConCli(
			'codex',
			'chiusa con la × il processo si spegne; riaperta, la chat continua nello stesso thread',
			async function () {
				this.timeout(300_000);
				if (!pid) throw new Error('la prova di prima non ha lasciato una chat con Codex');
				const thread = (await chatInArchivio())[0].sessionId;
				expect(thread).toBeTruthy();
				await (await $('.barra-titolo button[data-chiudi]')).click().catch(() => {});
				await browser
					.waitUntil(() => !vivo(pid) && appServer().length === 0, {
						timeout: 20_000,
						interval: 300
					})
					.catch(() => {
						throw new Error(`chiusa l'app, \`codex app-server\` è ancora acceso: ${appServer()}`);
					});
				await browser.reloadSession().catch(() => {});
				await campo();
				// la chat di prima torna aperta (#287), con le sue quattro risposte
				await browser.waitUntil(async () => (await risposte()).length === 4, {
					timeout: 20_000,
					timeoutMsg: 'riaperta l’app, la chat con Codex non è tornata'
				});
				await invia('e adesso?');
				await aspettaRisposte(5);
				const nuovi = appServer();
				expect(nuovi).toHaveLength(1);
				expect(nuovi[0]).not.toBe(pid);
				// lo stesso thread: la richiesta porta le domande di prima, e la chat ha lo stesso id
				expect(domandeNella(richieste(dir).at(-1))).toEqual(
					expect.arrayContaining(['hi', 'ancora qui?', 'e adesso?'])
				);
				expect((await chatInArchivio())[0].sessionId).toBe(thread);
				// lasciare la chat spegne il suo processo (#99, #308): «Nuova chat», come una persona
				await nuovaChat();
				await browser
					.waitUntil(() => appServer().length === 0, { timeout: 15_000, interval: 300 })
					.catch(() => {
						throw new Error(
							`lasciata la chat, \`codex app-server\` è ancora acceso: ${appServer()}`
						);
					});
			}
		);
	}
);
