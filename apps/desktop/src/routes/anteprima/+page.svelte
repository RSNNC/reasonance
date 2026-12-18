<script lang="ts">
	/**
	 * La finestra staccata della pagina (luogo 18, D5): una pagina dell'app con la pagina del risultato dentro. Il ponte
	 * nel sito ha di nuovo un `parent` che lo ascolta, quindi «Indica una parte» funziona come nel risultato. Ha due soli
	 * poteri verso l'app (la sua capability concede `event:emit` e `event:listen`): mandare le parti indicate al campo
	 * della chat e sentire quali restano lì, e dire alla principale di riportare la pagina (#428). Niente ponte dei comandi
	 * del browser, niente foto: restano alla finestra principale.
	 */
	import { onMount } from 'svelte';
	import {
		createPreviewStore,
		PREVIEW_PART_EVENT,
		PREVIEW_PARTS_SYNC_EVENT,
		PREVIEW_RIPORTA_EVENT,
		type PreviewPartPayload,
		type PreviewPartsSyncPayload
	} from '#lib/preview/index.js';
	import PaginaStaccata from '#lib/interfaccia/risultato/PaginaStaccata.svelte';
	import { m } from '#lib/paraglide/messages.js';

	const store = createPreviewStore();
	let errore = $state('');
	let nome = $state('');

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

		// il campo della chat dice quali parti restano e quali sono state mandate (la cornice)
		let stop: (() => void) | undefined;
		let vivo = true;
		void import('@tauri-apps/api/event')
			.then(({ listen }) =>
				listen<PreviewPartsSyncPayload>(PREVIEW_PARTS_SYNC_EVENT, (e) => {
					const { selettori, segnati } = e.payload;
					store.selected = store.selected.filter((s) => selettori.includes(s.selector));
					store.segnati = segnati;
				})
			)
			.then((un) => {
				if (vivo) stop = un;
				else un();
			})
			.catch(() => {
				/* fuori da Tauri non c'è nessuno da ascoltare */
			});
		return () => {
			vivo = false;
			stop?.();
		};
	});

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
			{store}
			{nome}
			onParte={(p, s) => void parte(p, s)}
			onRiporta={() => void riporta()}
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
