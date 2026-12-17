<!--
	La casa (design system, componenti/casa.css): una chat nuova, ancora vuota, nella stessa finestra del lavoro. Il saluto
	con l'ora del dispositivo, che cosa si fa qui, tre esempi di lavori diversi che riempiono il campo senza mandarlo.
-->
<script lang="ts">
	import { composerDraft } from '../../chat/composerDraft.svelte';
	import { annuncia } from '../../annunci.svelte';
	import { m } from '../../paraglide/messages.js';

	let { ai }: { ai: string } = $props();

	const ora = new Date().getHours();
	const saluto =
		ora >= 5 && ora < 12
			? m.casa_saluto_mattina()
			: ora >= 12 && ora < 18
				? m.casa_saluto_pomeriggio()
				: m.casa_saluto_sera();
	const ESEMPI = [
		{
			nome: m.casa_esempio_negozio_nome,
			testo: m.casa_esempio_negozio_testo
		},
		{
			nome: m.casa_esempio_foto_nome,
			testo: m.casa_esempio_foto_testo
		},
		{
			nome: m.casa_esempio_conti_nome,
			testo: m.casa_esempio_conti_testo
		}
	];
	function esempio(testo: string): void {
		composerDraft.set(testo);
		annuncia(m.casa_esempio_annuncio());
	}
</script>

<section class="casa__inizio" id="casa-inizio" aria-labelledby="casa-saluto">
	<p class="casa__saluto" id="casa-saluto">{saluto}</p>
	<p class="casa__domanda">
		{m.casa_domanda({ ai })}
	</p>
	<div class="casa__esempi">
		<p class="casa__etichetta" id="esempi-titolo">{m.casa_per_cominciare()}</p>
		<ul aria-labelledby="esempi-titolo">
			{#each ESEMPI as e (e.nome())}
				<li>
					<button type="button" class="esempio" onclick={() => esempio(e.testo())}
						>{e.nome()}</button
					>
				</li>
			{/each}
		</ul>
	</div>
</section>
