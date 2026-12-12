import { test, expect } from 'vitest';
import {
	vistaBlocchi,
	fraseGruppo,
	contaAzioni,
	type VistaBlocco
} from '../src/lib/chat/raggruppaAzioni';
import type { UiBlock } from '../src/lib/chat/types';

/** #273: le azioni consecutive si collassano in una riga sola; il dettaglio è nella scheda Attività. */

let seq = 0;
const id = () => `b${seq++}`;

const tool = (toolName: string, input: unknown = {}): UiBlock => ({
	kind: 'tool_use',
	id: id(),
	toolName,
	input
});
const risultato = (isError = false): UiBlock => ({
	kind: 'tool_result',
	id: id(),
	output: 'ok',
	isError
});
const testo = (s: string): UiBlock => ({
	kind: 'text',
	id: id(),
	role: 'assistant',
	sentences: [s],
	draft: ''
});
const diff = (path: string): UiBlock => ({ kind: 'diff', id: id(), path, patch: '@@' });

/** I blocchi del gruppo, o un fallimento leggibile: restringe il tipo una volta per tutte. */
function gruppo(v: VistaBlocco | undefined): UiBlock[] {
	if (!v || v.kind !== 'azioni') throw new Error(`atteso un gruppo di azioni, trovato: ${v?.kind}`);
	return v.blocks;
}

/** Il blocco singolo, o un fallimento leggibile. */
function singolo(v: VistaBlocco | undefined): UiBlock {
	if (!v || v.kind !== 'blocco') throw new Error(`atteso un blocco singolo, trovato: ${v?.kind}`);
	return v.block;
}

test('#273 una sequenza di tool diventa UNA riga, non una riga per tool', () => {
	const blocks = [
		tool('Read', { file_path: '/p/uno.ts' }),
		risultato(),
		tool('Read', { file_path: '/p/due.ts' }),
		risultato(),
		tool('Write', { file_path: '/p/tre.ts' })
	];
	const vista = vistaBlocchi(blocks, false);

	expect(vista.length, 'le azioni non sono state collassate in un gruppo solo').toBe(1);
	// Mostra l'ULTIMA azione (quella in corso) e quante ne sono passate.
	expect(fraseGruppo(gruppo(vista[0]), true)).toBe('Reasonance sta scrivendo tre.ts');
	expect(contaAzioni(gruppo(vista[0])), 'i risultati non sono azioni: non vanno contati').toBe(3);
});

test('#273 il testo dell’assistente spezza il gruppo: le azioni restano al loro posto nel discorso', () => {
	const blocks = [
		tool('Read', { file_path: '/p/uno.ts' }),
		testo('Ho letto il file, ora scrivo.'),
		tool('Write', { file_path: '/p/due.ts' })
	];
	const vista = vistaBlocchi(blocks, false);

	expect(vista.map((v) => v.kind)).toEqual(['azioni', 'blocco', 'azioni']);
});

test('#273 un’azione fallita NON viene sepolta nel gruppo', () => {
	const blocks = [tool('Bash', { command: 'ls' }), risultato(true), tool('Read', { path: '/x' })];
	const vista = vistaBlocchi(blocks, false);

	// L'errore resta un blocco suo, visibile: è l'unica cosa che l'utente DEVE vedere.
	expect(vista.map((v) => v.kind)).toEqual(['azioni', 'blocco', 'azioni']);
	expect(singolo(vista[1]).kind).toBe('tool_result');
});

test('#273 con «Dettagli tecnici» acceso non si collassa nulla: le card restano una per una', () => {
	const blocks = [
		tool('Read', { file_path: '/p/uno.ts' }),
		risultato(),
		tool('Write', { file_path: '/p/due.ts' })
	];
	const vista = vistaBlocchi(blocks, true);

	expect(vista.length).toBe(3);
	expect(vista.every((v) => v.kind === 'blocco')).toBe(true);
});

test('#273 anche le modifiche entrano nella riga viva, in italiano', () => {
	const vista = vistaBlocchi([tool('Read', { file_path: '/p/a.ts' }), diff('/p/b.ts')], false);
	expect(vista.length).toBe(1);
	// La vecchia riga diceva «Reasonance edited …»: inglese in una UI italiana.
	expect(fraseGruppo(gruppo(vista[0]), true)).toBe('Reasonance sta modificando b.ts');
});

test('#273 una sola azione non mostra il conteggio (non c’è niente da contare)', () => {
	const vista = vistaBlocchi([tool('Read', { file_path: '/p/solo.ts' })], false);
	expect(contaAzioni(gruppo(vista[0]))).toBe(1);
	expect(fraseGruppo(gruppo(vista[0]), true)).toBe('Reasonance sta leggendo solo.ts');
});

test('#273 a turno finito la riga non dice più che «sta» facendo qualcosa: è un riepilogo', () => {
	const vista = vistaBlocchi(
		[
			tool('Read', { file_path: '/p/uno.ts' }),
			risultato(),
			tool('Write', { file_path: '/p/due.ts' })
		],
		false
	);
	// Mentre lavora: l'azione in corso.
	expect(fraseGruppo(gruppo(vista[0]), true)).toBe('Reasonance sta scrivendo due.ts');
	// A turno finito: participio. Il presente sarebbe una bugia — la riga resterebbe lì per sempre
	// a dire che sta ancora scrivendo un file chiuso da un pezzo. Il NOME del file però resta:
	// è l'informazione utile, e un generico «ha svolto 2 azioni» la butterebbe via.
	expect(fraseGruppo(gruppo(vista[0]), false)).toBe('Reasonance ha scritto due.ts');
});

test('#273 il participio copre ogni tipo di azione, non solo i file', () => {
	const casi: [string, unknown, string, string][] = [
		['Read', { file_path: '/p/a.ts' }, 'Reasonance sta leggendo a.ts', 'Reasonance ha letto a.ts'],
		['Grep', {}, 'Reasonance sta cercando nel codice', 'Reasonance ha cercato nel codice'],
		['Bash', {}, 'Reasonance sta eseguendo un comando', 'Reasonance ha eseguito un comando'],
		['Glob', {}, 'Reasonance sta esplorando i file', 'Reasonance ha esplorato i file'],
		['TodoWrite', {}, 'Reasonance sta pianificando', 'Reasonance ha pianificato'],
		['Boh', {}, 'Reasonance sta usando Boh', 'Reasonance ha usato Boh']
	];
	for (const [nome, input, ora, dopo] of casi) {
		const vista = vistaBlocchi([tool(nome, input)], false);
		expect(fraseGruppo(gruppo(vista[0]), true)).toBe(ora);
		expect(fraseGruppo(gruppo(vista[0]), false)).toBe(dopo);
	}
});
