<!--
	Una finestra di «quanto resta» (#354, `percorso-v1.8.39`, `.quota__finestra`): a sinistra la finestra e quando si rinnova («Settimana,
	fino a sabato alle 4»), a destra quanto resta («resta il 52%»), sotto un filo lungo quanto resta. Sempre quanto resta, mai quanto è
	usato. Quando la misura cambia mentre il pezzo è aperto, sfumano soltanto le parole che cambiano e il filo scorre
	(`aspetto/quota-movimento.ts`); il lettore di schermo sente il periodo e quanto resta (`annuncia`).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { annuncia as dillo } from '../../annunci.svelte';
	import { scorriIlFilo, sfumaIlCambio } from '../../aspetto/quota-movimento';
	import {
		annuncioDellaFinestra,
		quandoDellaFinestra,
		restaDellaFinestra
	} from '../../chat/quotaInParole';
	import { finita, poco, type FinestraQuota } from '../../transport/quota.svelte';

	let { finestra, annuncia = false }: { finestra: FinestraQuota; annuncia?: boolean } = $props();

	/** Ciò che la finestra dice adesso, in parole e in stati (il filo e il colore seguono gli stati). */
	function leggi(f: FinestraQuota) {
		const fin = finita(f);
		return {
			quando: quandoDellaFinestra(f, fin),
			resta: restaDellaFinestra(f, fin),
			annuncio: annuncioDellaFinestra(f, fin),
			poco: poco(f) && !fin,
			finita: fin,
			senzaNumero: f.resta === undefined && !fin,
			percento: fin ? 0 : (f.resta ?? 0)
		};
	}

	// ciò che si vede: cambia nel momento in cui le parole vecchie sono scomparse
	let mostrata = $state(untrack(() => leggi(finestra)));
	let quandoEl = $state<HTMLElement>();
	let restaEl = $state<HTMLElement>();
	let filoEl = $state<HTMLElement>();

	$effect(() => {
		const nuova = leggi(finestra);
		untrack(() => {
			const prima = mostrata;
			if (
				prima.quando === nuova.quando &&
				prima.resta === nuova.resta &&
				prima.poco === nuova.poco &&
				prima.finita === nuova.finita &&
				prima.percento === nuova.percento
			)
				return;
			// sfuma solo la parola che cambia (di solito il numero): «Settimana, fino a sabato alle 4» resta ferma
			sfumaIlCambio(
				[
					prima.quando !== nuova.quando ? quandoEl : undefined,
					prima.resta !== nuova.resta ? restaEl : undefined
				],
				() => (mostrata = nuova)
			);
			scorriIlFilo(filoEl?.firstElementChild as HTMLElement | null, prima.percento, nuova.percento);
			if (annuncia && prima.annuncio !== nuova.annuncio) dillo(nuova.annuncio);
		});
	});
</script>

<span
	class="quota__finestra"
	data-tipo={finestra.id}
	data-poco={mostrata.poco ? '' : undefined}
	data-finita={mostrata.finita ? '' : undefined}
	data-senza-numero={mostrata.senzaNumero ? '' : undefined}
	data-resta={mostrata.percento}
	style:--resta="{mostrata.percento}%"
>
	<span class="quota__parole">
		<span class="quota__quando" bind:this={quandoEl}>{mostrata.quando}</span>
		<span class="quota__resta" bind:this={restaEl}>{mostrata.resta}</span>
	</span>
	<span class="quota__filo" aria-hidden="true" bind:this={filoEl}><span></span></span>
</span>
