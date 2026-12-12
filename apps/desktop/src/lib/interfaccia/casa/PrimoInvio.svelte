<!--
	Il primo invio (design system, #conferma-nome): prima di cominciare in una cartella nuova si chiede come chiamarla. Il
	nome viene dalla domanda e si cambia; sotto, dove nascerà. Annulla non manda niente.
-->
<script lang="ts">
	import Conferma from '../../aspetto/Conferma.svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { m } from '../../paraglide/messages.js';
	import { SEGNO, dividi } from '../Frase.svelte';

	let {
		aperta = $bindable(false),
		valore = $bindable(''),
		ai,
		onCrea,
		onAnnulla
	}: {
		aperta?: boolean;
		valore?: string;
		ai: string;
		onCrea: () => void;
		onAnnulla: () => void;
	} = $props();

	let campo = $state<HTMLInputElement>();
	const dove = dividi(m.casa_primo_invio_dove({ nome: SEGNO }));
	$effect(() => {
		if (aperta && campo) {
			campo.focus();
			campo.select();
		}
	});
</script>

<Conferma bind:aperta onchiudi={(come) => come !== 'fatto' && onAnnulla()}>
	{#snippet titolo()}{m.casa_primo_invio_titolo()}{/snippet}
	<form
		style:display="contents"
		onsubmit={(e) => {
			e.preventDefault();
			if (valore.trim()) onCrea();
		}}
	>
		<!-- la frase sul confine della cartella non si scrive (D16): l'AI può scrivere anche fuori -->
		<p class="conferma__frase">
			{m.casa_primo_invio_frase({ ai })}
		</p>
		<label class="solo-lettore" for="nome-cartella">{m.casa_primo_invio_nome()}</label>
		<input
			class="conferma__campo"
			id="nome-cartella"
			bind:this={campo}
			bind:value={valore}
			autocomplete="off"
			spellcheck="false"
		/>
		<p class="conferma__dove">
			<Icona nome="cartella" /><span>{dove[0]}<b>{valore.trim()}</b>{dove[1]}</span>
		</p>
		<div class="conferma__comandi">
			<button type="button" class="comando comando--discreto" onclick={onAnnulla}
				>{m.casa_primo_invio_annulla()}</button
			>
			<button type="submit" class="comando comando--primario" disabled={!valore.trim()}
				>{m.casa_primo_invio_crea()}</button
			>
		</div>
	</form>
</Conferma>
