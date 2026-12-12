<script lang="ts">
	/**
	 * Il pacchetto voce (design system, `.pacchetto`, `#imp-voce-scarica`): dettatura e lettura in un solo download, UN
	 * pacchetto solo (08/12/2026: Parakeet è insieme il più preciso e il più veloce, le due qualità «Base» e «Accurata» di
	 * prima non hanno più senso): il modello di dettatura della lingua dell'app (`dictationModelForLanguage`: si scarica solo
	 * quello che serve) e la voce di lettura; i nomi dei modelli restano dentro. Non ci sono schede da scegliere, né qui né nel
	 * disegno (`percorso-v1.8.16`): il peso da scaricare sta nella riga di stato («Da scaricare · N MB»). Da fermo «Scarica»;
	 * mentre scarica «Scarico la voce: X di Y MB» (il pezzo «X di Y MB» ha una larghezza sola: il testo non cambia larghezza e la
	 * riga non cambia composizione mentre i numeri crescono, RG25) con l'avanzamento (da 0 a 100, con «X di Y MB» per il lettore di schermo) e
	 * «Annulla» (#389: ferma il download e toglie il file a metà; non è un errore, e dice solo «Scaricamento annullato.» al
	 * lettore di schermo, come il disegno); installato «Pronta · N MB sul computer», «Prova la voce» (la voce naturale senza
	 * ripiegare su quella di sistema; dice l'errore esatto se non va) ed «Elimina». Com'è andata l'ultima cosa fatta («La voce
	 * naturale funziona…», «Pacchetto voce eliminato.», «La voce naturale non è disponibile.») sta in una riga visibile sotto la
	 * riga di stato (`imp-nota`, o `imp-errore`), e la dice una volta sola il lettore di schermo.
	 *
	 * Su un computer sotto la soglia della prova (`voice_system_capability`) una riga dice che la dettatura può andare lenta e
	 * che per ascoltare c'è la voce di sistema (`.pacchetto__frase`, in fondo alla riga di stato). Parla del computer, non dello
	 * scaricamento (giudizio del disegno, 09/12/2026, RG23): resta da fermo, mentre scarica e da pronto, e la toglie soltanto
	 * l'errore, che prende il suo posto; così il clic su «Scarica» cambia la riga di stato e non sposta ciò che sta sotto. Il
	 * pacchetto si scarica lo stesso (la dettatura non ha altra via).
	 *
	 * Lo scaricamento sta fuori da qui (`pacchettoVoceStato.svelte.ts`): chiudendo le Impostazioni o cambiando sezione
	 * continua, e chi torna ritrova l'avanzamento e «Annulla». Il fuoco segue il comando che prende il posto di quello premuto
	 * (Scarica → Annulla → Scarica, «Riprova» se non è riuscito, o Prova la voce a download finito), se ce l'aveva.
	 *
	 * Lo scaricamento che non riesce (`percorso-v1.8.11`, d12; `#imp-voce-non-scarica`) sta nella riga di stato come nel disegno:
	 * la frase breve su una riga sua, «Riprova» (primo) e «Vedi i dettagli» (discreto); il perché vero (il codice del server)
	 * è nel Registro, e «Vedi i dettagli» apre quella riga (D23). La frase la dice una volta sola l'annunciatore (anche a
	 * Impostazioni chiuse): qui non è una regione viva, o la si sentirebbe due volte.
	 */
	import { onMount, tick, untrack } from 'svelte';
	import { inTauri } from '../../transport/cli';
	import { registraErrore } from '../../registro.svelte';
	import { ui } from '../../lavoro/stato.svelte';
	import { testNeuralVoice } from '../../chat/tts';
	import type { VoiceModelInfo } from '../../chat/dictation';
	import { packageState, installedVoiceModels } from '../../chat/voicePackages';
	import { m } from '../../paraglide/messages.js';
	import { SEGNO, dividi } from '../Frase.svelte';
	import { getLocale } from '../../paraglide/runtime.js';
	import {
		annullaLoScaricamento,
		scaricaIlPacchetto,
		scaricoVoce
	} from '../../chat/pacchettoVoceStato.svelte';

	let modelli = $state<VoiceModelInfo[]>([]);
	/** Il computer è sotto la soglia della prova (core, memoria, SIMD) per il modello di dettatura della lingua. */
	let debole = $state(false);
	/** Finito lo scaricamento, finché non si è riletto l'elenco dei modelli: niente lampo di «Scarica» fra «Annulla» e «Pronta». */
	let rileggendo = $state(false);
	const occupato = $derived(scaricoVoce.occupato || rileggendo);
	const avanzamento = $derived(scaricoVoce.avanzamento);
	const daScaricare = $derived(scaricoVoce.daScaricare);
	let stato = $state('');
	let esito = $state<'ok' | 'errore' | ''>('');
	let bottoneScarica = $state<HTMLButtonElement>();
	let bottoneAnnulla = $state<HTMLButtonElement>();
	let bottoneProva = $state<HTMLButtonElement>();
	let bottoneRiprova = $state<HTMLButtonElement>();
	/** Lo scaricamento non è riuscito: la riga di stato dice la frase breve, con «Riprova» e «Vedi i dettagli» (d12). */
	let erroreScarico = $state<{ registro: number | null } | null>(null);
	/** Il fuoco era su «Annulla» quando lo scaricamento è finito: al prossimo disegno va a ciò che lo sostituisce. */
	let fuocoDaRimettere: 'scarica' | 'prova' | 'riprova' | undefined;
	/** Quanti scaricamenti erano finiti quando questo pannello è nato: ciò che finisce dopo si dice, ciò che c'era no. */
	const finitiAllaNascita = scaricoVoce.finiti;

	const desktop = inTauri();
	const pacchetto = $derived(packageState(modelli));
	/** Lo scaricamento non è riuscito e il pacchetto non c'è: la riga di stato dice l'errore, e prende il posto della riga del limite. */
	const inErrore = $derived(!occupato && !!erroreScarico && !pacchetto.installed);
	const mb = (byte: number) => Math.round(byte / 1_048_576);
	const mbFatti = $derived(Math.round((mb(daScaricare) * avanzamento) / 100));
	/**
	 * «Scarico la voce: {fatti} di {totale} MB» con il pezzo che cambia, «{fatti} di {totale} MB», in una larghezza sola (`.pacchetto__quanto`,
	 * `percorso-v1.8.16`, RG25): le cifre di DM Sans sono proporzionali, e se il testo cambiava larghezza a ogni numero la barra andava a capo e
	 * tornava mentre si scaricava. Nella stessa cella del pezzo visibile sta un fantasma con le stesse parole e tanti «0» quante le cifre del
	 * totale (la cifra più larga): invisibile e nascosto ai lettori di schermo (`aria-hidden`). Lo spazio che manca quando il numero ha meno cifre
	 * resta dopo «MB», prima della barra, non fra «Scarico la voce:» e il numero. L'ordine delle parole lo decide la frase: `dividi` la spezza
	 * dove la lingua mette il numero, e il pezzo è il numero con ciò che la frase dice dopo.
	 */
	const scarico = $derived(
		dividi(m.impostazioni_pacchetto_scarico({ fatti: SEGNO, totale: mb(daScaricare) }))
	);
	const zeri = $derived('0'.repeat(String(mb(daScaricare)).length));

	async function aggiorna() {
		const { invoke } = await import('@tauri-apps/api/core');
		modelli = (await invoke<VoiceModelInfo[] | null>('voice_model_list')) ?? [];
		// la prova del computer vale per il modello della lingua dell'app (Qwen3 chiede più memoria di Parakeet)
		const cap = await invoke<{ recommended_base: string } | null>('voice_system_capability', {
			language: getLocale()
		});
		debole = cap != null && cap.recommended_base !== 'base';
	}
	onMount(() => {
		if (desktop)
			void aggiorna().catch(() => {
				stato = m.impostazioni_pacchetto_non_leggo();
				esito = 'errore';
			});
	});

	// Appena prima che un scaricamento finisca nel disegno: dov'era il fuoco? (Dopo, «Annulla» non c'è più.)
	$effect.pre(() => {
		void scaricoVoce.finiti;
		untrack(() => {
			if (document.activeElement !== bottoneAnnulla) return;
			const esitoFinale = scaricoVoce.risultato?.esito;
			fuocoDaRimettere =
				esitoFinale === 'ok' ? 'prova' : esitoFinale === 'errore' ? 'riprova' : 'scarica';
		});
	});
	// Uno scaricamento è finito (con questo pannello aperto o prima che si aprisse): l'elenco dei modelli si rilegge, e si dice
	// com'è andata. Un errore avvenuto a Impostazioni chiuse si vede tornando (una volta); il resto solo se è finito mentre c'ero.
	$effect(() => {
		const finiti = scaricoVoce.finiti;
		untrack(() => {
			const r = scaricoVoce.risultato;
			if (!r) return;
			const fresco = finiti !== finitiAllaNascita;
			if (r.esito === 'errore') {
				// un errore avvenuto mentre le Impostazioni erano chiuse si legge tornando, una volta sola
				if (fresco || !r.visto) {
					erroreScarico = { registro: r.registro ?? null };
					stato = '';
					esito = '';
				}
			} else if (fresco) {
				stato = r.testo;
				esito = r.esito === 'ok' ? 'ok' : '';
			}
			r.visto = true;
			if (!desktop || !fresco) return;
			rileggendo = true;
			void aggiorna()
				.catch(() => {
					stato = m.impostazioni_pacchetto_non_leggo();
					esito = 'errore';
				})
				.finally(async () => {
					rileggendo = false;
					const dove = fuocoDaRimettere;
					fuocoDaRimettere = undefined;
					if (!dove) return;
					await tick();
					if (dove === 'riprova')
						// senza `preventScroll`: «Riprova» e la frase restano in vista anche se la riga era in fondo alla finestra
						bottoneRiprova?.focus();
					else (dove === 'scarica' ? bottoneScarica : bottoneProva)?.focus({ preventScroll: true });
				});
		});
	});

	async function scarica() {
		if (occupato || pacchetto.missing.length === 0) return;
		// la tastiera preme «Scarica» (o «Riprova»): il fuoco passa ad «Annulla», che prende il suo posto (col mouse non si sposta niente)
		const daTastiera =
			document.activeElement === bottoneScarica || document.activeElement === bottoneRiprova;
		esito = '';
		erroreScarico = null;
		stato = m.impostazioni_pacchetto_scarico_inizio();
		// un avanzamento solo: ogni modello pesa per la sua taglia
		const taglie = Object.fromEntries(modelli.map((x) => [x.id, x.size]));
		const fatto = scaricaIlPacchetto(pacchetto.missing, taglie, pacchetto.missingSize);
		if (daTastiera) {
			await tick();
			bottoneAnnulla?.focus({ preventScroll: true });
		}
		await fatto;
	}

	/** «Annulla»: ferma lo scaricamento; chi scaricava finisce «annullato» e il disegno torna a «Scarica». */
	async function annulla() {
		try {
			await annullaLoScaricamento();
		} catch (e) {
			// il lato Rust non ha risposto: lo scaricamento continua, e si dice
			registraErrore(
				m.registro_area_voce(),
				m.impostazioni_pacchetto_non_fermato_registro(),
				e instanceof Error ? e.message : String(e)
			);
			stato = m.impostazioni_pacchetto_non_fermato_breve();
			esito = 'errore';
		}
	}

	/** «Vedi i dettagli»: le Impostazioni sul Registro, con la riga dell'errore aperta (il codice del server sta lì, D23). */
	const vediIDettagli = () => ui.apriRegistro(erroreScarico?.registro ?? null);

	async function prova() {
		esito = '';
		stato = m.impostazioni_pacchetto_provo();
		const r = await testNeuralVoice();
		stato = r.ok
			? m.impostazioni_pacchetto_funziona()
			: m.impostazioni_pacchetto_voce_non_disponibile();
		if (!r.ok)
			registraErrore(
				m.registro_area_voce(),
				m.impostazioni_pacchetto_non_disponibile_registro(),
				r.error ?? ''
			);
		esito = r.ok ? 'ok' : 'errore';
	}

	async function elimina() {
		if (occupato) return;
		esito = '';
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			for (const id of installedVoiceModels(modelli)) await invoke('voice_model_delete', { id });
			stato = m.impostazioni_pacchetto_eliminato();
			await aggiorna();
		} catch (e) {
			registraErrore(
				m.registro_area_voce(),
				m.impostazioni_pacchetto_elimina_registro(),
				e instanceof Error ? e.message : String(e)
			);
			stato = m.impostazioni_pacchetto_non_eliminata();
			esito = 'errore';
		}
	}
</script>

{#if !desktop}
	<p class="imp-nota">{m.impostazioni_pacchetto_solo_desktop()}</p>
{:else}
	<div class="pacchetto">
		<div class="pacchetto__stato">
			{#if occupato}
				<span
					>{scarico[0]}<span class="pacchetto__quanto"
						><span>{mbFatti}{scarico[1]}</span><span aria-hidden="true">{zeri}{scarico[1]}</span
						></span
					></span
				>
				<span
					class="avanzamento"
					role="progressbar"
					aria-label={m.impostazioni_pacchetto_scaricamento()}
					aria-valuemin="0"
					aria-valuemax="100"
					aria-valuenow={avanzamento}
					aria-valuetext={m.impostazioni_pacchetto_mb_di({
						fatti: mbFatti,
						totale: mb(daScaricare)
					})}><span style:--fatto="{avanzamento}%"></span></span
				>
				<button
					type="button"
					class="comando comando--discreto"
					aria-label={m.impostazioni_pacchetto_annulla_aria()}
					bind:this={bottoneAnnulla}
					onclick={annulla}>{m.impostazioni_pacchetto_annulla()}</button
				>
			{:else if erroreScarico && !pacchetto.installed}
				<p class="pacchetto__frase">{m.impostazioni_pacchetto_non_scaricata()}</p>
				<button type="button" class="comando" bind:this={bottoneRiprova} onclick={scarica}
					>{m.impostazioni_pacchetto_riprova()}</button
				>
				<button type="button" class="comando comando--discreto" onclick={vediIDettagli}
					>{m.impostazioni_pacchetto_vedi_i_dettagli()}</button
				>
			{:else if pacchetto.installed}
				<span>{m.impostazioni_pacchetto_pronta({ mb: mb(pacchetto.totalSize) })}</span>
				<button type="button" class="comando" bind:this={bottoneProva} onclick={prova}
					>{m.impostazioni_pacchetto_prova()}</button
				>
				<button
					type="button"
					class="comando comando--discreto comando--pericolo-testo"
					aria-label={m.impostazioni_pacchetto_elimina_aria()}
					onclick={elimina}>{m.impostazioni_pacchetto_elimina()}</button
				>
			{:else}
				{#if pacchetto.missingSize > 0}
					<span>{m.impostazioni_pacchetto_da_scaricare({ mb: mb(pacchetto.missingSize) })}</span>
				{/if}
				<button
					type="button"
					class="comando comando--primario"
					aria-label={m.impostazioni_pacchetto_scarica_aria({ mb: mb(pacchetto.missingSize) })}
					aria-describedby={debole ? 'pacchetto-debole' : undefined}
					disabled={pacchetto.missing.length === 0}
					bind:this={bottoneScarica}
					onclick={scarica}>{m.impostazioni_pacchetto_scarica()}</button
				>
			{/if}
			<!-- la riga del computer al limite parla del computer, non dello scaricamento: resta da fermo, in corso e da pronto
			     (in fondo alla riga di stato), e la toglie soltanto l'errore, che prende il suo posto (RG23: il clic su «Scarica»
			     cambia la riga di stato e non sposta ciò che sta sotto) -->
			{#if debole && !inErrore}
				<p class="pacchetto__frase" id="pacchetto-debole">
					{m.impostazioni_pacchetto_computer_al_limite()}
				</p>
			{/if}
		</div>
		<p class="solo-lettore" role="status">{stato}</p>
		{#if stato && (!occupato || esito === 'errore')}
			<p class={esito === 'errore' ? 'imp-errore' : 'imp-nota'} aria-hidden="true">{stato}</p>
		{/if}
	</div>
{/if}
