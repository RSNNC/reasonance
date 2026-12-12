<!--
	Un gruppo di righe delle Impostazioni (design system, componenti/primo.css, `.imp-gruppo`): l'etichetta piccola in
	grigio, poi le righe divise dal loro filetto.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { etichetta, children }: { etichetta: string; children: Snippet } = $props();
	const id = $props.id();
</script>

<section class="imp-pannello" aria-labelledby={id}>
	<div class="imp-gruppo"><p {id}>{etichetta}</p></div>
	{@render children()}
</section>
