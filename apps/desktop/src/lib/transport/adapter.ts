import { MockAdapter, type Adapter } from '@reasonance/transport-contract';
import type { TransportRecipe } from '@reasonance/addon-contract';
import { inTauri, type CliId } from './cli';
import { RICETTE, ricetta } from './recipes';
import { TauriAdapter } from './tauri-adapter';
import { ApiAdapter } from './api-adapter';
import { AntigravityCliAdapter } from './antigravity-adapter';
import { CodexCliAdapter } from './codex-adapter';
import { OpencodeCliAdapter } from './opencode-adapter';
import { SwitchingAdapter, type TransportTable } from './switching-adapter';

/**
 * Sceglie l'adapter giusto: dentro Tauri i trasporti reali (le CLI + API-diretta, FR1.1) smistati per sessione dal
 * `channel` del turno; in browser-dev il MockAdapter (così la chat resta giocabile senza Rust).
 *
 * Le CLI sono quelle delle ricette (#296 F1), ciascuna col lettore del suo dialetto: prima la tabella era scritta qui
 * a mano, e Qoder c'era nel menu ma non qui (#298, «Trasporto CLI non disponibile: qoder»).
 */
export function createAdapter(): Adapter {
	if (!inTauri()) return new MockAdapter({ chunkDelayMs: 28 });
	return new SwitchingAdapter(trasportiDalleRicette());
}

/** La tabella dei trasporti: uno per ogni ricetta, più il canale API. */
export function trasportiDalleRicette(): TransportTable {
	const clis: Record<string, Adapter> = {};
	for (const r of RICETTE) if (r.cliId !== 'claude') clis[r.cliId] = adattatoreDi(r);
	return {
		// Claude ha il canale storico `subscription`
		subscription: adattatoreDi(ricetta('claude')),
		api: new ApiAdapter(),
		clis
	};
}

/** Il trasporto di una CLI, dal dialetto della sua ricetta. */
function adattatoreDi(r: TransportRecipe): Adapter {
	switch (r.dialect) {
		case 'claude-stream-json':
			// claude e le CLI che parlano il suo stream-json (qwen, fork di Gemini CLI che lo imita; qoder): un processo vivo, turni in stream-json sullo stdin. Dove il protocollo di
			// controllo non è garantito (qwen, qoder) «Ferma» uccide il processo e il modello cambia per riavvio (#350).
			return new TauriAdapter({
				cli: r.cliId as CliId,
				displayName: r.presentation.productName,
				interruptStyle: r.interrupt === 'kill' ? 'kill' : 'control',
				modelSwitch: r.modelSwitch === 'restart' ? 'riavvio' : 'control',
				// un messaggio scritto mentre lavora (#396): la ricetta dice che cosa fa la CLI; il processo vivo conferma
				midTurn: r.midTurn ?? 'after-turn'
			});
		case 'antigravity-cli':
			return new AntigravityCliAdapter();
		case 'codex-cli':
			return new CodexCliAdapter();
		case 'opencode-cli':
			return new OpencodeCliAdapter();
	}
}
