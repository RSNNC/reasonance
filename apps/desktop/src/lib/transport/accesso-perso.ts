/**
 * L'accesso perso a metà chat (#200, passo 4): ogni CLI dice a modo suo che il suo login è scaduto o manca («Not logged
 * in · Please run /login», «401 Unauthorized», «Please set an Auth method»…). Le frasi le dichiara la sua ricetta
 * (`access.lostSigns`); i trasporti le cercano solo nei messaggi d'errore, nelle righe di stato e nello stderr, mai nel
 * testo del modello (che può parlare di login senza averlo perso).
 *
 * Quando ne riconoscono una fermano il turno (Codex altrimenti riprova per minuti, «Reconnecting… 2/5») e mandano un
 * errore con il codice `access_lost`: la chat lo dice con le parole della persona e offre «Collega».
 */
import type { AgentEvent } from '@reasonance/transport-contract';
import type { CliId } from './cli';
import { ricetta } from './recipes';

/** Il codice dell'errore che la chat riconosce. */
export const ACCESSO_PERSO = 'access_lost';

/** I segni dell'accesso perso di una CLI, dalla sua ricetta (nessuno se la ricetta non li dichiara). */
export function segniDi(cli: CliId): RegExp[] {
	return (ricetta(cli).access?.lostSigns ?? []).map((s) => new RegExp(s, 'i'));
}

/** Il testo dice che l'accesso è perso? */
export function dice(segni: readonly RegExp[], testo: string): boolean {
	return segni.length > 0 && segni.some((s) => s.test(testo));
}

/** Il testo da controllare di un evento: solo errori e stato, mai il testo del modello. */
export function testoDaControllare(e: AgentEvent): string | null {
	if (e.type === 'error') return e.message;
	if (e.type === 'status') return e.message;
	return null;
}

/** I due eventi che chiudono il turno quando l'accesso è perso: l'errore riconoscibile e la fine. */
export function eventiAccessoPerso(sessionId: string, testo: string): AgentEvent[] {
	return [
		{
			type: 'error',
			id: `${sessionId}-accesso-perso`,
			sessionId,
			code: ACCESSO_PERSO,
			message: testo.trim()
		},
		{ type: 'done', id: `${sessionId}-accesso-perso-fine`, sessionId, status: 'error' }
	];
}
