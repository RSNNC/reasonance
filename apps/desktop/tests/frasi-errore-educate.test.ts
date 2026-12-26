import { test, expect } from 'vitest';
import it from '../messages/it.json';
import en from '../messages/en.json';

/**
 * Le frasi d'errore dell'app sono educate e professionali (il proprietario, 09/12/2026): quando qualcosa non riesce,
 * Reasonance lo dice in prima persona e dice che cosa non è riuscito, come fa già altrove («Non sono riuscito a collegare
 * Codex.», «Non riesco a leggere questa cartella.»). Non dice «Non è andata.», «Si è verificato un errore.» o «Impossibile
 * avviare Codex.»: frasi secche, senza chi e senza che cosa. Scelta fra «Non è andata.» e «Non sono riuscito a scaricare la
 * voce.»: la seconda.
 *
 * La guardia guarda le frasi intere di `messages/it.json` e `messages/en.json`, quelle che cominciano con la maiuscola: i
 * frammenti in minuscolo (il motivo dentro un'altra frase, lo stato di un passo dell'AI come «non è andata a buon fine»,
 * che ha il suo soggetto davanti) e le etichette di una parola non sono frasi d'errore dette da Reasonance. Una frase secca nuova fa cadere la
 * prova: va scritta con chi e con che cosa.
 */
const SECCHE_IT: RegExp[] = [
	/^Non è andata\b/,
	/^Non ha funzionato\b/,
	/^Si è verificato un errore\b/,
	/^Errore[.:\s]/,
	/^Impossibile\b/,
	/^(?:Operazione|Trascrizione|Lettura|Scrittura|Connessione)\s+(?:fallit[ao]|non riuscit[ao])\b/
];
const SECCHE_EN: RegExp[] = [
	/^That didn[’']t work\b/,
	/^Something went wrong\b/,
	/^It didn[’']t work\b/,
	/^Error[.:\s]/,
	/^Failed\b/,
	/^Unable to\b/,
	/^(?:Operation|Dictation|Reading|Writing|Connection)\s+failed\b/
];

const frasi = (o: Record<string, unknown>) =>
	Object.entries(o).filter(([k]) => k !== '$schema') as [string, string][];

/**
 * Le frasi lasciate apposta, ognuna con la sua ragione. **Questa va decisa dal proprietario**: la riga 9 delle parole di #398 («Impossibile scrivere nel file .env. La chiave è
 * ancora nel campo.») è la forma impersonale scelta dal secondo giudizio (n6: nella carta Claude parla in terza persona, e «Non sono riuscito…» faceva dubitare di chi parla),
 * rivista da writer e Codex il 26/12/2026; la regola del 09/12 vuole la prima persona. Finché non decide, la frase definitiva resta e la guardia la lascia passare.
 */
const ECCEZIONI: Record<string, string> = {
	chiave_errore: 'parole definitive di #398, riga 9 (forma impersonale, secondo giudizio n6)'
};

const secche = (voci: [string, string][], regole: RegExp[]) =>
	voci
		.filter(([k, t]) => !(k in ECCEZIONI) && regole.some((r) => r.test(t.trim())))
		.map(([k, t]) => `${k}: «${t}»`);

test('nessuna frase italiana dice solo che qualcosa non è andato', () => {
	expect(secche(frasi(it), SECCHE_IT)).toEqual([]);
});

test('nessuna frase inglese dice solo che qualcosa non ha funzionato', () => {
	expect(secche(frasi(en), SECCHE_EN)).toEqual([]);
});

test('la guardia trova le frasi di prima (controprova)', () => {
	const prima: [string, string][] = [
		['impostazioni_pacchetto_non_andata', 'Non è andata.'],
		['impostazioni_progetti_errore', 'Non è andata: {errore}'],
		['chat_turno_errore_generico', 'Si è verificato un errore.'],
		['chat_turno_impossibile_avviare', 'Impossibile avviare {nome}.'],
		['chat_campo_trascrizione_fallita', 'Trascrizione fallita: {motivo}']
	];
	expect(secche(prima, SECCHE_IT)).toHaveLength(prima.length);
	const primaEn: [string, string][] = [
		['impostazioni_pacchetto_non_andata', 'That didn’t work.'],
		['impostazioni_progetti_errore', 'Something went wrong: {errore}'],
		['chat_turno_errore_generico', 'Something went wrong.']
	];
	expect(secche(primaEn, SECCHE_EN)).toHaveLength(primaEn.length);
});

test('la guardia lascia stare le frasi con chi e con che cosa, e i motivi in minuscolo (controprova)', () => {
	const bene: [string, string][] = [
		['a', 'Non sono riuscito a scaricare la voce.'],
		['b', 'Non riesco a leggere questa cartella.'],
		['c', 'L’aggiornamento a {versione} non è riuscito.'],
		['d', 'lettura fallita'],
		['e', 'Nessun errore nel registro.'],
		['f', 'errore']
	];
	expect(secche(bene, SECCHE_IT)).toEqual([]);
	const beneEn: [string, string][] = [
		['a', 'I couldn’t download the voice.'],
		['b', 'The update to {versione} failed.'],
		['c', 'No errors in the log.']
	];
	expect(secche(beneEn, SECCHE_EN)).toEqual([]);
});
