<!--
	I tuoi progetti (design system, componenti/casa.css, .casa__progetti): al posto del risultato, i progetti della
	persona come tessere. Quella con un sito guardato ha la sua figurina, la foto vera dell'anteprima; le altre si
	disegnano con le richieste delle loro chat, una per riga, mai un risultato finto. La prima è la più grande: è il
	lavoro di oggi. Aprirne una riapre la sua ultima chat. In fondo «Apri una cartella» (solo nell'app vera).
	La prima volta, senza progetti (#casa-vuota): accanto al titolo «Ancora nessuno», e la sola «Apri una cartella».
-->
<script lang="ts">
	import Icona from '../../aspetto/Icona.svelte';
	import { tessere } from '../../aspetto/tastiera';
	import { quando, type Progetto } from '../../shell/progetti';
	import { miniature } from '../../lavoro/miniature.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		progetti,
		onApri,
		onApriCartella
	}: {
		progetti: readonly Progetto[];
		onApri?: ((cartella: string) => void) | undefined;
		onApriCartella?: (() => void) | undefined;
	} = $props();

	// i progetti più recenti per primi (l'ultima chat toccata); le chat ancora vuote non contano
	const ultimi = $derived(
		progetti
			.map((p) => ({ ...p, chats: p.chats.filter((c) => c.messages.length > 0) }))
			.filter((p) => p.chats.length > 0)
			.sort(
				(a, b) =>
					Math.max(...b.chats.map((c) => c.updatedAt)) -
					Math.max(...a.chats.map((c) => c.updatedAt))
			)
	);
	const ultima = (p: Progetto) => Math.max(...p.chats.map((c) => c.updatedAt));
</script>

<section
	class="casa__progetti"
	aria-labelledby="progetti-titolo"
	data-vuota={ultimi.length ? undefined : ''}
>
	<div class="casa__progetti-testa">
		<p class="anteprima__titolo" id="progetti-titolo">{m.casa_tessere_titolo()}</p>
		{#if ultimi.length}<span class="casa__nota">{m.casa_tessere_nota()}</span>
		{:else}<span class="casa__nessuno">{m.casa_tessere_nessuno()}</span>{/if}
	</div>
	{#if ultimi.length || onApriCartella}
		<ul class="tessere" use:tessere>
			{#each ultimi as p (p.cartella)}
				{@const foto = miniature.di(p.cartella)}
				<li>
					<button type="button" class="tessera" title={p.nome} onclick={() => onApri?.(p.cartella)}>
						{#if foto}
							<span class="tessera__figura" aria-hidden="true"><img src={foto} alt="" /></span>
						{:else}
							<span class="tessera__figura tessera__figura--disegnata" aria-hidden="true">
								{#each p.chats.slice(0, 3) as c (c.id)}<span>{c.title}</span>{/each}
							</span>
						{/if}
						<b>{p.nome}</b><span
							>{p.chats.length === 1
								? m.casa_tessera_chat_una({ quando: quando(ultima(p)), n: p.chats.length })
								: m.casa_tessera_chat_molte({ quando: quando(ultima(p)), n: p.chats.length })}</span
						>
					</button>
				</li>
			{/each}
			{#if onApriCartella}
				<li>
					<button type="button" class="tessera tessera--apri" onclick={onApriCartella}>
						<span class="tessera__figura tessera__figura--apri" aria-hidden="true"
							><Icona nome="cartella" grande /></span
						>
						<b>{m.casa_tessere_apri()}</b><span>{m.casa_tessere_apri_frase()}</span>
					</button>
				</li>
			{/if}
		</ul>
	{/if}
</section>

<style>
	/* senza progetti (#casa-vuota), «Apri una cartella» è la sola tessera: resta piccola, come nel disegno, dove le tessere
	   nascoste tengono il primo posto (la prima grande è il lavoro di oggi) */
	.tessere > li:first-child:has(> .tessera--apri) {
		grid-column: auto;
	}
	/* la foto vera dell'anteprima riempie la figurina, dall'alto */
	.tessera__figura img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: top;
	}
</style>
