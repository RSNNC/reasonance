# @reasonance/addon-contract

The **stable surface** between the Reasonance IDE (the _host_) and **add-ons**. The IDE core and every
add-on depend on **this** package, never on each other: it is the seam.

- **Full design:** [`../../docs/architecture/addon-contract.md`](../../docs/architecture/addon-contract.md).
- **Status:** contract **v0.1, under validation** — it changes freely until the first add-on
  (`reasonance-framework`, in-tree) validates it; it freezes at `1.0` only afterwards (the MV2→MV3 lesson).

## What it exposes

- **5 verbs / permissions** (`src/manifest.ts` + `src/host.ts`): `context` (per-session injection,
  composable) · `tools` (`observe`/`gate`) · `ui` (design-system slots only) · `files`
  (`read`/`write`) · `sessions` (`spawn`/`coordinate` agents).
- **Manifest**, entitlement-agnostic: declares capabilities only; price lives in the marketplace.
- **Versioning** (`src/version.ts`): `satisfiesContract` encodes the semver rule "0.x breaks at every minor".
- **`MockHost`** (`src/mock-host.ts`): in-memory double that **enforces permissions** like the real
  host — so add-ons and the contract can be tested without the IDE.

## Development

```sh
pnpm --filter @reasonance/addon-contract check   # tsc --noEmit
pnpm --filter @reasonance/addon-contract test    # vitest
```
