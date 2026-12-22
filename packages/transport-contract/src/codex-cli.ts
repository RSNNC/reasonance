/**
 * Parser del JSONL di `codex exec --json` (#209, fetta 3): normalizza gli eventi
 * thread/turn/item di Codex CLI negli `AgentEvent` condivisi.
 *
 * Schema osservato DAL VIVO su codex-cli 0.144.1 (probe col mock Responses locale,
 * scratchpad/codex-probe, ripetibile senza account):
 *   {"type":"thread.started","thread_id":"<uuid7>"}          ← id ASSEGNATO da codex
 *   {"type":"turn.started"}
 *   {"type":"item.started","item":{"id":"item_1","type":"command_execution",
 *    "command":"/bin/bash -lc '…'","aggregated_output":"","exit_code":null,"status":"in_progress"}}
 *   {"type":"item.completed","item":{…,"aggregated_output":"…","exit_code":0,"status":"completed"}}
 *   {"type":"item.completed","item":{"id":"item_2","type":"agent_message","text":"…"}}
 *   {"type":"turn.completed","usage":{"input_tokens":…,"cached_input_tokens":…,
 *    "output_tokens":…,"reasoning_output_tokens":…}}
 *   {"type":"turn.failed","error":{"message":"…"}} · {"type":"error","message":"Reconnecting…"}
 * ⚠️ CANARINO: schema dichiarato non-contrattuale dagli integratori (issue #20952) e
 * release settimanali → ri-verificare a ogni upgrade (probe ripetibile).
 *
 * Particolarità:
 *  - il thread_id è di CODEX (nessun --session-id): il parser lo cattura e da lì in poi
 *    TIMBRA gli eventi con quello — l'adapter risolve send() con questo id, che è ciò
 *    che si persiste e si passa a `codex exec resume <id>`;
 *  - gli `error` top-level sono avvisi di retry (codex riprova da sé) → status, non errore;
 *    il fallimento vero è `turn.failed`;
 *  - anche gli ITEM `error` sono avvisi: il turno prosegue e finisce bene (i metadati del modello
 *    mancanti; il modello cambiato alla ripresa, #350) → status. Prima erano errori, e
 *    l'interfaccia diceva «Codex si è fermato» sopra una risposta giusta;
 *  - `agent_message` arriva COMPLETO a fine item (niente delta) → un blocco testo per item.
 */
import type { AgentEvent } from './events';
import { CodexAppServerParser } from './codex-app-server';

interface CodexItem {
	id?: string;
	type?: string;
	text?: string;
	command?: string;
	aggregated_output?: string;
	exit_code?: number | null;
	status?: string;
	message?: string;
	[k: string]: unknown;
}

interface CodexLine {
	type?: string;
	thread_id?: string;
	item?: CodexItem;
	message?: string;
	error?: { message?: string };
	usage?: {
		input_tokens?: number;
		cached_input_tokens?: number;
		output_tokens?: number;
	};
}

export class CodexCliParser {
	private n = 0;
	private sessionId: string;
	private capturedThreadId: string | null = null;
	private plainLines: string[] = [];
	private turnDone = false;
	/**
	 * Le righe di `codex app-server` (#421): JSON-RPC, con `method`. Il nucleo usa il processo della chat quando può e
	 * ripiega su `exec` quando non può, e la pagina non deve saperlo: lo stesso lettore legge le due forme.
	 */
	private readonly appServer: CodexAppServerParser;

	/** `prefix`: disambigua gli id fra TURNI diversi (ogni turno codex è un processo nuovo). */
	constructor(
		provisionalSessionId: string,
		private readonly prefix = ''
	) {
		this.sessionId = provisionalSessionId;
		this.appServer = new CodexAppServerParser(provisionalSessionId, prefix);
	}

	/** Il thread id di codex, appena noto (= il session id vero da persistere/riprendere). */
	threadId(): string | null {
		return this.capturedThreadId ?? this.appServer.threadId();
	}

	/** Testo non-JSON accumulato (diagnostica in chiaro della CLI). */
	plainOutput(): string | undefined {
		const s = this.plainLines.join('\n').trim();
		return s.length > 0 ? s : undefined;
	}

	/** true se il turno ha già chiuso (turn.completed/failed): l'exit dopo è fisiologico. */
	isTurnDone(): boolean {
		return this.turnDone || this.appServer.isTurnDone();
	}

	push(raw: string): AgentEvent[] {
		const line = raw.trim();
		if (line === '') return [];
		if (!line.startsWith('{')) {
			this.plainLines.push(line);
			return [];
		}
		let v: CodexLine;
		try {
			v = JSON.parse(line) as CodexLine;
		} catch {
			this.plainLines.push(line);
			return [];
		}
		if (typeof v !== 'object' || v === null) {
			this.plainLines.push(line);
			return [];
		}
		// `codex app-server` (#421): le notifiche hanno `method`, la risposta dei limiti `risposta`
		if ('method' in v || 'risposta' in v)
			return this.appServer.pushJson(v as Record<string, unknown>);
		switch (v.type) {
			case 'thread.started':
				if (v.thread_id) {
					this.capturedThreadId = v.thread_id;
					this.sessionId = v.thread_id; // da qui in poi gli eventi portano l'id VERO
				}
				return [];
			case 'turn.started':
				return [];
			case 'item.started':
			case 'item.updated':
				return this.onItemStarted(v.item ?? {});
			case 'item.completed':
				return this.onItemCompleted(v.item ?? {});
			case 'turn.completed':
				return this.onTurnCompleted(v);
			case 'turn.failed':
				this.turnDone = true;
				return [
					this.error(v.error?.message ?? 'Turno fallito (dettaglio non disponibile).'),
					{ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'error' }
				];
			case 'error':
				// Avviso transitorio (es. «Reconnecting… 2/5»): codex riprova da sé; il
				// fallimento definitivo arriva come turn.failed.
				return [this.status(v.message ?? 'avviso codex')];
			default:
				return [this.status(`codex: evento ${v.type ?? 'senza tipo'}`)];
		}
	}

	private onItemStarted(item: CodexItem): AgentEvent[] {
		// agent_message/reasoning arrivano completi su item.completed; gli item "azione"
		// (command_execution, file_change, mcp_tool_call, web_search…) si mostrano subito.
		if (item.type === 'agent_message' || item.type === 'reasoning' || item.type === 'error') {
			return [];
		}
		return [
			{
				type: 'tool_use',
				id: this.id(),
				sessionId: this.sessionId,
				toolUseId: this.itemKey(item),
				toolName: item.type ?? 'azione',
				input: item.command ?? item
			}
		];
	}

	private onItemCompleted(item: CodexItem): AgentEvent[] {
		switch (item.type) {
			case 'agent_message':
				return [
					{
						type: 'text',
						id: this.id(),
						sessionId: this.sessionId,
						role: 'assistant',
						blockId: `${this.sessionId}#${this.prefix}c${this.n}`,
						text: item.text ?? '',
						done: true
					}
				];
			case 'reasoning':
				return [
					{
						type: 'thinking',
						id: this.id(),
						sessionId: this.sessionId,
						blockId: `${this.sessionId}#${this.prefix}r${this.n}`,
						text: item.text ?? '',
						done: true
					}
				];
			case 'error':
				// Un avviso, non un errore: il turno prosegue e finisce bene. Visti dal vivo: i metadati del
				// modello mancanti, e il modello cambiato alla ripresa (#350, codex-cli 0.166.0: «This session was
				// recorded with model `x` but is resuming with `y`…», poi la risposta giusta). Il fallimento vero è
				// `turn.failed`.
				return [this.status(item.message ?? 'avviso codex')];
			default:
				return [
					{
						type: 'tool_result',
						id: this.id(),
						sessionId: this.sessionId,
						toolUseId: this.itemKey(item),
						output: item.aggregated_output ?? item,
						isError: typeof item.exit_code === 'number' && item.exit_code !== 0
					}
				];
		}
	}

	/**
	 * ⚠️ #272 — qui NON si emette `contextTokens`, e non è una dimenticanza: Codex non ci dice quanto
	 * è pieno il contesto. Tre fatti, tutti verificati sul sorgente di Codex (`openai/codex`), non
	 * sulla documentazione:
	 *
	 * 1. `cached_input_tokens` è un SOTTOINSIEME di `input_tokens`, non un valore da sommarci —
	 *    Codex stesso, per ricavare la parte non-cached, fa `input_tokens - cached_input_tokens`
	 *    (`protocol.rs`, `TokenUsage::non_cached_input`). Il vecchio `input + cached` contava due
	 *    volte i token in cache: era il «numero sbagliato» del collaudo. Visibile nel probe reale su
	 *    Windows: **24597 input di cui 22016 cached** — sommandoli il numero quasi raddoppiava.
	 *    ⚠️ È la semantica OpenAI: in quella **Anthropic** la cache è invece ADDITIVA, e sommare è
	 *    giusto. Da qui l'errore: lo stesso codice, due significati opposti.
	 * 2. L'`usage` di `turn.completed` è il **totale cumulativo del thread**, non l'ultimo turno
	 *    (`event_processor_with_jsonl_output.rs`, `usage_from_last_total`). Come riempimento del
	 *    contesto sarebbe sbagliato per costruzione: cresce a ogni turno, il contesto no.
	 * 3. Il dato giusto (`last_token_usage` + `model_context_window`) esiste dentro Codex ma **non
	 *    esce**: la notifica `ThreadTokenUsageUpdated` viene solo bufferizzata, mai stampata in
	 *    `--json`.
	 *
	 * Quindi il misuratore si nasconde (è condizionato a `contextTokens > 0`) invece di mostrare un
	 * numero inventato. I token restano riportati come consumo, che è ciò che sono davvero.
	 */
	private onTurnCompleted(v: CodexLine): AgentEvent[] {
		const u = v.usage ?? {};
		const input = u.input_tokens ?? 0;
		const output = u.output_tokens ?? 0;
		const out: AgentEvent[] = [];
		if (input + output > 0) {
			out.push({
				type: 'usage',
				id: this.id(),
				sessionId: this.sessionId,
				inputTokens: input,
				outputTokens: output
			});
		}
		this.turnDone = true;
		out.push({ type: 'done', id: this.id(), sessionId: this.sessionId, status: 'ok' });
		return out;
	}

	/** Chiave stabile dell'item per accoppiare tool_use↔tool_result fra started/completed. */
	private itemKey(item: CodexItem): string {
		return item.id != null ? `${this.prefix}${item.id}` : `${this.prefix}item?`;
	}

	private id(): string {
		return `${this.sessionId}-${this.prefix}x${++this.n}`;
	}

	private status(message: string): AgentEvent {
		return { type: 'status', id: this.id(), sessionId: this.sessionId, message };
	}

	private error(message: string): AgentEvent {
		return { type: 'error', id: this.id(), sessionId: this.sessionId, message };
	}
}
