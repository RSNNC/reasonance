# Per-CLI add-ons (`transport:provide`) — migration analysis

> Written **2026-07-19**, after the user's decision on #296 (CLI support becomes add-ons, one repo
> per add-on, `RSNNC/addon-<name>-cli`). This is the professional analysis **before** building:
> its job is to make sure that (a) nothing that works today breaks, and (b) when a user installs a
> CLI add-on, Reasonance actually recognizes the CLI on their system and can drive it.
> **Verify every line before believing it** — evidence is cited as `file:line` on the tree at
> commit `89b27d8`. Open questions are marked **[OPEN]**.

## 0. The success criterion, spelled out

"The add-on works" means this **whole chain** holds, on a machine we have never seen:

```
install add-on → recipe stored → host loads+validates it at startup
  → detection probe finds the binary (Windows shims included)
  → the CLI appears in the startup gate, model menu, and Settings
  → a chat can start: host spawns the binary with the recipe's argv
  → the turn protocol is parsed into AgentEvents → UI renders them
  → interrupt/stop/resume work → uninstall degrades gracefully
```

Every arrow is a place where it can break. §3 walks them one by one.

## 1. What the core knows about each CLI today (the difference inventory)

**This table is the recipe schema.** Anything a recipe cannot express is behavior that dies
silently when that CLI migrates out of the core. Sources: `agent.rs`, `claude.rs`,
`mcp_inject.rs`, `packages/transport-contract`, `lib/transport/`, `modelSelection.ts`.

| Axis                             | claude                                                                          | qwen                                    | qoder                                                                                                                      | gemini                        | codex                                | opencode                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------------ | ------------------------------------------------------------------------------- |
| Binary ≠ id                      | `claude`                                                                        | `qwen`                                  | **`qodercli`** (agent.rs:85)                                                                                               | `gemini`                      | `codex`                              | `opencode`                                                                      |
| Turn style (agent.rs:110)        | ClaudeStreamJson                                                                | ClaudeStreamJson (live-verified 0.19.9) | ClaudeStreamJson (**[OPEN]** output schema never seen live — needs PAT; flags re-verified on 1.0.46 in-sandbox 2026-07-19) | PlainTextOnce                 | PlainTextOnce                        | ArgvOnce (prompt positional)                                                    |
| Argv builder                     | `-p` + system-prompt + stream-json                                              | like claude, no system-prompt           | like claude **with** system-prompt, no `--verbose` (test agent.rs:836)                                                     | headless `-p ""`              | `exec` subcommand                    | `run --format json`                                                             |
| Session/resume                   | `--session-id`/`--resume <uuid>`                                                | same                                    | same (+`--fork-session`)                                                                                                   | per-turn process              | `exec` resume variant (agent.rs:292) | **session id assigned BY the CLI**, ours must NOT be passed (test agent.rs:808) |
| Interrupt                        | control-line (process stays alive)                                              | kill (adapter.ts:24)                    | **[OPEN]** — assume kill until live-verified                                                                               | kill (per-turn)               | kill (per-turn)                      | kill (per-turn)                                                                 |
| MCP injection (agent.rs:614)     | argv `--mcp-config` + `--strict-mcp-config`                                     | **none**                                | same as claude                                                                                                             | **none**                      | argv `-c` dot-notation               | env `OPENCODE_CONFIG_CONTENT`                                                   |
| Images (#58)                     | inline stream-json                                                              | inline stream-json                      | presumably inline **[OPEN]**                                                                                               | temp file path (agent.rs:641) | temp file path                       | declares unsupported (UI disables clip)                                         |
| PDF documents                    | **yes**, only claude                                                            | no                                      | **[OPEN]**                                                                                                                 | no                            | no                                   | no                                                                              |
| Auth capability                  | `claude auth status --json` (claude.rs:182)                                     | none                                    | **none visible** (`login` subcommand exists, no status query — checked 1.0.46)                                             | none                          | none                                 | none                                                                            |
| Special constraints              | refuses `--dangerously-skip-permissions` as root (agent.rs:594)                 | —                                       | —                                                                                                                          | —                             | confined to project dir (#209)       | —                                                                               |
| Model menu entries               | Automatico/Opus/Sonnet/Haiku                                                    | list in modelSelection.ts               | `default` only                                                                                                             | list                          | list                                 | `default`                                                                       |
| Display name + SR label (#271)   | Claude / «Messaggio per Claude»                                                 | Qwen Code                               | Qoder (Alibaba)                                                                                                            | Gemini                        | Codex                                | opencode                                                                        |
| Settings hint (ProviderSettings) | per-CLI copy                                                                    | per-CLI copy                            | per-CLI copy                                                                                                               | per-CLI copy                  | per-CLI copy                         | per-CLI copy                                                                    |
| Detection                        | shared: `--version` + Windows `where` multi-line shim pick (#243, claude.rs:94) | same                                    | same                                                                                                                       | same                          | same                                 | same                                                                            |

Cross-cutting invariants that must survive:

- **Windows shim resolution (#243)**: npm installs `<cli>` (POSIX script) + `<cli>.cmd`; taking
  `where`'s first line breaks everything. Detection AND spawn must keep going through
  `scegli_eseguibile`/`resolve_program` for recipe-provided binaries too.
- **Chat persistence**: saved chats store the cli id. Ids must be **stable forever** — the add-on
  namespacing must not rename `qoder` into `addon-qoder-cli/qoder` for existing chats, or resumes
  break. [DECISION needed: reserved un-namespaced ids for the six first-party CLIs.]
- **English toward models** (#264 rule): recipe field names, MCP `instructions`, tool params —
  English; UI strings Italian.
- **A11y**: the interlocutor name reaches the screen reader (#271); it comes from the recipe.

## 2. The recipe schema this forces (contract 0.3 draft)

```jsonc
"transport": {
  "provide": {
    "cliId": "qoder",              // stable, un-namespaced for first-party (see §1)
    "displayName": "Qoder (Alibaba)",
    "binary": "qodercli",          // bare name ONLY — no path separators, host resolves via PATH
    "detect": { "args": ["--version"], "versionRegex": "^(\\d+\\.\\d+\\.\\d+)" },
    "minVersion": "1.0.0",         // optional; detection already reads the version
    "dialect": "claude-stream-json", // CLOSED SET from transport-contract; v1 has NO custom parser code
    "launch": {
      "newSession": ["-p", "--input-format", "stream-json", "…", "--session-id", "{sessionId}"],
      "resume":     ["…", "--resume", "{sessionId}"],
      "placeholders": ["sessionId", "model"]  // closed set, host substitutes (`systemPrompt` removed in 0.6, #261)
    },
    "systemInstructions": "argv-append-system-prompt", // 0.6 (#261): the door for Reasonance's instructions, closed set
    "turnDelivery": "stdin-stream-json" | "stdin-plain-once" | "argv-once",
    "interrupt": "control-line" | "kill",
    "mcpInject": "argv-mcp-config" | "argv-dot-notation" | "env-opencode" | "none", // closed set
    "media": { "images": "inline" | "temp-file" | "none", "documents": "inline" | "none" },
    "models": [{ "id": "default", "label": "Automatico" }],
    "sessionIdOwner": "host" | "cli",   // opencode's oddity, first-class
    "constraints": { "rootWithSkipPermissions": "refuse" },   // claude's oddity
    "authProbe": { "args": ["auth", "status", "--json"], "schema": "claude-auth" } // optional
  }
}
```

Two deliberate hard lines, carried over from the #296 decision:

1. **No third-party code in the data path (v1).** `dialect` and `mcpInject` select from closed
   sets implemented in the host/transport-contract. A recipe is data; the day custom parsers are
   allowed, they run sandboxed — that is a later contract major, not v1.
2. **The host spawns, always.** `binary` is a bare name (reject anything with `/`, `\`, `..`);
   resolution uses the host's PATH logic; argv comes only from templates + closed placeholder
   substitution; env injection only via the closed `mcpInject` set. Consequence: a malicious
   recipe's worst case is asking the user's consent to run _a binary already on their PATH_,
   with argv from a template shown at install time. Residual risk = binary-name squatting →
   mitigated by the install consent screen (shows binary + resolved path) and, later, the curated
   marketplace + first-party signing. **[OPEN]**: signing scheme for first-party add-ons.

## 3. The install→works chain, link by link (failure modes)

1. **Package & store.** Add-on = manifest (with recipe) + assets, stored under app data
   (`addons/<id>/`). No marketplace yet (#252) → v1 install = **sideload from file/URL** with the
   consent screen. Integrity: checksum now, signature **[OPEN]**.
2. **Load at startup.** Host reads stored recipes → validates (schema version, closed sets,
   binary-name rules) → **rejects loudly** (Settings shows "add-on X: recipe invalid, vN vs host
   vM"), never half-loads. A broken recipe must not take the gate down: load failures are
   per-add-on, isolated.
3. **Registration.** One registry feeds ALL FOUR consumers: startup probe (`TUTTE_LE_CLI` becomes
   registry-derived), model menu (`modelSelection`), transport table (`createAdapter`), Settings
   list. Today these are **four hand-maintained mirror lists** (+ `CliKind` in Rust, + `CliId` in
   the contract) — the #298 bug (qoder in the menu, absent from the transport table) is exactly a
   mirror-list desync, and the registry kills the class. The Rust side gets the recipe at spawn
   time from the host (single source), `CliKind`+`build_*_args` become a registry lookup.
4. **Detection on the user's machine.** Same probe as today (shared, already CLI-agnostic).
   New: recipe `minVersion` check → "installed but too old" becomes a visible state, not a
   mid-chat protocol error.
5. **Spawn & parse.** Dialect implementations already exist and are live-verified for 5/6.
   Qoder's output schema is the one **unverified** assumption (needs PAT login) — that is the
   fetta-zero's canary gate, like Qwen's was (#209).
6. **Uninstall/update.** Live sessions on that CLI: finish or kill-with-message; persisted chats
   keep the cli id → reopening without the add-on shows "this chat needs the X add-on" and offers
   reinstall — **never** a crash, **never** silent fallback to another CLI (SwitchingAdapter
   already throws instead of falling back; keep that property). Update while a session runs:
   recipe swap applies to NEW sessions only.

## 4. Progressive migration — the anti-breakage plan

The trap to refuse: flipping delivery and shape in one move. Split them:

- **F0 — contract 0.3.** `transport:provide` schema + MockHost validation + tests. No app change.
- **F1 — shape flip at IDENTICAL delivery.** The six CLIs become **built-in recipes** (data files
  in the core), the registry replaces the mirror lists, `CliKind`/`build_*_args`/`turn_style`
  become lookups. The build ships the same six CLIs; `pnpm collauda` + per-CLI canaries prove
  byte-equal argv (snapshot tests: old builder vs recipe output). This is where breakage would
  happen — and it happens **while everything is still in-tree and testable**.
- **F2 — external loader + fetta-zero.** Sideload path (file/URL + consent) + `addon-qoder-cli`
  as the first external recipe. Qoder is the only CLI not wired today (#298): if F2 fails,
  nothing regresses. Canary gate: live run with PAT (needs the user), verifying output schema +
  interrupt style.
- **F3 — migrate one CLI per build** from built-in to add-on (suggested order: opencode → gemini
  → codex → qwen → **claude last**, it is the most-used channel). Each build's collaudo runs that
  CLI's canary. Never two migrations in the same build.
- **F4 — marketplace (#252)** replaces sideload as the default install path. Cold start stays
  covered forever: the API-direct channel lives in the build (CLAUDE.md, third correction).

## 5. Test plan

- **Contract**: schema validation suite in `@reasonance/addon-contract` (valid/invalid recipes,
  placeholder injection attempts, path-in-binary rejection).
- **F1 equivalence**: snapshot tests old-builder-vs-recipe argv for all six; existing 175 cargo +
  264 vitest + 49 playwright must stay green untouched.
- **Canaries** (real binaries, real auth — the #209 lesson: tool events for gemini/opencode were
  never seen first-hand until tried): one per CLI at its F3 slice; qoder's at F2 (PAT required —
  user involvement).
- **Windows matrix**: `where` shim pick (#243) with a recipe binary; remember `cargo test` on
  Windows is historically unexecuted (project-status memory) — the F1 snapshot tests must run in
  `pnpm collauda` on Windows too.
- **E2e**: stub-recipe fixtures for the gate/menu/settings flows (the specs already stub
  `cli_detect`; they gain a stub registry).

## 6. Open questions (explicit, so they don't dissolve)

1. Qoder stream-json **output schema** — live canary with PAT (fetta-zero gate).
2. **Signing/integrity** for first-party add-ons before the marketplace exists.
3. Reserved **un-namespaced cliIds** for the six first-party CLIs vs the contract's namespacing
   rule — needs a [DECISION] in the contract text.
4. Where the **install consent UI** lives pre-marketplace (Settings → "Installa add-on da file/URL"?).
5. `authProbe` as a generic recipe field vs claude-only capability: the schema above generalizes
   it; only claude uses it today. Keep or cut for v1?

## 7. The third-party test: "GLM ships a CLI tomorrow and wants to build the add-on themselves"

This scenario is the whole point of the model (user, 2026-07-19: it lets us "expand to many more
CLIs"), so the design must pass it explicitly. Verdict: **yes, they can — without asking us for
permission on the code path — under three conditions.**

1. **Dialect fit.** If their CLI speaks a dialect in the closed set, their add-on is **pure data**:
   recipe + metadata in their repo, zero code of theirs in our host. In today's ecosystem the
   claude stream-json surface is a de-facto standard (qwen: live-verified fork; qoder: identical
   flags) — a vendor CLI born claude-compatible is add-on-able the day the loader ships. If their
   protocol is NEW, three routes, in order: (a) emit an existing dialect from their CLI; (b)
   contribute the parser dialect **upstream to `transport-contract`** — reviewed, shipped with the
   host, the "browser codec" model; (c) wait for the sandboxed-custom-parser contract major.
2. **Timing.** Not literally tomorrow: third parties enter at **contract 1.0 freeze** (the
   contract-first plan has always been: freeze → version → open to third parties). From F2 they
   can sideload against the draft at their own risk; from F4 they list on the marketplace — 0%
   commission, their own payment rails, curated catalog + arbitrary sources (Obtainium model).
3. **The hard lines hold for them too.** No code in the host, no spawning, no free argv/env; the
   consent screen shows _their_ binary name and its resolved path to the user. And their `cliId`
   is **namespaced by publisher** — only the six first-party CLIs keep reserved bare ids (open
   question 3 above becomes: bare ids are a closed historical set, everything new is namespaced).

What we owe third parties for this to be real rather than theoretical: a **public recipe spec**
(the contract doc) and a **validator they can run without us** (`addon lint`: schema check +
placeholder/binary-name rules + a dry-run against the dialect fixtures). **[OPEN]** 6: this
developer-experience slice needs a home in the plan (natural spot: F4, alongside the marketplace;
a first-party-only version is already needed at F1 for our own six recipes).
