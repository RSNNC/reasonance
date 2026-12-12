/**
 * La domanda dell'agente (#356): quando l'AI chiede qualcosa alla persona, la chat lo dice («Claude ti chiede: …»), il
 * punto della linea aspetta, e si risponde scrivendo. Mai una scelta presa al posto della persona, mai pulsanti con
 * risposte già pronte, mai un limite di tempo (il proprietario, 03/11/2026).
 *
 * Una domanda arriva in due modi, e qui stanno tutti e due:
 * - **a parole**: la CLI non ha (più) lo strumento delle domande, o il modello non lo usa, e la risposta finisce su una
 *   domanda. È la via di tutti: la ricetta toglie lo strumento dove un flag lo permette, e le istruzioni di Reasonance
 *   dicono al modello di scrivere la domanda come ultimo paragrafo e fermarsi (`istruzioni.rs`). Si riconosce dal testo:
 *   l'ultimo paragrafo finisce con un punto di domanda. Il riconoscimento è prudente: nel dubbio non è una domanda, e la
 *   risposta resta com'è (la persona la legge lo stesso e risponde scrivendo, come a qualunque messaggio);
 * - **a evento**: la CLI mostra lo strumento delle domande e il modello lo chiama (`AskUserQuestion`). La ricetta
 *   dichiara quale strumento è (azione `ask`); il turno lo trasforma in un blocco `question` e aspetta.
 *
 * Solo dati: non chiama niente e non sa come si disegna.
 */
import type { UiBlock, UiMessage } from './types';

/** Una domanda riconosciuta in una risposta. */
export interface DomandaDelTurno {
	/** Le domande, nelle parole dell'agente (il markdown com'è). Quasi sempre una. */
	domande: string[];
	/** Le scelte che l'agente ha offerto (una lista sotto la domanda, o le scelte dell'evento), a parole: la persona risponde
	 *  scrivendo, non le tocca. */
	opzioni: string[];
	/** Come è arrivata. */
	origine: 'evento' | 'testo';
	/**
	 * Solo `testo`: il blocco di testo che finisce sulla domanda e quello che sta prima della domanda (da mostrare come
	 * risposta normale, senza la domanda, che sta nella sua carta). Può essere vuoto.
	 */
	dividi?: { id: string; prima: string };
}

/** Quanto può essere lunga una domanda perché si riconosca: oltre, è un discorso che finisce con un punto di domanda. */
const MASSIMO = 900;
/** Quante scelte può avere la lista sotto una domanda. */
const MAX_SCELTE = 6;

/** Una riga di elenco: `- `, `* `, `+ `, `1. `, `1) `. */
const VOCE = /^\s{0,3}(?:[-*+]|\d{1,2}[.)])\s+\S/;
/** Un punto di domanda in fondo, anche dentro virgolette, parentesi, enfasi o seguito da un emoji. */
const FINISCE_CON_DOMANDA = /\?[\s"'”’»)\]*_`~\p{Extended_Pictographic}️]*$/u;

/** Un paragrafo è una lista se tutte le sue righe sono voci (o continuano la voce di prima, rientrate). */
function eUnaLista(blocco: string): boolean {
	const righe = blocco.split('\n').filter((r) => r.trim() !== '');
	if (!righe.length || !VOCE.test(righe[0]!)) return false;
	return righe.every((r) => VOCE.test(r) || /^\s{2,}\S/.test(r));
}

/** I paragrafi del testo con il loro posto, fuori dai blocchi di codice (un blocco di codice resta un pezzo solo). */
function paragrafi(testo: string): { testo: string; da: number }[] {
	const out: { testo: string; da: number }[] = [];
	const righe = testo.split('\n');
	let corrente: string[] = [];
	let da = 0;
	let posto = 0;
	let nelCodice = false;
	const chiudi = () => {
		if (corrente.length) out.push({ testo: corrente.join('\n'), da });
		corrente = [];
	};
	for (const r of righe) {
		if (/^\s{0,3}(```|~~~)/.test(r)) nelCodice = !nelCodice;
		if (!nelCodice && r.trim() === '') {
			chiudi();
		} else {
			if (!corrente.length) da = posto;
			corrente.push(r);
		}
		posto += r.length + 1;
	}
	chiudi();
	// un blocco di codice rimasto aperto: il testo finisce dentro il codice, non su una domanda
	if (nelCodice) out.push({ testo: '```', da: posto });
	return out;
}

/**
 * Il testo di una risposta finisce su una domanda? Sì se l'ultimo paragrafo (o, se l'ultimo è una breve lista di scelte,
 * il paragrafo prima) finisce con un punto di domanda. Non lo è: un titolo, una citazione, una tabella, un blocco di
 * codice, un paragrafo di più di 900 caratteri, una lista con più di sei voci, una lista dopo un paragrafo che non chiede.
 * `prima` è tutto ciò che sta prima della domanda, com'è scritto.
 */
export function domandaInTesto(
	testo: string
): { prima: string; domanda: string; scelte: string[] } | null {
	const t = testo.replace(/\r\n?/g, '\n').trimEnd();
	if (!t.trim()) return null;
	const pezzi = paragrafi(t);
	if (!pezzi.length) return null;
	// «Quale lingua?\n1. Italiano\n2. Inglese»: la lista attaccata alla domanda sono due pezzi
	const ultimoPezzo = pezzi.at(-1)!;
	const righe = ultimoPezzo.testo.split('\n');
	const k = righe.findIndex((r) => VOCE.test(r));
	if (k > 0 && eUnaLista(righe.slice(k).join('\n'))) {
		pezzi.splice(
			-1,
			1,
			{ testo: righe.slice(0, k).join('\n'), da: ultimoPezzo.da },
			{
				testo: righe.slice(k).join('\n'),
				da: ultimoPezzo.da + righe.slice(0, k).join('\n').length + 1
			}
		);
	}
	let i = pezzi.length - 1;
	let scelte: string[] = [];
	if (eUnaLista(pezzi[i]!.testo)) {
		const voci = pezzi[i]!.testo.split('\n').filter((r) => VOCE.test(r));
		if (voci.length > MAX_SCELTE || i === 0) return null;
		scelte = voci.map((r) => r.replace(/^\s{0,3}(?:[-*+]|\d{1,2}[.)])\s+/, '').trim());
		i -= 1;
	}
	const domanda = pezzi[i]!;
	const d = domanda.testo.trim();
	if (/^(#{1,6}\s|>|\||```|~~~|---|\*\*\*)/.test(d) || VOCE.test(d)) return null;
	if (d.length > MASSIMO || !FINISCE_CON_DOMANDA.test(d)) return null;
	// il testo che sta prima, com'è scritto (fino al paragrafo della domanda)
	const prima = t.slice(0, domanda.da).trimEnd();
	const fine = scelte.length ? t.slice(domanda.da) : d;
	return { prima, domanda: scelte.length ? fine : d, scelte };
}

/** Il testo di un blocco di testo della risposta. */
function testoDelBlocco(b: Extract<UiBlock, { kind: 'text' }>): string {
	return [...b.sentences, b.draft].join('');
}

/**
 * La domanda a cui sta rispondendo il turno, se ne ha fatta una: l'evento dello strumento delle domande (un blocco
 * `question`), o un testo che finisce su una domanda. L'evento vince: dopo, il turno non è andato avanti.
 */
export function domandaDelTurno(blocchi: readonly UiBlock[]): DomandaDelTurno | null {
	const evento = blocchi.findLast((b) => b.kind === 'question');
	if (evento?.kind === 'question')
		return { domande: [...evento.domande], opzioni: [...evento.opzioni], origine: 'evento' };
	// l'ultimo blocco di testo dell'AI: se dopo di lui c'è altro lavoro (uno strumento, un errore) la domanda non è l'ultima cosa
	const ultimo = blocchi.at(-1);
	if (ultimo?.kind !== 'text' || ultimo.role !== 'assistant') return null;
	const trovata = domandaInTesto(testoDelBlocco(ultimo));
	if (!trovata) return null;
	// la domanda con la sua lista di scelte, in un blocco solo: la prima riga è la domanda, il resto le scelte
	return {
		domande: [trovata.scelte.length ? trovata.domanda.split('\n')[0]! : trovata.domanda],
		opzioni: trovata.scelte,
		origine: 'testo',
		dividi: { id: ultimo.id, prima: trovata.prima }
	};
}

/** La risposta di un messaggio dell'AI finisce su una domanda? */
export function chiede(risposta: UiMessage | undefined): DomandaDelTurno | null {
	// un turno fermato dalla persona non ha chiesto niente: il testo si è interrotto dove era
	return risposta?.role === 'assistant' && !risposta.fermata
		? domandaDelTurno(risposta.blocks)
		: null;
}

/** Un pezzo di testo della domanda: le parole, o un nome di file o un comando (il codice resta in voce dati). */
export interface PezzoDomanda {
	testo: string;
	codice?: boolean;
}

/**
 * La domanda in parole, senza i segni del markdown: una riga sola, i collegamenti ridotti al loro testo, l'enfasi tolta,
 * il codice in linea tenuto come codice. La carta della domanda è un paragrafo (`turno__chiede`), non un riquadro di
 * markdown.
 */
export function pezziDellaDomanda(markdown: string): PezzoDomanda[] {
	const piano = markdown
		.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/\s+/g, ' ')
		.trim();
	const parti = piano.split('`');
	const out: PezzoDomanda[] = [];
	parti.forEach((p, k) => {
		// un numero dispari di segni: l'ultimo è un apice qualunque, non un codice
		const codice = k % 2 === 1 && k < parti.length - 1;
		if (codice) return void (p && out.push({ testo: p, codice: true }));
		const pulito = (k % 2 === 1 ? `\`${p}` : p)
			.replace(/\*\*(.+?)\*\*/g, '$1')
			.replace(/__(.+?)__/g, '$1')
			.replace(/~~(.+?)~~/g, '$1')
			.replace(/(^|[\s(«“"'])\*(\S(?:.*?\S)?)\*(?=[\s).,;:!?»”"']|$)/g, '$1$2')
			.replace(/(^|[\s(«“"'])_(\S(?:.*?\S)?)_(?=[\s).,;:!?»”"']|$)/g, '$1$2');
		if (pulito) out.push({ testo: pulito });
	});
	// i pezzi di parole vicine (un apice solo le ha divise) sono un pezzo solo
	return out.reduce<PezzoDomanda[]>((acc, p) => {
		const ultimo = acc.at(-1);
		if (ultimo && !ultimo.codice && !p.codice) ultimo.testo += p.testo;
		else acc.push(p);
		return acc;
	}, []);
}

/** Una scelta della lista, a parole semplici (il markdown tolto). */
export function sceltaInParole(markdown: string): string {
	return pezziDellaDomanda(markdown)
		.map((p) => p.testo)
		.join('');
}

/** Tutta la domanda in una frase sola, per chi la sente (annuncio, notifica interna, registro). */
export function domandaInFrase(d: DomandaDelTurno): string {
	return d.domande.map(sceltaInParole).join(' ');
}
