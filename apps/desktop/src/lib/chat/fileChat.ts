/**
 * Il file della chat (#345): quando la chat ha la cartella di un progetto, la chat intera sta in un file di testo leggibile,
 * `.reasonance/chat/<nome>.md`, tenuto fuori da git. L'AI a cui passa la chat sa che c'è (`passaggio.ts`) e lo rilegge da sé per
 * ciò che la scelta non le ha dato; la persona lo apre con «Apri la chat salvata», dove si aprono i file del progetto.
 *
 * Qui si scrive il suo contenuto (Markdown nella lingua dell'app: la nota, le intestazioni e gli esiti delle azioni; il titolo, le
 * domande, le risposte, i nomi e i comandi restano come nella chat) e se ne sceglie il nome. Il lato Rust (`chat_file.rs`) lo
 * scrive dentro la cartella del progetto, in modo atomico, e lo nasconde a git.
 *
 *   # {titolo}
 *
 *   Chat di Reasonance nella cartella **{cartella}**. Reasonance aggiorna questo file mentre lavorate. Git lo ignora.
 *
 *   ## 21:27 · Tu
 *   {domanda}
 *
 *   ## 21:28 · Claude (Opus)
 *   {risposta}
 *   - npm install · fatto
 *
 *   ## 21:41 · Da qui risponde Codex · GPT-5.5
 *   {esito del cambio}
 */
import { ora as oraDi } from './ore';
import { passi } from './lavoro';
import type { UiMessage } from './types';
import { m } from '../paraglide/messages.js';

/** Dove sta il file, dentro la cartella del progetto. Lo stesso del lato Rust (`chat_file.rs`, `CARTELLA`). */
export const CARTELLA_CHAT = '.reasonance/chat';

export interface OpzioniFileChat {
	titolo: string;
	/** Il nome del progetto come lo conosce la persona. */
	cartella: string;
	/** Chi ha scritto una risposta, con il modello: «Claude (Opus)». */
	chi: (risposta: UiMessage) => string;
	/** La riga del cambio che sta prima di una domanda (la frase già detta in parole, e che cosa l'AI ha ricevuto), se c'è. */
	cambio: (domanda: UiMessage) => { frase: string; ricevuto: string; at: number } | null;
}

const testoDi = (msg: UiMessage): string =>
	msg.blocks
		.flatMap((b) =>
			b.kind === 'text'
				? [[...b.sentences, b.draft].join(' ').trim()]
				: b.kind === 'question' && b.domande.length
					? [b.domande.join('\n')]
					: []
		)
		.filter(Boolean)
		.join('\n\n');

const una = (t: string, max = 120): string => {
	const r = t.replace(/\s+/g, ' ').trim();
	return r.length > max ? `${r.slice(0, max - 1)}…` : r;
};

/** Le azioni di una risposta, una per riga: «- npm install · fatto». L'esito di un errore sono le parole dello strumento. */
function righeDelleAzioni(msg: UiMessage): string[] {
	return passi(msg.blocks, true).map((p) => {
		const esito = p.errore
			? una(typeof p.uscita === 'string' ? p.uscita : '') || '✕'
			: m.chat_file_azione_fatta();
		const cosa = p.icona === 'lightning' ? p.file : [p.cosa, p.file].filter(Boolean).join(' ');
		return `- ${cosa} · ${esito}`;
	});
}

/** Il contenuto del file: l'intestazione, e per ogni messaggio un'ora, chi parla e che cosa dice. Tutta la chat, ogni volta. */
export function fileDellaChat(messaggi: readonly UiMessage[], opz: OpzioniFileChat): string {
	const testa = (at: number | undefined, chi: string) => `## ${at ? `${oraDi(at)} · ` : ''}${chi}`;
	const parti: string[] = [`# ${opz.titolo}`, m.chat_file_intro({ cartella: opz.cartella })];
	for (const msg of messaggi) {
		if (msg.role === 'user') {
			const cambio = opz.cambio(msg);
			if (cambio) parti.push(testa(cambio.at, cambio.frase), cambio.ricevuto);
			parti.push(testa(msg.at, m.chat_file_tu()), testoDi(msg) || '…');
		} else {
			const azioni = righeDelleAzioni(msg);
			const corpo = [testoDi(msg), azioni.join('\n')].filter(Boolean).join('\n\n');
			parti.push(testa(msg.at, opz.chi(msg)), corpo || '…');
			// ciò che la persona ha scritto mentre l'AI lavorava e l'AI ha letto (#396): dopo la risposta, con l'ora in cui l'ha scritto
			for (const b of msg.blocks)
				if (b.kind === 'preso') parti.push(testa(b.at, m.chat_file_tu()), b.testo || '…');
		}
	}
	return `${parti.join('\n\n')}\n`;
}

/** L'altra metà di un nome di file che il disco accetta: minuscole, cifre e trattini. Quello che resta, se non resta niente, è «chat». */
const pulisci = (t: string, max: number): string =>
	t
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, max)
		.replace(/-+$/, '');

/**
 * Il nome del file della chat (senza `.md`): dal titolo della chat, più un pezzo del suo id perché due chat con lo stesso titolo non
 * si scrivano a vicenda. Solo minuscole, cifre e trattini: il lato Rust lo accetta solo così, e non scrive mai un nome che viene
 * dalla pagina senza controllarlo.
 */
export function nomeDelFile(titolo: string, idChat: string): string {
	const dalTitolo = pulisci(titolo, 40) || 'chat';
	return `${dalTitolo}-${idDelFile(idChat)}`;
}

/** Il pezzo dell'id della chat che chiude il nome del file: è ciò che fa riconoscere il file della chat anche quando il titolo è cambiato. */
export function idDelFile(idChat: string): string {
	return pulisci(idChat, 8) || 'x';
}

/** Il percorso del file dentro la cartella del progetto, come lo conoscono i comandi dei file e l'AI. */
export const percorsoDelFile = (nome: string): string => `${CARTELLA_CHAT}/${nome}.md`;
