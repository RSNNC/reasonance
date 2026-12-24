import type { HistoryEntry } from '@reasonance/transport-contract';
import type { UiMessage } from './types';

/**
 * Appiattisce la trascrizione UI in turni di SOLO testo, per re-iniettare il contesto di
 * una chat ripresa nel trasporto API dopo un riavvio (#195).
 *
 * La cronologia ricostruita è testo↔testo: tiene solo il testo visibile dei messaggi
 * (i blocchi tool/thinking/diff/permesso NON round-trippano nel wire format dei provider —
 * firme e reasoning cifrato andrebbero replayati intatti — quindi si riducono al testo del
 * turno); le immagini diventano una nota. Fonde i turni consecutivi dello stesso ruolo e
 * scarta i vuoti, così la cronologia resta ALTERNATA (Anthropic esige ruoli alternati) e
 * valida per tutti i provider. Scarta infine una coda di turni utente senza risposta
 * (turno interrotto/crash), che altrimenti — seguìta dal nuovo prompt utente — darebbe due
 * 'user' di fila: è anche il contesto meno utile (l'utente sta per riscrivere).
 */
export function flattenHistory(messages: readonly UiMessage[]): HistoryEntry[] {
	const out: HistoryEntry[] = [];
	const metti = (role: HistoryEntry['role'], text: string) => {
		if (!text) return;
		const last = out[out.length - 1];
		if (last && last.role === role) {
			out[out.length - 1] = { role, text: `${last.text}\n\n${text}` };
		} else {
			out.push({ role, text });
		}
	};
	for (const m of messages) {
		let parts: string[] = [];
		for (const b of m.blocks) {
			if (b.kind === 'text') {
				const t = [...b.sentences, b.draft].join(' ').trim();
				if (t) parts.push(t);
			} else if (b.kind === 'image') {
				parts.push('[attached image]');
			} else if (b.kind === 'question' && b.domande.length) {
				// la domanda fatta con lo strumento delle domande è parte di ciò che l'AI ha detto
				parts.push(b.domande.join('\n'));
			} else if (b.kind === 'preso') {
				// il messaggio che la persona ha scritto mentre l'AI lavorava (#396): è dell'utente, nel punto in cui l'AI l'ha letto
				metti(m.role, parts.join('\n\n').trim());
				parts = [];
				metti('user', b.testo.trim());
			}
		}
		metti(m.role, parts.join('\n\n').trim());
	}
	while (out.length > 0 && out[out.length - 1]!.role === 'user') out.pop();
	return out;
}
