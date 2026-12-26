<!--
	Il campo della domanda (design system, componenti/campo.css): uno solo per chat, in fondo alla conversazione. Dentro
	gli allegati (si tolgono), la domanda in parole proprie; sotto, a sinistra Allega e Detta, a destra Invia (primario,
	acceso solo con del testo). Il campo cresce con le righe: da solo dove il motore sa misurarlo (`field-sizing`), con lo
	script dove non sa (WebKitGTK), fino al massimo che dice il foglio. Ciò che va detto vicino al campo (un allegato
	rifiutato, la dettatura) sta sotto, in `.campo__avviso`.

	La logica (bozza, allegati, incolla, trascina, dettatura, comandi a voce, invio) sta in `chat/campo.svelte.ts`.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import type { ImageAttachment, MidTurnMode } from '@reasonance/transport-contract';
	import Icona from '../../aspetto/Icona.svelte';
	import { avvisiSopra } from '../../avvisi.svelte';
	import { inTauri } from '../../transport/cli';
	import { attachmentAccept, type DocAttachment } from '../../chat/attachments';
	import { Campo } from '../../chat/campo.svelte';
	import { durata, ridotto, token } from '../../aspetto/movimento';
	import { dissolviIn, saleIn, sfumaVia } from '../../aspetto/transizioni';
	import { m } from '../../paraglide/messages.js';

	let {
		inCasa = false,
		soloCartella = false,
		attesa = '',
		lavora = false,
		modo = 'after-turn',
		nomeAi = '',
		rispondeA = '',
		perLaChiave = false,
		canAttach = true,
		canAttachPdf = false,
		valoreIniziale = '',
		avvisoIniziale = '',
		parti = [],
		onTogliParte,
		onInvia,
		onFerma,
		onBozza
	}: {
		inCasa?: boolean;
		/** La cartella è fatta di documenti (#436): non c'è una pagina di cui indicare una parte. */
		soloCartella?: boolean;
		/** La sonda dell'AI scelta non ha ancora risposto (#351): «Controllo Claude…», e Invia aspetta. */
		attesa?: string;
		lavora?: boolean;
		/**
		 * Mentre l'AI lavora il campo resta aperto, con «Invia» e «Ferma» insieme (#396). Che cosa farà la CLI di ciò che si scrive adesso lo dice l'invito:
		 * `next-step` «Claude lo legge appena finisce questo passo», `immediate` «Codex lo legge subito, mentre lavora», `after-turn` «Parte quando opencode ha finito».
		 */
		modo?: MidTurnMode;
		/** Il nome dell'AI che lavora, per l'invito. */
		nomeAi?: string;
		/** L'AI ha fatto una domanda e aspetta (#356): il nome di chi chiede. Il campo diventa «Rispondi a Claude». */
		rispondeA?: string;
		/** L'AI aspetta una chiave (#398): la chiave va nel riquadro della richiesta, non nel campo, e l'invito lo dice (parole 11). */
		perLaChiave?: boolean;
		canAttach?: boolean;
		canAttachPdf?: boolean;
		valoreIniziale?: string;
		/** La frase sotto il campo dalla nascita (i messaggi in attesa tornati nella bozza, #396). */
		avvisoIniziale?: string;
		/** Le parti della pagina indicate con «Indica una parte», in parole (D4): stanno sopra il testo, e si tolgono. */
		parti?: readonly string[];
		onTogliParte?: ((i: number) => void) | undefined;
		onInvia: (
			testo: string,
			immagini: ImageAttachment[],
			documenti: DocAttachment[],
			opts?: { dettato?: boolean }
		) => void;
		/** «Ferma» sta nel campo, accanto a «Invia», finché un turno è in corso (#396). */
		onFerma?: (() => void) | undefined;
		onBozza?: (testo: string) => void;
	} = $props();

	let testo = $state<HTMLTextAreaElement>();
	let scelta = $state<HTMLInputElement>();

	const domanda = untrack(
		() =>
			new Campo(
				{
					valoreIniziale,
					avvisoIniziale,
					get attesa() {
						return attesa;
					},
					get lavora() {
						return lavora;
					},
					get canAttach() {
						return canAttach;
					},
					get canAttachPdf() {
						return canAttachPdf;
					},
					get onInvia() {
						return onInvia;
					},
					get onBozza() {
						return onBozza;
					}
				},
				{
					fuoco: () => testo?.focus(),
					durataDellAvviso: () => durata('--t-avviso'),
					dopoIlMessaggio: () =>
						new Promise<void>((ok) => setTimeout(ok, ridotto() ? 0 : durata('--t-rapido'))),
					fuocoInFondo: (opzioni) => {
						testo?.focus();
						requestAnimationFrame(() =>
							testo?.setSelectionRange(domanda.valore.length, domanda.valore.length)
						);
						// un messaggio in attesa che torna nel campo (#396) arriva sfumando, non compare di colpo
						if (opzioni?.sfuma && testo && !ridotto())
							testo.animate([{ opacity: 0 }, { opacity: 1 }], {
								duration: durata('--t-breve', testo),
								easing: token('--curva-dissolvenza', testo)
							});
					}
				}
			)
	);
	domanda.collega();
	onMount(() => domanda.ascolta());

	// Dove il motore non misura il campo dal suo contenuto (WebKitGTK), il campo cresce con lo script fino al massimo del
	// foglio (max-height di .campo textarea); dove lo misura, non si tocca.
	const misuraDaSe = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');
	$effect(() => {
		void domanda.valore;
		const t = testo;
		if (!t || misuraDaSe) return;
		t.style.height = 'auto';
		t.style.height = `${t.scrollHeight}px`;
	});

	// La tastiera a schermo (telefono, tablet): su iPhone, e ora anche su Android, la pagina non si accorcia e il campo in
	// fondo resterebbe sotto la tastiera. Il campo sale quanto serve per stare appena sopra la parte che si vede
	// (`visualViewport`); sul computer la tastiera non c'è e non si sposta.
	let sezione = $state<HTMLElement>();
	let su = $state(0);
	function alzati(): void {
		const vv = window.visualViewport;
		if (!vv || !sezione) return void (su = 0);
		const naturale = sezione.getBoundingClientRect().bottom + su;
		su = Math.max(0, Math.round(naturale - (vv.offsetTop + vv.height)));
	}
	$effect(() => {
		const vv = window.visualViewport;
		if (!vv) return;
		vv.addEventListener('resize', alzati);
		vv.addEventListener('scroll', alzati);
		return () => {
			vv.removeEventListener('resize', alzati);
			vv.removeEventListener('scroll', alzati);
		};
	});

	function tasti(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			domanda.invia();
		}
	}

	/** Il fuoco nel campo, senza spostare la chat: per chi deve rispondere a una domanda dell'AI. */
	export function fuoco(): void {
		testo?.focus({ preventScroll: true });
	}

	const segnaposto = $derived(
		domanda.dettando
			? m.campo_segnaposto_dettando()
			: perLaChiave
				? m.chiave_invito_campo()
				: rispondeA
					? /^a/i.test(rispondeA)
						? m.campo_segnaposto_rispondi_ad({ nome: rispondeA })
						: m.campo_segnaposto_rispondi_a({ nome: rispondeA })
					: parti.length === 1
						? m.campo_segnaposto_una_parte()
						: parti.length > 1
							? m.campo_segnaposto_parti({ n: parti.length })
							: lavora && nomeAi
								? // mentre l'AI lavora l'invito dice che cosa farà di ciò che si scrive adesso (#396); tornato il campo di prima quando il turno finisce
									modo === 'next-step'
									? m.campo_segnaposto_fine_passo({ nome: nomeAi })
									: modo === 'immediate'
										? m.campo_segnaposto_subito({ nome: nomeAi })
										: m.chat_attesa_fine_lavoro({ nome: nomeAi })
								: inCasa
									? m.campo_segnaposto_casa()
									: soloCartella
										? m.campo_segnaposto_chat_cartella()
										: m.campo_segnaposto_chat()
	);
	const allegati = $derived(domanda.immagini.length + domanda.documenti.length);
	/** Le immagini allegate che il motore non sa disegnare. */
	const rotte = $state<string[]>([]);
</script>

<svelte:window
	ondragenter={domanda.entra}
	ondragleave={domanda.esce}
	ondragover={(e) => !inTauri() && e.preventDefault()}
	ondrop={domanda.lascia}
/>

<section
	class="conversazione__campo"
	aria-label={m.campo_sezione()}
	bind:this={sezione}
	style:transform={su ? `translateY(-${su}px)` : null}
>
	<form
		class="campo"
		id="campo"
		autocomplete="off"
		use:avvisiSopra
		onsubmit={(e) => {
			e.preventDefault();
			domanda.invia();
		}}
	>
		{#if parti.length}
			<ul class="campo__parti" aria-label={m.campo_parti()}>
				{#each parti as p, i (`${i}-${p}`)}
					<li>
						{p.charAt(0).toUpperCase() + p.slice(1)}<button
							type="button"
							aria-label={m.campo_togli({ parte: p })}
							title={m.campo_togli_titolo()}
							onclick={() => {
								onTogliParte?.(i);
								testo?.focus();
							}}><Icona nome="chiudi" /></button
						>
					</li>
				{/each}
			</ul>
		{/if}
		{#if allegati}
			<ul class="campo__allegati" aria-label={m.campo_allegati()}>
				{#each domanda.immagini as img, i (i)}
					<li class="allegato" title={m.campo_immagine({ n: i + 1 })}>
						{#if rotte.includes(img.data)}
							<!-- un'immagine che il motore non sa leggere (HEIC): il segno di un file, non il testo alternativo -->
							<Icona nome="immagine" />
						{:else}
							<img
								src="data:{img.mediaType};base64,{img.data}"
								alt={m.campo_immagine_allegata({ n: i + 1 })}
								onerror={() => rotte.push(img.data)}
							/>
						{/if}
						<span class="allegato__nome">{m.campo_immagine({ n: i + 1 })}</span>
						<button
							type="button"
							aria-label={m.campo_togli_immagine({ n: i + 1 })}
							onclick={() => domanda.togliImmagine(i)}><Icona nome="chiudi" /></button
						>
					</li>
				{/each}
				{#each domanda.documenti as d, i (i)}
					<li class="allegato" title={d.name}>
						<Icona nome="file" />
						<span class="allegato__nome">{d.name}</span>
						<button
							type="button"
							aria-label={m.campo_togli_file({ nome: d.name })}
							onclick={() => domanda.togliDocumento(i)}><Icona nome="chiudi" /></button
						>
					</li>
				{/each}
			</ul>
		{/if}
		<label class="solo-lettore" for="domanda"
			>{rispondeA
				? /^a/i.test(rispondeA)
					? m.campo_etichetta_risposta_ad({ nome: rispondeA })
					: m.campo_etichetta_risposta_a({ nome: rispondeA })
				: m.campo_etichetta_domanda()}</label
		>
		<textarea
			id="domanda"
			bind:this={testo}
			bind:value={domanda.valore}
			rows="2"
			placeholder={segnaposto}
			onkeydown={tasti}
			oninput={domanda.togliAvvisoRitorno}
			onpaste={domanda.incolla}></textarea>
		<div class="campo__riga">
			<input
				bind:this={scelta}
				type="file"
				multiple
				accept={attachmentAccept({ images: canAttach, pdf: canAttachPdf })}
				class="solo-lettore"
				tabindex="-1"
				aria-hidden="true"
				onchange={domanda.sceltaFile}
			/>
			<button
				type="button"
				class="comando comando--discreto comando--icona"
				data-allega
				aria-label={m.campo_allega_aria()}
				title={m.campo_allega()}
				onclick={() => scelta?.click()}><Icona nome="graffetta" /></button
			>
			<button
				type="button"
				class="comando comando--discreto comando--icona"
				data-detta
				aria-label={domanda.dettando
					? m.campo_ferma_dettatura()
					: domanda.modelloDettatura
						? m.campo_detta_aria()
						: m.campo_detta_senza_pacchetto()}
				title={domanda.dettando ? m.campo_ferma_dettatura() : m.campo_detta()}
				aria-pressed={domanda.dettando}
				aria-busy={domanda.trascrivo || undefined}
				onclick={domanda.dettatura}><Icona nome="voce" /></button
			>
			<span class="spinta">
				{#if attesa}
					<span class="campo__nota" role="status">{attesa}</span>
				{:else}
					<span class="campo__nota solo-computer">{m.campo_invio_per_mandare()}</span>
				{/if}
				{#if lavora}
					<!-- «Ferma» sta nel campo, accanto a «Invia», finché un turno è in corso (#396): un comando normale, non il primario. Dove la riga è
					     stretta (il telefono col testo grande) tiene il solo segno e il nome resta in `aria-label`. -->
					<button
						type="button"
						class="comando campo__ferma"
						aria-label={m.conversazione_turno_ferma()}
						onclick={onFerma}
						in:dissolviIn
						out:sfumaVia
						onoutrostart={() => {
							// se il fuoco era lì, il campo lo riprende: «Ferma» se ne va e il fuoco non cade sulla pagina
							if (document.activeElement === document.activeElement?.closest('.campo__ferma'))
								testo?.focus({ preventScroll: true });
						}}
						><Icona nome="ferma" /><span class="campo__ferma-nome"
							>{m.conversazione_turno_ferma()}</span
						></button
					>
				{/if}
				<button
					type="submit"
					class="comando comando--primario comando--icona"
					aria-label={m.campo_invia()}
					title={m.campo_invia()}
					disabled={!domanda.pieno || !!attesa}><Icona nome="invia" /></button
				>
			</span>
		</div>
	</form>
	<p class="campo__avviso" role="status" hidden={!domanda.stato}>{domanda.stato}</p>
	<!-- perché i messaggi in attesa sono tornati nel campo (#396): lo dicono gli annunci della conversazione, una volta; qui resta scritto finché non si scrive.
	     Apre il suo posto mentre arriva (il campo sale e la chat si accorcia con un movimento, non in un fotogramma) -->
	{#if domanda.avvisoRitorno && !domanda.stato}
		<p class="campo__avviso" data-ritorno in:saleIn={{ tempo: '--t-medio' }} out:sfumaVia>
			{domanda.avvisoRitorno}
		</p>
	{/if}
</section>

{#if domanda.sopra}
	<div class="trascina"><p>{m.campo_trascina()}</p></div>
{/if}

<style>
	/* il campo prende tutta la riga della sua fascia */
	.campo textarea {
		width: 100%;
	}
	/* Senza «Ferma» la riga dei comandi è quella di prima (#396, v1.8.47): una riga sola, e al telefono col testo grande Allega, Detta e Invia si stringono un po'
	   ma ci stanno. La riga a capo e i comandi che non si stringono sono per quando «Ferma» c'è (a 360 px al 200% il campo, con le tre misure di tocco, sarebbe
	   alto 104 px di più anche a riposo, e l'avviso dell'archivio non troverebbe più il posto sopra di lui, #436). Resta a capo finché «Ferma» non è uscito. */
	.campo__riga:not(:has(.campo__ferma)) {
		flex-wrap: nowrap;
	}
	.campo__riga:not(:has(.campo__ferma)) > :global(.comando),
	.campo__riga:not(:has(.campo__ferma)) :global(.spinta),
	.campo__riga:not(:has(.campo__ferma)) :global(.spinta > .comando) {
		flex-shrink: 1;
	}
</style>
