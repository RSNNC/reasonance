<!--
	Il confine fra la chat e il risultato, e il comando «Mostra solo la chat» (design system, `componenti/colonne.css`,
	`percorso-v1.8.25`, #418). Dal `percorso-v1.8.26` (#423) c'è anche nella casa, fra la chat nuova e «I tuoi progetti» (`casa`):
	lì non c'è un risultato da nascondere, quindi niente comando, e il separatore regola l'inizio della chat nuova; la riga e la
	pastiglia da fermo sono del disegno. Il confine è la fessura che c'è già fra le due colonne: a riposo un trattino, che si afferra
	e si sposta (mouse, dito, frecce). Il comando sta in cima alla fessura, all'altezza delle schede del risultato: nasconde
	il risultato e la chat si prende la scrivania; per riaprirlo c'è «La pagina» nella testata della chat, o Ctrl B. Al
	telefono e nella finestra stretta non ci sono (il risultato è già a tutto schermo a richiesta): li nasconde il foglio.

	I comportamenti (trascinamento, tastiera, movimento, il nome al tocco) stanno in `aspetto/colonne.svelte.ts`.
-->
<script lang="ts">
	import Icona from '../../aspetto/Icona.svelte';
	import { TASTI, TASTI_ARIA, colonne, confine, nomeAlTocco } from '../../aspetto/colonne.svelte';
	import { m } from '../../paraglide/messages.js';

	/**
	 * Nella casa (una chat nuova): a destra i progetti, non un risultato. Il confine c'è, il comando per nascondere no.
	 * `primaDomanda` (#426, la casa col progetto): a destra c'è il risultato come nel lavoro, e il separatore regola la casa, non i turni.
	 */
	let { casa = false, primaDomanda = false }: { casa?: boolean; primaDomanda?: boolean } = $props();

	/** Al tocco il nome è solo il nome (i tasti sono di una tastiera); col mouse porta i tasti. */
	let alTocco = $state(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
	$effect(() => {
		const mq = matchMedia('(pointer: coarse)');
		const cambia = () => (alTocco = mq.matches);
		mq.addEventListener('change', cambia);
		return () => mq.removeEventListener('change', cambia);
	});
</script>

{#if !casa}<button
		type="button"
		class="comando comando--discreto comando--icona confine-comando"
		data-nascondi-risultato
		aria-keyshortcuts={TASTI_ARIA}
		aria-label={m.risultato_nascondi()}
		use:nomeAlTocco
		onclick={() => colonne.nascondi({ da: 'comando' })}
		><Icona nome="nascondi-risultato" /><span class="confine-comando__nome"
			>{alTocco ? m.risultato_nascondi() : m.risultato_nascondi_scorciatoia({ tasti: TASTI })}</span
		></button
	>{/if}
<!-- Un separatore che si sposta con le frecce è un controllo (WAI-ARIA APG, «Window Splitter»): lo si raggiunge con Tab -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="confine"
	data-confine
	role="separator"
	aria-orientation="vertical"
	aria-controls={casa || primaDomanda ? 'casa-inizio' : 'turni'}
	aria-label={m.colonne_confine_nome()}
	tabindex="0"
	hidden={casa ? false : colonne.nascostoVisto}
	use:confine
></div>
