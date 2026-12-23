/**
 * Quanto resta dell'abbonamento, in parole (#354, `percorso-v1.8.39`, `quota.js` del disegno). Qui sta solo il modo di
 * dire le cose: le frasi stanno in `messages/*.json` (`quota_*`, `menu_stato_ferma_*`), e questo file sceglie quale dire e con
 * quali pezzi. Niente stato, niente interfaccia: i conti stanno in `transport/quota.svelte.ts`.
 *
 * Le regole sono quelle di `parole-definitive.md` del disegno:
 * - l'ora è piena senza i minuti («alle 9»), con i minuti solo se ci sono («alle 9:05»), «all’una» e «a mezzanotte» in parole; in
 *   inglese «9 AM», «9:05 PM», «midnight». Il valore `{alle}` porta con sé la preposizione italiana;
 * - il rinnovo è un orario, non un conto alla rovescia: «alle 3» (oggi), «domani alle 9», «sabato alle 4» (nei sei giorni dopo), poi la data;
 * - `{percentuale}` comprende il segno % e, in italiano, l'articolo («il 52%», «l’8%»); sotto l'1% «meno dell'1%»;
 * - quanto resta, mai quanto è usato.
 */
import { m } from '../paraglide/messages.js';
import { getLocale } from '../paraglide/runtime.js';
import { formatta } from './ore';
import type { FinestraQuota } from '../transport/quota.svelte';

const SPAZIO_FISSO = '\u00a0';

// ── il tempo ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const mezzanotte = (ms: number): number => {
	const d = new Date(ms);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** Quanti giorni di calendario ci sono fra adesso e `ms` (0 = oggi, 1 = domani), arrotondati: con l'ora legale un giorno dura 23 o 25 ore. */
export function giorniDa(ms: number, adesso: number = Date.now()): number {
	return Math.round((mezzanotte(ms) - mezzanotte(adesso)) / 86_400_000);
}

const usa24Ore = (): boolean =>
	!new Intl.DateTimeFormat(getLocale(), { hour: 'numeric' }).resolvedOptions().hour12;

/** L'ora «9», «9:05» (24 ore dove la lingua le usa), o «9 AM», «9:05 PM» (spazio che non va a capo). */
function oraNumerica(ms: number, conMinuti: boolean): string {
	const d = new Date(ms);
	if (usa24Ore())
		return conMinuti
			? `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
			: String(d.getHours());
	return formatta(ms, conMinuti ? { hour: 'numeric', minute: '2-digit' } : { hour: 'numeric' });
}

/**
 * `{alle}`: «alle 9», «alle 5:58», «all’una», «a mezzanotte»; in inglese «9 AM», «5:58 AM», «1 AM», «midnight» (la frase mette «at» o
 * «until»). L'ora non va a capo lontano da «alle» (spazio che non si spezza).
 */
export function alle(ms: number): string {
	const d = new Date(ms);
	const h = d.getHours();
	const min = d.getMinutes();
	const ora = oraNumerica(ms, min !== 0);
	const frase =
		h === 0 && min === 0
			? m.quota_alle_mezzanotte()
			: h === 1 && min === 0
				? m.quota_alle_una()
				: h === 1
					? m.quota_alle_una_minuti({ ora })
					: m.quota_alle({ ora });
	return frase.replace(/ /g, SPAZIO_FISSO);
}

/** La data senza anno: «3 gennaio», «January 3». */
const dataNuda = (ms: number): string => formatta(ms, { day: 'numeric', month: 'long' });

/** In italiano «l’8», «l’11» e non «il 8», «il 11»: l'articolo si elide davanti a otto e undici. */
const elide = (ms: number): boolean => [8, 11].includes(new Date(ms).getDate());

/** `{alla_data}`: «al 3 gennaio», «all’8 gennaio»; in inglese «January 3». */
export function allaData(ms: number): string {
	const data = dataNuda(ms);
	return elide(ms) ? m.quota_alla_data_elisa({ data }) : m.quota_alla_data({ data });
}

/** `{data}`: «il 3 gennaio», «l’8 gennaio»; in inglese «January 3». */
export function ilData(ms: number): string {
	const data = dataNuda(ms);
	return elide(ms) ? m.quota_il_data_elisa({ data }) : m.quota_il_data({ data });
}

const nomeGiorno = (ms: number): string => formatta(ms, { weekday: 'long' });

/** Il rinnovo nudo, ciò che segue «il prossimo periodo inizia»: «alle 3», «domani alle 9», «sabato alle 4», «il 3 gennaio». */
export function rinnovoNudo(ms: number, adesso: number = Date.now()): string {
	const g = giorniDa(ms, adesso);
	if (g <= 0) return m.quota_rinnovo_oggi({ alle: alle(ms) });
	if (g === 1) return m.quota_rinnovo_domani({ alle: alle(ms) });
	if (g < 7) return m.quota_rinnovo_giorno({ giorno: nomeGiorno(ms), alle: alle(ms) });
	return m.quota_rinnovo_data({ data: ilData(ms) });
}

/** «Settimana, fino a sabato alle 4»: la finestra e fino a quando. */
export function quandoFino(finestra: string, ms: number, adesso: number = Date.now()): string {
	const g = giorniDa(ms, adesso);
	if (g <= 0) return m.quota_fino_oggi({ finestra, alle: alle(ms) });
	if (g === 1) return m.quota_fino_domani({ finestra, alle: alle(ms) });
	if (g < 7) return m.quota_fino_giorno({ finestra, giorno: nomeGiorno(ms), alle: alle(ms) });
	return m.quota_fino_data({ finestra, alla_data: allaData(ms) });
}

/** A finestra finita: «5 ore, puoi riprovare alle 3». */
export function quandoTorna(finestra: string, ms: number, adesso: number = Date.now()): string {
	const g = giorniDa(ms, adesso);
	if (g <= 0) return m.quota_torna_oggi({ finestra, alle: alle(ms) });
	if (g === 1) return m.quota_torna_domani({ finestra, alle: alle(ms) });
	if (g < 7) return m.quota_torna_giorno({ finestra, giorno: nomeGiorno(ms), alle: alle(ms) });
	return m.quota_torna_data({ finestra, data: ilData(ms) });
}

/** Lo stato della riga di un'AI ferma: «ferma fino alle 3», «ferma fino a sabato alle 4». */
export function statoFerma(ms: number, adesso: number = Date.now()): string {
	const g = giorniDa(ms, adesso);
	if (g <= 0) return m.menu_stato_ferma_oggi({ alle: alle(ms) });
	if (g === 1) return m.menu_stato_ferma_domani({ alle: alle(ms) });
	if (g < 7) return m.menu_stato_ferma_giorno({ giorno: nomeGiorno(ms), alle: alle(ms) });
	return m.menu_stato_ferma_data({ alla_data: allaData(ms) });
}

/** Quando è stata fatta la misura, nelle Impostazioni: «oggi alle 18:42», «ieri alle 18:40», «il 19 dicembre alle 18». */
export function quandoMisurata(ms: number, adesso: number = Date.now()): string {
	const g = giorniDa(adesso, ms); // quanti giorni fa
	if (g <= 0) return m.quota_quando_oggi({ alle: alle(ms) });
	if (g === 1) return m.quota_quando_ieri({ alle: alle(ms) });
	return m.quota_quando_altro({ data: ilData(ms), alle: alle(ms) });
}

// ── i numeri ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `{percentuale}`: «il 52%», «l’8%», «l’11%», «l’80%»; sopra zero e sotto l'1% «meno dell’1%». In italiano l'articolo si elide davanti
 * a uno, otto, undici e agli ottanta («l’1%», «l’8%», «l’11%», «l’83%»); in inglese è «52%».
 */
export function percentuale(resta: number): string {
	if (resta > 0 && resta < 1) return m.quota_percentuale_meno_di_uno();
	const n = Math.floor(resta);
	return [1, 8, 11].includes(n) || (n >= 80 && n < 90)
		? m.quota_percentuale_l({ n })
		: m.quota_percentuale_il({ n });
}

/** I soldi di una risposta o di una chat: «0,05» (o «0.05»), sempre con due cifre. */
export function importo(usd: number): string {
	return new Intl.NumberFormat(getLocale(), {
		minimumFractionDigits: 2,
		maximumFractionDigits: 2
	}).format(usd);
}

/** «circa 0,05 $» in coda alla riga che chiude la risposta; sotto il centesimo «meno di 0,01 $» (distinguibile da zero). */
export function costoDellaRisposta(usd: number): string {
	return usd < 0.005
		? m.costo_risposta_chiave_sotto_centesimo()
		: m.costo_risposta_chiave({ importo: importo(usd) });
}

// ── le finestre ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Il nome di Opus o Sonnet in `seven_day_opus`: la prima lettera maiuscola. */
const maiuscola = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Il nome corto di una finestra: «5 ore», «Settimana», «Settimana di Opus», «3 giorni». */
export function nomeFinestra(f: FinestraQuota): string {
	switch (f.tipo) {
		case 'cinque-ore':
			return m.quota_finestra_cinque_ore();
		case 'settimana':
			return m.quota_finestra_settimana();
		case 'settimana-modello':
			return m.quota_finestra_settimana_modello({ modello: maiuscola(f.modello ?? '') });
		case 'giorni':
			return f.durata === 1
				? m.quota_finestra_giorno()
				: m.quota_finestra_giorni({ n: f.durata ?? 0 });
		default:
			return f.durata === 1 ? m.quota_finestra_ora() : m.quota_finestra_ore({ n: f.durata ?? 0 });
	}
}

/** Il periodo come si dice dentro una frase: «questa settimana», «queste 5 ore». */
export function fraseFinestra(f: FinestraQuota): string {
	switch (f.tipo) {
		case 'cinque-ore':
			return m.quota_periodo_cinque_ore();
		case 'settimana':
			return m.quota_periodo_settimana();
		case 'settimana-modello':
			return m.quota_periodo_settimana_modello({ modello: maiuscola(f.modello ?? '') });
		case 'giorni':
			return f.durata === 1
				? m.quota_periodo_giorno()
				: m.quota_periodo_giorni({ n: f.durata ?? 0 });
		default:
			return f.durata === 1 ? m.quota_periodo_ora() : m.quota_periodo_ore({ n: f.durata ?? 0 });
	}
}

/** Le parole della finestra a sinistra della riga: «Settimana, fino a sabato alle 4», o a finestra finita «5 ore, puoi riprovare alle 3». */
export function quandoDellaFinestra(
	f: FinestraQuota,
	finita: boolean,
	adesso: number = Date.now()
): string {
	const nome = nomeFinestra(f);
	if (f.rinnovo === undefined) return nome;
	return finita ? quandoTorna(nome, f.rinnovo, adesso) : quandoFino(nome, f.rinnovo, adesso);
}

/** Quanto resta a destra della riga: «resta il 52%», «resta poco» (la CLI dice solo che si è vicini), «non resta nulla». */
export function restaDellaFinestra(f: FinestraQuota, finita: boolean): string {
	if (finita) return m.quota_finito();
	if (f.resta === undefined) return m.quota_resta_poco();
	return m.quota_resta({ percentuale: percentuale(f.resta) });
}

/** L'annuncio per il lettore di schermo quando la misura cambia a menu aperto: «5 ore. Resta il 17%.». */
export function annuncioDellaFinestra(f: FinestraQuota, finita: boolean): string {
	const finestra = nomeFinestra(f);
	if (finita) return m.quota_annuncio_finito({ finestra });
	if (f.resta === undefined) return m.quota_annuncio_poco({ finestra });
	return m.quota_annuncio_resta({ finestra, percentuale: percentuale(f.resta) });
}

/** I crediti di Codex: «120 crediti», «1 credito», «senza limite». */
export function creditiInParole(c: { saldo?: string | undefined; illimitati: boolean }): string {
	if (c.illimitati) return m.quota_crediti_illimitati();
	const n = Number(c.saldo ?? 0);
	const numero = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 }).format(n);
	return n === 1 ? m.quota_crediti_uno() : m.quota_crediti_numero({ n: numero });
}

/**
 * Il testo dell'avviso nella chat («Resta poco con Claude»): il periodo, quanto resta (o «resta poco» se la CLI non dà un numero), quando
 * inizia il prossimo e che cosa si può fare. Con più account dice di quale (`account`, il nome che la persona gli ha dato). Parla della
 * finestra, non dell'abbonamento: la percentuale è delle 5 ore, non di tutto.
 */
export function testoDellAvviso(
	f: FinestraQuota,
	account?: string,
	adesso: number = Date.now()
): string {
	const periodo = fraseFinestra(f);
	const rinnovo = f.rinnovo !== undefined ? rinnovoNudo(f.rinnovo, adesso) : '';
	if (f.resta === undefined)
		return account
			? m.quota_avviso_testo_account_poco({ periodo, account, rinnovo })
			: m.quota_avviso_testo_poco({ periodo, rinnovo });
	const p = percentuale(f.resta);
	return account
		? m.quota_avviso_testo_account({ periodo, percentuale: p, account, rinnovo })
		: m.quota_avviso_testo({ periodo, percentuale: p, rinnovo });
}
