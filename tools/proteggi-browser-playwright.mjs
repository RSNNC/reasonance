#!/usr/bin/env node
/**
 * Mette al riparo dalla pulizia di un altro progetto i browser di Playwright che servono a noi.
 *
 * Perché: la cache `~/.cache/ms-playwright` è di tutti. Ogni `playwright install` (anche di un
 * altro progetto, con un'altra versione) ripulisce i browser che nessun progetto «collegato»
 * dichiara: il collegamento è un file in `~/.cache/ms-playwright/.links/<sha1 del percorso>` che
 * contiene il percorso del `playwright-core` del progetto, e quel percorso deve avere un
 * `browsers.json`. Il collegamento che mette Playwright da sé punta dentro `node_modules` del
 * worktree da cui si è lanciato l'install: tolto il worktree, il collegamento si rompe e il
 * giro dopo i nostri browser spariscono («Executable doesn't exist at …/chromium_headless_shell-1248»,
 * successo il 03/12/2026).
 *
 * Qui il collegamento punta a una cartella nostra e stabile (`~/.local/share/reasonance-playwright`,
 * che sopravvive ai worktree e ai riavvii) con una copia del `browsers.json` della versione che il
 * progetto usa adesso. Si rilancia dopo ogni cambio di versione di Playwright.
 *
 * Uso:  node tools/proteggi-browser-playwright.mjs [--cache <cartella>] [--stabile <cartella>]
 */
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Il nome del file di collegamento: lo calcola Playwright così (sha1 del percorso scritto dentro). */
export function nomeCollegamento(percorso) {
	return createHash('sha1').update(percorso).digest('hex');
}

/**
 * Copia `browsers.json` nella cartella stabile e scrive il collegamento nella cache.
 * Restituisce i percorsi scritti, così la prova li può guardare.
 */
export function proteggi({ browsersJson, cache, stabile }) {
	if (!existsSync(browsersJson)) throw new Error(`manca ${browsersJson}`);
	mkdirSync(stabile, { recursive: true });
	copyFileSync(browsersJson, join(stabile, 'browsers.json'));
	// `playwright install --list` legge anche il `package.json` (nome e versione del progetto collegato).
	copyFileSync(join(dirname(browsersJson), 'package.json'), join(stabile, 'package.json'));
	const cartellaCollegamenti = join(cache, '.links');
	mkdirSync(cartellaCollegamenti, { recursive: true });
	const collegamento = join(cartellaCollegamenti, nomeCollegamento(stabile));
	writeFileSync(collegamento, stabile);
	return { collegamento, stabile };
}

function argomento(nome, predefinito) {
	const i = process.argv.indexOf(nome);
	return i >= 0 ? process.argv[i + 1] : predefinito;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	const radice = join(dirname(fileURLToPath(import.meta.url)), '..');
	// `playwright-core` sta accanto a `playwright` (pnpm non lo mette a portata dalla radice).
	const dalla = createRequire(join(radice, 'package.json'));
	const dentro = createRequire(dalla.resolve('playwright/package.json'));
	const browsersJson = join(
		dirname(dentro.resolve('playwright-core/package.json')),
		'browsers.json'
	);
	const cache = argomento(
		'--cache',
		process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), '.cache', 'ms-playwright')
	);
	const stabile = argomento(
		'--stabile',
		join(homedir(), '.local', 'share', 'reasonance-playwright')
	);
	const { collegamento } = proteggi({ browsersJson, cache, stabile });
	const collegati = readdirSync(join(cache, '.links')).length;
	console.log(
		`Collegamento scritto: ${collegamento} -> ${stabile} (${collegati} progetti collegati nella cache)`
	);
}
