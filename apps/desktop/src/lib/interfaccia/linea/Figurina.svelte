<!--
	Una figurina (design system, componenti/cartella.css `.figura` e linea.css): com'era il lavoro in un punto, in piccolo.
	Il disegno la scala dove serve (il fotogramma della linea, la miniatura della scheda, la carta di «Il lavoro com'è
	adesso»): qui c'è solo ciò che sta dentro, a misura di finestra. La foto della pagina (solo Linux), il file di allora
	(il documento da leggere, l'immagine, il codice con i numeri di riga e i tre colori), il provino di una cartella di foto.
	Mai una pagina viva: è un disegno fermo, senza fuoco e fuori dal lettore di schermo (`inert`, `aria-hidden`).

	Il testo della figurina non è testo del documento: sta nel pulsante del punto, che ha già il suo nome (l'ora e la richiesta),
	e la figurina è un disegno. Per questo si scrive con il vetro: il testo sta in `data-t` e lo disegna `::before`, così non è
	testo del pulsante per chi lo legge (axe, il comando vocale: «Label in name») ma si vede come testo.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { renderMarkdown } from '../../chat/markdown';
	import { colora, langOf, righeNude, type Pezzo } from '../../code/highlight';
	import type { Disegno } from '../../file/comEra.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		carica,
		chiave = '',
		disegno: dato = null
	}: {
		/** Come si ottiene il disegno (la lettura sta al chiamante, che la ricorda). */
		carica?: (() => Promise<Disegno>) | undefined;
		/** Che cosa si disegna: cambia la chiave e si rilegge (la funzione `carica` può cambiare identità a ogni disegno). */
		chiave?: string;
		/** Oppure il disegno già pronto. */
		disegno?: Disegno | null;
	} = $props();

	let letto = $state<Disegno | null>(null);
	$effect(() => {
		void chiave;
		const c = untrack(() => carica);
		if (!c) {
			letto = null;
			return;
		}
		let vivo = true;
		letto = null;
		c()
			.then((d) => vivo && (letto = d))
			.catch(() => vivo && (letto = { tipo: 'vuota', frase: m.linea_figurina_non_so() }));
		return () => {
			vivo = false;
		};
	});
	const d = $derived(dato ?? letto);

	/** Il testo di un HTML (il markdown reso) passa al vetro: ogni parola diventa un `data-t` disegnato da `::before`. */
	function alVetro(html: string): string {
		if (typeof document === 'undefined') return html;
		const t = document.createElement('template');
		t.innerHTML = html;
		const giro = document.createTreeWalker(t.content, NodeFilter.SHOW_TEXT);
		const testi: Text[] = [];
		for (let n = giro.nextNode(); n; n = giro.nextNode())
			if ((n as Text).data.trim()) testi.push(n as Text);
		for (const n of testi) {
			const v = document.createElement('span');
			v.className = 'vetro';
			v.dataset.t = n.data;
			n.replaceWith(v);
		}
		return t.innerHTML;
	}

	// il codice: le righe attorno al punto citato (o le prime), con i loro numeri
	const RIGHE = 18;
	let righe = $state<Pezzo[][]>([]);
	let da = $state(0);
	$effect(() => {
		const x = d;
		if (x?.tipo !== 'codice') return;
		const testo = x.testo;
		const lingua = langOf(x.nome);
		const inizio = Math.max(0, (x.riga ?? 1) - 3);
		da = inizio;
		// l'ultimo a capo non è una riga (come nel lettore della cartella)
		const senzaUltima = (r: Pezzo[][]) => (r.length > 1 && !r.at(-1)!.length ? r.slice(0, -1) : r);
		const prese = (r: Pezzo[][]) => senzaUltima(r).slice(inizio, inizio + RIGHE);
		righe = prese(righeNude(testo));
		void colora(testo, lingua).then((out) => {
			if (out && d === x) righe = prese(out);
		});
	});
	const classe = $derived(
		d?.tipo === 'documento'
			? 'figura--documento'
			: d?.tipo === 'codice'
				? 'figura--codice'
				: d?.tipo === 'immagine'
					? 'figura--immagine'
					: d?.tipo === 'provino'
						? 'figura--provino'
						: d?.tipo === 'foto'
							? 'figura--foto'
							: ''
	);
</script>

<div class="sito figura {classe}" inert aria-hidden="true">
	{#if d?.tipo === 'foto'}
		<img src={d.url} alt="" />
	{:else if d?.tipo === 'immagine'}
		<img src={d.url} alt="" />
	{:else if d?.tipo === 'documento'}
		<article class="prosa">
			<!-- eslint-disable-next-line svelte/no-at-html-tags -- micromark esegue l'escape del sorgente -->
			{@html alVetro(renderMarkdown(d.markdown))}
		</article>
	{:else if d?.tipo === 'codice'}
		<p
			class="figura__nome vetro"
			data-t={d.riga ? m.linea_figurina_nome_riga({ nome: d.nome, riga: d.riga }) : d.nome}
		></p>
		<pre class="sorgente">{#each righe as r, i (i)}<span
					class="sorgente__riga"
					class:sorgente__riga--citata={d.riga === da + i + 1}
					><span class="sorgente__n vetro" data-t={da + i + 1}></span>{#each r as p, k (k)}<span
							class="vetro {p.ruolo ? `cod-${p.ruolo}` : ''}"
							data-t={p.testo}></span>{/each}{#if !r.length}<span class="vetro" data-t="&nbsp;"
						></span>{/if}</span
				>{/each}</pre>
	{:else if d?.tipo === 'provino'}
		<section>
			<div class="provino">
				{#each d.immagini as f (f.url)}
					<figure>
						<img src={f.url} alt="" />
						<figcaption class="vetro" data-t={f.nome}></figcaption>
					</figure>
				{/each}
				{#if d.altre}<p
						class="provino__altre vetro"
						data-t={m.linea_figurina_altre({ n: d.altre })}
					></p>{/if}
			</div>
		</section>
	{:else if d?.tipo === 'nome'}
		<p class="figura__nome vetro" data-t={d.nome}></p>
		<p class="figura__vuota vetro" data-t={d.frase}></p>
	{:else if d?.tipo === 'vuota'}
		<p class="figura__vuota vetro" data-t={d.frase}></p>
	{/if}
</div>

<style>
	/* il posto: tutto il contenitore (il disegno lo scala, `.segno__pagina > .sito`, `.scheda__miniatura > .sito`) */
	:global(.sito.figura) {
		position: absolute;
		inset: 0;
		overflow: hidden;
	}
	:global(.vetro::before) {
		content: attr(data-t);
	}
	/* la foto della pagina riempie la figurina, dall'alto: come l'ha vista la persona */
	:global(.figura--foto) {
		padding: 0;
	}
	:global(.figura--foto > img) {
		display: block;
		inline-size: 100%;
		block-size: 100%;
		object-fit: cover;
		object-position: top left;
	}
</style>
