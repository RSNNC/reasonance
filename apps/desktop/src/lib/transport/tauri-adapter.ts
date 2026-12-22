import { invoke, Channel } from '@tauri-apps/api/core';
import {
	StreamJsonParser,
	type Adapter,
	type AgentEvent,
	type AgentEventListener,
	type ImageAttachment,
	type DocumentAttachment,
	type SendOptions,
	type Unsubscribe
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
		documents?: readonly DocumentAttachment[]
	): Promise<void>;
	/** Interrompe il turno in corso (control-line `interrupt`) lasciando vivo il processo. */
	interrupt(sessionId: string): Promise<void>;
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
	send: (sessionId, text, images, documents) =>
		invoke('agent_send', { sessionId, text, images: images ?? [], documents: documents ?? [] }),
	interrupt: (sessionId) => invoke('agent_interrupt', { sessionId }),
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
			accessoPerso: false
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
	async interrupt(sessionId: string): Promise<void> {
		const state = this.sessions.get(sessionId);
		if (state) state.interrupted = true;
		if (this.interruptStyle === 'kill') {
			await this.bridge.stop(sessionId);
			return;
		}
		await this.bridge.interrupt(sessionId);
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
			for (const event of state.parser.push(line.line)) {
				const testo = testoDaControllare(event);
				if (testo !== null && this.accessoPerso(sessionId, state, testo)) return;
				if (event.type === 'done') {
					state.inFlight = false;
					if (event.status === 'ok') state.riuscita = true;
				}
				this.dispatch(event);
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
			this.sessions.delete(sessionId);
		}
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
