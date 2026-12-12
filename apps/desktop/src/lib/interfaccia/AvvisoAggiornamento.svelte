<script lang="ts">
	/**
	 * L'aggiornamento (#331; design system, `percorso-v1.5.1`, #aggiornamento): un avviso fermo nella pila degli avvisi
	 * (`.avviso[data-fermo]`), che resta finché la persona non sceglie: «Riavvia adesso» (il primario) o «Alla
	 * chiusura»; prima «Aggiorna» o «Più tardi». Con gli aggiornamenti automatici accesi resta muto mentre scarica e parla
	 * quando la versione nuova è pronta. Un errore dice la frase breve, «Riprova» e «Vedi i dettagli» (il registro, D23).
	 * Su Windows si installa quando si chiude l'app. Qui c'è solo la logica: lo disegna `avvisi/Avvisi.svelte`.
	 */
	import { onMount, untrack } from 'svelte';
	import { avvisa, togliChiave } from '../avvisi.svelte';
	import { ui } from '../lavoro/stato.svelte';
	import { inTauri } from '../transport/cli';
	import { preferences } from '../preferences.svelte';
	import { aggiornamenti } from '../shell/aggiornamenti.svelte';
	import { m } from '../paraglide/messages.js';

	const agg = aggiornamenti(() => preferences.aggiornamentiAutomatici);

	onMount(() => {
		if (!inTauri()) return;
		agg.avvia();
		return () => agg.ferma();
	});

	// Windows: si installa alla chiusura, se una versione è pronta. Il gestore esiste solo in quel caso.
	$effect(() => {
		if (agg.fase !== 'pronto' || !agg.siApplicaAllaChiusura) return;
		let tolto = false;
		let togli: (() => void) | undefined;
		void (async () => {
			const { getCurrentWindow } = await import('@tauri-apps/api/window');
			// tolto mentre il modulo arrivava (la versione non è più pronta): niente da registrare, nemmeno per toglierlo subito
			if (tolto) return;
			const finestra = getCurrentWindow();
			const f = await finestra.onCloseRequested(async (evento) => {
				evento.preventDefault();
				await agg.applicaAllaChiusura();
				await finestra.destroy();
			});
			if (tolto) f();
			else togli = f;
		})();
		return () => {
			tolto = true;
			togli?.();
		};
	});

	const CHIAVE = 'aggiornamento';
	const piuTardi = () => ({
		nome: m.app_aggiornamento_piu_tardi(),
		fa: () => (agg.avvisoChiuso = true)
	});
	$effect(() => {
		const v = agg.novita?.versione ?? '';
		const visibile =
			!agg.avvisoChiuso &&
			agg.novita !== null &&
			(agg.fase === 'disponibile' ||
				agg.fase === 'pronto' ||
				(agg.fase === 'scarico' && agg.scaricoChiesto) ||
				(agg.fase === 'errore' && agg.erroreInScarico));
		const fase = agg.fase;
		const allaChiusura = agg.siApplicaAllaChiusura;
		const attuale = agg.novita?.attuale;
		const note = agg.novita?.note;
		// la pila si legge e si scrive qui dentro: fuori dalle dipendenze, se no l'effetto si rifà da solo
		untrack(() => mostra(visibile, fase, v, allaChiusura, attuale, note));
	});
	function mostra(
		visibile: boolean,
		fase: string,
		v: string,
		allaChiusura: boolean,
		attuale: string | undefined,
		note: string | undefined
	): void {
		if (!visibile) {
			togliChiave(CHIAVE);
			return;
		}
		if (fase === 'pronto')
			avvisa(
				m.app_aggiornamento_pronto_titolo(),
				allaChiusura
					? m.app_aggiornamento_pronto_chiusura({ versione: v })
					: m.app_aggiornamento_pronto_avvio({ versione: v }),
				{
					chiave: CHIAVE,
					fermo: true,
					primaria: true,
					azione: {
						nome: m.app_aggiornamento_riavvia(),
						fa: () => void agg.riavvia(),
						resta: true
					},
					seconda: {
						nome: m.app_aggiornamento_alla_chiusura(),
						fa: () => (agg.avvisoChiuso = true)
					}
				}
			);
		else if (fase === 'scarico')
			avvisa(m.app_aggiornamento_scarico({ versione: v }), m.app_aggiornamento_scarico_frase(), {
				chiave: CHIAVE,
				fermo: true
			});
		else if (fase === 'errore')
			avvisa(m.app_aggiornamento_errore({ versione: v }), m.app_aggiornamento_errore_frase(), {
				chiave: CHIAVE,
				fermo: true,
				errore: true,
				primaria: true,
				azione: {
					nome: m.app_aggiornamento_riprova(),
					fa: () => void agg.scarica(true),
					resta: true
				},
				seconda: {
					nome: m.app_aggiornamento_vedi_i_dettagli(),
					fa: () => {
						agg.avvisoChiuso = true;
						ui.apriRegistro(agg.erroreRegistro);
					}
				}
			});
		else
			avvisa(
				m.app_aggiornamento_disponibile({ versione: v }),
				note
					? m.app_aggiornamento_attuale_note({ attuale: attuale ?? '', note })
					: m.app_aggiornamento_attuale({ attuale: attuale ?? '' }),
				{
					chiave: CHIAVE,
					fermo: true,
					primaria: true,
					azione: {
						nome: m.app_aggiornamento_aggiorna(),
						fa: () => void agg.scarica(true),
						resta: true
					},
					seconda: piuTardi()
				}
			);
	}
	$effect(() => () => togliChiave(CHIAVE));
</script>
