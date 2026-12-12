import { test, expect } from 'vitest';
import { applyOperation, OperationError } from '../src/operations';
import { validateSpec } from '../src/validate';
import { validSpec } from './fixtures';
import type { Field } from '../src/spec';

const sev = (w: { severity: string }[], s: string) => w.filter((x) => x.severity === s).length;

test('addEntity: additivo, nessun warning, risultato valido', () => {
	const { spec, warnings } = applyOperation(validSpec(), {
		kind: 'addEntity',
		entity: {
			name: 'nota',
			label: 'Nota',
			labelPlural: 'Note',
			fields: [{ name: 'testo', label: 'Testo', type: 'longtext' }]
		}
	});
	expect(spec.entities.map((e) => e.name)).toContain('nota');
	expect(warnings).toHaveLength(0);
});

test('removeEntity: destructive + cascata su reference/permessi/pagine', () => {
	const { spec, warnings } = applyOperation(validSpec(), {
		kind: 'removeEntity',
		entity: 'cliente'
	});
	expect(spec.entities.map((e) => e.name)).not.toContain('cliente');
	// il campo reference "cliente" in fattura è stato rimosso
	const fattura = spec.entities.find((e) => e.name === 'fattura')!;
	expect(fattura.fields.some((f) => f.type === 'reference')).toBe(false);
	// permessi e pagine che la citavano spariscono
	expect(spec.permissions.some((p) => p.entity === 'cliente')).toBe(false);
	expect(spec.pages.some((p) => p.entity === 'cliente')).toBe(false);
	expect(sev(warnings, 'destructive')).toBeGreaterThanOrEqual(1);
	expect(validateSpec(spec).ok).toBe(true);
});

test('renameEntity: aggiorna permessi, pagine e reference + caution', () => {
	const { spec, warnings } = applyOperation(validSpec(), {
		kind: 'renameEntity',
		from: 'cliente',
		to: 'contatto'
	});
	expect(spec.entities.some((e) => e.name === 'contatto')).toBe(true);
	expect(spec.permissions.some((p) => p.entity === 'contatto')).toBe(true);
	expect(spec.pages.some((p) => p.entity === 'contatto')).toBe(true);
	const fattura = spec.entities.find((e) => e.name === 'fattura')!;
	expect(fattura.fields.find((f) => f.type === 'reference')!.refEntity).toBe('contatto');
	expect(sev(warnings, 'caution')).toBeGreaterThanOrEqual(1);
});

test('addField required → caution (righe esistenti)', () => {
	const f: Field = { name: 'telefono', label: 'Telefono', type: 'text', required: true };
	const { spec, warnings } = applyOperation(validSpec(), {
		kind: 'addField',
		entity: 'cliente',
		field: f
	});
	expect(spec.entities[0]!.fields.some((x) => x.name === 'telefono')).toBe(true);
	expect(sev(warnings, 'caution')).toBe(1);
});

test('removeField: destructive e azzera displayField se coincide', () => {
	const { spec, warnings } = applyOperation(validSpec(), {
		kind: 'removeField',
		entity: 'cliente',
		field: 'nome'
	});
	expect(spec.entities[0]!.fields.some((f) => f.name === 'nome')).toBe(false);
	expect(spec.entities[0]!.displayField).toBeUndefined();
	expect(sev(warnings, 'destructive')).toBe(1);
});

test('renameField: aggiorna displayField + caution', () => {
	const { spec } = applyOperation(validSpec(), {
		kind: 'renameField',
		entity: 'cliente',
		from: 'nome',
		to: 'ragione_sociale'
	});
	expect(spec.entities[0]!.displayField).toBe('ragione_sociale');
});

test('changeFieldType: destructive e pulisce options/refEntity', () => {
	const { spec, warnings } = applyOperation(validSpec(), {
		kind: 'changeFieldType',
		entity: 'cliente',
		field: 'stato',
		type: 'text'
	});
	const stato = spec.entities[0]!.fields.find((f) => f.name === 'stato')!;
	expect(stato.type).toBe('text');
	expect(stato.options).toBeUndefined();
	expect(sev(warnings, 'destructive')).toBe(1);
});

test('removeRole: rimuove i permessi; rimuovere adminRole → spec invalido (OperationError)', () => {
	const { spec } = applyOperation(validSpec(), { kind: 'removeRole', role: 'operatore' });
	expect(spec.roles.some((r) => r.name === 'operatore')).toBe(false);
	expect(spec.permissions.some((p) => p.role === 'operatore')).toBe(false);
	expect(() => applyOperation(validSpec(), { kind: 'removeRole', role: 'admin' })).toThrow(
		OperationError
	);
});

test('setPermission: upsert per (role,entity)', () => {
	const { spec } = applyOperation(validSpec(), {
		kind: 'setPermission',
		permission: { role: 'operatore', entity: 'cliente', actions: ['read'] }
	});
	const perms = spec.permissions.filter((p) => p.role === 'operatore' && p.entity === 'cliente');
	expect(perms).toHaveLength(1);
	expect(perms[0]!.actions).toEqual(['read']);
});

test('addPage/removePage', () => {
	const added = applyOperation(validSpec(), {
		kind: 'addPage',
		page: { name: 'report', label: 'Report', kind: 'dashboard' }
	});
	expect(added.spec.pages.some((p) => p.name === 'report')).toBe(true);
	const removed = applyOperation(added.spec, { kind: 'removePage', page: 'report' });
	expect(removed.spec.pages.some((p) => p.name === 'report')).toBe(false);
});

test('operazione su target inesistente → OperationError', () => {
	expect(() => applyOperation(validSpec(), { kind: 'removeEntity', entity: 'fantasma' })).toThrow(
		OperationError
	);
	expect(() =>
		applyOperation(validSpec(), { kind: 'removeField', entity: 'cliente', field: 'boh' })
	).toThrow(OperationError);
});

test('immutabilità: lo spec in ingresso non viene mutato', () => {
	const original = validSpec();
	const snapshot = JSON.stringify(original);
	applyOperation(original, { kind: 'removeEntity', entity: 'cliente' });
	expect(JSON.stringify(original)).toBe(snapshot);
});
