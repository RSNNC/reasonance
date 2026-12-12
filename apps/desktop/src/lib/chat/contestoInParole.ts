/**
 * Il riempimento del contesto detto in parole (#309, meccanismo 4: «ogni numero tradotto in una
 * frase su di te o su cosa fare»). OURA non dice «72 bpm», dice che il tuo cuore è più giovane di te.
 * Qui prima c'era «CONTESTO 2% 23k/1M» in maiuscolo da 10 px; ora una frase che dice cosa succederà
 * e cosa fare, con i numeri a richiesta.
 *
 * La frase dipende da COSA FA il canale quando lo spazio finisce (ricerca del 29/10/2026 sulla
 * documentazione ufficiale di ciascuna CLI):
 * - Claude Code riassume l'inizio vicino al limite (≈ 967 mila token su 1 milione);
 * - Antigravity CLI: non documentato (#359) → si dice solo che lo spazio sta finendo;
 * - Qwen Code all'85% (`context.autoCompactThreshold`); opencode lascia un margine del 15%;
 * - Codex al massimo al 90% (ma non ci dice i token: lì il misuratore non compare);
 * - il nostro canale API NON riassume: a finestra piena il provider rifiuta la richiesta;
 * - Qoder: non documentato → si dice solo che lo spazio sta finendo.
 */
import { getLocale } from '../paraglide/runtime.js';
import { interlocutoreSenzaNome, nomeInterlocutore, type ModelSelection } from './modelSelection';
import { ricetta, ritirata } from '../transport/recipes';
import { m } from '../paraglide/messages.js';

export interface Comportamento {
	/** `true` riassume da solo, `false` no (a spazio pieno la richiesta fallisce), `null` non si sa. */
	readonly riassume: boolean | null;
	/** Frazione della finestra a cui riassume (o a cui è piena). */
	readonly soglia: number;
}

export function comportamento(sel: ModelSelection | null | undefined): Comportamento {
	if (sel?.channel === 'api') return { riassume: false, soglia: 1 };
	// le CLI: lo dice la loro ricetta (#296 F1), perché cambia quando il fornitore aggiorna la CLI
	const c =
		sel?.channel === 'subscription'
			? ricetta('claude').compaction
			: sel?.channel === 'cli' && !ritirata(sel.cli)
				? ricetta(sel.cli).compaction
				: undefined;
	return c ? { riassume: c.auto, soglia: c.threshold } : { riassume: null, soglia: 0.9 };
}

export type Livello = 'ampio' | 'meta' | 'vicino' | 'ignoto';

export interface ContestoInParole {
	readonly livello: Livello;
	/** La frase da mostrare: cosa succede e cosa fare. */
	readonly frase: string;
	/** I numeri, in parole, per chi li vuole. */
	readonly numeri: string;
	/** Percentuale della finestra usata (per la barra e lo screen reader); assente se ignota. */
	readonly percentuale?: number;
	/** Quanto manca al riassunto (0-1), per la barra. */
	readonly versoIlRiassunto?: number;
}

/** 950 → «950», 23087 → «23 mila», 1_000_000 → «1 milione», 1_250_000 → «1,3 milioni». */
export function tokenInParole(n: number): string {
	if (n >= 1_000_000) {
		const milioni = Math.round((n / 1_000_000) * 10) / 10;
		// la virgola o il punto dei decimali sono della lingua
		const numero = new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 }).format(milioni);
		return milioni === 1 ? m.chat_contesto_milione() : m.chat_contesto_milioni({ numero });
	}
	if (n >= 1000) return m.chat_contesto_mila({ numero: Math.round(n / 1000) });
	return String(n);
}

export function contestoInParole(
	usati: number,
	finestra: number | undefined,
	sel: ModelSelection | null | undefined
): ContestoInParole {
	if (!finestra || finestra <= 0) {
		return {
			livello: 'ignoto',
			frase: m.chat_contesto_ignoto_frase(),
			numeri: m.chat_contesto_ignoto_numeri({ token: tokenInParole(usati) })
		};
	}
	const c = comportamento(sel);
	const chi = nomeInterlocutore(sel);
	const percentuale = Math.min(100, (usati / finestra) * 100);
	const verso = Math.min(1, usati / (finestra * c.soglia));
	const livello: Livello = verso < 0.5 ? 'ampio' : verso < 0.85 ? 'meta' : 'vicino';
	const pct = percentuale < 1 ? m.chat_contesto_meno_di_uno() : `${Math.round(percentuale)}%`;
	const base = { usati: tokenInParole(usati), finestra: tokenInParole(finestra), percentuale: pct };
	const soglia = Math.round(c.soglia * 100);
	const numeri =
		c.riassume === true
			? interlocutoreSenzaNome(sel)
				? m.chat_contesto_numeri_riassume_assistente({ ...base, soglia })
				: m.chat_contesto_numeri_riassume({ ...base, chi, soglia })
			: c.riassume === false
				? m.chat_contesto_numeri_non_riassume(base)
				: m.chat_contesto_numeri_base(base);

	let frase: string;
	if (livello === 'ampio') frase = m.chat_contesto_frase_ampio();
	else if (livello === 'meta') frase = m.chat_contesto_frase_meta();
	else if (c.riassume === true)
		frase = m.chat_contesto_frase_riassume({ chi: chi.replace("'", '’') });
	else if (c.riassume === false) frase = m.chat_contesto_frase_non_riassume();
	else frase = m.chat_contesto_frase_sta_finendo();

	return { livello, frase, numeri, percentuale, versoIlRiassunto: verso };
}
