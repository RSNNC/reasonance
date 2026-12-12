/**
 * Il motore del login di una CLI dal lato dell'interfaccia (#200): i comandi Rust di `login.rs` dietro un'interfaccia
 * sola, così la finestra «Collega» non sa se sta parlando con l'app vera o con il banco di prova (che finge gli eventi).
 *
 * I passi li dichiara la ricetta di ogni CLI (`login.methods`), li disegna il nucleo: la finestra non sa niente di
 * Claude o di Codex, sa solo i quattro modi (`link-code`, `link-wait`, `api-key`, `terminal`).
 */
import { Channel, invoke } from '@tauri-apps/api/core';

import type { CliId } from '@reasonance/addon-contract';
import { openExternal } from '../chat/markdown';
import { accessoCli, type CliAccess } from './cli';

/** Quello che arriva mentre il login va avanti (l'enum `LoginEvent` di Rust). */
export type EventoLogin =
	| { kind: 'link'; url: string }
	| { kind: 'codeRequested' }
	| { kind: 'line'; text: string }
	| { kind: 'exit'; code: number | null };

export interface MotoreLogin {
	/**
	 * Lancia il comando di login della CLI; gli eventi arrivano in `suEvento`. Restituisce l'id per rispondere. Con
	 * `profilo` (#373) l'accesso va nella cartella di quell'account aggiunto, non in quella di sempre.
	 */
	avvia(
		cli: CliId,
		metodo: string,
		suEvento: (e: EventoLogin) => void,
		profilo?: string | null
	): Promise<string>;
	/** Scrive il codice incollato sullo stdin della CLI. */
	rispondi(id: string, testo: string): Promise<void>;
	/** Ferma il login (e tutti i processi che ha aperto). */
	annulla(id: string): Promise<void>;
	/** Una chiave: data alla CLI o tenuta nel portachiavi, secondo la ricetta. Rifiuta con le parole della CLI. */
	chiave(
		cli: CliId,
		metodo: string,
		chiave: string,
		scelta: string | null,
		profilo?: string | null
	): Promise<void>;
	/** Apre il terminale del sistema con il comando della ricetta. Rifiuta se non trova un terminale. */
	terminale(cli: CliId, metodo: string, profilo?: string | null): Promise<void>;
	/** L'accesso c'è? (`cli_access`, mai un messaggio al modello) Di un account aggiunto, se c'è `profilo`. */
	accesso(cli: CliId, profilo?: string | null): Promise<CliAccess>;
	/** Apre la pagina d'accesso nel browser del sistema. */
	apriLink(url: string): Promise<void>;
}

/** Il motore dell'app vera: i comandi Tauri. */
export const motoreTauri: MotoreLogin = {
	async avvia(cli, metodo, suEvento, profilo) {
		const canale = new Channel<EventoLogin>();
		canale.onmessage = suEvento;
		return invoke<string>('cli_login_start', {
			cli,
			method: metodo,
			...(profilo ? { profile: profilo } : {}),
			onEvent: canale
		});
	},
	rispondi: (id, testo) => invoke('cli_login_answer', { id, text: testo }),
	annulla: (id) => invoke('cli_login_cancel', { id }),
	chiave: (cli, metodo, chiave, scelta, profilo) =>
		invoke('cli_login_key', {
			cli,
			method: metodo,
			key: chiave,
			choice: scelta,
			...(profilo ? { profile: profilo } : {})
		}),
	terminale: (cli, metodo, profilo) =>
		invoke('cli_login_terminal', { cli, method: metodo, ...(profilo ? { profile: profilo } : {}) }),
	accesso: accessoCli,
	apriLink: openExternal
};

/** L'ultima riga che la CLI ha scritto e che dice qualcosa: le sue parole quando qualcosa non va. */
export function ultimaRiga(righe: readonly string[]): string | null {
	for (let i = righe.length - 1; i >= 0; i--) {
		const r = righe[i]?.trim();
		if (r) return r;
	}
	return null;
}
