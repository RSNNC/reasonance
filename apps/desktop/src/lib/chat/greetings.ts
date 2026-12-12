/**
 * Incipit dello stato vuoto ("home"). Neutri, a tema risonanza/suono/vibe.
 * `pickGreeting()` ne sceglie uno a caso: ChatView è montata con `{#key chatId}`, quindi
 * cambia a ogni **nuova chat** e a ogni **apertura dell'app** (prima chat montata).
 *
 * i18n: gli incipit passano dai messaggi Paraglide (`m.home_greeting_*`) — rendono nella
 * lingua attiva. Prima area migrata come pilota della predisposizione multilingua (NFR6).
 */
import { m } from '../paraglide/messages.js';

// Funzioni-messaggio degli incipit: chiamate, restituiscono la stringa nella lingua attiva.
const GREETINGS = [
	m.home_greeting_1,
	m.home_greeting_2,
	m.home_greeting_3,
	m.home_greeting_4,
	m.home_greeting_5,
	m.home_greeting_6,
	m.home_greeting_7,
	m.home_greeting_8,
	m.home_greeting_9
] as const;

// Ricordo dell'indice dell'ultimo incipit (persiste tra i mount di ChatView nella sessione).
let lastIndex: number | undefined;

export function pickGreeting(): string {
	// Evita di ripetere lo stesso incipit due volte di fila, se possibile.
	const pool =
		lastIndex !== undefined && GREETINGS.length > 1
			? GREETINGS.map((_, i) => i).filter((i) => i !== lastIndex)
			: GREETINGS.map((_, i) => i);
	const i = pool[Math.floor(Math.random() * pool.length)]!;
	lastIndex = i;
	return GREETINGS[i]!();
}
