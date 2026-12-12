/**
 * Come si collega ciascuna AI del computer (#351): la spiegazione di «Collega», nel benvenuto e nelle Impostazioni.
 * L'accesso si fa nella CLI, in un terminale; Reasonance poi ricontrolla. Le frasi stanno nella ricetta di ogni CLI
 * (#296 F1, `presentation.connect`), e seguono le CLI di novembre 2026:
 * l'account Google personale passa da Antigravity CLI (Gemini CLI non lo serve più dal 18/06/2026, #359) e Qwen non ha
 * più l'accesso gratuito dal 15/04/2026 (#360).
 */
import type { CliId } from './cli';
import { ricetta } from './recipes';

/** Un pezzo della frase: testo, o un comando da scrivere (in voce dati). */
export type Parte = string | { codice: string };

/** «Apri un terminale, scrivi …»: la frase intera, nella lingua attiva (testo e comandi, nell'ordine in cui la lingua li dice). */
export function comeSiCollega(cli: CliId): readonly Parte[] {
	return ricetta(cli).presentation.connect.map((p) =>
		typeof p === 'string' ? p : { codice: p.code }
	);
}
