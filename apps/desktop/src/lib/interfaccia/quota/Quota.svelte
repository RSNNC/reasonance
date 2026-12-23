<!--
	Quanto resta dell'abbonamento (#354, `percorso-v1.8.39`, `.quota`): le finestre che la CLI dice per un'AI e per un account, la prima
	quella che si rinnova prima, e i crediti dopo il limite (Codex) come una riga di parole senza filo. Un pezzo solo, nel menu «Chi
	lavora con te» (sotto «pronta · …» della riga dell'AI in uso e di ogni account) e nelle Impostazioni (sotto la nota di ogni
	account). Niente misura nota: niente pezzo, e niente segnaposto.
-->
<script lang="ts">
	import { creditiInParole } from '../../chat/quotaInParole';
	import { m } from '../../paraglide/messages.js';
	import { quota } from '../../transport/quota.svelte';
	import QuotaFinestra from './QuotaFinestra.svelte';

	let {
		cli,
		account = null,
		annuncia = false
	}: {
		cli: string;
		account?: string | null;
		/** Una misura che cambia a pezzo aperto la sente anche il lettore di schermo (il menu: l'AI in uso). */
		annuncia?: boolean;
	} = $props();

	const misura = $derived(quota.di(cli, account));
	const finestre = $derived(quota.finestre(cli, account));
</script>

{#if finestre.length || misura?.crediti}
	<span class="quota" data-quota data-di={quota.chiave(cli, account)}>
		{#each finestre as f, i (f.id)}
			<QuotaFinestra finestra={f} annuncia={annuncia && i === 0} />
		{/each}
		{#if misura?.crediti}
			<span class="quota__crediti">{m.quota_crediti()}<b>{creditiInParole(misura.crediti)}</b></span
			>
		{/if}
	</span>
{/if}
