/**
 * @reasonance/shared — il contratto `spec.json` del percorso CRUD: modello, validazione e
 * operazioni di editing incrementale. Nessun effetto, nessuna dipendenza: lo usano sia l'app
 * (intervista/anteprima) sia il codegen.
 */
export * from './spec';
export { validateSpec } from './validate';
export type { SpecError, SpecResult } from './validate';
export { applyOperation, OperationError } from './operations';
export type { Operation, Warning } from './operations';
