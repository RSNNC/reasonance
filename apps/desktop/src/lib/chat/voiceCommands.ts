/**
 * Comandi vocali della dettatura (voce #5, Fetta 3 — pilotabilità): se l'INTERA frase
 * dettata è un comando, si esegue invece di inserirla. Solo frasi-comando esatte
 * (niente parsing dentro il testo: prevedibile, zero falsi positivi a metà dettato).
 */
import { m } from '../paraglide/messages.js';

export type VoiceCommand = 'send' | 'discard' | 'clear';

/** Le frasi che dice la persona sono messaggi: in ogni lingua sono le sue parole. Si leggono a ogni riconoscimento. */
const comandi = (): ReadonlyArray<[VoiceCommand, ReadonlyArray<string>]> => [
	['send', [m.chat_voce_invia_1(), m.chat_voce_invia_2(), m.chat_voce_invia_3()]],
	['clear', [m.chat_voce_svuota_1(), m.chat_voce_svuota_2()]],
	['discard', [m.chat_voce_annulla_1(), m.chat_voce_annulla_2(), m.chat_voce_annulla_3()]]
];

/** Riconosce un comando se `text` è SOLO quel comando (punteggiatura finale tollerata). */
export function parseVoiceCommand(text: string): VoiceCommand | null {
	const t = text
		.trim()
		.toLowerCase()
		.replace(/[.!?,;:]+$/u, '')
		.trim();
	for (const [kind, phrases] of comandi()) {
		if (phrases.includes(t)) return kind;
	}
	return null;
}
