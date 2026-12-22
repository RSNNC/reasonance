import { $, $$, browser, expect } from '@wdio/globals';
import { execFileSync, spawnSync } from 'node:child_process';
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
import { azzeraChat, campo, confermaCartella, perTesto, aspettaAi, log } from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';

// #356 — la domanda dell'agente sull'app VERA, con le CLI vere contro il finto modello (`finto-modello.mjs`, che registra le
// richieste), con chiavi finte nella casa di prova: niente account, niente messaggi spesi, mai REASONANCE_E2E_AGENT.
//
// Che cosa si prova, per ogni CLI che c'è sul PATH:
// - il testo di Reasonance che dice al modello come si chiede (la domanda come ultimo paragrafo, il turno finisce) arriva nel
//   posto di sistema di quella CLI;
// - «PROVA-DOMANDA»: il modello fa una domanda a parole e la chat dice «<AI> ti chiede: …», col punto della linea che aspetta
//   e il campo «Rispondi a …»; senza una risposta nessuna richiesta nuova parte (nessuna decisione presa da solo, nessun
//   limite di tempo); la risposta della persona arriva al modello com'è, come un messaggio qualunque;
// - Claude: lo strumento delle domande non è fra gli strumenti offerti (e la CLI lo dice da sé: «disabled for this session»);
//   se il modello lo chiama lo stesso (PROVA-DOMANDA-FORZATA) l'app lo ferma lì: la domanda si vede, il «PROCEDO-DA-SOLO» no;
// - Codex: il canarino. `request_user_input` è offerto, e se il modello lo chiama Codex risponde «unavailable in Default mode»
//   senza una riga nel flusso: per Codex non c'è un evento da leggere, ci sono solo le istruzioni di Reasonance.
// Con un demone di notifiche vero (`notifiche-vere.sh`, REASONANCE_E2E_NOTIFICHE=1): a finestra dietro il sistema dice
// «… ti chiede una cosa», e non le parole dell'AI.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) REASONANCE_E2E_ISTRUZIONI=1 pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/specs/domande.e2e.js
//   REASONANCE_E2E_SPECS="domande" apps/desktop/e2e-tauri/notifiche-vere.sh   (anche la notifica vera)

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;
const conDunst = attiva && process.env.REASONANCE_E2E_NOTIFICHE === '1';
const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/domande');
const MARCA = '# Working inside Reasonance';
const DOMANDA =
	'Il modulo in inglese lo metto nella stessa pagina, sotto quello in italiano, o in una pagina a parte?';

const BINARIO = { claude: 'claude', codex: 'codex', qwen: 'qwen', opencode: 'opencode' };
const sulPath = (cli) => spawnSync('which', [BINARIO[cli]], { stdio: 'ignore' }).status === 0;
const NOME = { claude: 'Claude', codex: 'Codex', qwen: 'Qwen', opencode: 'opencode' };

/** Il testo di sistema di una richiesta, dove la CLI lo mette (come in `istruzioni.e2e.js`). */
const SISTEMA = {
	claude: (b) => JSON.stringify(b.system ?? ''),
	codex: (b) => JSON.stringify((b.input ?? []).filter((m) => m.role === 'developer')),
	qwen: (b) => JSON.stringify((b.messages ?? []).filter((m) => m.role === 'system')),
	opencode: (b) => JSON.stringify((b.messages ?? []).filter((m) => m.role === 'system'))
};
/** I nomi degli strumenti che la richiesta offre al modello. */
const strumenti = (b) =>
	(b.tools ?? []).map((t) => t.name ?? t.function?.name).filter((n) => typeof n === 'string');
/** L'ultimo messaggio della persona nella richiesta, dove la CLI lo mette (con una domanda interrotta di Claude sta nello
 *  stesso messaggio del risultato dello strumento e di «[Request interrupted by user]»). */
const ultimoUtente = (b) => {
	const voci = b.messages ?? b.input ?? [];
	const m = [...voci].reverse().find((x) => x.role === 'user');
	return JSON.stringify(m?.content ?? '');
};

const corpi = (dir) =>
	existsSync(dir)
		? readdirSync(dir)
				.filter((f) => f.endsWith('.json'))
				.sort()
		: [];
const leggi = (dir, f) => JSON.parse(readFileSync(join(dir, f), 'utf8') || '{}');
const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
const foto = (nome) => {
	mkdirSync(FOTO, { recursive: true });
	return browser.saveScreenshot(join(FOTO, `${nome}.png`));
};

/** Una chat nuova con quell'AI, dal menu della frase della home (come in `istruzioni.e2e.js`). */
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
	await (await perTesto('#menu-ai .menu__voce b', NOME[cli], { timeout: 30_000 })).click();
	await aspettaAi(NOME[cli], {
		timeout: 10_000,
		timeoutMsg: `la chat nuova non è con ${NOME[cli]} (la chiave finta è arrivata?)`
	});
}

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
}

/** Aspetta la fine del turno (la conversazione non è più occupata) e una carta di domanda, se `conCarta`. */
async function aspettaFine({ conCarta = false } = {}) {
	await browser.waitUntil(
		async () => {
			if ((await $$('#turni .errore-scheda')).length > 0)
				throw new Error(`l'agente si è fermato: ${await testo(await $('#turni .errore-scheda'))}`);
			return (
				(await log().getAttribute('aria-busy')) === 'false' &&
				(await $$('#turni > li.turno[data-risposta]')).length >= 1 &&
				(!conCarta || (await $$('#turni .turno__chiede')).length === 1)
			);
		},
		{ timeout: 120_000, interval: 500, timeoutMsg: 'il turno non è finito come doveva' }
	);
}

// un solo finto modello per tutto il file (le due parti lo usano: un secondo, sulla stessa porta, non partirebbe). `avviaFinto`
// aspetta la porta libera, e se è occupata da un altro programma lo dice invece di parlare con lui (#380)
const dir = mkdtempSync(join(tmpdir(), 'reasonance-corpi-domande-'));
let finto;
before(async () => {
	if (!attiva) return;
	finto = await avviaFinto('modello', { corpi: dir });
});
after(() => finto?.ferma());

(attiva ? describe : describe.skip)(
	'La domanda dell’agente (#356) — app vera, CLI vere, finto modello',
	() => {
		for (const cli of Object.keys(NOME)) {
			(sulPath(cli) ? it : it.skip)(
				`${NOME[cli]}: il modello chiede a parole, la chat dice «ti chiede», e senza una risposta non va avanti`,
				async function () {
					this.timeout(300_000);
					await chatCon(cli);
					const prima = new Set(corpi(dir));
					await invia('PROVA-DOMANDA');
					await aspettaFine({ conCarta: true });

					// la carta: le parole di chi chiede, la domanda, e che aspetta; niente pulsanti dentro
					const carta = await $('#turni .turno__chiede');
					const parole = await testo(carta);
					expect(parole).toContain(`${NOME[cli]} ti chiede: ${DOMANDA}`);
					expect(parole).toContain(`Rispondi qui sotto: ${NOME[cli]} aspetta.`);
					expect((await carta.$$('button, a')).length).toBe(0);
					// il punto della linea aspetta, e il campo è «Rispondi a …»
					const punto = await $('.segno[data-aspetta]');
					expect(await punto.getAttribute('aria-label')).toMatch(/aspetta la tua risposta/);
					expect(await (await $('form.campo textarea')).getAttribute('placeholder')).toBe(
						`Rispondi a ${NOME[cli]}`
					);
					await foto(`10-${cli}-la-domanda`);

					// il testo di Reasonance, nel posto di sistema, dice come si chiede
					const nuovi = corpi(dir).filter((f) => !prima.has(f));
					const principale = nuovi
						.map((f) => leggi(dir, f))
						.find((b) => SISTEMA[cli](b).includes(MARCA));
					expect(principale).toBeTruthy(); // nessuna richiesta porta le istruzioni di Reasonance
					expect(SISTEMA[cli](principale)).toContain('last paragraph of your reply');
					expect(SISTEMA[cli](principale)).toContain('no dialogs, buttons or option pickers');

					// nessuna risposta, nessun avanzamento: le richieste al modello non aumentano, né adesso né dopo un po'
					const fermi = corpi(dir).length;
					await pausa(8_000);
					expect(corpi(dir).length).toBe(fermi);
					expect((await $$('#turni .turno__chiede')).length).toBe(1);
					expect(await log().getAttribute('aria-busy')).toBe('false');

					// la risposta della persona arriva com'è, come un messaggio qualunque, e il modello la riceve
					const c = await campo();
					await c.setValue('Nella stessa pagina');
					await (await $('button[aria-label="Invia"]')).click();
					await browser.waitUntil(
						async () =>
							(await testo(await $('#turni'))).includes('Ricevuto: Nella stessa pagina') &&
							(await log().getAttribute('aria-busy')) === 'false',
						{
							timeout: 120_000,
							interval: 500,
							timeoutMsg: `${NOME[cli]} non ha ricevuto la risposta`
						}
					);
					const richieste = corpi(dir).map((f) => leggi(dir, f));
					const conLaRisposta = richieste.filter((b) =>
						ultimoUtente(b).includes('Nella stessa pagina')
					);
					expect(conLaRisposta.length).toBeGreaterThan(0);
					// la domanda è risposta: la carta resta (decisione dell'08/12/2026, giudizio b8) ma senza la riga che aspetta, l'esito
					// dice «Ti ha chiesto», e il punto di prima è un punto qualunque
					await browser.waitUntil(
						async () =>
							!(await testo(await $('#turni .turno__chiede'))).includes('Rispondi qui sotto'),
						{ timeout: 10_000, timeoutMsg: 'la domanda risposta è rimasta in sospeso' }
					);
					expect((await $$('#turni .turno__chiede')).length).toBe(1);
					expect(await testo(await $('#turni .turno__chiede'))).toContain(
						`${NOME[cli]} ti chiede: ${DOMANDA}`
					);
					// l'esito del turno della domanda, il primo (dopo la risposta ce n'è un secondo: `$` da solo ne vuole uno)
					expect(await testo((await $$('#turni > li.turno .turno__esito'))[0])).toContain(
						'Ti ha chiesto'
					);
					expect((await $$('.segno[data-aspetta]')).length).toBe(0);
					await foto(`11-${cli}-dopo-la-risposta`);
				}
			);
		}

		(sulPath('claude') ? it : it.skip)(
			'Claude: lo strumento delle domande non è offerto al modello, e se lo chiama lo stesso l’app lo ferma lì',
			async function () {
				this.timeout(300_000);
				await chatCon('claude');
				let prima = new Set(corpi(dir));
				await invia('PROVA-DOMANDA-STRUMENTO');
				await browser.waitUntil(
					async () =>
						(await testo(await $('#turni'))).includes('SENZA-STRUMENTO-DI-DOMANDA') &&
						(await log().getAttribute('aria-busy')) === 'false',
					{ timeout: 120_000, interval: 500, timeoutMsg: 'Claude non ha risposto' }
				);
				// i flag della ricetta: lo strumento non c'è fra quelli del modello
				const principali = corpi(dir)
					.filter((f) => !prima.has(f))
					.map((f) => leggi(dir, f))
					.filter((b) => strumenti(b).length > 0);
				expect(principali.length).toBeGreaterThan(0);
				for (const b of principali) expect(strumenti(b)).not.toContain('AskUserQuestion');

				// il modello lo chiama lo stesso: la CLI lo rifiuta («No such tool available») e il modello andrebbe avanti da solo
				await chatCon('claude');
				prima = new Set(corpi(dir));
				await invia('PROVA-DOMANDA-FORZATA: aggiungi il modulo in inglese');
				await aspettaFine({ conCarta: true });
				const carta = await $('#turni .turno__chiede');
				expect(await testo(carta)).toContain(`Claude ti chiede: ${DOMANDA}`);
				expect(await testo(carta)).toContain('Nella stessa pagina · In una pagina a parte');
				await pausa(3_000);
				const tutto = await testo(await $('#turni'));
				expect(tutto).not.toContain('PROCEDO-DA-SOLO');
				expect(tutto).not.toContain('No such tool available');
				expect(tutto).not.toContain('Fermato');
				expect((await $$('#turni .errore-scheda')).length).toBe(0);
				await foto('12-claude-con-lo-strumento');
				// la sessione è viva: la risposta della persona riparte da lì
				const c = await campo();
				await c.setValue('In una pagina a parte');
				await (await $('button[aria-label="Invia"]')).click();
				await browser.waitUntil(
					async () =>
						!(await testo(await $('#turni .turno__chiede'))).includes('Rispondi qui sotto') &&
						(await log().getAttribute('aria-busy')) === 'false' &&
						(await $$('#turni > li.turno[data-risposta]')).length >= 2,
					{ timeout: 120_000, interval: 500, timeoutMsg: 'Claude non ha ripreso dopo la risposta' }
				);
				const conLaRisposta = corpi(dir)
					.filter((f) => !prima.has(f))
					.map((f) => leggi(dir, f))
					.filter((b) => ultimoUtente(b).includes('In una pagina a parte'));
				expect(conLaRisposta.length).toBeGreaterThan(0);
			}
		);

		(sulPath('codex') ? it : it.skip)(
			'Codex (canarino): dalla 0.179 request_user_input non è offerto, e la domanda arriva a parole',
			async function () {
				// Fino alla 0.173 Codex offriva `request_user_input` e lo rifiutava da sé («unavailable in Default mode»). La 0.179 non lo
				// offre più, né con `exec` né con l'app-server (#421, provato il 22/12/2026 col finto modello): il canarino guarda che
				// resti così. Se torna offerto, con l'app-server la richiesta del server la risolve il nucleo senza rispondere al posto
				// della persona (`codex_app_server::risposta_alla_richiesta`), e questa prova va ripensata.
				this.timeout(300_000);
				await chatCon('codex');
				const prima = new Set(corpi(dir));
				await invia('PROVA-DOMANDA-STRUMENTO');
				await browser.waitUntil(
					async () =>
						(await testo(await $('#turni'))).includes('SENZA-STRUMENTO-DI-DOMANDA') &&
						(await log().getAttribute('aria-busy')) === 'false',
					{ timeout: 120_000, interval: 500, timeoutMsg: 'Codex non ha risposto' }
				);
				const nuovi = corpi(dir)
					.filter((f) => !prima.has(f))
					.map((f) => leggi(dir, f));
				expect(nuovi.length).toBeGreaterThan(0);
				expect(nuovi.some((b) => strumenti(b).includes('request_user_input'))).toBe(false);
				expect((await $$('#turni .turno__chiede')).length).toBe(0);
				expect(await testo(await $('#turni'))).not.toContain('PROCEDO-DA-SOLO');
			}
		);
	}
);

// Con un demone di notifiche vero: a finestra dietro, il sistema dice che l'AI chiede una cosa, senza le sue parole.
const out = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const LOG = process.env.NOTIFICHE_LOG;
const registrate = () =>
	!LOG || !existsSync(LOG)
		? []
		: readFileSync(LOG, 'utf8')
				.split('\n')
				.filter(Boolean)
				.map((riga) => {
					const [titolo, corpo = ''] = riga.split('\t');
					return { titolo, testo: corpo };
				});
const finestraApp = () =>
	out('xdotool', 'search', '--onlyvisible', '--class', 'reasonance').split('\n')[0];
const altroProgramma = () =>
	out('xdotool', 'search', '--name', 'Un altro programma').split('\n')[0];

(conDunst && sulPath('claude') ? describe : describe.skip)(
	'La domanda dell’agente (#356) — la notifica vera, con dunst',
	() => {
		// il demone e il suo registro sono di tutte le prove dello stesso giro (`notifiche.e2e.js` parte da un demone pulito): quel che
		// questa ha mostrato non resta
		after(() => {
			try {
				out('dunstctl', 'close-all');
				out('dunstctl', 'history-clear');
			} catch {
				/* il demone non c'è più */
			}
			if (LOG && existsSync(LOG)) writeFileSync(LOG, '');
		});

		it('a finestra dietro il sistema dice «Claude ti chiede una cosa», e non le parole dell’AI', async function () {
			this.timeout(300_000);
			await chatCon('claude');
			const prima = registrate().length;
			out('xdotool', 'windowfocus', altroProgramma());
			await pausa(700);
			await invia('PROVA-DOMANDA');
			await aspettaFine({ conCarta: true });
			await browser.waitUntil(() => registrate().length > prima, {
				timeout: 15_000,
				timeoutMsg: 'il sistema non ha mostrato la notifica della domanda'
			});
			const nuove = registrate().slice(prima);
			expect(nuove).toHaveLength(1);
			expect(nuove[0].titolo).toMatch(/^Claude ti chiede una cosa/);
			expect(nuove[0].testo).toBe('Rispondi dalla chat: Claude aspetta.');
			expect(JSON.stringify(nuove)).not.toMatch(/modulo|stessa pagina/);
			mkdirSync(FOTO, { recursive: true });
			execFileSync('import', ['-window', 'root', join(FOTO, '20-notifica-della-domanda.png')]);
			out('xdotool', 'windowfocus', finestraApp());
			await pausa(500);
		});
	}
);
