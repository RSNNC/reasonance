import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

/**
 * Flat ESLint config per il monorepo.
 * - JS/TS consigliati + Svelte (flat) + prettier (disattiva le regole di stile).
 * - Il parser dei file .svelte usa il parser TypeScript.
 */
export default ts.config(
	{
		ignores: [
			// worktree git locali (copie di altri branch): non sono l'albero da lintare
			'.worktrees/',
			'**/build/',
			'**/dist/',
			'**/.svelte-kit/',
			'**/node_modules/',
			'**/target/',
			'**/coverage/',
			'**/playwright-report/',
			'**/test-results/',
			'**/e2e-tauri/',
			// le foto e i file di appoggio delle prove (gitignored, `screenshot-app-test/`): non sono codice del progetto
			'**/screenshot-app-test/',
			'**/src/lib/paraglide/',
			// SnapDOM già montato (lo scatto della regione nell'anteprima, #222): codice di terzi, non si controlla
			'**/src/lib/preview/vendor/',
			// i dati di pdf.js serviti dal bundle (#388): copia di sola lettura di codice di terzi
			'**/static/pdfjs/'
		]
	},
	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs.recommended,
	prettier,
	...svelte.configs.prettier,
	{
		languageOptions: {
			globals: { ...globals.browser, ...globals.node }
		},
		rules: {
			// Onora la convenzione del prefisso `_` per argomenti/variabili volutamente inutilizzati.
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }
			]
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				parser: ts.parser
			}
		}
	}
);
