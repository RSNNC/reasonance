import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { defineConfig, searchForWorkspaceRoot } from 'vite';

export default defineConfig({
	plugins: [
		// i18n Paraglide: compila messages/*.json → src/lib/paraglide (generato, non versionato).
		// Strategia locale: scelta salvata (localStorage) poi lingua base (it). `preferredLanguage`
		// (rilevamento da navigator) NON è attivo di proposito finché la UI non è tradotta, per non
		// mostrare a un utente con OS in altra lingua una interfaccia mista. Vedi NFR6.
		paraglideVitePlugin({
			project: './project.inlang',
			outdir: './src/lib/paraglide',
			strategy: ['localStorage', 'baseLocale']
		}),

		sveltekit({
			preprocess: vitePreprocess(),
			// SPA statica per Tauri: nessun server, fallback su index.html. La cartella di uscita è `build/` (quella che Tauri
			// incorpora); le prove nel browser compilano altrove (`REASONANCE_DIST`, playwright.config.ts), altrimenti la dist
			// sarebbe più nuova del binario e `pnpm collauda` salterebbe l'app vera (17/12/2026)
			adapter: adapter({
				fallback: 'index.html',
				pages: process.env.REASONANCE_DIST || 'build',
				assets: process.env.REASONANCE_DIST || 'build'
			})
		})
	],
	clearScreen: false,
	// Host/porta fissi attesi da Tauri (devUrl) e dagli e2e Playwright.
	// host 127.0.0.1 forza IPv4 (default 'localhost' può risolvere a ::1).
	server: {
		host: '127.0.0.1',
		port: 1420,
		strictPort: true,
		// Consenti a Vite di servire i file dei pacchetti della repo (packages/).
		fs: { allow: [searchForWorkspaceRoot(process.cwd())] }
	}
});
