<!--
	Il menu del progetto (design system, #menu-progetto): sale dal nome del progetto nella testata. Una chat nuova, i
	tuoi progetti (la casa), tutte le chat («Progetti e chat»: cerca, rinomina, elimina), le Impostazioni.
-->
<script lang="ts">
	import Menu from '../../aspetto/Menu.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		aperto = $bindable(false),
		ancora,
		onNuova,
		onProgetti,
		onChat,
		onImpostazioni
	}: {
		aperto?: boolean;
		ancora?: HTMLElement | undefined;
		onNuova: () => void;
		onProgetti: () => void;
		onChat: () => void;
		onImpostazioni: () => void;
	} = $props();

	function fai(azione: () => void): void {
		aperto = false;
		azione();
	}
</script>

<Menu bind:aperto {ancora} etichetta={m.menu_progetto_titolo()} ruolo="dialog" id="menu-progetto">
	<button type="button" class="menu__voce" onclick={() => fai(onNuova)}
		><span><b>{m.menu_progetto_nuova_chat()}</b></span><kbd>Ctrl N</kbd></button
	>
	<button type="button" class="menu__voce" onclick={() => fai(onProgetti)}
		><span><b>{m.menu_progetto_i_tuoi_progetti()}</b></span></button
	>
	<button type="button" class="menu__voce" onclick={() => fai(onChat)}
		><span
			><b>{m.menu_progetto_tutte_le_chat()}</b><span class="menu__stato"
				>{m.menu_progetto_tutte_le_chat_frase()}</span
			></span
		></button
	>
	<button type="button" class="menu__voce" onclick={() => fai(onImpostazioni)}
		><span><b>{m.menu_progetto_impostazioni()}</b></span><kbd>Ctrl ,</kbd></button
	>
</Menu>
