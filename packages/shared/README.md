# @reasonance/shared

Il contratto **`spec.json`** del percorso CRUD (FR3.2b/3.3): il modello che descrive un'app
gestionale da generare e pubblicare. Nessun effetto, nessuna dipendenza — lo usano sia l'app
(intervista/anteprima) sia il `codegen` (3.2+).

## Contenuto

- **`spec.ts`** — i tipi del modello: `Entity`/`Field` (con tipi `text…enum…reference`), `Role`,
  `Permission` (RBAC + row-level `scope`), `Page`, `AuthConfig`, e lo `Spec` completo. Più le costanti
  condivise (identificatori, tipi/azioni validi, nomi riservati al core).
- **`validateSpec(input)`** — validazione pura di uno spec arbitrario (`unknown`) con **errori
  strutturati** (`{ path, message }`), accumulati tutti insieme per la UI dell'intervista.
- **`applyOperation(spec, op)`** — editing **incrementale** (aggiungi/rimuovi/rinomina entità, campi,
  ruoli, pagine; cambia tipo; imposta permessi) che ritorna un nuovo spec + `warnings`, segnalando le
  **operazioni distruttive** (perdita dati/migrazione) prima della conferma. Il risultato è sempre
  ri-validato.

## Stato

Slice 3, parte 3.1 (fondazione del percorso CRUD). Rebuild requirements-first (FR3.3); il vecchio
`packages/shared` è solo idea-source. I layer di generazione (core sicuro + integrity, schema/API/UI)
sono in `@reasonance/codegen` (parti 3.2+).

## Test

`pnpm --filter @reasonance/shared test` — validazione (nomi riservati, duplicati, tipi, reference,
RBAC, pagine, auth) + operazioni (cascate, warning distruttivi, immutabilità).
