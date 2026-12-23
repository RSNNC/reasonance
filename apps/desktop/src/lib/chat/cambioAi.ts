/**
 * La riga nel punto in cui la chat passa a un'altra AI o a un altro account (#345), in parole. La stessa frase la dicono la riga
 * (con il nome dell'AI in grassetto: lo fa `Frase.svelte` sui segni), il file della chat, la voce della storia e il lettore di
 * schermo: qui sta una volta sola, con le parole definitive (`porting/cambio-ai-345/parole-definitive.md`).
 */
import { ricevutoDi, type PassaggioSalvato, type Ricevuto } from './types';
import { m } from '../paraglide/messages.js';

/** Che cosa dice la riga: chi risponde da qui (AI, account se ce n'è più d'uno, modello) e che cosa ha ricevuto. */
export interface RigaCambioAi {
	/** Il nome dell'AI: «Codex». */
	chi: string;
	/** Il nome dell'account, solo se l'AI ne ha più d'uno (#373). */
	account?: string | undefined;
	/** Il modello: «GPT-5.5», «Opus», «Automatico». */
	modello: string;
	/** L'AI era già stata usata in questa chat. */
	ritorno: boolean;
	/** C'è il file della chat nel progetto. */
	file: boolean;
	/** L'ora in cui è stato fatto il passaggio (ms), se la chat la ricorda. */
	at: number | undefined;
}

export const ricevutoDella = (r: Pick<RigaCambioAi, 'ritorno' | 'file'>): Ricevuto => ricevutoDi(r);

/** «Riceve le parti principali della chat. Può rileggerla per intero.» / «…solo ciò che è successo intanto.» / «…fin qui.» */
export function ricevutoInParole(r: Ricevuto): string {
	return r === 'intanto'
		? m.chat_cambio_ricevuto_intanto()
		: r === 'senza-file'
			? m.chat_cambio_ricevuto_senza_file()
			: m.chat_cambio_ricevuto();
}

/**
 * La prima riga. Di serie con i nomi veri; la riga della chat passa al loro posto i segni (`SEGNI` di `Frase.svelte`) e mette il
 * nome dell'AI in grassetto e l'account e il modello in un pezzo che non va a capo: l'ordine delle parole lo decide la lingua.
 */
export function fraseDelCambio(
	r: RigaCambioAi,
	come: { chi?: string; account?: string; modello?: string } = {}
): string {
	const base = { chi: come.chi ?? r.chi, modello: come.modello ?? r.modello };
	if (r.account) {
		const conto = { ...base, account: come.account ?? r.account };
		return r.ritorno
			? m.chat_cambio_di_nuovo_account(conto)
			: m.chat_cambio_da_qui_risponde_account(conto);
	}
	return r.ritorno ? m.chat_cambio_di_nuovo(base) : m.chat_cambio_da_qui_risponde(base);
}

/** Il «·» fra AI, account e modello sta con la parola prima, con uno spazio che non va a capo (giudizio, 8): mai un punto in testa a una riga. */
export const legaIPunti = (testo: string): string => testo.replace(/ · /g, '\u00a0· ');

/**
 * Quello che sente chi ascolta, una volta sola: la riga e che cosa ha ricevuto, con una pausa fra AI, account e modello («Da qui
 * risponde Codex, GPT-5.5. Riceve le parti principali della chat. Può rileggerla per intero.»).
 */
export function annuncioDelCambio(r: RigaCambioAi): string {
	const dice = fraseDelCambio(r).replace(/ · /g, ', ');
	return `${dice}. ${ricevutoInParole(ricevutoDella(r))}`;
}

/** I dati salvati sulla domanda (`UiMessage.passaggio`), per l'ora e per «di nuovo»: quelli che una domanda con un'AI diversa non ha, valgono come «senza file». */
export const salvato = (
	p: PassaggioSalvato | undefined
): Pick<PassaggioSalvato, 'ritorno' | 'file'> => ({
	...(p?.ritorno ? { ritorno: true as const } : {}),
	...(p?.file ? { file: true as const } : {})
});
