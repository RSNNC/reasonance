<!--
	Il comando del design system (componenti/comando.css): un rettangolo col raggio dei comandi, mai a pillola. Primario uno
	solo per zona; secondario di serie; discreto per ciò che non deve competere; ritorno per i comandi del passato; pericolo
	per ciò che cancella. Con `icona` e senza testo è il quadrato: il nome va in `nome` (lettore di schermo e suggerimento).
	`premuto` è aria-pressed (i comandi che restano accesi), `inCorso` è aria-busy (il testo resta, un punto respira).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Icona from './Icona.svelte';
	import type { NomeIcona } from './icone';

	type Variante = 'primario' | 'secondario' | 'discreto' | 'ritorno' | 'pericolo';
	interface Props extends Omit<HTMLButtonAttributes, 'children'> {
		children?: Snippet | undefined;
		variante?: Variante;
		icona?: NomeIcona | undefined;
		/** Il nome per il lettore di schermo, quando c'è solo l'icona. */
		nome?: string | undefined;
		premuto?: boolean | undefined;
		inCorso?: boolean;
		href?: string | undefined;
	}
	let {
		children,
		variante = 'secondario',
		icona,
		nome,
		premuto,
		inCorso = false,
		href,
		type = 'button',
		class: classe = '',
		...resto
	}: Props = $props();

	const classi = $derived(
		[
			'comando',
			variante !== 'secondario' && `comando--${variante}`,
			icona && !children && 'comando--icona',
			classe
		]
			.filter(Boolean)
			.join(' ')
	);
</script>

{#if href}
	<!-- eslint-disable svelte/no-navigation-without-resolve -- un'ancora nella pagina o un indirizzo esterno -->
	<a
		{href}
		class={classi}
		aria-label={children ? undefined : nome}
		title={children ? undefined : nome}
		>{#if icona}<Icona nome={icona} />{/if}{#if children}<span>{@render children()}</span>{/if}</a
	>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
{:else}
	<button
		{type}
		class={classi}
		aria-label={children ? undefined : nome}
		title={children ? undefined : nome}
		aria-pressed={premuto}
		aria-busy={inCorso || undefined}
		{...resto}
		>{#if icona}<Icona nome={icona} />{/if}{#if children}<span>{@render children()}</span
			>{/if}</button
	>
{/if}
