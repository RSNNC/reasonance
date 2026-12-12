/**
 * Le notifiche del sistema (#355): quando un turno finisce, si ferma per un errore o per il limite d'uso, e la finestra
 * non è in primo piano, il sistema operativo lo dice; un clic sulla notifica riporta la finestra davanti, sulla chat.
 *
 * Qui stanno **le parole** e **la richiesta**; il resto è del lato Rust (`src-tauri/src/notifiche.rs`): chi è in primo
 * piano, il limite di frequenza, la ripulita dei testi, la notifica vera e il clic. La finestra non ha il permesso di
 * mostrare notifiche da sola (`capabilities/default.json`): passa sempre da `notifica_sistema`.
 *
 * Le parole sono quelle della persona: il nome del suo lavoro (il progetto, o la chat) e che cosa è successo. **Mai il
 * testo dell'AI**: quello che l'agente scrive non entra in una notifica (la #355 lo vieta: chiunque può farci scrivere
 * ciò che vuole). Il nome del progetto lo scrive la persona; il lato Rust lo ripulisce comunque.
 *
 * Fuori dall'interfaccia: non importa niente del disegno. Fuori da Tauri (il browser di sviluppo, vitest) non fa niente:
 * l'API delle notifiche del browser è per il server (3.0.0), non per il computer.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { classificaErrore } from './chat/lavoro';
import { preferences } from './preferences.svelte';
import { registraErrore } from './registro.svelte';
import { inTauri } from './transport/cli';
import { ACCESSO_PERSO } from './transport/accesso-perso';
import { m } from './paraglide/messages.js';

/**
 * Che cosa è successo: il turno è finito, l'AI ha fatto una domanda e aspetta (#356), o si è fermato per il limite d'uso,
 * per l'accesso perso, per un errore.
 */
export type EventoNotifica = 'finito' | 'domanda' | 'limite' | 'accesso' | 'errore';

export interface DatiNotifica {
	evento: EventoNotifica;
	/** Chi lavorava, col suo nome: «Claude». */
	ai: string;
	/** Il nome del lavoro come lo conosce la persona: il progetto («Ciclofficina Rossi») o, senza, la chat. Può mancare. */
	lavoro?: string;
	/** La chat a cui riporta il clic. */
	chat: string;
	/** Per «finito»: che cosa ha fatto, in parole («2 azioni, 1 file cambiato»). Senza azioni, la risposta e basta. */
	riepilogo?: string;
}

/** Che cosa risponde il lato Rust (`notifiche::Esito`). */
export type EsitoNotifica = 'mostrata' | 'inPrimoPiano' | 'troppoPresto' | 'vuota';

/** L'evento che il lato Rust manda alla finestra al clic sulla notifica: l'id della chat da aprire. */
export const EVENTO_APRI = 'notifica-apri';

/** Per un errore del turno: il limite d'uso, l'accesso perso, o un errore qualunque (le stesse parole della scheda). */
export function eventoDiErrore(
	codice: string | undefined,
	messaggio: string
): Exclude<EventoNotifica, 'finito' | 'domanda'> {
	if (codice === ACCESSO_PERSO) return 'accesso';
	// 429 è il codice che Claude dà al limite d'uso (`api_error_status`); le altre CLI lo dicono a parole
	return codice === '429' || classificaErrore(messaggio) === 'limite' ? 'limite' : 'errore';
}

/** Le parole della notifica, per la persona: un titolo che dice chi e che cosa, un testo che dice dove e che fare. */
export function paroleDellaNotifica(d: DatiNotifica): { titolo: string; testo: string } {
	const lavoro = d.lavoro?.trim() ?? '';
	const ai = d.ai;
	switch (d.evento) {
		case 'finito':
			return {
				titolo: lavoro ? m.notifiche_finito_in({ ai, lavoro }) : m.notifiche_finito({ ai }),
				testo: d.riepilogo
					? m.notifiche_fatto_riepilogo({ riepilogo: d.riepilogo })
					: m.notifiche_risposta_pronta()
			};
		case 'domanda':
			// la domanda non entra nella notifica (è testo dell'AI, la #355 lo vieta): si dice solo che c'è e dove rispondere
			return {
				titolo: lavoro ? m.notifiche_domanda_in({ ai, lavoro }) : m.notifiche_domanda({ ai }),
				testo: m.notifiche_domanda_testo({ ai })
			};
		case 'limite':
			return {
				titolo: m.notifiche_limite_titolo({ ai }),
				testo: lavoro ? m.notifiche_limite_testo_in({ lavoro }) : m.notifiche_limite_testo()
			};
		case 'accesso':
			return {
				titolo: m.notifiche_accesso_titolo({ ai }),
				testo: lavoro ? m.notifiche_accesso_testo_in({ lavoro }) : m.notifiche_accesso_testo()
			};
		case 'errore':
			return {
				titolo: m.notifiche_errore_titolo({ ai }),
				testo: lavoro ? m.notifiche_errore_testo_in({ lavoro }) : m.notifiche_errore_testo()
			};
	}
}

/**
 * Chiede la notifica. Va chiamata senza aspettarla (`void`): se la finestra è in primo piano, se ne sono già mandate
 * troppe o se la persona le ha spente non parte niente, e il lato Rust lo dice. `null` = non chiesta (spente, o fuori da
 * Tauri) o non riuscita.
 */
export async function avvisaIlSistema(d: DatiNotifica): Promise<EsitoNotifica | null> {
	if (!inTauri() || !preferences.notifications) return null;
	const { titolo, testo } = paroleDellaNotifica(d);
	try {
		return await invoke<EsitoNotifica>('notifica_sistema', {
			richiesta: { titolo, testo, chat: d.chat }
		});
	} catch (e) {
		registraErrore(m.registro_area_notifiche(), m.notifiche_non_partita(), String(e));
		return null;
	}
}

/**
 * Ascolta il clic sulle notifiche: `apri` riceve l'id della chat. Torna la funzione che smette. Fuori da Tauri non
 * ascolta niente.
 */
export async function ascoltaIClic(apri: (chat: string) => void): Promise<() => void> {
	if (!inTauri()) return () => {};
	return listen<string>(EVENTO_APRI, (e) => {
		if (typeof e.payload === 'string' && e.payload) apri(e.payload);
	});
}
