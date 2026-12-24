/**
 * Bozza condivisa del Composer. L'anteprima "click-to-edit/annotate" (FR3.9a · #222) la pre-compila
 * col contesto degli elementi selezionati — testo referenziato + eventuali screenshot. Il Composer
 * la consuma (accoda il testo, allega le immagini) e la azzera. Singleton: sopravvive
 * all'apertura/chiusura della schermata Anteprima.
 */
import type { ImageAttachment } from '@reasonance/transport-contract';
import type { DocAttachment } from './attachments';

class ComposerDraft {
	text = $state('');
	/** Screenshot degli elementi selezionati, da allegare come immagini (#222 slice-1b). */
	images = $state<ImageAttachment[]>([]);
	/** I documenti allegati di una richiesta che non è partita (#345): tornano nel campo con il testo e le immagini. */
	documenti = $state<DocAttachment[]>([]);
	/**
	 * Il testo torna **prima** di ciò che c'è già scritto, non dopo (#396: i messaggi in attesa che tornano nel campo, con «Ritira» o «Ferma»: la
	 * persona ha forse cominciato a scrivere altro). Di serie si accoda, come l'anteprima.
	 */
	prima = $state(false);
	/** Perché il testo è tornato nel campo, in una frase («Hai fermato Claude. I 2 messaggi in attesa sono tornati nel campo.»): il campo la dice sotto, finché la persona non scrive o manda (#396). */
	avviso = $state('');
	/** L'avviso è solo l'avviso, senza testo da rimettere (#396: «{nome} ha già letto il tuo messaggio.»): sta sotto il campo qualche secondo, poi se ne va da sé. */
	soloAvviso = $state(false);
	/** L'avviso solo-avviso non se ne va da sé: sta finché la persona non scrive o manda (i messaggi in attesa tornati nella bozza). */
	restaAvviso = $state(false);
	/** Il fuoco resta dov'è: l'avviso dice che cosa è successo, ma non porta la persona nel campo (#396: il limite d'uso, dove il fuoco è sulla scheda). */
	senzaFuoco = $state(false);

	set(
		text: string,
		images: ImageAttachment[] = [],
		documenti: DocAttachment[] = [],
		opzioni: { prima?: boolean; avviso?: string; senzaFuoco?: boolean } = {}
	): void {
		this.text = text;
		this.images = images;
		this.documenti = documenti;
		this.prima = opzioni.prima ?? false;
		this.avviso = opzioni.avviso ?? '';
		this.soloAvviso = false;
		this.restaAvviso = false;
		this.senzaFuoco = opzioni.senzaFuoco ?? false;
	}

	/** Solo una frase sotto il campo (#396): niente da rimettere nel campo. Per qualche secondo, o (`resta`) finché la persona non scrive o manda. */
	avvisa(avviso: string, { resta = false }: { resta?: boolean } = {}): void {
		this.text = '';
		this.images = [];
		this.documenti = [];
		this.prima = false;
		this.avviso = avviso;
		this.soloAvviso = true;
		this.restaAvviso = resta;
		this.senzaFuoco = true;
	}
}

export const composerDraft = new ComposerDraft();
