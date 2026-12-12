<!--
	«Dove lavoriamo» (design system, #menu-cartella): sale dalla cartella nella frase della testata. In una chat nuova si
	sceglie: una cartella nuova (al primo invio si chiede come chiamarla), un progetto che hai già, o un'altra cartella del
	computer (solo nell'app vera, col selettore del sistema). Una chat cominciata resta nella sua cartella: lì si può solo
	mostrarla nel gestore dei file.
-->
<script lang="ts">
	import Menu from '../../aspetto/Menu.svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import type { Progetto } from '../../shell/progetti';
	import { m } from '../../paraglide/messages.js';

	let {
		aperto = $bindable(false),
		ancora,
		cominciata = false,
		cartella = '',
		progetti,
		scelta,
		onScegli,
		onApri,
		onMostra
	}: {
		aperto?: boolean;
		ancora?: HTMLElement | undefined;
		/** La chat è cominciata: la cartella resta quella. */
		cominciata?: boolean;
		/** Il nome tecnico della cartella della chat (con i trattini): qui, a un clic, e non nel titolo (D10). */
		cartella?: string;
		progetti: readonly Progetto[];
		/** La cartella scelta; vuota = una cartella nuova. */
		scelta: string;
		onScegli: (cartella: string) => void;
		/** Il selettore del sistema (solo nell'app vera). */
		onApri?: (() => void) | undefined;
		/** Mostra la cartella nel gestore dei file del computer (solo nell'app vera). */
		onMostra?: (() => void) | undefined;
	} = $props();

	function scegli(c: string): void {
		onScegli(c);
		aperto = false;
		ancora?.focus({ preventScroll: true });
	}
</script>

<Menu bind:aperto {ancora} etichetta={m.menu_dove_titolo()} ruolo="dialog" id="menu-cartella">
	<p class="menu__titolo">{m.menu_dove_titolo()}</p>
	{#if cominciata}
		<p class="menu__frase">{m.menu_dove_cominciata()}</p>
		{#if onMostra}
			<button
				type="button"
				class="menu__voce"
				onclick={() => {
					aperto = false;
					onMostra();
				}}
				><span
					><b>{m.menu_dove_mostra()}</b>{#if cartella}<span class="menu__stato file"
							>{cartella}</span
						>{/if}<span class="menu__stato">{m.menu_dove_mostra_frase()}</span></span
				></button
			>
		{/if}
	{:else}
		<div role="radiogroup" aria-label={m.menu_dove_cartella_nuova_chat()}>
			<button
				type="button"
				role="radio"
				aria-checked={scelta === ''}
				class="menu__voce"
				onclick={() => scegli('')}
				><span
					><b>{m.menu_dove_cartella_nuova()}</b><span class="menu__stato"
						>{m.menu_dove_cartella_nuova_frase()}</span
					></span
				><Icona nome="spunta" /></button
			>
			{#if progetti.length}
				<p class="menu__gruppo">{m.menu_dove_progetto_gia()}</p>
				{#each progetti as p (p.cartella)}
					<button
						type="button"
						role="radio"
						aria-checked={p.cartella === scelta}
						class="menu__voce"
						onclick={() => scegli(p.cartella)}
						><span><b>{p.nome}</b></span><Icona nome="spunta" /></button
					>
				{/each}
			{/if}
			{#if onApri}
				<button
					type="button"
					class="menu__piede"
					onclick={() => {
						aperto = false;
						onApri();
					}}><Icona nome="cartella" />{m.menu_dove_apri()}</button
				>
			{/if}
		</div>
	{/if}
</Menu>
