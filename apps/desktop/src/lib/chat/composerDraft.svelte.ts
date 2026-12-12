/**
 * Bozza condivisa del Composer. L'anteprima "click-to-edit/annotate" (FR3.9a · #222) la pre-compila
 * col contesto degli elementi selezionati — testo referenziato + eventuali screenshot. Il Composer
 * la consuma (accoda il testo, allega le immagini) e la azzera. Singleton: sopravvive
 * all'apertura/chiusura della schermata Anteprima.
 */
import type { ImageAttachment } from '@reasonance/transport-contract';

class ComposerDraft {
	text = $state('');
	/** Screenshot degli elementi selezionati, da allegare come immagini (#222 slice-1b). */
	images = $state<ImageAttachment[]>([]);

	set(text: string, images: ImageAttachment[] = []): void {
		this.text = text;
		this.images = images;
	}
}

export const composerDraft = new ComposerDraft();
