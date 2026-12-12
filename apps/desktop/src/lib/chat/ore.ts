/**
 * Le ore della storia della chat (#381). Sempre l'orologio del dispositivo della persona:
 * ogni `at` lo scrive l'app con `Date.now()` nel momento in cui la cosa succede (la domanda, la risposta, un'azione, un
 * ritorno), mai un'ora che arriva dalla CLI o dal modello. Qui le ore si leggono nel fuso del dispositivo: i metodi locali
 * di `Date` e `toLocale*` senza `timeZone`.
 *
 * L'ora è assoluta («10:42»), non relativa («5 minuti fa»): la storia si rilegge per tornare indietro, e un'ora relativa
 * cambia mentre la si guarda (UX Movement: «Use absolute timestamps when users can go back and make use of past content»).
 */
import { m } from '../paraglide/messages.js';
import { getLocale } from '../paraglide/runtime.js';

/** Lo spazio che non va a capo (U+00A0). */
const SPAZIO_FISSO = '\u00a0';

const formati = new Map<string, Intl.DateTimeFormat>();

/**
 * Formatta come `toLocale…String(getLocale(), opzioni)`, con una differenza: l'ora non va mai a capo fra le cifre e
 * «AM»/«PM» (in inglese «12:27 PM»). Ogni pezzo di testo accanto al segno del mezzogiorno (`dayPeriod`) diventa uno spazio che
 * non si spezza; il resto (la data, «at») resta com'è. In italiano le ore sono da 0 a 23, quel segno non c'è e il testo
 * resta identico, carattere per carattere (#383).
 */
export function formatta(ms: number, opzioni: Intl.DateTimeFormatOptions): string {
	const lingua = getLocale();
	const chiave = `${lingua}|${JSON.stringify(opzioni)}`;
	let f = formati.get(chiave);
	if (!f) formati.set(chiave, (f = new Intl.DateTimeFormat(lingua, opzioni)));
	const pezzi = f.formatToParts(ms);
	return pezzi
		.map((p, i) =>
			p.type === 'literal' &&
			(pezzi[i - 1]?.type === 'dayPeriod' || pezzi[i + 1]?.type === 'dayPeriod')
				? p.value.replace(/\s/g, SPAZIO_FISSO)
				: p.value
		)
		.join('');
}

/** «10:42» (in inglese «10:42 AM», con lo spazio che non va a capo). */
export const ora = (ms: number): string => formatta(ms, { hour: '2-digit', minute: '2-digit' });

/** «10:42:07», per i dettagli di un'azione. */
export const oraEsatta = (ms: number): string =>
	formatta(ms, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** «sabato 7 novembre 2026, 10:42», passandoci sopra. */
export const quandoPreciso = (ms: number): string =>
	formatta(ms, {
		weekday: 'long',
		day: 'numeric',
		month: 'long',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});

const mezzanotte = (ms: number) => {
	const d = new Date(ms);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** Il giorno del dispositivo, per raggruppare: «2026-11-07». */
export function chiaveGiorno(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Che giorno è rispetto ad adesso: un valore stabile (mai una parola della lingua), per chi deve confrontare. */
export type QuandoGiorno = 'oggi' | 'ieri' | 'altro';

/** «oggi», «ieri» o «altro»: chi vuole sapere se un giorno è oggi o ieri lo chiede qui, non confronta la testata («Oggi»). */
export function quandoGiorno(ms: number, adesso: number = Date.now()): QuandoGiorno {
	// arrotondato: col cambio dell'ora legale una giornata dura 23 o 25 ore
	const giorni = Math.round((mezzanotte(adesso) - mezzanotte(ms)) / 86_400_000);
	return giorni === 0 ? 'oggi' : giorni === 1 ? 'ieri' : 'altro';
}

/**
 * La testata del giorno: «Oggi», «Ieri», «Giovedì 5 novembre», con l'anno se non è quello in corso. È una parola da
 * mostrare, nella lingua attiva: per sapere se è oggi o ieri si usa `quandoGiorno`.
 */
export function giorno(ms: number, adesso: number = Date.now()): string {
	const quando = quandoGiorno(ms, adesso);
	if (quando === 'oggi') return m.chat_ore_oggi();
	if (quando === 'ieri') return m.chat_ore_ieri();
	const stessoAnno = new Date(ms).getFullYear() === new Date(adesso).getFullYear();
	const t = new Date(ms).toLocaleDateString(getLocale(), {
		weekday: 'long',
		day: 'numeric',
		month: 'long',
		...(stessoAnno ? {} : { year: 'numeric' })
	});
	return t.charAt(0).toUpperCase() + t.slice(1);
}
