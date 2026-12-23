<!--
	Gli account di un'AI (#373, D27; design system `percorso-v1.8.7`, `#imp-ai-account`, `.ai-riga__conti`): sotto la riga di
	Claude e di Codex (le CLI che dichiarano come si sceglie la loro cartella di configurazione), uno per riga: il nome
	(l'indirizzo dove la CLI lo dice), sotto l'abbonamento e da dove viene, «Cambia nome» e «Rimuovi» (non per quello che c'è
	già sul computer: è della CLI), «Collega» se manca l'accesso, e in fondo «Aggiungi un account». Nessun pezzo nuovo: le
	righe sono `.imp-riga` e il comando `.imp-aggiungi`; solo il posto (`.ai-riga__conti`).

	«Aggiungi un account» crea l'account e apre Collega su di lui (F20). Se si chiude senza finire, l'account nuovo non resta
	in elenco (P19: non ha un accesso da ricordare); un account che c'è già e ha perso l'accesso resta con «Serve l'accesso.» e
	«Collega», e si ricollega con parole che lo nominano. Se la cartella non si può preparare lo dice sotto il comando, con
	«Vedi i dettagli».

	Le due conferme (F21) sono quelle di sempre: il nome da cambiare e «Rimuovere …?». Il nome lo vede solo chi usa
	Reasonance e non cambia niente nell'account. Rimuoverlo fa dimenticare l'accesso a Reasonance: l'account resta dov'è.
	Se il disco non scrive (il nome, «Rimuovi») lo dicono come «Aggiungi» che non riesce (D23): la causa in parole semplici
	e «Vedi i dettagli»; la conferma resta aperta e il campo del nome non si segna (il nome è giusto, P19).
-->
<script lang="ts">
	import { tick } from 'svelte';
	import Conferma from '../../aspetto/Conferma.svelte';
	import Icona from '../../aspetto/Icona.svelte';
	import { annuncia } from '../../annunci.svelte';
	import { quandoMisurata } from '../../chat/quotaInParole';
	import { ui } from '../../lavoro/stato.svelte';
	import { registraErrore } from '../../registro.svelte';
	import type { CliId } from '../../transport/cli';
	import { profili, type Conto } from '../../transport/profili.svelte';
	import { quota } from '../../transport/quota.svelte';
	import { ricetta } from '../../transport/recipes';
	import Quota from '../quota/Quota.svelte';
	import { m } from '../../paraglide/messages.js';

	let { cli }: { cli: CliId } = $props();

	const breve = $derived(ricetta(cli).displayName);
	const conti = $derived(profili.conti(cli));
	const piu = $derived(conti.length > 1);
	let radice = $state<HTMLElement>();

	// Quanto resta (#354): chi lo dice prima di una risposta (Codex) si chiede adesso, a ogni account, senza scrivere niente; chi lo dice dopo
	// (Claude) ha l'ultima misura, e la riga dice di quando è
	$effect(() => {
		for (const c of conti) if (c.stato === 'pronto') void quota.leggi(cli, c.id);
	});
	/** Di quando è la misura: «adesso», o l'ultima risposta («ieri alle 18:40»); una lettura vecchia non dice niente (non è una risposta). */
	function misuratoIn(id: string | null): string {
		const misura = quota.di(cli, id);
		if (!misura) return '';
		if (Date.now() - misura.quando < 120_000) return m.quota_misurato_adesso();
		return misura.fonte === 'risposta'
			? m.quota_misurato_risposta({ quando: quandoMisurata(misura.quando) })
			: '';
	}

	const riga = (id: string | null): HTMLElement | null =>
		radice?.querySelector<HTMLElement>(`[data-conto="${id ?? 'base'}"]`) ?? null;
	let aggiungiEl = $state<HTMLButtonElement>();
	let lavora = $state(false);
	let erroreEl = $state<HTMLElement>();

	// ── «Aggiungi un account» ──
	async function aggiungi(): Promise<void> {
		if (lavora) return;
		lavora = true;
		try {
			const id = await profili.aggiungi(cli);
			await tick();
			// Collega si apre sul nuovo account; chiusa senza finire, il fuoco torna al «Collega» della sua riga
			riga(id)?.querySelector<HTMLElement>('.comando')?.focus({ preventScroll: true });
			ui.apriCollega(cli, null, id, { nuovo: true });
		} catch {
			// la frase sta sotto il comando; le parole del sistema sono nel registro (D23)
			await tick();
			erroreEl?.querySelector<HTMLElement>('.comando')?.focus({ preventScroll: true });
			annuncia(m.impostazioni_conti_non_preparato({ nome: breve }));
		} finally {
			lavora = false;
		}
	}

	/** «Vedi i dettagli» di un errore del disco (D23): si chiude la conferma e le Impostazioni vanno al registro, sulla sua riga. */
	async function vediDettagli(riga: number | undefined, chiudiConferma: () => void): Promise<void> {
		chiudiConferma();
		await tick();
		ui.apriRegistro(riga ?? null);
	}

	// ── «Cambia nome» ──
	let nomeAperto = $state(false);
	let nomeDi = $state<Conto | null>(null);
	let nomeValore = $state('');
	let nomeErrore = $state('');
	/** Il disco non scrive (P19): la frase e la riga del registro per «Vedi i dettagli». Il campo non è sbagliato. */
	let nomeDisco = $state<{ frase: string; riga: number } | null>(null);
	let nomeDiscoEl = $state<HTMLElement>();
	let nomeCampo = $state<HTMLInputElement>();
	function apriNome(c: Conto): void {
		nomeDi = c;
		nomeValore = c.nome;
		nomeErrore = '';
		nomeDisco = null;
		nomeAperto = true;
		annuncia(m.impostazioni_conti_nome_annuncio());
	}
	$effect(() => {
		if (nomeAperto && nomeCampo) {
			nomeCampo.focus();
			nomeCampo.select();
		}
	});
	const sbagliato = (frase: string): void => {
		nomeErrore = frase;
		nomeCampo?.focus({ preventScroll: true });
	};
	async function salvaNome(ev: SubmitEvent): Promise<void> {
		ev.preventDefault();
		const c = nomeDi;
		if (!c) return;
		const errore = profili.controllaNome(cli, c.id, nomeValore);
		if (errore) return sbagliato(errore);
		nomeDisco = null;
		try {
			await profili.rinomina(cli, c.id, nomeValore);
		} catch (e) {
			// il nome non si è potuto salvare (il disco non scrive): lo si dice nella finestra, che resta aperta, con «Vedi i
			// dettagli» (D23); il campo non è sbagliato. Le parole del sistema vanno nel registro.
			const riga = registraErrore(
				m.registro_area_account(),
				m.impostazioni_conti_nome_non_salvato_registro(),
				String(e)
			);
			nomeDisco = {
				frase: m.impostazioni_conti_nome_non_salvato(),
				riga
			};
			await tick();
			nomeDiscoEl?.querySelector<HTMLElement>('.comando')?.focus({ preventScroll: true });
			annuncia(nomeDisco.frase);
			return;
		}
		const nuovo = nomeValore.trim();
		nomeAperto = false;
		await tick();
		riga(c.id)?.querySelector<HTMLElement>('.comando--discreto')?.focus({ preventScroll: true });
		annuncia(m.impostazioni_conti_nome_cambiato({ nome: nuovo }));
	}

	// ── «Rimuovi» ──
	let rimuoviAperto = $state(false);
	let rimuoviDi = $state<Conto | null>(null);
	/** Il disco non scrive (P19): la frase e la riga del registro per «Vedi i dettagli». */
	let rimuoviDisco = $state<{ frase: string; riga: number } | null>(null);
	let rimuoviDiscoEl = $state<HTMLElement>();
	function apriRimuovi(c: Conto): void {
		rimuoviDi = c;
		rimuoviDisco = null;
		rimuoviAperto = true;
		annuncia(m.impostazioni_conti_rimuovi_annuncio({ nome: c.nome }));
	}
	async function rimuovi(): Promise<void> {
		const c = rimuoviDi;
		if (!c?.id) return;
		rimuoviDisco = null;
		try {
			await profili.rimuovi(cli, c.id);
		} catch (e) {
			const riga = registraErrore(
				m.registro_area_account(),
				m.impostazioni_conti_rimuovi_registro({ nome: c.nome }),
				String(e)
			);
			rimuoviDisco = {
				frase: m.impostazioni_conti_rimuovi_non_riuscito({ nome: c.nome }),
				riga
			};
			await tick();
			rimuoviDiscoEl?.querySelector<HTMLElement>('.comando')?.focus({ preventScroll: true });
			annuncia(rimuoviDisco.frase);
			return;
		}
		rimuoviAperto = false;
		await tick();
		aggiungiEl?.focus({ preventScroll: true });
		annuncia(m.impostazioni_conti_rimosso({ nome: c.nome }));
	}
</script>

<div
	class="ai-riga__conti"
	role="group"
	aria-label={m.impostazioni_conti_gruppo_aria({ nome: breve })}
	bind:this={radice}
>
	<p class="imp-nota">
		{piu ? m.impostazioni_conti_nota_piu() : m.impostazioni_conti_nota_uno({ nome: breve })}
	</p>
	{#each conti as c (c.id ?? 'base')}
		<div class="imp-riga" data-conto={c.id ?? 'base'} data-stato={c.stato}>
			<span class="imp-riga__nome"
				>{c.nome}<span class="imp-riga__nota">{c.nota}</span><Quota
					{cli}
					account={c.id}
				/>{#if misuratoIn(c.id)}<span class="quota-nota">{misuratoIn(c.id)}</span>{/if}</span
			>
			<span class="imp-riga__comandi">
				{#if c.stato === 'accesso'}
					<button
						type="button"
						class="comando"
						aria-label={m.impostazioni_conti_collega_aria({ nome: c.nome })}
						onclick={() => ui.apriCollega(cli, null, c.id)}>{m.impostazioni_conti_collega()}</button
					>
				{/if}
				<button
					type="button"
					class="comando comando--discreto"
					aria-label={m.impostazioni_conti_cambia_nome_aria({ nome: c.nome })}
					onclick={() => apriNome(c)}>{m.impostazioni_conti_cambia_nome()}</button
				>
				{#if !c.base}
					<button
						type="button"
						class="comando comando--discreto comando--pericolo-testo"
						aria-label={m.impostazioni_conti_rimuovi_aria({ nome: c.nome })}
						onclick={() => apriRimuovi(c)}>{m.impostazioni_conti_rimuovi()}</button
					>
				{/if}
			</span>
		</div>
	{/each}
	<button
		type="button"
		class="imp-aggiungi"
		bind:this={aggiungiEl}
		data-aggiungi-account={cli}
		aria-label={m.impostazioni_conti_aggiungi_aria({ nome: breve })}
		aria-busy={lavora || undefined}
		onclick={aggiungi}><Icona nome="piu" />{m.impostazioni_conti_aggiungi()}</button
	>
	{#if profili.nonPreparato[cli] !== undefined}
		<p class="imp-riga__dopo imp-riga__dopo--errore" role="alert" bind:this={erroreEl}>
			<span>{m.impostazioni_conti_non_preparato_testo({ nome: breve })}</span>
			<button
				type="button"
				class="comando comando--discreto"
				onclick={() => ui.apriRegistro(profili.nonPreparato[cli] ?? null)}
				>{m.impostazioni_conti_vedi_dettagli()}</button
			>
		</p>
	{/if}
</div>

<Conferma bind:aperta={nomeAperto}>
	{#snippet titolo()}{m.impostazioni_conti_nome_titolo()}{/snippet}
	<form style:display="contents" onsubmit={salvaNome} novalidate>
		<p class="conferma__frase">{m.impostazioni_conti_nome_frase()}</p>
		<label class="solo-lettore" for="conto-nome-{cli}"
			>{m.impostazioni_conti_nome_etichetta()}</label
		>
		<input
			class="conferma__campo"
			id="conto-nome-{cli}"
			bind:this={nomeCampo}
			bind:value={nomeValore}
			maxlength="40"
			autocomplete="off"
			spellcheck="false"
			aria-invalid={nomeErrore ? 'true' : undefined}
			aria-describedby={nomeErrore ? `conto-nome-errore-${cli}` : undefined}
			oninput={() => (nomeErrore = '')}
		/>
		{#if nomeErrore}
			<p class="conferma__errore" id="conto-nome-errore-{cli}" role="alert">{nomeErrore}</p>
		{/if}
		{#if nomeDisco}
			<p class="conferma__errore" role="alert" bind:this={nomeDiscoEl}>
				<span>{nomeDisco.frase}</span>
				<button
					type="button"
					class="comando comando--discreto"
					onclick={() => vediDettagli(nomeDisco?.riga, () => (nomeAperto = false))}
					>{m.impostazioni_conti_vedi_dettagli()}</button
				>
			</p>
		{/if}
		<div class="conferma__comandi">
			<button type="button" class="comando comando--discreto" onclick={() => (nomeAperto = false)}
				>{m.impostazioni_conti_annulla()}</button
			>
			<button type="submit" class="comando comando--primario"
				>{m.impostazioni_conti_cambia_nome()}</button
			>
		</div>
	</form>
</Conferma>

<Conferma bind:aperta={rimuoviAperto}>
	{#snippet titolo()}{rimuoviDi
			? m.impostazioni_conti_rimuovi_titolo({ nome: rimuoviDi.nome })
			: m.impostazioni_conti_rimuovi_titolo_account()}{/snippet}
	<p class="conferma__frase">{m.impostazioni_conti_rimuovi_frase()}</p>
	{#if rimuoviDisco}
		<p class="conferma__errore" role="alert" bind:this={rimuoviDiscoEl}>
			<span>{rimuoviDisco.frase}</span>
			<button
				type="button"
				class="comando comando--discreto"
				onclick={() => vediDettagli(rimuoviDisco?.riga, () => (rimuoviAperto = false))}
				>{m.impostazioni_conti_vedi_dettagli()}</button
			>
		</p>
	{/if}
	{#snippet comandi()}
		<button type="button" class="comando comando--discreto" onclick={() => (rimuoviAperto = false)}
			>{m.impostazioni_conti_annulla()}</button
		>
		<button type="button" class="comando comando--pericolo" onclick={rimuovi}
			>{m.impostazioni_conti_rimuovi_account()}</button
		>
	{/snippet}
</Conferma>

<style>
	/* un indirizzo lungo (fino a 120 caratteri, senza spazi) non deve uscire dalla riga né allargarla: il nome va a capo dove serve.
	   Al disegno manca questa regola per `.imp-riga__nome` (da riportare nel foglio, D15). */
	.imp-riga__nome {
		min-width: 0;
		overflow-wrap: anywhere;
	}
</style>
