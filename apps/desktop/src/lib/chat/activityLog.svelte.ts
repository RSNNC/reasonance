/**
 * Registro delle azioni tecniche per chat (scheda "Attività" del pannello di lavoro).
 * La chat resta "umana" (stato amichevole); il grezzo — tool, risultati, diff — vive QUI,
 * sempre consultabile on-demand senza sporcare la conversazione (direzione Caffeine).
 * In-memory (non persistito): è il registro della sessione di lavoro corrente.
 */

export interface ActivityEntry {
	id: string;
	kind: 'tool_use' | 'tool_result' | 'diff' | 'error';
	/** Riga leggibile (es. la frase amichevole "Reasonance is reading …"). */
	title: string;
	/** Dettaglio grezzo (input JSON, output, patch), mostrato a richiesta. */
	detail?: string;
	isError?: boolean;
}

const CAP_PER_CHAT = 200;
const CAP_DETAIL = 4_000;

/** Compatta un valore per il dettaglio, senza far esplodere la memoria del registro. */
export function toDetail(value: unknown): string | undefined {
	if (value == null) return undefined;
	const s = typeof value === 'string' ? value : JSON.stringify(value, null, 1);
	if (!s) return undefined;
	return s.length > CAP_DETAIL ? s.slice(0, CAP_DETAIL) + '…' : s;
}

class ActivityLog {
	#byChat = $state<Record<string, ActivityEntry[]>>({});

	forChat(chatId: string | null | undefined): ActivityEntry[] {
		return chatId ? (this.#byChat[chatId] ?? []) : [];
	}

	push(chatId: string, entry: ActivityEntry): void {
		const next = [...(this.#byChat[chatId] ?? []), entry];
		if (next.length > CAP_PER_CHAT) next.splice(0, next.length - CAP_PER_CHAT);
		this.#byChat = { ...this.#byChat, [chatId]: next };
	}
}

export const activityLog = new ActivityLog();
