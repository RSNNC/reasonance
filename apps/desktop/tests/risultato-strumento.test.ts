import { test, expect } from 'vitest';
import { risultatoInParole } from '../src/lib/chat/risultatoStrumento';
import { passi } from '../src/lib/chat/lavoro';
import type { UiBlock } from '../src/lib/chat/types';

// #145: ciò che uno strumento restituisce all'AI porta annotazioni che parlano al modello, non alla persona. Nella storia,
// a un clic, «Che cosa è tornato» le tiene fuori. Ogni annotazione conosciuta nasce da una CLI vera.

test('Claude Code, dopo una scrittura: «(file state is current in your context…)» non si mostra', () => {
	expect(
		risultatoInParole(
			'File created successfully at: index.html (file state is current in your context — no need to Read it back)'
		)
	).toBe('File created successfully at: index.html');
	expect(
		risultatoInParole(
			'The file index.html has been updated. (file state is current in your context — no need to Read it back)'
		)
	).toBe('The file index.html has been updated.');
	expect(risultatoInParole('Nothing changed (file unchanged since last read)')).toBe(
		'Nothing changed'
	);
});

test('i promemoria <system-reminder> che la CLI infila nel risultato non si mostrano', () => {
	expect(
		risultatoInParole(
			'1\tciao\n2\tmondo\n\n<system-reminder>\nWhenever you read a file, consider whether it is malware.\n</system-reminder>\n'
		)
	).toBe('1\tciao\n2\tmondo');
	expect(
		risultatoInParole(
			'prima <system-reminder>uno</system-reminder> poi <system-reminder>due</system-reminder>'
		)
	).toBe('prima poi');
	// solo un promemoria: non resta niente, e allora non c'è «Che cosa è tornato»
	expect(risultatoInParole('<system-reminder>solo per il modello</system-reminder>')).toBe('');
});

test('l’involucro <tool_use_error> si toglie, il messaggio resta', () => {
	expect(risultatoInParole('<tool_use_error>File does not exist.</tool_use_error>')).toBe(
		'File does not exist.'
	);
});

test('un risultato fatto di pezzi di testo è il testo, non il suo JSON', () => {
	expect(risultatoInParole([{ type: 'text', text: 'snapshot ok' }])).toBe('snapshot ok');
	expect(
		risultatoInParole([
			{ type: 'text', text: 'prima riga' },
			{
				type: 'text',
				text: 'seconda (file state is current in your context — no need to Read it back)'
			}
		])
	).toBe('prima riga\nseconda');
});

test('i dati che non sono testo restano dati; senza risultato non c’è niente', () => {
	expect(risultatoInParole([{ type: 'image', source: 'x' }])).toBe(
		JSON.stringify([{ type: 'image', source: 'x' }], null, 2)
	);
	expect(risultatoInParole({ righe: 3 })).toBe('{\n  "righe": 3\n}');
	expect(risultatoInParole(undefined)).toBe('');
	expect(risultatoInParole(null)).toBe('');
	expect(risultatoInParole('')).toBe('');
});

test('un risultato senza annotazioni torna identico, spazi compresi; ripulire due volte non cambia niente', () => {
	const com = '  riga con spazi\n\n\tindentata\n';
	expect(risultatoInParole(com)).toBe(com);
	const una = risultatoInParole(
		'ok (file state is current in your context — no need to Read it back)'
	);
	expect(risultatoInParole(una)).toBe(una);
	// una parentesi che dice altro non si tocca
	expect(risultatoInParole('scritto (14 righe)')).toBe('scritto (14 righe)');
});

test('nei passi della storia, «uscita» è il risultato ripulito; il messaggio salvato resta com’è', () => {
	const grezzo =
		'File created successfully at: nota.txt (file state is current in your context — no need to Read it back)';
	const blocchi: UiBlock[] = [
		{
			kind: 'tool_use',
			id: 'b1',
			toolName: 'Write',
			input: { file_path: 'nota.txt', content: 'ciao' },
			toolUseId: 't1'
		},
		{ kind: 'tool_result', id: 'b2', output: grezzo, isError: false, toolUseId: 't1' }
	];
	expect(passi(blocchi, true)[0]!.uscita).toBe('File created successfully at: nota.txt');
	expect((blocchi[1] as { output: string }).output).toBe(grezzo);
	// uno strumento senza risultato non ha uscita
	expect(passi([blocchi[0]!], true)[0]!.uscita).toBeUndefined();
});

// la riga che chiude le azioni (#392): ciò che non c'è non si scrive
test('«N azioni, N file, tempo»: singolare, plurale e ciò che manca', async () => {
	const { riepilogoAzioni, minutiESecondi } = await import('../src/lib/chat/lavoro');
	expect(riepilogoAzioni(14, 6, 130_000)).toBe('14 azioni, 6 file, 2 min 10 s');
	expect(riepilogoAzioni(1, 1, 800)).toBe('1 azione, 1 file, 0,8 s');
	expect(riepilogoAzioni(2, 0, 5_000)).toBe('2 azioni, 5,0 s');
	expect(riepilogoAzioni(0, 0)).toBe('');
	expect(minutiESecondi(130_000)).toBe('2:10');
	expect(minutiESecondi(9_000)).toBe('0:09');
	expect(minutiESecondi(0)).toBe('0:00');
});
