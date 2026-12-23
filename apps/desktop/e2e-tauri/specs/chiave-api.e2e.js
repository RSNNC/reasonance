import { $, $$, browser, expect } from '@wdio/globals';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	aiDellaChat,
	azzeraChat,
	campo,
	chatInArchivio,
	chiudiImpostazioni,
	clicca,
	confermaCartella,
	impostazioni,
	perTesto
} from '../aiuti.js';
import { avviaFinto } from '../finti.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';

// Con una chiave e senza CLI (FR1.1, #102), sull'app vera: la persona aggiunge una chiave nelle Impostazioni, la chiave
// finisce nel portachiavi del sistema, la chat parla direttamente col fornitore e Reasonance stessa fa il lavoro sui file
// (`agent_tools.rs`). Il fornitore è «Personalizzato», puntato sul finto modello (`finto-modello.mjs`, Chat Completions):
// niente account, niente soldi spesi. Il portachiavi è un gnome-keyring vero, acceso qui con una cartella sua dentro il
// D-Bus privato del giro (`collauda-senza-schermo.sh`), mai quello di chi lancia. Senza gnome-keyring
// (`tools/librerie-senza-sudo.sh` lo porta nella casa) la prova si salta e lo dice.

const attiva = process.env.REASONANCE_E2E_ISTRUZIONI === '1' && !!process.env.REASONANCE_E2E_HOME;
const DEMONE = [
	process.env.REASONANCE_WEBKIT_UTENTE &&
		join(process.env.REASONANCE_WEBKIT_UTENTE, 'usr/bin/gnome-keyring-daemon'),
	'/usr/bin/gnome-keyring-daemon'
].find((p) => p && existsSync(p));
// il D-Bus del giro è privato solo dentro `collauda-senza-schermo.sh` (`REASONANCE_COLLAUDA_DENTRO`): fuori sarebbe quello di chi lancia
const privato = process.env.REASONANCE_COLLAUDA_DENTRO === '1';
const CORPI = mkdtempSync(join(tmpdir(), 'reasonance-corpi-chiave-'));
const BASE = 'http://127.0.0.1:18767/v1';
const NOME = 'Endpoint personalizzato';

const testo = (el) =>
	el.getProperty('textContent').then((t) => String(t).replace(/\s+/g, ' ').trim());

/** Il primo elemento di `selettore` il cui testo CONTIENE `frammento` (`perTesto` vuole il testo intero). */
async function conTesto(selettore, frammento, { timeout = 10_000 } = {}) {
	let trovato;
	await browser.waitUntil(
		async () => {
			for (const el of await $$(selettore))
				if ((await testo(el)).includes(frammento)) {
					trovato = el;
					return true;
				}
			return false;
		},
		{ timeout, timeoutMsg: `nessun «${selettore}» con «${frammento}»` }
	);
	return trovato;
}

/** Le richieste che il finto modello ha ricevuto alle Chat Completions, in ordine. */
const richieste = () =>
	readdirSync(CORPI)
		.filter((f) => f.includes('chat_completions'))
		.sort()
		.map((f) => JSON.parse(readFileSync(join(CORPI, f), 'utf8')));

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

(attiva && DEMONE && privato ? describe : describe.skip)(
	'Con una chiave, senza CLI: Impostazioni, portachiavi, chat e file (app vera, finto modello)',
	() => {
		let finto;
		let portachiavi;
		before(async () => {
			// i costi che un fornitore dice (#354): il finto li legge da questo file a ogni richiesta (`FINTO_LIMITI`)
			process.env.FINTO_LIMITI = join(CORPI, 'limiti.json');
			finto = await avviaFinto('modello', { corpi: CORPI });
			// un portachiavi nuovo, sbloccato con una parola qualunque, in una cartella sua
			portachiavi = spawn(DEMONE, ['--foreground', '--unlock', '--components=secrets'], {
				env: {
					...process.env,
					XDG_DATA_HOME: mkdtempSync(join(tmpdir(), 'reasonance-portachiavi-'))
				},
				stdio: ['pipe', 'ignore', 'ignore']
			});
			portachiavi.stdin.end('prova');
			await new Promise((r) => setTimeout(r, 1500));
			await azzeraChat();
		});
		afterEach(async function () {
			if (this.currentTest?.state === 'failed')
				await browser.saveScreenshot(
					join(CORPI, `rosso-${this.currentTest.title.slice(0, 20)}.png`)
				);
		});
		after(async () => {
			portachiavi?.kill();
			await finto?.ferma();
		});

		it('la chiave si prova e si salva: l’elenco dei modelli arriva dal fornitore', async function () {
			this.timeout(180_000);
			await impostazioni('La tua AI');
			await (await perTesto('dialog.impostazioni button', 'Aggiungi una chiave')).click();
			await (
				await perTesto('dialog.impostazioni .fornitori [role=radio]', 'Personalizzato')
			).click();
			const indirizzo = await $('#chiave-indirizzo');
			await indirizzo.waitForDisplayed({ timeout: 10_000 });
			await indirizzo.setValue(BASE);
			await (await $('#chiave-valore')).setValue('chiave-finta-di-prova');
			await (await perTesto('dialog.impostazioni button[type=submit]', 'Prova e salva')).click();
			// salvata: compare la scelta dei modelli, con il modello che il finto dichiara
			await perTesto('dialog.impostazioni .imp-spunte label', 'finto', { timeout: 30_000 });
			expect(await $('#chiave-errore').isExisting()).toBe(false);
			const spunta = await $('dialog.impostazioni .imp-spunte label:last-child input');
			// isSelected() su WebKitWebDriver non è affidabile: si legge la proprietà
			if (!(await spunta.getProperty('checked'))) await spunta.click();
			await conTesto('dialog.impostazioni .imp-nota', '1 di 1 modelli nel menu');
			await conTesto(
				'dialog.impostazioni .imp-nota',
				'Indirizzo salvato: http://127.0.0.1:18767/v1'
			);
			await chiudiImpostazioni();
		});

		it('la chat parla col fornitore: la risposta arriva, e Reasonance scrive il file nel progetto', async function () {
			this.timeout(240_000);
			await campo();
			const scelta = (await $$('.conversazione__dove .testata__scelta'))[1];
			await scelta.waitForClickable({ timeout: 30_000 });
			await scelta.click();
			await clicca(await perTesto('#menu-ai .menu__voce b', NOME, { timeout: 15_000 }));
			await browser.waitUntil(async () => (await aiDellaChat()).startsWith(NOME), {
				timeout: 10_000,
				timeoutMsg: `la chat non è con «${NOME}»: «${await aiDellaChat()}»`
			});

			const c = await campo();
			await c.setValue('PROVA-AZIONI: scrivi una nota');
			await (await $('button[aria-label="Invia"]')).click();
			await confermaCartella();
			await aspettaFine(1, 'ok');
			expect((await $$('#turni .errore-scheda')).length).toBe(0);

			// la chiave è andata al fornitore così com'era, e solo lì: dal portachiavi, non dalla pagina
			const corpi = richieste();
			expect(corpi.length).toBeGreaterThanOrEqual(2); // la richiesta, poi i risultati degli strumenti
			expect(corpi[0].model).toBe('finto');
			const nomi = (corpi[0].tools ?? []).map((t) => t.function?.name);
			expect(nomi).toContain('write_file');
			expect(nomi).toContain('bash');
			// il secondo giro porta indietro i risultati: il file scritto e il comando eseguito
			const strumenti = corpi.at(-1).messages.filter((m) => m.role === 'tool');
			expect(strumenti.length).toBe(2);
			expect(JSON.stringify(strumenti)).toContain('ciao');

			const progetto = (await chatInArchivio())[0].projectDir;
			expect(progetto).toBeTruthy();
			expect(readFileSync(join(progetto, 'nota.txt'), 'utf8')).toBe('hello\n');
		});

		it('il secondo messaggio della stessa chat: la risposta arriva e l’app resta aperta', async function () {
			// il secondo passa da `api_agent_send`, che era un comando sincrono e chiudeva l'app (12/12/2026)
			this.timeout(180_000);
			const prima = richieste().length;
			const c = await campo();
			await c.setValue('Grazie, basta così');
			await (await $('button[aria-label="Invia"]')).click();
			await aspettaFine(2, 'ok');
			expect((await $$('#turni .errore-scheda')).length).toBe(0);
			const corpi = richieste();
			expect(corpi.length).toBe(prima + 1);
			// la cronologia c'è tutta: la prima domanda e la seconda nella stessa richiesta
			const testoRichiesta = JSON.stringify(corpi.at(-1).messages);
			expect(testoRichiesta).toContain('PROVA-AZIONI');
			expect(testoRichiesta).toContain('Grazie, basta così');
		});

		it('il costo (#354): solo dove il fornitore lo dice, nella riga che chiude la risposta e in cima alla storia', async function () {
			this.timeout(180_000);
			// i due messaggi di prima: il finto non diceva nessun costo, e la riga non ne ha uno inventato
			expect((await $$('#turni .costo')).length).toBe(0);
			// da adesso il fornitore dice quanto costa ogni richiesta (OpenRouter scrive `usage.cost`)
			mkdirSync(CORPI, { recursive: true });
			writeFileSync(join(CORPI, 'limiti.json'), JSON.stringify({ chat: { cost: 0.12 } }));
			const c = await campo();
			await c.setValue('Rispondi solo: ok');
			await (await $('button[aria-label="Invia"]')).click();
			await aspettaFine(3, 'ok');
			const turno = (await $$('#turni > li.turno[data-risposta]'))[2];
			await (await turno.$('button=Che cosa ha fatto')).click();
			const costo = await turno.$('.costo');
			await costo.waitForDisplayed({ timeout: 10_000 });
			expect(await testo(costo)).toBe('· circa 0,12 $');
			expect((await $$('#turni .costo')).length).toBe(1);
			// la storia: il totale della chat, e da dove viene la stima
			await (await perTesto('#palco [role="tab"]', 'La storia')).click();
			await conTesto(
				'.storia__costo',
				'Con la tua chiave questa chat è costata finora circa 0,12 $.'
			);
			expect(await testo(await $('.storia__costo'))).toContain(`prezzi di ${NOME}`);
		});

		it('la chiave si rimuove: esce dal portachiavi e il fornitore esce dal menu', async function () {
			this.timeout(120_000);
			await impostazioni('La tua AI');
			const chiavi = 'dialog.impostazioni ul[aria-label="Le chiavi API"]';
			await (await $(`${chiavi} button[aria-label^="Scegli i modelli di"]`)).click();
			await (await perTesto('dialog.impostazioni button', 'Rimuovi la chiave')).click();
			// tornati a «La tua AI»: la chiave non c'è più nell'elenco
			await browser.waitUntil(
				async () => (await $$(`${chiavi} button[aria-label^="Scegli i modelli di"]`)).length === 0,
				{ timeout: 10_000, timeoutMsg: 'la chiave è ancora nell’elenco delle Impostazioni' }
			);
			await chiudiImpostazioni();
			const scelta = (await $$('.conversazione__dove .testata__scelta'))[1];
			await scelta.click();
			await $('#menu-ai').waitForDisplayed({ timeout: 10_000 });
			const voci = [];
			for (const v of await $$('#menu-ai .menu__voce b')) voci.push(await testo(v));
			expect(voci).not.toContain(NOME);
			await browser.keys('Escape');
		});
	}
);
