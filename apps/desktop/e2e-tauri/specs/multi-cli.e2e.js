import { $, $$, browser, expect } from '@wdio/globals';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { azzeraChat, campo } from '../aiuti.js';

// #243 — rilevazione multi-CLI sull'app REALE. Il bug: su Windows la detection
// sceglieva lo script POSIX di npm invece dello shim .cmd, quindi Codex/Gemini (oggi Antigravity, #359)
// installate via npm non comparivano MAI nel menu del modello. Qui si confronta
// il menu con la verità del sistema: ogni CLI presente sul PATH deve avere la
// sua voce (i canali sono tutti attivi di default), ogni CLI assente non deve
// generare voci fantasma.

/** Chiave del menu → binario sul PATH, quando differiscono (come `cli_program` in `claude.rs`). */
const BINARIO = { qoder: 'qodercli', antigravity: 'agy' };

/** La CLI è sul PATH? (where su Windows, which altrove — la stessa verità che vede l'app.) */
function onPath(cli) {
	const probe = process.platform === 'win32' ? 'where' : 'which';
	return spawnSync(probe, [BINARIO[cli] ?? cli], { stdio: 'ignore' }).status === 0;
}

// Il nome di ogni AI nella sua riga del menu «Chi lavora con te» (transport/ai.ts, `identita`).
const CLI_MENU_LABELS = {
	antigravity: 'Antigravity',
	qwen: 'Qwen',
	codex: 'Codex',
	opencode: 'opencode',
	qoder: 'Qoder'
};

const SCREENSHOT_DIR = resolve(import.meta.dirname, '../../../../screenshot-app-test');

describe('Menu del modello — rilevazione CLI (#243)', () => {
	it('ogni CLI sul PATH ha la sua voce nel menu; nessuna voce fantasma', async () => {
		// Chat azzerate: le chat persistono fra un giro e l'altro (e `guard.e2e.js` ne crea una con
		// sessione). Su una chat già avviata il selettore è `disabled` («il modello è fisso») e il
		// test falliva per lo stato lasciato da un altro spec, non per la rilevazione delle CLI.
		await azzeraChat();

		// Il cancello: rilevamento CLI + accesso veri; a buon fine → la home, con «Lavoriamo in … con [AI]».
		await campo();
		// La pillola dell'AI nella frase della home (la seconda; la prima è la cartella).
		const pillole = await $$('.conversazione__dove .testata__scelta');
		const trigger = pillole[1];
		await trigger.waitForClickable({ timeout: 10_000 });
		await trigger.click();

		const menu = await $('#menu-ai');
		await menu.waitForDisplayed({ timeout: 5_000 });

		// La detection è fire-and-forget: il menu (reattivo) si popola man mano che le sonde
		// `cli_detect` rispondono — codex in ~100ms, altre anche in secondi a freddo. Si aspetta
		// che OGNI CLI sul PATH abbia la sua voce, poi si fanno le asserzioni (anche negative).
		// Claude compresa: anche la sua sonda arriva quando arriva (04/11/2026: con l'avvio più carico la sua riga
		// mancava ancora quando le altre c'erano già, e la prova la dava per assente).
		const attese = Object.entries({ claude: 'Claude', ...CLI_MENU_LABELS })
			.filter(([cli]) => onPath(cli))
			.map(([, label]) => label);
		let labels = [];
		// ⚠️ `timeoutMsg` è una stringa composta QUI, prima che il ciclo riempia `labels`: diceva
		// sempre «menu: » vuoto anche col menu pieno. Il messaggio vero lo componiamo nel catch.
		await browser
			.waitUntil(
				async () => {
					// `textContent`, non `getText()`: su Linux (WebKitWebDriver) `getText()` di queste voci
					// torna "" anche se sono visibili, e il test era rosso da sempre col menu PIENO
					// (sonda 2026-10-29: 8 voci, `isDisplayed` vero, testo vuoto). Su Windows passava.
					labels = await $$('#menu-ai .menu__voce b').map(async (o) =>
						String(await o.getProperty('textContent')).trim()
					);
					return attese.every((a) => labels.includes(a));
				},
				{ timeout: 20_000 }
			)
			.catch(() => {
				throw new Error(
					`CLI sul PATH senza voce nel menu. Attese: ${attese.join(' | ')} — menu: ${labels.join(' | ')}`
				);
			});

		mkdirSync(SCREENSHOT_DIR, { recursive: true });
		await browser.saveScreenshot(resolve(SCREENSHOT_DIR, 'multi-cli-model-menu.png'));

		// Abbonamento: presente sse la CLI claude è sul PATH (la riga «Claude», collegata all'abbonamento).
		const hasSubscription = labels.includes('Claude');
		expect(hasSubscription).toBe(onPath('claude'));

		// CLI aggiuntive: la voce c'è sse la CLI è sul PATH (canali attivi di default).
		for (const [cli, label] of Object.entries(CLI_MENU_LABELS)) {
			const inMenu = labels.includes(label);
			expect(`${cli}: ${inMenu ? 'nel menu' : 'assente'}`).toBe(
				`${cli}: ${onPath(cli) ? 'nel menu' : 'assente'}`
			);
		}
	});
});
