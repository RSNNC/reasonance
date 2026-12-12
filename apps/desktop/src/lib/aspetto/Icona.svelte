<!--
	L'icona del design system (le icone di percorso/index.html, in icone.svg). Di serie decorativa (aria-hidden): il nome
	lo dà il comando che la contiene. `grande` usa la misura grande dei token (.icona-grande).
-->
<script lang="ts">
	import { SIMBOLI, type NomeIcona } from './icone';

	let {
		nome,
		grande = false,
		etichetta,
		classe
	}: {
		nome: NomeIcona;
		grande?: boolean;
		/** Solo se l'icona da sola dice qualcosa che non è scritto accanto. */
		etichetta?: string | undefined;
		/** Una classe in più del disegno (per esempio `registro__freccia`). */
		classe?: string | undefined;
	} = $props();

	const simbolo = $derived(SIMBOLI.get(nome));
</script>

{#if simbolo}
	<svg
		class="{grande ? 'icona-grande' : 'icona'}{classe ? ` ${classe}` : ''}"
		viewBox={simbolo.viewBox}
		focusable="false"
		role={etichetta ? 'img' : undefined}
		aria-label={etichetta}
		aria-hidden={etichetta ? undefined : 'true'}
		data-icona={nome}
	>
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- il disegno viene dal foglio delle icone del design system, copiato con la sua impronta (ORIGINE.json), non da fuori -->
		{@html simbolo.disegno}
	</svg>
{/if}
