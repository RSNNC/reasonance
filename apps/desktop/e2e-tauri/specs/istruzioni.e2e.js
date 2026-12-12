import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
	azzeraChat,
	campo,
	chatInArchivio,
	confermaCartella,
	itConCli,
	perTesto,
	aspettaAi
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';
import { STRUMENTI } from '../strumenti-offerti.mjs';

// #261 e #262 — le istruzioni di Reasonance e gli strumenti dell'anteprima arrivano DAVVERO al modello, da ogni CLI,
// sull'app vera. Ogni CLI parla con un finto server che registra le richieste (`finto-modello.mjs`; Antigravity col
// finto Gemini), con chiavi finte nella casa di prova (`wdio.conf.js`): niente account, niente messaggi spesi.
//
// Per ciascuna si apre una chat, si scrive «hi», e si legge nella richiesta arrivata al «modello»:
// - il testo di Reasonance nel posto di sistema di quella CLI (la porta della sua ricetta), con la cartella del progetto;
// - gli strumenti dell'anteprima, offerti davvero (fuori dal testo, che li nomina anche lui; dove ciascuna CLI li mette sta
//   in `strumenti-offerti.mjs`, provato da solo con le richieste vere: `tools/strumenti-offerti.test.mjs`), e il testo che li spiega;
// - le istruzioni del server MCP, dove la CLI le passa al modello (tutte tranne Antigravity, che non lo fa).
// Antigravity: la cartella-plugin nel progetto c'è durante il turno e sparisce alla fine.
//
// Per Qwen e Antigravity (#262, le ultime arrivate) si prova anche l'USO: con la frase-spia PROVA-STRUMENTO il finto
// modello chiama `browser_snapshot`; la chiamata deve arrivare al server MCP vero di Reasonance, senza che la CLI chieda
// il permesso, e la sua risposta (l'anteprima qui è chiusa, e lo dice) deve tornare al modello.
//
// Qoder non si può deviare su un finto server: le sue istruzioni e i suoi strumenti li provano solo gli argomenti.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/specs/istruzioni.e2e.js

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;
const MARCA = '# Working inside Reasonance';
const DEL_SERVER = "This server is Reasonance's handle on the live preview.";
/** La riga del testo che nomina la cartella del progetto (in JSON: le barre e le virgolette sono escapate). */
const CARTELLA_NEL_TESTO = /user's project: `([^`]+)`/;

const BINARIO = {
	claude: 'claude',
	codex: 'codex',
	qwen: 'qwen',
	opencode: 'opencode',
	antigravity: 'agy'
};

/** Il testo di sistema di una richiesta, dove la CLI lo mette. */
const SISTEMA = {
	// Messages API: `system` è una stringa o un elenco di blocchi
	claude: (b) => JSON.stringify(b.system ?? ''),
	// Responses API: i messaggi `developer` dentro `input` (la porta `developer_instructions`)
	codex: (b) => JSON.stringify((b.input ?? []).filter((m) => m.role === 'developer')),
	// Chat Completions: i messaggi `system`
	qwen: (b) => JSON.stringify((b.messages ?? []).filter((m) => m.role === 'system')),
	opencode: (b) => JSON.stringify((b.messages ?? []).filter((m) => m.role === 'system')),
	// Gemini
	antigravity: (b) => JSON.stringify(b.systemInstruction ?? '')
};

/** Le CLI che passano al modello le istruzioni del server MCP. */
const LEGGONO_IL_SERVER = new Set(['claude', 'codex', 'opencode', 'qwen']);

/** Il nome nel menu «Chi lavora con te», e il testo che la risposta finta contiene. */
const AI = {
	claude: { nome: 'Claude', risposta: 'ok' },
	codex: { nome: 'Codex', risposta: 'ok' },
	qwen: { nome: 'Qwen', risposta: 'ok' },
	opencode: { nome: 'opencode', risposta: 'ok' },
	antigravity: { nome: 'Antigravity', risposta: 'I listed the folder' }
};

/** La risposta dello strumento tornata al modello, nella richiesta dopo la chiamata. */
const RISULTATO = {
	qwen: (b) => JSON.stringify((b.messages ?? []).filter((m) => m.role === 'tool')),
	antigravity: (b) =>
		JSON.stringify(
			(b.contents ?? []).flatMap((c) => c.parts ?? []).filter((p) => p.functionResponse)
		)
};
const RISPOSTA_DOPO_LO_STRUMENTO = { qwen: 'ok', antigravity: 'The preview tool answered.' };

const corpi = (dir) =>
	existsSync(dir)
		? readdirSync(dir)
				.filter((f) => f.endsWith('.json'))
				.sort()
		: [];
const leggi = (dir, f) => JSON.parse(readFileSync(join(dir, f), 'utf8') || '{}');

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

/** Una chat nuova con quell'AI, dal menu della frase della home. */
async function chatCon(cli) {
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
	await (await perTesto('#menu-ai .menu__voce b', AI[cli].nome, { timeout: 30_000 })).click();
	await aspettaAi(AI[cli].nome, {
		timeout: 10_000,
		timeoutMsg: `la chat nuova non è con ${AI[cli].nome} (la chiave finta è arrivata?)`
	});
}

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
}

/** Aspetta la fine della prima risposta, che deve contenere `atteso`; un errore dell'agente ferma subito. */
async function aspettaRisposta(cli, atteso) {
	await browser.waitUntil(
		async () => {
			if ((await $$('#turni .errore-scheda')).length > 0)
				throw new Error(`l'agente si è fermato: ${await testo(await $('#turni .errore-scheda'))}`);
			// tutta la risposta: con gli strumenti in mezzo il testo sta in più pezzi
			const risposte = await $$('#turni > li.turno[data-risposta]');
			return (
				risposte.length >= 1 &&
				(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'false' &&
				(await testo(risposte[0])).includes(atteso)
			);
		},
		{ timeout: 120_000, interval: 500, timeoutMsg: `${AI[cli].nome} non ha risposto «${atteso}»` }
	);
}

(attiva ? describe : describe.skip)(
	'Le istruzioni e gli strumenti di Reasonance arrivano al modello (#261, #262)',
	() => {
		const dirModello = mkdtempSync(join(tmpdir(), 'reasonance-corpi-'));
		const dirGemini = mkdtempSync(join(tmpdir(), 'reasonance-corpi-gemini-'));
		const dirDi = (cli) => (cli === 'antigravity' ? dirGemini : dirModello);
		const finti = [];
		before(async () => {
			finti.push(await avviaFinto('modello', { corpi: dirModello }));
			finti.push(await avviaFinto('gemini', { corpi: dirGemini }));
		});
		after(() => Promise.all(finti.map((f) => f.ferma())));

		for (const cli of Object.keys(AI)) {
			itConCli(
				BINARIO[cli],
				`${AI[cli].nome}: il testo dalla sua porta, con la cartella e gli strumenti dell'anteprima`,
				async function () {
					// un turno vero della CLI, con l'avvio e il controllo dell'accesso
					this.timeout(300_000);
					const dir = dirDi(cli);
					await chatCon(cli);
					const prima = new Set(corpi(dir));
					await invia('hi');

					// Antigravity: durante il turno la cartella-plugin c'è, con le regole e il server. La cartella del
					// progetto la dice la prima richiesta arrivata al finto Gemini, mentre il turno è ancora in corso.
					let progetto;
					if (cli === 'antigravity') {
						await browser.waitUntil(
							() => {
								for (const f of corpi(dir).filter((x) => !prima.has(x))) {
									const m = CARTELLA_NEL_TESTO.exec(readFileSync(join(dir, f), 'utf8'));
									if (m) progetto = JSON.parse(`"${m[1]}"`);
								}
								return !!progetto;
							},
							{
								timeout: 60_000,
								timeoutMsg: 'nessuna richiesta di Antigravity con la cartella del progetto'
							}
						);
						const plugin = join(progetto, '.agents/plugins/reasonance');
						expect(existsSync(join(plugin, 'rules/AGENTS.md'))).toBe(true);
						expect(existsSync(join(plugin, 'mcp_config.json'))).toBe(true);
					}

					await aspettaRisposta(cli, AI[cli].risposta);
					const salvata = (await chatInArchivio())[0].projectDir;
					expect(salvata).toBeTruthy();
					if (progetto) expect(progetto).toBe(salvata);
					progetto = salvata;

					// la richiesta principale: quella che porta il testo di Reasonance nel posto di sistema
					const nuovi = corpi(dir)
						.filter((f) => !prima.has(f))
						.map((f) => leggi(dir, f));
					expect(nuovi.length).toBeGreaterThan(0);
					const principale = nuovi.find((b) => SISTEMA[cli](b).includes(MARCA));
					if (!principale)
						throw new Error(
							`nessuna richiesta di ${AI[cli].nome} porta le istruzioni nel posto di sistema (${nuovi.length} richieste)`
						);
					const sistema = SISTEMA[cli](principale);
					expect(sistema).toContain(JSON.stringify(progetto).slice(1, -1));
					// il testo spiega gli strumenti, e gli strumenti ci sono davvero
					expect(sistema).toContain('browser_snapshot');
					expect(sistema).not.toContain('no tools');
					if (!STRUMENTI[cli](principale))
						throw new Error(`a ${AI[cli].nome} gli strumenti dell'anteprima non sono offerti`);
					if (LEGGONO_IL_SERVER.has(cli)) expect(JSON.stringify(principale)).toContain(DEL_SERVER);

					if (cli === 'antigravity')
						await browser.waitUntil(() => !existsSync(join(progetto, '.agents')), {
							timeout: 15_000,
							timeoutMsg:
								'finito il turno, la cartella-plugin di Antigravity è rimasta nel progetto'
						});
				}
			);
		}

		for (const cli of ['qwen', 'antigravity']) {
			itConCli(
				BINARIO[cli],
				`${AI[cli].nome}: usa lo strumento dell'anteprima, senza chiedere il permesso, e ne riceve la risposta`,
				async function () {
					this.timeout(300_000);
					const dir = dirDi(cli);
					await chatCon(cli);
					const prima = new Set(corpi(dir));
					const t0 = Date.now();
					await invia('PROVA-STRUMENTO');
					await aspettaRisposta(cli, RISPOSTA_DOPO_LO_STRUMENTO[cli]);
					// la risposta dello strumento è del server MCP vero di Reasonance: l'anteprima qui non è aperta, e lo dice
					// SUBITO. Prima chi rispondeva viveva nel pannello Anteprima: a pannello chiuso il modello aspettava i 20
					// secondi del lato Rust e riceveva «did not answer in time» (06/11/2026, la controprova di questa riga)
					const dopo = corpi(dir)
						.filter((f) => !prima.has(f))
						.map((f) => RISULTATO[cli](leggi(dir, f)))
						.find((r) => r !== '[]');
					if (!dopo) throw new Error(`a ${AI[cli].nome} non è tornata la risposta dello strumento`);
					expect(dopo).toContain('no live preview is open');
					expect(Date.now() - t0).toBeLessThan(20_000);
					// #374: in chat la persona legge che l'AI ha guardato l'anteprima, non il nome dello strumento; il nome vero
					// sta in «Che cosa ha fatto», chiuso finché non lo si chiede (design system, D10: i dettagli a un clic)
					const messaggio = await $('#turni > li.turno[data-risposta]');
					const inVista = await browser.execute(() => {
						const t = document.querySelector('#turni > li.turno[data-risposta]').cloneNode(true);
						t.querySelector('.dettaglio')?.remove();
						return t.textContent.replace(/\s+/g, ' ');
					});
					expect(inVista).not.toMatch(/call_mcp_tool|mcp__|browser_snapshot/);
					await (await messaggio.$('.turno__esito button[aria-controls]')).click();
					expect(await testo(await messaggio.$('.dettaglio'))).toContain("Guardo l'anteprima");
				}
			);
		}

		// #377 — il ragionamento sta nell'Attività, non in chat. Con PROVA-RAGIONA il finto modello manda un ragionamento
		// con SPIA-PENSIERO nel formato della sua API; Antigravity non c'è perché nel suo flusso il testo non lo manda.
		for (const cli of ['claude', 'codex', 'qwen', 'opencode']) {
			itConCli(
				BINARIO[cli],
				`${AI[cli].nome}: il ragionamento arriva nell'Attività, non in chat`,
				async function () {
					this.timeout(300_000);
					await chatCon(cli);
					await invia('PROVA-RAGIONA');
					await aspettaRisposta(cli, 'ok');
					expect(await testo(await $('#turni > li.turno[data-risposta]'))).not.toContain(
						'SPIA-PENSIERO'
					);
					// la vista «La storia» del risultato, accanto alla conversazione
					const scheda = await $('//*[@role="tab"][normalize-space(.)="La storia"]');
					await scheda.waitForExist({ timeout: 10_000 });
					await scheda.click();
					await browser.waitUntil(
						// il ragionamento sta nei «Dettagli» delle azioni (percorso-v1.4, P10)
						async () => (await testo(await $('.storia'))).includes('SPIA-PENSIERO'),
						{
							timeout: 15_000,
							timeoutMsg: `nell'Attività di ${AI[cli].nome} non c'è il ragionamento`
						}
					);
					expect(await testo(await $('.storia'))).toContain('SPIA-PENSIERO');
				}
			);
		}
	}
);
