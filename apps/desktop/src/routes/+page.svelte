<script lang="ts">
	import App from '#lib/interfaccia/App.svelte';
	import Cancello from '#lib/interfaccia/Cancello.svelte';
	import { apriArchivio } from '#lib/chat/archivio.js';
	import { m } from '#lib/paraglide/messages.js';

	// Nell'app vera le chat si leggono dall'archivio su disco subito, mentre il cancello sonda le AI (#308 P-03).
	// Fuori da Tauri `apriArchivio` è `null` e l'app usa localStorage.
	const archivio = apriArchivio();
</script>

<Cancello>
	{#if archivio}
		{#await archivio.carico then carico}
			<App archivio={archivio.archivio} {carico} />
		{:catch errore}
			<!-- `carica()` non dovrebbe mai rifiutare; se succede, l'app si apre lo stesso e lo dice. -->
			<App
				archivio={archivio.archivio}
				carico={{
					chats: [],
					avviso: m.chat_archivio_pagina_non_si_legge({ dettaglio: String(errore) })
				}}
			/>
		{/await}
	{:else}
		<App />
	{/if}
</Cancello>
