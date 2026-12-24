// Transport recipes CONTRIBUTED by an add-on (capability `transport: 'provide'`) — #296.
//
// WHY A RECIPE AND NOT CODE. A CLI adapter must launch a process. If the add-on shipped the code
// that does it, the contract would be granting "execute an arbitrary binary" to marketplace
// downloads — the most dangerous permission there is. So the add-on contributes DATA: a recipe
// (binary name, detection, argv templates, delivery style) and a DIALECT chosen from the closed
// set implemented in `@reasonance/transport-contract`. The HOST resolves the binary, substitutes
// the placeholders, spawns, and parses. In v1 no third-party code ever runs in the host.
// Full analysis (the per-CLI difference inventory this schema must cover):
// docs/architecture/transport-addon-analysis.md.
//
// TYPES ARE NOT THE ENFORCEMENT (same rule as tool-spec.ts): a third-party recipe arrives from
// the marketplace already serialized. `validateTransportRecipe` runs on `unknown` and is the gate.

import { NAMESPACE_SEPARATOR, ADDON_SLUG_RE } from './tool-spec';
import type { Trust } from './manifest';
import { ToolVocabularyError, validateToolVocabulary, type ToolVocabulary } from './tool-actions';

// ─── closed sets ──────────────────────────────────────────────────────────────
// Every union below is CLOSED on purpose: a recipe picks, it never defines. Extending a set is a
// contract release, reviewed here — not an add-on's decision.

/**
 * Output dialects the host can parse, one per parser in `@reasonance/transport-contract`:
 * `stream-json.ts`, `antigravity-cli.ts`, `codex-cli.ts`, `opencode-cli.ts`. All four are live-verified
 * against real binaries except where the analysis marks [OPEN]. `gemini-cli` left with Gemini CLI (#359).
 */
export type TransportDialect =
	'claude-stream-json' | 'antigravity-cli' | 'codex-cli' | 'opencode-cli';

/**
 * How the user's turn reaches the process (agent.rs `TurnStyle`, one name per variant):
 * - `stdin-stream-json`: NDJSON turns on a long-running stdin (claude and its forks);
 * - `stdin-event-json-once`: ONE event line `{"event":"user","message":{…}}`, then stdin closes and the CLI
 *   finishes the turn and exits (agy `--input-format stream-json -p=''`, verified live on 1.5.0: plain text on
 *   stdin is «empty prompt»);
 * - `stdin-plain-once`: plain text to EOF (codex; opencode since 0.10.0: `opencode run` wraps a message argument that holds a
 *   space in quotes, and the model received `"…"`, verified on 1.17.12 and 1.19.6; from stdin the text arrives as written);
 * - `argv-once`: the prompt on argv (no first-party CLI uses it since 0.10.0).
 */
export type TurnDelivery =
	'stdin-stream-json' | 'stdin-event-json-once' | 'stdin-plain-once' | 'argv-once';

/**
 * Delivery is a property OF the dialect, not a free choice: claude-stream-json speaks NDJSON on a
 * long-running stdin, antigravity one event line then EOF, codex plain text to EOF, opencode takes the
 * prompt positionally. Letting a recipe mix them would produce a process that hangs on a silent stdin.
 */
export const DELIVERY_BY_DIALECT: Readonly<Record<TransportDialect, TurnDelivery>> = {
	'claude-stream-json': 'stdin-stream-json',
	'antigravity-cli': 'stdin-event-json-once',
	'codex-cli': 'stdin-plain-once',
	'opencode-cli': 'stdin-plain-once'
};

/**
 * `control-line` = an interrupt message on the live stdin (claude's undocumented control
 * protocol); it only exists where that stdin exists. Everything else is `kill` (the session file
 * survives, the next turn resumes — the qwen lesson, #209).
 */
export type InterruptStyle = 'control-line' | 'kill';

/**
 * A process that stays alive for the whole chat (contract 0.10.0, #421), spoken by the host in a protocol from a CLOSED set:
 * - `codex-app-server`: `codex app-server`, JSON-RPC on stdio (`initialize`, then `thread/start` or `thread/resume`, then one
 *   `turn/start` per message; «Stop» is `turn/interrupt` and the process stays). Its notifications are read by the
 *   `codex-cli` dialect, which turns them into the same events as `codex exec --json`.
 */
export type SessionServerProtocol = 'codex-app-server';

/** The dialect that reads each session-server protocol: the page must not know which of the two did the work. */
export const DIALECT_BY_SESSION_SERVER: Readonly<Record<SessionServerProtocol, TransportDialect>> =
	{
		'codex-app-server': 'codex-cli'
	};

/**
 * The autonomous mode («yolo», the owner, 08/11/2026) the host opens the thread in. The contract accepts ONLY these values:
 * no approvals, no sandbox, like `--dangerously-bypass-approvals-and-sandbox` on the `launch` side.
 */
export interface SessionServerAutonomy {
	readonly approvalPolicy: 'never';
	readonly sandbox: 'danger-full-access';
}

/**
 * One process per chat instead of one per turn (#421). `launch` stays, and it is the FALLBACK: when the process does not
 * start, does not answer `initialize`, cannot open the thread, or the CLI is older than `minVersion`, the host runs the turn
 * with `launch` as before and writes it in the log.
 */
export interface SessionServerSpec {
	readonly protocol: SessionServerProtocol;
	/** Static argv, no placeholders (`["app-server"]`). */
	readonly args: readonly string[];
	/** The first CLI version whose protocol the host speaks (the schema is generated from that binary). */
	readonly minVersion: string;
	readonly autonomy: SessionServerAutonomy;
}

/**
 * What the CLI does with a message the person writes WHILE it works (contract 0.11.0, #396). The prover of the owner's answer is
 * the CLI itself, tried live on 24/12/2026 (Claude Code 2.1.357, codex-cli 0.180.0); the host reads it from the recipe, not from a
 * `switch` on the CLI id:
 * - `next-step`: the CLI takes the message at its next request to the model, inside the same turn, after the step in progress
 *   (a tool that has started is not cut). If the turn has no other step the message starts a new turn by itself when the first one
 *   ends. While it has not been taken it can be taken back. The host needs the CLI to say what it does with every message (claude:
 *   `command_lifecycle` with the message's `uuid`), and checks it when the process starts (`system/init` capabilities): without,
 *   it holds the queue itself, as `after-turn`;
 * - `immediate`: the message goes straight into the running turn and there is nothing to wait for or to take back (codex
 *   `turn/steer`, only with the session server: with the `exec` fallback it is `after-turn`);
 * - `after-turn`: one message at a time. What is written while the CLI works is held by the host and sent when the turn ends
 *   (opencode as `run`, antigravity, qwen, qoder, the API channel). The default.
 */
export type MidTurnMode = 'next-step' | 'immediate' | 'after-turn';

/**
 * MCP injection methods the host implements (`mcp_inject.rs`). `none` = this CLI gets no MCP.
 * - `argv-mcp-config`: `--mcp-config <json>` with claude's schema (claude, qoder);
 * - `argv-dot-notation`: `-c mcp_servers.<name>.url=…` (codex);
 * - `env-opencode`: the `mcp` entry of `OPENCODE_CONFIG_CONTENT` (opencode);
 * - `argv-qwen-mcp-config` (#262): `--mcp-config <json>` with qwen's own schema (`httpUrl`), plus
 *   `QWEN_CODE_LEGACY_MCP_BLOCKING=1` so the tools are there from the first message (without it qwen discovers them in the
 *   background and the first request leaves without them, seen on 0.19.9). The flag is in qwen's code since 0.15.5,
 *   not in its docs;
 * - `project-agents-plugin` (#262): an `mcp_config.json` (`serverUrl`) in the plugin folder the host owns,
 *   `<project>/.agents/plugins/reasonance/`, the same one as `systemInstructions` (antigravity: no per-launch door).
 */
export type McpInjectMethod =
	| 'argv-mcp-config'
	| 'argv-dot-notation'
	| 'env-opencode'
	| 'argv-qwen-mcp-config'
	| 'project-agents-plugin'
	| 'none';

/**
 * How the host hands Reasonance's system instructions to the CLI (#261): where the model works and what it can use.
 * The text is written ONCE by the host (`istruzioni.rs`); a recipe only names the door its CLI has. Every door adds to
 * the CLI's own instructions and to the person's rule files, never replaces them. Verified on 06/11/2026 with a fake
 * model server that records the request:
 * - `argv-append-system-prompt`: `--append-system-prompt <text>` (claude 2.1.318, qwen 0.19.9; qoder documents it);
 * - `argv-developer-instructions`: `-c developer_instructions="<text>"`, a developer message (codex 0.166.0);
 * - `env-opencode-instructions`: a file the host keeps in its own folder, listed in `OPENCODE_CONFIG_CONTENT`'s
 *   `instructions` — merged with the person's own list (opencode 1.17.13);
 * - `project-agents-plugin`: a plugin folder the host owns, `<project>/.agents/plugins/reasonance/`, hidden from Git
 *   and removed when the turn ends (antigravity 1.5.1 loads it headless; it has no per-launch door);
 * - `none`: the CLI gets no instructions.
 */
export type SystemInstructionsMethod =
	| 'argv-append-system-prompt'
	| 'argv-developer-instructions'
	| 'env-opencode-instructions'
	| 'project-agents-plugin'
	| 'none';

/**
 * How images travel (#58). Two temp-file modes exist because the CLIs disagree: codex takes `-i <path>` on argv,
 * antigravity wants an `@./relative` reference EMBEDDED in the prompt (its stream input carries text only).
 */
export type ImageDelivery = 'inline' | 'temp-file-argv' | 'temp-file-prompt' | 'none';

/** PDF documents: today only the stream-json dialect carries them (#58). */
export type DocumentDelivery = 'inline' | 'none';

/** Who mints the session id: the host (normal) or the CLI itself (opencode, test agent.rs:808). */
export type SessionIdOwner = 'host' | 'cli';

/**
 * How the host reads the answer of the ACCESS probe (#351: «ready» means «can answer now», not «is installed»). The
 * readers are implemented ONCE in the host (`claude.rs`, `verdetto`) and chosen by name — a recipe never ships the code
 * that decides. Verified live on the six CLIs (03/11/2026):
 * - `json-flag`: stdout is JSON with a boolean `field` (claude `auth status --json` → `loggedIn`, qoder `status -o
 *   json` → `logged_in`);
 * - `exit-code`: ready when the exit code is in `readyCodes` (codex `login status` → 0; agy `models` → 0, 1 with
 *   «Please sign in to view available models.», verified on 1.5.0);
 * - `lists-lines`: ready when the command exits 0 and prints at least one line (opencode `models`);
 * - `stream-json-result`: launched in stream-json with stdin closed, an error `result` means no access and a clean
 *   exit means access (qwen, which no longer has a status command).
 */
export type AccessReader = 'json-flag' | 'exit-code' | 'lists-lines' | 'stream-json-result';

/**
 * How the host reads the CLI's own MODEL LIST (#350), never a message to a model. Readers in the host (`claude.rs`,
 * `cli_models`):
 * - `claude-initialize`: the stream-json `initialize` control request on stdin; the answer lists the account's models;
 * - `codex-models-json`: `codex debug models` (`visibility: "list"`, ordered by `priority`);
 * - `lines`: one model id per line (opencode `models`, `provider/model`);
 * - `opencode-models-verbose`: opencode `models --verbose`, each `provider/model` line followed by its JSON, whose
 *   `variants` are the model's reasoning levels (contract 0.9.0, #417).
 * Since 0.9.0 the readers also give each model's REASONING LEVELS when the CLI lists them (claude `supportedEffortLevels`,
 * codex `supported_reasoning_levels` and `default_reasoning_level`, opencode `variants`): they fill `{effort}`.
 */
export type ModelListReader =
	'claude-initialize' | 'codex-models-json' | 'lines' | 'opencode-models-verbose';

/**
 * How the host reads WHO an account is, from the CLI's own answer (#373; never from its files). Readers in the host
 * (`profili.rs`, `account_da_uscita`):
 * - `json-fields`: stdout is a JSON object and each wanted field is a dotted path into it (claude `auth status --json` →
 *   `email`, `subscriptionType`, `orgName`).
 */
export type AccountReader = 'json-fields';

/**
 * How a chat changes model while STAYING in the same conversation (#350):
 * - `control-line`: a `set_model` control request to the live process (claude, verified on 2.1.318);
 * - `restart`: a new process resuming the session with the new model flag (qwen: claude's control protocol is not
 *   guaranteed there);
 * - `per-turn`: one process per turn already carries the model flag every time (antigravity, codex, opencode).
 */
export type ModelSwitch = 'control-line' | 'restart' | 'per-turn';

/** The AI tints of the design system (`--tinta-*` in tokens.css). CLOSED: colours are tokens. */
export const TINTS = ['albicocca', 'cielo', 'lilla', 'menta'] as const;
export type Tint = (typeof TINTS)[number];

/** A piece of the «how to connect» sentence: text, or a command to type (shown in the data voice). */
export type ConnectPart = string | { readonly code: string };

/**
 * How a login method works (#200: connect an AI from the app, without a terminal). The host runs the CLI's own login
 * command and DRAWS the steps with the design system; a recipe never draws a field that asks for a code or a key.
 * Verified live on 04/11/2026 with empty homes and fake codes:
 * - `link-code`: the CLI prints a link and asks for a code pasted back on stdin (claude `auth login`, agy `acp --login`);
 * - `link-wait`: the CLI prints a link and waits by itself for the browser to finish (qodercli `login`; codex `login`,
 *   which returns to a server on this computer);
 * - `api-key`: a key from the person, either handed to a CLI command on stdin (codex `login --with-api-key`) or kept by
 *   the host in the system keychain and passed to the CLI as an environment variable at every launch;
 * - `terminal`: the CLI can only be connected in a real terminal (opencode `auth login`): the host opens the system
 *   terminal with the command and re-checks the access until it is ready (ACP calls this «terminal auth»).
 */
export type LoginKind = 'link-code' | 'link-wait' | 'api-key' | 'terminal';

/** A key for a CLI: where it goes, and the fixed choices that come with it (a provider's address and model). */
export interface LoginKey {
	/** `stdin`: written once to the CLI command `args` (the CLI stores it); `env`: kept by the host, passed at launch. */
	readonly via: 'stdin' | 'env';
	/** `env`: the variable that carries the key. */
	readonly env?: string;
	/** `env`: fixed choices the person picks from, each with its own extra variables (e.g. the base URL). */
	readonly choices?: readonly {
		readonly id: string;
		readonly label: string;
		readonly env: Readonly<Record<string, string>>;
	}[];
	/** `env`: extra launch arguments when this method is in use (e.g. `--auth-type openai`). */
	readonly launchArgs?: readonly string[];
}

/** One way to connect the CLI (like the `authMethods` a CLI declares over ACP). */
export interface LoginMethod {
	/** Stable id. */
	readonly id: string;
	/** The name of the way in, in the UI language, the same shape for every CLI (D24): «Con il tuo account Claude», «Con una chiave OpenAI». */
	readonly label: string;
	readonly kind: LoginKind;
	/** Works with the browser on ANOTHER device (Reasonance on a server, #348): pasted codes yes, a return to localhost
	 *  or a terminal on this machine no. */
	readonly remote: boolean;
	/** The login command (static argv). Required except for `api-key` via `env`. */
	readonly args?: readonly string[];
	/** `link-code`: how the CLI asks for the code (a regular expression on its output). */
	readonly codePrompt?: string;
	/** How long the CLI waits, in seconds, when it has a limit. */
	readonly timeoutSeconds?: number;
	readonly key?: LoginKey;
	/** What the person does on the other side (the login page, the terminal), in the UI language; commands as
	 *  `{ code }`. The host shows it under the step: «Scrivi `/auth` e metti una chiave…». */
	readonly hint?: readonly ConnectPart[];
	/** `link-code` and `link-wait`: why the login stopped, when the CLI says so in its own words (see `LoginFailSigns`).
	 *  Without it the host says only that it could not connect, and the CLI's words go to the log. */
	readonly failSigns?: LoginFailSigns;
}

/**
 * Why a login stopped, in the CLI's words. The causes are a CLOSED set the host knows how to word: the recipe only
 * says which lines of its CLI mean which cause, and the host owns the sentence (and the «what to do»). Regular
 * expressions, matched case-insensitively on the lines the login command wrote before it ended without success.
 * Declare a cause only after provoking it on the real CLI. Verified live on 09/12/2026 with empty homes (codex 0.174.0):
 * - `replaced`: another login of the same CLI, started on this computer, took this one's place. Codex listens on a
 *   fixed local port (1455); a second `codex login` cancels the first, which ends with «Error logging in: Login
 *   cancelled». The person's way out is to close the other sign-in and try again.
 * - `busy`: the place the login needs on this computer is held by something else, so it cannot even start. Codex falls
 *   back to its second port (1457), and with both held says «Error logging in: Port 127.0.0.1:1457 is already in use».
 */
export interface LoginFailSigns {
	readonly replaced?: readonly string[];
	readonly busy?: readonly string[];
}

/** The causes a recipe can name in `failSigns`. CLOSED: a new cause is a host change (it needs its own sentence). */
export const LOGIN_FAIL_CAUSES = ['replaced', 'busy'] as const;
export type LoginFailCause = (typeof LOGIN_FAIL_CAUSES)[number];

// ─── limits and shapes ────────────────────────────────────────────────────────

/**
 * A BARE program name: no path separators (the host resolves via PATH with the Windows shim logic
 * of #243 — a recipe must never carry a path), no leading dash (would parse as a flag), no leading
 * dot (hidden files), max 64. This is the whole anti-arbitrary-execution rule in one regex: the
 * worst a recipe can name is a binary already on the user's PATH, shown at install-consent time.
 */
export const BINARY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * Placeholders the host substitutes in argv templates. CLOSED: an unknown `{token}` is a
 * validation error, not a passthrough — templates are not a string-formatting language.
 * `prompt` exists only for `argv-once` CLIs (see cross-rules): everywhere else the prompt travels
 * on stdin, and putting it on argv would leak it to the process listing. `effort` (contract 0.9.0, #417) is the reasoning
 * level the person chose for the chat, one of the levels the CLI itself listed for the model (`modelList`); empty =
 * «Automatico», the CLI decides. There is no `systemPrompt` any more (#261):
 * the system instructions travel by the recipe's `systemInstructions` door, which also covers CLIs whose door is not
 * an argv slot (a TOML value, a config file, a plugin folder).
 */
export const RECIPE_PLACEHOLDERS = ['sessionId', 'model', 'effort', 'prompt'] as const;
export type RecipePlaceholder = (typeof RECIPE_PLACEHOLDERS)[number];

/**
 * The bare cli ids are a CLOSED HISTORICAL SET: persisted chats carry these ids forever, so they can never be renamed
 * — and no third party may claim one (impersonating a channel would inherit its chat history). Everything new is
 * namespaced `<slug>__<id>` (§7 of the analysis).
 */
export const RESERVED_CLI_IDS = [
	'claude',
	'antigravity',
	'qwen',
	'codex',
	'opencode',
	'qoder'
] as const;

/**
 * Ids of CLIs Reasonance no longer drives. Old chats still carry them (they stay readable), so no recipe — not even a
 * first-party one — may ever take one again: it would inherit those chats. `gemini`: Gemini CLI, replaced by
 * Antigravity CLI for personal Google accounts on 18/06/2026, left on 05/11/2026 (#359).
 */
export const RETIRED_CLI_IDS = ['gemini'] as const;

const CLI_ID_BARE_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const PLACEHOLDER_RE = /\{([A-Za-z]*)\}/g;

export interface TransportModelEntry {
	/** Stable id the chat persists (e.g. "opus", "default"). */
	readonly id: string;
	/** Label shown in the model menu (UI language). */
	readonly label: string;
}

/**
 * A CONDITIONAL group inside a launch template: emitted only when `when`'s value is present —
 * and not one of `skipIf` (the «`default` = Automatico = no flag» rule most CLIs apply, and
 * claude does not: the difference is per-recipe data, not host lore). Discovered reading the
 * real builders (`if let Some(m) = model.filter(...)`, agent.rs:153-360): a flat template
 * cannot say "omit the `--model` PAIR when no model is chosen", and substituting an empty
 * string would CHANGE the argv (`--model ""` is not "no flag").
 */
export interface ConditionalArgs {
	readonly when: RecipePlaceholder;
	/** Values the host must treat as ABSENT for this group (e.g. ["", "default"]). */
	readonly skipIf?: readonly string[];
	readonly args: readonly string[];
}

/** One launch-template entry: a literal argv string, or a conditional group. */
export type LaunchArg = string | ConditionalArgs;

/**
 * How the CLI PRESENTS itself (04/11/2026, the owner: «come la cli risponde e viene visualizzata in reasonance al
 * primo avvio … potrebbe cambiare ad ogni aggiornamento»). Data in the UI language; the host draws it with the design
 * system — a recipe never draws.
 */
export interface Presentation {
	/** The program's own name, on the first run and in Settings: «Claude Code», «Antigravity CLI». */
	readonly productName: string;
	/** Prefix of the model-menu entries, unambiguous across accounts: «Codex (account ChatGPT)». */
	readonly menuLabel: string;
	/** One character in the AI's round mark. */
	readonly initial: string;
	readonly tint: Tint;
	/** How it is connected, in the data voice: «abbonamento», «account ChatGPT». */
	readonly connectedVia: string;
	/** Settings sentence after «Usa la CLI `<binary>`»: what it uses once found. */
	readonly settingsLine: string;
	/** Where it is installed from (the maker's documentation), `https:` only. */
	readonly installUrl: string;
	/** «Apri un terminale, scrivi …»: the pieces after «scrivi» (#351). The login STEPS are #200. */
	readonly connect: readonly ConnectPart[];
}

export interface AccessProbe {
	/** Static argv, no placeholders. */
	readonly args: readonly string[];
	readonly reader: AccessReader;
	/** `json-flag` only: the boolean field. */
	readonly field?: string;
	/** `exit-code` only: the codes that mean «ready» (default [0]). */
	readonly readyCodes?: readonly number[];
	/** Environment variables whose presence counts as access even when the probe ignores them (`codex login status`
	 *  ignores `CODEX_API_KEY`, which `codex exec` uses). */
	readonly envKeys?: readonly string[];
	/** How the CLI says, while answering, that it has lost its access (an expired or revoked login, a missing key):
	 *  regular expressions, matched case-insensitively on its error messages, status lines and stderr — never on the
	 *  model's own text. On a match the host stops the turn (Codex otherwise retries for minutes) and offers to
	 *  connect the CLI again (#200). Verified live on 04/11/2026 with empty homes. */
	readonly lostSigns?: readonly string[];
}

/**
 * How the CLI's configuration folder is chosen (#373, contract 0.8.0): the environment variable that moves it, the
 * folder where the CLI keeps its login and its sessions. A recipe that declares it lets the person have several accounts
 * of the same AI, one folder each (`profili.rs`): the host creates the folders and passes the variable at launch, to the
 * access check, to the login and to the chat — a recipe never names a path. Declare it only after trying the real CLI
 * with two folders: the variable must move the login too, not only the settings (claude `CLAUDE_CONFIG_DIR`, codex
 * `CODEX_HOME`, both verified on 03/12/2026).
 */
export interface ProfilesSpec {
	/** The variable that points at the folder (`CLAUDE_CONFIG_DIR`). */
	readonly env: string;
}

/**
 * Who the account is, according to the CLI (#373): a command that spends nothing and opens no browser, and where the
 * answer keeps the e-mail, the plan and the organization. Absent = the CLI does not say, and the interface gives the
 * account a name of its own («Account 2»).
 */
export interface AccountProbe {
	/** Static argv, no placeholders (`["auth", "status", "--json"]`). */
	readonly args: readonly string[];
	readonly reader: AccountReader;
	/** Dotted paths into the JSON answer; each is optional. */
	readonly fields: {
		readonly email?: string;
		readonly plan?: string;
		readonly organization?: string;
	};
}

export interface ModelListProbe {
	/** Static argv, no placeholders. */
	readonly args: readonly string[];
	readonly reader: ModelListReader;
	/**
	 * What «Automatico» means for this CLI. `cli` (the default): no model flag, the CLI decides by its own version and
	 * settings. `first-listed`: the first model of the CLI's own list, passed with the model flag, so an old pinned
	 * setting or an old default does not answer in its place (the owner, 14/12/2026, RSNNC/reasonance#2).
	 */
	readonly automatic?: 'cli' | 'first-listed';
}

export interface TransportRecipe {
	/** Bare (reserved, first-party only) or `<slug>__<id>`. Persisted in chats: stable forever. */
	readonly cliId: string;
	/** Interlocutor name: model menu, Settings, and the screen-reader label (#271). Short: «Codex», «Claude». */
	readonly displayName: string;
	readonly presentation: Presentation;
	/** Bare binary name; the host resolves it via PATH (never a path — see BINARY_NAME_RE). */
	readonly binary: string;
	/** Static probe argv (typically ["--version"]) + how to read the version out of stdout. */
	readonly detect: { readonly args: readonly string[]; readonly versionRegex?: string };
	/** Oldest CLI version the recipe is known to work with. Detection already reads the version. */
	readonly minVersion?: string;
	readonly dialect: TransportDialect;
	readonly turnDelivery: TurnDelivery;
	readonly interrupt: InterruptStyle;
	/** One process for the whole chat (0.10.0, #421); `launch` is then the fallback. */
	readonly sessionServer?: SessionServerSpec;
	/** What the CLI does with a message written while it works (0.11.0, #396). Absent = `after-turn`. */
	readonly midTurn?: MidTurnMode;
	readonly mcpInject: McpInjectMethod;
	/** How Reasonance's system instructions reach this CLI (#261). */
	readonly systemInstructions: SystemInstructionsMethod;
	readonly media: { readonly images: ImageDelivery; readonly documents: DocumentDelivery };
	/** The menu's models when the CLI has not (yet) told its own list (`modelList`). */
	readonly models: readonly TransportModelEntry[];
	/** The CLI's own model list, asked without messages to a model (#350). Absent = only `models`. */
	readonly modelList?: ModelListProbe;
	readonly modelSwitch: ModelSwitch;
	readonly sessionIdOwner: SessionIdOwner;
	readonly launch: {
		readonly newSession: readonly LaunchArg[];
		readonly resume: readonly LaunchArg[];
		/** Subset of RECIPE_PLACEHOLDERS this recipe uses. Every `{token}` in argv must be here. */
		readonly placeholders: readonly RecipePlaceholder[];
	};
	/** The access probe (#351). Absent = the host cannot tell, and the CLI is never «ready». */
	readonly access?: AccessProbe;
	/**
	 * What the CLI does when the conversation fills its context window: `auto` = it summarises by itself, at
	 * `threshold` (fraction of the window). Shown to the person as «quasi piena» and what to do. Absent = unknown.
	 */
	readonly compaction?: { readonly auto: boolean; readonly threshold: number };
	/** How to connect the CLI from the app (#200): one or more methods, the first is the suggested one. */
	readonly login?: { readonly methods: readonly LoginMethod[] };
	/** How the CLI's configuration folder is chosen (#373): without it, no extra accounts of this AI. */
	readonly profiles?: ProfilesSpec;
	/** Who the account is, according to the CLI (#373). Absent = the interface names the account itself. */
	readonly account?: AccountProbe;
	/** CLI-specific host-enforced constraints (claude refuses autonomous mode as root, agent.rs:594). */
	readonly constraints?: { readonly rootWithSkipPermissions?: 'refuse' };
	/**
	 * How this CLI names its tools, in the common language of the core (#374, `tool-actions.ts`): the person reads
	 * «Scrivo index.html», not «Uso write_file». Absent = the core shows the CLI's own names.
	 */
	readonly tools?: ToolVocabulary;
}

/** Raised when a contributed transport recipe is invalid. The message names the offending path. */
export class TransportSpecError extends Error {
	constructor(
		message: string,
		/** JSON-path-ish location inside the recipe, e.g. `launch.newSession[2]`. */
		readonly path: string
	) {
		super(`${message} (at ${path})`);
		this.name = 'TransportSpecError';
	}
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function requireString(v: unknown, path: string): string {
	if (typeof v !== 'string' || v === '') {
		throw new TransportSpecError('must be a non-empty string', path);
	}
	return v;
}

function requireStringArray(v: unknown, path: string): readonly string[] {
	if (!Array.isArray(v) || v.length === 0 || !v.every((x) => typeof x === 'string')) {
		throw new TransportSpecError('must be a non-empty array of strings', path);
	}
	return v as readonly string[];
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], path: string): T {
	if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
		throw new TransportSpecError(`must be one of: ${allowed.join(', ')}`, path);
	}
	return v as T;
}

/** Every `{token}` in an argv template, including the malformed `{}` (empty token). */
function placeholdersIn(args: readonly string[], path: string): Map<string, string> {
	const found = new Map<string, string>();
	args.forEach((arg, i) => {
		for (const m of arg.matchAll(PLACEHOLDER_RE)) {
			found.set(m[1] ?? '', `${path}[${i}]`);
		}
	});
	return found;
}

/**
 * Validate a launch template (strings + conditional groups) and return every `{token}` it can
 * emit. Group rules: `when` must be a declared placeholder (and never `prompt`: the turn is
 * structural, not an optional flag); `args` are non-empty strings; `skipIf` is a string list.
 */
function validateTemplate(
	v: unknown,
	declared: ReadonlySet<string>,
	path: string
): Map<string, string> {
	if (!Array.isArray(v) || v.length === 0) {
		throw new TransportSpecError('must be a non-empty array', path);
	}
	const tokens = new Map<string, string>();
	v.forEach((entry, i) => {
		const at = `${path}[${i}]`;
		if (typeof entry === 'string') {
			for (const [t, where] of placeholdersIn([entry], path)) tokens.set(t, where);
			return;
		}
		if (!isRecord(entry)) {
			throw new TransportSpecError('must be a string or a conditional group', at);
		}
		const when = oneOf<RecipePlaceholder>(entry.when, RECIPE_PLACEHOLDERS, `${at}.when`);
		if (when === 'prompt') {
			throw new TransportSpecError(
				'the turn is structural, never an optional flag — a group cannot hinge on {prompt}',
				`${at}.when`
			);
		}
		if (!declared.has(when)) {
			throw new TransportSpecError(
				`"${when}" is not declared in launch.placeholders`,
				`${at}.when`
			);
		}
		if (entry.skipIf !== undefined) {
			if (!Array.isArray(entry.skipIf) || !entry.skipIf.every((s) => typeof s === 'string')) {
				throw new TransportSpecError('skipIf must be an array of strings', `${at}.skipIf`);
			}
		}
		const groupArgs = requireStringArray(entry.args, `${at}.args`);
		for (const [t, where] of placeholdersIn(groupArgs, `${at}.args`)) tokens.set(t, where);
	});
	for (const [token, at] of tokens) {
		if (!declared.has(token)) {
			throw new TransportSpecError(
				`"{${token}}" is not declared in launch.placeholders (closed set: ${RECIPE_PLACEHOLDERS.join(', ')})`,
				at
			);
		}
	}
	return tokens;
}

/** A static argv (no placeholders): probes run the same way every time. */
function staticArgs(v: unknown, path: string): readonly string[] {
	const args = requireStringArray(v, path);
	const tokens = placeholdersIn(args, path);
	if (tokens.size > 0) {
		const [token, at] = tokens.entries().next().value as [string, string];
		throw new TransportSpecError(`probe argv is static — no placeholders ("{${token}}")`, at);
	}
	return args;
}

const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const ENV_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

function validateAccess(v: unknown, dialect: TransportDialect): void {
	if (!isRecord(v)) throw new TransportSpecError('access must be an object', 'access');
	staticArgs(v.args, 'access.args');
	const reader = oneOf<AccessReader>(
		v.reader,
		['json-flag', 'exit-code', 'lists-lines', 'stream-json-result'],
		'access.reader'
	);
	if (reader === 'json-flag') {
		if (typeof v.field !== 'string' || !FIELD_RE.test(v.field)) {
			throw new TransportSpecError(
				`json-flag needs the boolean field, matching ${String(FIELD_RE)}`,
				'access.field'
			);
		}
	} else if (v.field !== undefined) {
		throw new TransportSpecError('field belongs to the json-flag reader only', 'access.field');
	}
	if (v.readyCodes !== undefined) {
		if (reader !== 'exit-code') {
			throw new TransportSpecError(
				'readyCodes belong to the exit-code reader only',
				'access.readyCodes'
			);
		}
		if (
			!Array.isArray(v.readyCodes) ||
			v.readyCodes.length === 0 ||
			!v.readyCodes.every((c) => Number.isInteger(c) && c >= 0 && c <= 255)
		) {
			throw new TransportSpecError(
				'readyCodes must be a non-empty list of exit codes (0-255)',
				'access.readyCodes'
			);
		}
	}
	if (reader === 'stream-json-result' && dialect !== 'claude-stream-json') {
		throw new TransportSpecError(
			'the stream-json result reader needs the stream-json dialect',
			'access.reader'
		);
	}
	if (v.lostSigns !== undefined) {
		if (!Array.isArray(v.lostSigns) || v.lostSigns.length === 0 || v.lostSigns.length > 12) {
			throw new TransportSpecError('1 to 12 regular expressions', 'access.lostSigns');
		}
		v.lostSigns.forEach((sign, i) => {
			const at = `access.lostSigns[${i}]`;
			if (typeof sign !== 'string' || sign === '' || sign.length > 200) {
				throw new TransportSpecError('a non-empty regular expression, at most 200 characters', at);
			}
			try {
				new RegExp(sign, 'i');
			} catch {
				throw new TransportSpecError('does not compile', at);
			}
		});
	}
	if (v.envKeys !== undefined) {
		if (
			!Array.isArray(v.envKeys) ||
			!v.envKeys.every((k) => typeof k === 'string' && ENV_KEY_RE.test(k))
		) {
			throw new TransportSpecError(
				`envKeys must be environment variable names matching ${String(ENV_KEY_RE)}`,
				'access.envKeys'
			);
		}
	}
}

/** Variables a recipe must never take over: they would change what the CLI runs, not where it keeps its login. */
const ENV_VIETATE = new Set([
	'PATH',
	'HOME',
	'USERPROFILE',
	'SHELL',
	'LD_PRELOAD',
	'LD_LIBRARY_PATH',
	'DYLD_INSERT_LIBRARIES',
	'DYLD_LIBRARY_PATH',
	'NODE_OPTIONS'
]);

function validateProfiles(v: unknown): void {
	if (!isRecord(v)) throw new TransportSpecError('profiles must be an object', 'profiles');
	if (typeof v.env !== 'string' || !ENV_KEY_RE.test(v.env)) {
		throw new TransportSpecError(
			`env must be a variable name matching ${String(ENV_KEY_RE)}`,
			'profiles.env'
		);
	}
	if (ENV_VIETATE.has(v.env)) {
		throw new TransportSpecError(
			`"${v.env}" moves more than the configuration folder: not allowed`,
			'profiles.env'
		);
	}
	for (const k of Object.keys(v)) {
		if (k !== 'env') throw new TransportSpecError(`unknown field "${k}"`, `profiles.${k}`);
	}
}

const FIELD_PATH_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}(\.[A-Za-z_][A-Za-z0-9_]{0,63}){0,3}$/;

function validateAccount(v: unknown, hasProfiles: boolean): void {
	if (!isRecord(v)) throw new TransportSpecError('account must be an object', 'account');
	staticArgs(v.args, 'account.args');
	oneOf<AccountReader>(v.reader, ['json-fields'], 'account.reader');
	if (!isRecord(v.fields))
		throw new TransportSpecError('fields must be an object', 'account.fields');
	let any = false;
	for (const [k, path] of Object.entries(v.fields)) {
		if (k !== 'email' && k !== 'plan' && k !== 'organization') {
			throw new TransportSpecError(
				'fields: email, plan and organization only',
				`account.fields.${k}`
			);
		}
		if (typeof path !== 'string' || !FIELD_PATH_RE.test(path)) {
			throw new TransportSpecError(
				`a dotted path matching ${String(FIELD_PATH_RE)}`,
				`account.fields.${k}`
			);
		}
		any = true;
	}
	if (!any) throw new TransportSpecError('at least one field to read', 'account.fields');
	if (!hasProfiles) {
		throw new TransportSpecError(
			'saying who the account is only makes sense for a CLI with several accounts: declare profiles',
			'account'
		);
	}
}

function validateLogin(v: unknown): void {
	if (!isRecord(v) || !Array.isArray(v.methods) || v.methods.length === 0) {
		throw new TransportSpecError('login needs a non-empty methods array', 'login');
	}
	const ids = new Set<string>();
	v.methods.forEach((m, i) => {
		const at = `login.methods[${i}]`;
		if (!isRecord(m)) throw new TransportSpecError('must be an object', at);
		const id = requireString(m.id, `${at}.id`);
		if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) {
			throw new TransportSpecError('id: lowercase letters, digits and dashes', `${at}.id`);
		}
		if (ids.has(id)) throw new TransportSpecError(`duplicate method id "${id}"`, `${at}.id`);
		ids.add(id);
		const label = requireString(m.label, `${at}.label`);
		if (label.length > 80 || /[\n\r]/.test(label)) {
			throw new TransportSpecError('one line, at most 80 characters', `${at}.label`);
		}
		const kind = oneOf<LoginKind>(
			m.kind,
			['link-code', 'link-wait', 'api-key', 'terminal'],
			`${at}.kind`
		);
		if (typeof m.remote !== 'boolean')
			throw new TransportSpecError('must be a boolean', `${at}.remote`);
		if (kind === 'terminal' && m.remote) {
			throw new TransportSpecError(
				'a terminal on this machine cannot work from another device',
				`${at}.remote`
			);
		}
		const keyViaEnv = kind === 'api-key' && isRecord(m.key) && m.key.via === 'env';
		if (kind === 'terminal') {
			// in a terminal the CLI may also be opened bare (`qwen`, then its own `/auth`)
			if (!Array.isArray(m.args) || !m.args.every((a) => typeof a === 'string' && a !== '')) {
				throw new TransportSpecError(
					'must be an array of non-empty strings (empty = the CLI alone)',
					`${at}.args`
				);
			}
			if (placeholdersIn(m.args as string[], `${at}.args`).size > 0) {
				throw new TransportSpecError('probe argv is static — no placeholders', `${at}.args`);
			}
		} else if (m.args !== undefined || !keyViaEnv) staticArgs(m.args, `${at}.args`);
		if (kind === 'link-code') {
			const prompt = requireString(m.codePrompt, `${at}.codePrompt`);
			try {
				new RegExp(prompt);
			} catch {
				throw new TransportSpecError('codePrompt does not compile', `${at}.codePrompt`);
			}
		} else if (m.codePrompt !== undefined) {
			throw new TransportSpecError('codePrompt belongs to link-code only', `${at}.codePrompt`);
		}
		if (m.timeoutSeconds !== undefined) {
			const t = m.timeoutSeconds;
			if (typeof t !== 'number' || !Number.isInteger(t) || t < 5 || t > 3600) {
				throw new TransportSpecError('whole seconds, 5 to 3600', `${at}.timeoutSeconds`);
			}
		}
		if (kind === 'api-key') validateLoginKey(m.key, `${at}.key`);
		else if (m.key !== undefined)
			throw new TransportSpecError('key belongs to api-key only', `${at}.key`);
		if (m.hint !== undefined) validateParts(m.hint, `${at}.hint`);
		if (m.failSigns !== undefined) {
			if (kind !== 'link-code' && kind !== 'link-wait') {
				throw new TransportSpecError(
					'failSigns belongs to link-code and link-wait only: the host reads the login output there',
					`${at}.failSigns`
				);
			}
			validateFailSigns(m.failSigns, `${at}.failSigns`);
		}
	});
}

function validateFailSigns(v: unknown, at: string): void {
	if (!isRecord(v)) throw new TransportSpecError('must be an object', at);
	const causes = Object.keys(v);
	if (causes.length === 0) throw new TransportSpecError('name at least one cause', at);
	for (const cause of causes) {
		if (!(LOGIN_FAIL_CAUSES as readonly string[]).includes(cause)) {
			throw new TransportSpecError(
				`unknown cause; the closed set is ${LOGIN_FAIL_CAUSES.join(', ')}`,
				`${at}.${cause}`
			);
		}
		const signs = v[cause];
		if (!Array.isArray(signs) || signs.length === 0 || signs.length > 6) {
			throw new TransportSpecError('1 to 6 regular expressions', `${at}.${cause}`);
		}
		signs.forEach((sign, i) => {
			const where = `${at}.${cause}[${i}]`;
			if (typeof sign !== 'string' || sign === '' || sign.length > 200) {
				throw new TransportSpecError(
					'a non-empty regular expression, at most 200 characters',
					where
				);
			}
			try {
				new RegExp(sign, 'i');
			} catch {
				throw new TransportSpecError('does not compile', where);
			}
		});
	}
}

function validateLoginKey(k: unknown, at: string): void {
	if (!isRecord(k)) throw new TransportSpecError('api-key needs key', at);
	const via = oneOf<'stdin' | 'env'>(k.via, ['stdin', 'env'], `${at}.via`);
	if (via === 'stdin') {
		if (k.env !== undefined || k.choices !== undefined || k.launchArgs !== undefined) {
			throw new TransportSpecError(
				'a key on stdin is stored by the CLI: no env, choices or launchArgs',
				at
			);
		}
		return;
	}
	if (typeof k.env !== 'string' || !ENV_KEY_RE.test(k.env)) {
		throw new TransportSpecError(
			`env must be a variable name matching ${String(ENV_KEY_RE)}`,
			`${at}.env`
		);
	}
	if (k.choices !== undefined) {
		if (!Array.isArray(k.choices) || k.choices.length === 0) {
			throw new TransportSpecError('choices must be a non-empty array', `${at}.choices`);
		}
		k.choices.forEach((c, i) => {
			const cat = `${at}.choices[${i}]`;
			if (!isRecord(c) || !isRecord(c.env))
				throw new TransportSpecError('needs id, label and env', cat);
			requireString(c.id, `${cat}.id`);
			requireString(c.label, `${cat}.label`);
			for (const [name, value] of Object.entries(c.env)) {
				if (!ENV_KEY_RE.test(name) || typeof value !== 'string' || /[\n\r]/.test(value)) {
					throw new TransportSpecError(
						'variables: valid names, one-line string values',
						`${cat}.env`
					);
				}
				if (name === k.env) {
					throw new TransportSpecError('a choice cannot set the key itself', `${cat}.env`);
				}
			}
		});
	}
	if (k.launchArgs !== undefined) staticArgs(k.launchArgs, `${at}.launchArgs`);
}

function validatePresentation(v: unknown): void {
	if (!isRecord(v)) throw new TransportSpecError('presentation is required', 'presentation');
	for (const k of ['productName', 'menuLabel', 'connectedVia', 'settingsLine'] as const) {
		const text = requireString(v[k], `presentation.${k}`);
		if (text.length > 240 || /[\n\r]/.test(text)) {
			throw new TransportSpecError('must be one line, at most 240 characters', `presentation.${k}`);
		}
	}
	const initial = requireString(v.initial, 'presentation.initial');
	if ([...initial].length !== 1) {
		throw new TransportSpecError('must be exactly one character', 'presentation.initial');
	}
	oneOf<Tint>(v.tint, TINTS, 'presentation.tint');
	const url = requireString(v.installUrl, 'presentation.installUrl');
	let protocol = '';
	try {
		protocol = new URL(url).protocol;
	} catch {
		// handled below
	}
	if (protocol !== 'https:') {
		throw new TransportSpecError('must be an https: address', 'presentation.installUrl');
	}
	validateParts(v.connect, 'presentation.connect');
}

/** A sentence in pieces: non-empty text, or `{ code }` with a one-line command. */
function validateParts(parts: unknown, at: string): void {
	if (!Array.isArray(parts) || parts.length === 0) {
		throw new TransportSpecError('must be a non-empty array', at);
	}
	parts.forEach((part, i) => {
		const here = `${at}[${i}]`;
		if (typeof part === 'string') {
			if (part === '') throw new TransportSpecError('must not be empty', here);
			return;
		}
		if (
			!isRecord(part) ||
			typeof part.code !== 'string' ||
			part.code === '' ||
			/[\n\r]/.test(part.code)
		) {
			throw new TransportSpecError('must be text, or { code } with a one-line command', here);
		}
	});
}

/**
 * Validate a transport recipe contributed by an add-on. Runs on `unknown` on purpose — this is the
 * real boundary. Needs the manifest's `slug` and `trust` because the cliId rules depend on both.
 * Throws TransportSpecError on the first problem.
 */
export function validateTransportRecipe(
	spec: unknown,
	manifest: { readonly slug: string; readonly trust: Trust }
): asserts spec is TransportRecipe {
	if (!ADDON_SLUG_RE.test(manifest.slug)) {
		throw new TransportSpecError(
			`add-on slug must match ${String(ADDON_SLUG_RE)}`,
			'manifest.slug'
		);
	}
	if (!isRecord(spec)) throw new TransportSpecError('a transport recipe must be an object', 'spec');

	// cliId: reserved bare ids are first-party only; everything else is `<slug>__<id>`.
	const cliId = requireString(spec.cliId, 'cliId');
	if ((RETIRED_CLI_IDS as readonly string[]).includes(cliId)) {
		throw new TransportSpecError(
			`"${cliId}" is retired — old chats still carry it, so no recipe may take it again`,
			'cliId'
		);
	}
	if ((RESERVED_CLI_IDS as readonly string[]).includes(cliId)) {
		if (manifest.trust !== 'first-party') {
			throw new TransportSpecError(
				`"${cliId}" is a reserved first-party cli id — a third-party recipe must use "${manifest.slug}${NAMESPACE_SEPARATOR}<id>"`,
				'cliId'
			);
		}
	} else {
		const prefix = `${manifest.slug}${NAMESPACE_SEPARATOR}`;
		const bare = cliId.startsWith(prefix) ? cliId.slice(prefix.length) : null;
		if (bare === null || !CLI_ID_BARE_RE.test(bare)) {
			throw new TransportSpecError(
				`cliId must be "${prefix}<id>" with <id> matching ${String(CLI_ID_BARE_RE)} (bare ids are a closed historical set)`,
				'cliId'
			);
		}
	}

	requireString(spec.displayName, 'displayName');
	validatePresentation(spec.presentation);

	const binary = requireString(spec.binary, 'binary');
	if (!BINARY_NAME_RE.test(binary) || binary.includes('/') || binary.includes('\\')) {
		throw new TransportSpecError(
			`binary must be a bare program name matching ${String(BINARY_NAME_RE)} — never a path (the host resolves via PATH, #243)`,
			'binary'
		);
	}

	if (!isRecord(spec.detect)) throw new TransportSpecError('detect is required', 'detect');
	const detectArgs = requireStringArray(spec.detect.args, 'detect.args');
	const detectPlaceholders = placeholdersIn(detectArgs, 'detect.args');
	if (detectPlaceholders.size > 0) {
		const [token, at] = detectPlaceholders.entries().next().value as [string, string];
		throw new TransportSpecError(`detection argv is static — no placeholders ("{${token}}")`, at);
	}
	if (spec.detect.versionRegex !== undefined) {
		const re = requireString(spec.detect.versionRegex, 'detect.versionRegex');
		try {
			new RegExp(re);
		} catch {
			throw new TransportSpecError('versionRegex does not compile', 'detect.versionRegex');
		}
	}

	if (spec.minVersion !== undefined) {
		const v = requireString(spec.minVersion, 'minVersion');
		if (!/^\d+\.\d+\.\d+$/.test(v)) {
			throw new TransportSpecError('minVersion must be a full semver triple', 'minVersion');
		}
	}

	const dialect = oneOf<TransportDialect>(
		spec.dialect,
		['claude-stream-json', 'antigravity-cli', 'codex-cli', 'opencode-cli'],
		'dialect'
	);
	const turnDelivery = oneOf<TurnDelivery>(
		spec.turnDelivery,
		['stdin-stream-json', 'stdin-event-json-once', 'stdin-plain-once', 'argv-once'],
		'turnDelivery'
	);
	if (DELIVERY_BY_DIALECT[dialect] !== turnDelivery) {
		throw new TransportSpecError(
			`dialect "${dialect}" requires turnDelivery "${DELIVERY_BY_DIALECT[dialect]}" — delivery is a property of the dialect, not a choice`,
			'turnDelivery'
		);
	}

	const interrupt = oneOf<InterruptStyle>(spec.interrupt, ['control-line', 'kill'], 'interrupt');
	if (interrupt === 'control-line' && turnDelivery !== 'stdin-stream-json') {
		throw new TransportSpecError(
			'control-line interrupt rides the live stream-json stdin — without it, use "kill"',
			'interrupt'
		);
	}

	oneOf<McpInjectMethod>(
		spec.mcpInject,
		[
			'argv-mcp-config',
			'argv-dot-notation',
			'env-opencode',
			'argv-qwen-mcp-config',
			'project-agents-plugin',
			'none'
		],
		'mcpInject'
	);
	oneOf<SystemInstructionsMethod>(
		spec.systemInstructions,
		[
			'argv-append-system-prompt',
			'argv-developer-instructions',
			'env-opencode-instructions',
			'project-agents-plugin',
			'none'
		],
		'systemInstructions'
	);

	if (!isRecord(spec.media)) throw new TransportSpecError('media is required', 'media');
	oneOf<ImageDelivery>(
		spec.media.images,
		['inline', 'temp-file-argv', 'temp-file-prompt', 'none'],
		'media.images'
	);
	const documents = oneOf<DocumentDelivery>(
		spec.media.documents,
		['inline', 'none'],
		'media.documents'
	);
	if (documents === 'inline' && turnDelivery !== 'stdin-stream-json') {
		throw new TransportSpecError(
			'inline documents exist only on the stream-json stdin (#58)',
			'media.documents'
		);
	}

	if (!Array.isArray(spec.models) || spec.models.length === 0) {
		throw new TransportSpecError(
			'models must be a non-empty array (the menu needs at least one entry)',
			'models'
		);
	}
	spec.models.forEach((entry, i) => {
		if (!isRecord(entry)) throw new TransportSpecError('must be an object', `models[${i}]`);
		requireString(entry.id, `models[${i}].id`);
		requireString(entry.label, `models[${i}].label`);
	});

	const sessionIdOwner = oneOf<SessionIdOwner>(
		spec.sessionIdOwner,
		['host', 'cli'],
		'sessionIdOwner'
	);

	if (!isRecord(spec.launch)) throw new TransportSpecError('launch is required', 'launch');
	if (!Array.isArray(spec.launch.placeholders)) {
		throw new TransportSpecError('launch.placeholders must be an array', 'launch.placeholders');
	}
	const declared = new Set<string>();
	spec.launch.placeholders.forEach((p, i) => {
		oneOf<RecipePlaceholder>(p, RECIPE_PLACEHOLDERS, `launch.placeholders[${i}]`);
		declared.add(p as string);
	});

	// `{prompt}` on argv leaks the user's text to the process listing: it exists ONLY where the
	// dialect has no stdin to carry it (argv-once), and there it is REQUIRED (or no turn arrives).
	const newSessionTokens = validateTemplate(spec.launch.newSession, declared, 'launch.newSession');
	const resumeTokens = validateTemplate(spec.launch.resume, declared, 'launch.resume');
	const usesPrompt = newSessionTokens.has('prompt') || resumeTokens.has('prompt');
	if (turnDelivery === 'argv-once') {
		if (!newSessionTokens.has('prompt') || !resumeTokens.has('prompt')) {
			throw new TransportSpecError(
				'argv-once delivery requires "{prompt}" in BOTH launch templates — there is no stdin to carry the turn',
				'launch'
			);
		}
	} else if (usesPrompt) {
		throw new TransportSpecError(
			'"{prompt}" is forbidden outside argv-once: the prompt travels on stdin, argv leaks it to the process listing',
			'launch'
		);
	}

	// When the CLI mints the session id (opencode), passing ours at start would be ignored at best.
	if (sessionIdOwner === 'cli' && newSessionTokens.has('sessionId')) {
		throw new TransportSpecError(
			'sessionIdOwner "cli" forbids "{sessionId}" in newSession — the CLI assigns the id (agent.rs:808)',
			'launch.newSession'
		);
	}

	// The model: how it changes in a live chat (#350), and the CLI's own list.
	const modelSwitch = oneOf<ModelSwitch>(
		spec.modelSwitch,
		['control-line', 'restart', 'per-turn'],
		'modelSwitch'
	);
	if (modelSwitch === 'per-turn' && turnDelivery === 'stdin-stream-json') {
		throw new TransportSpecError(
			'a long-running stream-json process does not start again every turn — use "control-line" or "restart"',
			'modelSwitch'
		);
	}
	if (modelSwitch !== 'per-turn' && turnDelivery !== 'stdin-stream-json') {
		throw new TransportSpecError(
			'one process per turn already carries the model flag every time — use "per-turn"',
			'modelSwitch'
		);
	}
	if (spec.modelList !== undefined) {
		if (!isRecord(spec.modelList)) {
			throw new TransportSpecError('modelList must be an object', 'modelList');
		}
		staticArgs(spec.modelList.args, 'modelList.args');
		const reader = oneOf<ModelListReader>(
			spec.modelList.reader,
			['claude-initialize', 'codex-models-json', 'lines', 'opencode-models-verbose'],
			'modelList.reader'
		);
		if (spec.modelList.automatic !== undefined)
			oneOf(spec.modelList.automatic, ['cli', 'first-listed'], 'modelList.automatic');
		if (reader === 'claude-initialize' && dialect !== 'claude-stream-json') {
			throw new TransportSpecError(
				'the initialize request exists only in the claude stream-json protocol',
				'modelList.reader'
			);
		}
	}
	// A model that can be chosen must reach the CLI: the launch needs its {model} slot.
	if ((spec.models.length > 1 || spec.modelList !== undefined) && !declared.has('model')) {
		throw new TransportSpecError(
			'a recipe with models to choose needs "model" in launch.placeholders',
			'launch.placeholders'
		);
	}

	if (spec.access !== undefined) validateAccess(spec.access, dialect);

	if (spec.sessionServer !== undefined) {
		const s = spec.sessionServer;
		if (!isRecord(s))
			throw new TransportSpecError('sessionServer must be an object', 'sessionServer');
		const protocol = oneOf<SessionServerProtocol>(
			s.protocol,
			['codex-app-server'],
			'sessionServer.protocol'
		);
		if (DIALECT_BY_SESSION_SERVER[protocol] !== dialect) {
			throw new TransportSpecError(
				`protocol "${protocol}" is read by the "${DIALECT_BY_SESSION_SERVER[protocol]}" dialect — the fallback and the session server must speak to the same reader`,
				'sessionServer.protocol'
			);
		}
		const args = staticArgs(s.args, 'sessionServer.args');
		if (args.length === 0) {
			throw new TransportSpecError('sessionServer.args must not be empty', 'sessionServer.args');
		}
		const v = requireString(s.minVersion, 'sessionServer.minVersion');
		if (!/^\d+\.\d+\.\d+$/.test(v)) {
			throw new TransportSpecError(
				'minVersion must be a full semver triple',
				'sessionServer.minVersion'
			);
		}
		if (!isRecord(s.autonomy)) {
			throw new TransportSpecError('sessionServer.autonomy is required', 'sessionServer.autonomy');
		}
		// autonomous mode only: a recipe cannot open the thread asking for approvals the person never sees, or in a sandbox
		oneOf(s.autonomy.approvalPolicy, ['never'], 'sessionServer.autonomy.approvalPolicy');
		oneOf(s.autonomy.sandbox, ['danger-full-access'], 'sessionServer.autonomy.sandbox');
	}

	// A message written while the CLI works (0.11.0, #396): what the CLI can do is a property of how it is run, not a free choice
	if (spec.midTurn !== undefined) {
		const mode = oneOf<MidTurnMode>(
			spec.midTurn,
			['next-step', 'immediate', 'after-turn'],
			'midTurn'
		);
		if (
			mode === 'next-step' &&
			!(
				dialect === 'claude-stream-json' &&
				turnDelivery === 'stdin-stream-json' &&
				interrupt === 'control-line'
			)
		) {
			throw new TransportSpecError(
				'"next-step" needs the live stream-json stdin and its control lines (claude) — a CLI without them takes one message at a time',
				'midTurn'
			);
		}
		if (mode === 'immediate' && spec.sessionServer === undefined) {
			throw new TransportSpecError(
				'"immediate" needs a session server: a message goes into the running turn only through the process that stays (codex app-server)',
				'midTurn'
			);
		}
	}

	if (spec.login !== undefined) validateLogin(spec.login);

	if (spec.profiles !== undefined) validateProfiles(spec.profiles);
	if (spec.account !== undefined) validateAccount(spec.account, spec.profiles !== undefined);

	if (spec.compaction !== undefined) {
		const c = spec.compaction;
		if (!isRecord(c) || typeof c.auto !== 'boolean') {
			throw new TransportSpecError('compaction needs auto (boolean) and threshold', 'compaction');
		}
		if (typeof c.threshold !== 'number' || !(c.threshold > 0 && c.threshold <= 1)) {
			throw new TransportSpecError(
				'threshold is a fraction of the window, in (0, 1]',
				'compaction.threshold'
			);
		}
	}

	if (spec.constraints !== undefined) {
		if (!isRecord(spec.constraints)) {
			throw new TransportSpecError('constraints must be an object', 'constraints');
		}
		if (spec.constraints.rootWithSkipPermissions !== undefined) {
			oneOf(
				spec.constraints.rootWithSkipPermissions,
				['refuse'],
				'constraints.rootWithSkipPermissions'
			);
		}
	}

	if (spec.tools !== undefined) {
		try {
			validateToolVocabulary(spec.tools, 'tools');
		} catch (e) {
			if (e instanceof ToolVocabularyError) throw new TransportSpecError(e.reason, e.path);
			throw e;
		}
	}
}
