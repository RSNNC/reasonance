/**
 * La coda dei messaggi di Claude Code (#396): i campi che la CLI descrive come `@internal` (possono cambiare da una versione
 * all'altra senza avviso) e che Reasonance legge. **Si leggono qui e solo qui**; il lato Rust li scrive in `claude_coda.rs`
 * (l'`uuid` del messaggio, `cancel_async_message`, `interrupt` con `cancel_queued`, `priority`). Provati dal vivo il 24/12/2026 su Claude
 * Code 2.1.357 (`reasonance-interno`, `396-dal-vivo`):
 *
 *   {"type":"command_lifecycle","command_uuid":"<uuid>","state":"queued"|"started"|"completed"|"cancelled"}
 *   {"type":"system","subtype":"status","status":"requesting","user_message_uuids":["<uuid>", …]}
 *   {"type":"system","subtype":"init","capabilities":["msg_lifecycle_v1","interrupt_cancel_queued_v1", …]}
 *
 * - `command_lifecycle` arriva solo per i messaggi che hanno un `uuid`: l'app lo mette a ogni messaggio scritto mentre l'AI lavora.
 *   `started` è il momento in cui la CLI lo prende: nello stesso turno, dopo il risultato dello strumento in corso, o come turno nuovo
 *   se l'altro è già finito (il `result` è arrivato prima).
 * - `system/status requesting` elenca, a ogni richiesta al modello, gli `uuid` dei messaggi che quella richiesta contiene: dice la stessa
 *   cosa di `started` da un altro lato, e basta a sapere che un messaggio è stato letto se una versione toglie `command_lifecycle`.
 * - `queued_turn_count` del `result` vale sempre 0: **non si usa**.
 * - `system/status` arriva solo se la CLI parte con `--include-partial-messages` (come la ricetta di Claude): senza, restano `command_lifecycle` e `init`.
 *
 * Se una versione della CLI toglie questi segni, `codaDisponibile` lo dice (guarda le `capabilities` di `system/init`) e la chat tiene la
 * fila da sé: il messaggio parte quando il turno finisce, come per le CLI che prendono un messaggio per volta (`midTurn: "after-turn"`).
 * `apps/desktop/e2e-tauri/strumenti/controlla-coda-claude.mjs` lo chiede alla CLI installata.
 */
import type { MessageEvent } from './events';

/** Le capacità di `system/init` senza le quali la chat non si fida della coda della CLI: la fila, il suo ritiro, e «manda ora». Se ne manca una la fila la tiene Reasonance, mai un misto. */
export const CAPACITA_CODA = [
	'msg_lifecycle_v1',
	'interrupt_cancel_queued_v1',
	'interrupt_send_now_v1'
] as const;

/** La CLI dice di saper tenere in fila e ritirare un messaggio? `capabilities` è l'elenco di `system/init`. */
export function codaDisponibile(capabilities: ReadonlySet<string>): boolean {
	return CAPACITA_CODA.every((c) => capabilities.has(c));
}

const STATI = new Set(['queued', 'started', 'completed', 'cancelled']);

interface Riga {
	type?: string;
	subtype?: string;
	command_uuid?: unknown;
	state?: unknown;
	status?: unknown;
	user_message_uuids?: unknown;
	capabilities?: unknown;
}

/** Le capacità che `system/init` dichiara (vuoto se la riga non le porta). */
export function capacitaDiInit(raw: Riga): string[] {
	return Array.isArray(raw.capabilities)
		? raw.capabilities.filter((c): c is string => typeof c === 'string')
		: [];
}

/** `command_lifecycle`: lo stato di un messaggio, o niente se la riga non è ciò che ci si aspetta. */
export function eventoDelCiclo(
	raw: Riga,
	sessionId: string,
	id: () => string
): MessageEvent | undefined {
	if (typeof raw.command_uuid !== 'string' || !raw.command_uuid) return undefined;
	if (typeof raw.state !== 'string' || !STATI.has(raw.state)) return undefined;
	return {
		type: 'message',
		id: id(),
		sessionId,
		messageId: raw.command_uuid,
		state: raw.state as MessageEvent['state']
	};
}

/** I messaggi che una richiesta al modello contiene (`system/status requesting`). */
export function messaggiDellaRichiesta(raw: Riga): string[] {
	if (raw.status !== 'requesting' || !Array.isArray(raw.user_message_uuids)) return [];
	return raw.user_message_uuids.filter((u): u is string => typeof u === 'string' && u !== '');
}
