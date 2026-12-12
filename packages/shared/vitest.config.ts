import { defineConfig } from 'vitest/config';

// Logica pura (modello/validazione/operazioni spec.json) → ambiente node, niente browser.
export default defineConfig({
	test: {
		include: ['tests/**/*.test.ts']
	}
});
