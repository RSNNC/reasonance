import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';

// Vitest Browser Mode: i component test girano in un browser REALE (Chromium via Playwright),
// così target-size, focus, forced-colors e reflow sono misurati su layout vero (non jsdom).
export default defineConfig({
	plugins: [svelte()],
	test: {
		browser: {
			enabled: true,
			provider: playwright(),
			headless: true,
			instances: [{ browser: 'chromium' }]
		},
		include: ['tests/**/*.test.ts']
	}
});
