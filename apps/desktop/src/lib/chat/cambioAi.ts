/**
 * La riga nel punto in cui la chat passa a un'altra AI o a un altro account (#345), in parole. La stessa frase la dicono la riga
 * (con il nome dell'AI in grassetto: lo fa `Frase.svelte` sui segni), il file della chat, la voce della storia e il lettore di
 * schermo: qui sta una volta sola, con le parole definitive (`porting/cambio-ai-345/parole-definitive.md`).
 */
import { ricevutoDi, type PassaggioSalvato, type Ricevuto } from './types';
import { m } from '../paraglide/messages.js';
import { getLocale } from '../paraglide/runtime.js';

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

/**
 * «Ad» davanti a un nome che comincia per a (#345, giudizio dell'app, 6): le parole definitive dicono «a {chi}» («Non ho potuto passare la chat a
 * {chi}», «Il passaggio a {chi}»), e con «Antigravity» si legge «a Antigravity». È una regola dell'italiano, non una frase: si applica a ciò che esce dal
 * messaggio, solo in italiano, senza chiavi nuove (come `scriviA` per «Scrivi ad Antigravity…»). `segno` è ciò che sta al posto del nome nella frase
 * (il nome stesso, o il segno dove la frase si spezza per il grassetto).
 */
export function conLaD(frase: string, chi: string, segno: string = chi): string {
	if (getLocale() !== 'it' || !/^[aA]/.test(chi)) return frase;
	return frase.replace(` a ${segno}`, ` ad ${segno}`);
}

/**
 * L'AI col suo modello, per il file della chat e per la nota all'AI nuova: «Claude (Opus 5.5)». Se il nome ha già le parentesi («Lumo (Proton)») il
 * modello entra dentro le stesse («Lumo (Proton, Apertus 1.5)»), non in una seconda.
 */
export function nomeConModello(nome: string, modello: string): string {
	const dentro = /^(.*) \((.*)\)$/.exec(nome);
	return dentro ? `${dentro[1]} (${dentro[2]}, ${modello})` : `${nome} (${modello})`;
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
