<script lang="ts">
	/**
	 * Un'immagine allegata a un messaggio: i byte appena allegati, o il riferimento all'archivio su disco (#308 P-03),
	 * letto solo quando la si mostra e rilasciato quando sparisce. Se il file manca lo si dice.
	 */
	import type { ImageAttachment } from '@reasonance/transport-contract';
	import type { ImmagineArchiviata } from '../chat/types';
	import { urlAllegato } from '../chat/archivio';
	import { m } from '../paraglide/messages.js';

	let { immagine, alt }: { immagine: ImageAttachment | ImmagineArchiviata; alt: string } = $props();

	let url = $state<string | undefined>();
	let manca = $state(false);

	$effect(() => {
		if (!('ref' in immagine)) {
			url = `data:${immagine.mediaType};base64,${immagine.data}`;
			return;
		}
		let vivo = true;
		let creato: string | undefined;
		urlAllegato(immagine.ref, immagine.mediaType).then(
			(u) => {
				if (vivo) url = creato = u;
				else URL.revokeObjectURL(u);
			},
			() => {
				if (vivo) manca = true;
			}
		);
		return () => {
			vivo = false;
			if (creato) URL.revokeObjectURL(creato);
		};
	});
</script>

{#if url}
	<img class="allegato__immagine" src={url} {alt} />
{:else if manca}
	<span class="manca">{m.app_immagine_manca({ alt })}</span>
{:else}
	<!-- tiene il posto della foto (stessa misura), così la riga non si sposta quando arriva -->
	<span class="allegato__immagine" role="img" aria-label={alt}></span>
{/if}
