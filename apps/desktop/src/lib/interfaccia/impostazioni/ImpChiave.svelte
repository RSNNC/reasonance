<!--
	Impostazioni → La tua AI → la pagina di una chiave API (design system, componenti/primo.css, `#imp-chiave`,
	`#imp-chiave-rifiutata`, `#imp-chiave-google`, `#imp-chiave-modelli`): «‹ La tua AI» per tornare, il titolo
	(«Aggiungi una chiave» o «La chiave di …»), gli undici fornitori come una scelta sola (`.fornitori`, le frecce scelgono),
	l'indirizzo per «Personalizzato», la chiave, dove si trova, «Prova e salva» (la prova prima di salvare), il rifiuto in
	parole vicino al campo. A chiave salvata, i modelli da offrire nel menu, «Aggiorna l'elenco» e «Rimuovi la chiave».

	La logica (la prova, il portachiavi, i modelli accesi) sta in `transport/chiavi.svelte.ts`: qui resta ciò che si vede.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { gruppo } from '../../aspetto/tastiera';
	import { annuncia } from '../../annunci.svelte';
	import { avvisa } from '../../avvisi.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import { API_PROVIDERS, preferences, type ApiProviderId } from '../../preferences.svelte';
	import { Chiavi, modelliAccesi } from '../../transport/chiavi.svelte';
	import type { ProviderClient } from '../../transport/provider-client';
	import { m } from '../../paraglide/messages.js';
	import { SEGNO, dividi } from '../Frase.svelte';

	/** Nei test si inietta un client finto; fuori da Tauri, senza client, le chiavi non si gestiscono. */
	let { client }: { client?: ProviderClient } = $props();

	/** I nomi brevi dei fornitori, come nel disegno (il menu della domanda tiene i nomi lunghi). */
	const BREVE: Record<ApiProviderId, string> = {
		anthropic: 'Anthropic',
		openai: 'OpenAI',
		google: 'Google',
		cerebras: 'Cerebras',
		groq: 'Groq',
		openrouter: 'OpenRouter',
		moonshot: 'Kimi',
		qwen: 'Qwen',
		zhipu: 'GLM',
		lumo: 'Lumo',
		custom: m.impostazioni_chiave_personalizzato()
	};
	/** Il formato della chiave, per fornitore. */
	const SEGNAPOSTO: Record<ApiProviderId, string> = {
		anthropic: 'sk-ant-…',
		openai: 'sk-proj-…',
		google: m.impostazioni_chiave_formato_google(),
		cerebras: 'csk-…',
		groq: 'gsk_…',
		openrouter: 'sk-or-v1-…',
		moonshot: 'sk-…',
		qwen: 'sk-…',
		zhipu: m.impostazioni_chiave_formato_zhipu(),
		lumo: m.impostazioni_chiave_formato_lumo(),
		custom: m.impostazioni_chiave_formato_custom()
	};
	/** Una nota utile, solo dove serve (dalla ricerca 2026). */
	const NOTA: Partial<Record<ApiProviderId, string>> = {
		google: m.impostazioni_chiave_nota_google(),
		moonshot: m.impostazioni_chiave_nota_moonshot(),
		qwen: m.impostazioni_chiave_nota_qwen(),
		zhipu: m.impostazioni_chiave_nota_zhipu(),
		lumo: m.impostazioni_chiave_nota_lumo()
	};

	let campoChiave = $state<HTMLInputElement>();
	let campoBase = $state<HTMLInputElement>();
	let indietro = $state<HTMLButtonElement>();
	let primaSpunta = $state<HTMLInputElement>();
	let principale = $state<HTMLInputElement>();

	const ch = untrack(
		() =>
			// il fuoco resta sul fornitore scelto: con le frecce si continua a scegliere, Tab porta alla chiave
			new Chiavi({
				get client() {
					return client;
				}
			})
	);
	untrack(() => ch.apri(ui.impostazioni.chiave));
	ch.collega();

	const p = $derived(ch.fornitore);
	const salvata = $derived(ch.diChi !== null);
	const titolo = $derived(
		salvata ? m.impostazioni_chiave_di({ nome: BREVE[p] }) : m.impostazioni_chiave_aggiungi()
	);
	const modelli = $derived(preferences.providerModels[p]);
	const accesi = $derived(preferences.enabledModels[p]);
	const conto = $derived(modelliAccesi(modelli, accesi));
	// `indeterminate` è una proprietà del DOM, non un attributo
	$effect(() => {
		if (principale) principale.indeterminate = !conto.tutti && !conto.nessuno;
	});

	// entrando nella pagina il fuoco va su «‹ La tua AI», come nel disegno
	$effect(() => {
		void tick().then(() => indietro?.focus({ preventScroll: true }));
	});

	function tornaAllaTuaAi() {
		ui.impostazioni = { aperta: true, sezione: 'ai' };
		void tick().then(() =>
			document
				.querySelector<HTMLElement>('.impostazioni__sezioni [data-sezione="ai"]')
				?.focus({ preventScroll: true })
		);
	}

	async function prova() {
		await ch.provaESalva();
		if (ch.errore) {
			await tick();
			(ch.campoErrato === 'base' ? campoBase : campoChiave)?.focus({ preventScroll: true });
			return;
		}
		if (ch.diChi === p) {
			ui.impostazioni = { ...ui.impostazioni, chiave: p };
			annuncia(m.impostazioni_chiave_funziona());
			await tick();
			primaSpunta?.focus({ preventScroll: true });
		}
	}

	let aggiorno = $state(false);
	async function aggiornaElenco() {
		if (aggiorno) return;
		aggiorno = true;
		try {
			await ch.rinfresca(p);
			if (!ch.errore) annuncia(m.impostazioni_chiave_elenco_aggiornato());
		} finally {
			aggiorno = false;
		}
	}

	async function rimuovi() {
		const chi = BREVE[p];
		await ch.togli(p);
		if (ch.errore) return;
		avvisa(m.impostazioni_chiave_rimossa({ nome: chi }), m.impostazioni_chiave_rimossa_frase());
		tornaAllaTuaAi();
	}

	const salvato = dividi(m.impostazioni_chiave_indirizzo_salvato({ indirizzo: SEGNO }));
	const dove = $derived(
		p === 'custom'
			? m.impostazioni_chiave_dove_custom()
			: m.impostazioni_chiave_dove({ nome: BREVE[p] })
	);
</script>

<button
	type="button"
	class="comando comando--discreto imp-indietro"
	bind:this={indietro}
	onclick={tornaAllaTuaAi}><Icona nome="indietro" />{m.impostazioni_chiave_la_tua_ai()}</button
>
<p class="imp-sottotitolo" id="chiave-titolo">{titolo}</p>

{#if !ch.gestite}
	<p class="imp-nota">{m.impostazioni_ai_solo_desktop()}</p>
{:else}
	<p class="imp-etichetta" id="fornitore-nome">{m.impostazioni_chiave_fornitore()}</p>
	<div class="fornitori" role="radiogroup" aria-labelledby="fornitore-nome" use:gruppo>
		{#each API_PROVIDERS as f (f)}
			<button
				type="button"
				role="radio"
				aria-checked={f === p}
				aria-disabled={ch.provo || (salvata && f !== p) || undefined}
				onclick={() => {
					if (ch.provo || f === p || salvata) return;
					ch.scegliFornitore(f);
				}}
				>{BREVE[f]}{#if ch.conChiave[f] && f !== p}<span class="solo-lettore">
						{m.impostazioni_chiave_salvata()}</span
					>{/if}</button
			>
		{/each}
	</div>

	<form
		class="imp-pannello"
		novalidate
		onsubmit={(e) => {
			e.preventDefault();
			void prova();
		}}
	>
		{#if p === 'custom'}
			<label class="imp-etichetta" for="chiave-indirizzo">{m.impostazioni_chiave_indirizzo()}</label
			>
			<input
				class="imp-campo file"
				id="chiave-indirizzo"
				bind:this={campoBase}
				bind:value={ch.base}
				placeholder={salvata && ch.baseSalvata
					? ch.baseSalvata
					: m.impostazioni_chiave_indirizzo_segnaposto()}
				autocomplete="off"
				spellcheck="false"
				disabled={ch.provo}
				aria-invalid={ch.campoErrato === 'base' || undefined}
				aria-describedby={ch.campoErrato === 'base' ? 'chiave-errore' : undefined}
			/>
		{/if}
		<label class="imp-etichetta" for="chiave-valore">{m.impostazioni_chiave_la_chiave()}</label>
		<input
			class="imp-campo file"
			id="chiave-valore"
			type="password"
			bind:this={campoChiave}
			bind:value={ch.chiave}
			placeholder={salvata
				? '••••••••••••••••••••'
				: m.impostazioni_chiave_incolla({ formato: SEGNAPOSTO[p] })}
			autocomplete="off"
			spellcheck="false"
			disabled={ch.provo}
			aria-invalid={ch.campoErrato === 'chiave' || undefined}
			aria-describedby={ch.campoErrato === 'chiave' ? 'chiave-errore chiave-dove' : 'chiave-dove'}
		/>
		<p class="imp-nota" id="chiave-dove">
			{NOTA[p] ? `${dove} ${NOTA[p]}` : dove}
		</p>
		{#if salvata && p === 'custom' && ch.baseSalvata}
			<p class="imp-nota">{salvato[0]}<span class="file">{ch.baseSalvata}</span>{salvato[1]}</p>
		{/if}
		{#if ch.errore}
			<p class="imp-errore" id="chiave-errore" role="alert">{ch.errore}</p>
		{/if}
		<div class="imp-comandi">
			<button type="submit" class="comando comando--primario" aria-busy={ch.provo || undefined}
				>{ch.provo ? m.impostazioni_chiave_provo() : m.impostazioni_chiave_prova_e_salva()}</button
			>
			{#if ch.errore && ch.erroreRegistro !== null}
				<button
					type="button"
					class="comando comando--discreto"
					onclick={() => ui.apriRegistro(ch.erroreRegistro)}
					>{m.impostazioni_chiave_vedi_i_dettagli()}</button
				>
			{/if}
			<span class="imp-nota">{m.impostazioni_chiave_provo_prima()}</span>
		</div>
	</form>

	{#if salvata}
		<div class="imp-modelli">
			<div class="imp-gruppo">
				<p>{m.impostazioni_chiave_scegli_modelli()}</p>
				<button
					type="button"
					class="comando comando--discreto"
					aria-busy={aggiorno || undefined}
					onclick={aggiornaElenco}>{m.impostazioni_chiave_aggiorna_elenco()}</button
				>
			</div>
			{#if conto.totale === 0}
				<p class="imp-nota">{m.impostazioni_chiave_nessun_modello()}</p>
			{:else}
				<div class="imp-spunte">
					<label>
						<input
							type="checkbox"
							bind:this={principale}
							checked={conto.tutti}
							onchange={() => ch.tutti(p, conto.nessuno)}
						/><span
							>{conto.tutti
								? m.impostazioni_chiave_tutti()
								: conto.nessuno
									? m.impostazioni_chiave_nessuno()
									: m.impostazioni_chiave_alcuni()}</span
						>
					</label>
					{#each modelli as m, i (m.id)}
						<label>
							{#if i === 0}
								<input
									type="checkbox"
									bind:this={primaSpunta}
									checked={accesi.includes(m.id)}
									onchange={(e) => preferences.toggleModel(p, m.id, e.currentTarget.checked)}
								/>
							{:else}
								<input
									type="checkbox"
									checked={accesi.includes(m.id)}
									onchange={(e) => preferences.toggleModel(p, m.id, e.currentTarget.checked)}
								/>
							{/if}<span class="file">{m.displayName}</span>
						</label>
					{/each}
				</div>
			{/if}
			<p class="imp-nota" aria-live="polite">
				{m.impostazioni_chiave_nel_menu({ accesi: conto.accesi, totale: conto.totale })}
			</p>
			<div class="imp-comandi">
				<button
					type="button"
					class="comando comando--discreto comando--pericolo-testo"
					onclick={rimuovi}>{m.impostazioni_chiave_rimuovi()}</button
				>
			</div>
		</div>
	{/if}
{/if}

<style>
	/* il modulo è una colonna come il pannello che lo contiene */
	form.imp-pannello {
		gap: inherit;
	}
</style>
