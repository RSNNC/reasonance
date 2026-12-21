<!--
	Un avviso (design system, componenti/cartella.css, `.avviso`): il titolo e il testo, i comandi, la × nell'angolo. Sta nella pila (`Avvisi.svelte`)
	oppure, per un avviso fermo nella forma stretta della casa, è una riga in cima alla colonna della casa (`casa/Casa.svelte`, `riga`; #436, punto 3):
	è lo stesso avviso, con la sua ×, il suo comando e il suo segno a sinistra, ma non sta sopra la casa: sta nella pagina, e scorre con lei.

	Entra dal suo posto (`entraAvviso`: scende dall'alto, sale dal basso) dopo che la pila si è mossa per fargli posto (#436, punto 1: mai una carta che
	passa sopra un'altra); la riga entra dopo che la casa le ha fatto posto. Esce sfumando sul posto. Chiudendosi rimette il fuoco dov'era, o sul
	controllo da cui è nato (punto 4); il suo posto nel Tab è subito dopo quel controllo (punto 7: `ordineDelTab`).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { TransitionConfig } from 'svelte/transition';
	import Icona from '../../aspetto/Icona.svelte';
	import {
		entrati,
		memoriaDelFuoco,
		origineDelGesto,
		posizioniDellaPila,
		prossimoNellaColonna,
		ricordaIlGesto,
		rimettiIlFuoco,
		ritardaIlTempo,
		spostamentoDellaCarta,
		tempoDellAvviso
	} from '../../aspetto/avviso';
	import { durata, ridotto } from '../../aspetto/movimento';
	import { avvisoEsce, entra } from '../../aspetto/transizioni';
	import { avvisi, chiudi, togli, type Avviso } from '../../avvisi.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		a,
		riga = false,
		onUscito
	}: {
		a: Avviso;
		/** È la riga della casa (#436, punto 3), non una carta della pila. */
		riga?: boolean;
		/** Ha finito di uscire (sfumato del tutto): la pila rifà i posti, la casa si richiude. */
		onUscito?: ((carta: HTMLElement) => void) | undefined;
	} = $props();

	let carta = $state<HTMLElement>();
	/** Chi lo vede ha già letto la sua frase al lettore di schermo? Il titolo e il testo restano comunque: la zona `role="status"` li annuncia. */
	const corto = $derived(!!a.corto && ui.stretta);

	/**
	 * L'entrata. Dal suo posto verso il suo posto (`dalBasso`: nella metà bassa della finestra sale, altrimenti scende). Dopo che ciò che la
	 * precede ha finito di muoversi: se per fargli posto la pila deve scendere (c'è chi sta già in vista e non sta uscendo), prima scende la pila
	 * (`--t-medio`) e poi entra lui; se la pila sale (il nuovo è più basso di chi è uscito) sale insieme all'entrata, e lì non si toccano. La riga
	 * della casa entra dopo che la casa le ha fatto posto (`--t-colonne`; con meno movimento le parti sfumano e basta). Il suo tempo parte da
	 * quando compare. Un avviso che passa dalla pila alla riga (o al contrario) è già entrato: non entra di nuovo.
	 */
	function entraAvviso(nodo: Element): TransitionConfig {
		const el = nodo as HTMLElement;
		if (entrati.has(a.id)) return { duration: 0 };
		entrati.add(a.id);
		let ritardo = 0;
		if (riga) ritardo = ridotto() ? 0 : durata('--t-colonne', el);
		else {
			const pila = el.closest<HTMLElement>('.avvisi');
			const verso = document.documentElement.hasAttribute('data-avvisi-in-basso') ? -1 : 1;
			const altri = pila
				? posizioniDellaPila(
						pila,
						document.querySelector('.elenco:not([hidden])') ? -1 : verso
					).filter((p) => p.el !== el)
				: [];
			const scende = altri.some((p) => Math.abs(p.y) > Math.abs(spostamentoDellaCarta(p.el)) + 0.5);
			if (scende) ritardo = durata('--t-medio', el);
		}
		if (ritardo > 0) {
			el.setAttribute('data-in-arrivo', '');
			setTimeout(() => el.removeAttribute('data-in-arrivo'), ritardo);
			ritardaIlTempo(el, ritardo);
		}
		const dalBasso = !riga && el.getBoundingClientRect().top > innerHeight / 2;
		const base = entra(el, { verso: dalBasso ? 1 : -1 });
		return { ...base, delay: (base.delay ?? 0) + ritardo };
	}

	/** L'uscita: sfuma sul posto e dice fino a quando. Un avviso che cambia solo posto (dalla pila alla riga) non esce: continua altrove. */
	function esceAvviso(nodo: Element): TransitionConfig {
		if (avvisi.some((x) => x.id === a.id)) return { duration: 0 };
		(nodo as HTMLElement).setAttribute('data-esce', '');
		return avvisoEsce(nodo);
	}

	onMount(() => {
		const el = carta;
		if (!el) return;
		// il controllo da cui è nato (il gesto è di poco prima: il menu è già uscito, il fuoco è tornato al suo «…») e dov'era il fuoco prima di entrarci
		const ricordo = { origine: origineDelGesto(a.gesto), prima: null as HTMLElement | null };
		memoriaDelFuoco.set(el, ricordo);
		const dentro = (e: FocusEvent): void => {
			if (!el.contains(e.relatedTarget as Node | null))
				ricordo.prima = e.relatedTarget as HTMLElement | null;
		};
		el.addEventListener('focusin', dentro);
		return () => el.removeEventListener('focusin', dentro);
	});

	/** Un comando che chiude l'avviso: il fuoco torna dov'era; l'avviso che ne nasce («Indirizzo copiato») ha la stessa origine. */
	function comando(fa: () => void, resta = false): void {
		ricordaIlGesto(carta && memoriaDelFuoco.get(carta)?.origine);
		fa();
		if (resta) return;
		togli(a.id);
		if (carta) rimettiIlFuoco(carta);
	}
	/**
	 * La ×. Col puntatore (il tocco) il fuoco non va nel campo, che al telefono aprirebbe la tastiera: nella riga della casa va al primo comando
	 * dopo di lei (la tessera del progetto), senza anello; fuori dalla riga torna dov'era, o da nessuna parte. Da tastiera torna dov'era, o nel
	 * campo (giudizio #436, I3).
	 */
	function chiudiConLaX(e: MouseEvent): void {
		const puntatore = e.detail > 0;
		const dopo = puntatore && riga && carta ? prossimoNellaColonna(carta) : null;
		chiudi(a.id);
		if (!carta) return;
		if (!puntatore) rimettiIlFuoco(carta);
		else if (dopo) dopo.focus({ preventScroll: true });
		else rimettiIlFuoco(carta, false);
	}
</script>

<div
	class="avviso"
	bind:this={carta}
	data-avviso={a.id}
	data-fermo={a.fermo ? '' : undefined}
	data-errore={a.errore ? '' : undefined}
	data-in-riga={riga ? '' : undefined}
	data-corto={corto ? '' : undefined}
	role={a.fermo ? 'alert' : undefined}
	use:tempoDellAvviso={{
		dura: a.dura,
		volta: a.volta,
		fermo: !!a.fermo,
		scade: () => togli(a.id)
	}}
	in:entraAvviso
	out:esceAvviso
	onoutroend={(e) => {
		if (!e.currentTarget.hasAttribute('data-esce')) return;
		entrati.delete(a.id);
		onUscito?.(e.currentTarget);
	}}
>
	<!-- titolo e testo in un blocco solo, come nel disegno (index.html, #avviso): sono una riga di grid, senza lo spazio fra le due (116 px contro 103) -->
	<div>
		<p class="avviso__titolo">{a.titolo}</p>
		{#if a.dettaglio}<p class="avviso__testo">{a.dettaglio}</p>{/if}
	</div>
	{#if a.azione || a.seconda}
		<!-- i comandi in una riga (percorso-v1.5.1, .avviso__comandi): il primo può essere il primario -->
		<div class="avviso__comandi">
			{#if a.azione}
				{@const az = a.azione}
				<button
					type="button"
					class="comando {a.primaria ? 'comando--primario' : 'comando--discreto'}"
					onclick={() => comando(az.fa, az.resta)}>{az.nome}</button
				>
			{/if}
			{#if a.seconda}
				{@const due = a.seconda}
				<button type="button" class="comando comando--discreto" onclick={() => comando(due.fa)}
					>{due.nome}</button
				>
			{/if}
		</div>
	{/if}
	{#if !a.fermo || a.chiudibile}
		<!-- la × nell'angolo, accanto al titolo (percorso-v1.3); ultima nel giro del Tab. L'avviso fermo non ce l'ha, salvo quello che la persona può chiudere
		     e che non torna fino al prossimo avvio (#436, punto 3: «Le chat non si salvano sul disco») -->
		<button
			type="button"
			class="comando comando--discreto comando--icona avviso__chiudi"
			aria-label={m.avvisi_chiudi()}
			title={m.avvisi_chiudi()}
			onclick={chiudiConLaX}><Icona nome="chiudi" /></button
		>
	{/if}
</div>

<style>
	/*
	 * La riga della casa non si restringe mai (#436, giudizio dell'app B-app1). Sta nella colonna della casa (`#casa-inizio`, una colonna flex) e le regole della
	 * pila in basso valgono per ogni `.avviso` della pagina (`:root[data-avvisi-in-basso] .avviso`: `max-height` fra la testata e il campo, `overflow-y: auto`): a
	 * 360×640 col testo al 200% la riga era alta 48 px (di 222), il titolo e la × tagliati, «Vedi i dettagli» fuori, e scorreva dentro di sé. La riga è nella
	 * pagina, non sopra: ha l'altezza che le serve, e la colonna scorre se non sta.
	 */
	:global(#casa-inizio > .avviso[data-in-riga]) {
		flex-shrink: 0;
		max-height: none;
		overflow: visible;
	}
	/*
	 * L'avviso corto (#436, giudizio 2, m-n1; decisione della direzione: «correggi il vuoto della frase nascosta»). La frase non si vede, ma la riga
	 * del titolo era alta quanto la × (il bersaglio del tocco, 44 px): fra il titolo e «Vedi i dettagli» restavano ~20 px vuoti, e col testo grande
	 * ancora di più sotto il comando: la carta sembrava quella lunga a cui manca un pezzo. Come già nel foglio per l'avviso in basso col testo
	 * grande (`:root[data-avvisi-in-basso] .avviso`, `cartella.css`), la × non prende una colonna né un'altezza: sta nell'angolo in alto (assoluta),
	 * e solo la prima riga del titolo le fa posto (uno spazio che galleggia a destra, largo quanto la ×). Il titolo, il comando e la carta hanno
	 * l'altezza che serve e niente di più. Le tre regole sono del foglio, applicate qui all'avviso corto: da portare nel disegno.
	 */
	:global(.avviso[data-corto]) {
		grid-template-columns: minmax(0, 1fr);
	}
	:global(.avviso[data-corto] > .avviso__chiudi) {
		position: absolute;
		grid-area: auto;
		top: calc(var(--s-3) - var(--s-2));
		right: calc(var(--s-4) - var(--s-2));
		margin: 0;
	}
	:global(.avviso[data-corto]:has(> .avviso__chiudi) .avviso__titolo)::before {
		content: '';
		float: right;
		width: calc(var(--comando-tocco) - var(--s-2));
		height: 1lh;
	}
</style>
