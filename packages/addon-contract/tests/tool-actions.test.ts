import { describe, expect, it } from 'vitest';
import {
	PREVIEW_TOOLS,
	ToolVocabularyError,
	translateTool,
	validateToolVocabulary,
	type ToolVocabulary
} from '../src/index';

// #374 — il linguaggio comune delle azioni: la ricetta dice come la sua CLI chiama gli strumenti, il nucleo traduce.

const AGY: ToolVocabulary = {
	names: {
		write_file: { action: 'write-file', fields: { path: 'Path' } },
		run_command: { action: 'run-command', fields: { command: 'CommandLine' } }
	},
	wrappers: { call_mcp_tool: { name: 'ToolName', input: 'Arguments' } }
};
const CODEX: ToolVocabulary = {
	names: {
		command_execution: { action: 'run-command', fields: { command: '' } },
		file_change: { action: 'edit-file', fields: { path: 'changes.*.path' } }
	},
	wrappers: { mcp_tool_call: { name: 'tool', input: 'arguments' } }
};
const CLAUDE: ToolVocabulary = {
	names: { Write: { action: 'write-file', fields: { path: 'file_path' } } },
	prefixes: ['mcp__reasonance-browser__']
};

describe('translateTool', () => {
	it('rinomina e prende i campi dove la CLI li mette', () => {
		expect(translateTool(AGY, 'write_file', { Path: '/p/a.txt', Content: 'x' })).toEqual({
			kind: 'write-file',
			paths: ['/p/a.txt']
		});
		expect(translateTool(AGY, 'run_command', { CommandLine: 'ls -1' })).toEqual({
			kind: 'run-command',
			command: 'ls -1'
		});
	});

	it('il comando di codex è il dato stesso; un file_change porta tutti i suoi file', () => {
		expect(translateTool(CODEX, 'command_execution', 'npm test')).toEqual({
			kind: 'run-command',
			command: 'npm test'
		});
		expect(
			translateTool(CODEX, 'file_change', {
				changes: [
					{ path: 'a.ts', kind: 'update' },
					{ path: 'b.ts', kind: 'add' }
				]
			})
		).toEqual({ kind: 'edit-file', paths: ['a.ts', 'b.ts'] });
	});

	it('gli strumenti dell’anteprima si riconoscono da sé: col prefisso, avvolti, o col nome nudo', () => {
		expect(translateTool(CLAUDE, 'mcp__reasonance-browser__browser_snapshot', {})).toEqual({
			kind: 'preview',
			tool: 'browser_snapshot'
		});
		expect(
			translateTool(AGY, 'call_mcp_tool', {
				ServerName: 'reasonance_reasonance-browser',
				ToolName: 'browser_click',
				Arguments: { ref: '@e3' }
			})
		).toEqual({ kind: 'preview', tool: 'browser_click' });
		expect(translateTool(CODEX, 'mcp_tool_call', { tool: 'browser_see', arguments: {} })).toEqual({
			kind: 'preview',
			tool: 'browser_see'
		});
		for (const t of PREVIEW_TOOLS) expect(translateTool(undefined, t, {})?.kind).toBe('preview');
	});

	it('aprire un sito nel browser della persona porta con sé l’indirizzo (RSNNC/reasonance#3)', () => {
		expect(
			translateTool(CODEX, 'mcp_tool_call', {
				tool: 'open_in_system_browser',
				arguments: { url: 'https://example.com' }
			})
		).toEqual({ kind: 'preview', tool: 'open_in_system_browser', url: 'https://example.com' });
		expect(
			translateTool(CLAUDE, 'mcp__reasonance-browser__open_in_system_browser', {
				url: 'https://a.it'
			})
		).toEqual({ kind: 'preview', tool: 'open_in_system_browser', url: 'https://a.it' });
		// senza indirizzo resta riconosciuto, senza inventarne uno
		expect(translateTool(undefined, 'open_in_system_browser', {})).toEqual({
			kind: 'preview',
			tool: 'open_in_system_browser'
		});
	});

	it('ciò che la tabella non conosce resta com’è: niente si indovina', () => {
		expect(translateTool(AGY, 'manage_subagents', {})).toBeUndefined();
		expect(translateTool(undefined, 'Write', { file_path: 'a' })).toBeUndefined();
		expect(translateTool(AGY, 'call_mcp_tool', { ServerName: 'altro' })).toBeUndefined();
		// un campo che manca non si inventa
		expect(translateTool(AGY, 'write_file', {})).toEqual({ kind: 'write-file' });
	});
});

describe('validateToolVocabulary', () => {
	const rifiuta = (v: unknown, dove: string) => {
		let errore: unknown;
		try {
			validateToolVocabulary(v);
		} catch (e) {
			errore = e;
		}
		expect(errore, dove).toBeInstanceOf(ToolVocabularyError);
		expect((errore as ToolVocabularyError).path).toBe(dove);
	};

	it('le tabelle vere passano', () => {
		for (const v of [AGY, CODEX, CLAUDE]) expect(() => validateToolVocabulary(v)).not.toThrow();
	});

	it('azioni, campi e percorsi fuori dal linguaggio sono respinti', () => {
		rifiuta({ names: { x: { action: 'fly' } } }, 'tools.names.x');
		rifiuta({ names: { x: { action: 'preview' } } }, 'tools.names.x');
		rifiuta(
			{ names: { x: { action: 'run-command', fields: { path: 'a' } } } },
			'tools.names.x.fields.path'
		);
		rifiuta(
			{ names: { x: { action: 'read-file', fields: { path: 'a..b' } } } },
			'tools.names.x.fields.path'
		);
		rifiuta({ names: {}, prefixes: [''] }, 'tools.prefixes');
		rifiuta({ names: {}, wrappers: { w: { name: '' } } }, 'tools.wrappers.w');
		rifiuta({ names: { 'rm -rf': { action: 'plan' } } }, 'tools.names.rm -rf');
	});
});

describe('ask — la domanda dell’agente (#356)', () => {
	// la forma vera di `AskUserQuestion` di Claude Code: fino a quattro domande, ognuna con le sue scelte
	const CLAUDE_ASK: ToolVocabulary = {
		names: {
			AskUserQuestion: {
				action: 'ask',
				fields: { question: 'questions.*.question', option: 'questions.*.options.*.label' }
			}
		}
	};
	const INPUT = {
		questions: [
			{
				question: 'Il modulo in inglese lo metto nella stessa pagina o in una a parte?',
				header: 'Lingue',
				multiSelect: false,
				options: [
					{ label: 'Nella stessa pagina', description: 'Sotto quello in italiano' },
					{ label: 'In una pagina a parte', description: 'Un indirizzo suo' }
				]
			}
		]
	};

	it('porta le domande e le scelte come le ha scritte l’agente, nell’ordine', () => {
		expect(translateTool(CLAUDE_ASK, 'AskUserQuestion', INPUT)).toEqual({
			kind: 'ask',
			questions: ['Il modulo in inglese lo metto nella stessa pagina o in una a parte?'],
			options: ['Nella stessa pagina', 'In una pagina a parte']
		});
	});

	it('con più domande le porta tutte; senza scelte, solo le domande', () => {
		const due = {
			questions: [{ question: 'Prima?' }, { question: 'Seconda?' }]
		};
		expect(translateTool(CLAUDE_ASK, 'AskUserQuestion', due)).toEqual({
			kind: 'ask',
			questions: ['Prima?', 'Seconda?']
		});
	});

	it('se la forma non è quella attesa l’azione c’è lo stesso, senza testo: il nucleo non indovina', () => {
		expect(translateTool(CLAUDE_ASK, 'AskUserQuestion', { chiedo: 'qualcosa' })).toEqual({
			kind: 'ask'
		});
		expect(translateTool(CLAUDE_ASK, 'AskUserQuestion', 'testo nudo')).toEqual({ kind: 'ask' });
	});

	it('una ricetta può dichiararla e la validazione la accetta; ask porta solo domande e scelte', () => {
		expect(() => validateToolVocabulary(CLAUDE_ASK)).not.toThrow();
		expect(() =>
			validateToolVocabulary({
				names: { chiedi: { action: 'ask', fields: { command: 'command' } } }
			})
		).toThrow(ToolVocabularyError);
	});
});
