<script lang="ts">
	/**
	 * Impostazioni → Progetti (design system, `#imp-progetti`): dove Reasonance crea le cartelle delle chat. Ogni chat, al primo messaggio, riceve
	 * una cartella qui sotto: la CLI ci lavora dentro e gli strumenti dell'API restano confinati lì. La cartella si
	 * cambia con il dialogo del sistema e si rimette quella predefinita. Fuori dall'app desktop non c'è un disco da
	 * scegliere, e lo si dice.
	 *
	 * Sotto la cartella, la riga «Reasonance fra gli autori dei commit» (design system `percorso-v1.8.19`, `#imp-progetti`, F24 di CONTENUTI.md): un interruttore,
	 * acceso di serie, sulla scelta `preferences.coautore`. Quando l'AI lanciata da Reasonance salva il lavoro con git, il messaggio del commit finisce con
	 * «Co-authored-by: Reasonance» (`src-tauri/src/coautore.rs`); il cambio vale dalla prossima AI che parte, e la nota lo dice. È qui, e non in «La tua AI», perché
	 * il commit sta nella storia della cartella del progetto e perché «La tua AI» è fatta di gruppi con un titolo (le AI del computer, le chiavi).
	 */
	import Interruttore from '../../aspetto/Interruttore.svelte';
	import { inTauri } from '../../transport/cli';
	import { preferences } from '../../preferences.svelte';
	import { projectClient, type ProjectClient } from '../../project/project-client';
	import ImpRiga from './ImpRiga.svelte';
	import { m } from '../../paraglide/messages.js';

	/** Iniettabile nelle prove (senza Tauri). */
	let { client }: { client?: ProjectClient } = $props();
	const gestito = $derived<ProjectClient | null>(client ?? (inTauri() ? projectClient : null));

	let radice = $state('');
	/** La cartella di serie, se si sa: «Rimetti quella predefinita» si offre solo quando la radice è un'altra. */
	let diSerie = $state('');
	let carico = $state(true);
	const rimettibile = $derived(!diSerie || radice !== diSerie);
	let stato = $state('');
	let errore = $state('');
	let tastoCambia = $state<HTMLButtonElement>();

	$effect(() => {
		const c = gestito;
		if (!c) {
			carico = false;
			return;
		}
		// la cartella di serie si cerca da sola: se non si sa, il comando resta com'era (sempre offerto)
		void c
			.getDefaultRoot?.()
			.then((d) => (diSerie = d))
			.catch(() => {});
		void c
			.getRoot()
			.then((r) => (radice = r))
			.catch(() => {})
			.finally(() => (carico = false));
	});

	async function cambia() {
		if (!gestito) return;
		errore = '';
		try {
			const scelta = await gestito.pickFolder();
			if (!scelta) return; // annullato: non cambia niente
			await gestito.setRoot(scelta);
			radice = scelta;
			stato = m.impostazioni_progetti_aggiornata();
		} catch (e) {
			errore = e instanceof Error ? e.message : String(e);
		}
	}

	async function predefinita() {
		if (!gestito) return;
		errore = '';
		try {
			await gestito.setRoot('');
			radice = await gestito.getRoot();
			stato = m.impostazioni_progetti_rimessa();
			tastoCambia?.focus();
		} catch (e) {
			errore = e instanceof Error ? e.message : String(e);
		}
	}
</script>

<ImpRiga titolo={m.impostazioni_progetti_titolo()} idTitolo="titolo-radice">
	{#snippet spiegazione()}
		{#if !gestito}
			{m.impostazioni_progetti_solo_desktop()}
		{:else if carico}
			{m.impostazioni_progetti_leggo()}
		{:else}
			<!-- il percorso va a capo dopo una barra (percorso-v1.8.19), non nel mezzo di un nome: a 390 px e testo al 200% non ci sta in una riga -->
			<span class="file percorso"
				>{#each (radice || '—').split('/') as parte, i (i)}{#if i}/<wbr />{/if}{parte}{/each}</span
			>
		{/if}
	{/snippet}
	{#snippet controllo()}
		{#if gestito && !carico}
			{#if rimettibile}
				<button type="button" class="comando comando--discreto" onclick={predefinita}
					>{m.impostazioni_progetti_rimetti()}</button
				>
			{/if}
			<button
				type="button"
				class="comando"
				aria-describedby="titolo-radice"
				bind:this={tastoCambia}
				onclick={cambia}>{m.impostazioni_progetti_cambia()}</button
			>
		{/if}
	{/snippet}
	{#snippet dopo()}
		<p class="solo-lettore" role="status">{stato}</p>
		{#if errore}<p class="imp-riga__dopo imp-riga__dopo--errore" role="alert">
				<span>{m.impostazioni_progetti_errore({ errore })}</span>
			</p>{/if}
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_coautore()} idTitolo="coautore-titolo" notaLunga>
	{#snippet spiegazione()}<span id="coautore-nota">{m.impostazioni_coautore_nota()}</span>{/snippet}
	{#snippet controllo()}
		<Interruttore
			etichettatoDa="coautore-titolo"
			descrittoDa="coautore-nota"
			acceso={preferences.coautore}
			onCambia={(acceso) => preferences.setCoautore(acceso)}
		/>
	{/snippet}
</ImpRiga>

<style>
	.percorso {
		overflow-wrap: anywhere;
	}
</style>
