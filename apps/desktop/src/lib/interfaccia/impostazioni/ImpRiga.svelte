<!--
	Una riga delle Impostazioni (design system, componenti/impostazioni.css e primo.css, `.imp-riga`; `percorso-v1.3`,
	#imp-…): il nome, sotto in grigio che cosa fa, a destra il comando. Quando lo spazio non basta (finestra stretta,
	testo grande) il comando va a capo, mai fuori. `dopo` è ciò che segue la nota (uno stato, un avviso: `.imp-riga__dopo`
	se è una cosa da fare) e `sotto` ciò che occupa tutta la larghezza (il pacchetto voce). `notaLunga`: la nota va su più righe e
	il comando è un interruttore (`.imp-riga--nota-lunga`, `percorso-v1.8.19`): il nome parte da `--nota-minima` e cresce, e
	l'interruttore resta a destra invece di cadere sotto, solo, a sinistra.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		titolo,
		idTitolo,
		spiegazione,
		controllo,
		dopo,
		sotto,
		notaLunga = false
	}: {
		titolo: string;
		/** L'id del nome, per un `<label for>` o un `aria-labelledby`. */
		idTitolo?: string | undefined;
		spiegazione?: Snippet | undefined;
		controllo?: Snippet | undefined;
		dopo?: Snippet | undefined;
		sotto?: Snippet | undefined;
		notaLunga?: boolean;
	} = $props();
</script>

<div class="imp-riga" class:imp-riga--pacchetto={!!sotto} class:imp-riga--nota-lunga={notaLunga}>
	<span class="imp-riga__nome"
		><span id={idTitolo}>{titolo}</span>{#if spiegazione}<span class="imp-riga__nota"
				>{@render spiegazione()}</span
			>{/if}</span
	>
	{#if controllo}<span class="imp-riga__comandi">{@render controllo()}</span>{/if}
	{#if sotto}{@render sotto()}{/if}
	{#if dopo}{@render dopo()}{/if}
</div>
