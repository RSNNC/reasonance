import { afterEach, expect, test } from 'vitest';
import { baseLocale, overwriteGetLocale } from '../src/lib/paraglide/runtime.js';
import { fileDellaChat, nomeDelFile, percorsoDelFile } from '../src/lib/chat/fileChat';
import type { UiBlock, UiMessage } from '../src/lib/chat/types';

// #345 — il file della chat: la chat intera in Markdown leggibile, nella lingua dell'app, e un nome che il disco accetta.

afterEach(() => overwriteGetLocale(() => baseLocale));

let n = 0;
const id = () => `f${++n}`;
const testo = (t: string, role: 'user' | 'assistant'): UiBlock => ({
	kind: 'text',
	id: id(),
	role,
	sentences: [t],
	draft: ''
});
const alle = (h: number, min: number) => new Date(2026, 11, 23, h, min).getTime();
const comando = (cmd: string, uscita: string, errore = false): UiBlock[] => {
	const k = id();
	return [
		{
			kind: 'tool_use',
			id: id(),
			toolName: 'Bash',
			input: { command: cmd },
			toolUseId: k,
			action: { kind: 'run-command', command: cmd }
		},
		{ kind: 'tool_result', id: id(), output: uscita, isError: errore, toolUseId: k }
	];
};

const messaggi = (): UiMessage[] => [
	{ id: 'u1', role: 'user', at: alle(21, 27), blocks: [testo('Fai una pagina', 'user')] },
	{
		id: 'a1',
		role: 'assistant',
		at: alle(21, 28),
		blocks: [testo('Fatto.', 'assistant'), ...comando('npm install', 'added 12 packages')]
	},
	{ id: 'u2', role: 'user', at: alle(21, 41), blocks: [testo('Aggiungi il prezzo', 'user')] }
];

const opz = (extra = {}) => ({
	titolo: 'Pagina dell’officina',
	cartella: 'Ciclofficina Rossi',
	chi: () => 'Claude (Opus)',
	cambio: (d: UiMessage) =>
		d.id === 'u2'
			? {
					frase: 'Da qui risponde Codex · GPT-5.5',
					ricevuto: 'Riceve le parti principali della chat. Può rileggerla per intero.',
					at: alle(21, 41)
				}
			: null,
	...extra
});

test('in italiano: il titolo, la nota, chi parla con l’ora, le azioni e il cambio', () => {
	const f = fileDellaChat(messaggi(), opz());
	expect(f).toBe(
		[
			'# Pagina dell’officina',
			'',
			'Chat di Reasonance nella cartella **Ciclofficina Rossi**. Reasonance aggiorna questo file mentre lavorate. Git lo ignora.',
			'',
			'## 21:27 · Tu',
			'',
			'Fai una pagina',
			'',
			'## 21:28 · Claude (Opus)',
			'',
			'Fatto.',
			'',
			'- npm install · fatto',
			'',
			'## 21:41 · Da qui risponde Codex · GPT-5.5',
			'',
			'Riceve le parti principali della chat. Può rileggerla per intero.',
			'',
			'## 21:41 · Tu',
			'',
			'Aggiungi il prezzo',
			''
		].join('\n')
	);
});

test('in inglese: la nota, le intestazioni e gli esiti nella lingua dell’app; il resto come nella chat', () => {
	overwriteGetLocale(() => 'en');
	const f = fileDellaChat(messaggi(), opz());
	expect(f).toContain(
		'Reasonance chat in **Ciclofficina Rossi**. Reasonance updates this file as you work. Git ignores it.'
	);
	expect(f).toMatch(/## 09:27\sPM · You/);
	expect(f).toContain('- npm install · done');
	// il titolo, le domande e le risposte non si traducono
	expect(f).toContain('# Pagina dell’officina');
	expect(f).toContain('Fai una pagina');
});

test('un’azione non riuscita dice le parole dello strumento, non «fatto»', () => {
	const m: UiMessage[] = [
		{
			id: 'a',
			role: 'assistant',
			blocks: [...comando('npm test', 'Error: 2 failing\nsecond line', true)]
		}
	];
	const f = fileDellaChat(m, opz({ cambio: () => null }));
	expect(f).toContain('- npm test · Error: 2 failing second line');
	expect(f).not.toContain('npm test · fatto');
});

test('senza l’ora (le chat vecchie) l’intestazione dice solo chi parla', () => {
	const m: UiMessage[] = [{ id: 'u', role: 'user', blocks: [testo('Ciao', 'user')] }];
	expect(fileDellaChat(m, opz({ cambio: () => null }))).toContain('\n## Tu\n');
});

test('il nome del file: dal titolo, più un pezzo dell’id; solo minuscole, cifre e trattini', () => {
	expect(nomeDelFile('Pagina dell’officina', 'a1b2c3d4-e5f6')).toBe(
		'pagina-dell-officina-a1b2c3d4'
	);
	expect(nomeDelFile('Città più bella! ../../etc/passwd', 'ZZ99-xx')).toMatch(
		/^[a-z0-9][a-z0-9-]*$/
	);
	expect(nomeDelFile('Città più bella', 'ab')).toBe('citta-piu-bella-ab');
	// niente da un titolo fatto di segni, e niente id
	expect(nomeDelFile('???', '---')).toBe('chat-x');
	// due chat con lo stesso titolo non si scrivono a vicenda
	expect(nomeDelFile('Prova', '11111111-aaaa')).not.toBe(nomeDelFile('Prova', '22222222-bbbb'));
	// un titolo lunghissimo non fa un nome lungo
	expect(nomeDelFile('x'.repeat(300), 'abcdef12').length).toBeLessThanOrEqual(40 + 1 + 8);
	expect(percorsoDelFile('pagina-ab12')).toBe('.reasonance/chat/pagina-ab12.md');
});
