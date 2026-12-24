import type {
	Adapter,
	AgentEventListener,
	MidTurnMessage,
	MidTurnMode,
	MidTurnOutcome,
	SendOptions,
	Unsubscribe,
	WithdrawOutcome
} from '@reasonance/transport-contract';
import { m } from '../paraglide/messages.js';

/** I trasporti disponibili (#209): claude (canale `subscription`, nome storico),
 *  API-diretta, e le altre CLI per id (una per ricetta). */
export interface TransportTable {
	readonly subscription: Adapter;
	readonly api: Adapter;
	readonly clis?: Partial<Record<string, Adapter>>;
}

/**
 * Smista ogni sessione al trasporto giusto (FR1.1): le sessioni NUOVE seguono il
 * `channel` scelto per quel turno (`api` = chiave API, `cli` = altra CLI locale,
 * altrimenti claude); quelle già avviate restano sul trasporto dove sono nate.
 *
 * Un id di sessione appartiene a un trasporto solo, e non va mai a un altro (#345): una chat può passare da un'AI a un'altra, e
 * l'id di Claude dato a Codex diventerebbe un `--resume` di una sessione che Codex non ha. Se per un id si sa dove è nata (in
 * questa vita dell'app) e il turno chiede un trasporto diverso, quell'id non è di chi lo riceve: la sessione parte nuova sul
 * trasporto chiesto. Dopo un riavvio la memoria è vuota e il trasporto non può saperlo: lì è chi chiama (la chat, che ricorda una
 * sessione per ogni AI: `sessioniAi.ts`) a non dare mai l'id di un'AI a un'altra.
 */
export class SwitchingAdapter implements Adapter {
	private readonly routes = new Map<string, Adapter>();

	constructor(private readonly transports: TransportTable) {}

	onEvent(listener: AgentEventListener): Unsubscribe {
		const offs = this.all().map((a) => a.onEvent(listener));
		return () => {
			for (const off of offs) off();
		};
	}

	async send(options: SendOptions): Promise<string> {
		const known = options.sessionId ? this.routes.get(options.sessionId) : undefined;
		// il turno non dice dove vuole andare (un chiamante senza `channel`): vale dove l'id è nato, come sempre
		const chiede = options.channel === undefined ? undefined : this.pick(options);
		if (known && chiede && known !== chiede) {
			// l'id è di un altro trasporto: non si porta qui
			const { sessionId: _altrui, ...senza } = options;
			const sessionId = await chiede.send(senza);
			this.routes.set(sessionId, chiede);
			return sessionId;
		}
		const target = known ?? chiede ?? this.pick(options);
		const sessionId = await target.send(options);
		this.routes.set(sessionId, target);
		return sessionId;
	}

	async interrupt(
		sessionId: string,
		options?: { readonly dropQueued?: boolean; readonly sendNow?: string }
	): Promise<void> {
		const target = this.routes.get(sessionId) ?? this.transports.subscription;
		await target.interrupt(sessionId, options);
	}

	/** Che cosa farebbe la CLI di questa sessione con un messaggio scritto mentre lavora (#396): lo dice il trasporto dove la sessione è nata. */
	midTurn(sessionId: string | undefined): MidTurnMode {
		const target = sessionId ? this.routes.get(sessionId) : undefined;
		return target?.midTurn?.(sessionId) ?? 'after-turn';
	}

	async steer(message: MidTurnMessage): Promise<MidTurnOutcome> {
		const target = this.routes.get(message.sessionId);
		return target?.steer ? target.steer(message) : 'no-turn';
	}

	async withdraw(sessionId: string, messageId: string): Promise<WithdrawOutcome> {
		const target = this.routes.get(sessionId);
		return target?.withdraw ? target.withdraw(sessionId, messageId) : 'closed';
	}

	async stop(sessionId: string): Promise<void> {
		const target = this.routes.get(sessionId) ?? this.transports.subscription;
		await target.stop(sessionId);
	}

	private pick(options: SendOptions): Adapter {
		if (options.channel === 'api') return this.transports.api;
		if (options.channel === 'cli') {
			const cli = this.transports.clis?.[options.cli ?? ''];
			if (!cli) {
				throw new Error(
					m.transport_cli_non_disponibile({ cli: options.cli ?? m.transport_cli_senza_id() })
				);
			}
			return cli;
		}
		return this.transports.subscription;
	}

	private all(): Adapter[] {
		return [
			this.transports.subscription,
			this.transports.api,
			...Object.values(this.transports.clis ?? {}).filter((a): a is Adapter => a != null)
		];
	}
}
