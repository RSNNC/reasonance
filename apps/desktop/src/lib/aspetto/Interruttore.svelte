<!--
	L'interruttore del design system (componenti/menu.css): un pulsante col ruolo di interruttore e aria-checked, come nel
	percorso. Il nome viene da `nome` o da un'etichetta accanto (`etichettatoDa`).
-->
<script lang="ts">
	let {
		acceso = $bindable(false),
		nome,
		etichettatoDa,
		descrittoDa,
		disabled = false,
		onCambia
	}: {
		acceso?: boolean;
		nome?: string | undefined;
		etichettatoDa?: string | undefined;
		descrittoDa?: string | undefined;
		disabled?: boolean;
		onCambia?: ((acceso: boolean) => void) | undefined;
	} = $props();
</script>

<button
	type="button"
	role="switch"
	class="interruttore"
	aria-checked={acceso}
	aria-label={etichettatoDa ? undefined : nome}
	aria-labelledby={etichettatoDa}
	aria-describedby={descrittoDa}
	{disabled}
	onclick={() => {
		acceso = !acceso;
		onCambia?.(acceso);
	}}
></button>
