<!--
	Il confine fra la chat e il risultato, e il comando «Mostra solo la chat» (design system, `componenti/colonne.css`,
	`percorso-v1.8.25`, #418). Il confine è la fessura che c'è già fra le due colonne: a riposo un trattino, che si afferra
	e si sposta (mouse, dito, frecce). Il comando sta in cima alla fessura, all'altezza delle schede del risultato: nasconde
	il risultato e la chat si prende la scrivania; per riaprirlo c'è «La pagina» nella testata della chat, o Ctrl B. Al
	telefono e nella finestra stretta non ci sono (il risultato è già a tutto schermo a richiesta): li nasconde il foglio.

	I comportamenti (trascinamento, tastiera, movimento, il nome al tocco) stanno in `aspetto/colonne.svelte.ts`.
-->
<script lang="ts">
	import Icona from '../../aspetto/Icona.svelte';
	import { TASTI, TASTI_ARIA, colonne, confine, nomeAlTocco } from '../../aspetto/colonne.svelte';
	import { m } from '../../paraglide/messages.js';

	/** Al tocco il nome è solo il nome (i tasti sono di una tastiera); col mouse porta i tasti. */
	let alTocco = $state(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
	$effect(() => {
		const mq = matchMedia('(pointer: coarse)');
		const cambia = () => (alTocco = mq.matches);
		mq.addEventListener('change', cambia);
		return () => mq.removeEventListener('change', cambia);
	});
</script>

<button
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
>
<!-- Un separatore che si sposta con le frecce è un controllo (WAI-ARIA APG, «Window Splitter»): lo si raggiunge con Tab -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
	class="confine"
	data-confine
	role="separator"
	aria-orientation="vertical"
	aria-controls="turni"
	aria-label={m.colonne_confine_nome()}
	tabindex="0"
	hidden={colonne.nascostoVisto}
	use:confine
></div>
