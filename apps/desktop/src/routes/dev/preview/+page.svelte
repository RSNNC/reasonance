<script lang="ts">
	// Banco di prova della finestra staccata (e2e, nel browser): la stessa pagina della rotta `anteprima`, con un sito
	// d'esempio della stessa origine servito con il ponte dentro come fa il server Rust. Le parti indicate vanno nel
	// riquadro qui sotto, al posto del campo della chat; lì si toglie una parte, come dal campo.
	import { createPreviewStore } from '#lib/preview/index.js';
	import { nomeDellaParte } from '#lib/preview/parti.js';
	import PaginaStaccata from '#lib/interfaccia/risultato/PaginaStaccata.svelte';

	const store = createPreviewStore();
	// `?sito=spento`: la finestra col sito spento (la pagina spenta, «Indica una parte» che dice perché), per le foto fianco a fianco con il disegno
	const spento =
		typeof location !== 'undefined' &&
		new URLSearchParams(location.search).get('sito') === 'spento';
	if (!spento) store.setSource({ kind: 'url', value: '/dev/preview-fixture', label: 'fixture' });
	/** Quante volte la finestra ha chiesto di riportare la pagina (il comando, Esc, Ctrl W): nell'app lo ascolta la finestra principale. */
	let riportata = $state(0);
	/** Il campo finto della chat: le parti arrivate dalla finestra. */
	const campo = createPreviewStore();
	const richiesta = $derived(campo.buildRequest());

	function togli(i: number) {
		const sel = campo.selected[i]?.selector;
		campo.removeAt(i);
		// come il campo vero: la finestra staccata toglie la parte e il suo segno
		store.selected = store.selected.filter((s) => s.selector !== sel);
	}
</script>

<div class="banco">
	<div class="schermo">
		<PaginaStaccata
			{store}
			nome="Ciclofficina Rossi"
			onParte={(p, s) => campo.applySelection(p, s)}
			onRiporta={() => riportata++}
			nomeAi="Claude"
			cartella="/progetti/ciclofficina"
			devSuggestion={spento ? { manager: 'npm', script: 'dev', commandLine: 'npm run dev' } : null}
			onStartDev={() => {}}
			onOpenFolder={() => {}}
			onOpenUrl={() => {}}
		/>
	</div>
	<aside aria-label="Campo finto della chat">
		<p data-testid="riportata">{riportata}</p>
		{#if campo.selected.length}
			<ul aria-label="Parti nel campo">
				{#each campo.selected as p, i (p.selector)}
					<li>
						{nomeDellaParte(p)}
						<button type="button" onclick={() => togli(i)}>Togli {nomeDellaParte(p)}</button>
					</li>
				{/each}
			</ul>
			<pre data-testid="prefill">{richiesta.text}</pre>
			<p data-testid="immagini">{richiesta.images.length} immagini</p>
		{:else}
			<p>Le parti arriveranno qui.</p>
		{/if}
	</aside>
</div>

<style>
	.banco {
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto;
		height: 100vh;
	}
	.schermo {
		min-height: 0;
	}
	.schermo :global(.staccata-sistema) {
		block-size: 100%;
	}
	pre {
		max-width: 560px;
		white-space: pre-wrap;
	}
</style>
