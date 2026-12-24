import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	MidTurnMessage,
	MidTurnMode,
	MidTurnOutcome,
	SendOptions,
	Unsubscribe
} from '@reasonance/transport-contract';
import { tauriBridge, type AgentLine, type TauriBridge } from './tauri-adapter';
import { dice, eventiAccessoPerso, segniDi, testoDaControllare } from './accesso-perso';
import { conAzione } from './azioni';
import { m } from '../paraglide/messages.js';
import { registra } from '../registro.svelte';

/** Il contratto minimo del parser per le CLI a id-catturato (antigravity, codex, opencode). */
export interface CapturedIdParser {
	push(line: string): AgentEvent[];
	/** l'id di sessione ASSEGNATO dalla CLI, appena noto dagli eventi. */
	threadId(): string | null;
	plainOutput(): string | undefined;
	isTurnDone(): boolean;
}

export interface CapturedCliOptions {
	readonly cli: 'antigravity' | 'codex' | 'opencode';
	readonly displayName: string;
	/** suggerimento nel messaggio d'errore quando la CLI muore senza risultato. */
	readonly loginHint: string;
	readonly makeParser: (provisionalId: string, turnPrefix: string) => CapturedIdParser;
	/** true (opencode): exit 0 senza `done` = turno comunque riuscito (bug noto della CLI
	 *  che può uscire prima dell'ultimo evento) → done ok, non un errore spaventoso. */
	readonly exitZeroIsOk?: boolean;
	/** Come si ferma il turno: `stop` (di serie) spegne il processo del turno; `interrupt` (Codex, #421) lo chiede al lato
	 *  Rust, che lo dà all'attore della chat (`turn/interrupt`) o, col ripiego su `exec`, spegne il processo. */
	readonly interruptVia?: 'stop' | 'interrupt';
	/** Che cosa fa la CLI con un messaggio scritto mentre lavora, secondo la sua ricetta (#396). `immediate` (Codex) vale solo col processo che
	 *  resta per tutta la chat: col ripiego su `exec` il messaggio aspetta la fine del turno. Di serie `after-turn`. */
	readonly midTurn?: MidTurnMode;
	readonly bridge?: TauriBridge;
	readonly newSessionId?: () => string;
}

interface TurnState {
	readonly parser: CapturedIdParser;
	inFlight: boolean;
	interrupted: boolean;
	settle: (sessionId: string) => void;
	settled: boolean;
	/** La CLI ha detto di aver perso l'accesso (#200). */
	accessoPerso: boolean;
	/** Il turno riprende una conversazione che la CLI conosceva già (#442). */
	ripreso: boolean;
	/** Il turno va con `exec` e non col processo della chat (#421): un messaggio scritto adesso non ha dove entrare (#396). */
	ripiego: boolean;
}

/**
 * Adapter per-turno delle CLI che ASSEGNANO loro il session id (#209: codex `thread_id`,
 * opencode `ses_…`; #359: antigravity `conversation_id`): il processo parte con una chiave provvisoria, `send()` si risolve
 * con l'id vero appena gli eventi lo rivelano (è quello persistito e passato al resume),
 * e una mappa alias id-vero→chiave-processo fa arrivare interrupt/stop al processo giusto.
 */
export class CapturedIdCliAdapter implements Adapter {
	private readonly listeners = new Set<AgentEventListener>();
	private readonly turns = new Map<string, TurnState>();
	private readonly alias = new Map<string, string>();
	private readonly turnCount = new Map<string, number>();
	private readonly bridge: TauriBridge;
	private readonly newSessionId: () => string;
	/** Come questa CLI dice di aver perso l'accesso (la sua ricetta). */
	private readonly segni: RegExp[];
	/** Chiavi di turni finiti prima che la CLI assegnasse un id: per lei la conversazione non esiste, quindi il turno
	 *  dopo ne apre una nuova invece di riprenderla (#200). */
	private readonly nonAvviate = new Set<string>();
	/** I ripieghi già scritti nel registro (#421): uno per motivo, non uno per messaggio. */
	private readonly ripieghi = new Set<string>();

	constructor(private readonly opts: CapturedCliOptions) {
		this.bridge = opts.bridge ?? tauriBridge;
		this.newSessionId = opts.newSessionId ?? (() => crypto.randomUUID());
		this.segni = segniDi(opts.cli);
	}

	onEvent(listener: AgentEventListener): Unsubscribe {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	async send(options: SendOptions): Promise<string> {
		// Ripresa: la chiave di processo È l'id catturato (va al resume della CLI).
		// Nuova: chiave provvisoria; l'id vero arriverà dagli eventi.
		const nonAvviata = options.sessionId != null && this.nonAvviate.delete(options.sessionId);
		const resume = options.sessionId != null && !nonAvviata;
		const key = resume && options.sessionId ? options.sessionId : this.newSessionId();
		const turn = (this.turnCount.get(key) ?? 0) + 1;
		this.turnCount.set(key, turn);

		let settle!: (sessionId: string) => void;
		const settledId = new Promise<string>((r) => (settle = r));
		const state: TurnState = {
			parser: this.opts.makeParser(key, `t${turn}`),
			inFlight: true,
			interrupted: false,
			settle,
			settled: false,
			accessoPerso: false,
			ripreso: resume,
			ripiego: false
		};
		this.turns.set(key, state);

		await this.bridge.start(
			{
				cli: this.opts.cli,
				sessionId: key,
				prompt: options.prompt,
				resume,
				...(options.profile ? { profile: options.profile } : {}),
				...(options.model !== undefined ? { model: options.model } : {}),
				// il livello di ragionamento (#417): queste CLI fanno un processo per turno, il livello va al lancio
				...(options.effort !== undefined && options.effort !== 'default'
					? { effort: options.effort }
					: {}),
				...(options.effortDiSerie !== undefined ? { effortDiSerie: options.effortDiSerie } : {}),
				...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
				// le immagini: il lato Rust le scrive nella cartella del progetto e le passa come la CLI le vuole (`-i`
				// per Codex, `@percorso` nel testo per Antigravity). Prima qui mancavano, e non arrivavano mai (#304; prova
				// vera di Antigravity, 05/11/2026)
				...(options.images?.length ? { images: options.images } : {})
			},
			(line) => this.onLine(key, state, line)
		);
		// «Ferma» arrivato mentre il processo partiva: l'arresto di allora può aver trovato il lato Rust ancora senza
		// il processo (corsa vista dalla suite personas, 05/11/2026). Partito il processo, lo si ferma davvero.
		if (state.interrupted && this.turns.get(key) === state) await this.ferma(key).catch(() => {});
		return settledId;
	}

	/** «Ferma»: il processo del turno si spegne, o (Codex) l'attore della chat ferma il turno (#421). */
	private ferma(key: string): Promise<void> {
		return this.opts.interruptVia === 'interrupt'
			? this.bridge.interrupt(key)
			: this.bridge.stop(key);
	}

	async interrupt(sessionId: string): Promise<void> {
		const key = this.alias.get(sessionId) ?? sessionId;
		const state = this.turns.get(key);
		if (state) state.interrupted = true;
		await this.ferma(key);
	}

	/**
	 * Che cosa fa questa CLI con un messaggio scritto mentre lavora (#396): dove la ricetta dice `immediate` (Codex) e il turno gira col
	 * processo della chat, entra subito; col ripiego su `exec` (e per le altre CLI) un messaggio per volta.
	 */
	midTurn(sessionId: string | undefined): MidTurnMode {
		if (this.opts.midTurn !== 'immediate' || !sessionId) return 'after-turn';
		const state = this.turns.get(this.alias.get(sessionId) ?? sessionId);
		return state && !state.ripiego ? 'immediate' : 'after-turn';
	}

	/**
	 * Un messaggio scritto mentre il turno lavora (#396): entra nel turno in corso (Codex, `turn/steer`). Se il turno è appena finito, o
	 * il lato Rust non lo prende (non c'è più il turno, o non è più quello), `no-turn`: chi chiama lo manda come messaggio nuovo.
	 */
	async steer(message: MidTurnMessage): Promise<MidTurnOutcome> {
		const key = this.alias.get(message.sessionId) ?? message.sessionId;
		const state = this.turns.get(key);
		if (!state || !state.inFlight || this.midTurn(message.sessionId) !== 'immediate')
			return 'no-turn';
		const preso = await this.bridge.steer?.(key, message.prompt, message.images ?? [], message.cwd);
		return preso ? 'taken' : 'no-turn';
	}

	async stop(sessionId: string): Promise<void> {
		const key = this.alias.get(sessionId) ?? sessionId;
		await this.bridge.stop(key);
		this.turns.delete(key);
		this.alias.delete(sessionId);
	}

	private onLine(key: string, state: TurnState, line: AgentLine): void {
		// Parla solo il processo del turno di adesso. Il turno dopo riprende la stessa sessione con la stessa chiave, e il
		// processo di prima può uscire solo allora (Codex chiude i suoi aiutanti dopo `turn.completed`): la sua uscita non è
		// del turno nuovo, che altrimenti finiva in «si è chiuso inaspettatamente» (#3, 15/12/2026).
		if (this.turns.get(key) !== state) {
			// un turno sostituito da uno nuovo con la stessa chiave non parla più, ma il suo send() non resta appeso (#421)
			if (line.kind === 'exit' && !state.settled) {
				state.settled = true;
				state.settle(state.parser.threadId() ?? key);
			}
			return;
		}
		if (line.kind === 'ripiego') {
			// il processo della chat di Codex non si è potuto usare: il turno va col modo di prima, e lo si scrive nel registro
			state.ripiego = true;
			if (!this.ripieghi.has(line.motivo)) {
				this.ripieghi.add(line.motivo);
				registra(
					this.opts.displayName,
					m.transport_cli_ripiego_registro({ nome: this.opts.displayName }),
					line.motivo
				);
			}
		} else if (line.kind === 'registro') {
			registra(this.opts.displayName, line.testo);
		} else if (line.kind === 'stdout') {
			if (state.accessoPerso) return;
			for (const event of state.parser.push(line.line)) {
				const testo = testoDaControllare(event);
				if (testo !== null && this.accessoPerso(key, state, testo)) break;
				if (event.type === 'done') state.inFlight = false;
				this.dispatch(event);
			}
			const captured = state.parser.threadId();
			if (captured && !state.settled) {
				state.settled = true;
				if (captured !== key) this.alias.set(captured, key);
				state.settle(captured);
			}
		} else if (line.kind === 'stderr') {
			if (!state.accessoPerso) this.accessoPerso(key, state, line.line);
		} else if (line.kind === 'exit') {
			// la conversazione del turno: la dice il flusso della CLI, o (Codex col processo della chat, #421) l'uscita stessa,
			// che la porta quando esiste e la omette quando per la CLI non esiste
			const thread = line.chat ? (line.thread ?? null) : state.parser.threadId();
			const sessionId = thread ?? key;
			// la CLI non ha mai assegnato un id: la conversazione per lei non esiste. Se l'uscita della chat lo dice (#421), non
			// esiste nemmeno l'id che il flusso ha nominato prima, e con cui la pagina tornerebbe
			// una conversazione ripresa che la persona ha fermato prima che la CLI ridicesse il suo id esiste ancora: il
			// messaggio dopo la riprende, con la sua storia (#442). Senza «Ferma», uscire senza id vuol dire che per la CLI non
			// c'è più (sessione cancellata, altro account): il messaggio dopo ne apre una nuova, come sempre
			const fermataDallaPersona = state.ripreso && state.interrupted && !line.chat;
			if (!thread && !fermataDallaPersona) {
				this.nonAvviate.add(key);
				const nominato = state.parser.threadId();
				if (nominato) this.nonAvviate.add(nominato);
			}
			if (state.inFlight) {
				if (state.interrupted) {
					this.dispatch({
						type: 'done',
						id: `${sessionId}-xexit-cancel`,
						sessionId,
						status: 'cancelled'
					});
				} else if (this.opts.exitZeroIsOk && line.code === 0) {
					// Uscita pulita senza l'ultimo evento (quirk noto della CLI): il turno è
					// andato a buon fine, non spaventare l'utente.
					this.dispatch({ type: 'done', id: `${sessionId}-xexit-ok`, sessionId, status: 'ok' });
				} else if (this.accessoPerso(key, state, state.parser.plainOutput() ?? '')) {
					// ha detto in chiaro, uscendo, che manca l'accesso: già detto con «Collega»
				} else {
					const plain = state.parser.plainOutput();
					this.dispatch({
						type: 'error',
						id: `${sessionId}-xexit`,
						sessionId,
						message:
							plain ??
							(line.code == null
								? m.transport_cli_chiusa_inaspettatamente({ nome: this.opts.displayName })
								: m.transport_cli_terminata_senza_risultato({
										nome: this.opts.displayName,
										codice: line.code,
										suggerimento: this.opts.loginHint
									}))
					});
					this.dispatch({
						type: 'done',
						id: `${sessionId}-xexit-done`,
						sessionId,
						status: 'error'
					});
				}
			}
			if (!state.settled) {
				state.settled = true;
				state.settle(sessionId); // l'id vero se c'è; se no la chiave: mai lasciare send() appeso
			}
			const captured = state.parser.threadId();
			if (captured) this.alias.delete(captured);
			this.turns.delete(key);
		}
	}

	/** La CLI ha detto di aver perso l'accesso (#200)? Il turno si chiude con l'errore riconoscibile e il processo
	 *  si ferma: Codex altrimenti riprova da solo per minuti («Reconnecting… 2/5»). */
	private accessoPerso(key: string, state: TurnState, testo: string): boolean {
		if (state.accessoPerso || !dice(this.segni, testo)) return false;
		state.accessoPerso = true;
		state.inFlight = false;
		const sessionId = state.parser.threadId() ?? key;
		for (const e of eventiAccessoPerso(sessionId, testo)) this.dispatch(e);
		void this.bridge.stop(key).catch(() => {});
		return true;
	}

	private dispatch(event: AgentEvent): void {
		// l'azione nel linguaggio comune, dalla tabella della ricetta (#374)
		const conIlNome = conAzione(this.opts.cli, event);
		for (const listener of this.listeners) listener(conIlNome);
	}
}
