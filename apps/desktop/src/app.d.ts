// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface Platform {}
	}
}

// Import side-effect dei CSS (TS 6 li richiede tipizzati).
declare module '*.css';

export {};
