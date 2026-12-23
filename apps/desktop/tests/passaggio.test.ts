import { test, expect } from 'vitest';
import {
	CODA_ESITO,
	TETTO_PASSAGGIO,
	azioniDelMessaggio,
	notaDelPassaggio,
	type OpzioniPassaggio
} from '../src/lib/chat/passaggio';
import type { UiBlock, UiMessage } from '../src/lib/chat/types';

// #345 — che cosa riceve l'AI a cui passa la chat: una scelta fatta da Reasonance, senza un modello che riassume. Qui si prova
// l'ordine di priorità, il tetto, ciò che non passa, il ritorno a un'AI già usata e il canale API (il testo c'è già).

let n = 0;
const id = () => `x${++n}`;
const testo = (t: string, role: 'user' | 'assistant' = 'assistant'): UiBlock => ({
	kind: 'text',
	id: id(),
	role,
	sentences: [t],
	draft: ''
});
const utente = (t: string, extra: Partial<UiMessage> = {}): UiMessage => ({
	id: id(),
	role: 'user',
	blocks: [testo(t, 'user')],
	...extra
});
const risposta = (
	t: string,
	blocks: UiBlock[] = [],
	extra: Partial<UiMessage> = {}
): UiMessage => ({
	id: id(),
	role: 'assistant',
	blocks: [...(t ? [testo(t)] : []), ...blocks],
	...extra
});
const scrive = (percorso: string): UiBlock[] => [
	{
		kind: 'tool_use',
		id: id(),
		toolName: 'Write',
		input: { file_path: percorso, content: 'x' },
		toolUseId: `w-${percorso}`,
		action: { kind: 'write-file', paths: [percorso] }
	},
	{ kind: 'tool_result', id: id(), output: 'ok', isError: false, toolUseId: `w-${percorso}` }
];
const comando = (cmd: string, uscita: string, errore = false): UiBlock[] => {
	const k = `c-${id()}`;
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
const strumento = (nome: string): UiBlock => ({
	kind: 'tool_use',
	id: id(),
	toolName: nome,
	input: { secret: 'NON-DEVE-PASSARE' },
	toolUseId: `t-${id()}`
});

const opz = (extra: Partial<OpzioniPassaggio> = {}): OpzioniPassaggio => ({
	da: 0,
	chi: () => 'Claude (Opus)',
	per: 'Codex',
	...extra
});

const chat = (): UiMessage[] => [
	utente('Fai una pagina per la ciclofficina'),
	risposta('Ho creato la pagina.', [
		...scrive('index.html'),
		...comando('npm install', 'added 12 packages')
	]),
	utente('Aggiungi il prezzo della revisione'),
	risposta('Fatto, il prezzo c’è.', scrive('src/prezzi.js'))
];

test('la prima volta riceve la chat intera, e sa che è contesto e non una richiesta nuova', () => {
	const t = notaDelPassaggio(chat(), opz());
	expect(t).toContain('This is not a new request');
	expect(t).toContain('Fai una pagina per la ciclofficina');
	expect(t).toContain('Aggiungi il prezzo della revisione');
	expect(t).toContain('Ho creato la pagina.');
	expect(t).toContain('Fatto, il prezzo c’è.');
	expect(t).toContain('[Historical reply by Claude (Opus)]');
	expect(t).toContain('Codex (you)');
	expect(t.trimEnd().endsWith('The user’s new request follows.]')).toBe(true);
	// l'ordine è quello della chat, qualunque sia la priorità con cui i pezzi sono entrati
	expect(t.indexOf('Fai una pagina')).toBeLessThan(t.indexOf('Ho creato la pagina.'));
	expect(t.indexOf('Ho creato la pagina.')).toBeLessThan(t.indexOf('Aggiungi il prezzo'));
	expect(t.indexOf('Aggiungi il prezzo')).toBeLessThan(t.indexOf('Fatto, il prezzo'));
});

test('dice da quale AI viene ciascuna risposta', () => {
	const messaggi = chat();
	const chi = (m: UiMessage) => (m.id === messaggi[1]!.id ? 'Claude (Opus)' : 'Codex (GPT-5.5)');
	const t = notaDelPassaggio(messaggi, opz({ chi, per: 'Lumo' }));
	expect(t).toContain('[Historical reply by Claude (Opus)]\nHo creato la pagina.');
	expect(t).toContain('[Historical reply by Codex (GPT-5.5)]\nFatto, il prezzo c’è.');
});

test('se la chat ha il file lo dice, con il nome; se no, non nomina nessun file', () => {
	const con = notaDelPassaggio(chat(), opz({ file: '.reasonance/chat/pagina-ab12cd34.md' }));
	expect(con).toContain('`.reasonance/chat/pagina-ab12cd34.md`');
	expect(con).toContain('Read that file');
	const senza = notaDelPassaggio(chat(), opz());
	expect(senza).not.toContain('.reasonance');
	expect(senza).not.toContain('saved chat');
});

test('niente da passare se l’AI ha già visto tutto', () => {
	expect(notaDelPassaggio(chat(), opz({ da: 4 }))).toBe('');
	expect(notaDelPassaggio([], opz())).toBe('');
});

test('tornando a un’AI già usata riceve solo ciò che è successo intanto', () => {
	const t = notaDelPassaggio(chat(), opz({ da: 2, per: 'Claude' }));
	expect(t).toContain('You have already worked on this chat');
	expect(t).toContain('Aggiungi il prezzo della revisione');
	expect(t).toContain('Fatto, il prezzo c’è.');
	expect(t).not.toContain('Fai una pagina per la ciclofficina');
	expect(t).not.toContain('Ho creato la pagina.');
});

test('il ragionamento, gli allegati e i dati grezzi degli strumenti non passano', () => {
	const m: UiMessage[] = [
		utente('Guarda questa foto', {
			blocks: [
				testo('Guarda questa foto', 'user'),
				{
					kind: 'image',
					id: id(),
					images: [{ mediaType: 'image/png', data: 'AAAABASE64SEGRETA' }]
				},
				{
					kind: 'file',
					id: id(),
					files: [{ name: 'listino.pdf', mediaType: 'application/pdf', size: 10 }]
				}
			]
		}),
		risposta('Vista.', [
			{ kind: 'thinking', id: id(), sentences: ['PENSIERO PRIVATO'], draft: '' },
			strumento('Read'),
			strumento('Read'),
			strumento('Grep')
		])
	];
	const t = notaDelPassaggio(m, opz());
	expect(t).not.toContain('PENSIERO PRIVATO');
	expect(t).not.toContain('AAAABASE64SEGRETA');
	expect(t).not.toContain('NON-DEVE-PASSARE');
	expect(t).toContain('an image attached, not included');
	expect(t).toContain(
		'listino.pdf, not included'.replace('listino.pdf, not included', 'listino.pdf')
	);
	// gli strumenti si dicono per nome, con quante volte
	expect(t).toContain('Read ×2, Grep');
	expect(t).toContain('arguments and results not included');
});

test('i comandi portano l’esito accorciato agli ultimi 2000 caratteri', () => {
	const lunga = `${'riga vecchia\n'.repeat(500)}ERRORE FINALE: exit 2`;
	const a = azioniDelMessaggio(risposta('', comando('npm test', lunga, true)));
	expect(a).toContain('Ran `npm test` (failed):');
	expect(a).toContain('ERRORE FINALE: exit 2');
	expect(a.length).toBeLessThan(CODA_ESITO + 200);
	expect(a).not.toContain('riga vecchia\nriga vecchia\nriga vecchia'.repeat(40));
});

test('i file toccati si dicono una volta sola', () => {
	const a = azioniDelMessaggio(
		risposta('', [...scrive('index.html'), ...scrive('index.html'), ...scrive('css/a.css')])
	);
	expect(a).toBe('- Changed files: index.html, css/a.css');
});

test('con poco posto restano la prima richiesta, l’ultima domanda e l’ultima risposta; il resto cade dal più vecchio', () => {
	const m: UiMessage[] = [utente('PRIMA RICHIESTA')];
	for (let i = 0; i < 40; i++) {
		m.push(risposta(`risposta ${i} ${'x'.repeat(400)}`));
		m.push(utente(`domanda ${i + 1} ${'y'.repeat(400)}`));
	}
	m.push(risposta('ULTIMA RISPOSTA'));
	const t = notaDelPassaggio(m, opz({ tetto: 6000 }));
	expect(t.length).toBeLessThanOrEqual(6000);
	expect(t).toContain('PRIMA RICHIESTA');
	expect(t).toContain('ULTIMA RISPOSTA');
	expect(t).toContain('domanda 40 ');
	// il resto, dal più recente: la risposta 39 c'è prima della 5
	expect(t).toContain('risposta 39 ');
	expect(t).not.toContain('risposta 5 ');
	expect(t).toMatch(/\d+ messages are not shown here/);
});

test('con il file, i messaggi che non stanno rimandano al file', () => {
	const m: UiMessage[] = [utente('uno')];
	for (let i = 0; i < 30; i++)
		m.push(risposta(`r${i} ${'z'.repeat(500)}`), utente(`d${i} ${'k'.repeat(500)}`));
	const t = notaDelPassaggio(m, opz({ tetto: 3000, file: '.reasonance/chat/x.md' }));
	expect(t).toContain('not shown here (see the saved chat)');
});

test('le ultime azioni vengono prima del resto: con poco posto si salvano loro, non le azioni vecchie', () => {
	const m: UiMessage[] = [
		utente('uno'),
		risposta('a', comando('comando-vecchio', 'out vecchio')),
		utente('due'),
		risposta('b', comando('comando-recente', 'out recente'))
	];
	// il posto per tutto meno un poco: cade ciò che conta di meno (la risposta e le azioni vecchie), non le ultime azioni
	const intera = notaDelPassaggio(m, opz()).length;
	const t = notaDelPassaggio(m, opz({ tetto: intera - 20 }));
	expect(t).toContain('comando-recente');
	expect(t).not.toContain('comando-vecchio');
});

test('i ritorni a un punto passano: la persona ha rimesso i file com’erano', () => {
	const m = chat();
	m[3] = {
		...m[3]!,
		ripristino: { punto: 'p1', cambiati: 1, ritorni: [{ at: 1, annullato: 2 }] }
	};
	const t = notaDelPassaggio(m, opz());
	expect(t).toContain(
		'The user restored the project files to how they were before the reply to «Aggiungi il prezzo'
	);
	expect(t).toContain('then undid that restore');
});

test('un testo enorme non mangia tutto il posto: la prima richiesta si taglia, il resto entra', () => {
	const m: UiMessage[] = [
		utente(`ENORME ${'a'.repeat(200_000)}`),
		risposta('risposta breve'),
		utente('domanda breve')
	];
	const t = notaDelPassaggio(m, opz());
	expect(t.length).toBeLessThanOrEqual(TETTO_PASSAGGIO);
	expect(t).toContain('risposta breve');
	expect(t).toContain('domanda breve');
});

test('il canale API: il testo c’è già, la nota dice chi ha risposto e che cosa è stato fatto senza ripeterlo', () => {
	const messaggi = chat();
	const t = notaDelPassaggio(messaggi, opz({ senzaTesto: true, per: 'Lumo' }));
	expect(t).toContain('already in the history above');
	expect(t).toContain('written by: Claude (Opus)');
	expect(t).toContain('Changed files: src/prezzi.js');
	expect(t).toContain('Ran `npm install`');
	expect(t).not.toContain('Fai una pagina per la ciclofficina');
	expect(t).not.toContain('Ho creato la pagina.');
	expect(t).not.toContain('Fatto, il prezzo c’è.');
});

test('una risposta fermata o finita in errore lo dice, senza il messaggio d’errore grezzo', () => {
	const m: UiMessage[] = [
		utente('uno'),
		risposta('a metà', [], { fermata: true }),
		utente('due'),
		risposta('', [
			{ kind: 'error', id: id(), message: 'SEGRETO DELL’ERRORE', code: undefined as never }
		])
	];
	const t = notaDelPassaggio(m, opz());
	expect(t).toContain('(the user stopped this reply)');
	expect(t).toContain('(this reply ended with an error)');
	expect(t).not.toContain('SEGRETO DELL’ERRORE');
});
