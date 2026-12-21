<script lang="ts">
	/**
	 * Gli avvisi dell'archivio delle chat (#308 P-03; funzioni-esistenti.md F-AA-01..03; design system `percorso-v1.5.1`,
	 * #archivio-avviso). Non sono avvisi che passano: il salvataggio fallito è un **avviso fermo** con il filetto
	 * dell'errore (`.avviso[data-fermo][data-errore]`, `role="alert"`), che resta finché un salvataggio non riesce e non si
	 * chiude a mano (chiudendo l'app si perderebbe il lavoro); il motivo vero va nel registro e «Vedi i dettagli» lo apre
	 * (D23). L'avviso d'avvio resta finché la persona non lo chiude. Qui c'è solo la logica: li disegna
	 * `avvisi/Avvisi.svelte`, nella pila con gli altri.
	 */
	import { untrack } from 'svelte';
	import { avvisa, avvisi, togliChiave } from '../avvisi.svelte';
	import { annuncia } from '../annunci.svelte';
	import { ui } from '../lavoro/stato.svelte';
	import { registra, registraErrore } from '../registro.svelte';
	import { m } from '../paraglide/messages.js';

	let {
		errore = null,
		avviso,
		onChiudiAvviso
	}: {
		/** Il motivo del salvataggio fallito; `null` quando l'ultimo salvataggio è riuscito. */
		errore?: string | null;
		/** Che cosa è successo all'archivio all'avvio. */
		avviso?: string | undefined;
		onChiudiAvviso?: () => void;
	} = $props();

	let riga: number | null = null;
	let detto: string | null = null;
	/** La persona ha chiuso l'avviso con la ×: non torna fino al prossimo avvio (#436, punto 3). Il motivo vero resta nel registro. */
	let chiuso = false;
	$effect(() => {
		const e = errore;
		untrack(() => {
			if (e && e !== detto) {
				detto = e;
				riga = registraErrore(m.app_archivio_area(), m.app_archivio_errore_registro(), e);
				if (!chiuso)
					avvisa(m.app_archivio_errore_titolo(), m.app_archivio_errore_frase(), {
						chiave: 'archivio-errore',
						fermo: true,
						errore: true,
						// la ×, e nella forma stretta il titolo e il comando: la frase resta per il lettore di schermo (#436, punto 3 e B2)
						chiudibile: true,
						corto: true,
						alChiudere: () => (chiuso = true),
						azione: {
							nome: m.app_archivio_vedi_i_dettagli(),
							resta: true,
							fa: () => ui.apriRegistro(riga)
						}
					});
			} else if (!e && detto) {
				detto = null;
				togliChiave('archivio-errore');
				registra(m.app_archivio_area(), m.app_archivio_di_nuovo());
				annuncia(m.app_archivio_di_nuovo());
			}
		});
	});

	let avvio: string | undefined;
	$effect(() => {
		const a = avviso;
		untrack(() => {
			if (a && a !== avvio) {
				avvio = a;
				registra(m.app_archivio_area(), a);
				avvisa(m.app_archivio_avvio_titolo(), a, {
					chiave: 'archivio-avvio',
					dura: Infinity
				});
			} else if (!a && avvio) {
				avvio = undefined;
				togliChiave('archivio-avvio');
			}
		});
	});
	// chiuso dalla persona (la ×, Esc): l'avviso d'avvio non torna
	$effect(() => {
		const c = avvisi.some((x) => x.chiave === 'archivio-avvio');
		if (!c && untrack(() => avvio)) untrack(() => onChiudiAvviso?.());
	});
	$effect(() => () => {
		togliChiave('archivio-errore');
		togliChiave('archivio-avvio');
	});
</script>
