<!--
	La conferma del design system (componenti/menu.css): una finestra al centro, sopra un velo, per le scelte che cambiano
	qualcosa sul disco. È un <dialog> aperto con showModal(): il fondo diventa inerte da solo, Esc chiude, il fuoco va al
	primo comando e torna a chi l'ha aperta.
-->
<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import {
		ciSonoFinestreSotto,
		entraFinestra,
		finestraAperta,
		finestraChiusa,
		veloEntra
	} from './entrata';
	import { sfumaVia, type Uscita } from './uscita';

	type Motivo = 'esc' | 'annulla' | 'fatto';
	let {
		aperta = $bindable(false),
		titolo,
		children,
		comandi,
		onchiudi
	}: {
		aperta?: boolean;
		titolo: Snippet;
		children?: Snippet | undefined;
		comandi?: Snippet | undefined;
		onchiudi?: ((motivo: Motivo) => void) | undefined;
	} = $props();

	let finestra = $state<HTMLDialogElement>();
	let motivo: Motivo = 'fatto';
	const id = $props.id();

	export function chiudi(m: Motivo = 'fatto'): void {
		motivo = m;
		aperta = false;
	}

	/**
	 * Chiudendosi sfuma, come nel percorso (`esce(confermaNome)` e il velo; passo 6b, difetto 10): la finestra si chiude
	 * subito, com'era (il fuoco, `onchiudi`), e sfuma la sua immagine (uscita.ts), chiesta prima che il disegno cambi.
	 */
	let uscita: Uscita | null = null;
	$effect.pre(() => {
		const d = finestra;
		const apri = aperta;
		if (!d) return;
		untrack(() => {
			if (apri) {
				uscita?.annulla();
				uscita = null;
			} else if (d.open && !uscita)
				// sopra le Impostazioni il velo resta (è il loro): sfuma solo la finestra, come `esce(confermaNome)` nel percorso
				uscita = sfumaVia(d, { velo: !ciSonoFinestreSotto(d), alFine: () => (uscita = null) });
		});
	});

	$effect(() => {
		const d = finestra;
		if (!d) return;
		if (aperta && !d.open) {
			d.showModal();
			// entra come nel percorso (`entra(confermaNome)` e il velo; passo 7): il velo sfuma, la finestra sfuma e sale; sopra
			// un'altra finestra (le Impostazioni) senza un secondo velo
			veloEntra(d);
			finestraAperta(d);
			entraFinestra(d);
			// il primo fuoco può essere un comando scelto da chi disegna la conferma (`data-fuoco-qui`): nell'eliminazione è «Annulla»,
			// non la casella «anche la cartella» che viene prima nel documento (un Spazio di troppo cancellerebbe i file)
			d.querySelector<HTMLElement>('[data-fuoco-qui]')?.focus({ preventScroll: true });
		} else if (!aperta && d.open) {
			d.close();
			finestraChiusa(d);
			onchiudi?.(motivo);
			motivo = 'fatto';
		}
	});
</script>

<dialog
	bind:this={finestra}
	class="conferma"
	aria-labelledby="{id}-titolo"
	oncancel={(e) => {
		e.preventDefault();
		chiudi('esc');
	}}
>
	<h2 class="conferma__titolo" id="{id}-titolo">{@render titolo()}</h2>
	{#if children}{@render children()}{/if}
	{#if comandi}<div class="conferma__comandi">{@render comandi()}</div>{/if}
</dialog>

<style>
	/* il bordo che il browser dà al <dialog> si toglie con una regola che pesa zero (:where): così il bordo del disegno nei
	   colori forzati (primo.css) vale ancora (porting, passo 5: le finestre restavano senza bordo) */
	:where(.conferma) {
		border: 0;
	}
	/* il <dialog> si centra già da sé: qui si tolgono solo i lati che il browser gli dà, perché la regola del disegno
	   (left e top a metà, poi lo spostamento) valga uguale */
	.conferma {
		right: auto;
		bottom: auto;
		margin: 0;
		max-width: none;
		color: inherit;
	}
	/* la conferma del disegno è sempre in vista (display: grid): il <dialog> chiuso deve restare nascosto */
	.conferma:not([open]) {
		display: none;
	}
	.conferma::backdrop {
		background: var(--c-velo-fondo);
	}
	/* sopra un'altra finestra col suo velo (la conferma del nome o di «Rimuovi» sopra le Impostazioni) il velo è uno solo (entrata.ts) */
	.conferma:global([data-senza-velo])::backdrop {
		background: transparent;
	}
</style>
