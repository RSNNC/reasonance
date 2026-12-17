<!--
	Il primo avvio (design system, componenti/primo.css, .primo; `percorso-v1.3`, #primo-avvio e #primo-avvio-nessuna):
	prima che ci sia una linea. La stessa finestra con la sua barra, una colonna stretta al centro: che cos'è Reasonance in
	una frase, poi le AI del computer una per riga, ognuna con il suo punto, il suo stato in parole e il suo comando («Usa
	Claude», «Collega», «Come si aggiorna», «Come si installa»). In fondo, dove nel lavoro corre la linea, un filetto dice
	che cosa nascerà lì.

	La ricerca si vede (H2): ogni riga dice «La cerco…» con il punto che respira finché la sua AI non risponde, in tempi
	diversi perché le sonde sono in parallelo; quando tutte hanno risposto le righe si mettono in ordine di stato, ognuna
	scivolando al suo posto (`--t-entrata`, curva d'entrata). Con meno movimento l'ordine cambia di colpo.

	Sta dentro `.app`, al posto del corpo: la radice porta `data-benvenuto` (lo mette il cancello) e il foglio nasconde
	`.app__corpo`, così dietro il benvenuto non resta visibile la casa.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { annuncia } from '../../annunci.svelte';
	import { arrivoDelBenvenuto, primaVolta } from '../../aspetto/arrivo';
	import { scorriDaDovEra } from '../../aspetto/movimento';
	import { entra } from '../../aspetto/transizioni';
	import {
		TUTTE_LE_CLI,
		inTauri,
		type CliId,
		type CliProbe,
		type StartupStatus
	} from '../../transport/cli';
	import { ricetta } from '../../transport/recipes';
	import { startupState } from '../../transport/startupState.svelte';
	import { apriNelBrowser } from '../../chat/markdown';
	import { ui } from '../../lavoro/stato.svelte';
	import ComeSiCollega from '../ComeSiCollega.svelte';
	import RigaAi, { ORDINE, type StatoAi } from './RigaAi.svelte';
	import { m } from '../../paraglide/messages.js';
	import { getLocale } from '../../paraglide/runtime.js';

	let {
		status,
		busy = false,
		onRicontrolla,
		onEntra,
		onChiave
	}: {
		status: StartupStatus;
		busy?: boolean;
		onRicontrolla: () => void;
		/** Entra; con un'AI, la chat nuova parte con lei. */
		onEntra: (cli?: CliId) => void;
		onChiave: () => void;
	} = $props();

	/**
	 * «Ricontrolla»: le sonde di prima restano in `startupState` finché non arriva quella nuova. Una riga è di nuovo
	 * «La cerco…» finché la sua sonda è ancora quella di quando si è chiesto di ricontrollare.
	 */
	let vecchie = $state.raw<Partial<Record<CliId, CliProbe>> | null>(null);
	$effect(() => {
		if (!busy) vecchie = null;
	});
	function ricontrolla(): void {
		vecchie = { ...startupState.clis };
		annuncia(m.primo_ricontrollo());
		onRicontrolla();
	}

	function statoDi(cli: CliId): StatoAi {
		const p = startupState.clis[cli];
		if (!p || (vecchie && vecchie[cli] === p)) return 'cerca';
		if (p.ready) return 'pronta';
		if (p.detect.tooOld) return 'vecchia';
		if (p.detect.installed) return 'accesso';
		return 'manca';
	}

	const righe = $derived.by(() => {
		const tutte = TUTTE_LE_CLI.map((cli) => {
			const r = ricetta(cli);
			const p = startupState.clis[cli];
			return {
				cli,
				nome: r.presentation.productName,
				breve: r.displayName,
				dove: r.presentation.installUrl,
				terminale: (r.login?.methods ?? []).every((m) => m.kind === 'terminal'),
				minima: p?.detect.minVersion ?? null,
				stato: statoDi(cli)
			};
		});
		// a ricerca finita (nessuna riga cerca più) le righe si mettono in ordine di stato, e a parità di stato in ordine alfabetico
		// (come nel percorso): l'ordine in cui arrivano le sonde cambia da un avvio all'altro, e con lui l'elenco (giudizio a P13)
		if (tutte.some((r) => r.stato === 'cerca')) return tutte;
		return [...tutte].sort(
			(a, b) =>
				ORDINE[a.stato] - ORDINE[b.stato] ||
				a.nome.localeCompare(b.nome, getLocale(), { sensitivity: 'base' })
		);
	});
	const finita = $derived(righe.every((r) => r.stato !== 'cerca'));
	const pronte = $derived(righe.filter((r) => r.stato === 'pronta'));
	const nessuna = $derived(finita && righe.every((r) => r.stato === 'manca'));
	/** Il primario: Claude se è pronta, altrimenti la prima pronta. */
	const primaria = $derived(
		(pronte.find((r) => r.cli === 'claude') ?? pronte[0])?.cli as CliId | undefined
	);
	/** Senza un'AI pronta né una da collegare, l'unica strada è aggiornarne una: «Come si aggiorna» diventa il primario. */
	const daAggiornare = $derived(
		finita && !pronte.length && !righe.some((r) => r.stato === 'accesso')
			? righe.find((r) => r.stato === 'vecchia')?.cli
			: undefined
	);

	// a ricerca finita lo si dice al lettore di schermo, una volta per ricerca
	let detto = false;
	$effect(() => {
		if (!finita) {
			detto = false;
			return;
		}
		if (detto) return;
		detto = true;
		const p = untrack(() => pronte);
		const trovate = untrack(() => righe.filter((r) => r.stato !== 'manca').length);
		annuncia(
			p.length
				? (p.length > 1 ? m.primo_trovate_pronte : m.primo_trovate_pronta)({
						n: trovate,
						nomi: p.map((r) => r.breve).reduce((a, b) => m.primo_nomi_e({ a, b }))
					})
				: m.primo_nessuna_ai()
		);
	});

	const frase = (r: (typeof righe)[number]): string =>
		({
			cerca: m.primo_frase_cerca(),
			pronta: m.primo_frase_pronta(),
			// D24: la stessa frase per tutte; come si accede lo dice Collega
			accesso: m.primo_frase_accesso(),
			vecchia: r.minima
				? m.primo_frase_vecchia_versione({ minima: r.minima })
				: m.primo_frase_vecchia(),
			manca: m.primo_frase_manca()
		})[r.stato];

	/** Le AI per cui si è già aperta «Collega»: chiusa senza esito, compare «usala lo stesso». */
	let provate = $state<CliId[]>([]);
	/** Una ricetta senza i passi del login: la frase di sempre, sotto la riga. */
	let comeAperta = $state<CliId | null>(null);
	function collega(cli: CliId, breve: string): void {
		if (!provate.includes(cli)) provate = [...provate, cli];
		if (ricetta(cli).login) {
			ui.apriCollega(cli, {
				nome: m.primo_usa({ nome: breve }),
				frase: m.primo_pronta_chi_lavora({ nome: ricetta(cli).presentation.productName }),
				fa: () => onEntra(cli)
			});
		} else comeAperta = comeAperta === cli ? null : cli;
	}

	/**
	 * L'arrivo: i pezzi della colonna salgono uno dopo l'altro e la riga in fondo sfuma (percorso, `primo.js`). Si fa all'apertura
	 * dell'app: una transizione `in:` non parte quando il componente nasce con la pagina, e il benvenuto arrivava in un
	 * fotogramma (revisione estetica, giudizio a P1).
	 */
	let colonna = $state<HTMLElement>();
	let lineaInFondo = $state<HTMLElement>();
	onMount(() => {
		if (colonna && primaVolta('benvenuto')) arrivoDelBenvenuto(colonna, lineaInFondo);
	});

	/**
	 * Le righe che cambiano posto scivolano da dov'erano (FLIP, `scorriDaDovEra` con i tempi dei token): si misura prima
	 * del cambio d'ordine, poi ognuna parte da dov'era.
	 */
	let lista = $state<HTMLElement>();
	const ordineRighe = $derived(righe.map((r) => r.cli).join());
	let prima = new Map<string, DOMRect>();
	$effect.pre(() => {
		void ordineRighe;
		prima = new Map(
			[...(lista?.querySelectorAll<HTMLElement>('.ai-riga') ?? [])].map((el) => [
				el.dataset.ai ?? '',
				el.getBoundingClientRect()
			])
		);
	});
	$effect(() => {
		void ordineRighe;
		for (const el of lista?.querySelectorAll<HTMLElement>('.ai-riga') ?? []) {
			const r = prima.get(el.dataset.ai ?? '');
			if (r) scorriDaDovEra(el, r, { tempo: '--t-entrata', curva: '--curva-entrata' });
		}
	});
</script>

<section class="primo" aria-labelledby="primo-titolo" aria-busy={!finita}>
	<div class="primo__colonna" bind:this={colonna}>
		<h1 class="primo__titolo" id="primo-titolo">
			{m.primo_benvenuto()}
		</h1>
		<p class="primo__frase">
			{m.primo_frase()}
		</p>
		<div class="primo__testa">
			<p class="primo__gruppo" id="primo-ai-titolo">{m.primo_le_ai()}</p>
			<button
				type="button"
				class="comando comando--discreto"
				aria-busy={busy || undefined}
				onclick={() => !busy && ricontrolla()}>{m.primo_ricontrolla()}</button
			>
		</div>
		{#if nessuna}
			<p class="primo__nessuna" role="status" in:entra>
				{m.primo_nessuna_ai()}
			</p>
		{/if}
		<ul class="ai-elenco" bind:this={lista} aria-labelledby="primo-ai-titolo">
			{#each righe as r (r.cli)}
				<RigaAi nome={r.nome} stato={r.stato} frase={frase(r)}>
					{#snippet azione()}
						{#if r.stato === 'pronta'}
							<button
								type="button"
								class="comando"
								class:comando--primario={r.cli === primaria}
								onclick={() => onEntra(r.cli)}>{m.primo_usa({ nome: r.breve })}</button
							>
						{:else if r.stato === 'accesso'}
							<button
								type="button"
								class="comando"
								aria-label={m.primo_collega_aria({ nome: r.nome })}
								aria-expanded={ricetta(r.cli).login ? undefined : comeAperta === r.cli}
								onclick={() => collega(r.cli, r.breve)}>{m.primo_collega()}</button
							>
						{:else if r.stato === 'vecchia'}
							<button
								type="button"
								class="comando"
								class:comando--discreto={r.cli !== daAggiornare}
								class:comando--primario={r.cli === daAggiornare}
								aria-label={m.primo_aggiorna_aria({ nome: r.nome })}
								onclick={() => void apriNelBrowser(r.dove)}>{m.primo_aggiorna()}</button
							>
						{:else if r.stato === 'manca'}
							<button
								type="button"
								class="comando comando--discreto"
								aria-label={m.primo_installa_aria({ nome: r.nome })}
								onclick={() => void apriNelBrowser(r.dove)}>{m.primo_installa()}</button
							>
						{/if}
					{/snippet}
					{#snippet dopo()}
						{#if r.stato === 'accesso' && (comeAperta === r.cli || (provate.includes(r.cli) && ui.collega !== r.cli))}
							<p class="ai-riga__dopo" in:entra>
								{#if comeAperta === r.cli}
									<span><ComeSiCollega cli={r.cli} />&#32;{m.primo_poi_torna_qui()}</span>
								{:else}
									<span>{m.primo_non_vedo_accesso()}</span>
								{/if}
								<button
									type="button"
									class="comando comando--discreto"
									onclick={() => onEntra(r.cli)}>{m.primo_gia_collegata()}</button
								>
							</p>
						{/if}
					{/snippet}
				</RigaAi>
			{/each}
		</ul>
		<div class="primo__chiave">
			<button type="button" class="comando" class:comando--primario={nessuna} onclick={onChiave}
				>{m.primo_chiave_api()}</button
			><span>{m.primo_fornitori()}</span>
		</div>
		<p class="primo__patti">
			{m.primo_patti()}
		</p>
	</div>
	<p class="primo__linea" bind:this={lineaInFondo}>
		{inTauri() ? m.primo_linea_figurine() : m.primo_linea()}
	</p>
	{#if status === 'loading'}<span class="solo-lettore" role="status">{m.primo_guardo()}</span>{/if}
</section>
