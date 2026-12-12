/**
 * Righe di CONTROLLO del loop agentico API-diretta (envelope `__reasonance`).
 *
 * Nel trasporto API-diretta il loop `tool_use → esegui → tool_result` vive lato Rust
 * (issue #102, Fetta B). Alcuni eventi NON vengono dal provider ma dal nostro
 * orchestratore: il risultato di un tool che abbiamo eseguito noi, un messaggio di
 * stato, o la chiusura forzata del turno (cap iterazioni). Il provider non ha un
 * evento SSE per questi, quindi Rust li emette come righe JSON con la chiave
 * `__reasonance` e il frontend le intercetta PRIMA del parser del provider.
 *
 * Le righe SSE dei provider non contengono mai `__reasonance`: nessun falso positivo.
 * Come i parser, `parseControlLine` non lancia mai: input non valido → `null` (→ la
 * riga prosegue verso il parser del provider).
 */
import type { AgentEvent } from './events';

/**
 * Decodifica una riga di controllo in 0+ `AgentEvent`. Ritorna `null` se la riga NON
 * è una control-line (va passata al parser del provider). `nextId` genera l'id
 * univoco dell'evento nella sessione.
 */
export function parseControlLine(
	line: string,
	sessionId: string,
	nextId: () => string
): AgentEvent[] | null {
	const s = line.trim();
	if (!s || s[0] !== '{') return null;
	let raw: Record<string, unknown>;
	try {
		raw = JSON.parse(s) as Record<string, unknown>;
	} catch {
		return null;
	}
	const kind = raw.__reasonance;
	if (typeof kind !== 'string') return null;
	switch (kind) {
		case 'tool_result':
			return [
				{
					type: 'tool_result',
					id: nextId(),
					sessionId,
					toolUseId: typeof raw.toolUseId === 'string' ? raw.toolUseId : '',
					output: typeof raw.output === 'string' ? raw.output : '',
					isError: raw.isError === true
				}
			];
		case 'status':
			return [
				{
					type: 'status',
					id: nextId(),
					sessionId,
					message: typeof raw.message === 'string' ? raw.message : ''
				}
			];
		case 'done':
			return [
				{
					type: 'done',
					id: nextId(),
					sessionId,
					status: raw.status === 'error' ? 'error' : raw.status === 'cancelled' ? 'cancelled' : 'ok'
				}
			];
		case 'context_window': {
			// Finestra di contesto del modello (trasporto API): alimenta l'indicatore #61. La
			// mandiamo come `usage` con soli 0 token: aggiorna la finestra senza toccare l'usato.
			const cw = typeof raw.contextWindow === 'number' ? raw.contextWindow : 0;
			return cw > 0
				? [
						{
							type: 'usage',
							id: nextId(),
							sessionId,
							inputTokens: 0,
							outputTokens: 0,
							contextWindow: cw
						}
					]
				: null;
		}
		default:
			return null; // envelope sconosciuto: ignoralo (resilienza)
	}
}
