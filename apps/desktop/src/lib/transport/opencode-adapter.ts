import { OpencodeCliParser } from '@reasonance/transport-contract';
import { CapturedIdCliAdapter, type CapturedCliOptions } from './captured-cli-adapter';
import { m } from '../paraglide/messages.js';

/**
 * Adapter di opencode (#209, fetta 4): per-turno, session id `ses_…` assegnato da
 * opencode e catturato dagli eventi; ripresa con `run -s <ses_id>`. `exitZeroIsOk`:
 * la CLI può uscire con 0 PRIMA dell'ultimo step_finish (quirk noto) → turno ok.
 */
export class OpencodeCliAdapter extends CapturedIdCliAdapter {
	constructor(options: Pick<CapturedCliOptions, 'bridge' | 'newSessionId'> = {}) {
		super({
			cli: 'opencode',
			displayName: 'opencode',
			loginHint: m.transport_opencode_login_hint(),
			makeParser: (id, prefix) => new OpencodeCliParser(id, prefix),
			exitZeroIsOk: true,
			...options
		});
	}
}
