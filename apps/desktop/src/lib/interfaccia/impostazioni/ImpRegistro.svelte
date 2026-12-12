<!--
	Impostazioni → Registro (D23, D25, #384; design system, componenti/impostazioni.css, `.registro__*`;
	`percorso-v1.5.2`, #registro, -errori, -aperta, -copiato, -vuoto). Che cosa è successo negli ultimi 7 giorni, con
	l'ora: gli errori con il loro dettaglio e ciò che fa (AI avviate e fermate, accessi, aggiornamenti, anteprime). Il più
	recente in alto, diviso per giorno («Oggi · 1 dicembre», «Ieri · 30 novembre», «Venerdì 27 novembre»). Ogni riga con un dettaglio è un comando che lo apre (nel carattere dei file, selezionabile, «Copia questa riga»);
	una riga senza dettaglio non si apre. «Vedi i dettagli» di un errore arriva qui con la riga aperta, indicata dal
	filetto dell'accento, e il fuoco sopra (`ui.registroVerso`).

	Le righe le scrive la logica con `registra()` (src/lib/registro.svelte.ts), che toglie chiavi e token prima di tenerle.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import { slide } from 'svelte/transition';
	import Icona from '../../aspetto/Icona.svelte';
	import { curva, durata } from '../../aspetto/movimento';
	import { gruppo } from '../../aspetto/tastiera';
	import { annuncia } from '../../annunci.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import { inTauri } from '../../transport/cli';
	import {
		giorno,
		oraSecondi,
		registraErrore,
		registro,
		testoRegistro,
		testoRiga,
		TOLTO,
		type VoceRegistro
	} from '../../registro.svelte';
	import { m } from '../../paraglide/messages.js';
	import { getLocale } from '../../paraglide/runtime.js';
	import { SEGNO, dividi } from '../Frase.svelte';

	const id = $props.id();
	let filtro = $state<'tutto' | 'errori'>('tutto');
	let aperte = $state<number[]>([]);
	let indicata = $state<number | null>(null);
	let copiato = $state(false);
	let copiataRiga = $state<number | null>(null);
	let righeEl = $state<HTMLElement>();

	const errori = $derived(registro.filter((v) => v.livello === 'errore').length);
	const viste = $derived(
		registro
			.filter((v) => filtro === 'tutto' || v.livello === 'errore')
			.slice()
			.reverse()
	);
	/** Le righe viste divise per giorno, il più recente in alto. */
	const giorni = $derived.by(() => {
		const gruppi: { giorno: string; voci: VoceRegistro[] }[] = [];
		for (const v of viste) {
			const g = giorno(v.quando);
			const ultimo = gruppi[gruppi.length - 1];
			if (ultimo?.giorno === g) ultimo.voci.push(v);
			else gruppi.push({ giorno: g, voci: [v] });
		}
		return gruppi;
	});
	const data = () => new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'long' });
	const settimana = () =>
		new Intl.DateTimeFormat(getLocale(), {
			weekday: 'long',
			day: 'numeric',
			month: 'long'
		});
	/** «Oggi · 1 dicembre», «Ieri · 30 novembre», «Venerdì 27 novembre». */
	function nomeDelGiorno(g: string): string {
		const [a, mese, d] = g.split('-').map(Number);
		const quel = new Date(a!, mese! - 1, d!);
		const adesso = Date.now();
		if (g === giorno(adesso)) return m.impostazioni_registro_oggi({ data: data().format(quel) });
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- solo un conto, non è stato
		const ieri = new Date(adesso);
		ieri.setDate(ieri.getDate() - 1);
		if (g === giorno(ieri.getTime()))
			return m.impostazioni_registro_ieri({ data: data().format(quel) });
		const s = settimana().format(quel);
		return s.charAt(0).toUpperCase() + s.slice(1);
	}
	const oraBreve = (t: number) => oraSecondi(t).slice(0, 5);

	let versione = $state('');
	$effect(() => {
		if (!inTauri()) return;
		void import('@tauri-apps/api/app')
			.then((a) => a.getVersion())
			.then((v) => (versione = v))
			.catch(() => {});
	});
	const sistema = () =>
		(typeof navigator !== 'undefined' && navigator.platform
			? navigator.platform
			: 'sistema sconosciuto'
		)
			.toLowerCase()
			.replace(/\s+/g, ' ');
	const testoIntero = () =>
		testoRegistro({ versione: versione || 'di sviluppo', sistema: sistema() });

	function scegliFiltro(f: 'tutto' | 'errori', annuncio = true): void {
		filtro = f;
		if (!annuncio) return;
		const n = f === 'tutto' ? registro.length : errori;
		annuncia(
			f === 'tutto'
				? n === 1
					? m.impostazioni_registro_tutto_una({ n })
					: m.impostazioni_registro_tutto_molte({ n })
				: n
					? n === 1
						? m.impostazioni_registro_errori_una({ n })
						: m.impostazioni_registro_errori_molte({ n })
					: m.impostazioni_registro_nessun_errore()
		);
	}

	function apriChiudi(v: VoceRegistro): void {
		aperte = aperte.includes(v.id) ? aperte.filter((x) => x !== v.id) : [...aperte, v.id];
	}

	async function copia(testo: string): Promise<boolean> {
		try {
			await navigator.clipboard.writeText(testo);
			return true;
		} catch {
			return false;
		}
	}
	let tempoCopia: ReturnType<typeof setTimeout> | undefined;
	async function copiaRegistro(): Promise<void> {
		if (!registro.length) return;
		const n = registro.length;
		if (!(await copia(testoIntero()))) return;
		copiato = true;
		annuncia(
			n === 1
				? m.impostazioni_registro_copiato_una({ n })
				: m.impostazioni_registro_copiato_molte({ n })
		);
		clearTimeout(tempoCopia);
		tempoCopia = setTimeout(() => (copiato = false), 2400);
	}
	let tempoRiga: ReturnType<typeof setTimeout> | undefined;
	async function copiaRiga(v: VoceRegistro): Promise<void> {
		if (!(await copia(testoRiga(v)))) return;
		copiataRiga = v.id;
		annuncia(m.impostazioni_registro_riga_copiata());
		clearTimeout(tempoRiga);
		tempoRiga = setTimeout(() => (copiataRiga = null), 2400);
	}

	let salvo = $state(false);
	async function salva(): Promise<void> {
		if (!registro.length || salvo) return;
		const nome = `reasonance-registro-${giorno(Date.now())}.txt`;
		salvo = true;
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			const dove = await invoke<string | null>('registro_salva', { nome, testo: testoIntero() });
			if (dove) annuncia(m.impostazioni_registro_salvato({ dove }));
		} catch (e) {
			registraErrore('Reasonance', m.impostazioni_registro_non_salvato(), String(e));
			annuncia(m.impostazioni_registro_non_salvato());
		} finally {
			salvo = false;
		}
	}

	// «Vedi i dettagli»: la riga aperta, in vista (con la sua data se è la prima), indicata, con il fuoco sopra
	$effect(() => {
		const verso = ui.registroVerso;
		if (verso === null) return;
		const v = registro.find((x) => x.id === verso);
		if (!v) {
			ui.registroVerso = null;
			return;
		}
		if (filtro === 'errori' && v.livello !== 'errore') filtro = 'tutto';
		if (!aperte.includes(v.id)) aperte = [...aperte, v.id];
		indicata = v.id;
		void tick().then(() => {
			ui.registroVerso = null;
			const li = righeEl?.querySelector<HTMLElement>(`[data-registro="${v.id}"]`);
			if (!li) return;
			const corpo = li.closest<HTMLElement>('.impostazioni__corpo');
			const cima = li.previousElementSibling ? li : (li.closest('.registro__giorno') ?? li);
			if (corpo)
				corpo.scrollTop += cima.getBoundingClientRect().top - corpo.getBoundingClientRect().top - 8;
			li.querySelector<HTMLElement>('.registro__apri')?.focus({ preventScroll: true });
			annuncia(m.impostazioni_registro_riga_aperta({ ora: oraBreve(v.quando), testo: v.testo }));
		});
	});

	const garanzia = dividi(m.impostazioni_registro_garanzia({ tolto: SEGNO }));
	const apri = () => ({ duration: durata('--t-medio'), easing: curva('--curva-standard') });
	const chiudi = () => ({ duration: durata('--t-uscita'), easing: curva('--curva-uscita') });
</script>

<div class="registro">
	<div class="registro__barra">
		<div
			class="segmenti"
			role="radiogroup"
			aria-label={m.impostazioni_registro_che_cosa_mostra()}
			use:gruppo
		>
			<button
				type="button"
				role="radio"
				aria-checked={filtro === 'tutto'}
				onclick={() => scegliFiltro('tutto')}>{m.impostazioni_registro_tutto()}</button
			>
			<button
				type="button"
				role="radio"
				aria-checked={filtro === 'errori'}
				onclick={() => scegliFiltro('errori')}
				>{m.impostazioni_registro_solo_errori()}
				<span class="numeri registro__conta">{errori}</span></button
			>
		</div>
		<span class="registro__comandi">
			<button
				type="button"
				class="comando"
				data-copiato={copiato ? '' : undefined}
				aria-disabled={!registro.length || undefined}
				onclick={copiaRegistro}
				><Icona nome={copiato ? 'spunta' : 'copia'} />{copiato
					? m.impostazioni_registro_copiato()
					: m.impostazioni_registro_copia()}</button
			>
			{#if inTauri()}
				<button
					type="button"
					class="comando comando--discreto"
					aria-disabled={!registro.length || undefined}
					aria-busy={salvo || undefined}
					onclick={salva}>{m.impostazioni_registro_salva()}</button
				>
			{/if}
		</span>
	</div>
	<p class="registro__garanzia">
		<Icona nome="spunta" /><span>{garanzia[0]}<span class="file">{TOLTO}</span>{garanzia[1]}</span>
	</p>
	<div class="registro__righe" bind:this={righeEl}>
		{#each giorni as g (g.giorno)}
			<section class="registro__giorno" aria-labelledby="{id}-g{g.giorno}" data-giorno={g.giorno}>
				<h3 class="registro__data" id="{id}-g{g.giorno}">{nomeDelGiorno(g.giorno)}</h3>
				<ol class="registro__elenco">
					{#each g.voci as v (v.id)}
						{@const aperta = aperte.includes(v.id)}
						<li
							class="registro__riga"
							id="{id}-r{v.id}"
							data-registro={v.id}
							data-tipo={v.livello}
							data-aperta={aperta ? '' : undefined}
							data-indicata={indicata === v.id ? '' : undefined}
							data-senza-dettaglio={v.dettaglio ? undefined : ''}
						>
							{#snippet testa()}
								<time class="registro__ora numeri" datetime={new Date(v.quando).toISOString()}
									>{oraBreve(v.quando)}</time
								>
								<span class="registro__segno" aria-hidden="true"></span>
								<span class="registro__testo"
									><span class="registro__tipo"
										><span class="registro__origine">{v.area}</span
										>{#if v.livello === 'errore'}<span class="registro__livello"
												>{m.impostazioni_registro_errore()}</span
											>{/if}<span class="solo-lettore">:</span></span
									>
									<span class="registro__frase">{v.testo}</span></span
								>
							{/snippet}
							{#if v.dettaglio}
								<button
									type="button"
									class="registro__apri"
									aria-expanded={aperta}
									aria-controls="{id}-r{v.id}-dettaglio"
									onclick={() => apriChiudi(v)}
									>{@render testa()}<Icona nome="giu" classe="registro__freccia" /></button
								>
								{#if aperta}
									<div
										class="registro__dettaglio"
										id="{id}-r{v.id}-dettaglio"
										in:slide={apri()}
										out:slide={chiudi()}
									>
										<!-- il dettaglio scorre: tabindex per leggerlo e scorrerlo da tastiera -->
										<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
										<pre
											class="registro__vero"
											tabindex="0"
											aria-label={m.impostazioni_registro_dettaglio({
												ora: oraSecondi(v.quando)
											})}>{giorno(v.quando)} {oraSecondi(v.quando)}  [{v.area}]
{v.dettaglio}</pre>
										<div class="registro__riga-comandi">
											<button
												type="button"
												class="comando comando--discreto"
												onclick={() => copiaRiga(v)}
												>{copiataRiga === v.id
													? m.impostazioni_registro_copiata()
													: m.impostazioni_registro_copia_riga()}</button
											>
										</div>
									</div>
								{/if}
							{:else}
								<div class="registro__apri registro__apri--fermo">{@render testa()}</div>
							{/if}
						</li>
					{/each}
				</ol>
			</section>
		{/each}
	</div>
	{#if !viste.length}
		<p class="registro__vuoto">
			{registro.length ? m.impostazioni_registro_nessun_errore() : m.impostazioni_registro_vuoto()}
		</p>
	{/if}
</div>
