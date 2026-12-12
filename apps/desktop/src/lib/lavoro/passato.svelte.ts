/**
 * «Guarda com'era» (#387): il punto della linea che la persona sta guardando, e ciò che se ne sa. Chi guarda un punto
 * (la linea, la sua scheda) lo scrive qui; chi mostra il risultato (la pagina, la cartella, la testata) lo legge. Guardare
 * non cambia niente nei file: è solo lettura, dall'archivio dei punti (`ripristino.rs`).
 *
 * La pagina di allora, se il punto ne ha una (un sito statico, con `index.html` e senza `package.json`), la serve il lato
 * Rust in sola lettura (`preview_serve_punto`), accanto alla pagina di adesso. Se il punto non ha una pagina da
 * ridisegnare, la cartella com'era resta da guardare file per file.
 */
import { annuncia } from '../annunci.svelte';
import { ora as oraDi } from '../chat/ore';
import * as comEra from '../file/comEra.svelte';
import { ui } from './stato.svelte';
import { m } from '../paraglide/messages.js';

/** Il punto che si guarda. */
export interface Guardato {
	/** La richiesta il cui punto si guarda (l'id del messaggio della persona). */
	id: string;
	/** Il punto di ripristino di prima di quella richiesta. */
	punto: string;
	/** La cartella del progetto. */
	cartella: string;
	/** L'ora della richiesta (ora del dispositivo); assente nelle chat vecchissime. */
	at: number | undefined;
}

/** La pagina di allora: in arrivo, c'è, o perché non c'è. */
/** `non-si-carica`: il punto ha una pagina ma non risponde (la cartella com'era resta da guardare); `errore`: non si è letto il punto. */
export type StatoPagina =
	'carico' | 'si' | 'vuota' | 'da-costruire' | 'nessuna' | 'non-si-carica' | 'errore';

class Passato {
	guardato = $state<Guardato | null>(null);
	/** Com'era la cartella in quel punto (l'albero e i file); `null` finché si legge. */
	albero = $state<comEra.AlberoDelPunto | null>(null);
	pagina = $state<StatoPagina>('carico');
	/** Dove il lato Rust serve la pagina di allora, se c'è. */
	url = $state('');
	/** La frase per la persona, se non si è potuto leggere il punto (il punto non c'è più, la cartella non si apre). */
	errore = $state('');
	/** La vista del risultato che c'era prima di guardare, per rimetterla quando si torna ad adesso. */
	vistaPrima = $state<string | null>(null);
	/**
	 * L'ultimo ritorno ad adesso: quale punto si guardava e se è stato detto (`silenzio` falso). Chi disegna la linea lo legge per
	 * rimettere il fuoco sul punto che si guardava quando il comando premuto non c'è più (P17, minore 12 del giudizio).
	 */
	ritorno = $state<{ id: string; silenzio: boolean; giro: number } | null>(null);
	#giro = 0;
	#ritorni = 0;

	/** Guarda com'era in un punto. Un altro punto prende il posto del primo. */
	async guarda(g: Guardato): Promise<void> {
		const giro = ++this.#giro;
		this.guardato = g;
		this.albero = null;
		this.url = '';
		this.errore = '';
		this.pagina = 'carico';
		annuncia(
			`${g.at ? m.lavoro_passato_com_era_alle({ ora: oraDi(g.at) }) : m.lavoro_passato_com_era_prima()} ${
				ui.stretta ? m.lavoro_passato_torna_alla_chat() : m.lavoro_passato_esc()
			}`
		);
		try {
			const a = await comEra.albero(g.cartella, g.punto);
			if (giro !== this.#giro) return;
			this.albero = a;
			if (comEra.sitoStatico(a)) {
				const url = await comEra.servi(g.cartella, g.punto);
				if (giro !== this.#giro) return;
				this.url = url;
				this.pagina = 'si';
			} else {
				this.pagina = comEra.senzaPagina(a);
			}
		} catch (e) {
			if (giro !== this.#giro) return;
			this.errore = typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);
			this.pagina = 'errore';
		}
	}

	/**
	 * La pagina di allora ha risposto con un errore (la cornice lo sa dalla sua navigazione, dove la sua origine lo lascia leggere):
	 * Reasonance lo dice con le sue parole e offre la cartella com'era, invece di lasciare in vista la pagina d'errore del server
	 * (revisione estetica, c P18).
	 */
	nonSiCarica(): void {
		if (!this.guardato || this.pagina !== 'si') return;
		this.pagina = 'non-si-carica';
		this.url = '';
	}

	/** Torna ad adesso. `silenzio`: si esce dal passato per un altro motivo (un invio, un ritorno): niente da dire. */
	torna({ silenzio = false }: { silenzio?: boolean } = {}): void {
		if (!this.guardato) return;
		if (!silenzio) annuncia(m.lavoro_passato_di_nuovo_adesso());
		this.ritorno = { id: this.guardato.id, silenzio, giro: ++this.#ritorni };
		this.#giro++;
		this.guardato = null;
		this.albero = null;
		this.url = '';
		this.errore = '';
		this.pagina = 'carico';
		void comEra.smettiDiServire().catch(() => {});
	}
}

export const passato = new Passato();
