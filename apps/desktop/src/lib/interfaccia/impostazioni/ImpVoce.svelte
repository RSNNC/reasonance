<script lang="ts">
	/**
	 * Impostazioni → Voce e lettura (design system, `#imp-voce`, `#imp-voce-scarica`, `#imp-voce-suoni`): leggere le
	 * risposte ad alta voce, il modo della dettatura, il pacchetto voce con le sue due qualità e lo scaricamento con
	 * l'avanzamento, le notifiche del sistema (#355) e i suoni quando l'AI finisce o si ferma, la cadenza degli annunci del lettore di schermo. Se il sistema
	 * non lascia suonare lo si dice sotto la riga dei suoni, con il comando che lo sistema quando lo si conosce (#277): un
	 * interruttore acceso e il silenzio è il modo peggiore di rompersi.
	 */
	import { onMount } from 'svelte';
	import Interruttore from '../../aspetto/Interruttore.svelte';
	import Segmenti from '../../aspetto/Segmenti.svelte';
	import { annuncia } from '../../annunci.svelte';
	import { preferences, type DictationMode } from '../../preferences.svelte';
	import { sbloccaAudio, spegniAudio, guaioAudio, type GuaioAudio } from '../../earcons';
	import type { Verbosity } from '../../chat/types';
	import ImpRiga from './ImpRiga.svelte';
	import ImpPacchettoVoce from './ImpPacchettoVoce.svelte';
	import { m } from '../../paraglide/messages.js';

	/** Perché i suoni non si sentono; `null` = tutto a posto. Si rilegge ogni volta che la sezione si apre. */
	let guaio = $state<GuaioAudio | null>(null);
	onMount(() => {
		guaio = guaioAudio();
	});

	const DETTATURA: { valore: DictationMode; nome: string }[] = [
		{ valore: 'transcribe', nome: m.impostazioni_voce_scrivo() },
		{ valore: 'conversation', nome: m.impostazioni_voce_parliamo() }
	];
	const CADENZA: { valore: Verbosity; nome: string }[] = [
		{ valore: 'sentence', nome: m.impostazioni_voce_ogni_frase() },
		{ valore: 'response', nome: m.impostazioni_voce_fine_risposta() },
		{ valore: 'interval', nome: m.impostazioni_voce_ogni_intervallo() }
	];

	async function copiaComando(comando: string) {
		try {
			await navigator.clipboard.writeText(comando);
			annuncia(m.impostazioni_voce_comando_copiato());
		} catch {
			annuncia(m.impostazioni_voce_non_copio());
		}
	}
</script>

<ImpRiga titolo={m.impostazioni_voce_leggi()} idTitolo="leggi-titolo">
	{#snippet spiegazione()}<span id="leggi-nota">{m.impostazioni_voce_leggi_nota()}</span>{/snippet}
	{#snippet controllo()}
		<Interruttore
			etichettatoDa="leggi-titolo"
			descrittoDa="leggi-nota"
			acceso={preferences.readAloud}
			onCambia={(v) => preferences.setReadAloud(v)}
		/>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_voce_detti()} idTitolo="detta-titolo">
	{#snippet spiegazione()}{m.impostazioni_voce_detti_nota()}{/snippet}
	{#snippet controllo()}
		<Segmenti
			etichetta={m.impostazioni_voce_detti()}
			scelto={preferences.dictationMode}
			opzioni={DETTATURA}
			onScegli={(v) => preferences.setDictationMode(v)}
		/>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_voce_pacchetto()} idTitolo="pacchetto-titolo">
	{#snippet spiegazione()}{m.impostazioni_voce_pacchetto_nota()}{/snippet}
	{#snippet sotto()}<ImpPacchettoVoce />{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_voce_notifiche()} idTitolo="notifiche-titolo">
	{#snippet spiegazione()}<span id="notifiche-nota">{m.impostazioni_voce_notifiche_nota()}</span
		>{/snippet}
	{#snippet controllo()}
		<Interruttore
			etichettatoDa="notifiche-titolo"
			descrittoDa="notifiche-nota"
			acceso={preferences.notifications}
			onCambia={(v) => preferences.setNotifications(v)}
		/>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_voce_suoni()} idTitolo="suoni-titolo">
	{#snippet controllo()}
		<Interruttore
			etichettatoDa="suoni-titolo"
			acceso={preferences.sound}
			onCambia={async (v) => {
				preferences.setSound(v);
				// lo sblocco va fatto qui, dentro il gesto: è l'unico momento in cui il motore accetta l'audio
				if (!v) spegniAudio();
				guaio = v ? await sbloccaAudio() : null;
			}}
		/>
	{/snippet}
	{#snippet dopo()}
		<!-- la regione c'è sempre, vuota: così il lettore di schermo sente l'avviso quando arriva -->
		<div class="imp-riga__regione" role="status">
			{#if guaio}
				<p class="imp-riga__dopo imp-riga__dopo--errore">
					<span>{m.impostazioni_voce_non_suona({ perche: guaio.perche })}</span>
					{#if guaio.comando}
						<code class="file">{guaio.comando}</code>
						<button type="button" class="comando" onclick={() => copiaComando(guaio!.comando!)}
							>{m.impostazioni_voce_copia_comando()}</button
						>
					{/if}
				</p>
			{/if}
		</div>
	{/snippet}
</ImpRiga>
<ImpRiga titolo={m.impostazioni_voce_annuncia()} idTitolo="annuncia-titolo">
	{#snippet spiegazione()}{m.impostazioni_voce_annuncia_nota()}{/snippet}
	{#snippet controllo()}
		<Segmenti
			etichetta={m.impostazioni_voce_annuncia()}
			scelto={preferences.verbosity}
			opzioni={CADENZA}
			onScegli={(v) => preferences.setVerbosity(v)}
		/>
	{/snippet}
</ImpRiga>

<style>
	.imp-riga__regione {
		flex-basis: 100%;
	}
	.imp-riga__regione:not(:has(*)) {
		display: none;
	}
	code {
		max-width: 100%;
		overflow-wrap: anywhere;
		user-select: all;
	}
</style>
