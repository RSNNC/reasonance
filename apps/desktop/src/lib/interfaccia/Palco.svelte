<!--
	Il risultato (design system, componenti/anteprima.css): accanto alla conversazione, il posto più grande del primo
	schermo. La testata dice che cosa si guarda, con le tre viste («La pagina · La cartella · La storia») e i comandi del
	risultato; sotto, la finestra con ciò che si guarda. Al telefono non sta accanto alla conversazione: si apre a tutto
	schermo e «Torna alla chat» la richiude.

	Dentro, la pagina (risultato/Pagina.svelte), la cartella (risultato/Cartella.svelte) e la storia
	(risultato/Storia.svelte). Sulla pagina la testata ha «Indica una parte», «In una finestra» e «Altro sulla pagina» (Apri
	nel browser, Ricarica la pagina, Spegni il sito); con la pagina in una finestra sua, al suo posto «La pagina è in una
	finestra sua · Riportala qui».
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icona from '../aspetto/Icona.svelte';
	import Menu from '../aspetto/Menu.svelte';
	import { sale, scende } from '../aspetto/transizioni';
	import { escPrima, gruppo } from '../aspetto/tastiera';
	import { durata, ridotto } from '../aspetto/movimento';
	import { untrack } from 'svelte';
	import type { PanelTab } from '../preferences.svelte';
	import { m } from '../paraglide/messages.js';

	let {
		stretta = false,
		aperto = false,
		modo,
		indirizzo,
		onModo,
		onChiudi,
		onStacca,
		onFermaServer,
		onRicarica,
		indica,
		spenta = false,
		staccata = false,
		onRiporta,
		passato,
		anteprima,
		attivita,
		codice
	}: {
		/** Al telefono il risultato è un foglio a tutto schermo. */
		stretta?: boolean;
		/** Al telefono: il foglio è aperto. */
		aperto?: boolean;
		modo: PanelTab;
		/** L'indirizzo dell'anteprima, per aprirla nel browser. */
		indirizzo?: string | undefined;
		onModo: (m: PanelTab) => void;
		onChiudi: () => void;
		onStacca?: (() => void) | undefined;
		onFermaServer?: (() => void) | undefined;
		onRicarica?: (() => void) | undefined;
		/** «Indica una parte»: acceso o no, pronto (c'è una pagina col suo ponte) o no, e il comando. */
		indica?: { acceso: boolean; pronto: boolean; onIndica: () => void } | undefined;
		/** Non c'è una pagina accesa: la testata dice «spenta». */
		spenta?: boolean;
		/** La pagina è in una finestra sua: al suo posto «Riportala qui». */
		staccata?: boolean;
		onRiporta?: (() => void) | undefined;
		/**
		 * Si guarda com'era un punto della linea (#387): il risultato porta l'anello del ritorno e dice «Com'era alle…»; da qui
		 * si torna ad adesso («Torna ad adesso», Esc).
		 */
		passato?: { ora: string; onAdesso: () => void } | undefined;
		anteprima: Snippet;
		attivita: Snippet;
		codice: Snippet;
	} = $props();

	const VISTE: { valore: PanelTab; nome: () => string }[] = [
		{ valore: 'preview', nome: m.app_palco_vista_pagina },
		{ valore: 'code', nome: m.app_palco_vista_cartella },
		{ valore: 'activity', nome: m.app_palco_vista_storia }
	];

	/** Esc torna ad adesso, dopo ciò che ha la precedenza: le finestre con il velo, i menu, la scheda del punto. */
	function tasti(e: KeyboardEvent): void {
		if (e.key !== 'Escape' || e.defaultPrevented || !passato || escPrima('passato')) return;
		e.preventDefault();
		passato.onAdesso();
	}

	/**
	 * «com'è adesso» torna solo a uscita finita del chip (come nel percorso): prima per 300 ms si leggevano tutti e due.
	 */
	let titoloVisibile = $state(untrack(() => !passato));
	$effect(() => {
		if (passato) {
			titoloVisibile = false;
			return;
		}
		const t = setTimeout(() => (titoloVisibile = true), untrack(() => durata('--t-uscita')) || 0);
		return () => clearTimeout(t);
	});

	// ---------- Il foglio del telefono sale dal basso e scende (il percorso: apriAnteprima / chiudiAnteprima) ----------
	let sezione = $state<HTMLElement>();
	/** Mentre il foglio scende resta visibile (il foglio, chiuso, è `visibility: hidden`). */
	let scendendo = $state(false);
	let eraAperto = untrack(() => stretta && aperto);
	$effect(() => {
		const a = stretta && aperto;
		untrack(() => {
			if (a === eraAperto) return;
			eraAperto = a;
			if (!sezione || typeof sezione.animate !== 'function') return;
			if (a) {
				scendendo = false;
				sezione.animate(
					ridotto()
						? [{ opacity: 0 }, { opacity: 1 }]
						: [{ transform: 'translateY(100%)' }, { transform: 'none' }],
					{
						duration: durata(ridotto() ? '--t-medio' : '--t-entrata'),
						easing: getComputedStyle(sezione).getPropertyValue(
							ridotto() ? '--curva-dissolvenza' : '--curva-entrata'
						)
					}
				);
			} else if (stretta) {
				scendendo = true;
				const via = sezione.animate(
					ridotto()
						? [{ opacity: 1 }, { opacity: 0 }]
						: [{ transform: 'none' }, { transform: 'translateY(100%)' }],
					{
						duration: durata('--t-dissolvenza'),
						easing: getComputedStyle(sezione).getPropertyValue('--curva-uscita'),
						fill: 'forwards'
					}
				);
				via.onfinish = () => {
					scendendo = false;
					via.cancel();
				};
			}
		});
	});

	let altro = $state(false);
	let ancoraAltro = $state<HTMLElement>();
	async function apriFuori() {
		altro = false;
		if (!indirizzo) return;
		const { apriNelBrowser } = await import('../chat/markdown');
		void apriNelBrowser(indirizzo);
	}
</script>

<svelte:window onkeydown={tasti} />

<section
	class="anteprima"
	id="palco"
	bind:this={sezione}
	aria-label={m.app_palco_risultato()}
	data-aperta={aperto || scendendo || undefined}
	data-passato={passato ? '' : undefined}
	inert={stretta && !aperto}
>
	<div class="anteprima__testa">
		<div class="viste" role="tablist" aria-label={m.app_palco_che_cosa_guardare()} use:gruppo>
			{#each VISTE as v (v.valore)}
				<button
					type="button"
					role="tab"
					class="viste__vista"
					id="vista-{v.valore}"
					aria-selected={modo === v.valore}
					aria-controls="pannello-palco"
					tabindex={modo === v.valore ? 0 : -1}
					onclick={() => onModo(v.valore)}>{v.nome()}</button
				>
			{/each}
		</div>
		{#if passato}
			<span class="anteprima__quando" data-quando in:sale out:scende
				><Icona nome="indietro" /><span
					>{passato.ora
						? m.app_palco_comera_alle({ ora: passato.ora })
						: m.app_palco_comera_prima()}</span
				></span
			>
		{:else if modo === 'preview' && titoloVisibile}<span
				class="anteprima__titolo"
				data-anteprima-titolo
				>{staccata
					? m.app_palco_titolo_in_finestra()
					: spenta
						? m.app_palco_titolo_spenta()
						: m.app_palco_titolo_adesso()}</span
			>{/if}
		<div class="anteprima__comandi">
			{#if passato}
				<button
					type="button"
					class="comando comando--ritorno"
					data-adesso
					in:sale
					out:scende
					onclick={passato.onAdesso}>{m.app_palco_torna_ad_adesso()}</button
				>
			{/if}
			{#if modo === 'preview' && indica && !staccata}
				<button
					type="button"
					class="comando comando--discreto"
					data-indica
					aria-pressed={indica.acceso}
					aria-disabled={!indica.pronto || undefined}
					title={indica.pronto ? undefined : m.app_palco_indica_quando_pagina()}
					onclick={() => indica.pronto && indica.onIndica()}
					><Icona nome="indica" />{m.app_palco_indica()}</button
				>
			{/if}
			<!-- col sito spento la testata tiene i suoi comandi (percorso `#sito-spento`): «In una finestra» e «…» ci sono, spenti, come «Indica
			     una parte», e dicono quando serviranno -->
			{#if modo === 'preview' && (onStacca || spenta) && !stretta && !staccata}
				<button
					type="button"
					class="comando comando--discreto"
					data-stacca
					aria-disabled={!onStacca || undefined}
					aria-label={m.app_palco_in_finestra()}
					title={onStacca
						? m.app_palco_pagina_in_finestra_titolo()
						: m.app_palco_indica_quando_pagina()}
					onclick={() => onStacca?.()}
					><Icona nome="stacca" /><span class="comando__nome">{m.app_palco_in_finestra()}</span
					></button
				>
			{/if}
			{#if modo === 'preview' && (indirizzo || onFermaServer || onRicarica || spenta) && !staccata}
				<button
					type="button"
					class="comando comando--discreto comando--icona"
					bind:this={ancoraAltro}
					aria-haspopup="dialog"
					aria-expanded={altro}
					aria-label={m.app_palco_altro_sulla_pagina()}
					title={m.app_palco_altro()}
					onclick={() => (altro = !altro)}><Icona nome="altro" /></button
				>
			{/if}
			<button type="button" class="comando anteprima__chiudi" onclick={onChiudi}
				>{m.app_palco_torna_alla_chat()}</button
			>
		</div>
	</div>
	{#if staccata && modo === 'preview'}
		<!-- al posto della pagina: è il pannello della scheda «La pagina» (la scheda lo controlla, aria-controls) -->
		<div
			class="anteprima__altrove"
			id="pannello-palco"
			role="tabpanel"
			aria-labelledby="vista-{modo}"
		>
			<Icona nome="stacca" grande />
			<p class="anteprima__altrove-titolo">{m.app_palco_altrove_titolo()}</p>
			<p class="anteprima__altrove-frase">
				{m.app_palco_altrove_frase()}
			</p>
			{#if onRiporta}<button type="button" class="comando" onclick={onRiporta}
					>{m.app_palco_riportala_qui()}</button
				>{/if}
		</div>
	{:else}
		<div
			class="anteprima__finestra"
			id="pannello-palco"
			role="tabpanel"
			aria-labelledby="vista-{modo}"
		>
			{#if modo === 'preview'}
				{@render anteprima()}
			{:else if modo === 'activity'}
				{@render attivita()}
			{:else}
				{@render codice()}
			{/if}
		</div>
	{/if}
</section>

<Menu
	bind:aperto={altro}
	ancora={ancoraAltro}
	etichetta={m.app_palco_altro_sulla_pagina()}
	ruolo="dialog"
>
	{#if indirizzo || spenta}
		<button
			type="button"
			class="menu__voce"
			aria-disabled={!indirizzo || undefined}
			title={indirizzo ? undefined : m.app_palco_indica_quando_pagina()}
			onclick={() => indirizzo && apriFuori()}
			><span
				><b>{m.app_palco_apri_nel_browser()}</b>{#if indirizzo}<span class="menu__stato file"
						>{indirizzo}</span
					>{/if}</span
			></button
		>
	{/if}
	{#if onRicarica}
		<button
			type="button"
			class="menu__voce"
			onclick={() => {
				altro = false;
				onRicarica();
			}}
			><span
				><b>{m.app_palco_ricarica()}</b><span class="menu__stato"
					>{m.app_palco_ricarica_stato()}</span
				></span
			></button
		>
	{/if}
	{#if onFermaServer}
		<button
			type="button"
			class="menu__voce"
			onclick={() => {
				altro = false;
				onFermaServer();
			}}
			><span
				><b>{m.app_palco_spegni()}</b><span class="menu__stato">{m.app_palco_spegni_stato()}</span
				></span
			></button
		>
	{/if}
</Menu>
