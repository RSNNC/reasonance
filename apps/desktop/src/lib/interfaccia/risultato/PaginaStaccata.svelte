<!--
	La pagina in una finestra sua (design system, primo.css «La finestra staccata»; luogo 18, D5). Nell'app è una finestra
	del sistema, con la sua barra: dentro, «Indica una parte», la nota «La richiesta va nella chat di …» e la pagina, la
	stessa del risultato (risultato/Pagina.svelte, con il taglio e la cornice). Le parti indicate qui non restano qui:
	`onParte` le manda al campo della domanda della chat da cui la pagina viene. Niente comandi del browser dell'AI e niente
	foto per la casa: restano alla finestra principale.

	La finestra si chiude da sé, sempre (#428): dove il sistema non le disegna una barra (KDE su Wayland senza decorazioni, un
	gestore a tasselli) la via del ritorno sta nella sua testata, «Riportala nel risultato», in fondo a destra dopo la nota. Lo
	fanno anche Esc (se «Indica una parte» è acceso, Esc prima lo spegne) e Ctrl W (⌘W), anche con il fuoco dentro la pagina del
	sito: lì il tasto lo prende il ponte e lo dice a `Pagina` (`onTasto`). `onRiporta` lo dice alla finestra principale, che
	chiude questa, riporta la pagina nel risultato, si porta davanti e dà il fuoco.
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
		onParte,
		onRiporta
	}: {
		store: PreviewStore;
		/** Il nome del progetto della chat: «La richiesta va nella chat di …». */
		nome: string;
		/** Una parte indicata (`true`) o tolta (`false`) nella pagina. */
		onParte: (parte: ElementContext, indicata: boolean) => void;
		/** «Riportala nel risultato»: il comando nella testata, Esc, Ctrl W o ⌘W. */
		onRiporta: () => void;
	} = $props();

	const nota = dividi(m.risultato_staccata_nota_di({ nome: SEGNO }));

	/**
	 * Esc, se «Indica una parte» è spento (se è acceso lo spegne `Pagina`, e solo il secondo Esc riporta), e Ctrl W / ⌘W. Con il
	 * fuoco dentro il sito li dice il ponte (`onTasto`): il fuoco in una pagina di un'altra origine non arriva a questa finestra.
	 */
	function tasti(e: KeyboardEvent): void {
		if (e.defaultPrevented || e.isComposing) return;
		const chiudi =
			(e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'w';
		if (e.key === 'Escape' ? store.mode === 'select' : !chiudi) return;
		e.preventDefault();
		if (!e.repeat) onRiporta();
	}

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

<svelte:window onkeydown={tasti} />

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
		<div class="staccata__fine">
			<p class="staccata__nota">
				{#if nome}{nota[0]}<b>{nome}</b>{nota[1]}{:else}{m.risultato_staccata_nota()}{/if}
			</p>
			<button
				type="button"
				class="comando"
				data-riporta
				aria-keyshortcuts="Escape Control+W Meta+W"
				title={m.risultato_staccata_riporta_titolo()}
				onclick={onRiporta}><Icona nome="indietro" />{m.risultato_staccata_riporta()}</button
			>
		</div>
	</div>
	<div class="staccata__posto">
		<div class="anteprima__finestra">
			<Pagina {store} pilota={false} onTasto={onRiporta} />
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
