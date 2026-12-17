<script lang="ts">
	/**
	 * Impostazioni → La tua AI (design system, `#imp-ai`). Reasonance non ha un'AI sua: usa quella che c'è già. «Sul
	 * computer» le sei CLI, una riga ciascuna (`.ai-riga`, lo stesso pezzo del primo avvio) con il suo
	 * stato in parole (collegata, da collegare, da aggiornare, non installata) e il comando che serve: l'interruttore che
	 * la mette nel menu della domanda, «Collega» quando manca l'accesso, «Come si aggiorna» quando è più vecchia della
	 * versione minima della sua ricetta (#378), «Come si installa» quando non c'è. «Con una
	 * chiave» le chiavi API salvate, una riga per chiave con «Scegli i modelli», e «Aggiungi una chiave»: tutte e due aprono
	 * la pagina della chiave (`ImpChiave.svelte`, `#imp-chiave`).
	 *
	 * La logica (canali, sonde, chiavi, modelli accesi, endpoint personalizzato, il ricontrollo delle CLI, l'elenco dei
	 * modelli di una chiave) sta in `transport/chiavi.svelte.ts` (porting, passo 0): qui resta ciò che si vede.
	 */
	import { untrack } from 'svelte';
	import Interruttore from '../../aspetto/Interruttore.svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import { fraseTroppoVecchia, inTauri } from '../../transport/cli';
	import { startupState } from '../../transport/startupState.svelte';
	import type { ProviderClient } from '../../transport/provider-client';
	import { API_PROVIDER_LABELS, preferences } from '../../preferences.svelte';
	import { apriNelBrowser } from '../../chat/markdown';
	import { ricetta, tipoDiAccesso } from '../../transport/recipes';
	import {
		Chiavi,
		CLI_DEL_COMPUTER as CLI,
		dettaglio,
		modelliAccesi,
		statoDi,
		usabile,
		versione
	} from '../../transport/chiavi.svelte';
	import ComeSiCollega from '../ComeSiCollega.svelte';
	import RigaAi, { ORDINE, type StatoAi } from '../primo/RigaAi.svelte';
	import ImpConti from './ImpConti.svelte';
	import { profili } from '../../transport/profili.svelte';
	import { registra } from '../../registro.svelte';
	import type { StatoCli } from '../../transport/chiavi.svelte';
	import { m } from '../../paraglide/messages.js';

	/** Nei test si inietta un client finto; fuori da Tauri, senza client, le chiavi non si gestiscono. */
	let { client }: { client?: ProviderClient } = $props();

	const ch = untrack(
		() =>
			new Chiavi({
				get client() {
					return client;
				}
			})
	);
	ch.collega();

	/**
	 * Lo stato di una CLI per la riga. Se quello di sempre ha perso l'accesso ma un account aggiunto no (#373), l'AI è
	 * collegata lo stesso: il suo «Collega» è nella riga di quell'account.
	 */
	const statoRiga = (c: Pick<(typeof CLI)[number], 'cli'>): StatoCli => {
		const s = statoDi(c);
		return s === 'da-collegare' && profili.alcunoPronto(c.cli) ? 'collegata' : s;
	};
	const rigaDi = (stato: StatoCli): StatoAi =>
		stato === 'non-installata'
			? 'manca'
			: stato === 'da-collegare'
				? 'accesso'
				: stato === 'da-aggiornare'
					? 'vecchia'
					: stato === 'controllo'
						? 'cerca'
						: 'pronta';
	// D10, D23: la versione della CLI è un dettaglio da programmatore: sta nel registro, una volta per versione, non sulla riga; la riga
	// viene da «La tua AI», non da «Reasonance» (secondo sguardo, d N2)
	const versioniDette: Record<string, string> = {};
	$effect(() => {
		for (const c of CLI) {
			const v = versione(c);
			if (v && versioniDette[c.cli] !== v) {
				versioniDette[c.cli] = v;
				registra(
					m.impostazioni_sezione_ai(),
					m.impostazioni_ai_versione_registro({ nome: c.nome, versione: v })
				);
			}
		}
	});
	// D23: la risposta della CLI che dice di no va nel registro, una volta per risposta
	const dette: Record<string, string> = {};
	$effect(() => {
		for (const c of CLI) {
			const d = dettaglio(c);
			if (d && dette[c.cli] !== d) {
				dette[c.cli] = d;
				registra(m.impostazioni_ai_area(), m.impostazioni_ai_serve_accesso({ nome: c.nome }), d);
			}
		}
	});
</script>

<div class="imp-gruppo">
	<p>{m.impostazioni_ai_sul_computer()}</p>
	{#if inTauri()}
		<button
			type="button"
			class="comando comando--discreto"
			aria-busy={ch.ricontrollo || undefined}
			onclick={() => !ch.ricontrollo && ch.ricontrolla()}>{m.impostazioni_ai_ricontrolla()}</button
		>
	{/if}
</div>
{#if ch.nessunaCli}
	<p class="imp-nota">
		{m.impostazioni_ai_nessuna_cli()}
	</p>
{/if}
<ul class="ai-elenco ai-elenco--impostazioni" aria-label={m.impostazioni_ai_le_ai()}>
	<!-- come nel primo avvio, a ricerca finita: pronte, da collegare, da aggiornare, mancanti (P1) -->
	{#each [...CLI].sort((a, b) => ORDINE[rigaDi(statoRiga(a))] - ORDINE[rigaDi(statoRiga(b))]) as c (c.cli)}
		{@const stato = statoRiga(c)}
		{@const riga =
			stato === 'non-installata'
				? 'manca'
				: stato === 'da-collegare'
					? 'accesso'
					: stato === 'da-aggiornare'
						? 'vecchia'
						: stato === 'controllo'
							? 'cerca'
							: 'pronta'}
		<RigaAi
			nome={c.nome}
			stato={riga}
			frase={riga === 'manca'
				? m.impostazioni_ai_manca()
				: riga === 'accesso'
					? m.impostazioni_ai_accesso()
					: riga === 'vecchia'
						? fraseTroppoVecchia(c.nome, startupState.clis[c.cli]!.detect)
						: riga === 'cerca'
							? m.impostazioni_ai_ricontrollo()
							: tipoDiAccesso(c.cli) === 'abbonamento'
								? m.menu_chi_pronta_tuo({ come: ricetta(c.cli).presentation.connectedVia })
								: m.impostazioni_ai_pronta()}
		>
			{#snippet azione()}
				{#if usabile(stato)}
					<span class="imp-nota" aria-hidden="true">{m.impostazioni_ai_nel_menu()}</span>
					<Interruttore
						acceso={preferences.channels[c.canale]}
						nome={m.impostazioni_ai_nel_menu_di({ nome: c.nome })}
						onCambia={(on) => preferences.setChannel(c.canale, on)}
					/>
				{:else if stato === 'da-collegare'}
					<button
						type="button"
						class="comando"
						aria-label={m.impostazioni_ai_collega_aria({ nome: c.nome })}
						aria-expanded={ricetta(c.cli).login ? undefined : ch.aperta === c.cli}
						onclick={() => ch.collegaCli(c.cli)}>{m.impostazioni_ai_collega()}</button
					>
				{:else if stato === 'da-aggiornare'}
					<button
						type="button"
						class="comando comando--discreto"
						aria-label={m.impostazioni_ai_aggiorna_aria({ nome: c.nome })}
						onclick={() => apriNelBrowser(c.installa)}>{m.impostazioni_ai_aggiorna()}</button
					>
				{:else if stato === 'non-installata'}
					<button
						type="button"
						class="comando comando--discreto"
						aria-label={m.impostazioni_ai_installa_aria({ nome: c.nome })}
						onclick={() => apriNelBrowser(c.installa)}>{m.impostazioni_ai_installa()}</button
					>
				{/if}
			{/snippet}
			{#snippet dopo()}
				{#if ch.aperta === c.cli && stato === 'da-collegare'}
					<p class="ai-riga__dopo">
						<span><ComeSiCollega cli={c.cli} /> {m.impostazioni_ai_poi_torna_qui()}</span>
						<button
							type="button"
							class="comando comando--discreto"
							aria-busy={ch.ricontrollo || undefined}
							onclick={() => !ch.ricontrollo && ch.ricontrolla([c.cli])}
							>{m.impostazioni_ai_fatto_accesso()}</button
						>
					</p>
				{/if}
				<!-- D23: che cosa risponde la CLI non sta qui, va nel registro (#384) -->
				<!-- gli account della stessa AI (#373): solo per le AI che ne hanno, e solo quando sono collegate -->
				{#if stato === 'collegata' && profili.haProfili(c.cli) && profili.conti(c.cli).length}
					<ImpConti cli={c.cli} />
				{/if}
			{/snippet}
		</RigaAi>
	{/each}
</ul>
<p class="esito" aria-live="polite">{ch.esitoCli}</p>

<div class="imp-gruppo"><p>{m.impostazioni_ai_con_una_chiave()}</p></div>
{#if !ch.gestite}
	<p class="imp-nota">{m.impostazioni_ai_solo_desktop()}</p>
{:else if ch.carico}
	<p class="imp-nota" aria-live="polite">{m.impostazioni_ai_verifica()}</p>
{:else}
	{#if ch.salvate.length}
		<ul class="ai-elenco ai-elenco--impostazioni" aria-label={m.impostazioni_ai_le_chiavi()}>
			{#each ch.salvate as p (p)}
				{@const conto = modelliAccesi(preferences.providerModels[p], preferences.enabledModels[p])}
				<li class="ai-riga" data-stato={conto.nessuno ? 'accesso' : 'pronta'}>
					<span class="ai-riga__punto" aria-hidden="true"></span>
					<span class="ai-riga__nome"
						><b>{API_PROVIDER_LABELS[p]}</b><span class="ai-riga__stato"
							>{m.impostazioni_ai_modelli_di({
								accesi: conto.accesi,
								totale: conto.totale
							})}{#if p === 'custom' && ch.baseSalvata}
								· <span class="file">{ch.baseSalvata}</span>{/if} · {m.impostazioni_ai_portachiavi()}</span
						></span
					>
					<span class="ai-riga__azione"
						><button
							type="button"
							class="comando"
							aria-label={m.impostazioni_ai_scegli_aria({ nome: API_PROVIDER_LABELS[p] })}
							onclick={() => ui.apriImpostazioni('chiave', p)}>{m.impostazioni_ai_scegli()}</button
						></span
					>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="imp-nota">
			{m.impostazioni_ai_nessuna_chiave()}
		</p>
	{/if}
	<button type="button" class="imp-aggiungi" onclick={() => ui.apriImpostazioni('chiave')}
		><Icona nome="piu" />{m.impostazioni_ai_aggiungi()}</button
	>
{/if}

{#if !ch.qualcosaAcceso}
	<p class="imp-riga__dopo imp-riga__dopo--errore" role="status">
		<span>{m.impostazioni_ai_nessuna_sorgente()}</span>
	</p>
{/if}

<p class="imp-patti">
	{m.impostazioni_ai_patti()}
</p>
