import { test, expect } from 'vitest';
import { renderMarkdown } from '../src/lib/chat/markdown';
import { MarkdownInStreaming, ultimoConfine } from '../src/lib/chat/markdownInStreaming';

// #308 P-02 — il patto del markdown a pezzi: a OGNI passo dello streaming, l'HTML dei blocchi chiusi
// più la coda è lo stesso del calcolo in un colpo solo. (Gli a capo fra un blocco e l'altro non
// contano: il DOM non li mostra.)

const normale = (html: string) => html.replace(/>\s+</g, '><').trim();

function aPezzi(md: MarkdownInStreaming, testo: string): string {
	const r = md.aggiorna(testo);
	return r.blocchi.map((b) => b.html).join('') + r.coda;
}

/** Fa scorrere `testo` un pezzo alla volta e confronta a ogni passo. Restituisce i blocchi chiusi. */
function scorri(testo: string, pezzi: string[]): number {
	const md = new MarkdownInStreaming();
	let acc = '';
	for (const p of pezzi) {
		acc += p;
		const atteso = normale(renderMarkdown(acc));
		const ottenuto = normale(aPezzi(md, acc));
		if (ottenuto !== atteso) {
			throw new Error(
				`diverso dopo ${JSON.stringify(acc.slice(-60))}\natteso:   ${atteso}\nottenuto: ${ottenuto}`
			);
		}
	}
	return md.aggiorna(testo).blocchi.length;
}

const aParole = (t: string) => t.match(/\S+\s*|\s+/g) ?? [];
const aCaratteri = (t: string) => [...t];

const CASI: Record<string, string> = {
	paragrafi:
		'Primo paragrafo con **grassetto**.\n\nSecondo, con `codice` e un [link](https://example.com).\n\nTerzo.\n',
	titoli: '# Uno\n\nTesto.\n\n## Due\n\nAltro testo.\n\nTitolo setext\n===\n\nFine.\n',
	elencoStretto: 'Prima:\n\n- uno\n- due\n- tre\n\nDopo l’elenco.\n',
	elencoLargo: 'Voci:\n\n- uno\n\n- due\n\n- tre\n\nDopo.\n',
	elencoNumerato: '3. tre\n4. quattro\n\n5. cinque\n\nE poi un paragrafo.\n',
	elencoAnnidato: '- a\n  - a1\n\n  - a2\n- b\n\n  continua b\n\nFuori.\n',
	citazione: '> citata\npigra\n\n> seconda citazione\n\nNormale.\n',
	recinto:
		'Codice:\n\n```ts\nconst a = 1;\n\nconst b = 2;\n\n\nfunzione();\n```\n\nDopo il codice.\n',
	recintoTilde: '~~~\nuno\n\ndue\n```\nnon chiude\n~~~\n\nFuori.\n',
	recintoLungo: '````md\n```\ndentro\n\n```\n````\n\nFuori.\n',
	recintoInElenco: '- voce\n\n  ```\n  codice\n\n  ancora\n  ```\n\nTesto.\n',
	rientrato: 'Testo.\n\n    codice rientrato\n\n    ancora codice\n\nFine.\n',
	tabella: '| a | b |\n|---|---|\n| 1 | 2 |\n\nSotto la tabella.\n\n| c |\n|---|\n| 3 |\n',
	separatore: 'Sopra.\n\n---\n\nSotto.\n\n* * *\n\nFine.\n',
	htmlCommento: 'Prima.\n\n<!-- commento\n\ncon righe vuote -->\n\nDopo.\n',
	htmlPre: '<pre>\nuno\n\ndue\n</pre>\n\nDopo.\n',
	riferimenti: 'Vedi [qui][1].\n\nAltro.\n\n[1]: https://example.com\n',
	note: 'Una nota[^n].\n\nAltro.\n\n[^n]: la nota.\n',
	compito: '- [x] fatto\n- [ ] da fare\n\nFine.\n',
	senzaAcapoFinale: 'Uno.\n\nDue senza a capo finale'
};

for (const [nome, testo] of Object.entries(CASI)) {
	test(`a pezzi = tutto insieme, parola per parola: ${nome}`, () => {
		scorri(testo, aParole(testo));
	});
	test(`a pezzi = tutto insieme, carattere per carattere: ${nome}`, () => {
		scorri(testo, aCaratteri(testo));
	});
}

test('i blocchi chiusi davvero si chiudono (altrimenti non si guadagna niente)', () => {
	const testo = CASI.paragrafi! + CASI.titoli! + CASI.recinto!;
	expect(scorri(testo, aParole(testo))).toBeGreaterThanOrEqual(5);
});

test('con definizioni di link o note non si spezza: si calcola tutto insieme', () => {
	expect(scorri(CASI.riferimenti!, aParole(CASI.riferimenti!))).toBe(0);
	expect(scorri(CASI.note!, aParole(CASI.note!))).toBe(0);
});

test('nessun confine dentro un recinto di codice, né prima di una voce che continua l’elenco', () => {
	const t = 'A.\n\n```\nx\n\ny\n```\n';
	expect(ultimoConfine(t)).toBe(t.indexOf('```'));
	expect(ultimoConfine('- a\n\n- b\n')).toBe(-1);
});

test('una riga ancora a metà non fa da confine (può ancora diventare una voce d’elenco)', () => {
	expect(ultimoConfine('- a\n\n-')).toBe(-1);
});

test('documenti casuali: a pezzi = tutto insieme a ogni passo', () => {
	const pezzi = Object.values(CASI).filter((t) => !/\[\^|\]:/.test(t));
	let seme = 7;
	const caso = () => (seme = (seme * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
	for (let d = 0; d < 40; d++) {
		let doc = '';
		const n = 2 + Math.floor(caso() * 5);
		for (let i = 0; i < n; i++) {
			doc += pezzi[Math.floor(caso() * pezzi.length)]!;
			doc += ['', '\n', '\n\n'][Math.floor(caso() * 3)]!;
		}
		scorri(doc, aParole(doc));
	}
});

test('un testo sostituito (non allungato) riparte da capo', () => {
	const md = new MarkdownInStreaming();
	aPezzi(md, 'Uno.\n\nDue.\n\nTre');
	expect(normale(aPezzi(md, 'Altro.\n\nTesto'))).toBe(normale(renderMarkdown('Altro.\n\nTesto')));
});
