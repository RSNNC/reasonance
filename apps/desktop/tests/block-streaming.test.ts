import { test, expect } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Testo from '../src/lib/interfaccia/Testo.svelte';
import type { TextUiBlock } from '../src/lib/chat/types';

// #308 P-02 — nel DOM: mentre la risposta cresce, i blocchi già chiusi restano GLI STESSI nodi (prima ogni pezzo
// rimpiazzava tutto l'HTML della risposta, con l'impaginazione da rifare).

const blocco = (testo: string): TextUiBlock => ({
	kind: 'text',
	id: 't1',
	role: 'assistant',
	sentences: [],
	draft: testo
});

const RISPOSTA =
	'## Piano\n\nTre passi, **in ordine**:\n\n1. leggere il file\n2. cambiare `config.ts`\n3. provare\n\n```ts\nconst porta = 1420;\n\nexport default porta;\n```\n\n| file | stato |\n|---|---|\n| config.ts | da cambiare |\n\nFatto questo, si prova con `pnpm collauda`.\n';

test('i blocchi chiusi restano gli stessi nodi del DOM mentre la risposta cresce', async () => {
	const parole = RISPOSTA.match(/\S+\s*|\s+/g)!;
	const screen = await render(Testo, { blocco: blocco(parole.slice(0, 6).join('')) });
	const titolo = () => document.querySelector('.md h2');
	await expect.poll(titolo).not.toBeNull();
	const primo = titolo();

	for (let i = 7; i <= parole.length; i++) {
		await screen.rerender({ blocco: blocco(parole.slice(0, i).join('')) });
	}
	expect(titolo()).toBe(primo); // lo stesso nodo, non uno ricreato uguale
	expect(document.querySelector('.md table')).not.toBeNull();
	expect(document.querySelector('.md pre code')?.textContent).toContain('export default porta;');
	// mentre arriva, il cursore in fosforo: la classe che lo accende
	expect(document.querySelector('.md')?.classList.contains('arriva')).toBe(true);

	await page.viewport(720, 640);
	await page.screenshot({ path: '../../../screenshot-app-test/markdown/risposta-a-pezzi.png' });
});
