import { invoke, Channel } from '@tauri-apps/api/core';
import {
	StreamJsonParser,
	type Adapter,
	type AgentEvent,
	type AgentEventListener,
	type ImageAttachment,
	type DocumentAttachment,
	type MidTurnMessage,
	type MidTurnMode,
	type MidTurnOutcome,
	type SendOptions,
	type Unsubscribe,
	type WithdrawOutcome
} from '@reasonance/transport-contract';
import type { CliId } from './cli';
import { dice, eventiAccessoPerso, segniDi, testoDaControllare } from './accesso-perso';
import { conAzione } from './azioni';
import { m } from '../paraglide/messages.js';
import { preferences } from '../preferences.svelte';

/** Riga emessa dal lato Rust (`agent.rs::AgentLine`). */
export type AgentLine =
	| { kind: 'stdout'; line: string }
	| { kind: 'stderr'; line: string }
	| {
			kind: 'exit';
			code: number | null;
			/** Dall'attore del processo della chat di Codex (#421): `thread` è la conversazione, o assente se non esiste. */
			chat?: boolean;
			thread?: string | null;
	  }
	/** Codex lavora con `exec` invece che col processo della chat (#421): perché, per il registro. */
	| { kind: 'ripiego'; motivo: string }
	/** Una riga per il registro, già nelle parole della persona (#421). */
	| { kind: 'registro'; testo: string };

/** Confine verso l'IPC Tauri: iniettabile per testare l'adapter senza Tauri. */
export interface TauriBridge {
	start(
		args: {
			sessionId: string;
			prompt: string;
			/** true = riprendi una sessione esistente (`--resume`); false = nuova (`--session-id`) */
			resume: boolean;
			systemPrompt?: string;
			model?: string;
			/** livello di ragionamento (#417); omesso = Automatico */
			effort?: string;
			/** il livello di serie del modello (#421): Codex col processo della chat lo manda su Automatico */
			effortDiSerie?: string;
			/** cartella di progetto: la CLI ci gira dentro (`current_dir`) */
			cwd?: string;
			/** immagini allegate al primo turno (#58) */
			images?: readonly ImageAttachment[];
			/** documenti (PDF) al primo turno — solo Claude li supporta via stream-json (#58) */
			documents?: readonly DocumentAttachment[];
			/** quale CLI guidare (#209) — SEMPRE esplicita: il default silenzioso su
			 *  claude è morto (#296), il lato Rust rifiuta l'assenza. */
			cli: CliId;
			/** l'account della chat (#373): una cartella di configurazione della CLI. Omesso = quello di sempre. */
			profile?: string;
			/** «Co-authored-by: Reasonance» nei commit dell'AI (`coautore.rs`). Omesso = acceso. */
			coautore?: boolean;
		},
		onLine: (line: AgentLine) => void
	): Promise<void>;
	send(
		sessionId: string,
		text: string,
		images?: readonly ImageAttachment[],
		documents?: readonly DocumentAttachment[],
		/** Il messaggio è scritto mentre l'AI lavora (#396): l'id con cui Claude Code lo nomina negli eventi della sua fila. */
		messageId?: string
	): Promise<void>;
	/** Interrompe il turno in corso (control-line `interrupt`) lasciando vivo il processo. `dropQueued` (#396): ferma anche la fila. `sendNow`: la CLI comincia da sola quel messaggio della sua fila. */
	interrupt(sessionId: string, dropQueued?: boolean, sendNow?: string): Promise<void>;
	/** Toglie dalla fila di Claude Code un messaggio non ancora letto (#396). `false` = non c'è un processo a cui chiederlo. */
	cancelMessage?(sessionId: string, messageId: string): Promise<boolean>;
	/** Un messaggio scritto mentre Codex lavora (#396): entra nel turno in corso. `false` = non c'era un turno a cui darlo. */
	steer?(
		sessionId: string,
		text: string,
		images: readonly ImageAttachment[],
		cwd: string | undefined
	): Promise<boolean>;
	/** Cambia il modello del processo vivo dal turno dopo (control-line `set_model`, #350). `false` = il
	 *  processo non c'è più. */
	setModel(sessionId: string, model: string): Promise<boolean>;
	/** Cambia il livello di ragionamento del processo vivo dal turno dopo (`apply_flag_settings`, #417). `false` = il
	 *  processo non c'è più. */
	setEffort(sessionId: string, effort: string): Promise<boolean>;
	stop(sessionId: string): Promise<void>;
}

/** Bridge reale: comandi Tauri + `Channel` per lo streaming delle righe. */
export const tauriBridge: TauriBridge = {
	async start(args, onLine) {
		const channel = new Channel<AgentLine>();
		channel.onmessage = onLine;
		await invoke('agent_start', {
			sessionId: args.sessionId,
			prompt: args.prompt,
			images: args.images ?? [],
			documents: args.documents ?? [],
			resume: args.resume,
			systemPrompt: args.systemPrompt ?? null,
			model: args.model ?? null,
			effort: args.effort ?? null,
			effortDiSerie: args.effortDiSerie ?? null,
			cwd: args.cwd ?? null,
			cli: args.cli,
			profile: args.profile ?? null,
			coautore: args.coautore ?? null,
			onEvent: channel
		});
	},
	send: (sessionId, text, images, documents, messageId) =>
		invoke('agent_send', {
			sessionId,
			text,
			images: images ?? [],
			documents: documents ?? [],
			messageId: messageId ?? null
		}),
	interrupt: (sessionId, dropQueued, sendNow) =>
		invoke('agent_interrupt', {
			sessionId,
			dropQueued: dropQueued ?? false,
			...(sendNow ? { sendNow } : {})
		}),
	cancelMessage: (sessionId, messageId) =>
		invoke<boolean>('agent_cancel_message', { sessionId, messageId }),
	steer: (sessionId, text, images, cwd) =>
		invoke<boolean>('agent_steer', { sessionId, text, images, cwd: cwd ?? null }),
	setModel: (sessionId, model) => invoke<boolean>('agent_set_model', { sessionId, model }),
	setEffort: (sessionId, effort) => invoke<boolean>('agent_set_effort', { sessionId, effort }),
	stop: (sessionId) => invoke('agent_stop', { sessionId })
};

interface TauriAdapterOptions {
	/** Bridge IPC (default: comandi Tauri reali). Nei test iniettarne uno finto. */
	readonly bridge?: TauriBridge;
	/** Generatore di session id (deve essere un UUID v4 per le CLI). */
	readonly newSessionId?: () => string;
	/** Contesto opzionale appeso al system prompt della CLI. */
	readonly systemPrompt?: string;
	readonly model?: string;
	/** Quale CLI long-running guidare (#209): claude o una CLI che parla il suo stream-json (qwen, che è un fork di Gemini CLI; qoder) — stesso protocollo
	 *  bidirezionale, verificato dal vivo su qwen 0.19.9. SEMPRE esplicita: nessuna CLI è il default di un'altra
	 *  (#296). */
	readonly cli: CliId;
	/** Nome mostrato nei messaggi d'errore («Il processo di X…»). */
	readonly displayName: string;
	/** Come si interrompe il turno: `control` = control-line di claude (processo vivo);
	 *  `kill` = uccidi il processo (qwen: il control_request è un protocollo claude non
	 *  documentato, non ci si può contare) — la sessione su disco resta e il turno dopo
	 *  riparte con `-r <uuid>`. */
	readonly interruptStyle?: 'control' | 'kill';
	/** Come si cambia modello restando nella conversazione (#350): `control` = richiesta `set_model` al
	 *  processo vivo (claude, verificato dal vivo su 2.1.318); `riavvio` = processo nuovo con `-r <uuid>` e
	 *  `-m` (qwen: il protocollo di controllo di claude non è garantito). La conversazione è la stessa. */
	readonly modelSwitch?: 'control' | 'riavvio';
	/** Che cosa fa la CLI con un messaggio scritto mentre lavora, secondo la sua ricetta (#396). Per Claude vale `next-step` solo se la CLI
	 *  dichiara la sua coda (`system/init`): il processo vivo dice se c'è (`midTurn`). Di serie `after-turn`. */
	readonly midTurn?: MidTurnMode;
}

interface SessionState {
	readonly parser: StreamJsonParser;
	/** un turno è in corso finché non arriva `done` (o un exit inatteso). */
	inFlight: boolean;
	/** true dopo «Ferma» in stile kill: l'exit che segue è una cancellazione voluta. */
	interrupted: boolean;
	/** Il modello con cui gira il processo (`undefined` o `'default'` = Automatico). */
	model: string | undefined;
	/** Il livello di ragionamento con cui gira il processo (`undefined` o `'default'` = Automatico, #417). */
	effort: string | undefined;
	/** La sessione è nata con questo processo (non ripresa dal disco). */
	readonly nuova: boolean;
	/** Almeno un turno è finito bene. */
	riuscita: boolean;
	/** La CLI ha detto di aver perso l'accesso (#200): il turno è chiuso, il resto del processo non conta più. */
	accessoPerso: boolean;
	/** I messaggi scritti a metà turno che la CLI tiene in fila e non ha ancora preso (#396): se ne parte uno dopo la fine di un turno è un turno nuovo. */
	readonly infila: Set<string>;
	/** Chi aspetta di sapere se un messaggio è stato tolto dalla fila: si scioglie con `cancelled` (tolto), `started` (era già stato preso), il tempo scaduto o il processo che si chiude. */
	readonly ritiri: Map<string, (esito: WithdrawOutcome) => void>;
	/** I messaggi che la CLI ha tolto dalla fila (`cancelled`): un ritiro chiesto dopo lo sa (non è «già letto»: manca dalla fila perché è stato tolto). */
	readonly tolti: Set<string>;
	/** I messaggi che `interrupt` ha chiesto di cominciare subito («Ferma e manda ora», `send_now`): il loro `started` è del turno nuovo, qualunque sia l'ordine con il `result` del turno fermato. */
	readonly sendNow: Set<string>;
	/** Quelli di loro per cui la CLI ha già risposto alla richiesta (`control_response`): da lì il loro `started` è l'inizio del turno nuovo. Uno `started` arrivato prima è una lettura qualunque (il messaggio era già stato preso: `send_now` non ha più niente da cominciare). */
	readonly sendNowRisposti: Set<string>;
	/** I loro `started`, arrivati prima del `result` del turno fermato, nell'ordine: se ne dice uno per ogni turno che finisce, dopo il suo `done`, perché chi ascolta li veda come l'inizio di un turno nuovo e non come una lettura nel turno fermato. */
	readonly startedTenuti: Array<Extract<AgentEvent, { type: 'message' }>>;
}

/** Automatico si scrive in due modi: niente modello o `'default'`. */
const stessoModello = (a: string | undefined, b: string | undefined) =>
	(a ?? 'default') === (b ?? 'default');

/**
 * Adapter delle CLI long-running a protocollo claude-stream-json (F1b + #209):
 * `claude` e `qwen` (fork di Gemini CLI con lo stream-json di claude). Stessa interfaccia del MockAdapter →
 * `ChatView` non cambia. Il parsing NDJSON→AgentEvent è nel parser condiviso
 * (transport-contract); qui gestiamo sessioni, turni e ciclo di vita.
 */
export class TauriAdapter implements Adapter {
	private readonly listeners = new Set<AgentEventListener>();
	private readonly sessions = new Map<string, SessionState>();
	private readonly bridge: TauriBridge;
	private readonly newSessionId: () => string;
	private readonly systemPrompt: string | undefined;
	private readonly model: string | undefined;
	private readonly cli: CliId;
	private readonly displayName: string;
	private readonly interruptStyle: 'control' | 'kill';
	private readonly modelSwitch: 'control' | 'riavvio';
	private readonly midTurnDellaRicetta: MidTurnMode;
	/** Come questa CLI dice di aver perso l'accesso (la sua ricetta). */
	private readonly segni: RegExp[];
	/** Sessioni il cui primo turno è caduto per l'accesso: la CLI non le ha salvate (Qwen) o sono vuote, quindi il
	 *  turno dopo apre una sessione nuova invece di riprenderle («No saved session found», 04/11/2026). */
	private readonly nonAvviate = new Set<string>();

	constructor(options: TauriAdapterOptions) {
		this.bridge = options.bridge ?? tauriBridge;
		this.newSessionId = options.newSessionId ?? (() => crypto.randomUUID());
		this.systemPrompt = options.systemPrompt;
		this.model = options.model;
		this.cli = options.cli;
		this.displayName = options.displayName;
		this.interruptStyle = options.interruptStyle ?? 'control';
		this.modelSwitch = options.modelSwitch ?? 'control';
		this.midTurnDellaRicetta = options.midTurn ?? 'after-turn';
		this.segni = segniDi(options.cli);
	}

	onEvent(listener: AgentEventListener): Unsubscribe {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	async send(options: SendOptions): Promise<string> {
		// una sessione caduta al primo turno per l'accesso non si riprende: se ne apre una nuova
		const nonAvviata = options.sessionId != null && this.nonAvviate.delete(options.sessionId);
		const sessionId = nonAvviata ? this.newSessionId() : (options.sessionId ?? this.newSessionId());
		const existing = this.sessions.get(sessionId);
		if (
			existing &&
			(await this.restaSulProcesso(sessionId, existing, options.model, options.effort))
		) {
			existing.inFlight = true;
			existing.interrupted = false;
			await this.bridge.send(sessionId, options.prompt, options.images, options.documents);
			return sessionId;
		}
		// Il modello per-turno (dal selettore) ha precedenza su quello di costruzione.
		const model = options.model ?? existing?.model ?? this.model;
		const effort = options.effort ?? existing?.effort;
		// sessionId fornito dal chiamante ma processo non attivo = chat ripresa → `--resume`.
		const resume = options.sessionId != null && !nonAvviata;
		const state: SessionState = {
			parser: new StreamJsonParser(sessionId),
			inFlight: true,
			interrupted: false,
			model,
			effort,
			nuova: !resume,
			riuscita: false,
			accessoPerso: false,
			infila: new Set(),
			ritiri: new Map(),
			tolti: new Set(),
			sendNow: new Set(),
			sendNowRisposti: new Set(),
			startedTenuti: []
		};
		// Un processo vecchio sulla stessa sessione (cambio di modello per riavvio) lo sostituisce il lato
		// Rust; le sue ultime righe non arrivano più a questo stato (`onLine` guarda chi è il vivo).
		this.sessions.set(sessionId, state);
		await this.bridge.start(
			{
				sessionId,
				prompt: options.prompt,
				resume,
				cli: this.cli,
				coautore: preferences.coautore,
				...(options.profile ? { profile: options.profile } : {}),
				...(this.systemPrompt !== undefined ? { systemPrompt: this.systemPrompt } : {}),
				...(model !== undefined ? { model } : {}),
				...(effort !== undefined && effort !== 'default' ? { effort } : {}),
				...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
				...(options.images !== undefined ? { images: options.images } : {}),
				...(options.documents !== undefined ? { documents: options.documents } : {})
			},
			(line) => this.onLine(sessionId, state, line)
		);
		// «Ferma» arrivato mentre il processo partiva: la riga di controllo o l'arresto di allora possono aver trovato il
		// lato Rust ancora senza il processo (corsa vista dalla suite personas, 05/11/2026). Partito, lo si ripete.
		if (state.interrupted && this.sessions.get(sessionId) === state) {
			if (this.interruptStyle === 'kill') await this.bridge.stop(sessionId).catch(() => {});
			else await this.bridge.interrupt(sessionId).catch(() => {});
		}
		return sessionId;
	}

	/**
	 * Il turno può andare al processo che c'è? Sì se il modello è lo stesso, o se il processo cambia modello
	 * da vivo (`set_model`). No se va rifatto (stile `riavvio`, o il processo non c'è più): allora si riparte
	 * con `--resume` e il modello nuovo, e la conversazione continua lo stesso (#350).
	 */
	private async restaSulProcesso(
		sessionId: string,
		state: SessionState,
		model: string | undefined,
		effort: string | undefined
	): Promise<boolean> {
		const cambiaModello = model !== undefined && !stessoModello(model, state.model);
		// il livello (#417) si cambia come il modello: dal processo vivo, o con un processo nuovo sulla stessa sessione
		const cambiaLivello = effort !== undefined && !stessoModello(effort, state.effort);
		if (!cambiaModello && !cambiaLivello) return true;
		if (this.modelSwitch === 'riavvio') {
			// il processo vecchio se ne va prima che il nuovo riapra la stessa sessione dal disco
			await this.bridge.stop(sessionId);
			return false;
		}
		if (cambiaModello) {
			if (!(await this.bridge.setModel(sessionId, model))) return false;
			state.model = model;
		}
		if (cambiaLivello) {
			if (!(await this.bridge.setEffort(sessionId, effort))) return false;
			state.effort = effort;
		}
		return true;
	}

	/**
	 * Interrompe il turno in corso. Stile `control` (claude): control-line sullo stdin,
	 * il processo resta VIVO e la sessione in mappa. Stile `kill` (qwen, #209): uccide
	 * il processo del turno — l'exit che segue emette `done cancelled` e il turno dopo
	 * riprende la stessa conversazione con `-r <uuid>` (sessione su disco).
	 */
	async interrupt(
		sessionId: string,
		options?: { readonly dropQueued?: boolean; readonly sendNow?: string }
	): Promise<void> {
		const state = this.sessions.get(sessionId);
		if (state) {
			state.interrupted = true;
			if (options?.sendNow) state.sendNow.add(options.sendNow);
		}
		if (this.interruptStyle === 'kill') {
			await this.bridge.stop(sessionId);
			return;
		}
		// «Ferma» ferma anche i messaggi che la CLI tiene in fila (#396): altrimenti partirebbero da soli come turno nuovo
		await this.bridge.interrupt(sessionId, options?.dropQueued === true, options?.sendNow);
	}

	/**
	 * Che cosa fa la CLI di questa sessione con un messaggio scritto mentre lavora (#396). `next-step` solo se la ricetta lo dice **e** il
	 * processo vivo ha dichiarato in `system/init` che la sua coda c'è (`StreamJsonParser.haLaCoda`): una versione della CLI che togliesse
	 * ciò che la chat legge non si indovina, e il messaggio sta nella fila della chat (`after-turn`).
	 */
	midTurn(sessionId: string | undefined): MidTurnMode {
		if (this.midTurnDellaRicetta !== 'next-step') return 'after-turn';
		const state = sessionId ? this.sessions.get(sessionId) : undefined;
		return state?.parser.haLaCoda() ? 'next-step' : 'after-turn';
	}

	/** Un messaggio scritto mentre l'AI lavora (#396): lo scrive sullo stdin con il suo id, e la CLI lo tiene in fila. Non apre un turno. */
	async steer(message: MidTurnMessage): Promise<MidTurnOutcome> {
		const state = this.sessions.get(message.sessionId);
		// la CLI che ha messaggi in fila ne comincerà uno da sola appena finisce: un messaggio nuovo si mette in fila dietro di loro, non apre un turno accanto (#396, quarto giro)
		if (
			!state ||
			!(state.inFlight || state.infila.size > 0) ||
			this.midTurn(message.sessionId) !== 'next-step'
		)
			return 'no-turn';
		state.infila.add(message.messageId);
		try {
			await this.bridge.send(
				message.sessionId,
				message.prompt,
				message.images,
				message.documents,
				message.messageId
			);
		} catch (e) {
			state.infila.delete(message.messageId);
			throw e;
		}
		return 'queued';
	}

	/**
	 * Toglie dalla fila un messaggio non ancora letto (#396). Non aspetta un tempo: chiede alla CLI e risponde quando lo dicono i suoi eventi, `cancelled` (tolto) o `started` (lo aveva
	 * già preso, non si ritira più), o la fine del processo (non lo leggerà mai). Finché la CLI non dice niente, il messaggio resta com'è.
	 */
	async withdraw(sessionId: string, messageId: string): Promise<WithdrawOutcome> {
		const state = this.sessions.get(sessionId);
		if (!state) return 'closed';
		// la CLI lo ha già tolto (lo ha detto lei): non è una lettura
		if (state.tolti.has(messageId)) return 'removed';
		// non è più in fila e nessuno lo ha tolto: lo ha cominciato
		if (!state.infila.has(messageId)) return 'taken';
		const esito = new Promise<WithdrawOutcome>((ok) => {
			state.ritiri.set(messageId, ok);
		});
		let mandato = false;
		try {
			mandato = (await this.bridge.cancelMessage?.(sessionId, messageId)) ?? false;
		} catch (e) {
			// la richiesta non è arrivata (il lato Rust la rifiuta): nessuno risponderà, e il messaggio resta nella fila della CLI. Chi chiama lo sa dall'errore
			state.ritiri.delete(messageId);
			throw e;
		} finally {
			// non c'è un processo a cui chiedere
			if (!mandato) state.ritiri.get(messageId)?.('closed');
		}
		const risposta = await esito;
		state.ritiri.delete(messageId);
		if (risposta === 'removed') state.infila.delete(messageId);
		return risposta;
	}

	async stop(sessionId: string): Promise<void> {
		await this.bridge.stop(sessionId);
		this.sessions.delete(sessionId);
	}

	private onLine(sessionId: string, state: SessionState, line: AgentLine): void {
		// solo il processo vivo della sessione parla: uno sostituito o fermato tace
		if (this.sessions.get(sessionId) !== state) return;
		if (line.kind === 'stdout') {
			if (state.accessoPerso) return;
			// la CLI ha risposto alla richiesta di `interrupt` (con `send_now`): d'ora in poi il `started` del messaggio scelto è quello del turno nuovo
			if (state.sendNow.size && line.line.includes('"control_response"'))
				for (const id of state.sendNow) state.sendNowRisposti.add(id);
			for (const event of state.parser.push(line.line)) {
				const testo = testoDaControllare(event);
				if (testo !== null && this.accessoPerso(sessionId, state, testo)) return;
				if (event.type === 'done') {
					state.inFlight = false;
					if (event.status === 'ok') state.riuscita = true;
				}
				if (event.type === 'message' && this.laFila(state, event) === 'tieni') continue;
				this.dispatch(event);
				// il turno fermato da «Ferma e manda ora» è chiuso: adesso comincia il messaggio che la CLI aveva già cominciato (se ha detto `started` prima del `result`)
				if (event.type === 'done' && state.startedTenuti.length) this.cominciaIlTenuto(state);
			}
		} else if (line.kind === 'stderr') {
			if (!state.accessoPerso) this.accessoPerso(sessionId, state, line.line);
		} else if (line.kind === 'exit') {
			// Processo terminato. Se un turno era in corso senza `done`: o è il kill del
			// nostro «Ferma» (stile kill → cancellazione voluta), o è un crash → errore +
			// done così l'UI non resta "in ascolto" all'infinito.
			if (state.inFlight) {
				if (state.interrupted) {
					this.dispatch({
						type: 'done',
						id: `${sessionId}-exit-cancel`,
						sessionId,
						status: 'cancelled'
					});
				} else {
					const code = line.code;
					this.dispatch({
						type: 'error',
						id: `${sessionId}-exit`,
						sessionId,
						message:
							code == null
								? m.transport_processo_chiuso_inaspettatamente({ nome: this.displayName })
								: m.transport_processo_terminato({ nome: this.displayName, codice: code })
					});
					this.dispatch({
						type: 'done',
						id: `${sessionId}-exit-done`,
						sessionId,
						status: 'error'
					});
				}
			}
			// il processo non c'è più: i messaggi che aveva in fila non li leggerà mai. È l'unico momento in cui un messaggio non confermato torna nel campo da solo (#396): lo si dice
			// come lo direbbe la CLI, `cancelled`, perché chi ascolta lo tratti come ogni altro messaggio tolto dalla fila
			for (const id of [...state.infila]) {
				state.infila.delete(id);
				state.tolti.add(id);
				this.dispatch({
					type: 'message',
					id: `${sessionId}-exit-${id}`,
					sessionId,
					messageId: id,
					state: 'cancelled',
					motivo: 'processo-chiuso'
				});
			}
			state.startedTenuti.length = 0;
			// chi aspettava la risposta a un ritiro la ha
			for (const ok of state.ritiri.values()) ok('closed');
			this.sessions.delete(sessionId);
		}
	}

	/**
	 * Ciò che la CLI dice di un messaggio che teneva in fila (#396). Se lo prende dopo che il turno è finito è un turno nuovo che ha
	 * cominciato da sola: da qui un turno è di nuovo in corso (un'uscita del processo adesso è un errore, e «Ferma» lo ferma).
	 */
	private laFila(
		state: SessionState,
		e: Extract<AgentEvent, { type: 'message' }>
	): 'tieni' | undefined {
		if (!state.infila.has(e.messageId)) return undefined;
		if (e.state === 'started') {
			// «Ferma e manda ora»: se la CLI dice che ha cominciato il messaggio scelto mentre il turno fermato non ha ancora detto il suo `result`, quel `started` è del turno nuovo: si dice
			// dopo il `result`, e non prima (prima sarebbe una lettura a metà del turno fermato, e il `done` che segue chiuderebbe il turno che sta cominciando)
			if (state.sendNowRisposti.has(e.messageId) && state.inFlight) {
				state.startedTenuti.push(e);
				return 'tieni';
			}
			state.sendNow.delete(e.messageId);
			state.sendNowRisposti.delete(e.messageId);
			state.ritiri.get(e.messageId)?.('taken'); // lo aveva già preso: non si ritira più
			state.infila.delete(e.messageId);
			if (!state.inFlight) {
				state.inFlight = true;
				state.interrupted = false;
			}
		} else if (e.state === 'cancelled') {
			state.sendNow.delete(e.messageId);
			state.sendNowRisposti.delete(e.messageId);
			state.ritiri.get(e.messageId)?.('removed');
			state.infila.delete(e.messageId);
			state.tolti.add(e.messageId);
		}
		return undefined;
	}

	/** Il `started` tenuto del messaggio di «Ferma e manda ora»: il turno fermato è chiuso, quello nuovo comincia con lui. */
	private cominciaIlTenuto(state: SessionState): void {
		const e = state.startedTenuti.shift();
		if (!e) return;
		state.sendNow.delete(e.messageId);
		state.sendNowRisposti.delete(e.messageId);
		state.ritiri.get(e.messageId)?.('taken');
		state.infila.delete(e.messageId);
		state.inFlight = true;
		state.interrupted = false;
		this.dispatch(e);
	}

	/**
	 * La CLI ha detto di aver perso l'accesso (#200)? Allora il turno si chiude con l'errore riconoscibile e il
	 * processo si ferma: chi riprova dopo essersi ricollegato riparte da un processo nuovo.
	 */
	private accessoPerso(sessionId: string, state: SessionState, testo: string): boolean {
		if (state.accessoPerso || !dice(this.segni, testo)) return false;
		state.accessoPerso = true;
		state.inFlight = false;
		if (state.nuova && !state.riuscita) this.nonAvviate.add(sessionId);
		for (const e of eventiAccessoPerso(sessionId, testo)) this.dispatch(e);
		void this.bridge.stop(sessionId).catch(() => {});
		return true;
	}

	private dispatch(event: AgentEvent): void {
		// l'azione nel linguaggio comune, dalla tabella della ricetta (#374)
		const conIlNome = conAzione(this.cli, event);
		for (const listener of this.listeners) listener(conIlNome);
	}
}
