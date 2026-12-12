import { describe, expect, test } from 'vitest';
import {
	chiede,
	domandaDelTurno,
	domandaInFrase,
	domandaInTesto,
	pezziDellaDomanda,
	sceltaInParole
} from '../src/lib/chat/domanda';
import type { UiBlock, UiMessage } from '../src/lib/chat/types';

// La domanda dell'agente (#356): si riconosce da una risposta che finisce su una domanda (a parole) o dall'evento dello
// strumento delle domande. Il riconoscimento è prudente: nel dubbio non è una domanda, e la risposta resta com'è.

const testo = (t: string): UiBlock => ({
	kind: 'text',
	id: 'b1',
	role: 'assistant',
	sentences: [t],
	draft: ''
});
const risposta = (blocks: UiBlock[]): UiMessage => ({ id: 'r', role: 'assistant', blocks });

describe('domandaInTesto: si riconosce', () => {
	test('la risposta che è solo una domanda', () => {
		const d = domandaInTesto(
			'Il modulo in inglese lo metto nella stessa pagina, sotto quello in italiano, o in una pagina a parte?'
		);
		expect(d).toEqual({
			prima: '',
			domanda:
				'Il modulo in inglese lo metto nella stessa pagina, sotto quello in italiano, o in una pagina a parte?',
			scelte: []
		});
	});

	test('una domanda come ultimo paragrafo: il resto resta com’è scritto', () => {
		const d = domandaInTesto(
			'Ho letto la pagina.\n\nHo trovato **due** modi.\n\nQuale preferisci, il primo o il secondo?'
		);
		expect(d?.prima).toBe('Ho letto la pagina.\n\nHo trovato **due** modi.');
		expect(d?.domanda).toBe('Quale preferisci, il primo o il secondo?');
	});

	test('con la lista delle scelte sotto: la domanda e le voci, senza i segni dell’elenco', () => {
		const d = domandaInTesto(
			'Prima di cominciare.\n\nDove metto il modulo?\n\n- Nella stessa pagina\n- In una pagina a parte'
		);
		expect(d?.prima).toBe('Prima di cominciare.');
		expect(d?.scelte).toEqual(['Nella stessa pagina', 'In una pagina a parte']);
		expect(d?.domanda.split('\n')[0]).toBe('Dove metto il modulo?');
	});

	test('anche con la lista attaccata alla domanda, e con le voci numerate', () => {
		const d = domandaInTesto('Quale lingua?\n1. Italiano\n2. Inglese');
		expect(d?.scelte).toEqual(['Italiano', 'Inglese']);
	});

	test('il punto di domanda dentro enfasi, virgolette, parentesi o con un emoji dopo', () => {
		for (const t of [
			'Va bene così **o lo cambio?**',
			'Va bene «così o lo cambio?»',
			'Va bene (così o lo cambio?)',
			'Va bene così o lo cambio? 🙂',
			'Va bene così o lo cambio?  \n'
		])
			expect(domandaInTesto(t), t).not.toBeNull();
	});

	test('anche se il punto di domanda ha a capo e righe di continuazione nello stesso paragrafo', () => {
		const d = domandaInTesto('Prima A.\n\nLo metto qui\no lo metto lì?');
		expect(d?.domanda).toBe('Lo metto qui\no lo metto lì?');
	});
});

describe('domandaInTesto: non è una domanda (nel dubbio, la risposta resta com’è)', () => {
	test.each([
		['una risposta che finisce con un punto', 'Fatto. La pagina è pronta.'],
		['una domanda nel mezzo, poi altro', 'Vuoi il rosso?\n\nIntanto ho fatto la pagina.'],
		['un titolo che finisce con ?', '## Perché fare così?'],
		['una citazione', '> Che cosa vuoi?'],
		['una voce di elenco', '- Che cosa vuoi?'],
		['un blocco di codice', 'Ecco:\n\n```js\nconst x = a ? b : c?\n```'],
		['un blocco di codice rimasto aperto', 'Ecco:\n\n```js\nvuoi?'],
		['una tabella', '| a | b |\n| - | - |\n| c? | d? |'],
		['una lista senza una domanda sopra', 'Ecco i file:\n\n- a.txt\n- b.txt'],
		['una lista dopo un paragrafo che non chiede', 'Ho cambiato questi.\n\n- a.txt\n- b.txt'],
		[
			'una lista troppo lunga',
			'Quale?\n\n' + Array.from({ length: 8 }, (_, i) => `- v${i}`).join('\n')
		],
		['una lista sola', '- a\n- b'],
		['vuota', '   '],
		['un paragrafo lunghissimo', 'Parole '.repeat(200) + 'e allora?']
	])('%s', (_nome, t) => {
		expect(domandaInTesto(t)).toBeNull();
	});
});

describe('domandaDelTurno', () => {
	test('un testo che finisce su una domanda: il blocco da dividere e ciò che sta prima', () => {
		const d = domandaDelTurno([testo('Ho guardato.\n\nLo metto sopra o sotto?')]);
		expect(d).toEqual({
			domande: ['Lo metto sopra o sotto?'],
			opzioni: [],
			origine: 'testo',
			dividi: { id: 'b1', prima: 'Ho guardato.' }
		});
	});

	test('con la lista: la domanda è la prima riga, le scelte a parte', () => {
		const d = domandaDelTurno([testo('Dove?\n\n- qui\n- là')]);
		expect(d?.domande).toEqual(['Dove?']);
		expect(d?.opzioni).toEqual(['qui', 'là']);
	});

	test('conta solo l’ultimo blocco: se dopo la domanda l’AI ha lavorato ancora, non chiede', () => {
		const lavoro: UiBlock = {
			kind: 'tool_use',
			id: 't1',
			toolName: 'Write',
			input: {}
		};
		expect(domandaDelTurno([testo('Lo metto qui?'), lavoro])).toBeNull();
		expect(domandaDelTurno([testo('Lo metto qui?'), testo('Fatto.')])).toBeNull();
	});

	test('un evento dello strumento delle domande vince, e porta le sue parole e le sue scelte', () => {
		const d = domandaDelTurno([
			testo('Fatto.'),
			{
				kind: 'question',
				id: 'q1',
				domande: ['A o B?'],
				opzioni: ['A', 'B'],
				strumento: 'AskUserQuestion'
			}
		]);
		expect(d).toEqual({ domande: ['A o B?'], opzioni: ['A', 'B'], origine: 'evento' });
	});

	test('un evento senza le parole è una domanda lo stesso: il nucleo non indovina', () => {
		const d = domandaDelTurno([{ kind: 'question', id: 'q1', domande: [], opzioni: [] }]);
		expect(d).toMatchObject({ origine: 'evento', domande: [] });
	});

	test('le risposte della persona non chiedono, e nemmeno un testo di ragionamento', () => {
		expect(
			chiede({ id: 'u', role: 'user', blocks: [{ ...testo('Dove?'), role: 'user' } as UiBlock] })
		).toBeNull();
		expect(
			domandaDelTurno([{ kind: 'thinking', id: 'p', sentences: ['Dove?'], draft: '' }])
		).toBeNull();
		expect(chiede(risposta([testo('Dove?')]))).not.toBeNull();
		// un turno fermato dalla persona si è interrotto dov'era: se il testo finisce con «?» non ha chiesto niente
		expect(chiede({ ...risposta([testo('Dove?')]), fermata: true })).toBeNull();
		expect(chiede(undefined)).toBeNull();
	});

	test('la domanda in una frase sola, per chi la sente', () => {
		const d = domandaDelTurno([testo('Dove metto **il modulo**, in `index.html`?')])!;
		expect(domandaInFrase(d)).toBe('Dove metto il modulo, in index.html?');
	});
});

describe('pezziDellaDomanda: le parole senza i segni del markdown', () => {
	test('l’enfasi si toglie, il codice in linea resta codice, il collegamento resta il suo testo', () => {
		expect(
			pezziDellaDomanda('Metto **il modulo** in `index.html`, come nel [sito](https://x.it)?')
		).toEqual([
			{ testo: 'Metto il modulo in ' },
			{ testo: 'index.html', codice: true },
			{ testo: ', come nel sito?' }
		]);
	});

	test('le righe a capo diventano spazi', () => {
		expect(pezziDellaDomanda('Lo metto qui\no lì?')).toEqual([{ testo: 'Lo metto qui o lì?' }]);
	});

	test('i nomi con il trattino basso non si rovinano; un apice solo non è codice', () => {
		expect(pezziDellaDomanda('Uso file_name_nuovo.txt?')).toEqual([
			{ testo: 'Uso file_name_nuovo.txt?' }
		]);
		expect(pezziDellaDomanda('Il tasto ` è rotto?')).toEqual([{ testo: 'Il tasto ` è rotto?' }]);
	});

	test('le scelte in parole', () => {
		expect(sceltaInParole('**Nella stessa pagina** (consigliata)')).toBe(
			'Nella stessa pagina (consigliata)'
		);
	});
});
