import type {
	Adapter,
	AgentEvent,
	AgentEventListener,
	MidTurnMessage,
	MidTurnMode,
	MidTurnOutcome,
	SendOptions
} from '@reasonance/transport-contract';
import type { AgentLine, TauriBridge } from '../../src/lib/transport/tauri-adapter';

// #396, terzo giro: i «computer» finti per la prova a proprietà (`attese-proprieta.test.ts`). Non recitano un copione: ognuno sa come si comporta la CLI vera (provata dal vivo il
// 24/12/2026) e lascia al caso, al seme, l'ordine in cui le cose arrivano: ciò che la persona scrive e preme, ciò che la CLI legge dallo stdin, ciò che la CLI dice sullo stdout, e la
// fine del processo. Ogni coda (stdin, stdout) si svuota una riga alla volta quando lo decide la prova: è così che nascono le corse.

/** Il processo di Claude Code che legge lo stdin e scrive lo stdout, una riga alla volta. Implementa il ponte verso Tauri del vero `TauriAdapter`. */
export class ProcessoClaude implements TauriBridge {
	/** Le capacità che `system/init` dichiara (vuoto: una versione vecchia, senza fila). */
	capacita: string[] = ['msg_lifecycle_v1', 'interrupt_cancel_queued_v1', 'interrupt_send_now_v1'];
	vivo = false;
	/** Ciò che la CLI ha da dire, in ordine. */
	uscita: AgentLine[] = [];
	/** Ciò che l'app ha scritto sullo stdin e la CLI non ha ancora letto. */
	stdin: Array<() => void> = [];
	turnoInCorso = false;
	/** I messaggi con id che la CLI tiene in fila (non ancora letti), nell'ordine. */
	coda: Array<{ id: string; testo: string }> = [];
	/** Quelli che il turno in corso ha già letto: finito il turno, `completed`. */
	nelTurno: string[] = [];
	/** Quante volte la CLI ha eseguito un testo (letto come messaggio o cominciato come turno): più di una è un messaggio dato due volte all'AI. */
	esecuzioni = new Map<string, number>();
	/** Quante volte l'app ha saputo (la riga `started` le è arrivata) che la CLI ha cominciato un testo: da lì in poi quel messaggio non è più «in attesa» per nessuno. */
	startedVisti = new Map<string, number>();
	/** Le scritture sullo stdin di un turno nuovo (senza id) dopo che la schermata è stata lasciata. */
	turniNuovi: string[] = [];
	/** Il testo del messaggio con cui è cominciato il turno che la CLI sta facendo: la sua risposta è «risposta a …», e chi la riceve deve averla attribuita a quel turno. */
	turnoDi = '';
	/** Quante volte l'app ha chiesto di interrompere (al momento della richiesta, non della lettura). */
	chiamateInterrupt = 0;
	/** Le prossime richieste di togliere un messaggio dalla fila che il lato Rust rifiuta (`rust_agent_non_accetta_input`, il canale è chiuso). */
	rifiutaCancel = 0;
	/** Con `send_now` la CLI dice `started` del messaggio scelto prima del `result` del turno fermato (non si sa quale ordine abbiano le versioni della CLI). */
	invertiSendNow = false;
	/** I turni nuovi che l'app ha scritto mentre la CLI aveva già un turno o dei messaggi in fila: due turni aperti insieme, o un messaggio che entra nel turno sbagliato. */
	turniInsieme: string[] = [];
	#onLine: ((l: AgentLine) => void) | undefined;
	#testi = new Map<string, string>();

	#conta(testo: string): void {
		this.esecuzioni.set(testo, (this.esecuzioni.get(testo) ?? 0) + 1);
	}
	#stdout(o: object): void {
		this.uscita.push({ kind: 'stdout', line: JSON.stringify(o) });
	}
	#ciclo(id: string, state: string): void {
		this.#stdout({ type: 'command_lifecycle', command_uuid: id, state });
	}

	// ── il ponte verso Tauri ──
	async start(args: { prompt: string }, onLine: (l: AgentLine) => void): Promise<void> {
		this.#onLine = onLine;
		this.vivo = true;
		this.turnoInCorso = true;
		this.nelTurno = [];
		this.coda = [];
		this.uscita = [];
		this.stdin = [];
		this.#conta(args.prompt);
		this.turnoDi = args.prompt;
		this.turniNuovi.push(args.prompt);
	}
	/** I testi che l'app ha scritto nella fila della CLI (con un id) mentre un turno lavorava. */
	messaggiInFila: string[] = [];
	send(_sid: string, text: string, _i?: unknown, _d?: unknown, messageId?: string): Promise<void> {
		// un turno nuovo lo apre l'app quando scrive, non quando la CLI legge la riga
		if (!messageId) this.turniNuovi.push(text);
		else this.messaggiInFila.push(text);
		return this.#scrivi(() => {
			if (messageId) {
				this.#testi.set(messageId, text);
				this.#ciclo(messageId, 'queued');
				if (this.turnoInCorso) this.coda.push({ id: messageId, testo: text });
				else this.#cominciaDa({ id: messageId, testo: text });
			} else {
				if (this.turnoInCorso || this.coda.length) this.turniInsieme.push(text);
				if (this.turnoInCorso) this.coda.push({ id: '', testo: text });
				else {
					this.turnoInCorso = true;
					this.nelTurno = [];
					this.turnoDi = text;
					this.#conta(text);
				}
			}
		});
	}
	interrupt(_sid: string, dropQueued?: boolean, sendNow?: string): Promise<void> {
		this.chiamateInterrupt++;
		return this.#scrivi(() => {
			// la CLI risponde alla richiesta di controllo, come la vera (verificato dal vivo, 2.1.357): prima del `result`
			this.#stdout({
				type: 'control_response',
				response: { subtype: 'success', request_id: 'req' }
			});
			if (dropQueued) {
				for (const q of this.coda) if (q.id) this.#ciclo(q.id, 'cancelled');
				this.coda = [];
			}
			if (sendNow) {
				const i = this.coda.findIndex((q) => q.id === sendNow);
				if (i > 0) this.coda.unshift(...this.coda.splice(i, 1));
			}
			if (!this.turnoInCorso) return;
			// l'altro ordine possibile: la CLI dice che ha cominciato il messaggio scelto, e poi chiude il turno fermato
			const prima = !!sendNow && this.invertiSendNow && this.coda[0]?.id === sendNow;
			if (sendNow && this.coda[0]?.id === sendNow) this.sendNowRiusciti.push(this.coda[0].testo);
			if (prima) this.#ciclo(sendNow, 'started');
			this.#stdout({
				type: 'result',
				subtype: 'error_during_execution',
				is_error: true,
				usage: {}
			});
			for (const id of this.nelTurno) this.#ciclo(id, 'completed');
			this.nelTurno = [];
			this.turnoInCorso = false;
			const prossimo = this.coda.shift();
			if (prossimo) this.#cominciaDa(prossimo, prima);
		}, true);
	}
	/** Com'è andata l'ultima richiesta di togliere un messaggio dalla fila, per id: rifiutata dal lato Rust, o mandata alla CLI. */
	cancelUltimo = new Map<string, 'rifiutato' | 'mandato'>();
	/** I testi che `send_now` ha trovato nella fila e la CLI ha cominciato come turno nuovo (nessuno di loro è «già letto» nel turno fermato). */
	sendNowRiusciti: string[] = [];
	cancelMessage = (_sid: string, id: string): Promise<boolean> => {
		if (this.rifiutaCancel > 0) {
			this.rifiutaCancel--;
			this.cancelUltimo.set(id, 'rifiutato');
			return Promise.reject(new Error('rust_agent_non_accetta_input'));
		}
		this.cancelUltimo.set(id, 'mandato');
		return this.#cancella(id);
	};
	#cancella = (id: string): Promise<boolean> =>
		this.vivo
			? this.#scrivi(() => {
					const i = this.coda.findIndex((q) => q.id === id);
					if (i >= 0) {
						this.coda.splice(i, 1);
						this.#ciclo(id, 'cancelled');
					}
				}, true).then(() => true)
			: Promise.resolve(false);
	async setModel(): Promise<boolean> {
		return true;
	}
	async setEffort(): Promise<boolean> {
		return true;
	}
	async stop(): Promise<void> {
		this.muori();
	}

	/** Una riga sullo stdin. Un messaggio a un processo morto è un errore (`agent_send`); un'interruzione o un ritiro a un processo che non c'è non fanno niente. */
	#scrivi(effetto: () => void, aMortoSilenzio = false): Promise<void> {
		if (!this.vivo)
			return aMortoSilenzio ? Promise.resolve() : Promise.reject(new Error('processo chiuso'));
		return new Promise<void>((ok, no) => {
			this.stdin.push(() => {
				if (!this.vivo) return aMortoSilenzio ? ok() : no(new Error('processo chiuso'));
				effetto();
				ok();
			});
		});
	}

	/** La CLI comincia un messaggio che aspettava: è un turno nuovo. */
	#cominciaDa(q: { id: string; testo: string }, senzaStarted = false): void {
		if (q.id && !senzaStarted) this.#ciclo(q.id, 'started');
		this.turnoInCorso = true;
		this.nelTurno = q.id ? [q.id] : [];
		this.turnoDi = q.testo;
		this.#conta(q.testo);
	}

	// ── ciò che la prova decide quando succeda ──
	/** `system/init`: la CLI dice che cosa sa fare. */
	init(): void {
		this.#stdout({
			type: 'system',
			subtype: 'init',
			model: 'claude-haiku-5',
			capabilities: this.capacita
		});
	}
	/** La CLI legge una riga dello stdin. */
	leggiStdin(): boolean {
		const f = this.stdin.shift();
		f?.();
		return !!f;
	}
	/** Il turno arriva a un confine fra due richieste al modello: la CLI legge ciò che ha in fila. */
	passo(): boolean {
		if (!this.turnoInCorso || !this.coda.length) return false;
		for (const q of this.coda.splice(0)) {
			if (q.id) {
				this.#ciclo(q.id, 'started');
				this.nelTurno.push(q.id);
			}
			this.#conta(q.testo);
		}
		return true;
	}
	/** Il turno finisce; se la CLI ha un messaggio in fila lo comincia da sola. */
	fine(): boolean {
		if (!this.turnoInCorso) return false;
		this.#stdout({
			type: 'assistant',
			message: { content: [{ type: 'text', text: `risposta a ${this.turnoDi}` }] }
		});
		this.#stdout({ type: 'result', subtype: 'success', is_error: false, usage: {} });
		for (const id of this.nelTurno) this.#ciclo(id, 'completed');
		this.nelTurno = [];
		this.turnoInCorso = false;
		const prossimo = this.coda.shift();
		if (prossimo) this.#cominciaDa(prossimo);
		return true;
	}
	/** Il turno finisce con un errore (il limite d'uso): se la CLI ha un messaggio in fila lo comincia da sola, come fa. */
	fineConErrore(): boolean {
		if (!this.turnoInCorso) return false;
		this.#stdout({
			type: 'result',
			subtype: 'error_during_execution',
			is_error: true,
			result: 'Limite raggiunto',
			usage: {}
		});
		for (const id of this.nelTurno) this.#ciclo(id, 'completed');
		this.nelTurno = [];
		this.turnoInCorso = false;
		const prossimo = this.coda.shift();
		if (prossimo) this.#cominciaDa(prossimo);
		return true;
	}
	/** La CLI dice una riga all'app. */
	dici(): boolean {
		const l = this.uscita.shift();
		if (!l) return false;
		if (l.kind === 'stdout') {
			const o = JSON.parse(l.line) as { type?: string; state?: string; command_uuid?: string };
			const testo = o.command_uuid ? this.#testi.get(o.command_uuid) : undefined;
			if (o.type === 'command_lifecycle' && o.state === 'started' && testo)
				this.startedVisti.set(testo, (this.startedVisti.get(testo) ?? 0) + 1);
		}
		this.#onLine?.(l);
		return true;
	}
	/** Il processo muore: le righe che aveva già scritto arrivano, poi l'uscita; quello che l'app aveva scritto e lui non aveva letto si perde. */
	muori(): void {
		if (!this.vivo) return;
		this.vivo = false;
		this.turnoInCorso = false;
		const attese = this.stdin;
		this.stdin = [];
		for (const f of attese) f();
		this.uscita.push({ kind: 'exit', code: 1 });
	}
}

/** Codex: il messaggio entra subito nel turno in corso (`turn/steer`); la risposta dell'app-server arriva quando lo decide la prova. */
export class ProcessoCodex implements Adapter {
	vivo = true;
	turnoInCorso = false;
	esecuzioni = new Map<string, number>();
	turniNuovi: string[] = [];
	chiamateInterrupt = 0;
	turniInsieme: string[] = [];
	#ascolto: AgentEventListener | undefined;
	#sessione = 'codex-1';
	uscita: AgentEvent[] = [];
	steerInVolo: Array<{ testo: string; ok: (o: MidTurnOutcome) => void; no: (e: Error) => void }> =
		[];
	#n = 0;

	#conta(testo: string): void {
		this.esecuzioni.set(testo, (this.esecuzioni.get(testo) ?? 0) + 1);
	}
	async send(o: SendOptions): Promise<string> {
		// un turno dopo che il processo è morto lo fa ripartire
		this.vivo = true;
		if (this.turnoInCorso) this.turniInsieme.push(o.prompt);
		this.turnoInCorso = true;
		this.turniNuovi.push(o.prompt);
		this.#conta(o.prompt);
		return this.#sessione;
	}
	async interrupt(): Promise<void> {
		this.chiamateInterrupt++;
		if (!this.turnoInCorso) return;
		this.turnoInCorso = false;
		this.uscita.push({
			type: 'done',
			id: `c${++this.#n}`,
			sessionId: this.#sessione,
			status: 'cancelled'
		});
	}
	async stop(): Promise<void> {
		this.muori();
	}
	midTurn(): MidTurnMode {
		return 'immediate';
	}
	/** I testi che l'app ha dato con `turn/steer` al turno che lavora. */
	messaggiSteer: string[] = [];
	steer(m: MidTurnMessage): Promise<MidTurnOutcome> {
		this.messaggiSteer.push(m.prompt);
		return new Promise((ok, no) => {
			if (!this.vivo) return no(new Error('processo chiuso'));
			this.steerInVolo.push({
				testo: m.prompt,
				ok: (o) => {
					if (o === 'taken') this.#conta(m.prompt);
					ok(o);
				},
				no
			});
		});
	}
	onEvent(l: AgentEventListener) {
		this.#ascolto = l;
		return () => (this.#ascolto = undefined);
	}
	// ── ciò che la prova decide ──
	/** L'app-server risponde al `turn/steer` più vecchio: preso se il turno c'è ancora, `no-turn` se è già finito. */
	rispondiSteer(): boolean {
		const s = this.steerInVolo.shift();
		if (!s) return false;
		if (!this.vivo) s.no(new Error('processo chiuso'));
		else s.ok(this.turnoInCorso ? 'taken' : 'no-turn');
		return true;
	}
	/** L'app-server rifiuta il `turn/steer` più vecchio (-32600). */
	rifiutaSteer(): boolean {
		const s = this.steerInVolo.shift();
		if (!s) return false;
		s.no(new Error('turn/steer: -32600'));
		return true;
	}
	fine(): boolean {
		if (!this.turnoInCorso) return false;
		this.turnoInCorso = false;
		this.uscita.push({
			type: 'done',
			id: `c${++this.#n}`,
			sessionId: this.#sessione,
			status: 'ok'
		});
		return true;
	}
	fineConErrore(): boolean {
		if (!this.turnoInCorso) return false;
		this.turnoInCorso = false;
		this.uscita.push({
			type: 'error',
			id: `c${++this.#n}`,
			sessionId: this.#sessione,
			message: 'Limite raggiunto'
		} as AgentEvent);
		this.uscita.push({
			type: 'done',
			id: `c${++this.#n}`,
			sessionId: this.#sessione,
			status: 'error'
		});
		return true;
	}
	dici(): boolean {
		const e = this.uscita.shift();
		if (!e) return false;
		this.#ascolto?.(e);
		return true;
	}
	muori(): void {
		if (!this.vivo) return;
		this.vivo = false;
		const era = this.turnoInCorso;
		this.turnoInCorso = false;
		for (const s of this.steerInVolo.splice(0)) s.no(new Error('processo chiuso'));
		if (era)
			this.uscita.push({
				type: 'error',
				id: `c${++this.#n}`,
				sessionId: this.#sessione,
				message: 'processo chiuso'
			} as AgentEvent);
		if (era)
			this.uscita.push({
				type: 'done',
				id: `c${++this.#n}`,
				sessionId: this.#sessione,
				status: 'error'
			});
	}
}
