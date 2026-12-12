<script lang="ts">
	// Il cancello con un'app finta dentro: la prova guarda che cosa passa e che cosa resta fermo. Come la finestra vera,
	// l'app finta disegna il primo avvio al posto del suo corpo quando il cancello è sopra.
	import Cancello from '../../src/lib/interfaccia/Cancello.svelte';
	import { ui } from '../../src/lib/lavoro/stato.svelte';
</script>

<Cancello
	>{#if ui.cancello && ui.primoAvvio}{@render ui.primoAvvio()}{/if}
	<main>
		<p>Dentro l'app</p>
		<button type="button">Un tasto dell'app</button>
	</main></Cancello
>
