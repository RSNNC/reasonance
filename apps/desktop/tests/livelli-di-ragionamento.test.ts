import { test, expect } from 'vitest';
import {
	LIVELLI_DI_RAGIONAMENTO,
	livelliDiRagionamento,
	nomeLivello
} from '../src/lib/chat/livelli';

// #417 — quali livelli la persona vede: quelli di ragionamento che la CLI dice per il modello, dal più basso al più alto.
// Codex mette nello stesso elenco anche «ultra» e «persistent»: cambiano il modo di lavorare (più agenti, lavoro lungo), non
// quanto ragiona il modello, e non si mostrano.

test('i livelli di ragionamento sono sette, dal più basso al più alto', () => {
	expect(LIVELLI_DI_RAGIONAMENTO).toEqual([
		'none',
		'minimal',
		'low',
		'medium',
		'high',
		'xhigh',
		'max'
	]);
});

test('si mostrano quelli che la CLI dice, nell’ordine in cui crescono', () => {
	expect(livelliDiRagionamento(['max', 'low', 'high', 'medium', 'xhigh'])).toEqual([
		'low',
		'medium',
		'high',
		'xhigh',
		'max'
	]);
	expect(livelliDiRagionamento(['none', 'minimal', 'low', 'medium', 'high'])).toEqual([
		'none',
		'minimal',
		'low',
		'medium',
		'high'
	]);
});

test('«ultra» e «persistent» non sono livelli di ragionamento e non si mostrano', () => {
	expect(livelliDiRagionamento(['low', 'medium', 'high', 'ultra', 'persistent'])).toEqual([
		'low',
		'medium',
		'high'
	]);
	expect(livelliDiRagionamento(['ultra', 'persistent'])).toEqual([]);
});

test('senza livelli (Haiku, Antigravity, Qwen, le chiavi API) il gruppo non c’è', () => {
	expect(livelliDiRagionamento([])).toEqual([]);
});

test('ogni livello ha il suo nome, quello di messages/it.json', () => {
	expect(LIVELLI_DI_RAGIONAMENTO.map(nomeLivello)).toEqual([
		'Niente',
		'Minimo',
		'Basso',
		'Medio',
		'Alto',
		'Molto alto',
		'Massimo'
	]);
});
