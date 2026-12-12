# Architettura del monorepo — reasonance-next

Documento autorevole sulla struttura del repo e sulle scelte di toolchain. Per il **prodotto** (cosa fa) vedi
[`../../REQUIREMENTS.md`](../../REQUIREMENTS.md); per la **validazione vs personas** vedi
[`../product/persona-review.md`](../product/persona-review.md).

## Principio

**Monorepo reale, navigabile.** Una sola repo, ogni app/pacchetto nella sua cartella, toolchain coerente.
Rebuild **requirements-first** e **research-first**: ogni scelta implementativa è validata contro lo stato
dell'arte (NFR4), la tecnologia high-level è bloccata.

## Gestione pacchetti

- **pnpm workspaces** (`pnpm-workspace.yaml`): `apps/*`, `packages/*`, `plugins/claude-code/*`.
- Le dipendenze interne usano il protocollo **`workspace:*`**.
- **Polyglot:** il lato JS è gestito da pnpm; il backend **Rust** di Tauri (`apps/desktop/src-tauri`) è un
  progetto **cargo** separato. _Gotcha noto:_ se `pnpm tauri add <x>` in una sottocartella rileva male il package
  manager, aggiungere un `pnpm-lock.yaml` vuoto nella cartella dell'app.

## Toolchain (versioni di riferimento, giugno 2026)

| Area            | Scelta                                                                         | Note                                                                             |
| --------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Linguaggio      | TypeScript `^5.9` strict                                                       | TS 6 rimandato finché `typescript-eslint`/`svelte-check` non lo supportano.      |
| Lint            | ESLint `^9` flat + `typescript-eslint ^8` + `eslint-plugin-svelte`             | ESLint 10 rimandato (peer di typescript-eslint).                                 |
| Format          | Prettier `^3` + `prettier-plugin-svelte`                                       | Tab (configurabili = a11y ipovisione), single quote.                             |
| Desktop         | Tauri 2 + SvelteKit 2 (`adapter-static`, SPA, `ssr=false`) + Svelte 5 + Vite 8 | Build → `build/`.                                                                |
| Test componenti | **Vitest 4 Browser Mode** (`vitest-browser-svelte`, Chromium)                  | Browser **reale**: jsdom non ha layout/CSS reali (no target-size/forced-colors). |
| A11y            | `@axe-core/playwright` + `axe-core` con tag `wcag2a/2aa/21a/21aa/22aa`         | **Gate hard-fail**, non informativo.                                             |
| E2E             | Playwright (Chromium, Wayland)                                                 | Simulazione utente.                                                              |

## Accessibilità come gate

L'accessibilità è la ragione d'esistere (vedi `REQUIREMENTS.md` §7). Conseguenze sul repo:

- Test a11y in **browser reale** (target-size, focus-visible, forced-colors, reflow richiedono layout vero).
- Audit `axe` **WCAG 2.2** come **gate che fa fallire la build**; nessuna regressione ammessa.
- Lo **streaming accessibile** (`role="log"` + batching + pausa/verbosità) è un requisito di prima classe,
  testato con un helper dedicato (`assertAccessibleStreaming`).
- **Vincolo brand↔a11y:** logo/emoji/unicode decorativi (`aria-hidden`) + label testuale; mai semantica veicolata
  solo da emoji/colore; UI **linearizzabile** per braille.

## CI

`.github/workflows/ci.yml`: su push/PR → `install → check → test → test:a11y → build` (browser reale).
Il **build Rust/Tauri** richiede una toolchain `cargo` e gira su un job dedicato / runner con Rust (non nel gate
frontend di base).

## Fasi della fondazione (F0)

`P0` bootstrap+CI · `P1` harness a11y · `P2` design system · `P3` shell accessibile · `P4` transport-contract +
MockAdapter · `P5` chat con streaming accessibile (prova del P0). Ogni fase: _implementa → testa → fix → commit →
push_.
