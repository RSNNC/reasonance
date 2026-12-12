<script lang="ts">
	/** «Apri un terminale, scrivi `codex login` e fai l'accesso…» (#351): la frase di «Collega» di una CLI, intera (#383). */
	import type { CliId } from '../transport/cli';
	import { comeSiCollega } from '../transport/collegare';

	let { cli }: { cli: CliId } = $props();
</script>

{#each comeSiCollega(cli) as p, i (i)}{#if typeof p === 'string'}{p}{:else}<code>{p.codice}</code
		>{/if}{/each}
