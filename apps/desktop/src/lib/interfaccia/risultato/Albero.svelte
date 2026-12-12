<!--
	L'albero della cartella (design system, componenti/cartella.css, `.albero`): una cartella alla volta, letta quando la si
	apre (`files_list`, percorsi confinati alla cartella del progetto), cartelle prima e poi i file, come le dà il lato Rust.
	È un `tree` (le frecce, Home e Fine, a destra apre o entra, a sinistra chiude o risale: `aspetto/tastiera.ts`, azione
	`albero`, sulla radice in `Cartella.svelte`); un livello dentro l'altro è un `group`. I file toccati da questa chat
	portano le righe nuove nel verde dell'esito. Guardando com'era (#387) l'elenco viene dal punto che si guarda (`lista`).
-->
<script lang="ts">
	import { invoke } from '@tauri-apps/api/core';
	import Icona from '../../aspetto/Icona.svelte';
	import type { NomeIcona } from '../../aspetto/icone';
	import { fileCambiati } from '../../file/ripristino.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import Albero from './Albero.svelte';
	import { m } from '../../paraglide/messages.js';

	interface Voce {
		name: string;
		is_dir: boolean;
	}

	let {
		base,
		rel = '',
		livello = 0,
		nome = '',
		aperto = '',
		cambi = {},
		lista,
		onApri,
		onRadice
	}: {
		base: string;
		rel?: string;
		livello?: number;
		/** Il nome della cartella del progetto (solo per la radice: il nome del `tree`). */
		nome?: string;
		/** Il file aperto (relativo alla base). */
		aperto?: string;
		/** Le righe aggiunte per file (relativo alla base). */
		cambi?: Record<string, number>;
		/** Com'era: l'elenco di una cartella nel punto che si guarda; senza, `files_list` (com'è adesso). */
		lista?: ((rel: string) => Promise<Voce[]>) | undefined;
		onApri: (rel: string) => void;
		/** Solo la radice: quante voci ha la cartella (0 = vuota), quando l'elenco arriva. */
		onRadice?: (voci: number) => void;
	} = $props();

	let voci = $state<Voce[] | undefined>(undefined);
	let errore = $state(false);
	let aperte = $state<Record<string, boolean>>({});

	let letta = '';
	$effect(() => {
		const b = base;
		const r = rel;
		const dalPunto = lista;
		// i file cambiati sotto (#353) o da un turno che comincia e finisce: si rilegge, ma ciò che c'era resta in vista
		// finché arriva il nuovo elenco
		void fileCambiati.giro;
		void ui.agenteLavora;
		let annullata = false;
		if (letta !== `${b}\u0000${r}`) voci = undefined;
		letta = `${b}\u0000${r}`;
		errore = false;
		(dalPunto ? dalPunto(r) : invoke<Voce[]>('files_list', { base: b, rel: r }))
			.then((l) => {
				if (annullata) return;
				voci = l;
				if (livello === 0 && !r) onRadice?.(l.length);
			})
			.catch(() => {
				if (!annullata) errore = true;
			});
		return () => {
			annullata = true;
		};
	});
	// la cartella che contiene il file aperto si apre da sola
	$effect(() => {
		if (!aperto || !voci) return;
		for (const v of voci) {
			const p = unisci(v.name);
			if (v.is_dir && aperto.startsWith(p + '/')) aperte[p] = true;
		}
	});
	const unisci = (n: string) => (rel ? `${rel}/${n}` : n);
	const IMMAGINE = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
	const PROGRAMMA = /\.(exe|msi|appimage|desktop|bin|run|deb|rpm)$/i;
	const icona = (v: Voce): NomeIcona =>
		v.is_dir
			? 'cartella'
			: IMMAGINE.test(v.name)
				? 'immagine'
				: PROGRAMMA.test(v.name)
					? 'programma'
					: 'file';
</script>

{#if errore}
	<span
		class="albero__altre"
		style:--livello={livello}
		role="treeitem"
		aria-level={livello + 1}
		aria-selected="false"
		aria-disabled="true">{m.risultato_albero_errore()}</span
	>
{:else if !voci}
	<span class="albero__altre" style:--livello={livello} aria-busy="true">…</span>
{:else}
	<ul
		class="albero__elenco"
		role={livello === 0 ? 'tree' : 'group'}
		aria-label={livello === 0 ? m.risultato_albero_file_di({ nome }) : undefined}
	>
		{#each voci as v (v.name)}
			{@const p = unisci(v.name)}
			<li role="none">
				{#if v.is_dir}
					<button
						type="button"
						class="albero__voce"
						role="treeitem"
						aria-level={livello + 1}
						aria-selected="false"
						aria-expanded={!!aperte[p]}
						data-percorso={p}
						data-natura="cartella"
						tabindex="-1"
						style:--livello={livello}
						onclick={() => (aperte[p] = !aperte[p])}
						><Icona nome="cartella" /><span class="albero__nome">{v.name}</span></button
					>
					{#if aperte[p]}
						<Albero {base} rel={p} livello={livello + 1} {aperto} {cambi} {lista} {onApri} />
					{/if}
				{:else}
					<button
						type="button"
						class="albero__voce"
						role="treeitem"
						aria-level={livello + 1}
						aria-selected={aperto === p}
						aria-current={aperto === p ? 'true' : undefined}
						data-percorso={p}
						data-natura={icona(v) === 'file' ? 'testo' : icona(v)}
						tabindex="-1"
						style:--livello={livello}
						onclick={() => onApri(p)}
						><Icona nome={icona(v)} /><span class="albero__nome">{v.name}</span>{#if cambi[p]}<span
								class="albero__piu">+{cambi[p]}</span
							>{/if}</button
					>
				{/if}
			</li>
		{/each}
	</ul>
{/if}

<style>
	/*
	 * Un nome lungo si accorcia con i puntini dentro la larghezza dell'albero (percorso: `.albero__nome`), e l'albero non scorre
	 * di lato. L'elenco è una griglia con una colonna senza misura minima: un nome di 60 lettere la allargava oltre l'albero, e i
	 * puntini non scattavano mai (revisione estetica, c P12). Qui la colonna e la voce possono restringersi.
	 */
	.albero__elenco {
		grid-template-columns: minmax(0, 1fr);
	}
	.albero__elenco > li {
		min-width: 0;
	}
	.albero__voce {
		max-width: 100%;
	}
</style>
