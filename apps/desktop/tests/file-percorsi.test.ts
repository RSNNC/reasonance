import { describe, expect, test } from 'vitest';
import { micromark } from 'micromark';
import {
	percorsiInUnTesto,
	percorsiNominati,
	percorsoDaLink,
	percorsoDaTesto,
	preparaPercorsi
} from '../src/lib/file/percorsi';

// #376: i file nominati nelle risposte. Le forme vengono dalle risposte vere: Antigravity mette link `file://` assoluti
// (prova del 05/11/2026 col suo account), Claude scrive i percorsi in codice inline con la riga.

describe('percorsoDaLink', () => {
	test('file:// assoluto, anche con gli spazi codificati', () => {
		expect(
			percorsoDaLink('file:///home/m/projects/test/Disputatio_Canina_Filosofia_del_Diritto.docx')
		).toEqual({
			percorso: '/home/m/projects/test/Disputatio_Canina_Filosofia_del_Diritto.docx'
		});
		expect(percorsoDaLink('file:///home/m/la%20mia%20tesi.pdf')).toEqual({
			percorso: '/home/m/la mia tesi.pdf'
		});
		expect(percorsoDaLink('file://localhost/home/m/a.md')).toEqual({ percorso: '/home/m/a.md' });
	});

	test('Windows: file:///C:/… e /C:/…', () => {
		expect(percorsoDaLink('file:///C:/Users/m/relazione.docx')).toEqual({
			percorso: 'C:/Users/m/relazione.docx'
		});
		expect(percorsoDaLink('/C:/Users/m/relazione.docx')).toEqual({
			percorso: 'C:/Users/m/relazione.docx'
		});
		expect(percorsoDaLink('C:\\Users\\m\\a.txt')).toEqual({ percorso: 'C:\\Users\\m\\a.txt' });
	});

	test('relativi, con la riga', () => {
		expect(percorsoDaLink('src/app.ts')).toEqual({ percorso: 'src/app.ts' });
		expect(percorsoDaLink('./src/app.ts#L42')).toEqual({ percorso: 'src/app.ts', riga: 42 });
		expect(percorsoDaLink('src/app.ts#L42-L50')).toEqual({ percorso: 'src/app.ts', riga: 42 });
		expect(percorsoDaLink('src/app.ts:12:4')).toEqual({ percorso: 'src/app.ts', riga: 12 });
	});

	test('non sono file: gli indirizzi web, le ancore, gli schemi', () => {
		expect(percorsoDaLink('https://example.com/a.html')).toBeNull();
		expect(percorsoDaLink('mailto:a@b.it')).toBeNull();
		expect(percorsoDaLink('javascript:alert(1)')).toBeNull();
		expect(percorsoDaLink('#sezione')).toBeNull();
		expect(percorsoDaLink('')).toBeNull();
	});
});

describe('percorsoDaTesto', () => {
	test('quello che le AI scrivono in codice inline', () => {
		expect(percorsoDaTesto('src/app.ts:42')).toEqual({ percorso: 'src/app.ts', riga: 42 });
		// la forma di uno schema (`lettere:`): ma è un file alla riga 3 (trovato con la scena di Claude, #376)
		expect(percorsoDaTesto('rigenera.sh:3')).toEqual({ percorso: 'rigenera.sh', riga: 3 });
		expect(percorsoDaLink('rigenera.sh:3')).toEqual({ percorso: 'rigenera.sh', riga: 3 });
		expect(percorsoDaTesto('index.html')).toEqual({ percorso: 'index.html' });
		expect(percorsoDaTesto('./src/app.js')).toEqual({ percorso: 'src/app.js' });
		expect(percorsoDaTesto('.env')).toEqual({ percorso: '.env' });
		expect(percorsoDaTesto('apps/desktop/src')).toEqual({ percorso: 'apps/desktop/src' });
	});

	test('quello che sembra un file ma non lo è', () => {
		for (const no of [
			'npm install',
			'1.2.3',
			'e.g',
			'v1.2',
			'https://a.it/b.html',
			'~/.bashrc',
			'--force',
			'*.ts',
			'Ciao',
			'a | b'
		])
			expect(percorsoDaTesto(no), no).toBeNull();
	});
});

describe('percorsiInUnTesto', () => {
	test('trova i percorsi in una frase, con la posizione, senza la punteggiatura', () => {
		const frase =
			'Ho scritto index.html e src/app.ts:42. Il documento è /home/m/p/relazione.docx, aprilo.';
		const trovati = percorsiInUnTesto(frase).map((t) => frase.slice(t.inizio, t.fine));
		expect(trovati).toEqual(['index.html', 'src/app.ts:42', '/home/m/p/relazione.docx']);
	});

	test('non prende i pezzi degli indirizzi web né le versioni', () => {
		expect(percorsiInUnTesto('Vedi https://example.com/guida.html e la versione 1.19.5')).toEqual(
			[]
		);
	});
});

describe('percorsiNominati', () => {
	test('la risposta di Antigravity: link file://, uno per file, senza doppioni', () => {
		const md = [
			'Ho creato il documento:',
			'- [Disputatio.docx](file:///home/m/projects/test/Disputatio.docx)',
			'- [cane.png](file:///home/m/projects/test/cane.png) e di nuovo [cane](file:///home/m/projects/test/cane.png)',
			'- <file:///home/m/projects/test/note.md>'
		].join('\n');
		expect(percorsiNominati(md)).toEqual([
			{ percorso: '/home/m/projects/test/Disputatio.docx' },
			{ percorso: '/home/m/projects/test/cane.png' },
			{ percorso: '/home/m/projects/test/note.md' }
		]);
	});

	test('codice inline e testo; i recinti di codice no; i link web no', () => {
		const md = [
			'Ho cambiato `src/app.ts:42` e il file README.md.',
			'```sh',
			'cat segreto.txt',
			'```',
			'Guida: [qui](https://example.com/guida.html).'
		].join('\n');
		expect(percorsiNominati(md)).toEqual([
			{ percorso: 'src/app.ts', riga: 42 },
			{ percorso: 'README.md' }
		]);
	});
});

describe('preparaPercorsi: i link file:// arrivano vivi alla pagina', () => {
	const href = (md: string) => /href="([^"]*)"/.exec(micromark(md))?.[1];

	test('senza, micromark svuota il link (il difetto della #376)', () => {
		expect(href('[a](file:///home/m/a.docx)')).toBe('');
	});

	test('con, il percorso resta, e torna lo stesso file', () => {
		const h = href(preparaPercorsi('[a](file:///home/m/la%20mia%20tesi.docx)'));
		expect(h).toBeTruthy();
		expect(percorsoDaLink(h!)).toEqual({ percorso: '/home/m/la mia tesi.docx' });
		const w = href(preparaPercorsi('[a](file:///C:/Users/m/a.docx)'));
		expect(percorsoDaLink(w!)).toEqual({ percorso: 'C:/Users/m/a.docx' });
		const auto = href(preparaPercorsi('vedi <file:///home/m/b.md>'));
		expect(percorsoDaLink(auto!)).toEqual({ percorso: '/home/m/b.md' });
		const riga = href(preparaPercorsi('[a](file:///home/m/a.ts#L7)'));
		expect(percorsoDaLink(riga!)).toEqual({ percorso: '/home/m/a.ts', riga: 7 });
	});

	test('gli schemi pericolosi restano scartati, e il codice non si tocca', () => {
		expect(href(preparaPercorsi('[x](javascript:alert(1))'))).toBe('');
		const md = '```\n[a](file:///home/m/a.docx)\n```';
		expect(preparaPercorsi(md)).toBe(md);
	});
});
