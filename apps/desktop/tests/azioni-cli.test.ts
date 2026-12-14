import { describe, expect, test } from 'vitest';
import {
	AntigravityCliParser,
	CodexCliParser,
	OpencodeCliParser,
	StreamJsonParser,
	type AgentEvent
} from '@reasonance/transport-contract';
import { conAzione, azioneDi } from '../src/lib/transport/azioni';
import { toolActivityPhrase } from '../src/lib/chat/toolActivity';
import { passi, fileToccati } from '../src/lib/chat/lavoro';
import type { UiBlock } from '../src/lib/chat/types';
import claude from './fixtures/azioni/claude.jsonl?raw';
import qwen from './fixtures/azioni/qwen.jsonl?raw';
import codex from './fixtures/azioni/codex.jsonl?raw';
import opencode from './fixtures/azioni/opencode.jsonl?raw';
import antigravity from './fixtures/azioni/antigravity.jsonl?raw';

/**
 * #374 — le azioni di ogni CLI dette con le stesse parole. Le righe sono VERE: le ha scritte ciascuna CLI, lanciata come
 * la lancia Reasonance, quando il finto modello (`e2e-tauri/finto-modello.mjs`, frase-spia PROVA-AZIONI; per Antigravity
 * il finto Gemini) le ha chiesto di scrivere un file, eseguire un comando e guardare l'anteprima (06/11/2026, claude
 * 2.1.318, qwen 0.19.9, codex 0.166.0, opencode 1.17.13, agy 1.5.1). Qui passano nel lettore della CLI e nella tabella
 * della sua ricetta, come nell'app.
 */
type Parser = { push(line: string): AgentEvent[] };
const RIGHE: Record<string, { righe: string; parser: () => Parser }> = {
	claude: { righe: claude, parser: () => new StreamJsonParser('s') },
	qwen: { righe: qwen, parser: () => new StreamJsonParser('s') },
	codex: { righe: codex, parser: () => new CodexCliParser('s', 't1') },
	opencode: { righe: opencode, parser: () => new OpencodeCliParser('s', 't1') },
	antigravity: { righe: antigravity, parser: () => new AntigravityCliParser('s', 't1') }
};

/** Gli usi di strumenti, una volta ciascuno (la stessa azione arriva all'inizio e alla fine), con l'azione aggiunta come
 *  fa l'adattatore. */
function usi(cli: string): Extract<AgentEvent, { type: 'tool_use' }>[] {
	const { righe, parser } = RIGHE[cli]!;
	const p = parser();
	const visti = new Map<string, Extract<AgentEvent, { type: 'tool_use' }>>();
	for (const riga of righe.split('\n').filter(Boolean))
		for (const e of p.push(riga).map((x) => conAzione(cli, x)))
			// nel file ci sono due giri della stessa CLI, con gli stessi id: l'id e il nome insieme distinguono
			if (e.type === 'tool_use') visti.set(`${e.toolUseId}|${e.toolName}`, e);
	return [...visti.values()];
}

const frase = (e: Extract<AgentEvent, { type: 'tool_use' }>) =>
	toolActivityPhrase({ toolName: e.toolName, input: e.input, action: e.action as never });

describe('le righe vere di ogni CLI, nel linguaggio comune', () => {
	test('Claude: scrive, esegue, guarda l’anteprima', () => {
		expect(usi('claude').map(frase)).toEqual([
			'Reasonance sta scrivendo nota.txt',
			'Reasonance sta eseguendo un comando',
			"Reasonance sta guardando l'anteprima"
		]);
	});

	test('Qwen: con i suoi nomi (write_file, run_shell_command), le stesse frasi', () => {
		const u = usi('qwen');
		expect(u.map((e) => e.toolName)).toEqual([
			'write_file',
			'run_shell_command',
			'mcp__reasonance-browser__browser_snapshot'
		]);
		expect(u.map(frase)).toEqual([
			'Reasonance sta scrivendo nota.txt',
			'Reasonance sta eseguendo un comando',
			"Reasonance sta guardando l'anteprima"
		]);
	});

	test('opencode: write, bash e lo strumento dell’anteprima col suo prefisso', () => {
		expect(usi('opencode').map(frase).sort()).toEqual(
			[
				'Reasonance sta scrivendo nota.txt',
				'Reasonance sta eseguendo un comando',
				"Reasonance sta guardando l'anteprima"
			].sort()
		);
	});

	test('Codex: il cambio di file (da apply_patch) e il comando, che arriva come testo nudo', () => {
		const u = usi('codex');
		expect(u.map((e) => e.action?.kind)).toEqual(['edit-file', 'run-command']);
		expect(u[0]!.action?.paths).toEqual(['/progetto/nota.txt']);
		expect(u[1]!.action?.command).toBe("/bin/bash -lc 'echo ciao'");
		expect(
			toolActivityPhrase({ ...u[1]!, action: u[1]!.action as never }, { withCommand: true })
		).toBe("Reasonance sta eseguendo /bin/bash -lc 'echo ciao'");
	});

	test('Antigravity: run_command, write_file, e l’anteprima dentro call_mcp_tool', () => {
		expect(usi('antigravity').map(frase)).toEqual([
			'Reasonance sta eseguendo un comando',
			'Reasonance sta scrivendo nuovo.txt',
			"Reasonance sta guardando l'anteprima"
		]);
	});
});

describe('il racconto del lavoro e il conto dei file, per ogni AI', () => {
	const blocchi = (cli: string): UiBlock[] =>
		usi(cli).map((e) => ({
			kind: 'tool_use',
			id: e.id,
			toolName: e.toolName,
			input: e.input,
			toolUseId: e.toolUseId,
			...(e.action ? { action: e.action as never } : {})
		}));

	test('Antigravity scrive un file: il conto dice 1, non 0 (la foto della prova vera, 05/11/2026)', () => {
		const p = passi(blocchi('antigravity'));
		expect(p.map((x) => x.cosa)).toEqual(['Eseguo un comando', 'Scrivo', "Guardo l'anteprima"]);
		expect(fileToccati(p).map((f) => f.nome)).toEqual(['nuovo.txt']);
	});

	test('un cambio di Codex con più file li conta tutti', () => {
		const p = passi([
			{
				kind: 'tool_use',
				id: 'x',
				toolName: 'file_change',
				input: {},
				action: { kind: 'edit-file', paths: ['/p/a.ts', '/p/b.css'] }
			}
		]);
		expect(p[0]!.file).toBe('a.ts +1');
		expect(fileToccati(p).map((f) => f.nome)).toEqual(['a.ts', 'b.css']);
	});

	test('le chat salvate prima (senza azione) si leggono come prima; uno strumento sconosciuto resta col suo nome', () => {
		const vecchia = passi([
			{
				kind: 'tool_use',
				id: 'a',
				toolName: 'Write',
				input: { file_path: '/p/x.html', content: 'a\nb' }
			},
			{ kind: 'tool_use', id: 'b', toolName: 'manage_subagents', input: {} }
		]);
		expect(vecchia.map((x) => x.cosa)).toEqual(['Scrivo', 'Uso manage_subagents']);
		expect(vecchia[0]!.piu).toBe(2);
	});

	test('il canale API usa gli strumenti di Reasonance', () => {
		expect(azioneDi('api', 'write_file', { path: 'a.txt', content: 'x' })).toEqual({
			kind: 'write-file',
			paths: ['a.txt']
		});
		expect(azioneDi('api', 'browser_click', { ref: '@e1' })).toEqual({
			kind: 'preview',
			tool: 'browser_click'
		});
	});

	test('un sito aperto nel browser della persona si racconta col suo indirizzo (RSNNC/reasonance#3)', () => {
		const blocchi: UiBlock[] = [
			{
				kind: 'tool_use',
				id: 'w',
				toolName: 'mcp__reasonance-browser__open_in_system_browser',
				input: { url: 'https://example.com/prezzi' }
			}
		];
		const [passo] = passi(blocchi);
		expect(passo!.cosa).toBe('Apro un sito nel tuo browser');
		expect(passo!.file).toContain('example.com');
		expect(passo!.icona).toBe('globe');
		const uso = { toolName: 'open_in_system_browser', input: { url: 'https://example.com' } };
		expect(toolActivityPhrase(uso as never)).toBe('Reasonance sta aprendo un sito nel tuo browser');
		expect(toolActivityPhrase(uso as never, { passato: true })).toBe(
			'Reasonance ha aperto un sito nel tuo browser'
		);
	});
});
