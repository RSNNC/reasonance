// Test double of the Host: implements the seam in memory, so an add-on (and the contract itself) can be
// tested without the real IDE. Analogous to transport-contract's MockAdapter.
//
// It enforces permissions the way the real host will: using a capability not declared in the manifest → error.
// It adds test affordances (collect / emit / panels / spawned) that are not part of the Host interfaces.

import type {
	CapabilityRequest,
	AddonManifest,
	FilesMode,
	NetMode,
	SessionsMode,
	ToolsMode
} from './manifest';
import type {
	AgentResult,
	ContextFragment,
	ContextProvider,
	Disposable,
	FetchResponse,
	Host,
	NetFetchInit,
	PanelContribution,
	SearchResult,
	SessionInfo,
	SpawnRequest,
	ToolCall,
	ToolDecision,
	ToolGate,
	ToolHandler,
	ToolListener,
	ToolResult
} from './host';
import type { ToolSpec } from './tool-spec';
import {
	MAX_TOOLS_PER_REQUEST,
	ToolSpecError,
	namespacedToolName,
	validateToolSpec
} from './tool-spec';
import type { Trust } from './manifest';
import type { TransportRecipe } from './transport-spec';
import { TransportSpecError, validateTransportRecipe } from './transport-spec';

/** Thrown when an add-on uses a capability its manifest does not declare. */
export class CapabilityError extends Error {
	constructor(capability: string) {
		super(`capability not granted by the manifest: ${capability}`);
		this.name = 'CapabilityError';
	}
}

export interface MockHostOptions {
	/** Initial project files (path → content). */
	readonly files?: Readonly<Record<string, string>>;
	/** Responder for sessions.spawn (default: echoes the prompt, ok:true). */
	readonly respond?: (request: SpawnRequest) => AgentResult;
	/** Responder for net.search (default: no results). */
	readonly searchResults?: (query: string) => readonly SearchResult[];
	/** Responder for net.fetch (default: { status: 200, body: '' }). */
	readonly fetchResponse?: (url: string, init?: NetFetchInit) => FetchResponse;
	/** Allowlist of hostnames for net.fetch (default: any host allowed). */
	readonly allowlist?: readonly string[];
}

/** `tools` is a SET (orthogonal powers). The only implication kept is gate ⇒ observe. */
function toolsAllows(modes: readonly ToolsMode[] | undefined, need: ToolsMode): boolean {
	if (modes === undefined) return false;
	if (modes.includes(need)) return true;
	return need === 'observe' && modes.includes('gate');
}
function filesAllows(mode: FilesMode | undefined, need: FilesMode): boolean {
	if (mode === undefined) return false;
	return need === 'read' ? mode === 'read' || mode === 'write' : mode === 'write';
}
function sessionsAllows(mode: SessionsMode | undefined, need: SessionsMode): boolean {
	if (mode === undefined) return false;
	return need === 'spawn' ? mode === 'spawn' || mode === 'coordinate' : mode === 'coordinate';
}
function netAllows(mode: NetMode | undefined, need: NetMode): boolean {
	if (mode === undefined) return false;
	return need === 'search' ? mode === 'search' || mode === 'fetch' : mode === 'fetch';
}
function disposeFrom<T>(arr: T[], item: T): Disposable {
	return {
		dispose: () => {
			const i = arr.indexOf(item);
			if (i >= 0) arr.splice(i, 1);
		}
	};
}
function assertSafePath(path: string): void {
	if (path.startsWith('/') || path.split('/').includes('..')) {
		throw new Error(`path outside the project is not allowed: "${path}"`);
	}
}

export class MockContextHost {
	private readonly providers: ContextProvider[] = [];
	constructor(private readonly caps: CapabilityRequest) {}
	contribute(provider: ContextProvider): Disposable {
		if (this.caps.context !== true) throw new CapabilityError('context');
		this.providers.push(provider);
		return disposeFrom(this.providers, provider);
	}
	/** Test: collect the fragments from all providers, ordered by priority (desc). */
	async collect(session: SessionInfo): Promise<readonly ContextFragment[]> {
		const out = await Promise.all(this.providers.map((p) => p(session)));
		return [...out].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
	}
}

export class MockToolsHost {
	private readonly listeners: ToolListener[] = [];
	private readonly gates: ToolGate[] = [];
	/** Test: tools contributed via provide(), keyed by their NAMESPACED name. */
	readonly provided = new Map<string, { spec: ToolSpec; handler: ToolHandler }>();
	constructor(
		private readonly caps: CapabilityRequest,
		private readonly slug: string
	) {}
	observe(listener: ToolListener): Disposable {
		if (!toolsAllows(this.caps.tools, 'observe')) throw new CapabilityError('tools:observe');
		this.listeners.push(listener);
		return disposeFrom(this.listeners, listener);
	}
	gate(gate: ToolGate): Disposable {
		if (!toolsAllows(this.caps.tools, 'gate')) throw new CapabilityError('tools:gate');
		this.gates.push(gate);
		return disposeFrom(this.gates, gate);
	}
	provide(spec: ToolSpec, handler: ToolHandler): Disposable {
		if (!toolsAllows(this.caps.tools, 'provide')) throw new CapabilityError('tools:provide');
		validateToolSpec(spec);
		const full = namespacedToolName(this.slug, spec.name);
		// Namespacing makes cross-add-on collisions impossible; a collision left is the add-on
		// declaring the same tool twice, which is its own bug and must not be silently swallowed.
		if (this.provided.has(full)) {
			throw new ToolSpecError(`tool "${full}" is already provided by this add-on`, 'spec.name');
		}
		if (this.provided.size >= MAX_TOOLS_PER_REQUEST) {
			throw new ToolSpecError(
				`more than ${MAX_TOOLS_PER_REQUEST} tools in one request`,
				'spec.name'
			);
		}
		this.provided.set(full, { spec, handler });
		return { dispose: () => void this.provided.delete(full) };
	}
	/** Test: invoke a provided tool by its namespaced name, going through the gates like a core tool. */
	async invoke(name: string, input: unknown, session: SessionInfo): Promise<ToolResult> {
		const entry = this.provided.get(name);
		if (entry === undefined) throw new Error(`no provided tool named "${name}"`);
		const decision = await this.emit({ session: session.id, name, input, phase: 'pre' });
		if (decision.action === 'deny') return { output: decision.reason, isError: true };
		return entry.handler(input, session);
	}
	/** Test: emit a call; notify observers and aggregate the gates (first deny wins). */
	async emit(call: ToolCall): Promise<ToolDecision> {
		for (const l of this.listeners) l(call);
		if (call.phase !== 'pre') return { action: 'allow' };
		const notes: string[] = [];
		for (const g of this.gates) {
			const d = await g(call);
			if (d.action === 'deny') return d;
			if (d.action === 'annotate') notes.push(d.note);
		}
		return notes.length > 0 ? { action: 'annotate', note: notes.join('; ') } : { action: 'allow' };
	}
}

export class MockTransportHost {
	/** Test: recipes contributed via provide(), keyed by cliId. */
	readonly provided = new Map<string, TransportRecipe>();
	constructor(
		private readonly caps: CapabilityRequest,
		private readonly manifest: { readonly slug: string; readonly trust: Trust }
	) {}
	provide(recipe: TransportRecipe): Disposable {
		if (this.caps.transport !== 'provide') throw new CapabilityError('transport:provide');
		validateTransportRecipe(recipe, this.manifest);
		// cliId collisions across add-ons are impossible by construction (reserved set vs slug
		// namespace); a collision left is the add-on declaring the same CLI twice — its own bug.
		if (this.provided.has(recipe.cliId)) {
			throw new TransportSpecError(
				`cli "${recipe.cliId}" is already provided by this add-on`,
				'cliId'
			);
		}
		this.provided.set(recipe.cliId, recipe);
		return { dispose: () => void this.provided.delete(recipe.cliId) };
	}
}

export class MockUiHost {
	readonly panels: PanelContribution[] = [];
	constructor(private readonly caps: CapabilityRequest) {}
	registerPanel(panel: PanelContribution): Disposable {
		const slots = this.caps.ui ?? [];
		if (!slots.includes(panel.slot)) throw new CapabilityError(`ui:${panel.slot}`);
		this.panels.push(panel);
		return disposeFrom(this.panels, panel);
	}
}

export class MockFilesHost {
	private readonly store: Map<string, string>;
	constructor(
		private readonly caps: CapabilityRequest,
		seed: Readonly<Record<string, string>>
	) {
		this.store = new Map(Object.entries(seed));
	}
	async read(path: string): Promise<string> {
		if (!filesAllows(this.caps.files, 'read')) throw new CapabilityError('files:read');
		assertSafePath(path);
		const content = this.store.get(path);
		if (content === undefined) throw new Error(`file not found: "${path}"`);
		return content;
	}
	async list(): Promise<readonly string[]> {
		if (!filesAllows(this.caps.files, 'read')) throw new CapabilityError('files:read');
		return [...this.store.keys()];
	}
	async write(path: string, content: string): Promise<void> {
		if (!filesAllows(this.caps.files, 'write')) throw new CapabilityError('files:write');
		assertSafePath(path);
		this.store.set(path, content);
	}
}

export class MockSessionsHost {
	private readonly responder: (request: SpawnRequest) => AgentResult;
	/** Test: the requests received, in order. */
	readonly spawned: SpawnRequest[] = [];
	constructor(
		private readonly caps: CapabilityRequest,
		respond?: (request: SpawnRequest) => AgentResult
	) {
		this.responder =
			respond ??
			((r) => ({
				output: r.prompt,
				ok: true,
				...(r.label !== undefined ? { label: r.label } : {})
			}));
	}
	async spawn(request: SpawnRequest): Promise<AgentResult> {
		if (!sessionsAllows(this.caps.sessions, 'spawn')) throw new CapabilityError('sessions:spawn');
		this.spawned.push(request);
		return this.responder(request);
	}
	async coordinate(requests: readonly SpawnRequest[]): Promise<readonly AgentResult[]> {
		if (!sessionsAllows(this.caps.sessions, 'coordinate')) {
			throw new CapabilityError('sessions:coordinate');
		}
		const out: AgentResult[] = [];
		for (const r of requests) {
			this.spawned.push(r);
			out.push(this.responder(r));
		}
		return out;
	}
}

export class MockNetHost {
	private readonly searchResponder: (query: string) => readonly SearchResult[];
	private readonly fetchResponder: (url: string, init?: NetFetchInit) => FetchResponse;
	private readonly allowlist: readonly string[] | undefined;
	/** Test: queries received, in order. */
	readonly searched: string[] = [];
	/** Test: URLs fetched, in order. */
	readonly fetched: string[] = [];
	constructor(
		private readonly caps: CapabilityRequest,
		options: MockHostOptions
	) {
		this.searchResponder = options.searchResults ?? (() => []);
		this.fetchResponder = options.fetchResponse ?? (() => ({ status: 200, body: '' }));
		this.allowlist = options.allowlist;
	}
	async search(query: string): Promise<readonly SearchResult[]> {
		if (!netAllows(this.caps.net, 'search')) throw new CapabilityError('net:search');
		this.searched.push(query);
		return this.searchResponder(query);
	}
	async fetch(url: string, init?: NetFetchInit): Promise<FetchResponse> {
		if (!netAllows(this.caps.net, 'fetch')) throw new CapabilityError('net:fetch');
		if (this.allowlist !== undefined) {
			const host = new URL(url).hostname;
			if (!this.allowlist.includes(host)) throw new Error(`host not in the allowlist: "${host}"`);
		}
		this.fetched.push(url);
		return this.fetchResponder(url, init);
	}
}

/** In-memory host for tests. Built with a manifest: grants only what the manifest declares. */
export class MockHost implements Host {
	readonly context: MockContextHost;
	readonly tools: MockToolsHost;
	readonly ui: MockUiHost;
	readonly files: MockFilesHost;
	readonly sessions: MockSessionsHost;
	readonly net: MockNetHost;
	readonly transport: MockTransportHost;

	constructor(manifest: AddonManifest, options: MockHostOptions = {}) {
		const caps = manifest.capabilities;
		this.context = new MockContextHost(caps);
		this.tools = new MockToolsHost(caps, manifest.slug);
		this.ui = new MockUiHost(caps);
		this.files = new MockFilesHost(caps, options.files ?? {});
		this.sessions = new MockSessionsHost(caps, options.respond);
		this.net = new MockNetHost(caps, options);
		this.transport = new MockTransportHost(caps, { slug: manifest.slug, trust: manifest.trust });
	}
}
