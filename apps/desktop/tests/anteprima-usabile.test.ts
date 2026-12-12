import { test, expect } from 'vitest';
import { puoUsareLAnteprima } from '../src/lib/transport/ai';
import { RICETTE } from '../src/lib/transport/recipes';

// #262 — chi può usare l'anteprima: il canale API sempre (gli strumenti li dà Reasonance), una CLI se la sua ricetta
// riceve il server MCP e il server è acceso. Dopo la #262 tutte e sei le CLI di oggi li ricevono.
test('le sei CLI di oggi ricevono gli strumenti, se il server è acceso', () => {
	for (const r of RICETTE) {
		expect(r.mcpInject, r.cliId).not.toBe('none');
		expect(
			puoUsareLAnteprima({ channel: 'cli', cli: r.cliId as never, model: 'default' }, true),
			r.cliId
		).toBe(true);
		expect(
			puoUsareLAnteprima({ channel: 'cli', cli: r.cliId as never, model: 'default' }, false),
			r.cliId
		).toBe(false);
	}
	expect(puoUsareLAnteprima({ channel: 'subscription', model: 'default' }, true)).toBe(true);
	expect(puoUsareLAnteprima(undefined, false)).toBe(false);
});

test('il canale API li ha sempre; una CLI ritirata mai', () => {
	expect(
		puoUsareLAnteprima({ channel: 'api', provider: 'anthropic', modelId: 'x' } as never, false)
	).toBe(true);
	expect(
		puoUsareLAnteprima({ channel: 'cli', cli: 'gemini' as never, model: 'default' }, true)
	).toBe(false);
});
