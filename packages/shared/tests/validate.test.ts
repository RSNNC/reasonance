import { test, expect } from 'vitest';
import { validateSpec } from '../src/validate';
import { validSpec } from './fixtures';

/** Comodo: valida un clone mutato e ritorna i path d'errore. */
function errPaths(mutate: (s: Record<string, unknown>) => void): string[] {
	const s = structuredClone(validSpec()) as unknown as Record<string, unknown>;
	mutate(s);
	const r = validateSpec(s);
	return r.ok ? [] : r.errors.map((e) => e.path);
}

test('spec valido → ok con lo spec tipizzato', () => {
	const r = validateSpec(validSpec());
	expect(r.ok).toBe(true);
	if (r.ok) expect(r.spec.entities).toHaveLength(2);
});

test('non-oggetto → errore singolo', () => {
	expect(validateSpec(null).ok).toBe(false);
	expect(validateSpec('x').ok).toBe(false);
});

test('specVersion/name/label invalidi', () => {
	expect(errPaths((s) => (s.specVersion = 2))).toContain('specVersion');
	expect(errPaths((s) => (s.name = 'Nome NON slug'))).toContain('name');
	expect(errPaths((s) => (s.label = '  '))).toContain('label');
});

test('entità: nome riservato, duplicati, snake_case', () => {
	expect(errPaths((s) => ((s.entities as { name: string }[])[0]!.name = 'users'))).toContain(
		'entities[0].name'
	);
	expect(errPaths((s) => ((s.entities as { name: string }[])[1]!.name = 'cliente'))).toContain(
		'entities[1].name'
	);
	expect(errPaths((s) => ((s.entities as { name: string }[])[0]!.name = 'Cliente'))).toContain(
		'entities[0].name'
	);
});

test('campi: nome riservato, duplicato, tipo, enum senza options, reference inesistente, displayField', () => {
	const fieldOf = (s: Record<string, unknown>, e: number) =>
		(s.entities as { fields: Record<string, unknown>[] }[])[e]!.fields;
	expect(errPaths((s) => (fieldOf(s, 0)[0]!.name = 'id'))).toContain('entities[0].fields[0].name');
	expect(errPaths((s) => (fieldOf(s, 0)[1]!.name = 'nome'))).toContain(
		'entities[0].fields[1].name'
	);
	expect(errPaths((s) => (fieldOf(s, 0)[0]!.type = 'guid'))).toContain(
		'entities[0].fields[0].type'
	);
	expect(errPaths((s) => delete fieldOf(s, 0)[2]!.options)).toContain(
		'entities[0].fields[2].options'
	);
	expect(errPaths((s) => (fieldOf(s, 1)[2]!.refEntity = 'fantasma'))).toContain(
		'entities[1].fields[2].refEntity'
	);
	expect(
		errPaths((s) => ((s.entities as { displayField: string }[])[0]!.displayField = 'boh'))
	).toContain('entities[0].displayField');
});

test('ruoli: duplicati e snake_case', () => {
	expect(errPaths((s) => ((s.roles as { name: string }[])[1]!.name = 'admin'))).toContain(
		'roles[1].name'
	);
	expect(errPaths((s) => ((s.roles as { name: string }[])[0]!.name = 'Admin'))).toContain(
		'roles[0].name'
	);
});

test('permessi: role/entity/actions/scope', () => {
	const perm = (s: Record<string, unknown>, i: number) =>
		(s.permissions as Record<string, unknown>[])[i]!;
	expect(errPaths((s) => (perm(s, 1).role = 'inesistente'))).toContain('permissions[1].role');
	expect(errPaths((s) => (perm(s, 1).entity = 'fantasma'))).toContain('permissions[1].entity');
	expect(errPaths((s) => (perm(s, 1).actions = []))).toContain('permissions[1].actions');
	expect(errPaths((s) => (perm(s, 1).actions = ['nuke']))).toContain('permissions[1].actions');
	expect(errPaths((s) => (perm(s, 1).scope = 'sometimes'))).toContain('permissions[1].scope');
});

test('pagine: list senza entità, ruoli inesistenti, duplicati', () => {
	const page = (s: Record<string, unknown>, i: number) =>
		(s.pages as Record<string, unknown>[])[i]!;
	expect(errPaths((s) => delete page(s, 0).entity)).toContain('pages[0].entity');
	expect(errPaths((s) => (page(s, 1).roles = ['fantasma']))).toContain('pages[1].roles');
	expect(errPaths((s) => (page(s, 1).name = 'clienti'))).toContain('pages[1].name');
});

test('auth: strategia e adminRole', () => {
	expect(errPaths((s) => ((s.auth as Record<string, unknown>).strategy = 'oauth'))).toContain(
		'auth.strategy'
	);
	expect(errPaths((s) => ((s.auth as Record<string, unknown>).adminRole = 'nessuno'))).toContain(
		'auth.adminRole'
	);
});

test('accumula più errori insieme', () => {
	const r = validateSpec({ specVersion: 9, name: 'X', entities: [], roles: [] });
	expect(r.ok).toBe(false);
	if (!r.ok) expect(r.errors.length).toBeGreaterThan(2);
});
