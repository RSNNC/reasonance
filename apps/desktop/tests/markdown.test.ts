import { test, expect } from 'vitest';
import {
	renderMarkdown,
	stripInlineMarkdown,
	stripBlockMarkdown,
	linearizeSentences
} from '../src/lib/chat/markdown';

// Il markdown della chat arriva da Claude, che può CITARE contenuto arbitrario (file letti,
// output di comandi): il rendering deve essere sicuro per costruzione, non per fiducia.

test('markdown base: grassetto, corsivo, codice, liste, titoli', () => {
	const html = renderMarkdown('# Titolo\n\n**forte** e *corsivo* e `codice`\n\n- uno\n- due');
	expect(html).toContain('<h1>Titolo</h1>');
	expect(html).toContain('<strong>forte</strong>');
	expect(html).toContain('<em>corsivo</em>');
	expect(html).toContain('<code>codice</code>');
	expect(html).toContain('<li>uno</li>');
});

test('GFM: tabelle e strikethrough', () => {
	const html = renderMarkdown('| a | b |\n| - | - |\n| 1 | 2 |\n\n~~via~~');
	expect(html).toContain('<table>');
	expect(html).toContain('<del>via</del>');
});

test('sicurezza: HTML embedded ESCAPATO, mai iniettato', () => {
	const html = renderMarkdown('ciao <script>alert(1)</script> <img src=x onerror=alert(1)>');
	expect(html).not.toContain('<script>');
	expect(html).not.toContain('<img');
	expect(html).toContain('&lt;script&gt;');
});

test('sicurezza: protocolli pericolosi droppati dai link', () => {
	const html = renderMarkdown('[click](javascript:alert(1)) e [ok](https://example.com)');
	expect(html).not.toContain('javascript:');
	expect(html).toContain('href="https://example.com"');
});

test('i link del layer visivo (aria-hidden) non sono tabbabili', () => {
	const html = renderMarkdown('[sito](https://example.com)');
	expect(html).toContain('<a tabindex="-1"');
});

test('stripInlineMarkdown: lo screen reader non sente i marcatori', () => {
	expect(stripInlineMarkdown('testo **forte** e `codice`. ')).toBe('testo forte e codice. ');
	expect(stripInlineMarkdown('vedi [il sito](https://example.com) ora')).toBe(
		'vedi il sito (https://example.com) ora'
	);
});

// --- Linearizzazione per braille (FR7.10 · #82): il display braille appiattisce su una riga, i
// marcatori di blocco grezzi (#, >, |, ---, punti elenco) diventano rumore. ---

test('stripBlockMarkdown: titoli, citazioni, elenchi e separatori spariscono come marcatori', () => {
	expect(stripBlockMarkdown('## Titolo\n')).toBe('Titolo\n');
	expect(stripBlockMarkdown('> citazione\n')).toBe('citazione\n');
	expect(stripBlockMarkdown('- primo punto\n')).toBe('primo punto\n');
	expect(stripBlockMarkdown('3. terzo\n')).toBe('terzo\n');
	expect(stripBlockMarkdown('---\n')).toBe(''); // separatore orizzontale → via
	expect(stripBlockMarkdown('| a | b |\n')).toBe(' a b \n'); // celle → testo
	expect(stripBlockMarkdown('| --- | :--: |\n')).toBe(''); // riga di allineamento tabella → via
});

test('linearizeSentences: fuori dal codice ripulisce blocco + inline, in ordine 1:1', () => {
	const out = linearizeSentences(['## Titolo\n', 'Testo **forte** e `x`. ']);
	expect(out).toEqual(['Titolo\n', 'Testo forte e x. ']);
	expect(out.length).toBe(2); // mappatura 1:1 → lo streaming append-only resta identico
});

test('linearizeSentences: il CONTENUTO di un recinto di codice resta INTATTO (niente falsi marcatori)', () => {
	// `# commento`, `- 1` e `a || b` NON sono markdown: dentro il codice non vanno toccati.
	const out = linearizeSentences([
		'Esempio:\n',
		'```py\n',
		'# commento\n',
		'- 1\n',
		'if a || b:\n',
		'```\n',
		'Fine.'
	]);
	expect(out).toEqual([
		'Esempio:\n',
		'codice py:', // apertura con lingua → etichetta parlata
		'# commento\n', // verbatim
		'- 1\n', // verbatim (NON diventa "1")
		'if a || b:\n', // verbatim (le pipe NON diventano spazi)
		'', // chiusura recinto → via
		'Fine.'
	]);
});

test('linearizeSentences: recinto nudo senza lingua non annuncia, ma toglie i backtick', () => {
	const out = linearizeSentences(['```\n', 'valore\n', '```\n']);
	expect(out).toEqual(['', 'valore\n', '']);
});
