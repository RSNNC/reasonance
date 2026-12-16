<!--
	La testata della conversazione (design system, componenti/composizione.css): il nome del progetto, che apre il suo
	menu (chat nuova, i progetti, tutte le chat, le Impostazioni), e la frase che è anche la configurazione: «Lavoriamo
	nella cartella … con …». La cartella apre «Dove lavoriamo», l'AI apre «Chi lavora con te». Si riconoscono dal filetto
	puntinato sotto, che diventa pieno al passaggio. Al telefono «La pagina» apre il risultato a tutto schermo.
-->
<script lang="ts">
	import Icona from '../../aspetto/Icona.svelte';
	import { m } from '../../paraglide/messages.js';
	import { SEGNI, pezzi } from '../Frase.svelte';
	import LivelloInFrase from './LivelloInFrase.svelte';

	let {
		progetto,
		cartella,
		ai,
		livello = '',
		menuProgetto = false,
		menuCartella = false,
		menuAi = false,
		anteprima = false,
		ancoraProgetto = $bindable(),
		ancoraCartella = $bindable(),
		ancoraAi = $bindable(),
		onProgetto,
		onCartella,
		onAi,
		onAnteprima
	}: {
		/** Il nome del progetto («Nuova chat» nella casa). */
		progetto: string;
		/** Il nome della cartella; vuoto = una cartella nuova. */
		cartella: string;
		ai: string;
		/** Il livello di ragionamento scelto (#417), dopo il nome dell'AI; vuoto = Automatico, non dice niente. */
		livello?: string;
		menuProgetto?: boolean;
		menuCartella?: boolean;
		menuAi?: boolean;
		/** C'è un risultato da aprire (al telefono). */
		anteprima?: boolean;
		ancoraProgetto?: HTMLElement | undefined;
		ancoraCartella?: HTMLElement | undefined;
		ancoraAi?: HTMLElement | undefined;
		onProgetto: () => void;
		onCartella: () => void;
		onAi: () => void;
		onAnteprima?: (() => void) | undefined;
	} = $props();

	/** «Lavoriamo nella cartella … con …»: la cartella e l'AI sono comandi dentro la frase, nell'ordine della lingua. */
	const dove = $derived(
		pezzi(
			(cartella ? m.conversazione_testata_dove_cartella : m.conversazione_testata_dove_nuova)({
				cartella: SEGNI[0],
				ai: SEGNI[1]
			})
		)
	);
</script>

<section class="conversazione__testa" aria-label={m.conversazione_testata_chat()}>
	<div class="conversazione__progetto">
		<h1>
			<button
				type="button"
				class="testata__progetto"
				bind:this={ancoraProgetto}
				aria-haspopup="dialog"
				aria-expanded={menuProgetto}
				onclick={onProgetto}><span>{progetto}</span><Icona nome="giu" /></button
			>
		</h1>
		{#if anteprima && onAnteprima}
			<button type="button" class="comando comando--discreto solo-telefono" onclick={onAnteprima}
				><Icona nome="occhio" />{m.conversazione_testata_la_pagina()}</button
			>
		{/if}
	</div>
	<p class="conversazione__dove">
		{#each dove as p, i (i)}
			{#if p.segno === 0}
				<button
					type="button"
					class="testata__scelta"
					bind:this={ancoraCartella}
					aria-haspopup="dialog"
					aria-expanded={menuCartella}
					onclick={onCartella}>{cartella || m.conversazione_testata_cartella_nuova()}</button
				>
			{:else if p.segno === 1}
				<button
					type="button"
					class="testata__scelta"
					bind:this={ancoraAi}
					aria-haspopup="dialog"
					aria-expanded={menuAi}
					onclick={onAi}>{ai}<LivelloInFrase {livello} /></button
				>
			{:else}{p.testo}{/if}
		{/each}
	</p>
</section>
