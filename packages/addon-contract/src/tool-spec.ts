// Tools CONTRIBUTED by an add-on (capability `tools:provide`) — the portable subset.
//
// WHY A RESTRICTED DIALECT. Reasonance runs the same tool over 6 CLIs and 4 provider families, and the
// providers DISAGREE on what a tool definition may contain (researched 2026-07-18, first-party docs):
//
//   construct        | Anthropic | OpenAI              | Gemini
//   -----------------|-----------|---------------------|-------------------
//   oneOf  (root)    | rejected  | accepted            | not supported
//   allOf  (root)    | rejected  | accepted            | not supported
//   nullable         | non-std   | wants type:[x,null] | supported
//   strict: true     | supported | supported           | does not exist
//
// There is NO definition using those constructs that passes everywhere unchanged. So the add-on declares
// its tool ONCE in the intersection below and the HOST translates per provider: the incompatibility is
// absorbed in one place (ours) instead of being re-implemented by every third party. An add-on is
// portable BY CONSTRUCTION, not by its author's diligence.
//
// TYPES ARE NOT THE ENFORCEMENT. A third-party add-on arrives from the marketplace already compiled;
// our TypeScript never touched it. `validateToolSpec` is the real gate — it runs on `unknown`. The types
// are a gift to add-on authors who use TypeScript: same rules, found weeks earlier.

/** A tool argument schema, restricted to what ALL supported providers accept unchanged. */
export type PortableSchema =
	| { readonly type: 'string'; readonly description?: string; readonly enum?: readonly string[] }
	| { readonly type: 'integer' | 'number' | 'boolean'; readonly description?: string }
	| { readonly type: 'array'; readonly description?: string; readonly items: PortableSchema }
	| PortableObjectSchema;

export interface PortableObjectSchema {
	readonly type: 'object';
	readonly description?: string;
	readonly properties: Readonly<Record<string, PortableSchema>>;
	/** Property names that must be present. Every entry must exist in `properties`. */
	readonly required?: readonly string[];
}

/** A tool an add-on contributes to the model. The host namespaces the name before exposing it. */
export interface ToolSpec {
	/** Bare name, without the add-on namespace. See TOOL_NAME_RE. */
	readonly name: string;
	/** Shown to the MODEL — it is the whole reason the model picks this tool. English. */
	readonly description: string;
	/** Arguments. The root is always an object, as every provider requires. */
	readonly inputSchema: PortableObjectSchema;
}

// ─── limits ───────────────────────────────────────────────────────────────────
// Each limit is the STRICTEST of the known values. Provenance is recorded per constant because it is
// uneven: some are first-party, some are only community-reported. The community ones are debt — they
// must be confirmed live once we hold keys for all four providers.

/**
 * Anthropic documents `^[a-zA-Z0-9_-]{1,64}$` (first-party). OpenAI matches it (snippet-only). MCP
 * SEP-986 allows more (`. / space`) and Gemini documents no limit — so this regex is the intersection,
 * and it is what we impose. Accepting a dot would produce a tool that works over MCP and is REJECTED by
 * the Anthropic API: broken for some users only, which is the worst failure shape.
 */
export const TOOL_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/** Namespace slug of an add-on (the manifest `id` is reverse-DNS and contains dots → unusable here). */
export const ADDON_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/**
 * Separator between slug and tool name. `__` is MCP SEP-986's form AND valid under Anthropic's regex,
 * so one namespaced name is legal on both paths.
 */
export const NAMESPACE_SEPARATOR = '__';

/** Hard ceiling on the namespaced name: Anthropic's 64, first-party. */
export const MAX_TOOL_NAME_LENGTH = 64;

/** OpenAI's reported description cap. ⚠️ community-sourced, not in the official docs — verify live. */
export const MAX_TOOL_DESCRIPTION_LENGTH = 1024;

/** Gemini documents 128 per request (first-party); OpenAI's 128 is community-inferred. */
export const MAX_TOOLS_PER_REQUEST = 128;

/**
 * Nesting depth of the argument schema. ⚠️ NO provider documents a limit: this is OUR choice, not an
 * upstream constraint. Deep schemas are where undocumented provider limits bite, and a tool that needs
 * more than this is better redesigned than debugged across four vendors.
 */
export const MAX_SCHEMA_DEPTH = 5;

/**
 * Schema keywords that are legal JSON Schema but NOT portable. Mapped to who rejects them, so the error
 * tells the author what will break and where instead of just refusing.
 */
const NON_PORTABLE_KEYWORDS: Readonly<Record<string, string>> = {
	oneOf: 'Anthropic rejects it at the root and Gemini does not support it',
	allOf: 'Anthropic rejects it at the root and Gemini does not support it',
	anyOf: 'Anthropic rejects it at the root',
	$ref: 'undocumented on Anthropic — portability cannot be guaranteed',
	nullable: 'OpenAI wants `type: [x, "null"]` instead',
	default: 'Gemini does not support it',
	format: 'support differs per provider',
	pattern: 'support differs per provider',
	patternProperties: 'Gemini rejects it',
	const: 'Gemini rejects it — use `enum` with one value',
	additionalProperties: 'meaning differs: enforced by OpenAI only under `strict`'
};

const PRIMITIVE_TYPES = new Set(['string', 'integer', 'number', 'boolean']);

/** Raised when a contributed tool is not portable. The message names the offending path. */
export class ToolSpecError extends Error {
	constructor(
		message: string,
		/** JSON-path-ish location inside the spec, e.g. `inputSchema.properties.url`. */
		readonly path: string
	) {
		super(`${message} (at ${path})`);
		this.name = 'ToolSpecError';
	}
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateSchema(node: unknown, path: string, depth: number): void {
	if (!isRecord(node)) throw new ToolSpecError('schema node must be an object', path);
	if (depth > MAX_SCHEMA_DEPTH) {
		throw new ToolSpecError(`schema nested deeper than ${MAX_SCHEMA_DEPTH} levels`, path);
	}

	for (const [keyword, why] of Object.entries(NON_PORTABLE_KEYWORDS)) {
		if (keyword in node) throw new ToolSpecError(`\`${keyword}\` is not portable: ${why}`, path);
	}

	const type = node.type;
	if (typeof type !== 'string')
		throw new ToolSpecError('`type` is required and must be a string', path);
	if (node.description !== undefined && typeof node.description !== 'string') {
		throw new ToolSpecError('`description` must be a string', path);
	}

	if (PRIMITIVE_TYPES.has(type)) {
		if (node.enum !== undefined) {
			if (type !== 'string') {
				throw new ToolSpecError(
					'`enum` is portable only on `string` (Gemini rejects numeric enums)',
					path
				);
			}
			if (!Array.isArray(node.enum) || node.enum.length === 0) {
				throw new ToolSpecError('`enum` must be a non-empty array', path);
			}
			if (!node.enum.every((v) => typeof v === 'string')) {
				throw new ToolSpecError('`enum` values must all be strings', path);
			}
		}
		return;
	}

	if (type === 'array') {
		if (node.items === undefined) throw new ToolSpecError('`array` requires `items`', path);
		validateSchema(node.items, `${path}.items`, depth + 1);
		return;
	}

	if (type === 'object') {
		const properties = node.properties;
		if (!isRecord(properties)) throw new ToolSpecError('`object` requires `properties`', path);
		for (const [key, child] of Object.entries(properties)) {
			validateSchema(child, `${path}.properties.${key}`, depth + 1);
		}
		if (node.required !== undefined) {
			if (!Array.isArray(node.required) || !node.required.every((r) => typeof r === 'string')) {
				throw new ToolSpecError('`required` must be an array of strings', path);
			}
			for (const name of node.required as string[]) {
				if (!(name in properties)) {
					throw new ToolSpecError(
						`\`required\` names "${name}", which is not in \`properties\``,
						path
					);
				}
			}
		}
		return;
	}

	throw new ToolSpecError(
		`type "${type}" is not portable (allowed: string, integer, number, boolean, array, object)`,
		path
	);
}

/**
 * Validate a tool contributed by an add-on. Runs on `unknown` on purpose: this is the real boundary, and
 * third-party code reaches it already compiled. Throws ToolSpecError on the first problem.
 */
export function validateToolSpec(spec: unknown): asserts spec is ToolSpec {
	if (!isRecord(spec)) throw new ToolSpecError('a tool spec must be an object', 'spec');

	if (typeof spec.name !== 'string' || !TOOL_NAME_RE.test(spec.name)) {
		throw new ToolSpecError(`name must match ${String(TOOL_NAME_RE)}`, 'spec.name');
	}
	if (typeof spec.description !== 'string' || spec.description.trim() === '') {
		throw new ToolSpecError(
			'description is required (the model picks the tool by it)',
			'spec.description'
		);
	}
	if (spec.description.length > MAX_TOOL_DESCRIPTION_LENGTH) {
		throw new ToolSpecError(
			`description longer than ${MAX_TOOL_DESCRIPTION_LENGTH} characters`,
			'spec.description'
		);
	}
	if (!isRecord(spec.inputSchema) || spec.inputSchema.type !== 'object') {
		throw new ToolSpecError(
			'inputSchema must be a schema with `type: "object"`',
			'spec.inputSchema'
		);
	}
	validateSchema(spec.inputSchema, 'spec.inputSchema', 0);
}

/**
 * The name the model actually sees: `<slug>__<name>`. Namespacing is IMPOSED, not offered — MCP left it
 * optional (SEP-986 is still a proposal) and VS Code has open bugs from duplicate tool names, while Zed,
 * which forces a prefix, has none. Costing nothing today, it is the collision we never have to fix.
 */
export function namespacedToolName(slug: string, name: string): string {
	if (!ADDON_SLUG_RE.test(slug)) {
		throw new ToolSpecError(`add-on slug must match ${String(ADDON_SLUG_RE)}`, 'manifest.slug');
	}
	if (!TOOL_NAME_RE.test(name)) {
		throw new ToolSpecError(`name must match ${String(TOOL_NAME_RE)}`, 'spec.name');
	}
	const full = `${slug}${NAMESPACE_SEPARATOR}${name}`;
	if (full.length > MAX_TOOL_NAME_LENGTH) {
		throw new ToolSpecError(
			`namespaced name "${full}" is ${full.length} chars, over the ${MAX_TOOL_NAME_LENGTH} limit — shorten the slug or the tool name`,
			'spec.name'
		);
	}
	return full;
}
