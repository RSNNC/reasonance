<!--
	Una riga delle AI (design system, componenti/primo.css, .ai-riga; `percorso-v1.3`, #primo-avvio e #imp-ai): il punto con
	lo stato, il nome con lo stato in parole, a destra il comando. Lo stesso pezzo nel primo avvio e nelle Impostazioni ·
	La tua AI. Gli stati del punto: `cerca` respira, `pronta` è piena nell'accento, `accesso` ha l'anello dell'accento,
	`vecchia` e `manca` restano un filetto.
-->
<script lang="ts" module>
	export type StatoAi = 'cerca' | 'pronta' | 'accesso' | 'vecchia' | 'manca';
	/** L'ordine a ricerca finita (P1): pronte, da collegare, da aggiornare, in ricerca, mancanti. */
	export const ORDINE: Record<StatoAi, number> = {
		pronta: 0,
		accesso: 1,
		vecchia: 2,
		cerca: 3,
		manca: 4
	};
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		nome,
		stato,
		frase,
		azione,
		dopo
	}: {
		nome: string;
		stato: StatoAi;
		/** Lo stato in parole («Trovata e collegata.», «La cerco…»). */
		frase: string;
		azione?: Snippet | undefined;
		/** La riga sotto, quando serve («Non vedo ancora l'accesso…»). */
		dopo?: Snippet | undefined;
	} = $props();
</script>

<li class="ai-riga" data-stato={stato} data-ai={nome}>
	<span class="ai-riga__punto" aria-hidden="true"></span>
	<span class="ai-riga__nome"><b>{nome}</b><span class="ai-riga__stato">{frase}</span></span>
	<span class="ai-riga__azione"
		>{#if azione}{@render azione()}{/if}</span
	>
	{#if dopo}{@render dopo()}{/if}
</li>
