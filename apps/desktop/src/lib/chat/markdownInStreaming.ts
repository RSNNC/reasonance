/**
 * Markdown della risposta IN STREAMING, senza ricalcolare da capo a ogni parola (#308 P-02).
 *
 * Prima `Block.svelte` rifaceva `renderMarkdown(tutto il testo)` a ogni token e lo rimetteva intero
 * nel DOM: costo quadratico. Misurato su una risposta da 30 KB: 163 s di CPU in WebKit (82 in
 * Chromium), con l'ultimo token che bloccava l'interfaccia per 149 ms.
 *
 * Qui il testo si divide in blocchi di primo livello: quelli **chiusi** si rendono una volta sola e
 * non si toccano più (nemmeno nel DOM: ognuno è un suo `{@html}`), e a ogni token si ricalcola solo
 * la **coda** ancora aperta. È lo schema dei renderer di Claude.ai (24/08/2026: «only touch what's
 * still changing») e della versione Svelte di Streamdown («seals every block except the last»).
 * Il renderer resta micromark, che neutralizza l'HTML da solo: le librerie pronte usano marked,
 * che non lo fa.
 *
 * Il patto: il risultato a pezzi è lo STESSO HTML del calcolo in un colpo solo (a meno degli a capo
 * fra un blocco e l'altro, che il DOM non mostra). Per questo un confine si accetta solo dove è
 * sicuro, e nei casi in cui non si può esserne sicuri si torna al calcolo intero.
 */
import { renderMarkdown } from './markdown';

export interface BloccoReso {
	readonly id: number;
	readonly html: string;
}

export interface MarkdownReso {
	/** Blocchi chiusi: non cambiano più. */
	readonly blocchi: readonly BloccoReso[];
	/** La coda ancora aperta, ricalcolata a ogni aggiornamento. */
	readonly coda: string;
}

interface Recinto {
	readonly carattere: string;
	readonly lunghezza: number;
	readonly rientro: number;
}

const APERTURA_RECINTO = /^(\s*)(`{3,}|~{3,})(.*)$/;
const CHIUSURA_RECINTO = /^(\s*)(`{3,}|~{3,})\s*$/;
/** Inizio di riga che continua un elenco o una citazione: un confine prima di lui non è sicuro
 *  (due voci separate da una riga vuota sono UN elenco «largo», non due elenchi). */
const CONTINUA_ELENCO = /^(?:[-*+]|\d{1,9}[.)])(?:\s|$)|^>/;
/** Blocchi HTML che possono contenere righe vuote (tipi 1-5 di CommonMark): dopo uno di loro non
 *  si spezza più. micromark li neutralizza, ma la loro estensione resta quella. */
const HTML_CON_RIGHE_VUOTE =
	/^ {0,3}(?:<(?:script|pre|style|textarea)(?:\s|>|$)|<!--|<\?|<![A-Za-z]|<!\[CDATA\[)/i;
/** Definizioni di link e note a piè di pagina: legano un blocco a un altro (anche successivo). Se
 *  compaiono, niente pezzi: si calcola tutto insieme, come prima. */
const LEGA_FRA_BLOCCHI = /^ {0,3}\[[^\]\n]+\]:|\[\^/m;

function apre(riga: string): Recinto | null {
	const m = APERTURA_RECINTO.exec(riga);
	if (!m) return null;
	const segni = m[2]!;
	// Nei recinti con i backtick la riga d'apertura non può contenerne altri.
	if (segni[0] === '`' && m[3]!.includes('`')) return null;
	return { carattere: segni[0]!, lunghezza: segni.length, rientro: m[1]!.length };
}

function chiude(riga: string, r: Recinto): boolean {
	const m = CHIUSURA_RECINTO.exec(riga);
	return (
		!!m && m[2]![0] === r.carattere && m[2]!.length >= r.lunghezza && m[1]!.length <= r.rientro + 3
	);
}

/**
 * L'ultimo confine sicuro di `testo` dopo `da` (che dev'essere un confine, o 0): l'indice d'inizio
 * di una riga che apre un blocco nuovo indipendente da ciò che c'è prima. -1 se non ce n'è.
 * Si guardano solo righe COMPLETE (con il loro a capo): una riga a metà può ancora cambiare natura
 * («-» diventa «- voce»).
 */
export function ultimoConfine(testo: string, da = 0): number {
	let recinto: Recinto | null = null;
	let primaVuota = false;
	let contenuto = false;
	let confine = -1;
	let inizio = da;
	for (;;) {
		const fine = testo.indexOf('\n', inizio);
		if (fine === -1) break;
		const riga = testo.slice(inizio, fine);
		if (recinto) {
			if (chiude(riga, recinto)) recinto = null;
			primaVuota = false;
		} else if (riga.trim() === '') {
			primaVuota = true;
		} else {
			if (primaVuota && contenuto && !/^[ \t]/.test(riga) && !CONTINUA_ELENCO.test(riga)) {
				confine = inizio;
			}
			if (HTML_CON_RIGHE_VUOTE.test(riga)) break;
			recinto = apre(riga);
			primaVuota = false;
			contenuto = true;
		}
		inizio = fine + 1;
	}
	return confine;
}

/** Il markdown di UN blocco di testo che cresce. Un'istanza per blocco (es. per `Block.svelte`). */
export class MarkdownInStreaming {
	private testo = '';
	private chiusoFino = 0;
	private blocchi: BloccoReso[] = [];
	private progressivo = 0;
	private legato = false;

	aggiorna(testo: string): MarkdownReso {
		// Testo sostituito (non solo allungato): si riparte.
		if (!testo.startsWith(this.testo.slice(0, this.chiusoFino))) this.azzera();
		// Le definizioni si cercano solo nel pezzo nuovo (più un margine per una riga spezzata).
		if (!this.legato && LEGA_FRA_BLOCCHI.test(testo.slice(Math.max(0, this.testo.length - 256)))) {
			this.legato = true;
		}
		this.testo = testo;
		if (this.legato) {
			if (this.blocchi.length > 0) this.azzera(true);
			return { blocchi: [], coda: renderMarkdown(testo) };
		}
		const confine = ultimoConfine(testo, this.chiusoFino);
		if (confine > this.chiusoFino) {
			this.blocchi = [
				...this.blocchi,
				{ id: this.progressivo++, html: renderMarkdown(testo.slice(this.chiusoFino, confine)) }
			];
			this.chiusoFino = confine;
		}
		return { blocchi: this.blocchi, coda: renderMarkdown(testo.slice(this.chiusoFino)) };
	}

	private azzera(tieniLegato = false): void {
		this.chiusoFino = 0;
		this.blocchi = [];
		if (!tieniLegato) this.legato = false;
	}
}
