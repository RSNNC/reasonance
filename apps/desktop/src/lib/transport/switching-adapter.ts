import type {
	Adapter,
	AgentEventListener,
	SendOptions,
	Unsubscribe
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
 * altrimenti claude); quelle già avviate restano sul trasporto dove sono nate —
 * così una chat non cambia mai trasporto a metà (il modello è fisso per chat).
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
		const target = known ?? this.pick(options);
		const sessionId = await target.send(options);
		this.routes.set(sessionId, target);
		return sessionId;
	}

	async interrupt(sessionId: string): Promise<void> {
		const target = this.routes.get(sessionId) ?? this.transports.subscription;
		await target.interrupt(sessionId);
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
