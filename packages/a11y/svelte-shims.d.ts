// Permette di importare componenti `*.svelte` dentro i file `.ts` (es. i test fixture)
// in un pacchetto non-SvelteKit.
declare module '*.svelte' {
	import type { Component } from 'svelte';
	const component: Component<Record<string, unknown>>;
	export default component;
}
