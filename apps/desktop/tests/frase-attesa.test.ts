import { describe, expect, it } from 'vitest';
import { pickWorkingPhrase } from '../src/lib/chat/workingPhrases';

// Mentre l'AI comincia la frase è una sola, quella del percorso: le 18 frasi buffe sono state tolte (08/12/2026).
describe("la frase mentre l'AI comincia", () => {
	it('è sempre «Sto leggendo la tua richiesta»', () => {
		for (let i = 0; i < 5; i++) expect(pickWorkingPhrase()).toBe('Sto leggendo la tua richiesta');
	});
});
