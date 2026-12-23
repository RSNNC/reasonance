// E2E sull'app Tauri REALE (binario nativo + webview WebKitGTK + IPC Rust), via tauri-driver.
// Diverso dagli e2e Playwright (che girano sul dev-server in Chromium col MockAdapter):
// qui il binario embedda il frontend e parla con la CLI `claude` vera tramite il TauriAdapter.
//
// Prerequisiti (vedi README e2e-tauri): tauri-driver (cargo install) + WebKitWebDriver (apt) +
// il binario buildato: `pnpm tauri build --debug --no-bundle`.
// Lancio: `pnpm -C apps/desktop test:tauri` (con env display: WAYLAND_DISPLAY/XDG_RUNTIME_DIR).
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { creaLaCartellaDellaFoto } from './foto.mjs';

const EXE = process.platform === 'win32' ? '.exe' : '';
// `REASONANCE_E2E_BINARIO=<percorso>` prova le stesse prove su un altro binario (il main di ieri, per vedere se una prova nuova cade sulla copia di prima)
const APPLICATION =
	process.env.REASONANCE_E2E_BINARIO ||
	resolve(import.meta.dirname, `../src-tauri/target/debug/reasonance${EXE}`);

let tauriDriver;

/**
 * La porta di tauri-driver (4444) e quella del WebDriver sotto (4445): due giri di prove dell'app vera che vanno insieme
 * (due worktree, o la prova delle notifiche accanto a un'altra) ne vogliono di diverse. Senza la variabile, le solite.
 */
const PORTA_DRIVER = Number(process.env.REASONANCE_E2E_PORTA_DRIVER || 4444);

/**
 * L'archivio delle chat dell'app sotto test (#308 P-03): una cartella sua per ogni giro, passata
 * all'app con `REASONANCE_ARCHIVIO_DIR`. Senza, gli e2e scriverebbero — e azzererebbero — le chat
 * VERE di chi li lancia. La config viene valutata anche dai worker: la variabile, impostata qui dal
 * launcher, la ereditano, e non ne creano un'altra.
 */
const ARCHIVIO_NOSTRO = !process.env.REASONANCE_ARCHIVIO_DIR;
if (ARCHIVIO_NOSTRO) {
	process.env.REASONANCE_ARCHIVIO_DIR = mkdtempSync(join(tmpdir(), 'reasonance-e2e-archivio-'));
}
/** Il registro su disco (D25), come l'archivio: una cartella sua per ogni giro, mai quello vero di chi lancia le prove. */
const REGISTRO_NOSTRO = !process.env.REASONANCE_REGISTRO_DIR;
if (REGISTRO_NOSTRO) {
	process.env.REASONANCE_REGISTRO_DIR = mkdtempSync(join(tmpdir(), 'reasonance-e2e-registro-'));
}
/**
 * I crash (#414): il file che il gancio dei panici lascia e che la riapertura legge (e segna come letto). Una cartella
 * sua per ogni giro: mai leggere, né segnare come letto, il crash vero di chi lancia le prove.
 */
const CRASH_NOSTRI = !process.env.REASONANCE_CRASH_DIR;
if (CRASH_NOSTRI) {
	process.env.REASONANCE_CRASH_DIR = mkdtempSync(join(tmpdir(), 'reasonance-e2e-crash-'));
}

/**
 * Gli account aggiunti dell'app sotto test (#373, `profili.rs`): una cartella sua per ogni giro, mai quella vera di chi
 * lancia le prove. Ogni account è una cartella di configurazione di una CLI: la prova non deve mai creare, toccare o
 * togliere gli account veri.
 */
const PROFILI_NOSTRI = !process.env.REASONANCE_PROFILI_DIR;
if (PROFILI_NOSTRI) {
	process.env.REASONANCE_PROFILI_DIR = mkdtempSync(join(tmpdir(), 'reasonance-e2e-profili-'));
}

/**
 * Gli aggiornamenti dell'app sotto test (18/12/2026): mai la release pubblicata. Uscita la 2.2.2, l'app in prova (2.2.1) l'ha
 * trovata, scaricata, e si è sostituita con lei: i passi dopo la riapertura giravano sulla versione pubblicata, non sul codice
 * in prova, e l'avviso «Aggiornamento pronto» copriva i clic. Il manifest finto dice 0.0.0: l'app è sempre aggiornata. La
 * variabile vale solo nelle build di sviluppo (`updater.rs`, `manifest_scelto`), che comunque non si sostituiscono mai.
 */
const MANIFEST_NOSTRO = !process.env.REASONANCE_AGGIORNAMENTI_MANIFEST;
if (MANIFEST_NOSTRO) {
	const cartella = mkdtempSync(join(tmpdir(), 'reasonance-e2e-aggiornamenti-'));
	const manifest = join(cartella, 'latest.json');
	writeFileSync(
		manifest,
		JSON.stringify({ version: '0.0.0', notes: '', url: 'http://127.0.0.1:9/', signature: '' })
	);
	process.env.REASONANCE_AGGIORNAMENTI_MANIFEST = manifest;
}

/**
 * L'ambiente da passare a tauri-driver (e quindi all'app, e quindi alle CLI che l'app lancia).
 *
 * ⚠️ WebdriverIO esegue la sua config con il loader `tsx` dentro `NODE_OPTIONS`: ereditato, OGNI
 * CLI scritta in Node lanciata dall'app (qwen, codex…) parte con tsx caricato. Misurato il
 * 2026-10-29: `gemini --version` (Gemini CLI, tolta con #359) 1,7 s da terminale, 10-25 s dentro l'app
 * sotto test → la sonda scadeva e la CLI «spariva» dal menu. Era il banco di prova, non l'app: qui lo togliamo.
 */
function ambientePulito(env) {
	const pulito = { ...env };
	for (const k of Object.keys(pulito)) {
		if (/^(NODE_OPTIONS|NODE_PATH|NODE_ENV|INIT_CWD)$/.test(k) || /^(npm|pnpm)_/i.test(k)) {
			delete pulito[k];
		}
	}
	// una casa di prova per l'app e le sue CLI (`collega.e2e.js`: le CLI senza accesso), senza toccare quella di chi
	// lancia le prove, dove stanno tauri-driver e i browser
	if (env.REASONANCE_E2E_HOME) {
		pulito.HOME = env.REASONANCE_E2E_HOME;
		// l'app prende il PATH dalla shell di login (`ensure_cli_path`, lib.rs): una casa senza profilo non trova
		// nessuna CLI. Come una persona vera, la casa di prova ha un profilo con le cartelle dei programmi di adesso.
		const riga = `export PATH='${pulito.PATH ?? ''}'\n`;
		for (const f of ['.profile', '.bash_profile', '.bashrc', '.zshrc', '.zprofile']) {
			writeFileSync(join(pulito.HOME, f), riga);
		}
		// Antigravity senza account (#359, `antigravity.e2e.js`): una chiave Gemini finta e l'indirizzo del finto server
		// (`finto-gemini.mjs`), nella casa di prova. Il login vero di agy, nella casa di chi lancia, non si tocca.
		// Le istruzioni di Reasonance (#261, `istruzioni.e2e.js`): Claude, Codex, Qwen e opencode parlano col finto server
		// che registra le richieste (`finto-modello.mjs`), con chiavi finte, nella casa di prova; Antigravity col finto
		// Gemini, come sotto. Gli abbonamenti veri, nella casa di chi lancia, non si toccano.
		if (env.REASONANCE_E2E_ISTRUZIONI === '1') {
			const finto = 'http://127.0.0.1:18767';
			pulito.ANTHROPIC_API_KEY = 'finta';
			pulito.ANTHROPIC_BASE_URL = finto;
			pulito.CODEX_API_KEY = 'finta';
			pulito.OPENAI_API_KEY = 'finta';
			pulito.OPENAI_BASE_URL = `${finto}/v1`;
			mkdirSync(join(pulito.HOME, '.codex'), { recursive: true });
			writeFileSync(
				join(pulito.HOME, '.codex', 'config.toml'),
				`model = "finto"\nmodel_provider = "finto"\n[model_providers.finto]\nname = "finto"\n` +
					`base_url = "${finto}/v1"\nenv_key = "CODEX_API_KEY"\nwire_api = "responses"\n`
			);
			mkdirSync(join(pulito.HOME, '.qwen'), { recursive: true });
			writeFileSync(
				join(pulito.HOME, '.qwen', 'settings.json'),
				JSON.stringify({ security: { auth: { selectedType: 'openai' } }, model: { name: 'finto' } })
			);
			mkdirSync(join(pulito.HOME, '.config', 'opencode'), { recursive: true });
			writeFileSync(
				join(pulito.HOME, '.config', 'opencode', 'opencode.json'),
				JSON.stringify({
					model: 'finto/finto',
					provider: {
						finto: {
							npm: '@ai-sdk/openai-compatible',
							name: 'finto',
							options: { baseURL: `${finto}/v1`, apiKey: 'finta' },
							models: { finto: { name: 'finto' } }
						}
					}
				})
			);
		}
		// Claude con un abbonamento finto (#354, `quanto-resta.e2e.js`): la Claude vera manda i limiti dell'abbonamento (`rate_limit_event`) solo a
		// chi ha il login di claude.ai, non a chi ha una chiave. Un login finto nella casa di prova (le credenziali che scrive `claude login`, con
		// un token inventato e un'ora lontana) e nessuna chiave: la CLI parla col finto modello (`ANTHROPIC_BASE_URL`), che le manda le
		// intestazioni dei limiti (`FINTO_LIMITI`). L'abbonamento vero, nella casa di chi lancia, non si tocca.
		if (env.REASONANCE_E2E_ABBONAMENTO === '1') {
			delete pulito.ANTHROPIC_API_KEY;
			mkdirSync(join(pulito.HOME, '.claude'), { recursive: true });
			writeFileSync(
				join(pulito.HOME, '.claude', '.credentials.json'),
				JSON.stringify({
					claudeAiOauth: {
						accessToken: 'sk-ant-oat01-finto',
						refreshToken: 'sk-ant-ort01-finto',
						expiresAt: Date.now() + 30 * 24 * 3600 * 1000,
						scopes: ['user:inference', 'user:profile'],
						subscriptionType: 'pro',
						rateLimitTier: 'default_claude_ai'
					}
				})
			);
		}
		if (env.REASONANCE_E2E_ANTIGRAVITY === '1' || env.REASONANCE_E2E_ISTRUZIONI === '1') {
			const dir = join(pulito.HOME, '.gemini', 'antigravity-cli');
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, 'settings.json'), '{"modelProvider":"gemini"}\n');
			pulito.GEMINI_API_KEY = 'finta';
			pulito.GOOGLE_GEMINI_BASE_URL = 'http://127.0.0.1:18766';
		}
	}
	return pulito;
}

export const config = {
	runner: 'local',
	specs: ['./specs/**/*.e2e.js'],
	maxInstances: 1,
	capabilities: [
		{
			// tauri-driver instrada verso WebKitWebDriver su Linux e lancia questo binario.
			// #404: gli argomenti dell'avvio (`reasonance <cartella>`), solo per le prove che li chiedono (JSON, un array)
			'tauri:options': {
				application: APPLICATION,
				args: process.env.REASONANCE_E2E_ARGOMENTI
					? JSON.parse(process.env.REASONANCE_E2E_ARGOMENTI)
					: []
			}
		}
	],
	hostname: '127.0.0.1',
	port: PORTA_DRIVER,
	framework: 'mocha',
	reporters: ['spec'],
	logLevel: 'warn',
	// I run agentici opt-in (REASONANCE_E2E_AGENT) contengono turni di CLI reali: più respiro.
	mochaOpts: { ui: 'bdd', timeout: process.env.REASONANCE_E2E_AGENT ? 360_000 : 120_000 },

	// Avvia tauri-driver (proxy WebDriver) prima dei test e lo chiude alla fine.
	// Su Windows tauri-driver instrada verso msedgedriver (stessa versione della WebView2):
	// il percorso arriva da EDGE_DRIVER, oppure msedgedriver.exe dev'essere nel PATH.
	onPrepare: () => {
		const args = process.env.EDGE_DRIVER ? ['--native-driver', process.env.EDGE_DRIVER] : [];
		if (process.env.REASONANCE_E2E_PORTA_DRIVER)
			args.push('--port', String(PORTA_DRIVER), '--native-port', String(PORTA_DRIVER + 1));
		tauriDriver = spawn(resolve(homedir(), `.cargo/bin/tauri-driver${EXE}`), args, {
			env: ambientePulito(process.env),
			stdio: [null, process.stdout, process.stderr]
		});
	},
	// Il benvenuto del primo avvio (interfaccia/Cancello.svelte) si mostra una volta per profilo e copre l'app: gli
	// spec entrano come chi l'ha già visto. Il benvenuto stesso ha le sue prove (tests/cancello.test.ts, e2e/onboarding).
	before: async () => {
		const { browser } = await import('@wdio/globals');
		// `saveScreenshot` non crea le cartelle, e `screenshot-app-test/` è fuori da git: in un clone o in un worktree nuovo una prova che
		// salva una foto in `screenshot-app-test/376/` cadeva con «directory … doesn't exist» (9/12/2026, #405). Si crea qui, una volta
		// per tutte, e non in ogni prova.
		await browser.overwriteCommand('saveScreenshot', (originale, percorso) => {
			creaLaCartellaDellaFoto(percorso);
			return originale(percorso);
		});
		const visto = await browser.execute(() => localStorage.getItem('reasonance.benvenuto'));
		if (visto !== 'si') {
			await browser.execute(() => localStorage.setItem('reasonance.benvenuto', 'si'));
			await browser.refresh();
		}
	},
	// Al primo rosso una foto e il DOM di quel momento (#380): un giro rosso che non dice niente insegna a non fidarsi del rosso,
	// e le cause delle prove instabili si vedevano solo rilanciando. Vanno in `screenshot-app-test/rossi/` (fuori da git); se il
	// browser non c'è più (la pagina si è chiusa), la foto manca e la prova resta rossa per il suo motivo.
	afterTest: async (test, _contesto, { passed }) => {
		if (passed) return;
		try {
			const { browser } = await import('@wdio/globals');
			const cartella = resolve(import.meta.dirname, '../../../screenshot-app-test/rossi');
			mkdirSync(cartella, { recursive: true });
			const nome = `${test.parent ?? ''}-${test.title}`.replace(/[^a-z0-9]+/gi, '-').slice(0, 100);
			await browser.saveScreenshot(join(cartella, `${nome}.png`));
			const dom = await browser.execute(() => document.documentElement.outerHTML);
			writeFileSync(join(cartella, `${nome}.html`), dom);
		} catch {
			/* niente browser, niente foto */
		}
	},
	onComplete: () => {
		if (tauriDriver) tauriDriver.kill();
		if (ARCHIVIO_NOSTRO) {
			rmSync(process.env.REASONANCE_ARCHIVIO_DIR, { recursive: true, force: true });
		}
		if (REGISTRO_NOSTRO) {
			rmSync(process.env.REASONANCE_REGISTRO_DIR, { recursive: true, force: true });
		}
		if (PROFILI_NOSTRI) {
			rmSync(process.env.REASONANCE_PROFILI_DIR, { recursive: true, force: true });
		}
		if (CRASH_NOSTRI) {
			rmSync(process.env.REASONANCE_CRASH_DIR, { recursive: true, force: true });
		}
		if (MANIFEST_NOSTRO) {
			rmSync(dirname(process.env.REASONANCE_AGGIORNAMENTI_MANIFEST), {
				recursive: true,
				force: true
			});
		}
	}
};
