import { defineConfig, devices } from '@playwright/test';

// HEADED=1 → finestra Chromium visibile su Wayland, rallentata + video, per guardare i test dal vivo.
const headed = !!process.env.HEADED;
// La porta del server di prova: 1420 di serie (quella di Tauri). Con due worktree che provano insieme, E2E_PORTA ne dà
// un'altra a ciascuno: altrimenti il secondo riusa il server del primo e prova il codice dell'altro.
const porta = process.env.E2E_PORTA || '1420';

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
		baseURL: `http://127.0.0.1:${porta}`,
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
			testIgnore:
				/aspetto\/(movimento|uscita-finestre|comandi-del-turno|entrata-finestre|com-era-movimento|arrivo|livello-movimento|colonne-movimento)\.spec\.ts/
		},
		// le prove del movimento pieno (porting, passo 1): tempi e curve dai token, il FLIP, le transizioni; e, dal passo 6b,
		// l'uscita delle finestre col velo (che prova da sé anche meno movimento, i colori forzati e il telefono) e, dal passo 7,
		// i comandi del turno a passi (la loro dissolvenza e il ritardo di `pointer-events` sono il punto)
		{
			name: 'movimento-pieno',
			use: { ...devices['Desktop Chrome'], reducedMotion: 'no-preference' },
			testMatch:
				/aspetto\/(movimento|uscita-finestre|comandi-del-turno|entrata-finestre|com-era-movimento|arrivo|livello-movimento|colonne-movimento)\.spec\.ts/
		},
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
	webServer: {
		command: porta === '1420' ? 'pnpm dev' : `pnpm dev --port ${porta}`,
		url: `http://127.0.0.1:${porta}`,
		reuseExistingServer: !process.env.CI,
		timeout: 120_000
	}
});
