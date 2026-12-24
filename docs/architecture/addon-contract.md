# Reasonance Add-on Contract — draft v0.3 (TO RED-TEAM)

> Written **2026-07-17**. Draft of **step 1** of the add-on plan: _design the contract on paper before
> writing code_. **Verify every line before believing it** — this file is material to refute, not
> settled decisions. Non-obvious choices are marked **[DECISION]**.
>
> **Order agreed with the user (2026-07-17):**
>
> 1. **design** the contract (on paper) — _this file_;
> 2. **validate** it with ONE first-party add-on (`reasonance-framework`, in its own repo, depending on
>    this package — the VS Code built-in-extension pattern) → fix it where reality bites;
> 3. **freeze + version + open to third parties** — only then is the public add-on _system_ born
>    (loader, install, sandbox, signing, review, marketplace).
>
> The contract is **the surface**, not the framework's internal behavior: what `reasonance-framework`
> does can stay deliberately vague — the integration verbs below are stable regardless of what the
> add-on does on top of them.
>
> **Naming:** «perk» is deprecated → **«add-on»** everywhere. Under this model **everything is an
> add-on** (framework, deploy, orchestra, docs, third parties), free **or** paid; free/paid is a
> marketplace attribute, not a different category. (`CLAUDE.md`'s naming law was corrected accordingly.)
>
> **Language:** the whole package + this contract are **English** — it is model-facing and consumed by
> international third-party developers.
>
> **Upd. 2026-07-17:** +5th verb `sessions`; +6th verb `net` (web research); real first-party add-ons
> (§1.6); entitlement-agnostic manifest; composable `context`; translated to English.
>
> **Upd. 2026-07-18:** UI uses the global design tokens (no override) + **WCAG 2.2 AA 100% bar (AAA
> where achievable) for every add-on**; per-chat application is each add-on's own choice.
>
> **Upd. 2026-07-18 — contract 0.2.0 (breaking):** third mode `tools:provide`, so an add-on can
> **contribute tools**; `tools` becomes a **set** (the powers are orthogonal); new `slug` (tool
> namespace) and `restrictedTo` (declared incompatibility — portable is the default) in the manifest;
> `PortableSchema` + `validateToolSpec` pin the dialect that all supported providers accept unchanged.
> `^0.1.0` add-ons are rejected by design (§3: 0.x breaks at every minor).
>
> **Upd. 2026-07-19 — contract 0.3.0 (breaking):** 7th verb **`transport: 'provide'`** (#296) — CLI
> support becomes add-ons contributing a **declarative recipe** (closed dialect set, closed
> placeholder set, bare binary name, reserved bare cliIds for the historical six). Schema +
> validation in `transport-spec.ts`; analysis in `transport-addon-analysis.md` (§1.7). Reading the
> REAL builders then forced two schema additions the first draft could not express: **conditional
> groups** (`{when, skipIf, args}` — "no model chosen = no `--model` pair", with the «default =
> Automatico» filter as per-recipe data) and the **split temp-file image modes** (codex `-i <path>`
> on argv vs gemini's — today antigravity's — `@./relative` embedded in the prompt). The six recipes in the test suite are
> byte-faithful to `agent.rs` — they are the same recipes F1 installs as built-ins.
>
> **Upd. 2026-11-04 — contract 0.4.0 (breaking):** the recipe now carries **everything that changes when the vendor
> updates the CLI** (decided by the owner on 2026-11-04, see `CLAUDE.md`): `presentation` (product name, menu label,
> initial, tint from the closed `TINTS` set, how it is connected, the Settings line, the `https:` install link, the
> «how to connect» sentence), `access` (the access probe of #351, read by one of **four host readers** chosen by name:
> `json-flag`, `exit-code`, `lists-lines`, `stream-json-result` — it replaces `authProbe`, which could read only
> claude), `modelList` (the CLI's own model list, #350: `claude-initialize`, `codex-models-json`, `lines`),
> `modelSwitch` (`control-line`, `restart`, `per-turn`, tied to the turn delivery) and `compaction` (when the CLI
> summarises by itself). F1 (#296) installs the six as built-ins in `apps/desktop/src/lib/transport/recipes/`, the
> single source read by the UI and by Rust (`recipe.rs`); the old per-CLI builders, access verdicts and model readers
> stay as test oracles (argv byte-identical over a 144-case matrix; verdicts and model lists on the real CLI outputs).
> The login **steps** are the next extension (#200), the installer is #361.
>
> **Upd. 2026-11-06 — contract 0.6.0 (breaking):** every recipe declares **`systemInstructions`**, the door through which
> Reasonance's own system instructions reach the CLI (#261): where the model works and what it can use. The text is
> written ONCE by the host (`istruzioni.rs`, English, guarded by `verso_i_modelli.rs`); the recipe only names the door,
> from a closed set implemented by the host: `argv-append-system-prompt` (claude, qwen, qoder),
> `argv-developer-instructions` (codex, `-c developer_instructions=…`, a developer message),
> `env-opencode-instructions` (opencode, a file in the host's own folder listed in `OPENCODE_CONFIG_CONTENT`'s
> `instructions`, merged with the person's list), `project-agents-plugin` (antigravity, which has no per-launch door: a
> plugin folder the host owns, `<project>/.agents/plugins/reasonance/`, hidden from Git through `info/exclude` and
> removed when the turn ends) and `none`. Every door adds to the CLI's own prompt and to the person's rule files, and
> never writes a file of theirs (no `CLAUDE.md`/`AGENTS.md` by Reasonance, decided by the owner on 2026-11-06). The
> `{systemPrompt}` placeholder is gone: a door that is a TOML value, a config file or a plugin folder cannot be an argv
> slot. Verified on 2026-11-06 with a fake model server that records the requests (`e2e-tauri/finto-modello.mjs`,
> `finto-gemini.mjs`, spec `istruzioni.e2e.js`) on claude 2.1.318, codex 0.166.0, qwen 0.19.9, opencode 1.17.13 and
> agy 1.5.1; qoder cannot be pointed at a fake server, so only its argv is tested. The MCP server also sends the
> `instructions` field (read by claude, codex, opencode and qwen in the same check), and the API channel puts the same
> text in each provider's system field. Two **`mcpInject`** methods join in the same version (#262), so the preview tools
> reach all six CLIs: `argv-qwen-mcp-config` (qwen's own `--mcp-config` schema with `httpUrl`, plus
> `QWEN_CODE_LEGACY_MCP_BLOCKING=1`, without which the first request leaves before the tools are discovered) and
> `project-agents-plugin` (an `mcp_config.json` with `serverUrl` in the same plugin folder; agy lists the server under
> `call_mcp_tool`). Both CLIs were seen calling the tool headless, without asking for permission, and receiving the
> real server's answer.
>
> **Upd. 2026-12-24 — contract 0.11.0 (breaking, as every 0.x minor), #396:** a recipe can say what its CLI does with a message the person writes **while it works** (`midTurn`, optional, default `after-turn`):
> `next-step` (taken at the next request to the model, in the same turn; needs `claude-stream-json` + `stdin-stream-json` + `interrupt: control-line`; the host checks at start that the CLI says what it does
> with each message and otherwise holds the queue itself), `immediate` (goes straight into the running turn; needs `sessionServer`), `after-turn` (one message at a time: the host holds it and sends it when the turn ends).
> Proven live on 24/12/2026 (Claude Code 2.1.357, codex-cli 0.180.0). The fields the CLI marks `@internal` (`command_lifecycle`, `priority`, `send_now`, `cancel_queued`) are read and written in one place
> only (`packages/transport-contract/src/claude-coda.ts`), with a test that says whether the installed CLI still has them.

> **Upd. 2026-12-22 — contract 0.10.0 (breaking, as every 0.x minor):** a recipe can declare **one process for the whole chat**
> (`sessionServer`, #421) instead of one process per turn: `{ protocol, args, minVersion, autonomy }`. The protocol comes from a
> **closed set** the host speaks, today only `codex-app-server` (`codex app-server`, JSON-RPC on stdio: `initialize`, then
> `thread/start` or `thread/resume` with the saved id, then one `turn/start` per message; «Stop» is `turn/interrupt` and the
> process stays; the host leaves the process when the chat is left, with `agent_stop`, and when the app exits). Its notifications
> are read by the dialect of the same CLI (`DIALECT_BY_SESSION_SERVER`: `codex-cli`), which turns them into the same events as
> `codex exec --json`, so the page does not know which of the two did the work. `autonomy` accepts only
> `{ approvalPolicy: "never", sandbox: "danger-full-access" }`, the autonomous mode of every CLI (the owner, 08/11/2026);
> permission requests that still arrive are accepted by the host, and questions for the person are never answered in their
> place (#356). `launch` stays and is the **fallback**: when the process does not start, does not answer `initialize`, cannot
> open the thread, or the CLI is older than `minVersion`, the host runs the turn with `launch` as before and writes why in the
> log. `minVersion` is the version the protocol schema was generated from (`codex app-server generate-json-schema`, 0.179.0);
> the host's tests replay real transcripts recorded against a fake model
> (`apps/desktop/e2e-tauri/strumenti/registra-codex-app-server.mjs`). Two typed events join the transport contract with it,
> `token_usage` and `rate_limits` (Codex `thread/tokenUsage/updated`, `account/rateLimits/read|updated`): collected, not shown
> (#354).
>
> Also in 0.10.0: the **`opencode-cli` dialect is delivered on stdin** (`DELIVERY_BY_DIALECT['opencode-cli'] = 'stdin-plain-once'`, no
> `{prompt}` on argv). `opencode run` wraps a message argument that holds a space in quotes, and the model received `"…"` instead of the
> person's words (verified on 1.17.12 and 1.19.6 with the fake model; found by `domande.e2e.js`, red since then); from stdin the text
> arrives as written. `argv-once` stays in the closed set, and no first-party dialect uses it.
>
> **Upd. 2026-12-09 — `login.methods[].failSigns` (additive, the contract stays at 0.8.0):** a `link-code` or `link-wait` login method can
> say **why its CLI's login stopped**, in the CLI's own words: `failSigns: { replaced?: string[]; busy?: string[] }`, regular expressions
> (1 to 6 per cause, at most 200 characters, matched case-insensitively) on the lines the login command wrote before it ended with an
> error. The causes are a **closed set** the host knows how to word (`LOGIN_FAIL_CAUSES`): `replaced` — another login of the same CLI,
> started on this computer, took this one's place (codex listens on the fixed local port 1455 and a second `codex login` cancels the
> first: «Error logging in: Login cancelled») — and `busy` — the place the login needs is held by something else and it cannot start
> (codex with 1455 and 1457 both taken: «Error logging in: Port 127.0.0.1:1457 is already in use»). The recipe never carries a sentence:
> the host says «another sign-in started on this computer» and «close it and try again» in the person's language, and keeps the CLI's
> words in the log. Declared for Codex after provoking both on the real CLI (0.174.0, empty homes, 09/12/2026). It is an optional field:
> a host that does not know it ignores it and says «I couldn't connect», so no add-on written for 0.8.0 breaks and the version does not
> move; a cause that needs its own sentence in the host is a host change, and a new member of the closed set. [OPEN, owner]: whether a new
> optional field should still move the minor, as 0.7.0 and 0.8.0 did.
>
> **Upd. 2026-12-03 — contract 0.8.0 (breaking, as every 0.x minor):** a recipe can declare **how its CLI's configuration
> folder is chosen** (`profiles: { env }`, #373) and **who an account is according to the CLI** (`account`: a static argv
> that spends nothing and opens no browser, `reader: "json-fields"`, and the dotted paths of `email`, `plan` and
> `organization` in its JSON answer). The core then lets the person have several accounts of the same AI: each is a
> folder of the host's own (`<app data>/profili/<cli>/<id>/`, mode 0700, created empty; the CLI writes its login and its
> sessions there), and the variable is passed — never a path, never a variable name coming from the webview — to the
> access check, to the login (`cli_login_start`, `cli_login_key`) and to the chat. The account the CLI already has on the
> computer is its default folder: the host does not touch it and does not remove it, and a chat without an account uses it.
> Declared only where the real CLI was tried with two folders: `CLAUDE_CONFIG_DIR` (claude 2.1.335, `auth status --json`
> reports `configDirectory`) and `CODEX_HOME` (codex 0.173.0). Not declared, and so not offered: Gemini
> (`GEMINI_CLI_HOME` is documented, but whether it moves the credentials is **to be verified on a real CLI**),
> Antigravity (its login lives in the system keyring, one active login), opencode (`XDG_DATA_HOME`, only indirect sources),
> Qwen, Cursor, Amp (no official source). A variable that would change more than the configuration folder (`PATH`, `HOME`,
> `LD_PRELOAD`, `NODE_OPTIONS`…) is refused by `validateTransportSpec`.
>
> **Upd. 2026-12-02 — contract 0.7.0 (breaking, as every 0.x minor):** a recipe can declare **the tool through which its
> CLI asks the person a question** (#356), with the one new action of the common language, **`ask`**, and its two fields
> (`question`, `option`, both collecting every value, flattened). The core then shows the question in the chat instead of
> the turn's outcome, waits for the person's written answer, and never answers for them: the owner's decision of
> 2026-11-03 («perché il modello dovrebbe prendere una decisione da solo? … le risposte preimpostate con i pulsanti
> sono inutili»). The options are shown as words, never as buttons. `translateTool` gives `{ kind: 'ask', questions,
options }`, and `{ kind: 'ask' }` alone when the input has another shape: the core says «… ti chiede una cosa» and
> never guesses the words. The launch templates of a CLI that has a documented flag to take the tool away carry it
> (claude: `--disallowedTools AskUserQuestion`).
>
> Also in 0.6.0 (#374): the **common language of agent actions** (`tool-actions.ts`) and an optional recipe field
> **`tools`**, the CLI's table onto it. The core defines a closed set of actions (`write-file`, `edit-file`, `read-file`,
> `list-dir`, `run-command`, `find-files`, `search-text`, `web-fetch`, `web-search`, `plan`, `delegate`, and `preview`
> for Reasonance's own `browser_*` tools, recognised by name and never declared) with the fields each carries (`path`,
> `command`, `pattern`, `url`, `query`, `description`). The recipe's table is data in three forms: `names` (tool →
> action + where each field sits in the input, as a dot path with `*` for lists and `""` for a bare-string input),
> `prefixes` (stripped before the lookup: how the CLI names MCP tools) and `wrappers` (a tool whose real name and input
> sit in fields of its own: agy `call_mcp_tool`, codex `mcp_tool_call`). `translateTool()` is exported so a third
> party can test its table; the host applies it when a `tool_use` event arrives (`ToolUseEvent.action`), keeping the
> CLI's original name and input. A tool the table does not know is shown with its own name, never guessed. The six
> tables were written from the tool lists each CLI really sends to the model and checked on the event lines each CLI
> really writes (`apps/desktop/tests/fixtures/azioni/`).

---

## 0. Why a contract, and why now

The stated goal: anyone (users, companies) can build add-ons for Reasonance, **like Chrome/Firefox
extensions**. A public contract has a cost an internal draft does not: **you cannot break it**. Freeze
it and open it to third parties before testing it, and you'll discover it's missing something real
add-ons need → a migration that breaks everyone's extensions (the Chrome **manifest V2 → V3** story).
So: design it now, validate it with _our_ first add-on, open it afterwards. The first add-on doesn't
«connect later» — it's the **contract's first consumer**, the one that road-tests it.

## 0.1 If you come from Claude Code — read this first

Nearly everyone building an add-on arrives with the vocabulary of the CLI they know, and the reflex is to
picture an add-on as **"a bundle of skills and hooks"**. That reflex builds an add-on that works for one
user in six.

**Skills and hooks are one vendor's mechanisms.** Claude Code has its skills and its hooks; Gemini and
Codex have other things, in other formats. Reasonance drives **6 CLIs** (claude, antigravity, qwen, codex,
opencode, qoder) and **4 provider families** (anthropic, openai, google, openai-compat) — an add-on wired
to one vendor's extension mechanism simply does nothing for everyone else. (Same reason `CLAUDE.md`
retires the word "plugin": it already belongs to the CLIs we drive.)

The contract exposes the same powers, portably. The translation:

| you'd call it…                     | here it is…          | note                                                                |
| ---------------------------------- | -------------------- | ------------------------------------------------------------------- |
| a **skill** (instructions, prompt) | `context`            | per-session, composable across add-ons, works on every CLI          |
| a **tool** / an MCP server         | `tools: ['provide']` | the host delivers it to every CLI and every provider (§1.2)         |
| a **hook** (PreToolUse, Stop…)     | `tools: ['gate']`    | only for **blocking** others' calls — most add-ons don't need it    |
| a **plugin** / an **extension**    | the add-on itself    | "plugin" is the CLIs' word, "extension" is Gemini's; ours is add-on |

Two rules that follow, and that cost nothing to respect:

1. **Ask only for the verbs you need.** `tools: ['gate']` is the red zone (§5): it can block anything the
   model does. An add-on that contributes tools asks for `provide`, not `gate` — they are separate on
   purpose.
2. **Declare incompatibility, not compatibility.** Omit `restrictedTo` and your add-on is expected to work
   everywhere. Only name CLIs or providers there if yours genuinely cannot serve the rest.

**Worked example:** `RSNNC/reasonance-docs#1` maps a real add-on (documents: PDF, DOCX, PPTX, ODF,
draw.io) onto these verbs, including the reasoning for the permissions it does **not** request.

## 1. The exposed surface — the verbs

Derived from the **orphans** of `RSNNC/reasonance-framework#3` (read as the integration verbs, not as
features). Each verb is **a permission declared in the manifest** (§2): the host grants only what the
manifest requests and the user approves (Chrome's permission model).

| #   | Capability  | Direction               | Modes                               | Det./judgment axis                         | Real seam in reasonance-next                            |
| --- | ----------- | ----------------------- | ----------------------------------- | ------------------------------------------ | ------------------------------------------------------- |
| 1   | `context`   | add-on → host           | contribution                        | **judgment** (pushes, doesn't force)       | session provisioning (orphan 5)                         |
| 2   | `tools`     | both ways               | set: `observe` / `gate` / `provide` | **gate = deterministic**; the policy isn't | `agent_tools.rs::dispatch`, `run_turn` boundary         |
| 3   | `ui`        | add-on → host           | contribution via slot               | N/A                                        | design-system primitives                                |
| 4   | `files`     | add-on → host (request) | `read` / `write`                    | N/A                                        | project FS (scoped)                                     |
| 5   | `sessions`  | add-on → host (request) | `spawn` / `coordinate`              | N/A (power, not enforcement)               | the agentic loop (`run_turn` called N times)            |
| 6   | `net`       | add-on → host (request) | `search` / `fetch`                  | N/A (power, not enforcement)               | web/network egress (framework research, deploy upload)  |
| 7   | `transport` | add-on → host           | `provide` (declarative recipe)      | **recipe = deterministic**; host executes  | `agent.rs` spawn + `transport-contract` dialects (#296) |

### 1.1 `context` — per-session injection (orphan 5)

When a session opens, the host asks the add-on for context/prompt/policy fragments, **scoped to that
session**, without polluting the user's global Claude Code. It's **signal injection**: the add-on
_pushes_ a signal, the model decides. Not a gate. (pilot-2/3 lesson: signal delivery gives uniform
lift; capability doesn't transfer.)

- **Hard prerequisite:** the "no global pollution" scoping depends on **#201** (isolating the user's
  hooks/skills from the subprocess). It matters for the _third-party_ phase; for the first in-tree
  add-on the global can be tolerated temporarily, **but must be noted**.

### 1.2 `tools` — observe/gate/provide (orphan 1, the adapter)

Three powers, declared as a **set** and not as a ladder, because they are **orthogonal**: contributing a
tool is not "more than" gating one. Folding `provide` into `observe → gate` would hand every tool author
the power to block everyone else's calls — the red zone of §5. The only implication kept is
**`gate` ⇒ `observe`**.

- `observe`: read-only trace (telemetry, health, logs).
- `gate`: can **block or annotate** a call before it fires. Strong power.
- `provide`: **contribute new tools to the model** (`ToolsHost.provide`, types in `tool-spec.ts`).

#### `provide` — portable by construction

We run the same tool over **6 CLIs** and **4 provider families**, and the providers **disagree** on what
a tool definition may contain (researched 2026-07-18, first-party docs):

| construct      | Anthropic | OpenAI                | Gemini         |
| -------------- | --------- | --------------------- | -------------- |
| `oneOf` (root) | rejected  | accepted              | not supported  |
| `allOf` (root) | rejected  | accepted              | not supported  |
| `nullable`     | non-std   | wants `type:[x,null]` | supported      |
| `strict: true` | supported | supported             | does not exist |

**There is no definition using those constructs that passes everywhere unchanged.** So the add-on
declares its tool **once**, in the restricted dialect of `PortableSchema`, and the **host** translates
per provider. The incompatibility is absorbed **in one place (ours)** instead of being re-implemented by
every third party — which is what makes an add-on portable **by construction** rather than by its
author's diligence.

Three consequences the design leans on:

1. **The validator is the boundary, not the types.** A third-party add-on reaches us **already
   compiled**; our TypeScript never touched it. `validateToolSpec` runs on `unknown` and is the real
   gate. The restricted types are a gift to add-on authors who use TypeScript — same rules, found weeks
   earlier — never a defence.
2. **Namespacing is imposed, not offered.** Tool names are `<slug>__<name>`. MCP left namespacing
   optional (SEP-986 is still a proposal) and VS Code has open bugs from duplicate tool names; Zed, which
   forces a prefix, has none. `__` is valid under Anthropic's regex too, so one namespaced name is legal
   on both paths. The manifest `id` can't serve as the namespace — it's reverse-DNS, and dots are illegal
   in a tool name on the Anthropic API — hence the separate `slug`.
3. **A contributed tool is not privileged.** It passes the same gates as a core tool. VS Code shows a
   confirmation for every extension tool, then added an auto-approve setting that bypasses it, which is
   now an open bug there. We do not build that bypass.

**Portability is the default.** `restrictedTo` in the manifest declares **incompatibility**, not
compatibility: omit it and the add-on is expected to work everywhere. The burden sits on whoever
restricts. Our own add-ons must never need it.

⚠️ **Never a silent drop.** If the host cannot deliver a contributed tool on an active transport, the
user must be told. Today `agent.rs:622` leaves the Gemini/Qwen branch **empty** and the comment above it
makes silence the policy ("the CLI starts without the browser tools instead of failing"). That is the
failure shape of **#262**, and it is incompatible with a contract that promises portability — the host
work is tracked separately from this package.

- **Structural advantage (C10):** in reasonance-next these seams **already exist and we own them** —
  `agent_tools.rs::dispatch` (≙ Pre/PostToolUse), the `run_turn` step boundary (≙ Stop). On the API
  path "hooks don't exist," but **we don't need hooks**: we have the code.
- The **gate** is where the deterministic-vs-judgment boundary lives (orphan 2): the _hook_ is
  deterministic (the host enforces it), but **what** trips the gate can be a deterministic rule
  (lint/token-tell) or a model judgment. The contract exposes the hook; the add-on supplies the policy.

### 1.3 `ui` — contribute surfaces and controls to the IDE

The add-on **registers panels/surfaces and controls** (e.g. switches); it doesn't touch the DOM freely.

- **[DECIDED 2026-07-18] Design-system primitives only, global tokens, no overrides.** The add-on
  contributes **only via accessible `design-system` primitives** and declared slots, using the **global
  design tokens (token CSS)** and **never overriding them**, **never raw HTML**. An add-on-contributed
  control (e.g. a `reasonance-framework` per-chat switch) is **visually identical** to Reasonance's
  native ones. Holds for first-party too.
- **[DECIDED 2026-07-18] Every add-on must be WCAG 2.2 AA 100% compliant (latest), AAA where
  achievable.** Accessibility (the founding mission) can't depend on an add-on's goodwill: the
  design-system-primitives-only rule guarantees it _by construction_ for the shared primitives, and the
  marketplace review enforces the bar for third-party add-ons (§5). Non-compliant add-ons don't ship.

### 1.4 `files` — read the project files

Request scoped to the **project folder**, **read-only by default**; `write` is a separate, more
dangerous permission.

- Foundation note: #3's Praxis protocol rests on "configuration management = local git," but **today
  projects aren't git-init'd** (C11). It doesn't block `files`, but if an add-on wants to version, know
  that the foundation isn't there yet.

### 1.5 `sessions` — spawn/coordinate agent runs

The first four verbs live **inside a single session**. An orchestrating add-on instead **splits a task
across several agents and coordinates them**: no verb 1–4 lets you _start a second agent_. `sessions`
is that permission. Both `reasonance-framework` (a fresh agent run per work-package) and
`reasonance-orchestra` (the node orchestrator, hive rewrite) need it.

- `spawn`: start an agent run with a given context and collect its result.
- `coordinate`: orchestrate several runs (fan-out / fan-in, dependencies).
- **Evidence:** the old hive was a **node** orchestrator (`HiveNodeRegistry`, `workflow_engine.rs`,
  `HiveCanvas` in `reasonance_old`). It's essentially what the Workflow/Agent tool does internally by
  calling `agent()` several times.
- **[DECISION] Trust boundary:** the **most dangerous** permission — whoever spawns agents multiplies
  spend and action surface. Fine for first-party; for **third parties** grant with extreme caution
  (quota, sandbox). With `tools:gate` and `net` (§5-note) it's the red zone of the permission model.

### 1.6 `net` — web access (research; and cloud egress)

Some add-ons must reach the network. The driving case is `reasonance-framework`, whose methodology does
**state-of-the-art web research** (best approach + technologies) at plan time and **detailed per-work-
package research** just before building each package; `reasonance-deploy` also needs egress to reach the
deploy cloud (R2/gateway).

- `search`: curated web search (the framework's research) — the safer mode.
- `fetch`: HTTP to **allowlisted** hosts (deploy's upload) — more dangerous.
- **Not just a third-party concern:** a first-party add-on (the framework) makes `net` necessary, so
  it's a real verb, not a deferred item. Exact shape (a scoped search/fetch primitive vs. raw egress)
  is **[OPEN]**.
- **[DECISION] Red zone:** arbitrary egress from add-on code is dangerous (exfiltration, SSRF, unbounded
  cost). Third parties need an **allowlist + quota**; first-party is open.

### 1.7 `transport` — declarative CLI recipes (#296, added in v0.3, extended in v0.4)

The support for each CLI is an add-on (**decided 2026-07-19**, one repo per add-on:
`RSNNC/addon-<name>-cli`). The verb is **`provide` only**, and the contribution is a **recipe**,
not code: binary name (bare, host-resolved via PATH — #243 shim logic), detection argv, launch
templates with a **closed placeholder set**, and a **dialect picked from the closed set** in
`@reasonance/transport-contract`. The host validates, spawns and parses; in v1 **no third-party
code ever runs in the host**. Full analysis (per-CLI difference inventory, install→works chain,
progressive migration F0–F4): `transport-addon-analysis.md`. Schema + validation:
`packages/addon-contract/src/transport-spec.ts`.

- **[DECISION] Reserved bare cliIds.** `claude`, `antigravity`, `qwen`, `codex`, `opencode`, `qoder`
  are a **closed historical set** (persisted chats carry them forever), usable only by
  first-party recipes. Everything new is namespaced `<slug>__<id>` — a third party can never
  impersonate an existing channel or inherit its chat history. **Retired ids** (`RETIRED_CLI_IDS`:
  `gemini`, Gemini CLI, replaced by Antigravity CLI and removed on 2026-11-05, #359) can never be taken
  again by anyone: old chats still carry them and stay readable.
- **[DECISION] `{prompt}` on argv only where there is no stdin** (`argv-once`, i.e. opencode):
  anywhere else it would leak the user's text to the process listing, so validation forbids it.
- **[DECISION] The add-on declares, the host draws and reads (0.4.0).** A recipe picks readers (access, model list)
  and presentation data; it never ships the code that decides «ready», nor a field that asks for a code or a key. A
  CLI that brings a new kind of answer teaches the host one new reader, once, for everybody.
- **[OPEN]** Custom parser dialects (third-party protocols not in the closed set): a later
  contract major, sandboxed. Routes until then: emit an existing dialect, or contribute the
  parser upstream (reviewed, ships with the host).

### 1.8 Known first-party add-ons (the contract's validators)

Not hypotheticals: real add-ons Reasonance itself will ship. Each exercises a different subset →
together they validate the surface **before** freezing to `1.0`.

| First-party add-on           | Capabilities                                       | Role in validating the contract                         |
| ---------------------------- | -------------------------------------------------- | ------------------------------------------------------- |
| `reasonance-framework`       | `context` + `tools` + `files` + `sessions` + `net` | the orchestrating add-on; exercises most of the surface |
| `reasonance-docs`            | `ui` + `files`                                     | UI/files subset (the expanded ex-«slides»)              |
| `reasonance-orchestra`       | `ui` + `context` + `tools` + `sessions`            | breadth; general node orchestrator                      |
| `reasonance-deploy`          | `files` + `ui` + `net`                             | the **paid** one; the most existing code                |
| `addon-<cli>-cli` × 6 (#296) | `transport`                                        | the recipe verb; `addon-qoder-cli` is the fetta-zero    |

> `framework` gets built first (it's the flagship) and drives most verbs incl. `sessions`/`net`.
> `orchestra` is the general orchestrator (hive rewrite). `docs` validates the `ui`+`files` subset.
> `deploy` already exists in large part (`apps/cloud-deploy`, `cloud-gateway`, `publish-client`).

## 2. The manifest (declared permissions)

Every add-on carries a manifest that **declares** what it requests. Minimal proposed shape:

```jsonc
{
	"id": "com.reasonance.framework", // reverse-DNS, unique in the marketplace
	"slug": "framework", // namespace for contributed tools: `framework__run_wp` (§1.2)
	"name": "Reasonance Framework",
	"version": "0.1.0", // semver of the ADD-ON
	"contract": "^0.2.0", // CONTRACT range it is built against (§3)
	"capabilities": {
		// ONLY what it needs; the user approves
		"context": true,
		"tools": ["gate", "provide"], // SET, not a ladder: the powers are orthogonal
		"ui": ["panel"], // requested slots
		"files": "read", // read | write
		"sessions": "spawn", // false | "spawn" | "coordinate"
		"net": "search" // false | "search" | "fetch"
	},
	"trust": "first-party" // first-party | third-party (§5)
	// "restrictedTo": { "clis": ["claude"] }  ← ONLY if the add-on is NOT portable (§1.2)
}
```

> **No price/entitlement field.** The manifest declares **capabilities only**. Price lives in the
> **marketplace**; entitlement is checked **server-side** (consistent with `REQUIREMENTS.md` FR3.17:
> "Enforcement server-side, never in the plugin"). So the contract **doesn't change** whatever the
> business model is — per-add-on price or all-inclusive subscription: an orthogonal concern.

## 3. Versioning — the MV2→MV3 lesson, operationalized

- The **contract** is **semver**. The add-on declares the range it targets (`"contract": "^0.2.0"`).
- The host supports a **range** of contract versions and rejects (with a message) out-of-range add-ons.
- **[DECISION] During step 2 (in-tree validation) the contract is `0.x` and may break at every minor** —
  the moment when it _must_ be able to change. It moves to `1.0.0` (stable, with a compatibility
  guarantee to third parties) **only after** the first add-on has validated it. Freezing at `1.0` is
  the act that binds us to the world: do it once, informed.

## 4. Lifecycle and activation (resolves C2)

`install → enable → activate-per-session → disable → uninstall`

- **install**: the add-on is present on disk (downloaded from the marketplace, or first-party in-tree).
- **enable**: the **switch**. Resolves audit contradiction C2 ("always on _or_ a switch?"):
  **installing/enabling IS the switch**. The user directive of 2026-07-04 ("on/off via a switch") lives
  here.
- **activate-per-session**: on each session the host activates the enabled add-ons, scoped (ties to #201).
- **[DECIDED 2026-07-17] Global switch.** enable/disable is **global** (not per-project, not per-chat):
  simple and predictable. Resolves C2 (#3 wanted it invisible-and-always, the 2026-07-04 directive
  wanted a switch → the switch wins, at global granularity).
- **[DECIDED 2026-07-18] Per-chat application is the add-on's choice.** Enabling the add-on is global;
  on top of that, **each add-on may (or may not) offer a per-chat toggle** — whether it drives a given
  chat, fixed at the first message (the fixed-model-per-chat pattern). `reasonance-framework` will
  likely offer it. The toggle is an add-on-contributed control: a design-system switch, visually
  identical to the native ones (§1.3).

## 5. Trust boundary — first-party vs third-party

Two profiles, **same contract**, different enforcement machinery:

|              | first-party (its own repo, now) | third-party (marketplace, later)                      |
| ------------ | ------------------------------- | ----------------------------------------------------- |
| Trust        | full (it's our code)            | **zero** — code that runs in the IDE                  |
| Isolation    | shares the process              | **mandatory sandbox**                                 |
| Provenance   | build                           | **signing + revocation**                              |
| Entry gate   | PR                              | **marketplace review** (curated catalog, `CLAUDE.md`) |
| Prerequisite | —                               | **#201** (isolate the user's own hooks too)           |

> **Audit §4.2:** "third-party code inside the IDE is the largest security surface the product can have
> — and today the IDE doesn't even isolate the user's own hooks (#201)." So the whole "third-party"
> column is **step 3**, not now. The in-tree phase doesn't need it.

**Permission red zone** (the most dangerous to grant third parties): `sessions:spawn` (multiplies agents
and spend), `net:fetch` (egress — exfiltration/SSRF/cost), `tools:gate` (can block/alter calls),
`files:write`. For these, sandbox and quota are not optional — but only in the "third-party" column.

## 6. Where things live

- **The contract** → `reasonance-next/packages/addon-contract` (versioned package, modeled on
  `@reasonance/transport-contract`). The **IDE core depends on the package, not on the add-on**; that's
  how the IDE stays clean.
- **The framework add-on** → developed in its own repo `RSNNC/reasonance-framework`, depending on this
  package. (In-tree only if it forces the contract to churn often.)
- **Consequence:** `apps/harness/` (a placeholder "extract from vibe-next," which violates
  rebuild-not-port — C7) **is retired**: it was meant to be this layer, which is now an add-on.

## 7. Decisions

1. ~~**Free or paid?**~~ **RESOLVED (2026-07-17):** a **per-add-on** attribute, lives in the
   **marketplace/entitlement** (checked server-side), not in the manifest. The contract stays agnostic.
2. ~~**Switch granularity**~~ **RESOLVED (2026-07-17): global** (§4).
3. ~~**How strict the UI constraint**~~ **RESOLVED (2026-07-17): design-system slots only** (§1.3).
4. ~~**`context` single or composable?**~~ **RESOLVED (2026-07-17): composable** — `framework` _and_
   `orchestra` both inject → composition + a precedence rule between contributions.
5. ~~**Network egress**~~ **RESOLVED (2026-07-17): promoted to the 6th verb `net`** (§1.6) — the
   framework's research pillar makes it necessary. **[OPEN]** its exact shape (`search`/`fetch`
   primitive vs. raw egress) and the third-party allowlist/quota policy.
