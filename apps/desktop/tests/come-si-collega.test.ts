import { test, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ComeSiCollega from '../src/lib/interfaccia/ComeSiCollega.svelte';
import claude from '../src/lib/transport/recipes/claude.json';
import antigravity from '../src/lib/transport/recipes/antigravity.json';
import qwen from '../src/lib/transport/recipes/qwen.json';
import codex from '../src/lib/transport/recipes/codex.json';
import opencode from '../src/lib/transport/recipes/opencode.json';
import qoder from '../src/lib/transport/recipes/qoder.json';
import type { CliId } from '../src/lib/transport/cli';

/**
 * «Apri un terminale, scrivi `claude` e fai l'accesso…» (#351, #383): la frase di «Collega» di una CLI, in Impostazioni e nel
 * benvenuto, è un messaggio solo per lingua (con i comandi come parametri, perché in inglese l'ordine cambia). In italiano
 * deve restare quella di sempre, parola per parola, con ogni comando in evidenza (`<code>`) e gli spazi dove stavano.
 */
const RICETTE = { claude, antigravity, qwen, codex, opencode, qoder } as unknown as Record<
	CliId,
	{ presentation: { connect: (string | { code: string })[] } }
>;

for (const cli of Object.keys(RICETTE) as CliId[]) {
	test(`${cli}: la frase di «Collega» è intera, col comando in evidenza`, async () => {
		const parti = RICETTE[cli].presentation.connect;
		const atteso = `Apri un terminale, scrivi ${parti.map((p) => (typeof p === 'string' ? p : p.code)).join('')}`;
		const { container } = await render(ComeSiCollega, { cli });
		expect((container.textContent ?? '').trim()).toBe(atteso);
		const comandi = [...container.querySelectorAll('code')].map((c) => c.textContent);
		expect(comandi).toEqual(
			parti.filter((p) => typeof p !== 'string').map((p) => (p as { code: string }).code)
		);
	});
}
