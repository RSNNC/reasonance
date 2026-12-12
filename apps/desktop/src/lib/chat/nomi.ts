/**
 * I nomi che Reasonance propone e mostra (porting, passo 2, fedeltà A1): un nome breve e leggibile per il progetto nuovo
 * al primo invio, e i titoli accorciati su una parola intera, con i puntini. Il nome tecnico della cartella (con i
 * trattini) resta della cartella: si vede solo dove si parla della cartella, a un clic (D10).
 */
import { m } from '../paraglide/messages.js';

/** Le parole con cui una richiesta comincia e che non sono il nome di niente («Fammi», «Puoi», «una»…). */
const ALL_INIZIO =
	/^(?:(?:(?:ciao|ehi|allora)\s*[,!]|per favore|puoi|potresti|riesci a|vorrei|voglio|mi serve|mi servirebbe|ho bisogno di|aiutami a|fammi|farmi|fare|fai|fa'|crea|creami|prepara|preparami|scrivi|scrivimi|disegna|disegnami|costruisci|costruiscimi|realizza|realizzami|genera|generami|mi fai|mi prepari|mi scrivi|mi crei|metti|sistema|sistemami|aggiungi|cambia|riordina|organizza|rifai|rifammi|aggiorna)(?:[\s,]+|$))+/i;
const ARTICOLO =
	/^(?:(?:uno|una|un|il|lo|la|i|gli|le|del|della|dei|degli|delle)\s+|(?:un|l|dell)['’]\s*)/i;

/** Accorcia su una parola intera, con i puntini se ha tagliato: mai a metà parola. */
export function accorcia(testo: string, massimo: number): string {
	const t = testo.trim().replace(/\s+/g, ' ');
	if (t.length <= massimo) return t;
	const taglio = t.slice(0, massimo);
	const spazio = taglio.lastIndexOf(' ');
	const base = spazio > massimo / 3 ? taglio.slice(0, spazio) : taglio;
	return `${base.replace(/[\s,.;:!?'’-]+$/, '')}…`;
}

/**
 * Il nome proposto per il progetto di una richiesta: la cosa chiesta, in poche parole intere, senza la mezza frase dopo i
 * due punti. «Fammi una pagina per il mio ristorante: orari, menù e come prenotare» → «Pagina per il mio ristorante».
 */
export function nomeBreve(domanda: string, massimo = 32): string {
	let t = (domanda.split('\n').find((r) => r.trim()) ?? '').trim();
	// la cosa chiesta sta prima dei due punti, del punto, del punto e virgola, della domanda
	const prima = t;
	t = t.replace(ALL_INIZIO, '');
	t = t.split(/[:;.?!(]|,\s/)[0] ?? t;
	t = t.replace(ALL_INIZIO, '');
	// l'articolo si toglie solo dopo una richiesta («Fammi una pagina» → «Pagina»): «Il mio sito» resta com'è
	if (t !== prima.split(/[:;.?!(]|,\s/)[0]) t = t.replace(ARTICOLO, '');
	t = t.trim();
	if (!t) return m.chat_nomi_progetto();
	t = accorcia(t, massimo).replace(/…$/, '');
	// accorciato, non finisce con una parola che regge quella dopo («… in una»)
	t = t.replace(
		/(?:\s+(?:di|del|della|dei|degli|delle|a|al|alla|in|nel|nella|per|con|su|sul|sulla|e|o|un|uno|una|il|lo|la|i|gli|le))+$/i,
		''
	);
	return t.charAt(0).toUpperCase() + t.slice(1);
}
