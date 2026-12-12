<!--
	La barra della finestra (design system, componenti/barra-titolo.css): la disegna l'app, perché su Linux Wayland il
	sistema non la dà. Dice dove si è (Reasonance) e porta le Impostazioni (Ctrl + ,) e, nell'app vera, Riduci,
	Ingrandisci e Chiudi. I comandi del lavoro stanno nel lavoro. Si trascina da ogni parte vuota
	(`data-tauri-drag-region` non si eredita); il doppio clic ingrandisce. Al telefono non c'è (lo dice il foglio).
-->
<script lang="ts">
	import Icona from '../aspetto/Icona.svelte';
	import { inTauri } from '../transport/cli';
	import { m } from '../paraglide/messages.js';

	let { onImpostazioni }: { onImpostazioni?: (() => void) | undefined } = $props();

	const tauri = inTauri();
	async function finestra() {
		const { getCurrentWindow } = await import('@tauri-apps/api/window');
		return getCurrentWindow();
	}
	const riduci = async () => (await finestra()).minimize();
	const ingrandisci = async () => (await finestra()).toggleMaximize();
	const chiudi = async () => (await finestra()).close();
</script>

<!-- Il doppio clic che ingrandisce è un gesto del mouse ridondante con «Ingrandisci»: banner, non controllo. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<header class="barra-titolo" data-tauri-drag-region ondblclick={tauri ? ingrandisci : undefined}>
	<span class="barra-titolo__marchio" data-tauri-drag-region>Reasonance</span>
	<button
		type="button"
		class="comando comando--discreto barra-titolo__impostazioni"
		aria-haspopup="dialog"
		title={m.app_barra_impostazioni_titolo()}
		disabled={!onImpostazioni}
		onclick={onImpostazioni}
		><Icona nome="impostazioni" /><span>{m.app_barra_impostazioni()}</span></button
	>
	{#if tauri}
		<div class="barra-titolo__finestra" role="group" aria-label={m.app_barra_finestra()}>
			<button
				type="button"
				aria-label={m.app_barra_riduci()}
				title={m.app_barra_riduci()}
				onclick={riduci}><Icona nome="riduci" /></button
			>
			<button
				type="button"
				aria-label={m.app_barra_ingrandisci()}
				title={m.app_barra_ingrandisci()}
				onclick={ingrandisci}><Icona nome="ingrandisci" /></button
			>
			<button
				type="button"
				aria-label={m.app_barra_chiudi()}
				title={m.app_barra_chiudi()}
				data-chiudi
				onclick={chiudi}><Icona nome="chiudi" /></button
			>
		</div>
	{/if}
</header>

<style>
	/* la barra sta sopra i bordi trascinabili della finestra (BordiFinestra), come prima */
	.barra-titolo {
		position: relative;
		z-index: 100; /* sopra ogni foglio del disegno (al più 50) */
	}
</style>
