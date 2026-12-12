/**
 * «Torna a prima di questa risposta» (#353): il punto di ripristino dei file del progetto, preso dal lato Rust
 * (`ripristino.rs`) prima di ogni turno, per tutte le AI. Qui: le chiamate, le frasi per la persona e la nota per il
 * modello.
 */
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../transport/cli';
import { dimentica } from './apri';
import { m } from '../paraglide/messages.js';

/** Che cosa cambia tornando a un punto, dal punto di vista di adesso (`ripristino.rs::Piano`). */
export interface Piano {
	/** Cambiati dopo il punto: tornano com'erano. */
	tornano: string[];
	/** Cancellati dopo il punto: si rimettono. */
	rimessi: string[];
	/** Nati dopo il punto: si tolgono. */
	tolti: string[];
	/** Troppo grandi per il punto: restano come sono adesso. */
	nonTornano: string[];
}

export interface Foto {
	punto: string | null;
	/** Perché il punto non c'è, a parole («la cartella ha più di 100.000 file»). */
	perche: string | null;
}

export interface Ripristinato {
	/** Il punto di com'era subito prima: tornarci annulla il ripristino. */
	annulla: string;
	piano: Piano;
}

/**
 * Un ritorno a prima della risposta (#381: la storia della chat lo racconta, con «Annulla il ritorno» che resta). L'ora è
 * del dispositivo della persona: `Date.now()` nel momento in cui il ritorno succede, mai un'ora che arriva dal modello.
 */
export interface Ritorno {
	at: number;
	/** Il punto di com'era subito prima del ritorno: tornarci lo annulla. Assente nei ritorni della prima #353. */
	annulla?: string;
	/** Che cosa è cambiato, a parole (`esitoInParole`). */
	esito?: string;
	/**
	 * I file che il ritorno ha cambiato (tornati, rimessi, tolti): serve a sapere se annullarlo rimette solo quelli
	 * (`soloIlRitorno`). Assente nei ritorni di prima della #392: lì conta solo se sono arrivate risposte dopo.
	 */
	file?: string[];
	/** Quando lo si è annullato (ora del dispositivo). */
	annullato?: number;
}

/** Ciò che la risposta ricorda del suo punto (`UiMessage.ripristino`). */
export interface RicordoRipristino {
	/** Il punto di prima del turno. */
	punto: string;
	/** Quanti file ha cambiato la risposta (cambiati, nati, cancellati). */
	cambiati: number;
	/**
	 * Il conto non è ancora fatto, o non è riuscito: `cambiati: 0` non vuol dire «nessuno» (`chat/fermato.ts`). Si toglie quando
	 * il conto c'è.
	 */
	senzaConto?: boolean;
	/** I ritorni a prima di questa risposta, in ordine (#381). */
	ritorni?: Ritorno[];
	/** Prima della #381: quando si è tornati a prima della risposta, senza poterlo annullare dopo. Si legge come un ritorno. */
	tornato?: number;
}

/** I ritorni di una risposta, compreso quello delle chat della prima #353 (`tornato`). */
export function ritorniDi(r: RicordoRipristino | undefined): Ritorno[] {
	if (!r) return [];
	if (r.ritorni?.length) return r.ritorni;
	return r.tornato ? [{ at: r.tornato }] : [];
}

/** Il ritorno che vale adesso: l'ultimo, se non è stato annullato. */
export function ritornoInCorso(r: RicordoRipristino | undefined): Ritorno | undefined {
	const ultimo = ritorniDi(r).at(-1);
	return ultimo && !ultimo.annullato ? ultimo : undefined;
}

/**
 * Le risposte i cui file un ritorno ha tolto: la risposta a cui si è tornati a prima, e tutte quelle dopo di lei che c'erano già
 * quando si è tornati. Quelle arrivate dopo il ritorno hanno lavorato sulla cartella com'è adesso e valgono. Chi descrive la
 * cartella com'è adesso («Il lavoro com'è adesso», i file nuovi dell'albero) non conta i file di queste risposte (c P19).
 */
export function risposteTornateIndietro(
	messaggi: readonly {
		role: string;
		at?: number | undefined;
		ripristino?: RicordoRipristino | undefined;
	}[]
): Set<number> {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- insieme di lavoro, non stato dell'interfaccia
	const fuori = new Set<number>();
	messaggi.forEach((m, i) => {
		const r = ritornoInCorso(m.ripristino);
		if (!r) return;
		for (let j = i; j < messaggi.length; j++)
			if (messaggi[j]!.role === 'assistant' && (j === i || (messaggi[j]!.at ?? 0) <= r.at))
				fuori.add(j);
	});
	return fuori;
}

/** Aggiunge un ritorno alla risposta (le chat della prima #353 passano alla lista). */
export function ricordaIlRitorno(r: RicordoRipristino, ritorno: Ritorno): void {
	r.ritorni = [...ritorniDi(r), ritorno];
	delete r.tornato;
}

/** Il punto c'è solo nell'app vera, con una cartella di progetto. */
export const siPuo = (cartella: string | undefined): cartella is string => !!cartella && inTauri();

export const fotografa = (cartella: string) => invoke<Foto>('ripristino_fotografa', { cartella });
export const anteprima = (cartella: string, punto: string) =>
	invoke<Piano>('ripristino_anteprima', { cartella, punto });

/** Torna al punto; dopo, il Codice rilegge i file. */
export async function applica(cartella: string, punto: string): Promise<Ripristinato> {
	try {
		return await invoke<Ripristinato>('ripristino_applica', { cartella, punto });
	} finally {
		fileCambiati.giro++;
		dimentica();
	}
}

/** Cresce quando i file del progetto cambiano sotto al Codice (un ripristino): l'albero e il file aperto si rileggono. */
export const fileCambiati = $state({ giro: 0 });

/** Quanti file cambiano. */
export const quanti = (p: Piano) => p.tornano.length + p.rimessi.length + p.tolti.length;

/** I file che un piano cambia (tornano, si rimettono, si tolgono), ognuno una volta. */
export const fileDelPiano = (p: Piano): string[] =>
	[...p.tornano, ...p.rimessi, ...p.tolti].filter((f, i, tutti) => tutti.indexOf(f) === i);

/**
 * Annullare un ritorno rimette solo ciò che il ritorno aveva cambiato? Sì quando il piano per tornare a com'era subito
 * prima ha dei file e sono tutti fra quelli del ritorno: nient'altro è cambiato dopo (una risposta arrivata dopo, un file
 * toccato a mano). In quel caso annullare non butta via lavoro e può agire subito; altrimenti prima si dice che cosa
 * tornerebbe (#392, la conferma sta nella riga del ritorno). Un piano vuoto non è «solo il ritorno»: non c'è niente da
 * rimettere e la riga lo dice.
 */
export function soloIlRitorno(piano: Piano, fileDelRitorno: readonly string[]): boolean {
	const cambiano = fileDelPiano(piano);
	return cambiano.length > 0 && cambiano.every((f) => fileDelRitorno.includes(f));
}

/** Una riga della conferma: la frase, e i nomi dei file (al massimo `MOSTRATI`, poi «e altri N»). */
export interface Riga {
	frase: string;
	nomi: string[];
	altri: number;
}
const MOSTRATI = 3;

function riga(lista: string[], uno: string, tanti: (n: number) => string): Riga | null {
	if (!lista.length) return null;
	return {
		frase: lista.length === 1 ? uno : tanti(lista.length),
		nomi: lista.slice(0, MOSTRATI),
		altri: Math.max(0, lista.length - MOSTRATI)
	};
}

/** Che cosa succede, a parole, una riga per tipo di cambiamento. */
export function pianoInParole(p: Piano): Riga[] {
	return [
		riga(p.tornano, m.file_ripristino_tornano_uno(), (n) => m.file_ripristino_tornano_molti({ n })),
		riga(p.tolti, m.file_ripristino_tolti_uno(), (n) => m.file_ripristino_tolti_molti({ n })),
		riga(p.rimessi, m.file_ripristino_rimessi_uno(), (n) => m.file_ripristino_rimessi_molti({ n })),
		riga(p.nonTornano, m.file_ripristino_non_tornano_uno(), (n) =>
			m.file_ripristino_non_tornano_molti({ n })
		)
	].filter((r): r is Riga => r !== null);
}

/** L'esito, in una frase per l'avviso: «2 file tornati com'erano, 1 file nuovo tolto.» */
export function esitoInParole(p: Piano): string {
	const n = (
		lista: string[],
		uno: (i: { n: number }) => string,
		tanti: (i: { n: number }) => string
	) => (lista.length ? (lista.length === 1 ? uno : tanti)({ n: lista.length }) : '');
	const parti = [
		n(p.tornano, m.file_ripristino_esito_tornati_uno, m.file_ripristino_esito_tornati_molti),
		n(p.tolti, m.file_ripristino_esito_tolti_uno, m.file_ripristino_esito_tolti_molti),
		n(p.rimessi, m.file_ripristino_esito_rimessi_uno, m.file_ripristino_esito_rimessi_molti)
	].filter(Boolean);
	return parti.length
		? m.file_ripristino_esito_elenco({ elenco: parti.join(', ') })
		: m.file_ripristino_esito_gia_come_prima();
}

/**
 * La nota per il modello, al messaggio dopo un ripristino (in inglese: verso i modelli si parla inglese, CLAUDE.md).
 * Non è della persona: lo dice, e dice di rileggere i file prima di contare su ciò che aveva cambiato.
 */
const doveNota = (domanda: string) => {
	const prima = domanda.replace(/\s+/g, ' ').trim();
	const breve = prima.length > 120 ? `${prima.slice(0, 117)}…` : prima;
	return breve ? ` before your reply to "${breve}"` : ' before one of your earlier replies';
};

export function notaPerIlModello(domanda: string): string {
	const dove = doveNota(domanda);
	return (
		`[Note from Reasonance, not written by the user: the user restored the project files to how they were${dove}. ` +
		'Every file change made after that point is gone. Do not assume your earlier edits are still there: read the files ' +
		'again before relying on them.]'
	);
}

/**
 * La nota per il modello quando la persona annulla un ritorno di cui il modello era già stato avvisato (#381): i file sono
 * di nuovo come prima del ritorno, comprese le modifiche che il ritorno aveva tolto.
 */
export function notaRitornoAnnullato(domanda: string): string {
	return (
		`[Note from Reasonance, not written by the user: the user undid the earlier restore of the project files to how ` +
		`they were${doveNota(domanda)}. The files are back to how they were before that restore, including the edits it ` +
		'had removed. Read the files again before relying on them.]'
	);
}
