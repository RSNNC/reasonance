/**
 * La frase mentre l'AI comincia, prima che arrivi il primo passo in parole: quella del percorso
 * (`percorso/app.js`, «Sto leggendo la tua richiesta»). Una sola, ferma: le 18 frasi buffe che ruotavano
 * sono state tolte dal proprietario (08/12/2026, revisione estetica, gruppo D).
 */
import { m } from '../paraglide/messages.js';

export function pickWorkingPhrase(): string {
	return m.chat_frase_lavoro();
}
