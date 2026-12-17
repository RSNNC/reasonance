<!--
	Il livello di ragionamento nella frase della testata (design system, `percorso-v1.8.24`, RG35 e RG39): «Lavoriamo nella cartella … con
	Claude · Ragionamento: Alto». Sta dentro il comando dell'AI, dopo il suo nome, con lo stesso filetto: a menu chiuso è l'unico posto in cui si
	vede, e al telefono la frase va a capo. Con «Decide l'AI» (`livello` vuoto) non dice niente. Compare, cambia ed esce in dissolvenza
	(`aspetto/livelli.ts`: entra con la dissolvenza dei token, da un livello a un altro il vecchio sfuma e il nuovo entra, esce con
	passo costante); quando fa andare a capo il comando, la riga cresce e il comando scivola dal posto di prima al nuovo (`scivola`).
	Le parole che si vedono sono quelle che sente chi usa il lettore di schermo («Claude Ragionamento: Alto» è il nome del comando: il separatore non si
	legge, lo spazio dopo di lui sì; nessuna frase d'annuncio in più: il fuoco torna al comando che dice il livello). Il separatore comincia con un U+2060 (`&#8288;`, largo zero e che non spezza):
	uno spazio all'inizio del suffisso è, per il browser, lo spazio all'inizio di un pezzo di testo, e la sottolineatura puntinata del comando lo
	salta (si vedeva «Claude» sottolineato, un vuoto, «· Alto» sottolineato); col U+2060 davanti corre intera. Il nome del livello non va a capo in mezzo
	(«Molto alto», spazio che non spezza); dopo il separatore e dopo i due punti sì: al testo 200% di un telefono «Claude · Ragionamento: Molto alto» non sta
	in una riga, e con tutto unito da spazi che non spezzano «Ragionamento» si spezzava a metà parola.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { dissolvi, fotoFrase, scivola, type FotoFrase } from '../../aspetto/livelli';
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

	/** Il livello entra sfumando e il comando scivola al suo posto: dopo che il disegno ha il testo nuovo (non si può forzare dentro un `$effect`). */
	function entra(prima: FotoFrase | null): void {
		void tick().then(() => {
			if (!el) return;
			dissolvi(el, 'entra');
			scivola(prima);
		});
	}

	function imposta(nuovo: string, animato: boolean): void {
		const comando = el?.closest('button');
		[el, comando, comando?.parentElement].forEach((e) =>
			e?.getAnimations().forEach((a) => a.finish())
		);
		if (nuovo === voluto) return;
		const eraVisibile = !nascosto;
		voluto = nuovo;
		if (!nuovo) {
			const via = () => {
				if (!voluto) {
					const prima = fotoFrase(el);
					nascosto = true;
					mostrato = '';
					void tick().then(() => scivola(prima));
				}
			};
			if (animato && eraVisibile && el) dissolvi(el, 'esce', via);
			else via();
		} else if (!eraVisibile) {
			const prima = animato ? fotoFrase(el) : null;
			mostrato = nuovo;
			nascosto = false;
			if (animato) entra(prima);
		} else if (animato && el) {
			dissolvi(el, 'cambia', () => {
				if (voluto === nuovo) {
					const prima = fotoFrase(el);
					mostrato = nuovo;
					entra(prima);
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
	>{#if mostrato}<span aria-hidden="true">&#8288;&nbsp;·</span>
		<span
			>{m.conversazione_livello_in_frase({
				livello: nomeLivello(mostrato).replace(/ /g, '\u00a0')
			})}</span
		>{/if}</span
>
