<!--
	La pagina in una finestra sua (design system, primo.css «La finestra staccata»; luogo 18, D5). Nell'app è una finestra
	del sistema, con la sua barra: dentro, «Indica una parte», la nota «La richiesta va nella chat di …» e la pagina, la
	stessa del risultato (risultato/Pagina.svelte, con il taglio e la cornice). Le parti indicate qui non restano qui:
	`onParte` le manda al campo della domanda della chat da cui la pagina viene. Niente comandi del browser dell'AI e niente
	foto per la casa: restano alla finestra principale.
-->
<script lang="ts">
	import Icona from '../../aspetto/Icona.svelte';
	import Pagina from './Pagina.svelte';
	import type { ElementContext } from '../../preview/messages';
	import type { PreviewStore } from '../../preview/previewStore.svelte';
	import { m } from '../../paraglide/messages.js';
	import { SEGNO, dividi } from '../Frase.svelte';

	let {
		store,
		nome,
		onParte
	}: {
		store: PreviewStore;
		/** Il nome del progetto della chat: «La richiesta va nella chat di …». */
		nome: string;
		/** Una parte indicata (`true`) o tolta (`false`) nella pagina. */
		onParte: (parte: ElementContext, indicata: boolean) => void;
	} = $props();

	const nota = dividi(m.risultato_staccata_nota_di({ nome: SEGNO }));

	// le parti nuove e quelle tolte, una per una, verso il campo della chat
	let prima: ElementContext[] = [];
	$effect(() => {
		const adesso = $state.snapshot(store.selected) as ElementContext[];
		for (const p of adesso) {
			const era = prima.find((q) => q.selector === p.selector);
			if (!era || era.comment !== p.comment || era.screenshot !== p.screenshot) onParte(p, true);
		}
		for (const q of prima) if (!adesso.some((p) => p.selector === q.selector)) onParte(q, false);
		prima = adesso;
	});
</script>

<main class="staccata-sistema">
	<div class="staccata__testa">
		<button
			type="button"
			class="comando comando--discreto"
			data-indica-staccata
			aria-pressed={store.mode === 'select'}
			aria-disabled={!store.ready || undefined}
			title={store.ready ? undefined : m.risultato_staccata_quando_pagina()}
			onclick={() => store.ready && store.toggleSelect()}
			><Icona nome="indica" />{m.risultato_staccata_indica()}</button
		>
		<p class="staccata__nota">
			{#if nome}{nota[0]}<b>{nome}</b>{nota[1]}{:else}{m.risultato_staccata_nota()}{/if}
		</p>
	</div>
	<div class="staccata__posto">
		<div class="anteprima__finestra">
			<Pagina {store} pilota={false} />
		</div>
	</div>
</main>

<style>
	/* nell'app la finestra è del sistema: prende tutta la sua finestra, con il fondo della finestra disegnata */
	.staccata-sistema {
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		block-size: 100%;
		background: var(--c-superficie-sopra);
	}
	.staccata__posto {
		padding-block-start: 0;
	}
</style>
