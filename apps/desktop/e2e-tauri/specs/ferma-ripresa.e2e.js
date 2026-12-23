import { $, $$, browser, expect } from '@wdio/globals';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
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

// #442 — «Ferma» subito in una chat che esiste già, con una CLI che riparte a ogni messaggio (opencode, Antigravity): il
// messaggio dopo deve riprendere la conversazione, con la sua storia. Prima la CLI fermata prima del suo primo evento usciva
// senza ripetere l'id, la pagina segnava la conversazione «mai avviata» e il messaggio dopo ne apriva una nuova: l'AI
// ripartiva senza sapere niente di prima.
//
// Primo messaggio normale; il secondo fermato prima che la CLI scriva il suo primo evento; il terzo deve arrivare al modello
// con la domanda del primo nella richiesta, e la chat tiene lo stesso id di sessione. Come si arriva a «Ferma» in tempo:
// - opencode non scrive niente finché il modello non risponde: il secondo messaggio dice PROVA-LENTO e il finto modello
//   tarda, e «Ferma» arriva appena la sua richiesta è al modello;
// - Antigravity scrive l'id della conversazione appena parte, prima di chiamare il modello: lì «Ferma» deve arrivare prima
//   che parta. Il gruppo mette nel PATH un `agy` che, finché c'è il file REASONANCE_E2E_AGY_LENTO, tarda 20 s a passare
//   la mano all'agy vero (`senza-account.mjs`).
// Nel gruppo del finto modello e del finto Gemini.

const attiva =
	process.env.REASONANCE_E2E_ISTRUZIONI === '1' &&
	process.env.REASONANCE_E2E_ANTIGRAVITY === '1' &&
	!!process.env.REASONANCE_E2E_AGY_LENTO &&
	!!process.env.REASONANCE_E2E_HOME;
const AGY_LENTO = process.env.REASONANCE_E2E_AGY_LENTO;

const AI = {
	opencode: { nome: 'opencode', bin: 'opencode', finto: 'modello', lento: 'modello' },
	antigravity: { nome: 'Antigravity', bin: 'agy', finto: 'gemini', lento: 'avvio' }
};

const corpi = (dir) =>
	existsSync(dir)
		? readdirSync(dir)
				.filter((f) => f.endsWith('.json'))
				.sort()
				.map((f) => readFileSync(join(dir, f), 'utf8'))
		: [];

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

const occupata = async () =>
	(await $('ol[aria-label="La conversazione"]').getAttribute('aria-busy')) === 'true';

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
		timeoutMsg: `la chat nuova non è con ${AI[cli].nome}`
	});
}

async function invia(frase) {
	const c = await campo();
	await c.setValue(frase);
	await (await $('button[aria-label="Invia"]')).click();
	await confermaCartella();
}

/** Aspetta che i turni siano `n` e la chat ferma; un errore dell'agente ferma subito. */
async function aspettaTurni(n) {
	await browser.waitUntil(
		async () => {
			if ((await $$('#turni .errore-scheda')).length > 0)
				throw new Error(`l'agente si è fermato: ${await testo(await $('#turni .errore-scheda'))}`);
			return (await $$('#turni > li.turno')).length >= n && !(await occupata());
		},
		{ timeout: 120_000, interval: 500, timeoutMsg: `il turno ${n} non è finito` }
	);
}

(attiva ? describe : describe.skip)(
	'«Ferma» subito in una chat ripresa: il messaggio dopo ha la storia (#442)',
	() => {
		for (const cli of Object.keys(AI)) {
			itConCli(
				AI[cli].bin,
				`${AI[cli].nome}: fermato prima del suo primo evento, il messaggio dopo riprende la conversazione`,
				async function () {
					this.timeout(300_000);
					const dir = mkdtempSync(join(tmpdir(), `reasonance-corpi-442-${cli}-`));
					const finto = await avviaFinto(AI[cli].finto, { corpi: dir });
					try {
						await chatCon(cli);
						const primo = `Ricordati la parola LAMPONE-${cli}`;
						await invia(primo);
						await aspettaTurni(1);
						const [chat] = await chatInArchivio();
						const sessione = chat.sessionId;
						expect(sessione).toBeTruthy();

						// il secondo, fermato prima che la CLI scriva il suo primo evento
						const prima = corpi(dir).length;
						if (AI[cli].lento === 'modello') {
							await invia('PROVA-LENTO 30 secondo messaggio');
							await browser.waitUntil(
								async () =>
									corpi(dir)
										.slice(prima)
										.some((c) => c.includes('PROVA-LENTO 30')),
								{ timeout: 60_000, timeoutMsg: 'la richiesta lenta non è arrivata al modello' }
							);
						} else {
							writeFileSync(AGY_LENTO, '');
							await invia('secondo messaggio');
							await browser.waitUntil(occupata, {
								timeout: 10_000,
								timeoutMsg: 'la chat non lavora'
							});
							await browser.pause(1_500);
						}
						try {
							await (await perTesto('#turni button', 'Ferma')).click();
							await browser.waitUntil(async () => !(await occupata()), {
								timeout: 20_000,
								timeoutMsg: '«Ferma» non ha fermato il turno'
							});
						} finally {
							rmSync(AGY_LENTO, { force: true });
						}
						if (AI[cli].lento === 'avvio')
							expect(
								corpi(dir)
									.slice(prima)
									.some((c) => c.includes('secondo messaggio'))
							).toBe(false);

						// il terzo: al modello arriva con la storia (la domanda del primo), nella stessa conversazione
						const primaDelTerzo = corpi(dir).length;
						await invia('terzo messaggio');
						await browser.waitUntil(
							async () =>
								corpi(dir)
									.slice(primaDelTerzo)
									.some((c) => c.includes('terzo messaggio')),
							{ timeout: 60_000, timeoutMsg: 'il terzo messaggio non è arrivato al modello' }
						);
						await aspettaTurni(3);
						const terzo = corpi(dir)
							.slice(primaDelTerzo)
							.find((c) => c.includes('terzo messaggio'));
						expect({ storia: terzo.includes(primo) }).toEqual({ storia: true });
						const [dopo] = await chatInArchivio();
						expect(dopo.sessionId).toBe(sessione);
					} finally {
						await finto.ferma();
					}
				}
			);
		}
	}
);
