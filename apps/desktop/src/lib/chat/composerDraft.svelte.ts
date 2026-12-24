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
	/** Il fuoco resta dov'è: l'avviso dice che cosa è successo, ma non porta la persona nel campo (#396: il limite d'uso, dove il fuoco è sulla scheda). */
	senzaFuoco = $state(false);
	/**
	 * I messaggi in attesa che tornano (#396, quarto giro): quanti sono in questo ritorno, di che gruppo (il motivo: «Ferma», un errore…) e come si dice quanti sono in tutto. Il campo li
	 * accoda dopo quelli dello stesso gruppo che sono tornati un momento fa e sono ancora in testa al suo testo, e dice il totale.
	 */
	n = $state(0);
	gruppo = $state('');
	avvisoDi = $state.raw<((n: number) => string) | undefined>(undefined);

	set(
		text: string,
		images: ImageAttachment[] = [],
		documenti: DocAttachment[] = [],
		opzioni: {
			prima?: boolean;
			avviso?: string;
			senzaFuoco?: boolean;
			n?: number;
			gruppo?: string;
			avvisoDi?: (n: number) => string;
		} = {}
	): void {
		// il campo non ha ancora preso un ritorno di un momento fa: i due si uniscono, nessuno cancella l'altro (due `set` nello stesso istante). Dello stesso gruppo («Ferma»…) il nuovo va
		// dopo, nell'ordine in cui erano stati scritti; di un altro gruppo va prima, come ogni ritorno
		const pendente = !!(this.text || this.images.length || this.documenti.length);
		if (pendente && opzioni.prima && this.prima) {
			const stesso = !!opzioni.gruppo && this.gruppo === opzioni.gruppo;
			this.text = (stesso ? [this.text, text] : [text, this.text]).filter(Boolean).join('\n\n');
			this.images = [...this.images, ...images];
			this.documenti = [...this.documenti, ...documenti];
			// di gruppi diversi la frase dice il totale con le parole dell'ultimo (il Campo non li accoda a quelli di prima: sono già insieme)
			this.n = this.n + (opzioni.n ?? 0);
			this.gruppo = stesso ? this.gruppo : '';
			this.avvisoDi = opzioni.avvisoDi;
			if (!stesso && opzioni.avvisoDi && opzioni.avviso)
				opzioni = { ...opzioni, avviso: opzioni.avvisoDi(this.n) };
		} else {
			this.text = text;
			this.images = images;
			this.documenti = documenti;
			this.n = opzioni.n ?? 0;
			this.gruppo = opzioni.gruppo ?? '';
			this.avvisoDi = opzioni.avvisoDi;
		}
		this.prima = opzioni.prima ?? false;
		this.avviso = opzioni.avviso ?? '';
		this.soloAvviso = false;
		this.senzaFuoco = opzioni.senzaFuoco ?? false;
	}

	/** Solo una frase sotto il campo, per qualche secondo (#396): niente da rimettere nel campo. */
	avvisa(avviso: string): void {
		this.text = '';
		this.images = [];
		this.documenti = [];
		this.prima = false;
		this.avviso = avviso;
		this.soloAvviso = true;
		this.senzaFuoco = true;
	}
}

export const composerDraft = new ComposerDraft();
