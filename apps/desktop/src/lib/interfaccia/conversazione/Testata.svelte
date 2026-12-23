<!--
	La testata della conversazione (design system, componenti/composizione.css): il nome del progetto, che apre il suo
	menu (chat nuova, i progetti, tutte le chat, le Impostazioni), e la frase che è anche la configurazione: «Lavoriamo
	nella cartella … con …». La cartella apre «Dove lavoriamo», l'AI apre «Chi lavora con te». Si riconoscono dal filetto
	puntinato sotto, che diventa pieno al passaggio. Al telefono «La pagina» apre il risultato a tutto schermo.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { durata, ridotto, token } from '../../aspetto/movimento';
	import { TASTI, segnoNovita } from '../../aspetto/colonne.svelte';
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
		soloCartella = false,
		nascosto = false,
		novita = false,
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
		/** La cartella è fatta di documenti e non ha una pagina (#436): il comando dice «La cartella», che è ciò che apre. */
		soloCartella?: boolean;
		/** Il risultato è nascosto (al computer, #418): «La pagina» è il comando che lo riapre. */
		nascosto?: boolean;
		/** Col risultato nascosto c'è qualcosa di nuovo da guardare: il segno su «La pagina» (#418). */
		novita?: boolean;
		ancoraProgetto?: HTMLElement | undefined;
		ancoraCartella?: HTMLElement | undefined;
		ancoraAi?: HTMLElement | undefined;
		onProgetto: () => void;
		onCartella: () => void;
		onAi: () => void;
		onAnteprima?: (() => void) | undefined;
	} = $props();

	/**
	 * Il nome dell'AI nella frase cambia sfumando (#345, `percorso-v1.8.45`): sfuma fuori, il nome nuovo sfuma dentro, nello stesso tempo in cui
	 * arriva la riga del cambio (`--t-rapido` per ognuna delle due metà). Con meno movimento cambia e basta.
	 */
	let nomeVisto = $state(untrack(() => ai));
	let nomeEl = $state<HTMLElement>();
	$effect(() => {
		const nuovo = ai;
		untrack(() => {
			if (nuovo === nomeVisto) return;
			if (ridotto() || !nomeEl) {
				nomeVisto = nuovo;
				return;
			}
			const t = durata('--t-rapido');
			nomeEl.animate([{ opacity: 1 }, { opacity: 0 }], {
				duration: t,
				easing: token('--curva-sfuma-via')
			}).onfinish = () => {
				nomeVisto = nuovo;
				void tick().then(() =>
					nomeEl?.animate([{ opacity: 0 }, { opacity: 1 }], {
						duration: t,
						easing: token('--curva-dissolvenza')
					})
				);
			};
		});
	});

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
			<!-- al telefono apre il risultato a tutto schermo; col risultato nascosto, al computer, lo riapre al suo posto (#418);
			     se c'è qualcosa di nuovo il comando prende il filetto e un punto nell'accento, e il suo nome lo dice -->
			<button
				type="button"
				class="comando comando--discreto solo-telefono"
				data-apri-anteprima
				data-novita={novita || undefined}
				aria-label={novita ? m.risultato_pagina_novita() : undefined}
				title={nascosto ? m.risultato_mostra_scorciatoia({ tasti: TASTI }) : undefined}
				onclick={onAnteprima}
				>{#if novita}<span class="novita" use:segnoNovita></span>{/if}<Icona
					nome="occhio"
				/>{soloCartella
					? m.app_palco_vista_cartella()
					: m.conversazione_testata_la_pagina()}</button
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
					onclick={onAi}
					><span data-nome-ai bind:this={nomeEl}>{nomeVisto}</span><LivelloInFrase
						{livello}
					/></button
				>
			{:else}{p.testo}{/if}
		{/each}
	</p>
</section>
