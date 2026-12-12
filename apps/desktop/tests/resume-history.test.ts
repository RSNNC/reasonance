import { test, expect } from 'vitest';
import type { UiMessage } from '../src/lib/chat/types';
import { flattenHistory } from '../src/lib/chat/resumeHistory';

/** Un messaggio con un solo blocco di testo (helper di brevità). */
function msg(role: 'user' | 'assistant', text: string): UiMessage {
	return {
		id: role + text,
		role,
		blocks: [{ kind: 'text', id: 't', role, sentences: [text], draft: '' }]
	};
}

test('appiattisce i turni testo in {role,text}, unendo sentences+draft', () => {
	const out = flattenHistory([
		{
			id: 'u1',
			role: 'user',
			blocks: [{ kind: 'text', id: 'a', role: 'user', sentences: ['Ciao.'], draft: 'come va' }]
		},
		msg('assistant', 'Bene!')
	]);
	expect(out).toEqual([
		{ role: 'user', text: 'Ciao. come va' },
		{ role: 'assistant', text: 'Bene!' }
	]);
});

test('scarta i turni senza testo (es. assistant solo-tool) e fonde i ruoli consecutivi', () => {
	// Un assistant di soli tool (nessun testo) sparisce → i due user attorno si fondono;
	// la risposta finale chiude la storia con un turno assistant (niente trim di coda).
	const toolOnly: UiMessage = {
		id: 'a-tool',
		role: 'assistant',
		blocks: [{ kind: 'tool_use', id: 'x', toolName: 'bash', input: {} }]
	};
	const out = flattenHistory([
		msg('user', 'prima'),
		toolOnly,
		msg('user', 'seconda'),
		msg('assistant', 'risposta')
	]);
	expect(out).toEqual([
		{ role: 'user', text: 'prima\n\nseconda' },
		{ role: 'assistant', text: 'risposta' }
	]);
});

test('le immagini diventano una nota testuale (contesto minimo, niente re-upload)', () => {
	const withImg: UiMessage = {
		id: 'u-img',
		role: 'user',
		blocks: [
			{ kind: 'text', id: 't', role: 'user', sentences: ['guarda'], draft: '' },
			{ kind: 'image', id: 'i', images: [{ mediaType: 'image/png', data: 'AAAA' }] }
		]
	};
	const out = flattenHistory([withImg, msg('assistant', 'ok')]);
	expect(out[0]).toEqual({ role: 'user', text: 'guarda\n\n[attached image]' });
});

test('scarta la coda di turni utente senza risposta (niente due user di fila col nuovo prompt)', () => {
	// Turno finale interrotto/crash: user senza replica in coda → va tolto.
	const out = flattenHistory([
		msg('user', 'q1'),
		msg('assistant', 'a1'),
		msg('user', 'q2 interrotto')
	]);
	expect(out).toEqual([
		{ role: 'user', text: 'q1' },
		{ role: 'assistant', text: 'a1' }
	]);
});

test('trascrizione vuota → nessun turno', () => {
	expect(flattenHistory([])).toEqual([]);
});
