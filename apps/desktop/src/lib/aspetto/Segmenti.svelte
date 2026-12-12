<!--
	I segmenti del design system (componenti/menu.css): un gruppo di scelta (radiogroup) con un solo posto nel giro del Tab;
	le frecce scelgono, Home e Fine (aspetto/tastiera.ts, `gruppo`).
-->
<script lang="ts" generics="V extends string">
	import { gruppo } from './tastiera';

	let {
		etichetta,
		opzioni,
		scelto = $bindable(),
		onScegli
	}: {
		etichetta: string;
		opzioni: readonly { valore: V; nome: string; spenta?: boolean }[];
		scelto?: V | undefined;
		onScegli?: ((v: V) => void) | undefined;
	} = $props();
</script>

<div class="segmenti" role="radiogroup" aria-label={etichetta} use:gruppo>
	{#each opzioni as o (o.valore)}
		<button
			type="button"
			role="radio"
			aria-checked={o.valore === scelto}
			aria-disabled={o.spenta || undefined}
			onclick={() => {
				if (o.spenta) return;
				scelto = o.valore;
				onScegli?.(o.valore);
			}}>{o.nome}</button
		>
	{/each}
</div>
