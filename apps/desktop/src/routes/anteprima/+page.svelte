<script lang="ts">
	/**
	 * La finestra staccata della pagina (luogo 18, D5): una pagina dell'app con la pagina del risultato dentro. Il ponte
	 * nel sito ha di nuovo un `parent` che lo ascolta, quindi «Indica una parte» funziona come nel risultato. Ha due soli
	 * poteri verso l'app (la sua capability concede `event:emit` e `event:listen`): mandare le parti indicate al campo
	 * della chat e sentire quali restano lì, e dire alla principale di riportare la pagina (#428). Niente ponte dei comandi
	 * del browser, niente foto: restano alla finestra principale.
	 *
	 * Parla con la principale anche per ciò che non può sapere da sé (giudizio dell'app, B1, M3, M8): riceve se il sito è acceso o spento
	 * (spento, mostra la pagina spenta, come nel disegno) e quando riparte, e «Ricarica la pagina» del menu «…»; dice quale pagina del
	 * sito sta mostrando, perché riportandola nel risultato torni quella, e i tre gesti della pagina spenta. Appena i suoi ascolti sono
	 * attivi dice «ci sono» (`PREVIEW_PRONTA_EVENT`): la principale risponde con lo stato.
	 */
	import { onMount } from 'svelte';
	import {
		createPreviewStore,
		PREVIEW_AZIONE_EVENT,
		PREVIEW_DOVE_EVENT,
		PREVIEW_PART_EVENT,
		PREVIEW_PARTS_SYNC_EVENT,
		PREVIEW_PRONTA_EVENT,
		PREVIEW_RICARICA_EVENT,
		PREVIEW_RIPORTA_EVENT,
		PREVIEW_STATO_EVENT,
		type PreviewAzionePayload,
		type PreviewDovePayload,
		type PreviewPartPayload,
		type PreviewPartsSyncPayload,
		type PreviewStatoPayload
	} from '#lib/preview/index.js';
	import PaginaStaccata from '#lib/interfaccia/risultato/PaginaStaccata.svelte';
	import { m } from '#lib/paraglide/messages.js';

	const store = createPreviewStore();
	let errore = $state('');
	let nome = $state('');
	let finestra = $state<ReturnType<typeof PaginaStaccata>>();

	// ciò che la finestra principale dice del sito (`PREVIEW_STATO_EVENT`): serve alla pagina spenta
	let nomeAi = $state<string | undefined>(undefined);
	let lavora = $state(false);
	let cartella = $state('');
	let comando = $state('');
	let occupato = $state(false);
	let erroreAvvio = $state('');
	const devSuggestion = $derived(
		comando ? { manager: '', script: '', commandLine: comando } : null
	);
	/** Il sito come lo si è visto l'ultima volta (il primo stato non cambia la pagina che la finestra ha già aperta). */
	let conosciuto = false;
	let giroVisto = 0;

	/**
	 * Lo stato del sito dalla finestra principale. La finestra non segue ogni cambio di sorgente: la pagina che mostra è la sua (l'ha
	 * aperta la persona, magari seguendo un link), e un'altra chat o un altro indirizzo della principale non la cambiano. Segue solo
	 * quando il sito si **spegne** (mostra la pagina spenta), quando **torna** (carica il sito nuovo) e quando **riparte** (#286: il
	 * `giro` cresce, e si ricarica).
	 */
	function applica(p: PreviewStatoPayload): void {
		nomeAi = p.nomeAi || undefined;
		lavora = p.lavora;
		cartella = p.cartella;
		comando = p.comando;
		occupato = p.occupato;
		erroreAvvio = p.errore;
		const s = p.sorgente;
		if (!conosciuto) {
			conosciuto = true;
			giroVisto = p.giro;
			if (!s) store.setSource(null);
			return;
		}
		if (!s) {
			if (store.source) store.setSource(null);
			return;
		}
		const sorgente = { kind: 'url' as const, value: s.value, label: s.label };
		if (!store.source) {
			giroVisto = p.giro;
			store.setSource(sorgente);
		} else if (p.giro !== giroVisto) {
			giroVisto = p.giro;
			store.riaggancia(sorgente);
		}
	}

	onMount(() => {
		const q = new URLSearchParams(window.location.search);
		const src = q.get('src');
		nome = q.get('nome') ?? '';
		if (nome) document.title = m.preview_staccata_titolo_con_nome({ nome });
		if (!src) {
			errore = m.preview_staccata_nessun_indirizzo();
			return;
		}
		store.setSource({ kind: 'url', value: src, label: src });

		// gli ascolti: il campo della chat dice quali parti restano e quali sono state mandate (la cornice); la principale dice lo stato del
		// sito e «Ricarica la pagina». Fuori da Tauri non c'è nessuno da ascoltare.
		const stop: (() => void)[] = [];
		let vivo = true;
		void import('@tauri-apps/api/event')
			.then(async ({ listen, emit }) => {
				const ascolti = await Promise.all([
					listen<PreviewPartsSyncPayload>(PREVIEW_PARTS_SYNC_EVENT, (e) => {
						const { selettori, segnati } = e.payload;
						store.selected = store.selected.filter((s) => selettori.includes(s.selector));
						store.segnati = segnati;
					}),
					listen<PreviewStatoPayload>(PREVIEW_STATO_EVENT, (e) => applica(e.payload)),
					listen(PREVIEW_RICARICA_EVENT, () => finestra?.ricarica())
				]);
				if (vivo) stop.push(...ascolti);
				else for (const un of ascolti) un();
				// gli ascolti sono attivi: la principale può dire lo stato
				if (vivo) await emit(PREVIEW_PRONTA_EVENT);
			})
			.catch(() => {
				/* fuori da Tauri non c'è nessuno da ascoltare */
			});
		return () => {
			vivo = false;
			for (const un of stop) un();
		};
	});

	// la pagina che la finestra mostra: la persona può seguire un link nel sito, e riportandola nel risultato deve tornare quella (M8). La
	// prima non si dice (la principale la sa: l'ha aperta lei)
	let dettaPagina = '';
	$effect(() => {
		const url = store.indirizzo;
		if (!url) return;
		if (!dettaPagina) {
			dettaPagina = url;
			return;
		}
		if (url === dettaPagina) return;
		dettaPagina = url;
		void import('@tauri-apps/api/event')
			.then(({ emit }) => emit(PREVIEW_DOVE_EVENT, { url } satisfies PreviewDovePayload))
			.catch(() => {
				/* fuori da Tauri non c'è nessuno a cui dirlo */
			});
	});

	/** Un gesto della pagina spenta: è della finestra principale, che ha il server e la cartella. */
	function gesto(azione: PreviewAzionePayload): void {
		void import('@tauri-apps/api/event')
			.then(({ emit }) => emit(PREVIEW_AZIONE_EVENT, azione))
			.catch(() => {
				/* fuori da Tauri non c'è nessuno a cui dirlo */
			});
	}

	/**
	 * «Riportala nel risultato» (il comando, Esc, Ctrl W): lo si dice alla finestra principale, che chiude questa e riporta la pagina
	 * (questa finestra non ha altro potere che i suoi eventi). Se la principale non risponde, la finestra si chiude da sé: non deve
	 * restare mai senza una via d'uscita.
	 */
	let riportando = false;
	async function riporta() {
		if (riportando) return;
		riportando = true;
		try {
			const { emit } = await import('@tauri-apps/api/event');
			await emit(PREVIEW_RIPORTA_EVENT);
			setTimeout(() => {
				void import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
					getCurrentWindow().close()
				);
			}, 1500);
		} catch {
			/* fuori da Tauri (le prove nel browser) non c'è nessuno a cui dirlo */
			riportando = false;
		}
	}

	async function parte(element: PreviewPartPayload['element'], selected: boolean) {
		const { emit } = await import('@tauri-apps/api/event');
		await emit(PREVIEW_PART_EVENT, { element, selected } satisfies PreviewPartPayload);
	}
</script>

<svelte:head><title>{m.preview_staccata_titolo()}</title></svelte:head>

{#if errore}
	<main class="staccata-errore"><p class="errore" role="alert">{errore}</p></main>
{:else}
	<div class="staccata-finestra">
		<PaginaStaccata
			bind:this={finestra}
			{store}
			{nome}
			onParte={(p, s) => void parte(p, s)}
			onRiporta={() => void riporta()}
			{nomeAi}
			{lavora}
			{cartella}
			{devSuggestion}
			devBusy={occupato}
			devError={erroreAvvio}
			onStartDev={(c) => gesto({ tipo: 'avvia', comando: c })}
			onOpenFolder={cartella ? () => gesto({ tipo: 'cartella' }) : undefined}
			onOpenUrl={(url) => gesto({ tipo: 'indirizzo', url })}
		/>
	</div>
{/if}

<style>
	.staccata-finestra {
		height: 100vh;
	}
	.staccata-errore {
		padding: var(--s-8);
	}
</style>
