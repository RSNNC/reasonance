import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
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
	 *  Rust, che ferma il turno nel processo della chat (`turn/interrupt`) o, col ripiego su `exec`, spegne il processo. */
	readonly interruptVia?: 'stop' | 'interrupt';
	/** La CLI tiene sul thread l'ultimo livello di ragionamento passato, anche alla ripresa (Codex 0.179, con `exec` e con
	 *  l'app-server, #421): «Automatico» dopo un livello scelto manda allora il livello di serie del modello (`effortDiSerie`). */
	readonly livelloRestaSulThread?: boolean;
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
	/** Le conversazioni (chiavi e id) che hanno avuto un livello scelto, e quelle partite da questo adattatore (#421). */
	private readonly livelliScelti = new Set<string>();
	private readonly viste = new Set<string>();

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
		const effort = this.livelloDelTurno(key, resume, options);
		this.viste.add(key);
		// un turno ancora in volo con la stessa chiave (il messaggio dopo che arriva prima della fine): si chiude fermato
		// prima che parta il nuovo, se no le sue righe non parlerebbero più a nessuno e la chat resterebbe su «lavora» (#421)
		const vecchio = this.turns.get(key);
		if (vecchio?.inFlight) {
			vecchio.inFlight = false;
			const sid = vecchio.parser.threadId() ?? key;
			this.dispatch({
				type: 'done',
				id: `${sid}-xsostituito`,
				sessionId: sid,
				status: 'cancelled'
			});
		}

		let settle!: (sessionId: string) => void;
		const settledId = new Promise<string>((r) => (settle = r));
		const state: TurnState = {
			parser: this.opts.makeParser(key, `t${turn}`),
			inFlight: true,
			interrupted: false,
			settle,
			settled: false,
			accessoPerso: false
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
				...(effort !== undefined ? { effort } : {}),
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

	/**
	 * Il livello che parte col turno: quello scelto; con «Automatico» niente, tranne dove la CLI tiene sul thread l'ultimo
	 * livello (Codex, #421) e questa conversazione può averne avuto uno scelto (qui, o prima di un riavvio): allora il livello
	 * di serie del modello, in chiaro.
	 */
	private livelloDelTurno(key: string, resume: boolean, o: SendOptions): string | undefined {
		if (o.effort !== undefined && o.effort !== 'default') {
			this.livelliScelti.add(key);
			return o.effort;
		}
		if (!this.opts.livelloRestaSulThread || !resume || !o.effortDiSerie) return undefined;
		return this.livelliScelti.has(key) || !this.viste.has(key) ? o.effortDiSerie : undefined;
	}

	/**
	 * La chiave del processo di una sessione: prima quella esatta di un turno in corso (il secondo messaggio di Codex usa già
	 * il thread come chiave), poi l'alias del primo turno (#421: con l'app-server il primo turno non esce, e il suo alias
	 * resterebbe a puntare alla chiave provvisoria).
	 */
	private chiave(sessionId: string): string {
		return this.turns.has(sessionId) ? sessionId : (this.alias.get(sessionId) ?? sessionId);
	}

	async interrupt(sessionId: string): Promise<void> {
		const key = this.chiave(sessionId);
		const state = this.turns.get(key);
		if (state) state.interrupted = true;
		await this.ferma(key);
	}

	/** «Ferma»: il processo del turno si spegne, o (Codex) il turno si ferma e il processo della chat resta (#421). */
	private ferma(key: string): Promise<void> {
		return this.opts.interruptVia === 'interrupt'
			? this.bridge.interrupt(key)
			: this.bridge.stop(key);
	}

	async stop(sessionId: string): Promise<void> {
		const key = this.chiave(sessionId);
		await this.bridge.stop(key);
		this.turns.delete(key);
		this.alias.delete(sessionId);
	}

	private onLine(key: string, state: TurnState, line: AgentLine): void {
		// Parla solo il processo del turno di adesso. Il turno dopo riprende la stessa sessione con la stessa chiave, e il
		// processo di prima può uscire solo allora (Codex chiude i suoi aiutanti dopo `turn.completed`): la sua uscita non è
		// del turno nuovo, che altrimenti finiva in «si è chiuso inaspettatamente» (#3, 15/12/2026).
		if (this.turns.get(key) !== state) return;
		if (line.kind === 'stdout') {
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
				this.viste.add(captured);
				if (this.livelliScelti.has(key)) this.livelliScelti.add(captured);
				state.settle(captured);
			}
		} else if (line.kind === 'stderr') {
			if (!state.accessoPerso) this.accessoPerso(key, state, line.line);
		} else if (line.kind === 'ripiego') {
			// il processo della chat non si è potuto usare: il turno va col modo di prima, e lo si scrive nel registro
			if (!this.ripieghi.has(line.motivo)) {
				this.ripieghi.add(line.motivo);
				registra(
					this.opts.displayName,
					m.transport_cli_ripiego_registro({ nome: this.opts.displayName }),
					line.motivo
				);
			}
		} else if (line.kind === 'exit' || line.kind === 'fine') {
			// La fine del turno: l'uscita del processo (un processo per turno) o, con il processo della chat (Codex con
			// l'app-server, #421), la `fine` che il lato Rust manda poco dopo `turn/completed` (lo stderr che arriva subito
			// dopo è ancora del turno). Il turno vive fino a qui: lo stato, l'alias e il controllo dell'accesso perso.
			const code = line.kind === 'exit' ? line.code : null;
			const sessionId = state.parser.threadId() ?? key;
			// la CLI non ha mai assegnato un id: la conversazione per lei non esiste, e il messaggio dopo ne apre una nuova. Con
			// la `fine` lo dice il lato Rust: il thread c'è (un turno ripreso che non è partito) o non c'è più (#421)
			// con l'uscita di un processo a un turno solo (exec) lo dice il suo flusso, come su main
			const dalRust =
				line.kind === 'fine' || line.thread !== undefined ? (line.thread ?? null) : undefined;
			const conosciuta =
				dalRust !== undefined ? (dalRust ?? state.parser.threadId()) : state.parser.threadId();
			if (!conosciuta) this.nonAvviate.add(key);
			if (state.inFlight) {
				if (state.interrupted) {
					this.dispatch({
						type: 'done',
						id: `${sessionId}-xexit-cancel`,
						sessionId,
						status: 'cancelled'
					});
				} else if (this.opts.exitZeroIsOk && code === 0) {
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
							(code == null
								? m.transport_cli_chiusa_inaspettatamente({ nome: this.opts.displayName })
								: m.transport_cli_terminata_senza_risultato({
										nome: this.opts.displayName,
										codice: code,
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
				state.settle(key); // ripiego: mai lasciare send() appeso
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
