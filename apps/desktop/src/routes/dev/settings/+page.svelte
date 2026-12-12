<script lang="ts">
	// Banco di prova delle Impostazioni (e2e, nel browser): la finestra vera, aperta da sola; chiusa, un pulsante la
	// riapre.
	import Comando from '#lib/aspetto/Comando.svelte';
	import Impostazioni from '#lib/interfaccia/Impostazioni.svelte';
	import { ui } from '#lib/lavoro/stato.svelte.js';

	ui.apriImpostazioni('ai');
</script>

<main class="banco">
	{#if !ui.impostazioni.aperta}
		<p>Impostazioni chiuse.</p>
		<Comando onclick={() => ui.apriImpostazioni()}>Apri le Impostazioni</Comando>
	{/if}
</main>
<Impostazioni />

<style>
	.banco {
		display: grid;
		place-content: center;
		gap: 12px;
		height: 100vh;
		text-align: center;
	}
</style>
