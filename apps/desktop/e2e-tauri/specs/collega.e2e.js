import { $, $$, browser, expect } from '@wdio/globals';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { clicca, itConCli, saltaPerCli, sulPath } from '../aiuti.js';

// #200 — «Collega» sull'app REALE, con le CLI vere SENZA accesso: si lancia con una casa di prova vuota
// (`REASONANCE_E2E_HOME=$(mktemp -d)`), così ogni CLI installata risulta «da collegare» come al primo avvio di una persona nuova.
// Va fino al link vero della pagina d'accesso e al terminale, MAI oltre: nessun accesso viene completato, nessun
// account viene toccato. Gira solo se lo si chiede (`REASONANCE_E2E_COLLEGA=1`): con la casa vera di chi la lancia le
// CLI sono già collegate e la prova non ha senso.
//
//   REASONANCE_E2E_HOME=$(mktemp -d) BROWSER=/bin/true REASONANCE_E2E_COLLEGA=1 pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/specs/collega.e2e.js

const FOTO = resolve(import.meta.dirname, '../../../../screenshot-app-test/da-capo/collega');
const attiva = process.env.REASONANCE_E2E_COLLEGA === '1';

async function foto(nome) {
	mkdirSync(FOTO, { recursive: true });
	await browser.saveScreenshot(resolve(FOTO, `vera-${nome}.png`));
}

/** Un pulsante dentro la finestra aperta (le altre finestre dell'app, chiuse, hanno anche loro «Annulla»). */
const inFinestra = (nome) => $(`//dialog[@open]//button[normalize-space(.)="${nome}"]`);
const finestra = () => $('dialog[open]');
/** «Collega» nella riga di un'AI del benvenuto (il nome intero è nell'etichetta: «Collega Claude Code»). */
const collegaDi = (nome) => $(`//button[starts-with(@aria-label, "Collega ${nome}")]`);
/** La × della finestra «Collega» (con Esc fa lo stesso: chiude e ferma il login). */
const chiudi = async () => {
	await clicca($('dialog[open] button[aria-label="Chiudi"]'));
	await finestra().waitForDisplayed({ reverse: true });
};

/**
 * Il login di Codex ascolta sulla porta 1455, e `codex login` cancella uno già in corso, da qualunque casa («Error logging in: Login
 * cancelled»). Se un altro `codex login` parte mentre questa prova aspetta (un altro giro dell'app vera sulla stessa macchina, o un
 * terminale), la pagina passa a «Non sono riuscito a collegare Codex perché su questo computer è iniziato un altro accesso» (dal 09/12/2026
 * l'app lo dice; prima diceva solo «Non sono riuscito a collegare Codex») e la prova cade su un elemento che non c'è più o su una sessione
 * chiusa: 8/12/2026, «Ricontrollo ogni 3 secondi» non visibile nel giro intero e visibile da sola (#405). La prova lo dice invece di
 * lasciare un messaggio di WebDriver; non lo nasconde, e il turno di `senza-account.mjs` (`turno.mjs`) evita che i giri nostri si pestino.
 */
async function conLaCausa(errore) {
	let pagina = '';
	try {
		pagina = await browser.execute(() => document.querySelector('dialog[open]')?.textContent ?? '');
	} catch {
		return errore; // la sessione non c'è più: resta il suo messaggio
	}
	if (!/Non sono riuscito a collegare Codex/.test(pagina)) return errore;
	return new Error(
		`${errore.message}\n→ il login di Codex è caduto prima del tempo («${pagina.includes('un altro accesso') ? 'su questo computer è iniziato un altro accesso' : 'Non sono riuscito a collegare Codex'}»). Di solito è un altro ` +
			`\`codex login\` partito nello stesso momento (un altro giro dell'app vera su questo computer, o un terminale): ne ascolta uno solo ` +
			`alla volta, sulla porta 1455, e annulla il precedente.`
	);
}

/** Codex con l'account ChatGPT: il link arriva e la finestra aspetta il browser. */
async function codexConChatGpt() {
	const codex = collegaDi('Codex');
	if (!(await codex.isExisting())) {
		await foto('00-senza-codex');
		console.log(
			'TESTO:',
			await browser.execute(() => document.querySelector('.primo')?.textContent)
		);
	}
	await clicca(codex);
	await finestra().waitForDisplayed();
	await foto('04-codex-scelta');
	await clicca($('//button[@role="radio" and contains(., "Con il tuo account ChatGPT")]'));
	await clicca(inFinestra('Continua'));
	await browser.waitUntil(
		async () => (await inFinestra("Apri la pagina d'accesso").isEnabled()) === true,
		{
			timeout: 30_000,
			timeoutMsg: 'il link di codex login non è arrivato'
		}
	);
	await clicca(inFinestra("Apri la pagina d'accesso"));
	await expect($('//p[contains(., "Ricontrollo ogni 3 secondi")]')).toBeDisplayed();
	await foto('05-codex-attesa');
	await clicca(inFinestra('Un altro modo'));
	await clicca($('//button[@role="radio" and contains(., "Con una chiave OpenAI")]'));
	await clicca(inFinestra('Continua'));
	await foto('06-codex-chiave');
	await chiudi();
}

(attiva ? describe : describe.skip)('Collega — app vera, CLI senza accesso (#200)', () => {
	before(async () => {
		// il primissimo avvio: il benvenuto resta anche se un'AI è già pronta (opencode ha i suoi modelli gratuiti)
		await browser.execute(() => localStorage.removeItem('reasonance.benvenuto'));
		await browser.refresh();
		await $('//h1[contains(., "Benvenuto in Reasonance")]').waitForDisplayed({ timeout: 30_000 });
		try {
			// almeno una: col binario di uscita le sonde finiscono quasi insieme e le righe «accesso» arrivano tutte nello
			// stesso istante (un `$` su più elementi è una violazione dei selettori stretti, 2.1.0-prova.1, 11/12/2026)
			await browser.waitUntil(
				async () => {
					for (const r of await $$('.ai-riga[data-stato="accesso"]'))
						if (await r.isDisplayed()) return true;
					return false;
				},
				{ timeout: 60_000, timeoutMsg: 'nessuna AI senza accesso nel benvenuto' }
			);
		} catch (e) {
			await foto('00-non-arriva');
			console.log('TESTO:', await browser.execute(() => document.body.innerText.slice(0, 1500)));
			throw e;
		}
		// le sonde finite: le righe non cambiano più di posto
		await browser.waitUntil(async () => (await $$('.ai-riga[data-stato="cerca"]').length) === 0, {
			timeout: 60_000,
			timeoutMsg: 'le sonde non finiscono'
		});
	});

	it('il primo avvio: le AI trovate senza accesso hanno «Collega»; il primario è solo «Usa …»', async () => {
		await foto('01-primo-avvio');
		await expect(collegaDi('Claude')).toBeDisplayed();
		// design system: «Collega» non è mai il primario; lo è «Usa …» se un'AI è già pronta
		await expect(collegaDi('Claude')).not.toHaveElementClass('comando--primario');
		const usa = $('//button[starts-with(normalize-space(.), "Usa ")]');
		if (await usa.isExisting()) await expect(usa).toHaveElementClass('comando--primario');
	});

	it('Claude: la finestra prende dal comando vero il link della pagina d’accesso', async () => {
		await clicca(collegaDi('Claude'));
		await finestra().waitForDisplayed();
		await expect($('dialog[open] .collega__titolo')).toHaveText(
			expect.stringContaining('Collega Claude')
		);
		// `claude auth login` scrive il link: il pulsante si accende quando arriva
		await browser.waitUntil(
			async () => (await inFinestra("Apri la pagina d'accesso").isEnabled()) === true,
			{
				timeout: 30_000,
				timeoutMsg: 'il link di claude auth login non è arrivato'
			}
		);
		await foto('02-claude-link');
		await clicca(inFinestra("Apri la pagina d'accesso"));
		// il link si è aperto: il permesso dell'app lo lascia passare (prima ogni link era rifiutato)
		await expect($('//p[contains(., "Il browser non si è aperto")]')).not.toBeDisplayed();
		await expect($('dialog[open] input')).toBeEnabled();
		await foto('03-claude-codice');
		await chiudi();
	});

	it('Codex: prima si sceglie il modo; con ChatGPT arriva il link e si aspetta il browser', async () => {
		try {
			await codexConChatGpt();
		} catch (e) {
			throw await conLaCausa(e);
		}
	});

	/**
	 * Un secondo `codex login` VERO, in una casa vuota sua (nessun account, nessuna pagina aperta): ascolta sulla stessa porta (1455) e
	 * annulla quello dell'app, come farebbe un terminale o un altro editor. Vive al più `ms`; chi lo chiama lo ferma appena ha visto ciò
	 * che serve. Come ogni prova di Codex qui, vuole la porta per sé: dentro `senza-account.mjs` la tiene il turno (`turno.mjs`).
	 */
	function unAltroCodexLogin(ms) {
		const casa = mkdtempSync(resolve(tmpdir(), 'codex-altro-accesso-'));
		const figlio = spawn('codex', ['login'], {
			env: { ...process.env, CODEX_HOME: casa },
			stdio: 'ignore',
			timeout: ms
		});
		figlio.on('error', () => {});
		return figlio;
	}

	itConCli(
		'codex',
		'Codex: un altro `codex login` sullo stesso computer annulla questo, e la finestra dice perché e che cosa fare (#405)',
		async () => {
			await clicca(collegaDi('Codex'));
			await finestra().waitForDisplayed();
			await clicca($('//button[@role="radio" and contains(., "Con il tuo account ChatGPT")]'));
			await clicca(inFinestra('Continua'));
			await browser.waitUntil(
				async () => (await inFinestra("Apri la pagina d'accesso").isEnabled()) === true,
				{ timeout: 30_000, timeoutMsg: 'il link di codex login non è arrivato' }
			);
			await clicca(inFinestra("Apri la pagina d'accesso"));
			await expect($('//p[contains(., "Ricontrollo ogni 3 secondi")]')).toBeDisplayed();

			const altro = unAltroCodexLogin(90_000);
			try {
				const perche = $('//dialog[@open]//p[@role="alert" and contains(., "un altro accesso")]');
				await perche.waitForDisplayed({
					timeout: 45_000,
					timeoutMsg: 'il secondo `codex login` non ha annullato il primo, o l’app non l’ha detto'
				});
				await expect(perche).toHaveText(
					'Non sono riuscito a collegare Codex perché su questo computer è iniziato un altro accesso.'
				);
				await expect(
					$('//dialog[@open]//p[@role="alert" and contains(., "Chiudi la finestra")]')
				).toHaveText('Chiudi la finestra in cui hai avviato l’altro accesso e riprova.');
				// le parole della CLI e la porta non stanno sul passo (D23): sono nel registro
				const pagina = await browser.execute(
					() => document.querySelector('dialog[open]')?.textContent ?? ''
				);
				expect(pagina).not.toContain('Login cancelled');
				expect(pagina).not.toContain('1455');
				await expect(inFinestra('Riprova')).toBeDisplayed();
				await foto('07-codex-annullato-da-un-altro');
			} finally {
				altro.kill();
			}
			await chiudi();
		}
	);

	it('con il movimento rallentato il clic aspetta che il passo smetta di scivolare, e va a segno (#405)', async () => {
		// Il passo che esce e quello che entra scivolano (`out:slide` 300 ms, `in:slide` 500 ms) e il link di Codex arriva dopo 100-300 ms: il
		// pulsante «Apri la pagina d'accesso» compare mentre il passo di prima sta ancora collassando. Un clic dato in quel momento cade dove il
		// pulsante era un fotogramma fa: nessun errore, nessun effetto, e la pagina resta sul passo (8/12/2026: «Ricontrollo ogni 3 secondi» non
		// visibile; ripresa ogni 25 ms: il clic a circa 150 ms dal link, e il passo vecchio sparito 255 ms dopo il link). Qui il movimento va a 2,5 s, così il
		// clic dato subito cadrebbe in mezzo con certezza: `clicca` deve aspettare che si fermi.
		await browser.execute(() => {
			document.documentElement.style.setProperty('--t-entrata', '2500ms');
			document.documentElement.style.setProperty('--t-uscita', '2500ms');
		});
		try {
			await clicca(collegaDi('Codex'));
			await finestra().waitForDisplayed();
			await clicca($('//button[@role="radio" and contains(., "Con il tuo account ChatGPT")]'));
			await clicca(inFinestra('Continua'));
			const apri = inFinestra("Apri la pagina d'accesso");
			await apri.waitForExist({
				timeout: 30_000,
				timeoutMsg: 'il link di codex login non è arrivato'
			});
			// la premessa: il pulsante c'è e la pagina si muove ancora (altrimenti la prova non proverebbe niente)
			const inMoto = await browser.execute(() =>
				document
					.getAnimations()
					.some(
						(a) =>
							(a.playState === 'running' || a.playState === 'pending') &&
							a.effect?.getComputedTiming().iterations !== Infinity
					)
			);
			expect(inMoto).toBe(true);
			await clicca(apri);
			await expect($('//p[contains(., "Ricontrollo ogni 3 secondi")]')).toBeDisplayed();
		} finally {
			await browser.execute(() => {
				document.documentElement.style.removeProperty('--t-entrata');
				document.documentElement.style.removeProperty('--t-uscita');
			});
		}
		await chiudi();
	});

	it('Antigravity: `agy acp --login` dà il link Google intero e chiede il codice (#359)', async function () {
		// prima di #405 qui c'era un `return` e la prova risultava verde senza aver provato niente: se `agy` non c'è si dice che è saltata
		if (!sulPath('agy')) saltaPerCli(this, 'agy', this.test.title);
		// `agy` c'è: il benvenuto deve offrire «Collega Antigravity», altrimenti è un difetto, non un salto
		const agy = collegaDi('Antigravity');
		await clicca(agy);
		await finestra().waitForDisplayed();
		await expect($('dialog[open] .collega__titolo')).toHaveText(
			expect.stringContaining('Collega Antigravity')
		);
		// il link è lungo 700 caratteri: arriva intero, e il pulsante si accende
		await browser.waitUntil(
			async () => (await inFinestra("Apri la pagina d'accesso").isEnabled()) === true,
			{
				timeout: 30_000,
				timeoutMsg: 'il link di agy acp --login non è arrivato'
			}
		);
		await clicca(inFinestra("Apri la pagina d'accesso"));
		await expect($('dialog[open] input')).toBeEnabled();
		await foto('07-antigravity-codice');
		await chiudi();
	});
});
