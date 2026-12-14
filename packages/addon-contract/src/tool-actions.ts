// The common language of agent actions (#374): what the core knows how to say to the person, and how a recipe maps
// its CLI's own tool names onto it.
//
// Decided with the owner on 2026-11-06: the table lives in the recipe (tool names change when the vendor updates the
// CLI, and what changes with the vendor belongs to the recipe), the vocabulary lives in the contract, so a third-party
// recipe can use it. The table is DATA in three simple forms (rename, «the real name is in this field», strip a
// prefix); reading the CLI's event stream stays the job of the dialect parser in the core.

/** The actions the core knows how to say. CLOSED: an unknown tool stays as the CLI named it, never guessed. */
export const TOOL_ACTIONS = [
	'write-file',
	'edit-file',
	'read-file',
	'list-dir',
	'run-command',
	'find-files',
	'search-text',
	'web-fetch',
	'web-search',
	'plan',
	'delegate',
	// the agent asks the person a question (#356): the core shows it in the chat and waits, never answers for them
	'ask',
	// the preview tools of Reasonance (`browser_*`): the core recognises them by name, a recipe never declares them
	'preview'
] as const;
export type ToolActionKind = (typeof TOOL_ACTIONS)[number];

/** What each action carries, besides its kind. `path` collects one or more files. */
export const TOOL_ACTION_FIELDS = {
	'write-file': ['path'],
	'edit-file': ['path'],
	'read-file': ['path'],
	'list-dir': ['path'],
	'run-command': ['command'],
	'find-files': ['pattern'],
	'search-text': ['pattern'],
	'web-fetch': ['url'],
	'web-search': ['query'],
	plan: [],
	delegate: ['description'],
	ask: ['question', 'option'],
	preview: []
} as const satisfies Record<ToolActionKind, readonly string[]>;
export type ToolActionField =
	'path' | 'command' | 'pattern' | 'url' | 'query' | 'description' | 'question' | 'option';

/** The preview tools Reasonance offers to every model (its MCP server and the API channel), with
 *  `open_in_system_browser`: a website on the internet opens in the person's own browser, never in the preview
 *  (the owner, 14/12/2026, RSNNC/reasonance#3). */
export const PREVIEW_TOOLS = [
	'browser_snapshot',
	'browser_click',
	'browser_type',
	'browser_read',
	'browser_wait',
	'browser_see',
	'browser_upload',
	'open_in_system_browser'
] as const;
export type PreviewTool = (typeof PREVIEW_TOOLS)[number];

/** An action in the common language, as the core stores it next to the CLI's original name and input. */
export interface ToolAction {
	readonly kind: ToolActionKind;
	/** The files, in the order the CLI gave them (one for most tools; several for a codex `file_change`). */
	readonly paths?: readonly string[];
	readonly command?: string;
	readonly pattern?: string;
	readonly url?: string;
	readonly query?: string;
	readonly description?: string;
	/** For `ask`: the questions, in the order the CLI gave them (the words the agent wants the person to read). */
	readonly questions?: readonly string[];
	/** For `ask`: the choices the agent offered, flattened. The person still answers by writing: they are shown, never
	 *  made into buttons (the owner, 03/11/2026, #356). */
	readonly options?: readonly string[];
	/** For `preview`: which preview tool. */
	readonly tool?: PreviewTool;
}

/** One tool of the CLI: which action it is, and where the action's fields sit in its input. */
export interface ToolMapping {
	readonly action: Exclude<ToolActionKind, 'preview'>;
	/**
	 * Field → path in the tool's input. A path is dot-separated (`changes.*.path`, `*` = every item of a list); the empty
	 * path is the input itself (codex gives a command as a bare string).
	 */
	readonly fields?: Partial<Record<ToolActionField, string>>;
}

/** The recipe's table (`tools` in the recipe). */
export interface ToolVocabulary {
	/** The CLI's tool name → its action. */
	readonly names: Readonly<Record<string, ToolMapping>>;
	/** Prefixes stripped from a tool name before the lookup: how the CLI names MCP tools (`mcp__reasonance-browser__`). */
	readonly prefixes?: readonly string[];
	/**
	 * Tools that wrap another one, with the real name and input in fields of theirs: agy's `call_mcp_tool`
	 * (`ToolName`, `Arguments`), codex's `mcp_tool_call` (`tool`, `arguments`).
	 */
	readonly wrappers?: Readonly<Record<string, { readonly name: string; readonly input?: string }>>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** The values at a path: none, one, or several (with `*`). */
function at(input: unknown, path: string): unknown[] {
	if (path === '') return [input];
	let current: unknown[] = [input];
	for (const step of path.split('.')) {
		const next: unknown[] = [];
		for (const v of current) {
			if (step === '*') {
				if (Array.isArray(v)) next.push(...v);
			} else if (Array.isArray(v) && /^\d+$/.test(step)) {
				if (Number(step) < v.length) next.push(v[Number(step)]);
			} else if (isRecord(v) && step in v) {
				next.push(v[step]);
			}
		}
		current = next;
	}
	return current;
}

const text = (v: unknown): string | undefined =>
	typeof v === 'string' && v.trim() !== '' ? v : undefined;

/**
 * The action of a tool call, in the common language: `undefined` when the table does not know the tool (the core then
 * shows the CLI's own name, it never guesses). The preview tools are recognised by name, whatever the CLI.
 */
export function translateTool(
	vocabulary: ToolVocabulary | undefined,
	name: string,
	input: unknown
): ToolAction | undefined {
	let tool = name;
	let args = input;
	const wrapper = vocabulary?.wrappers?.[tool];
	if (wrapper) {
		const real = text(at(args, wrapper.name)[0]);
		if (!real) return undefined;
		tool = real;
		args = wrapper.input === undefined ? {} : at(args, wrapper.input)[0];
	}
	for (const p of vocabulary?.prefixes ?? []) {
		if (tool.startsWith(p) && tool.length > p.length) {
			tool = tool.slice(p.length);
			break;
		}
	}
	if ((PREVIEW_TOOLS as readonly string[]).includes(tool)) {
		const url = tool === 'open_in_system_browser' ? text(at(args, 'url')[0]) : undefined;
		return url
			? { kind: 'preview', tool: tool as PreviewTool, url }
			: { kind: 'preview', tool: tool as PreviewTool };
	}
	const mapping = vocabulary?.names[tool];
	if (!mapping) return undefined;
	const action: { -readonly [K in keyof ToolAction]: ToolAction[K] } = { kind: mapping.action };
	for (const [field, path] of Object.entries(mapping.fields ?? {}) as [ToolActionField, string][]) {
		const values = at(args, path)
			.map(text)
			.filter((v): v is string => v !== undefined);
		const [first] = values;
		if (first === undefined) continue;
		if (field === 'path') action.paths = values;
		else if (field === 'question') action.questions = values;
		else if (field === 'option') action.options = values;
		else action[field] = first;
	}
	return action;
}

/** Raised when a recipe's tool table is invalid. */
export class ToolVocabularyError extends Error {
	constructor(
		readonly reason: string,
		readonly path: string
	) {
		super(`${path}: ${reason}`);
		this.name = 'ToolVocabularyError';
	}
}

const PATH_RE = /^$|^(\*|[A-Za-z_][\w-]*)(\.(\*|\d+|[A-Za-z_][\w-]*))*$/;
const NAME_RE = /^[A-Za-z_][\w.-]{0,63}$/;
const DECLARABLE = TOOL_ACTIONS.filter((a) => a !== 'preview');

/** Validates the `tools` table of a recipe. `where` is the JSON path used in the error. */
export function validateToolVocabulary(v: unknown, where = 'tools'): ToolVocabulary {
	if (!isRecord(v)) throw new ToolVocabularyError('must be an object', where);
	if (!isRecord(v.names))
		throw new ToolVocabularyError('names must be an object', `${where}.names`);
	const names = Object.entries(v.names);
	if (names.length > 120) throw new ToolVocabularyError('at most 120 tools', `${where}.names`);
	for (const [name, m] of names) {
		const here = `${where}.names.${name}`;
		if (!NAME_RE.test(name)) throw new ToolVocabularyError('invalid tool name', here);
		if (!isRecord(m) || !(DECLARABLE as readonly unknown[]).includes(m.action))
			throw new ToolVocabularyError(
				`action must be one of ${DECLARABLE.join(', ')} (preview is recognised by the core)`,
				here
			);
		if (m.fields !== undefined) {
			if (!isRecord(m.fields))
				throw new ToolVocabularyError('fields must be an object', `${here}.fields`);
			const allowed = TOOL_ACTION_FIELDS[m.action as ToolActionKind] as readonly string[];
			for (const [field, path] of Object.entries(m.fields)) {
				if (!allowed.includes(field))
					throw new ToolVocabularyError(
						`«${m.action}» carries ${allowed.length ? allowed.join(', ') : 'no fields'}`,
						`${here}.fields.${field}`
					);
				if (typeof path !== 'string' || !PATH_RE.test(path))
					throw new ToolVocabularyError('invalid path', `${here}.fields.${field}`);
			}
		}
	}
	if (v.prefixes !== undefined) {
		if (
			!Array.isArray(v.prefixes) ||
			v.prefixes.length > 8 ||
			v.prefixes.some((p) => typeof p !== 'string' || p.length === 0 || p.length > 64)
		)
			throw new ToolVocabularyError('at most 8 non-empty prefixes', `${where}.prefixes`);
	}
	if (v.wrappers !== undefined) {
		if (!isRecord(v.wrappers))
			throw new ToolVocabularyError('must be an object', `${where}.wrappers`);
		for (const [name, w] of Object.entries(v.wrappers)) {
			const here = `${where}.wrappers.${name}`;
			if (!NAME_RE.test(name)) throw new ToolVocabularyError('invalid tool name', here);
			if (!isRecord(w) || typeof w.name !== 'string' || !PATH_RE.test(w.name) || w.name === '')
				throw new ToolVocabularyError('name must be the path of the real tool name', here);
			if (w.input !== undefined && (typeof w.input !== 'string' || !PATH_RE.test(w.input)))
				throw new ToolVocabularyError('invalid input path', here);
		}
	}
	return v as unknown as ToolVocabulary;
}
