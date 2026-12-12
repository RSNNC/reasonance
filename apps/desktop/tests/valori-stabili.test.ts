import { test, expect } from 'vitest';
import { siApreQui, doveSiApre, doveSiApreNelDisegno } from '../src/lib/file/apri';
import { tipoDiAccesso, ricetta } from '../src/lib/transport/recipes';
import { identita } from '../src/lib/transport/ai';
import { TUTTE_LE_CLI } from '../src/lib/transport/cli';
import type { ModelSelection } from '../src/lib/chat/modelSelection';

/**
 * L'interfaccia a volte deve decidere in base a una frase della logica («si apre nel Codice?», «è un abbonamento?»).
 * Le frasi sono nella lingua attiva e si traducono: per decidere ci sono questi valori stabili (#383), che non
 * cambiano con la lingua. Chi confronta il testo di `doveSiApre` o di `IdentitaAi.come` smette di funzionare quando
 * la frase è tradotta.
 */

test('il testo e le immagini si aprono qui; il resto dice dove', () => {
	expect(siApreQui('testo')).toBe(true);
	expect(siApreQui('immagine')).toBe(true);
	for (const n of ['programma', 'cartella', 'altro'] as const) {
		expect(siApreQui(n)).toBe(false);
		expect(doveSiApreNelDisegno(n), n).toBe(doveSiApre(n));
	}
	expect(doveSiApreNelDisegno('testo')).toBe('si apre qui');
});

test('che specie di accesso ha ogni CLI, detta dalla ricetta e non dalla frase', () => {
	expect(Object.fromEntries(TUTTE_LE_CLI.map((c) => [c, tipoDiAccesso(c)]))).toEqual({
		claude: 'abbonamento',
		antigravity: 'account',
		qwen: 'altro',
		codex: 'account',
		opencode: 'altro',
		qoder: 'account'
	});
	expect(tipoDiAccesso('una-cli-che-non-c-e')).toBe('altro');
});

test('l’identità porta la specie di accesso accanto alla frase', () => {
	const sub: ModelSelection = { channel: 'subscription', model: 'opus' };
	expect(identita(sub).comeTipo).toBe('abbonamento');
	expect(identita({ channel: 'cli', cli: 'codex', model: 'default' }).comeTipo).toBe('account');
	expect(identita({ channel: 'cli', cli: 'qwen', model: 'default' }).comeTipo).toBe('altro');
	expect(identita({ channel: 'api', provider: 'groq', modelId: 'x' }).comeTipo).toBe('chiave');
	expect(identita(null).comeTipo).toBe('abbonamento');
	// la frase da mostrare resta quella della ricetta
	expect(identita(sub).come).toBe(ricetta('claude').presentation.connectedVia);
});
