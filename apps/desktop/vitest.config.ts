import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';

// Component test in browser reale (plain svelte, niente SvelteKit: le componenti shell
// non usano moduli $app, così sono testabili isolatamente).
export default defineConfig({
	plugins: [svelte()],
	// Pre-bundla i dep esterni che entrano nel grafo dei test: evita che vite ri-ottimizzi
	// a metà run (ricarica del grafo → "failed to fetch module" sui file caricati). In F1b
	// `@tauri-apps/api/core` entra a runtime via TauriAdapter (prima era solo type-only).
	optimizeDeps: {
		include: [
			'@tauri-apps/api/core',
			'@tauri-apps/api/event',
			'@tauri-apps/api/window',
			// la cartella dei progetti di serie, nelle Impostazioni (#392): entra nel grafo con `project-client.ts`
			'@tauri-apps/api/path',
			// import dinamico della finestra staccata («Riportala qui», porting passo 3): pre-bundle, come sotto
			'@tauri-apps/api/webviewWindow',
			'@tauri-apps/plugin-process',
			// import dinamico di `apriNelBrowser` (#430, `tests/apri-nel-browser.test.ts`): senza, il primo giro intero lo
			// ri-ottimizzava a metà e le sue prove cadevano (17/12/2026)
			'@tauri-apps/plugin-opener',
			// Import dinamico nel Composer (#58 fallback clipboard): pre-bundle per evitare che
			// Vite ri-ottimizzi a metà run e ricarichi i moduli (flake «Failed to fetch»).
			'@tauri-apps/plugin-clipboard-manager'
		]
	},
	test: {
		setupFiles: ['./tests/setup.ts'],
		browser: {
			enabled: true,
			provider: playwright(),
			headless: true,
			instances: [{ browser: 'chromium' }]
		},
		include: ['tests/**/*.test.ts']
	}
});
