// Manifest and permission model of a Reasonance add-on.
//
// The manifest DECLARES the requested capabilities; the host grants only what is declared (and what the
// user approves) — a Chrome-style permission model. No price/entitlement field: that lives in the
// marketplace and is checked server-side. See docs/architecture/addon-contract.md §2.

/** Trust profile of the add-on (see §5 of the contract). */
export type Trust = 'first-party' | 'third-party';

/**
 * `tools`: what an add-on may do around tool calls. Declared as a SET, not a ladder, because the powers
 * are orthogonal: contributing a tool is not "more than" gating one. Folding `provide` into the
 * observe→gate ladder would hand every tool author the power to block everyone else's calls — the red
 * zone of the permission model (§5). `gate` still implies `observe`.
 *
 * - `observe`: read-only trace of every call.
 * - `gate`:    block or annotate a call before it fires.
 * - `provide`: contribute new tools to the model (see tool-spec.ts).
 */
export type ToolsMode = 'observe' | 'gate' | 'provide';

/** CLIs Reasonance can drive (one built-in recipe each, `recipes/` in the app). Gemini CLI left on 05/11/2026 (#359):
 *  Google replaced it with Antigravity CLI for personal accounts on 18/06/2026. */
export type CliId = 'claude' | 'antigravity' | 'qwen' | 'codex' | 'opencode' | 'qoder';

/** Provider families of the API-direct transport (`api_transport/providers`). */
export type ProviderId = 'anthropic' | 'openai' | 'google' | 'openai-compat';

/**
 * Declared INCOMPATIBILITY, not compatibility. Omitting this field — or a key of it — means "works
 * everywhere", so the burden sits on whoever restricts, and a portable add-on declares nothing. Our own
 * add-ons must never need this; third parties who target one CLI or one provider say so here, and the
 * marketplace shows it before install.
 */
export interface RestrictedTo {
	readonly clis?: readonly CliId[];
	readonly providers?: readonly ProviderId[];
}

/** `files`: read only, or read+write. `write` includes `read`. */
export type FilesMode = 'read' | 'write';

/** `sessions`: spawn one run, or coordinate several. `coordinate` includes `spawn`. */
export type SessionsMode = 'spawn' | 'coordinate';

/** `net`: curated web search, or an HTTP fetch to an allowlisted URL. `fetch` includes `search`. */
export type NetMode = 'search' | 'fetch';

/** UI slots an add-on may contribute to (design-system primitives only, never raw HTML). */
export type UiSlot = 'panel' | 'sidebar-entry' | 'status-item';

/** Capabilities requested by the manifest. A missing key means the capability is NOT requested. */
export interface CapabilityRequest {
	/** Inject per-session context/prompt (composable across add-ons). */
	readonly context?: boolean;
	/** Observe / gate / provide tool calls. A set: see ToolsMode. */
	readonly tools?: readonly ToolsMode[];
	/** Contribute UI surfaces in the listed slots. */
	readonly ui?: readonly UiSlot[];
	/** Read/write the project files (scoped to the root). */
	readonly files?: FilesMode;
	/** Spawn/coordinate agent runs (the most dangerous permission). */
	readonly sessions?: SessionsMode;
	/** Web access: `search` (curated) or `fetch` (allowlisted HTTP). */
	readonly net?: NetMode;
	/**
	 * Contribute CLI transport recipes (#296). Declarative only: the recipe names a binary and
	 * picks a dialect from the closed set; the HOST resolves, spawns and parses — the add-on never
	 * executes anything. See transport-spec.ts.
	 */
	readonly transport?: 'provide';
}

export interface AddonManifest {
	/** Reverse-DNS identity, unique in the marketplace (e.g. "com.reasonance.framework"). */
	readonly id: string;
	/**
	 * Short namespace for the tools this add-on contributes: `<slug>__<tool>`. A separate field because
	 * `id` is reverse-DNS and dots are illegal in a tool name on the Anthropic API. Must match
	 * ADDON_SLUG_RE, and must be short — slug + `__` + tool name has to fit in 64 characters.
	 */
	readonly slug: string;
	readonly name: string;
	/** Semver of the ADD-ON. */
	readonly version: string;
	/** Semver range of the CONTRACT it is built against (e.g. "^0.1.0"). See version.ts. */
	readonly contract: string;
	readonly capabilities: CapabilityRequest;
	readonly trust: Trust;
	/** Omit for a portable add-on (the norm). Present = this add-on does NOT work everywhere. */
	readonly restrictedTo?: RestrictedTo;
}
