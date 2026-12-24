<!--
	Il messaggio che la persona ha scritto mentre l'AI lavorava e che l'AI ha letto (design system, componenti/mentre.css, `.attesa--presa`, #396,
	`percorso-v1.8.47`): una domanda sotto la domanda del turno, nel colore pieno, con gli allegati e le parti che portava. È ciò che il lavoro ha letto dopo l'inizio:
	la risposta lo segue. Con Codex (`subito`) per pochi secondi dice anche «letto subito», il segno pieno e l'ora: l'AI lo ha letto senza aspettare e non c'è niente
	da ritirare (la riga se ne va dopo `--t-avviso`).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { durata } from '../../aspetto/movimento';
	import { esceInAltezzaIn, saleIn } from '../../aspetto/transizioni';
	import type { PresoUiBlock, UiBlock } from '../../chat/types';
	import { ora as oraDi, quandoPreciso } from '../../chat/ore';
	import Immagine from '../Immagine.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		blocco,
		allegati = [],
		vivo = false,
		arriva = true
	}: {
		blocco: PresoUiBlock;
		/** I blocchi `image` e `file` che seguono il messaggio: gli allegati che portava. */
		allegati?: readonly UiBlock[];
		/** Il turno lavora ancora: la riga «letto subito» di Codex si vede solo adesso, non in una chat riaperta. */
		vivo?: boolean;
		/** È nato adesso (la persona lo ha scritto e l'AI lo ha letto mentre si guardava): sale. In una chat riaperta c'era già. */
		arriva?: boolean;
	} = $props();

	const immagini = $derived(allegati.flatMap((b) => (b.kind === 'image' ? b.images : [])));
	const file = $derived(allegati.flatMap((b) => (b.kind === 'file' ? b.files : [])));
	const nome = (p: string) => p.charAt(0).toUpperCase() + p.slice(1);

	// «letto subito» (Codex): per `--t-avviso`, poi se ne va; solo se il messaggio è nato mentre si guardava
	let subito = $state(false);
	onMount(() => {
		if (!blocco.subito || !vivo) return;
		subito = true;
		const t = setTimeout(() => (subito = false), durata('--t-avviso'));
		return () => clearTimeout(t);
	});
</script>

<div
	class="attesa attesa--presa"
	data-preso={blocco.id}
	in:saleIn={{ tempo: arriva ? '--t-breve' : '--t-rapido' }}
>
	<p class="turno__domanda">
		{#each blocco.parti ?? [] as parte (parte)}<span class="parte"
				><Icona nome="indica" />{nome(parte)}</span
			>{' '}{/each}{blocco.testo}
	</p>
	{#if immagini.length || file.length}
		<ul class="attesa__allegati" aria-label={m.conversazione_turno_allegati()}>
			{#each immagini as img, k (k)}
				<li class="allegato">
					<Immagine immagine={img} alt={m.conversazione_turno_immagine_allegata({ n: k + 1 })} />
				</li>
			{/each}
			{#each file as f, k (k)}
				<li class="allegato" title={f.name}>
					<Icona nome="file" /><span class="allegato__nome">{f.name}</span>
				</li>
			{/each}
		</ul>
	{/if}
	{#if subito}
		<div class="attesa__sotto" out:esceInAltezzaIn={{ tempo: '--t-uscita' }}>
			<p class="attesa__stato">
				<span class="attesa__segno attesa__segno--subito">{m.chat_attesa_letto_subito()}</span><time
					class="ora"
					datetime={new Date(blocco.at).toISOString()}
					title={quandoPreciso(blocco.at)}>{oraDi(blocco.at)}</time
				>
			</p>
		</div>
	{/if}
</div>
