<!--
	La scheda d'errore del turno (design system, componenti/elenco.css, .errore-scheda): al posto dell'esito, la frase in
	parole («Claude si è fermato: …», «Claude ha perso l'accesso.»), il recupero («Collega», «Riprova la stessa domanda»)
	e «Vedi i dettagli» (D23, `percorso-v1.5.1`, #errore-dettagli): l'errore vero non sta più qui, ma nel registro, e il
	comando apre la sua riga. L'ora del turno (#354, `percorso-v1.8.40`): in fondo alla scheda, a destra, dove le altre ore e senza
	una riga sua: al computer nella riga dei comandi, al telefono in fondo al messaggio (due `<time>` nel markup, uno solo si vede e
	uno solo si sente: `.ora--testo`, turno.css).
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { arriva } from '../../aspetto/arrivo';
	import { durata, ridotto, token } from '../../aspetto/movimento';
	import { ora as oraDi, quandoPreciso } from '../../chat/ore';
	import { ui } from '../../lavoro/stato.svelte';
	import { registraErrore, voce } from '../../registro.svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		titolo,
		frase,
		vero,
		registro,
		primo,
		altro,
		riprova,
		riprovaDiscreto = false,
		riprovaPrimario = false,
		arrivo = false,
		at
	}: {
		titolo: string;
		frase: string;
		/** L'errore vero, così come l'ha dato l'AI: va nel registro. */
		vero: string;
		/** La sua riga del registro, se è di questa sessione. */
		registro?: number | undefined;
		/** Il recupero principale, se c'è («Collega Claude», «Riprova» dopo un nuovo accesso). */
		primo?: { nome: string; fa: (el: HTMLElement) => void } | undefined;
		/** Un secondo recupero, comando normale dopo il primo («Apri una chat nuova» al limite d'uso, #345). */
		altro?: { nome: string; fa: () => void } | undefined;
		/** «Riprova la stessa domanda», solo sull'ultima richiesta. */
		riprova?: (() => void) | undefined;
		/** Dove c'è già un recupero più importante («Apri una chat nuova» al limite d'uso) «Riprova» è discreto (percorso, I2). */
		riprovaDiscreto?: boolean;
		/** «Riprova la stessa domanda» è il primo comando (#345: a cambio fatto rimanda la domanda all'AI nuova). */
		riprovaPrimario?: boolean;
		/** La scheda nasce adesso, mentre si guardava: sale e sfuma (giudizio b1), e il fuoco va al recupero (b7). */
		arrivo?: boolean;
		/** L'ora del turno (ms): va in fondo alla scheda, a destra. Senza, la scheda non ha ora (una scheda fuori da un turno). */
		at?: number | undefined;
	} = $props();

	/**
	 * Come nel percorso (`eraNelPasso`, `app.js`): se il fuoco era dove si aspettava la risposta (il campo vuoto, «Ferma», il
	 * corpo della pagina) va al primo comando del recupero, invece di cadere nel vuoto quando «Ferma» sparisce. Chi sta
	 * scrivendo la domanda dopo, o è altrove, non perde il suo posto.
	 */
	function scheda(nodo: HTMLElement): void {
		arriva(nodo, { quando: arrivo });
		if (!arrivo) return;
		const a = document.activeElement;
		const campo = a instanceof HTMLTextAreaElement && a.closest('#campo') ? a : null;
		const aspettava =
			!a || a === document.body || !!a.closest('.passo') || (campo && !campo.value.trim());
		if (aspettava)
			nodo
				.querySelector<HTMLElement>('.errore-scheda__comandi .comando')
				?.focus({ preventScroll: true });
	}

	/**
	 * I comandi cambiano sfumando (`--t-breve` fuori, `--t-breve` dentro), come nel percorso (`dopoIlCambio`): al limite, scelta un'altra AI, «Continua con un'altra
	 * AI» se ne va e «Riprova la stessa domanda» diventa il primo (#345, giudizio dell'app, 5). Ciò che si vede segue ciò che le proprietà dicono, dopo la sfumata;
	 * i gesti vanno sempre alle proprietà di adesso.
	 */
	const comeSono = () => ({
		primo: primo?.nome ?? '',
		altro: altro?.nome ?? '',
		riprova: !!riprova,
		riprovaPrimario,
		riprovaDiscreto
	});
	let visti = $state.raw(untrack(comeSono));
	let comandiEl = $state<HTMLElement>();
	let sfumando = false;
	let voluti = untrack(comeSono);
	const diversi = (a: ReturnType<typeof comeSono>, b: ReturnType<typeof comeSono>) =>
		JSON.stringify(a) !== JSON.stringify(b);
	function cambiano(): void {
		if (!diversi(visti, voluti)) return;
		if (ridotto() || !comandiEl) {
			visti = voluti;
			return;
		}
		const nellaScheda = comandiEl.contains(document.activeElement);
		sfumando = true;
		comandiEl.animate([{ opacity: 1 }, { opacity: 0 }], {
			duration: durata('--t-breve'),
			easing: token('--curva-sfuma-via')
		});
		setTimeout(() => {
			visti = voluti;
			void tick().then(() => {
				comandiEl?.animate([{ opacity: 0 }, { opacity: 1 }], {
					duration: durata('--t-breve'),
					easing: token('--curva-dissolvenza')
				});
				sfumando = false;
				if (nellaScheda && !comandiEl?.contains(document.activeElement))
					comandiEl?.querySelector<HTMLElement>('.comando')?.focus({ preventScroll: true });
				cambiano();
			});
		}, durata('--t-breve'));
	}
	$effect(() => {
		const adesso = comeSono();
		untrack(() => {
			voluti = adesso;
			if (!sfumando) cambiano();
		});
	});

	/** Una chat di un'altra volta: la riga non c'è più (il registro vive in memoria), la si scrive adesso. */
	let scritta: number | null = null;
	function dettagli(): void {
		const id = voce(registro)
			? registro!
			: (scritta ??= registraErrore('Reasonance', titolo, vero));
		ui.apriRegistro(id);
	}
</script>

{#snippet ora(nelTesto: boolean)}
	{#if at}<time
			class={['ora', nelTesto && 'ora--testo']}
			datetime={new Date(at).toISOString()}
			title={quandoPreciso(at)}>{oraDi(at)}</time
		>{/if}
{/snippet}

<div class="errore-scheda" role="alert" use:scheda>
	<p><b>{titolo}</b> {frase}{@render ora(true)}</p>
	<div class="errore-scheda__comandi" bind:this={comandiEl}>
		{#if visti.riprova && visti.riprovaPrimario}
			<button
				type="button"
				class="comando comando--primario"
				data-riprova-primario
				onclick={() => riprova?.()}>{m.conversazione_errore_riprova()}</button
			>
		{/if}
		{#if visti.primo}
			<button
				type="button"
				class="comando comando--primario"
				onclick={(e) => primo?.fa(e.currentTarget)}>{visti.primo}</button
			>
		{/if}
		{#if visti.altro}
			<button type="button" class="comando" onclick={() => altro?.fa()}>{visti.altro}</button>
		{/if}
		{#if visti.riprova && !visti.riprovaPrimario}
			<button
				type="button"
				class={['comando', visti.riprovaDiscreto && 'comando--discreto']}
				onclick={() => riprova?.()}>{m.conversazione_errore_riprova()}</button
			>
		{/if}
		<button type="button" class="comando comando--discreto" onclick={dettagli}
			>{m.conversazione_errore_dettagli()}</button
		>{@render ora(false)}
	</div>
</div>
