<!--
	Il livello di ragionamento nella frase della testata (design system, `percorso-v1.8.23`, RG35): «Lavoriamo nella cartella … con
	Claude · Alto». Sta dentro il comando dell'AI, dopo il suo nome, con lo stesso filetto: a menu chiuso è l'unico posto in cui si
	vede, e al telefono la frase va a capo. Con Automatico (`livello` vuoto) non dice niente. Compare, cambia ed esce in dissolvenza
	(`aspetto/livelli.ts`: entra con la dissolvenza dei token, da un livello a un altro il vecchio sfuma e il nuovo entra, esce con
	passo costante). Chi legge con il lettore di schermo trova «Quanto ragiona:» davanti al nome del livello, dentro il nome del comando
	(nessuna frase d'annuncio in più: il fuoco torna al comando che dice il livello). Il separatore comincia con un U+2060 (`&#8288;`, largo
	zero e che non spezza): uno spazio all'inizio del suffisso è, per il browser, lo spazio all'inizio di un pezzo di testo, e la sottolineatura
	puntinata del comando lo salta (si vedeva «Claude» sottolineato, un vuoto, «· Alto» sottolineato); col U+2060 davanti corre intera.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { dissolvi } from '../../aspetto/livelli';
	import { m } from '../../paraglide/messages.js';
	import { nomeLivello } from '../../chat/livelli';

	let { livello = '' }: { livello?: string } = $props();

	let el = $state<HTMLElement>();
	/** Il livello scritto adesso (può ancora sfumare via). */
	let mostrato = $state('');
	let nascosto = $state(true);
	/** Il livello voluto: cambia subito, il testo lo segue quando ha finito di sfumare. */
	let voluto = '';
	let primo = true;

	/** Il livello entra sfumando: dopo che il disegno ha il testo nuovo (non si può forzare dentro un `$effect`). */
	function entra(): void {
		void tick().then(() => {
			if (el) dissolvi(el, 'entra');
		});
	}

	function imposta(nuovo: string, animato: boolean): void {
		el?.getAnimations().forEach((a) => a.finish());
		if (nuovo === voluto) return;
		const eraVisibile = !nascosto;
		voluto = nuovo;
		if (!nuovo) {
			const via = () => {
				if (!voluto) {
					nascosto = true;
					mostrato = '';
				}
			};
			if (animato && eraVisibile && el) dissolvi(el, 'esce', via);
			else via();
		} else if (!eraVisibile) {
			mostrato = nuovo;
			nascosto = false;
			if (animato) entra();
		} else if (animato && el) {
			dissolvi(el, 'cambia', () => {
				if (voluto === nuovo) {
					mostrato = nuovo;
					entra();
				}
			});
		} else mostrato = nuovo;
	}

	$effect(() => {
		const l = livello;
		if (!el) return;
		untrack(() => {
			imposta(l, !primo);
			primo = false;
		});
	});
</script>

<span bind:this={el} class="testata__livello" hidden={nascosto}
	>{#if mostrato}<span aria-hidden="true">&#8288;&nbsp;·&nbsp;</span><span class="solo-lettore"
			>&nbsp;{m.menu_chi_livelli_titolo()}:&nbsp;</span
		><span>{nomeLivello(mostrato).replace(/ /g, '\u00a0')}</span>{/if}</span
>
