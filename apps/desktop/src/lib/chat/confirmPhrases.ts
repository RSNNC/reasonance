/**
 * Conferma IMMEDIATA parlata a ogni invio eyes-free (voice-spec.md §7): far capire, senza
 * guardare, che il comando è stato preso e la risposta sta arrivando. Brevi e VARIATE per
 * non annoiare (senza ripetere l’ultima).
 */
import { m } from '../paraglide/messages.js';

export const CONFIRM_PHRASES = [
	m.chat_frase_conferma_1(),
	m.chat_frase_conferma_2(),
	m.chat_frase_conferma_3(),
	m.chat_frase_conferma_4(),
	m.chat_frase_conferma_5()
] as const;

let last: string | undefined;

/** Una frase a caso, mai la stessa due volte di fila. */
export function pickConfirmPhrase(): string {
	const pool =
		last && CONFIRM_PHRASES.length > 1
			? CONFIRM_PHRASES.filter((p) => p !== last)
			: CONFIRM_PHRASES;
	const p = pool[Math.floor(Math.random() * pool.length)]!;
	last = p;
	return p;
}
