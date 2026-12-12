import { defineConfig } from 'vitest/config';

// Logica pura → ambiente node (niente browser).
export default defineConfig({
	test: {
		include: ['tests/**/*.test.ts']
	}
});
