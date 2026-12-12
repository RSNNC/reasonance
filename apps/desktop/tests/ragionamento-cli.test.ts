import { describe, expect, test } from 'vitest';
import {
	AntigravityCliParser,
	CodexCliParser,
	OpencodeCliParser,
	StreamJsonParser,
	type AgentEvent
} from '@reasonance/transport-contract';
import { vociAttivita } from '../src/lib/chat/lavoro';
import type { UiBlock } from '../src/lib/chat/types';
import claude from './fixtures/ragionamento/claude.jsonl?raw';
import qwen from './fixtures/ragionamento/qwen.jsonl?raw';
import codex from './fixtures/ragionamento/codex.jsonl?raw';
import opencode from './fixtures/ragionamento/opencode.jsonl?raw';
import antigravity from './fixtures/azioni/antigravity.jsonl?raw';
import ricettaOpencode from '../src/lib/transport/recipes/opencode.json';

/**
 * #377 — il ragionamento arriva fino all'Attività con ogni CLI che lo manda. Le righe sono VERE: le ha scritte ciascuna
 * CLI, lanciata come la lancia Reasonance, quando il finto modello (`e2e-tauri/finto-modello.mjs`, frase-spia
 * PROVA-RAGIONA) le ha mandato un ragionamento con la parola SPIA-PENSIERO nel formato della sua API (06/11/2026: claude
 * 2.1.318, qwen 0.19.9, codex 0.166.0, opencode 1.17.13 con `--thinking`). Antigravity (agy 1.5.1) nel suo flusso manda
 * solo quanti token ha usato per ragionare, non il testo: l'Attività per lui non ha ragionamento, e la prova lo dice.
 */
type Parser = { push(line: string): AgentEvent[] };
const RIGHE: Record<string, { righe: string; parser: () => Parser }> = {
	claude: { righe: claude, parser: () => new StreamJsonParser('s') },
	qwen: { righe: qwen, parser: () => new StreamJsonParser('s') },
	codex: { righe: codex, parser: () => new CodexCliParser('s', 't1') },
	opencode: { righe: opencode, parser: () => new OpencodeCliParser('s', 't1') },
	antigravity: { righe: antigravity, parser: () => new AntigravityCliParser('s', 't1') }
};

/** Il ragionamento che il lettore raccoglie, come lo ricompone la chat (i pezzi dello stesso blocco in fila). */
function ragionamento(cli: string): string {
	const { righe, parser } = RIGHE[cli]!;
	const p = parser();
	const blocchi = new Map<string, string>();
	for (const riga of righe.split('\n').filter(Boolean))
		for (const e of p.push(riga))
			if (e.type === 'thinking') blocchi.set(e.blockId, (blocchi.get(e.blockId) ?? '') + e.text);
	return [...blocchi.values()].join('\n');
}

describe('il ragionamento, dalle righe vere di ogni CLI', () => {
	for (const cli of ['claude', 'qwen', 'codex', 'opencode'])
		test(`${cli}: il lettore lo raccoglie`, () => {
			expect(ragionamento(cli)).toContain('SPIA-PENSIERO: I will look at the folder first.');
		});

	test('antigravity: nel suo flusso non c’è (solo i token), e non si inventa', () => {
		expect(ragionamento('antigravity')).toBe('');
	});

	test('opencode lo manda solo con --thinking: la ricetta lo chiede', () => {
		const argomenti = JSON.stringify(ricettaOpencode.launch);
		expect(argomenti).toContain('"--thinking"');
	});
});

test('il ragionamento raccolto diventa la voce «Ragiono» dell’Attività', () => {
	const blocchi: UiBlock[] = [
		{ kind: 'thinking', id: 'r', sentences: [ragionamento('codex')], draft: '' },
		{ kind: 'text', id: 't', role: 'assistant', sentences: ['ok'], draft: '' }
	];
	const voci = vociAttivita(blocchi);
	expect(voci).toEqual([
		{ tipo: 'ragionamento', id: 'r', testo: 'SPIA-PENSIERO: I will look at the folder first.' }
	]);
});
