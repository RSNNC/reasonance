<!--
	Il risultato (design system, componenti/anteprima.css): accanto alla conversazione, il posto più grande del primo
	schermo. La testata dice che cosa si guarda, con le tre viste («La pagina · La cartella · La storia») e i comandi del
	risultato; sotto, la finestra con ciò che si guarda. Al telefono non sta accanto alla conversazione: si apre a tutto
	schermo e «Torna alla chat» la richiude.

	Dentro, la pagina (risultato/Pagina.svelte), la cartella (risultato/Cartella.svelte) e la storia
	(risultato/Storia.svelte). Sulla pagina la testata ha «Indica una parte», «In una finestra» e «Altro sulla pagina»
	(Ricarica la pagina, Apri nel browser, Spegni il sito, e in fondo l'indirizzo: #430); con la pagina in una finestra sua,
	«In una finestra» resta, premuto (premuto vuol dire «riportala»), il «…» resta com'è (la barra non cambia forma: «Ricarica la
	pagina» arriva alla finestra, «Apri nel browser» e «Spegni il sito» riguardano il sito), il titolo dice lo stesso «com'è adesso»,
	e al posto della pagina c'è «La pagina è in una finestra sua · Riportala nel risultato» (#428, giudizio dell'app: B1, M1). Col
	sito spento «Indica una parte», «In una finestra» e il «…» sono spenti e dicono quando serviranno; un comando premuto resta attivo.
	Quando la pagina torna il riquadro sfuma via (`--t-uscita`) e, nel momento in cui ha finito, la pagina entra con la sola opacità
	(`--t-dissolvenza`): attesa zero, e mai i due insieme (#432, `riporta()` del percorso); nessuna dissolvenza quando a cambiare è solo
	la vista.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icona from '../aspetto/Icona.svelte';
	import Menu from '../aspetto/Menu.svelte';
	import { dissolviDopo, sale, scende, sfumaVia } from '../aspetto/transizioni';
	import type { TransitionConfig } from 'svelte/transition';
	import { escPrima, gruppo } from '../aspetto/tastiera';
	import { durata, ridotto } from '../aspetto/movimento';
	import { untrack } from 'svelte';
	import type { PanelTab } from '../preferences.svelte';
	import { annuncia } from '../annunci.svelte';
	import { indirizzoCorto } from '../preview/indirizzo';
	import { m } from '../paraglide/messages.js';
	import { SEGNO, dividi } from './Frase.svelte';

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
		storiaSpenta = false,
		senzaPagina = false,
		soloCartella = false,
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
		/** La pagina è in una finestra sua: «In una finestra» è premuto, e al posto della pagina c'è «Riportala nel risultato». */
		staccata?: boolean;
		onRiporta?: (() => void) | undefined;
		/**
		 * Si guarda com'era un punto della linea (#387): il risultato porta l'anello del ritorno e dice «Com'era alle…»; da qui
		 * si torna ad adesso («Torna ad adesso», Esc).
		 */
		passato?: { ora: string; onAdesso: () => void } | undefined;
		/** Prima della prima domanda (#426) la storia non c'è ancora: «La storia» è spenta e dice quando comincia. */
		storiaSpenta?: boolean;
		/** La cartella non ha una pagina né un sito da accendere (#426): «Indica una parte» dice che serve una pagina, non un sito acceso. */
		senzaPagina?: boolean;
		/** Una cartella di documenti, senza pagina né sito (#436): «La cartella» è la prima vista e «La pagina» va in fondo, come in un progetto senza sito. */
		soloCartella?: boolean;
		anteprima: Snippet;
		attivita: Snippet;
		codice: Snippet;
	} = $props();

	type Vista = { valore: PanelTab; nome: () => string; dallaPrimaRichiesta?: boolean };
	const PAGINA: Vista = { valore: 'preview', nome: m.app_palco_vista_pagina };
	const CARTELLA: Vista = { valore: 'code', nome: m.app_palco_vista_cartella };
	// la storia racconta le richieste: prima della prima (la casa col progetto, #426) non c'è
	const STORIA: Vista = {
		valore: 'activity',
		nome: m.app_palco_vista_storia,
		dallaPrimaRichiesta: true
	};
	const VISTE = $derived(soloCartella ? [CARTELLA, STORIA, PAGINA] : [PAGINA, CARTELLA, STORIA]);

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
	// col sito spento il «…» è spento: un menu rimasto aperto si chiude. Con la pagina in un'altra finestra resta com'è (B1): la barra non
	// cambia forma per un cambio di stato, e le sue voci riguardano il sito, non la finestra in cui sta la pagina
	$effect(() => {
		if (spenta) altro = false;
	});

	// ---------- La pagina che torna dalla finestra sua (M6) ----------
	/**
	 * Il riquadro «La pagina è in una finestra sua» e la pagina stanno nella stessa cella: quando la pagina torna, il riquadro sfuma via in
	 * `--t-uscita` e, nel momento in cui ha finito, la pagina entra con la sola opacità (`--t-dissolvenza`, `--curva-dissolvenza`): attesa
	 * zero, circa 700 ms in tutto, e mai due scritte leggibili insieme (#432, `riporta()` del percorso; prima la dissolvenza era incrociata e
	 * per 400 ms si leggevano tutte e due). La finestra staccata è del sistema: quando la si chiude sparisce, non passa mai sopra il riquadro.
	 * Solo se a cambiare è davvero lo stacco: passare a «La cartella» o «La storia» mentre la pagina è staccata cambia lo stesso il ramo, e
	 * quelle viste non devono sfumare.
	 */
	let eraAltrove = untrack(() => staccata && modo === 'preview');
	let tornata = false;
	$effect.pre(() => {
		const altrove = staccata && modo === 'preview';
		const torna = !staccata;
		untrack(() => {
			tornata = eraAltrove && !altrove && torna;
			eraAltrove = altrove;
		});
	});
	/** La pagina che riappare: dopo l'uscita del riquadro, se è un ritorno vero, altrimenti niente. */
	function ritorno(nodo: Element): TransitionConfig {
		return tornata ? dissolviDopo(nodo) : { duration: 0 };
	}
	/** Il riquadro che lascia il posto: sfuma via sul posto, senza muoversi, prima che la pagina arrivi. */
	function riquadroVia(nodo: Element): TransitionConfig {
		if (!tornata) return { duration: 0 };
		// non è più «il pannello»: mentre la pagina arriva, la scheda «La pagina» comanda quella nuova
		nodo.removeAttribute('id');
		nodo.setAttribute('aria-hidden', 'true');
		(nodo as HTMLElement).inert = true;
		return sfumaVia(nodo);
	}
	/** «Indirizzo 127.0.0.1:5173»: l'indirizzo senza protocollo, piccolo, in fondo al menu, e si seleziona per copiarlo (D10). */
	const nota = dividi(m.app_palco_indirizzo({ indirizzo: SEGNO }));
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
					aria-disabled={(v.dallaPrimaRichiesta && storiaSpenta) || undefined}
					title={v.dallaPrimaRichiesta && storiaSpenta ? m.app_palco_storia_spenta() : undefined}
					tabindex={modo === v.valore ? 0 : -1}
					onclick={() => {
						// la storia comincia con la prima richiesta: prima il clic non fa niente (resta com'è, e dice perché)
						if (v.dallaPrimaRichiesta && storiaSpenta) return;
						onModo(v.valore);
					}}>{v.nome()}</button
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
				>{spenta ? m.app_palco_titolo_spenta() : m.app_palco_titolo_adesso()}</span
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
					title={indica.pronto
						? undefined
						: spenta && !senzaPagina
							? m.app_palco_indica_quando_sito()
							: m.app_palco_indica_quando_pagina()}
					onclick={() => indica.pronto && indica.onIndica()}
					><Icona nome="indica" />{m.app_palco_indica()}</button
				>
			{/if}
			<!-- col sito spento la testata tiene i suoi comandi (percorso `#menu-pagina-spento`): «Indica una parte», «In una finestra» e il «…»
			     ci sono, spenti, e dicono quando serviranno (giudizio #428/#430 I1, N3). «In una finestra» con la pagina staccata è premuto
			     e riporta la pagina: premuto vuol dire «riportala», quindi resta attivo anche col sito spento (N2) -->
			{#if modo === 'preview' && (onStacca || spenta || staccata) && !stretta}
				<button
					type="button"
					class="comando comando--discreto"
					data-stacca
					aria-pressed={staccata}
					aria-disabled={(!onStacca && !staccata) || undefined}
					aria-label={m.app_palco_in_finestra()}
					title={onStacca || staccata
						? m.app_palco_pagina_in_finestra_titolo()
						: m.app_palco_in_finestra_quando_sito()}
					onclick={(e) => {
						// il secondo clic di un doppio clic non fa niente: «In una finestra» è un comando che alterna, e senza questo il
						// primo riporterebbe la pagina e il secondo la staccherebbe di nuovo (due finestre una dopo l'altra)
						if (e.detail > 1) return;
						if (staccata) onRiporta?.();
						else onStacca?.();
					}}
					><Icona nome="stacca" /><span class="comando__nome">{m.app_palco_in_finestra()}</span
					></button
				>
			{/if}
			{#if modo === 'preview' && (indirizzo || onFermaServer || onRicarica || spenta)}
				<button
					type="button"
					class="comando comando--discreto comando--icona"
					bind:this={ancoraAltro}
					aria-haspopup="dialog"
					aria-expanded={altro}
					aria-disabled={spenta || undefined}
					aria-label={m.app_palco_altro_sulla_pagina()}
					title={spenta ? m.app_palco_altro_quando_sito() : m.app_palco_altro()}
					onclick={() => {
						if (!spenta) altro = !altro;
					}}><Icona nome="altro" /></button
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
			out:riquadroVia
		>
			<Icona nome="stacca" grande />
			<p class="anteprima__altrove-titolo">{m.app_palco_altrove_titolo()}</p>
			<p class="anteprima__altrove-frase">
				{m.app_palco_altrove_frase()}
			</p>
			{#if onRiporta}<button type="button" class="comando" data-riporta onclick={onRiporta}
					>{m.app_palco_riportala()}</button
				>{/if}
		</div>
	{:else}
		<!-- la pagina che torna dalla finestra staccata riappare con la dissolvenza (nel percorso `riporta()`; la prima metà è della finestra del
		     sistema), sopra il riquadro che lascia il posto; passando da una vista all'altra non sfuma -->
		<div
			class="anteprima__finestra"
			id="pannello-palco"
			role="tabpanel"
			aria-labelledby="vista-{modo}"
			in:ritorno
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
	variante="comandi"
>
	{#if onRicarica}
		<button
			type="button"
			class="menu__voce"
			data-ricarica
			onclick={() => {
				altro = false;
				onRicarica();
				annuncia(m.app_palco_pagina_ricaricata());
			}}><Icona nome="rifai" /><b>{m.app_palco_ricarica()}</b></button
		>
	{/if}
	{#if indirizzo}
		<button type="button" class="menu__voce" data-apri-fuori onclick={() => void apriFuori()}
			><Icona nome="browser" /><b>{m.app_palco_apri_nel_browser()}</b></button
		>
	{/if}
	{#if onFermaServer}
		<hr class="menu__filo" />
		<button
			type="button"
			class="menu__voce"
			data-spegni
			title={m.app_palco_spegni_stato()}
			onclick={() => {
				altro = false;
				onFermaServer();
			}}><Icona nome="spegni" /><b>{m.app_palco_spegni()}</b></button
		>
	{/if}
	{#if indirizzo}
		<hr class="menu__filo" />
		<p class="menu__indirizzo">{nota[0]}<span>{indirizzoCorto(indirizzo)}</span>{nota[1]}</p>
	{/if}
</Menu>

<style>
	/* il riquadro e la pagina nella stessa cella della griglia del risultato: mentre la pagina torna stanno una sopra l'altra (la pagina,
	   che ha `position: relative`, sta sopra), invece di una sotto l'altra con il vuoto che cresce */
	:global(.anteprima) > :global(.anteprima__altrove),
	:global(.anteprima) > :global(.anteprima__finestra) {
		grid-row: 2;
		grid-column: 1;
	}
</style>
