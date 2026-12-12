/**
 * operations.ts — editing INCREMENTALE dello `spec.json` (FR3.3): ogni operazione produce un
 * nuovo spec (immutabile in ingresso) + dei `warnings`, segnalando le **operazioni distruttive**
 * (perdita di dati / migrazione) prima che l'utente confermi. Il risultato è sempre ri-validato:
 * un'operazione che produrrebbe uno spec non valido fallisce con `OperationError`.
 */
import type { Entity, Field, FieldType, Page, Permission, Role, Spec } from './spec';
import { validateSpec, type SpecError } from './validate';

export type Operation =
	| { kind: 'addEntity'; entity: Entity }
	| { kind: 'removeEntity'; entity: string }
	| { kind: 'renameEntity'; from: string; to: string; label?: string; labelPlural?: string }
	| { kind: 'addField'; entity: string; field: Field }
	| { kind: 'removeField'; entity: string; field: string }
	| { kind: 'renameField'; entity: string; from: string; to: string }
	| { kind: 'changeFieldType'; entity: string; field: string; type: FieldType }
	| { kind: 'addRole'; role: Role }
	| { kind: 'removeRole'; role: string }
	| { kind: 'setPermission'; permission: Permission }
	| { kind: 'addPage'; page: Page }
	| { kind: 'removePage'; page: string };

export interface Warning {
	/** 'destructive' = perdita di dati irreversibile; 'caution' = migrazione/impatto da rivedere. */
	severity: 'destructive' | 'caution';
	message: string;
}

export class OperationError extends Error {
	readonly errors: SpecError[];
	constructor(message: string, errors: SpecError[] = []) {
		super(message);
		this.name = 'OperationError';
		this.errors = errors;
	}
}

function findEntity(spec: Spec, name: string): Entity {
	const ent = spec.entities.find((e) => e.name === name);
	if (!ent) throw new OperationError(`Entità "${name}" non trovata.`);
	return ent;
}

export function applyOperation(spec: Spec, op: Operation): { spec: Spec; warnings: Warning[] } {
	const next = structuredClone(spec);
	const warnings: Warning[] = [];

	switch (op.kind) {
		case 'addEntity':
			next.entities.push(op.entity);
			break;

		case 'removeEntity': {
			findEntity(next, op.entity);
			next.entities = next.entities.filter((e) => e.name !== op.entity);
			const perms = next.permissions.length;
			next.permissions = next.permissions.filter((p) => p.entity !== op.entity);
			next.pages = next.pages.filter((p) => p.entity !== op.entity);
			// Campi reference che puntavano all'entità rimossa → rimossi (altrimenti spec invalido).
			for (const e of next.entities) {
				const before = e.fields.length;
				e.fields = e.fields.filter((f) => !(f.type === 'reference' && f.refEntity === op.entity));
				if (e.fields.length !== before)
					warnings.push({
						severity: 'caution',
						message: `Rimossi i riferimenti a "${op.entity}" in "${e.name}".`
					});
			}
			warnings.push({
				severity: 'destructive',
				message: `Rimuovere l'entità "${op.entity}" cancella la sua tabella e tutti i suoi dati.`
			});
			if (perms !== next.permissions.length)
				warnings.push({
					severity: 'caution',
					message: `Rimossi i permessi collegati a "${op.entity}".`
				});
			break;
		}

		case 'renameEntity': {
			const ent = findEntity(next, op.from);
			if (op.to !== op.from && next.entities.some((e) => e.name === op.to))
				throw new OperationError(`Esiste già un'entità "${op.to}".`);
			ent.name = op.to;
			if (op.label !== undefined) ent.label = op.label;
			if (op.labelPlural !== undefined) ent.labelPlural = op.labelPlural;
			for (const p of next.permissions) if (p.entity === op.from) p.entity = op.to;
			for (const p of next.pages) if (p.entity === op.from) p.entity = op.to;
			for (const e of next.entities)
				for (const f of e.fields)
					if (f.type === 'reference' && f.refEntity === op.from) f.refEntity = op.to;
			warnings.push({
				severity: 'caution',
				message: `Rinominare "${op.from}" → "${op.to}" comporta la migrazione della tabella.`
			});
			break;
		}

		case 'addField': {
			const ent = findEntity(next, op.entity);
			ent.fields.push(op.field);
			if (op.field.required)
				warnings.push({
					severity: 'caution',
					message: `Il campo obbligatorio "${op.field.name}" richiede un valore per le righe esistenti.`
				});
			break;
		}

		case 'removeField': {
			const ent = findEntity(next, op.entity);
			if (!ent.fields.some((f) => f.name === op.field))
				throw new OperationError(`Campo "${op.field}" non trovato in "${op.entity}".`);
			ent.fields = ent.fields.filter((f) => f.name !== op.field);
			if (ent.displayField === op.field) delete ent.displayField;
			warnings.push({
				severity: 'destructive',
				message: `Rimuovere il campo "${op.field}" cancella i suoi dati in "${op.entity}".`
			});
			break;
		}

		case 'renameField': {
			const ent = findEntity(next, op.entity);
			const field = ent.fields.find((f) => f.name === op.from);
			if (!field) throw new OperationError(`Campo "${op.from}" non trovato in "${op.entity}".`);
			if (op.to !== op.from && ent.fields.some((f) => f.name === op.to))
				throw new OperationError(`Esiste già un campo "${op.to}" in "${op.entity}".`);
			field.name = op.to;
			if (ent.displayField === op.from) ent.displayField = op.to;
			warnings.push({
				severity: 'caution',
				message: `Rinominare il campo "${op.from}" → "${op.to}" comporta la migrazione della colonna.`
			});
			break;
		}

		case 'changeFieldType': {
			const ent = findEntity(next, op.entity);
			const field = ent.fields.find((f) => f.name === op.field);
			if (!field) throw new OperationError(`Campo "${op.field}" non trovato in "${op.entity}".`);
			field.type = op.type;
			if (op.type !== 'enum') delete field.options;
			if (op.type !== 'reference') delete field.refEntity;
			warnings.push({
				severity: 'destructive',
				message: `Cambiare il tipo di "${op.field}" può causare perdita/conversione dei dati esistenti.`
			});
			break;
		}

		case 'addRole':
			next.roles.push(op.role);
			break;

		case 'removeRole': {
			if (!next.roles.some((r) => r.name === op.role))
				throw new OperationError(`Ruolo "${op.role}" non trovato.`);
			next.roles = next.roles.filter((r) => r.name !== op.role);
			const before = next.permissions.length;
			next.permissions = next.permissions.filter((p) => p.role !== op.role);
			next.pages = next.pages.map((p) =>
				p.roles ? { ...p, roles: p.roles.filter((r) => r !== op.role) } : p
			);
			warnings.push({
				severity: 'destructive',
				message: `Rimuovere il ruolo "${op.role}" elimina i permessi collegati.`
			});
			if (before === next.permissions.length && next.auth.adminRole !== op.role)
				warnings.push({
					severity: 'caution',
					message: `Il ruolo "${op.role}" non aveva permessi.`
				});
			break;
		}

		case 'setPermission': {
			const idx = next.permissions.findIndex(
				(p) => p.role === op.permission.role && p.entity === op.permission.entity
			);
			if (idx >= 0) next.permissions[idx] = op.permission;
			else next.permissions.push(op.permission);
			break;
		}

		case 'addPage':
			next.pages.push(op.page);
			break;

		case 'removePage': {
			if (!next.pages.some((p) => p.name === op.page))
				throw new OperationError(`Pagina "${op.page}" non trovata.`);
			next.pages = next.pages.filter((p) => p.name !== op.page);
			break;
		}
	}

	const result = validateSpec(next);
	if (!result.ok)
		throw new OperationError("L'operazione produrrebbe uno spec non valido.", result.errors);
	return { spec: result.spec, warnings };
}
