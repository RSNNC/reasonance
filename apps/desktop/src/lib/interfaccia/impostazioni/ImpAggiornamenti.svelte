<script lang="ts">
	/**
	 * Impostazioni → Aggiornamenti (#331; design system, `#imp-aggiornamenti`, `-errore`, `-gestore`). Lo stesso stato dell'avviso degli aggiornamenti: qui si vede sempre a che
	 * punto è (anche quando l'avviso tace), si spengono gli automatici e si controlla a mano. Installata dal gestore dei
	 * pacchetti (AUR) gli aggiornamenti arrivano da lì, e lo si dice al posto dei comandi.
	 */
	import Interruttore from '../../aspetto/Interruttore.svelte';
	import { inTauri } from '../../transport/cli';
	import { preferences } from '../../preferences.svelte';
	import { aggiornamenti } from '../../shell/aggiornamenti.svelte';
	import ImpRiga from './ImpRiga.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import { m } from '../../paraglide/messages.js';
	import { ora as oraDi } from '../../chat/ore';

	const agg = aggiornamenti(() => preferences.aggiornamentiAutomatici);
	const tauri = inTauri();

	let versione = $state('');
	$effect(() => {
		if (!tauri) return;
		void import('@tauri-apps/api/app')
			.then((a) => a.getVersion())
			.then((v) => (versione = v))
			.catch(() => {});
	});

	const ora = (ms: number | null) => (ms === null ? '' : oraDi(ms));

	const stato = $derived.by(() => {
		const v = agg.novita?.versione;
		switch (agg.fase) {
			case 'controllo':
				return m.impostazioni_agg_controllo();
			case 'aggiornato':
				return m.impostazioni_agg_aggiornato({ ora: ora(agg.ultimoControllo) });
			case 'disponibile':
				return m.impostazioni_agg_disponibile({ versione: v ?? '' });
			case 'scarico':
				return m.impostazioni_agg_scarico({ versione: v ?? '' });
			case 'pronto':
				return agg.siApplicaAllaChiusura
					? m.impostazioni_agg_pronto_chiusura({ versione: v ?? '' })
					: m.impostazioni_agg_pronto_avvio({ versione: v ?? '' });
			case 'gestito':
				return m.impostazioni_agg_gestito();
			case 'errore':
				return agg.erroreInScarico
					? m.impostazioni_agg_errore_scarico({ versione: v ?? '' })
					: m.impostazioni_agg_errore_controllo();
			default:
				return m.impostazioni_agg_nessun_controllo();
		}
	});
	const note = $derived(
		(agg.fase === 'disponibile' || agg.fase === 'pronto' || agg.fase === 'scarico') &&
			agg.novita?.note
			? agg.novita.note
			: ''
	);

	function cambiaAutomatici(acceso: boolean) {
		preferences.setAggiornamentiAutomatici(acceso);
		// acceso con una versione già trovata: la si scarica subito, senza aspettare il prossimo giro
		if (acceso && agg.fase === 'disponibile') void agg.scarica();
	}
</script>

<ImpRiga titolo={m.impostazioni_agg_automatici()} idTitolo="automatici-titolo">
	{#snippet spiegazione()}<span id="automatici-nota">{m.impostazioni_agg_automatici_nota()}</span
		>{/snippet}
	{#snippet controllo()}
		<Interruttore
			etichettatoDa="automatici-titolo"
			descrittoDa="automatici-nota"
			acceso={agg.fase !== 'gestito' && preferences.aggiornamentiAutomatici}
			disabled={agg.fase === 'gestito'}
			onCambia={cambiaAutomatici}
		/>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={versione ? `Reasonance ${versione}` : 'Reasonance'}>
	{#snippet spiegazione()}<span data-versione-stato role="status" aria-live="polite"
			>{tauri ? stato : m.impostazioni_agg_solo_installata()}</span
		>{/snippet}
	{#snippet controllo()}
		{#if tauri && agg.fase !== 'gestito'}
			{#if agg.fase === 'pronto'}
				<button type="button" class="comando comando--primario" onclick={() => agg.riavvia()}
					>{m.impostazioni_agg_riavvia()}</button
				>
			{:else if agg.fase === 'disponibile'}
				<button type="button" class="comando comando--primario" onclick={() => agg.scarica(true)}
					>{m.impostazioni_agg_scarica()}</button
				>
			{:else if agg.fase === 'errore'}
				<!-- la frase è grigia come ogni stato della riga, e «Vedi i dettagli» precede «Riprova» (percorso, #imp-aggiornamenti-errore) -->
				<button
					type="button"
					class="comando comando--discreto"
					onclick={() => ui.apriRegistro(agg.erroreRegistro)}
					>{m.impostazioni_agg_vedi_i_dettagli()}</button
				>
				<button
					type="button"
					class="comando"
					onclick={() => (agg.erroreInScarico ? agg.scarica(true) : agg.controlla())}
					>{m.impostazioni_agg_riprova()}</button
				>
			{:else}
				<button
					type="button"
					class="comando"
					aria-busy={agg.fase === 'controllo' || agg.fase === 'scarico' || undefined}
					disabled={agg.fase === 'scarico'}
					onclick={() => agg.fase !== 'controllo' && agg.controlla()}
					>{agg.fase === 'controllo'
						? m.impostazioni_agg_controllo_in_corso()
						: m.impostazioni_agg_controlla()}</button
				>
			{/if}
		{/if}
	{/snippet}
	{#snippet dopo()}
		{#if note}<p class="imp-riga__dopo note">
				<span><b>{m.impostazioni_agg_cosa_cambia()}</b><br />{note}</span>
			</p>{/if}
	{/snippet}
</ImpRiga>

<style>
	[data-versione-stato] {
		overflow-wrap: anywhere;
	}
	.note {
		white-space: pre-line;
	}
</style>
