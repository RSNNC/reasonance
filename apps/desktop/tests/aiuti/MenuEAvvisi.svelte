<!--
	Una scena per le prove: un comando «…», il suo menu con tre voci che fanno nascere un avviso (come «Apri nel browser» di
	«Altro sulla pagina»: una dopo aver chiuso il menu, una prima di chiuderlo, una dopo un po'), e la pila degli avvisi.
-->
<script lang="ts">
	import Menu from '../../src/lib/aspetto/Menu.svelte';
	import Avvisi from '../../src/lib/interfaccia/avvisi/Avvisi.svelte';
	import { avvisa } from '../../src/lib/avvisi.svelte';

	let {
		elencoAperto = false,
		aperto = $bindable(true)
	}: { elencoAperto?: boolean; aperto?: boolean } = $props();
	let ancora = $state<HTMLElement>();
</script>

<button
	bind:this={ancora}
	type="button"
	class="comando"
	data-ancora
	onclick={() => (aperto = !aperto)}>Altro</button
>
<button type="button" class="comando" data-altro>Un altro comando</button>
<Menu bind:aperto {ancora} etichetta="Altro sulla pagina" ruolo="dialog">
	<button
		type="button"
		class="menu__voce"
		data-dopo-la-chiusura
		onclick={() => {
			aperto = false;
			avvisa('Ho chiesto al browser di aprirlo', 'http://127.0.0.1:5173/');
		}}>Apri nel browser</button
	>
	<button
		type="button"
		class="menu__voce"
		data-prima-della-chiusura
		onclick={() => {
			avvisa('Indirizzo copiato', 'http://127.0.0.1:5173/');
			aperto = false;
		}}>Copia l'indirizzo</button
	>
	<button
		type="button"
		class="menu__voce"
		data-piu-tardi
		onclick={async () => {
			aperto = false;
			await new Promise((r) => setTimeout(r, 40));
			avvisa('Fatto più tardi');
		}}>Fai una cosa lunga</button
	>
</Menu>
<Avvisi {elencoAperto} />
