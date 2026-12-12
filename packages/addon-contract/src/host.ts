// The Host is the seam: what the IDE exposes to an ACTIVATED add-on. An add-on receives a Host that
// carries ONLY the capabilities granted by its manifest; using a capability that wasn't granted is an error.
//
// This file defines the SHAPES. The real implementation lives in the IDE (wired onto the existing seams:
// agent_tools.rs::dispatch ≙ tools, the run_turn step boundary ≙ tools/post, the agentic loop ≙ sessions);
// the test double lives in mock-host.ts. See docs/architecture/addon-contract.md §1.

import type { UiSlot } from './manifest';
import type { ToolSpec } from './tool-spec';
import type { TransportRecipe } from './transport-spec';

/** Handle to cancel a registration (listener, gate, panel, context provider). */
export interface Disposable {
	dispose(): void;
}

/** Minimal session info passed to providers. */
export interface SessionInfo {
	readonly id: string;
	readonly projectPath?: string;
}

// ─── context ──────────────────────────────────────────────────────────────────
export interface ContextFragment {
	readonly text: string;
	/** Orders fragments when several add-ons contribute (higher = closer to the model). */
	readonly priority?: number;
}
export type ContextProvider = (session: SessionInfo) => ContextFragment | Promise<ContextFragment>;
export interface ContextHost {
	/** Register a per-session context contribution. Composable across add-ons. */
	contribute(provider: ContextProvider): Disposable;
}

// ─── tools ────────────────────────────────────────────────────────────────────
export interface ToolCall {
	readonly session: string;
	readonly name: string;
	readonly input: unknown;
	/** `pre` = before execution (gateable); `post` = after (observe only). */
	readonly phase: 'pre' | 'post';
}
export type ToolDecision =
	| { readonly action: 'allow' }
	| { readonly action: 'deny'; readonly reason: string }
	| { readonly action: 'annotate'; readonly note: string };
export type ToolListener = (call: ToolCall) => void;
export type ToolGate = (call: ToolCall) => ToolDecision | Promise<ToolDecision>;
/** Runs a contributed tool. `input` has been validated against the spec's schema by the host. */
export type ToolHandler = (
	input: unknown,
	session: SessionInfo
) => Promise<ToolResult> | ToolResult;

export interface ToolResult {
	/** What goes back to the model as the tool result. */
	readonly output: string;
	/** True if the tool failed; the host tells the model so instead of passing the failure off as data. */
	readonly isError?: boolean;
}

export interface ToolsHost {
	/** Observe every tool call (read-only). Permission: tools includes `observe`. */
	observe(listener: ToolListener): Disposable;
	/** Intercept a `pre` call and allow/deny/annotate it. Permission: tools includes `gate`. */
	gate(gate: ToolGate): Disposable;
	/**
	 * Contribute a tool to the model. Permission: tools includes `provide`.
	 *
	 * The host validates the spec (`validateToolSpec`), namespaces the name as `<slug>__<name>` and
	 * exposes it on EVERY transport the add-on is not restricted from — translating the schema per
	 * provider, since no single definition is accepted by all of them unchanged.
	 *
	 * A contributed tool is NOT privileged: it goes through the same gates as a core tool. VS Code shows
	 * a confirmation for every extension tool and then added an auto-approve setting that bypasses it —
	 * which is now an open bug there. We do not build that bypass.
	 *
	 * Throws if the tool cannot be delivered on an active transport: silence would mean the user's agent
	 * quietly lacks a tool the add-on promised (the failure shape of #262).
	 */
	provide(spec: ToolSpec, handler: ToolHandler): Disposable;
}

// ─── ui ───────────────────────────────────────────────────────────────────────
/**
 * A view node built from design-system primitives. Opaque in v0.1: the exact shape is set by
 * @reasonance/design-system (TODO v0.2). Never raw HTML — accessibility constraint.
 */
export type DesignSystemNode = unknown;
export interface PanelContribution {
	readonly slot: UiSlot;
	readonly title: string;
	readonly view: DesignSystemNode;
}
export interface UiHost {
	/** Contribute a panel in a declared slot. Permission: ui includes the slot. */
	registerPanel(panel: PanelContribution): Disposable;
}

// ─── files ────────────────────────────────────────────────────────────────────
export interface FilesHost {
	/** Read a project file (path relative to the root, no traversal). Permission: files >= read. */
	read(path: string): Promise<string>;
	/** List the project files. Permission: files >= read. */
	list(): Promise<readonly string[]>;
	/** Write a project file. Permission: files = write. */
	write(path: string, content: string): Promise<void>;
}

// ─── sessions ─────────────────────────────────────────────────────────────────
export interface SpawnRequest {
	readonly prompt: string;
	readonly context?: string;
	readonly label?: string;
}
export interface AgentResult {
	readonly label?: string;
	readonly output: string;
	readonly ok: boolean;
}
export interface SessionsHost {
	/** Start an agent run and collect its result. Permission: sessions >= spawn. */
	spawn(request: SpawnRequest): Promise<AgentResult>;
	/** Start and coordinate several runs (fan-out / fan-in). Permission: sessions = coordinate. */
	coordinate(requests: readonly SpawnRequest[]): Promise<readonly AgentResult[]>;
}

// ─── net ────────────────────────────────────────────────────────────────────
export interface SearchResult {
	readonly title: string;
	readonly url: string;
	readonly snippet: string;
}
export interface NetFetchInit {
	readonly method?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly body?: string;
}
export interface FetchResponse {
	readonly status: number;
	readonly body: string;
}
export interface NetHost {
	/** Curated web search: the host runs the query and returns results. Permission: net >= search. */
	search(query: string): Promise<readonly SearchResult[]>;
	/** HTTP request to an allowlisted URL. Permission: net = fetch. */
	fetch(url: string, init?: NetFetchInit): Promise<FetchResponse>;
}

// ─── transport (#296) ───────────────────────────────────────────────────────
export interface TransportHost {
	/**
	 * Contribute a CLI transport recipe. Declarative on purpose: the recipe names a binary and
	 * picks a dialect from the contract's closed set; the HOST resolves via PATH, spawns and
	 * parses — the add-on never executes anything. Permission: transport = provide.
	 */
	provide(recipe: TransportRecipe): Disposable;
}

// ─── the full Host + the add-on contract ──────────────────────────────────────
export interface Host {
	readonly context: ContextHost;
	readonly tools: ToolsHost;
	readonly ui: UiHost;
	readonly files: FilesHost;
	readonly sessions: SessionsHost;
	readonly net: NetHost;
	readonly transport: TransportHost;
}

/** What an add-on must implement. */
export interface Addon {
	/** Activation (global enable). Receives the Host with ONLY the capabilities granted by the manifest. */
	activate(host: Host): void | Promise<void>;
	/** Deactivation (disable/uninstall). Releases resources. */
	deactivate?(): void | Promise<void>;
}
