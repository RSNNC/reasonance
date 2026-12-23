<!--
	Lo stato di una riga del menu «Chi lavora con te» («pronta · il tuo abbonamento», «ferma fino alle 3 · il tuo abbonamento», #354,
	decisione 1). Quando una finestra finisce o si rinnova a menu aperto, lo stato cambia dentro la stessa sfumatura delle parole
	della misura (`aspetto/quota-movimento.ts`); ogni altro cambio (il modello che risponde) è come prima, immediato.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { sfumaIlCambio } from '../../aspetto/quota-movimento';

	let { testo, ferma = false }: { testo: string; ferma?: boolean } = $props();

	let mostrato = $state(untrack(() => testo));
	let fermaPrima = untrack(() => ferma);
	let el = $state<HTMLElement>();

	$effect(() => {
		const nuovo = testo;
		const oraFerma = ferma;
		untrack(() => {
			const cambiaFerma = oraFerma !== fermaPrima;
			fermaPrima = oraFerma;
			if (nuovo === mostrato) return;
			if (cambiaFerma) sfumaIlCambio([el], () => (mostrato = nuovo));
			else mostrato = nuovo;
		});
	});
</script>

<span class="menu__stato" bind:this={el}>{mostrato}</span>
