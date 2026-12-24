import { CodexCliParser } from '@reasonance/transport-contract';
import { CapturedIdCliAdapter, type CapturedCliOptions } from './captured-cli-adapter';
import { m } from '../paraglide/messages.js';

/**
 * Adapter di Codex CLI (#209, fetta 3): per-turno con thread id ASSEGNATO da codex —
 * tutta la meccanica (risoluzione differita di send(), alias per interrupt/stop) vive
 * nel generico `CapturedIdCliAdapter`; qui solo la configurazione codex.
 */
export class CodexCliAdapter extends CapturedIdCliAdapter {
	constructor(options: Pick<CapturedCliOptions, 'bridge' | 'newSessionId'> = {}) {
		super({
			cli: 'codex',
			displayName: 'Codex',
			loginHint: m.transport_codex_login_hint(),
			makeParser: (id, prefix) => new CodexCliParser(id, prefix),
			// «Ferma» va all'attore della chat (`codex app-server`, #421); col ripiego su `exec` il lato Rust spegne il processo
			interruptVia: 'interrupt',
			// un messaggio scritto mentre lavora entra subito nel turno (`turn/steer`, #396): solo col processo della chat
			midTurn: 'immediate',
			...options
		});
	}
}
