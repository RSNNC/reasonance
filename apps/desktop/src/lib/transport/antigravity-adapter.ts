import { AntigravityCliParser } from '@reasonance/transport-contract';
import { CapturedIdCliAdapter, type CapturedCliOptions } from './captured-cli-adapter';
import { m } from '../paraglide/messages.js';

/**
 * Adapter di Antigravity CLI (#359): un processo per turno, con l'id della conversazione ASSEGNATO da agy (`init`) e
 * catturato dal parser; la ripresa è `--conversation <id>`. Tutta la meccanica (send() risolto con l'id vero, alias
 * per «Ferma», la chat il cui primo turno è fallito che riparte nuova) vive nel generico `CapturedIdCliAdapter`.
 * «Ferma» uccide il processo: la conversazione resta e si riprende (verificato dal vivo su agy 1.5.0).
 */
export class AntigravityCliAdapter extends CapturedIdCliAdapter {
	constructor(options: Pick<CapturedCliOptions, 'bridge' | 'newSessionId'> = {}) {
		super({
			cli: 'antigravity',
			displayName: 'Antigravity',
			loginHint: m.transport_antigravity_login_hint(),
			makeParser: (id, prefix) => new AntigravityCliParser(id, prefix),
			...options
		});
	}
}
