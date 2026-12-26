import { defineConfig, devices } from '@playwright/test';

// HEADED=1 → finestra Chromium visibile su Wayland, rallentata + video, per guardare i test dal vivo.
const headed = !!process.env.HEADED;
// La porta del server di prova: 1420 di serie (quella di Tauri). Con due worktree che provano insieme, E2E_PORTA ne dà
// un'altra a ciascuno: altrimenti il secondo riusa il server del primo e prova il codice dell'altro.
const porta = process.env.E2E_PORTA || '1420';
// Le prove girano sull'APP COMPILATA (`vite build` + `vite preview`), non sul server di sviluppo (17/12/2026). Il server di
// sviluppo manda ~240 moduli uno per uno a ogni pagina: a macchina carica la prima pagina passava i 5 s di `expect` e dava
// rossi a caso (la ragione del `--workers=1`), e il giro intero durava 70 minuti. Compilata, la stessa suite con 4 worker
// dura 17 minuti. La build va in `node_modules/.app-e2e` (REASONANCE_DIST): non in `build/`, che Tauri incorpora e che `pnpm collauda` confronta
// col binario. Si ricompila a ogni giro (mai riusare un server vecchio: proverebbe il codice di prima).
// E2E_SVILUPPO=1 → tutto sul server di sviluppo, come prima (per iterare su un file senza ricompilare).
const sviluppo = !!process.env.E2E_SVILUPPO;
const portaApp = process.env.E2E_PORTA_APP || '1430';
const APP_E2E = 'node_modules/.app-e2e';
const sullaSviluppo = `http://127.0.0.1:${porta}`;
const sullApp = sviluppo ? sullaSviluppo : `http://127.0.0.1:${portaApp}`;
// le prove che entrano nei moduli sorgente (`import('/src/…')`) esistono solo sul server di sviluppo
const SORGENTI = /aspetto\/livello-movimento\.spec\.ts/;
const MOVIMENTO_PIENO =
	/aspetto\/(movimento|uscita-finestre|comandi-del-turno|entrata-finestre|com-era-movimento|arrivo|livello-movimento|colonne-movimento|staccata-movimento|casa-progetto-movimento|misure-ritocchi-432-434|avvisi-dal-menu|movimento-441|arrivo-441|scorre-pila-441|quanto-resta-movimento|ora-in-basso-movimento|cambio-ai-movimento|cambio-ai-movimento-correzioni|mentre-lavora-movimento|chiave-movimento)\.spec\.ts/;

export default defineConfig({
	testDir: './e2e',
	// la prima pagina dopo l'avvio del server di sviluppo è fredda (Vite trasforma ~240 moduli alla prima richiesta): si
	// carica una volta prima delle prove, fuori dal tempo di ognuna (#409)
	globalSetup: './e2e/scalda-il-server.ts',
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? 'github' : 'list',
	use: {
		baseURL: sullApp,
		// la traccia (`E2E_TRACCIA=1`) tiene i passi, la rete e le foto di una prova caduta, ma registrare costa: con la traccia
		// sempre accesa, a macchina carica e con la pagina già scaldata, `scatti-collaudo` cadeva 5 giri su 6 al primo controllo
		// (la pagina non compariva entro i 5 s di attesa) invece di 0 su 6 senza traccia (#409). Si accende quando serve.
		trace: process.env.E2E_TRACCIA ? 'retain-on-failure' : 'on-first-retry',
		// di serie con meno movimento (porting, PIANO §3): le transizioni del design system non rendono le prove ballerine.
		// Il movimento pieno lo prova il suo progetto, qui sotto
		reducedMotion: 'reduce',
		headless: !headed,
		video: headed ? 'on' : 'off',
		launchOptions: headed ? { slowMo: 350, args: ['--ozone-platform=wayland'] } : {}
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'] },
			testIgnore: MOVIMENTO_PIENO
		},
		// le prove del movimento pieno (porting, passo 1): tempi e curve dai token, il FLIP, le transizioni; e, dal passo 6b,
		// l'uscita delle finestre col velo (che prova da sé anche meno movimento, i colori forzati e il telefono) e, dal passo 7,
		// i comandi del turno a passi (la loro dissolvenza e il ritardo di `pointer-events` sono il punto)
		{
			name: 'movimento-pieno',
			use: { ...devices['Desktop Chrome'], reducedMotion: 'no-preference' },
			testMatch: MOVIMENTO_PIENO,
			testIgnore: sviluppo ? undefined : SORGENTI
		},
		// le prove del movimento pieno che entrano nei moduli sorgente: sul server di sviluppo
		...(sviluppo
			? []
			: [
					{
						name: 'movimento-pieno-sorgenti',
						use: {
							...devices['Desktop Chrome'],
							reducedMotion: 'no-preference' as const,
							baseURL: sullaSviluppo
						},
						testMatch: SORGENTI
					}
				]),
		// WebKit = proxy del motore di Tauri su Linux/macOS (WebKitGTK/WKWebView). Opt-in
		// (E2E_WEBKIT=1): richiede le dipendenze di sistema di WebKit (in CI con --with-deps).
		...(process.env.E2E_WEBKIT
			? [
					{
						name: 'webkit',
						use: { ...devices['Desktop Safari'] },
						testIgnore: /aspetto\/movimento\.spec\.ts/
					}
				]
			: [])
	],
	webServer: [
		...(sviluppo
			? []
			: [
					{
						command: `pnpm exec vite build --logLevel warn && pnpm exec vite preview --port ${portaApp} --strictPort --host 127.0.0.1`,
						// SvelteKit ignora `--outDir`: la cartella dell'adattatore si sceglie con REASONANCE_DIST (vite.config.ts)
						env: { REASONANCE_DIST: APP_E2E },
						url: sullApp,
						reuseExistingServer: false,
						timeout: 300_000
					}
				]),
		{
			command: porta === '1420' ? 'pnpm dev' : `pnpm dev --port ${porta}`,
			url: sullaSviluppo,
			reuseExistingServer: !process.env.CI,
			timeout: 120_000
		}
	]
});
