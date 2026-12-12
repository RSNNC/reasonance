import { test, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Testo from '../src/lib/interfaccia/Testo.svelte';
import type { TextUiBlock } from '../src/lib/chat/types';

// #82 · FR7.10 — L'uscita si legge in braille. Un display braille APPIATTISCE il contenuto su una riga: i marcatori
// di blocco grezzi (#, >, |, ---, punti elenco) e i recinti ``` si leggerebbero come rumore. Dalla #379 il braille legge
// il testo VERO della risposta (prima c'era una copia fatta di frasi, `.sr-only`): il markdown reso, dove i marcatori
// sono diventati struttura (titoli, elenchi, tabelle) e il codice resta intatto. Mentre arriva, è nascosto.

function testo(sentences: string[]): TextUiBlock {
	return { kind: 'text', id: 'b1', role: 'assistant', sentences, draft: '' };
}

test('il testo vero: le parole restano, i marcatori di blocco diventano struttura', async () => {
	await render(Testo, {
		blocco: testo([
			'## Titolo\n',
			'- primo punto\n',
			'\n',
			'| a | b |\n',
			'| - | - |\n',
			'Testo **forte** e `x`. '
		])
	});
	const md = document.querySelector('.md')!;
	expect(md.getAttribute('aria-hidden'), 'finita, la risposta è il testo per tutti').toBeNull();
	expect(document.querySelector('.sr-only'), 'niente copia').toBeNull();
	const t = md.textContent!;
	expect(t).toContain('Titolo');
	expect(t).toContain('primo punto');
	expect(t.replace(/\s+/g, ' ')).toContain('Testo forte e x');
	expect(t).not.toContain('#');
	expect(t).not.toContain('|');
	expect(t).not.toContain('**');
	expect(t).not.toContain('`');
	// la struttura vera: il titolo al suo livello nella pagina (la pagina ha il suo titolo), l'elenco, la tabella
	expect(md.querySelector('h2')?.getAttribute('aria-level')).toBe('4');
	expect(md.querySelector('li')?.textContent).toBe('primo punto');
	expect(md.querySelectorAll('td, th').length).toBeGreaterThan(0);
});

test('il codice dentro un recinto resta INTATTO nel braille (i suoi #/|| non sono marcatori)', async () => {
	await render(Testo, {
		blocco: testo(['Esempio:\n', '```py\n', '# vero commento\n', 'if a || b:\n', '```\n'])
	});
	const codice = document.querySelector('.md pre code')!.textContent!;
	expect(codice).toContain('# vero commento');
	expect(codice).toContain('if a || b:');
	expect(document.querySelector('.md')!.textContent).not.toContain('```');
});

test('mentre arriva è nascosto allo screen reader, e i suoi link non si raggiungono; finita, sì (#379)', async () => {
	const blocco = testo(['Vedi [la guida](https://example.com/guida). ']);
	const screen = await render(Testo, { blocco, inArrivo: true });
	const md = document.querySelector('.md')!;
	const link = () => md.querySelector('a')!;
	expect(md.getAttribute('aria-hidden')).toBe('true');
	expect(link().tabIndex).toBe(-1);
	await screen.rerender({ blocco, inArrivo: false });
	await expect.poll(() => md.getAttribute('aria-hidden')).toBeNull();
	expect(link().hasAttribute('tabindex'), 'il link si raggiunge con Tab').toBe(false);
	expect(link().tabIndex).toBe(0);
});
