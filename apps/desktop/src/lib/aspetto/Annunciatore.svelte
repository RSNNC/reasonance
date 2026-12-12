<!--
	L'annunciatore (#379): una regione viva che c'è sempre, così il primo annuncio non si perde; le frasi si aggiungono e
	poi si tolgono (`annuncia()` in src/lib/annunci.svelte.ts). Non si vede: è solo per il lettore di schermo.
-->
<script lang="ts">
	import { annunci } from '../annunci.svelte';
</script>

<div class="solo-lettore" aria-live="polite" aria-relevant="additions" data-annunciatore>
	{#each annunci as a (a.id)}<p>{a.testo}</p>{/each}
</div>
