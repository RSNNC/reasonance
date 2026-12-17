<script lang="ts">
	/**
	 * Il testo di una risposta (prototipo `.risposta`): 17 px, riga 1,6. Uno strato
	 * solo (#379): il markdown reso. Mentre arriva è nascosto allo screen reader (le frasi gliele dice l'annunciatore
	 * della conversazione, con la cadenza scelta: così non sente i pezzi); finito, è il testo vero per tutti, con i link
	 * raggiungibili da tastiera e i titoli al loro livello. Prima c'era anche una copia per lo screen reader, fatta di
	 * frasi, e i link del testo visibile non si raggiungevano. Il ragionamento non passa di qui: in chat non si mostra,
	 * sta nell'Attività (#377).
	 */
	import type { TextUiBlock } from '../chat/types';
	import { titoliDa } from '../chat/markdown';
	import { linkFuori } from '../file/link';
	import { MarkdownInStreaming } from '../chat/markdownInStreaming';
	import { progetto } from '../file/contesto';
	import { fileNelTesto } from '../file/nelTesto';

	let { blocco, inArrivo = false }: { blocco: TextUiBlock; inArrivo?: boolean } = $props();

	// i file nominati nella risposta si aprono (#376): la cartella la dà la conversazione
	const pr = progetto();
	const opzioniLink = $derived({ base: pr?.base, nelCodice: pr?.nelCodice, nelSito: pr?.nelSito });
	const opzioniFile = $derived({ base: pr?.base, linkFocusable: !inArrivo });

	const tutto = $derived([...blocco.sentences, blocco.draft].join(''));
	// #308 P-02: il markdown si ricalcola solo nella coda ancora aperta.
	const md = new MarkdownInStreaming();
	const reso = $derived(md.aggiorna(tutto));

	// finita la risposta, i suoi link si raggiungono con Tab; mentre arriva no (lo strato è nascosto)
	let strato: HTMLDivElement | undefined = $state();
	$effect(() => {
		void reso;
		const raggiungibili = !inArrivo;
		if (!strato) return;
		for (const a of strato.querySelectorAll('a')) {
			if (raggiungibili) a.removeAttribute('tabindex');
			else a.tabIndex = -1;
			// l'aspetto del disegno (percorso-v1.3): un indirizzo è un collegamento nell'accento con il filetto; un file
			// scritto come collegamento ha l'aspetto dei nomi di file (quelli trovati nel testo li fa già fileNelTesto)
			if (a.classList.contains('file')) continue;
			const href = a.getAttribute('href') ?? '';
			if (/^(https?:|mailto:)/i.test(href)) a.classList.add('collegamento');
			else if (href && !a.classList.contains('file-nome')) {
				a.classList.add('file-nome', 'file-nome--testo');
				if (!a.querySelector('b')) {
					const b = document.createElement('b');
					b.append(...a.childNodes);
					a.append(b);
				}
			}
		}
	});
</script>

{#if tutto.trim() !== ''}
	<div class="testo">
		<div
			class="md"
			class:arriva={blocco.draft !== ''}
			aria-hidden={inArrivo ? 'true' : undefined}
			bind:this={strato}
			use:linkFuori={opzioniLink}
			use:fileNelTesto={opzioniFile}
		>
			{#each reso.blocchi as b (b.id)}
				<!-- eslint-disable-next-line svelte/no-at-html-tags -- micromark è sicuro per costruzione -->
				{@html titoliDa(b.html, 3)}
			{/each}
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- micromark è sicuro per costruzione -->
			{@html titoliDa(reso.coda, 3)}
		</div>
	</div>
{/if}

<style>
	.md {
		overflow-wrap: anywhere;
	}
	.md :global(pre) {
		overflow-x: auto;
	}
	.md :global(a) {
		cursor: pointer;
	}
	.md :global(img) {
		display: block;
		max-width: 100%;
		max-height: var(--immagine-testo-alta);
	}
	.md :global(img:not([src])) {
		display: none;
	}
	.md :global(th),
	.md :global(td) {
		text-align: left;
	}
	.md :global(p) {
		margin: 0;
	}
	.md :global(:first-child) {
		margin-top: 0;
	}
	.md :global(ul),
	.md :global(ol) {
		margin-bottom: 0;
	}
	.md :global(pre code) {
		padding: 0;
		border: 0;
		background: none;
	}
	.md :global(blockquote) {
		margin: 0;
	}
	.md :global(hr) {
		border: 0;
	}
</style>
