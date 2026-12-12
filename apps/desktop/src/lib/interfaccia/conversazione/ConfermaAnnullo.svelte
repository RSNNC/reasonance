<!--
	La domanda di «Annulla il ritorno» dentro la riga del ritorno (design system `percorso-v1.8.17`, #392:
	`.evento-riga__conferma`). Annullare un ritorno rimette i file com'erano subito prima; quando il ritorno è tutto ciò che
	cambierebbe il comando agisce subito (`turno.annullaDallaRiga`), e quando dopo è cambiato altro (risposte arrivate dopo,
	un file toccato a mano) la riga lo dice prima, qui, con ciò che tornerebbe: niente finestra al centro. Sta nella riga della
	conversazione e nella riga della storia, la stessa. Si apre e si chiude come una riga del registro (altezza e dissolvenza,
	`--t-medio` e `--t-uscita`; con meno movimento niente), il fuoco va a «Lascia così» (annullare butta via lavoro: il comando
	sicuro per primo, come la finestra di prima) e Esc, dentro la domanda, è «Lascia così».
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import * as ripristino from '../../file/ripristino.svelte';
	import { ora as oraDi } from '../../chat/ore';
	import { curva, durata, ridotto, token } from '../../aspetto/movimento';
	import { SEGNO, dividi } from '../Frase.svelte';
	import { m } from '../../paraglide/messages.js';

	/**
	 * Di quale ritorno: la risposta e il suo `k`. La domanda c'è solo se è quella aperta in `ui.annulloAperto`. `qui`: la riga
	 * in cui sta (la conversazione o la storia); la domanda si apre in tutte e due se si vedono, ma il fuoco va a quella da cui si
	 * è chiesto.
	 */
	let {
		id,
		k,
		qui,
		tornaA
	}: {
		id: string;
		k: number;
		qui: 'chat' | 'storia';
		tornaA: () => HTMLElement | null | undefined;
	} = $props();

	const a = $derived(
		ui.annulloAperto?.id === id && ui.annulloAperto.k === k ? ui.annulloAperto : null
	);
	const piano = $derived(a?.piano ?? null);
	const righe = $derived(piano ? ripristino.pianoInParole(piano) : []);
	const quanti = $derived(piano ? ripristino.quanti(piano) : 0);
	const testo = $derived(
		a
			? dividi(m.conversazione_tornano_annullo({ cartella: SEGNO, ora: oraDi(a.alle) }))
			: (['', ''] as [string, string])
	);

	let domanda = $state<HTMLElement>();
	let lascia = $state<HTMLButtonElement>();
	// il fuoco va al comando sicuro quando la domanda si apre, e la riga resta in vista (sopra il campo, in fondo alla conversazione):
	// una volta sola, all'apertura. Il resto della pagina può cambiare mentre è aperta (un'altra risposta che arriva) senza
	// riportare il fuoco su «Lascia così» a chi è già andato al comando accanto.
	$effect(() => {
		if (!domanda || !lascia) return;
		untrack(() => {
			if (a?.da !== qui) return;
			lascia?.focus({ preventScroll: true });
		});
	});
	/** Chi scorre la riga: il primo antenato che scorre davvero (la lista dei turni, la storia, o la finestra). */
	function chiScorre(da: HTMLElement): HTMLElement {
		for (let e = da.parentElement; e; e = e.parentElement) {
			const o = getComputedStyle(e).overflowY;
			if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e;
		}
		return document.documentElement;
	}
	/**
	 * Finita di allargarsi, la riga intera (la sua frase e la domanda) sta in vista, sopra il campo (`scroll-padding-block-end`
	 * del foglio) se ci sta; se è tagliata in cima o è più alta di ciò che la lista lascia vedere, in cima c'è il suo inizio, con
	 * la frase, il titolo e i due comandi (nelle finestre basse e a testo grande i comandi stanno sotto il titolo:
	 * `.evento-riga__comandi` nel foglio); se è tagliata in fondo, quanto basta. Un calcolo e non `scrollIntoView({ block:
	 * 'nearest' })`: lì la lista che segue il fondo (`agganciatoAlFondo`) se la riprende.
	 */
	function inVista() {
		if (!domanda || a?.da !== qui) return;
		const riga = domanda.parentElement ?? domanda;
		const scorre = chiScorre(domanda);
		const sr =
			scorre === document.documentElement
				? { top: 0, bottom: innerHeight }
				: scorre.getBoundingClientRect();
		const sotto = parseFloat(getComputedStyle(scorre).scrollPaddingBlockEnd) || 0; // il campo che resta attaccato in fondo
		const r = riga.getBoundingClientRect();
		const respiro = parseFloat(getComputedStyle(document.documentElement).fontSize) / 2;
		let d = 0;
		if (r.height > sr.bottom - sotto - sr.top || r.top < sr.top) d = r.top - sr.top - respiro;
		else if (r.bottom > sr.bottom - sotto) d = r.bottom - (sr.bottom - sotto) + respiro;
		if (d) scorre.scrollBy({ top: d, behavior: ridotto() ? 'auto' : 'smooth' });
	}

	// `percorso-v1.8.18` (giudizio della #392): la domanda esce da sé, prima di togliersi, come nel disegno. Finché esce c'è lei e non il comando della riga (mai due «Annulla il ritorno»
	// insieme: `ui.annulloAperto` resta finché ha finito), il fuoco resta su «Lascia così» (un'uscita di Svelte renderebbe inerte ciò che esce e il fuoco cadrebbe sul corpo
	// della pagina), e a fine uscita il comando della riga torna e prende il fuoco. L'uscita di Svelte (`out:chiude`) resta per gli altri modi in cui la domanda se ne va.
	let esce = false;
	let uscitaFatta = false; // l'ha già fatta da sé: quella di Svelte non ha più niente da mostrare
	function chiudi() {
		if (esce) return;
		esce = true;
		const fine = () => {
			uscitaFatta = true;
			ui.ritorno?.lasciaStareAnnullo();
			void tick().then(() => {
				esce = false;
				uscitaFatta = false;
				tornaA()?.focus({ preventScroll: true });
			});
		};
		if (!domanda || ridotto()) return fine();
		domanda.style.pointerEvents = 'none';
		const h = domanda.offsetHeight;
		domanda.animate(
			[
				{ height: `${h}px`, opacity: 1, overflow: 'hidden' },
				{ height: '0px', opacity: 0, overflow: 'hidden' }
			],
			{
				duration: durata('--t-uscita'),
				easing: token('--curva-uscita') || 'ease',
				fill: 'forwards'
			}
		).onfinish = fine;
	}

	// la riga si allarga di una domanda, come una riga del registro che si apre (`apriRiga`, percorso)
	const apre = (nodo: Element) => {
		const h = (nodo as HTMLElement).offsetHeight;
		return {
			duration: ridotto() ? 0 : durata('--t-medio'),
			easing: curva('--curva-standard'),
			css: (t: number) => `overflow: hidden; height: ${t * h}px; opacity: ${t}`
		};
	};
	const chiude = (nodo: Element) => {
		const h = (nodo as HTMLElement).offsetHeight;
		return {
			duration: ridotto() || uscitaFatta ? 0 : durata('--t-uscita'),
			easing: curva('--curva-uscita'),
			css: (t: number) => `overflow: hidden; height: ${t * h}px; opacity: ${t}`
		};
	};
</script>

{#if a}
	<!-- Esc dentro la domanda è «Lascia così»: il gruppo ascolta il tasto, i comandi veri sono i due pulsanti -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<div
		class="evento-riga__conferma"
		role="group"
		aria-label={m.conversazione_annullare_titolo({ ora: oraDi(a.alle) })}
		bind:this={domanda}
		onkeydown={(e) => {
			if (e.key !== 'Escape') return;
			e.preventDefault();
			e.stopPropagation();
			chiudi();
		}}
		in:apre
		out:chiude
		onintroend={inVista}
	>
		<p class="evento-riga__titolo">{m.conversazione_annullare_titolo({ ora: oraDi(a.alle) })}</p>
		{#if a.errore}
			<p>{a.errore}</p>
		{:else if quanti === 0}
			<p>{m.conversazione_gia_come_prima_ritorno()}</p>
		{:else}
			<p>{testo[0]}<b>{a.cartella}</b>{testo[1]}</p>
			{#if righe.length}
				<ul class="evento-riga__file">
					{#each righe as r (r.frase)}
						<li>
							{r.frase}:
							{#each r.nomi as n, i (n)}<code>{n}</code>{i < r.nomi.length - 1
									? ', '
									: ''}{/each}{#if r.altri}&nbsp;{m.conversazione_e_altri({ n: r.altri })}{/if}.
						</li>
					{/each}
				</ul>
			{/if}
			{#if a.dopo > 0}
				<p>
					{a.dopo === 1
						? m.conversazione_dopo_annullo_una()
						: m.conversazione_dopo_annullo_molte({ n: a.dopo })}
				</p>
				<p class="evento-riga__nota">{m.conversazione_non_torna({ nome: a.ai })}</p>
			{:else}
				<!-- niente è arrivato dopo il ritorno (un file toccato a mano): annullare non toglie lavoro dell'AI -->
				<p class="evento-riga__nota">{m.conversazione_subito_dopo()}</p>
			{/if}
		{/if}
		<div class="evento-riga__comandi">
			<button type="button" class="comando comando--discreto" bind:this={lascia} onclick={chiudi}
				>{quanti > 0 && !a.errore
					? m.conversazione_lascia_cosi()
					: m.conversazione_chiudi()}</button
			>
			{#if quanti > 0 && !a.errore}
				<button
					type="button"
					class="comando comando--ritorno"
					onclick={() => ui.ritorno?.confermaAnnullo()}
					>{m.risultato_storia_annulla_ritorno()}</button
				>
			{/if}
		</div>
	</div>
{/if}
