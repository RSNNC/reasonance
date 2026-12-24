<!--
	La riga nel punto in cui la chat passa a un'altra AI o a un altro account (#345, `percorso-v1.8.45`, `componenti/cambio.css`): la
	gemella della riga del cambio di modello («Da qui risponde Sonnet»), un passo più forte. La prima riga dice chi risponde da qui
	(l'AI in grassetto, l'account se ce n'è più d'uno, il modello) e l'ora in fondo a destra; la seconda dice che cosa ha ricevuto
	l'AI nuova e, se la chat ha il suo file nel progetto, offre «Apri la chat salvata».
	Stati: `fatto` (la riga di sempre, anche quella che la domanda salva e che riaprendo la chat resta uguale); `prepara` («Preparo
	la chat per Codex…», solo se dura più di un attimo, `--t-attimo`); `dopo-turno` (la scelta è fatta durante un turno: «Dopo il
	turno di Claude, riceve la chat…»); `non-riuscito` (la chat resta con l'AI di prima: il motivo, «Riprova», «Vedi i dettagli»).
	I cambi di stato sfumano dentro la riga (`--t-breve`) senza spostarla; la riga arriva come la gemella (`saleMedio`).
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { durata, ridotto, token } from '../../aspetto/movimento';
	import { esceInAltezza, saleMedio } from '../../aspetto/transizioni';
	import {
		conLaD,
		fraseDelCambio,
		legaIPunti,
		ricevutoDella,
		ricevutoInParole,
		type RigaCambioAi
	} from '../../chat/cambioAi';
	import { ora as oraDi } from '../../chat/ore';
	import { SEGNI, pezzi } from '../Frase.svelte';
	import { m } from '../../paraglide/messages.js';

	type Stato = 'fatto' | 'prepara' | 'dopo-turno' | 'non-riuscito';

	let {
		riga,
		stato = 'fatto',
		da = '',
		motivo,
		arriva = false,
		onApri,
		onRiprova,
		onDettagli
	}: {
		riga: RigaCambioAi;
		stato?: Stato;
		/** L'AI di prima, nelle frasi di «dopo il turno» e di «non riuscito». */
		da?: string;
		/** Perché non è riuscito: l'AI non parte, o il file non si scrive. */
		motivo?: 'parte' | 'file' | undefined;
		/** La riga nasce adesso da una scelta: sale e sfuma. */
		arriva?: boolean;
		onApri?: (() => void) | undefined;
		onRiprova?: (() => void) | undefined;
		onDettagli?: (() => void) | undefined;
	} = $props();

	/** Ciò che si vede: segue le proprietà, ma sfumando (le due righe cambiano insieme e la riga non si sposta). */
	let visto = $state.raw<{
		stato: Stato;
		riga: RigaCambioAi;
		da: string;
		motivo?: 'parte' | 'file';
	}>(untrack(() => ({ stato, riga, da, ...(motivo ? { motivo } : {}) })));
	let chiRiga = $state<HTMLElement>();
	let passaRiga = $state<HTMLElement>();
	let radice = $state<HTMLElement>();

	function animaDentro(da: number, a: number): void {
		const durataBreve = durata('--t-breve');
		for (const el of [chiRiga, passaRiga])
			el?.animate([{ opacity: da }, { opacity: a }], {
				duration: durataBreve,
				easing: token(a ? '--curva-dissolvenza' : '--curva-sfuma-via')
			});
	}

	type Visto = typeof visto;
	const uguali = (a: Visto, b: Visto): boolean =>
		a.stato === b.stato &&
		a.da === b.da &&
		a.motivo === b.motivo &&
		JSON.stringify(a.riga) === JSON.stringify(b.riga);

	/**
	 * I cambi dentro la riga sfumano uno dopo l'altro (`--t-breve` fuori, `--t-breve` dentro), e se mentre sfuma ne arriva un altro («Preparo…» che diventa subito «fatto»)
	 * si mostra l'ultimo, senza fermarsi su quello di mezzo. Così «Riprova» sfuma dentro la stessa riga (la scheda d'errore non sparisce di colpo: giudizio
	 * dell'app, 3) e due cambi ravvicinati non si accavallano.
	 */
	let sfumando = false;
	let voluto: Visto = untrack(() => visto);
	function cambia(): void {
		if (uguali(visto, voluto)) return;
		// il fuoco era su un comando che sta per cambiare («Riprova»): resta sulla riga e lo si ridà al comando nuovo
		const nellaRiga = !!radice?.contains(document.activeElement);
		if (ridotto() || !chiRiga) {
			visto = voluto;
			return;
		}
		sfumando = true;
		animaDentro(1, 0);
		setTimeout(() => {
			visto = voluto;
			void tick().then(() => {
				animaDentro(0, 1);
				sfumando = false;
				if (nellaRiga && visto.stato === 'non-riuscito')
					radice
						?.querySelector<HTMLElement>('[data-riprova-cambio]')
						?.focus({ preventScroll: true });
				cambia();
			});
		}, durata('--t-breve'));
	}
	$effect(() => {
		const prossimo: Visto = { stato, riga, da, ...(motivo ? { motivo } : {}) };
		untrack(() => {
			voluto = prossimo;
			if (!sfumando) cambia();
		});
	});

	// la riga nasce già non riuscita (la richiesta non è partita: il fuoco era nel campo): il comando di recupero lo prende solo se il fuoco era altrove
	// (il menu, il corpo della pagina), come nel percorso
	$effect(() => {
		if (visto.stato !== 'non-riuscito') return;
		const a = document.activeElement;
		if (!a || a === document.body || a.closest('#menu-ai'))
			untrack(() =>
				radice?.querySelector<HTMLElement>('[data-riprova-cambio]')?.focus({ preventScroll: true })
			);
	});

	/** Arriva come la gemella solo se nasce da una scelta; la riga di una domanda che c'era già (la chat riaperta, il turno nato dopo) sta ferma. */
	const entra = (nodo: Element) => (arriva ? saleMedio(nodo) : { duration: 0 });

	/** La frase della prima riga, con l'AI in grassetto e l'account e il modello in un pezzo che non si spezza. */
	const frase = $derived(
		pezzi(fraseDelCambio(visto.riga, { chi: SEGNI[0], account: SEGNI[1], modello: SEGNI[2] }))
	);
	const nonParte = $derived(pezzi(m.chat_cambio_non_parte({ chi: SEGNI[0], da: visto.da })));
	// «Non ho potuto passare la chat ad Antigravity» (giudizio dell'app, 6): la regola dell'italiano, senza una chiave nuova
	const nonScritto = $derived(
		pezzi(
			conLaD(
				m.chat_cambio_file_non_scritto({ chi: SEGNI[0], da: visto.da }),
				visto.riga.chi,
				SEGNI[0]
			)
		)
	);
	const errore = $derived(visto.motivo === 'file' ? nonScritto : nonParte);
</script>

{#snippet testo(lista: typeof frase, riga: RigaCambioAi)}
	{#each lista as p, k (k)}
		{#if p.segno === 0}<b>{riga.chi}</b>{:else if p.segno === 1}<span class="intero"
				>{riga.account}</span
			>{:else if p.segno === 2}<span class="intero">{riga.modello}</span>{:else}{legaIPunti(
				p.testo ?? ''
			)}{/if}
	{/each}
{/snippet}

<li
	class={[
		'evento-riga',
		'evento-riga--modello',
		'evento-riga--cambio',
		visto.stato === 'non-riuscito' && 'evento-riga--errore'
	]}
	data-cambio-ai
	data-stato={visto.stato}
	aria-busy={visto.stato === 'prepara' ? 'true' : undefined}
	bind:this={radice}
	in:entra
	out:esceInAltezza
>
	<span class="evento-riga__chi" bind:this={chiRiga}
		>{#if visto.stato === 'prepara'}<span class="evento-riga__attesa"
				>{m.chat_cambio_prepara({ chi: visto.riga.chi })}</span
			>{:else if visto.stato === 'non-riuscito'}{@render testo(
				errore,
				visto.riga
			)}{:else}{@render testo(frase, visto.riga)}{/if}</span
	>{#if visto.riga.at}<time class="ora" datetime={new Date(visto.riga.at).toISOString()}
			>{oraDi(visto.riga.at)}</time
		>{/if}<span class="evento-riga__passa" bind:this={passaRiga}
		>{#if visto.stato === 'fatto'}<span>{ricevutoInParole(ricevutoDella(visto.riga))}</span
			>{#if visto.riga.file && onApri}<button
					type="button"
					class="comando comando--discreto"
					data-apri-salvata
					onclick={onApri}>{m.chat_cambio_apri_salvata()}</button
				>{/if}{:else if visto.stato === 'dopo-turno'}<span
				>{m.chat_cambio_dopo_il_turno({ da: visto.da })}</span
			>{:else if visto.stato === 'non-riuscito'}<span
				>{visto.motivo === 'file'
					? m.chat_cambio_file_non_scritto_motivo()
					: m.chat_cambio_non_parte_motivo()}</span
			><button type="button" class="comando" data-riprova-cambio onclick={onRiprova}
				>{m.conversazione_turno_riprova()}</button
			><button type="button" class="comando comando--discreto" onclick={onDettagli}
				>{m.conversazione_errore_dettagli()}</button
			>{/if}</span
	>
</li>
