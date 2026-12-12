/**
 * validate.ts — validazione PURA di uno `spec.json` arbitrario (`unknown`), con errori
 * strutturati (path + messaggio in italiano). Accumula TUTTI gli errori, così la UI dell'intervista
 * (FR3.3) può mostrarli insieme. È la guardia prima di qualunque generazione/deploy.
 */
import {
	ACTIONS,
	FIELD_TYPES,
	IDENT_RE,
	RESERVED_ENTITY_NAMES,
	RESERVED_FIELD_NAMES,
	SLUG_RE,
	type Action,
	type Spec
} from './spec';

export interface SpecError {
	/** Percorso del problema, es. `entities[1].fields[0].name`. */
	path: string;
	message: string;
}

export type SpecResult = { ok: true; spec: Spec } | { ok: false; errors: SpecError[] };

const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isArr = (v: unknown): v is unknown[] => Array.isArray(v);

class Errors {
	readonly list: SpecError[] = [];
	add(path: string, message: string): void {
		this.list.push({ path, message });
	}
}

/** Valida un campo. */
function checkField(
	e: Errors,
	path: string,
	field: unknown,
	entityNames: Set<string>,
	seen: Set<string>
): void {
	if (!isObj(field)) {
		e.add(path, 'Il campo deve essere un oggetto.');
		return;
	}
	const name = field.name;
	if (!isStr(name) || !IDENT_RE.test(name)) {
		e.add(`${path}.name`, 'Nome campo non valido (snake_case: lettera iniziale, poi a-z 0-9 _).');
	} else if (RESERVED_FIELD_NAMES.includes(name)) {
		e.add(`${path}.name`, `"${name}" è riservato al core (id/created_at/updated_at).`);
	} else if (seen.has(name)) {
		e.add(`${path}.name`, `Campo duplicato "${name}" nell'entità.`);
	} else {
		seen.add(name);
	}
	if (!isStr(field.label) || field.label.trim() === '') {
		e.add(`${path}.label`, 'Etichetta del campo obbligatoria.');
	}
	const type = field.type;
	if (!isStr(type) || !FIELD_TYPES.includes(type as never)) {
		e.add(`${path}.type`, `Tipo non valido. Ammessi: ${FIELD_TYPES.join(', ')}.`);
		return;
	}
	if (type === 'enum') {
		const options = field.options;
		if (!isArr(options) || options.length === 0 || !options.every(isStr)) {
			e.add(`${path}.options`, 'Un campo enum richiede `options` (lista di stringhe non vuota).');
		}
	}
	if (type === 'reference') {
		const ref = field.refEntity;
		if (!isStr(ref) || !entityNames.has(ref)) {
			e.add(`${path}.refEntity`, "Un campo reference deve puntare a un'entità esistente.");
		}
	}
}

/** Valida un'entità (struttura + campi). */
function checkEntity(e: Errors, path: string, entity: unknown, entityNames: Set<string>): void {
	if (!isObj(entity)) {
		e.add(path, "L'entità deve essere un oggetto.");
		return;
	}
	for (const k of ['label', 'labelPlural'] as const) {
		if (!isStr(entity[k]) || (entity[k] as string).trim() === '') {
			e.add(`${path}.${k}`, `"${k}" obbligatorio.`);
		}
	}
	const fields = entity.fields;
	if (!isArr(fields) || fields.length === 0) {
		e.add(`${path}.fields`, 'Almeno un campo è richiesto.');
		return;
	}
	const seen = new Set<string>();
	fields.forEach((f, i) => checkField(e, `${path}.fields[${i}]`, f, entityNames, seen));
	const display = entity.displayField;
	if (display !== undefined && (!isStr(display) || !seen.has(display))) {
		e.add(`${path}.displayField`, 'displayField deve essere il nome di un campo esistente.');
	}
}

export function validateSpec(input: unknown): SpecResult {
	const e = new Errors();
	if (!isObj(input))
		return { ok: false, errors: [{ path: '', message: 'Lo spec deve essere un oggetto.' }] };

	if (input.specVersion !== 1) e.add('specVersion', 'specVersion deve essere 1.');
	if (!isStr(input.name) || !SLUG_RE.test(input.name)) {
		e.add('name', 'name deve essere uno slug subdomain-safe (a-z 0-9 -, max 63).');
	}
	if (!isStr(input.label) || input.label.trim() === '') e.add('label', 'label obbligatorio.');

	// Entità: prima raccogli i nomi (per validare i reference), poi valida in profondità.
	const entityNames = new Set<string>();
	const entities = input.entities;
	if (!isArr(entities) || entities.length === 0) {
		e.add('entities', "Almeno un'entità è richiesta.");
	} else {
		entities.forEach((ent, i) => {
			const n = isObj(ent) ? ent.name : undefined;
			if (!isStr(n) || !IDENT_RE.test(n)) {
				e.add(`entities[${i}].name`, 'Nome entità non valido (snake_case).');
			} else if (RESERVED_ENTITY_NAMES.includes(n)) {
				e.add(`entities[${i}].name`, `"${n}" è riservato al core (auth/sessioni).`);
			} else if (entityNames.has(n)) {
				e.add(`entities[${i}].name`, `Entità duplicata "${n}".`);
			} else {
				entityNames.add(n);
			}
		});
		entities.forEach((ent, i) => checkEntity(e, `entities[${i}]`, ent, entityNames));
	}

	// Ruoli.
	const roleNames = new Set<string>();
	const roles = input.roles;
	if (!isArr(roles) || roles.length === 0) {
		e.add('roles', 'Almeno un ruolo è richiesto.');
	} else {
		roles.forEach((r, i) => {
			const n = isObj(r) ? r.name : undefined;
			if (!isStr(n) || !IDENT_RE.test(n))
				e.add(`roles[${i}].name`, 'Nome ruolo non valido (snake_case).');
			else if (roleNames.has(n)) e.add(`roles[${i}].name`, `Ruolo duplicato "${n}".`);
			else roleNames.add(n);
			if (isObj(r) && (!isStr(r.label) || r.label.trim() === '')) {
				e.add(`roles[${i}].label`, 'Etichetta del ruolo obbligatoria.');
			}
		});
	}

	// Permessi.
	const permissions = input.permissions;
	if (permissions !== undefined && !isArr(permissions)) {
		e.add('permissions', 'permissions deve essere una lista.');
	} else if (isArr(permissions)) {
		permissions.forEach((p, i) => {
			if (!isObj(p)) {
				e.add(`permissions[${i}]`, 'Il permesso deve essere un oggetto.');
				return;
			}
			if (!isStr(p.role) || !roleNames.has(p.role)) {
				e.add(`permissions[${i}].role`, 'role deve essere un ruolo esistente.');
			}
			if (!isStr(p.entity) || (p.entity !== '*' && !entityNames.has(p.entity))) {
				e.add(`permissions[${i}].entity`, 'entity deve essere "*" o un\'entità esistente.');
			}
			if (
				!isArr(p.actions) ||
				p.actions.length === 0 ||
				!p.actions.every((a) => ACTIONS.includes(a as Action))
			) {
				e.add(
					`permissions[${i}].actions`,
					`actions deve essere un sottoinsieme non vuoto di: ${ACTIONS.join(', ')}.`
				);
			}
			if (p.scope !== undefined && p.scope !== 'all' && p.scope !== 'own') {
				e.add(`permissions[${i}].scope`, "scope deve essere 'all' o 'own'.");
			}
		});
	}

	// Pagine.
	const pages = input.pages;
	const pageNames = new Set<string>();
	if (pages !== undefined && !isArr(pages)) {
		e.add('pages', 'pages deve essere una lista.');
	} else if (isArr(pages)) {
		pages.forEach((p, i) => {
			if (!isObj(p)) {
				e.add(`pages[${i}]`, 'La pagina deve essere un oggetto.');
				return;
			}
			if (!isStr(p.name) || !IDENT_RE.test(p.name))
				e.add(`pages[${i}].name`, 'Nome pagina non valido (snake_case).');
			else if (pageNames.has(p.name)) e.add(`pages[${i}].name`, `Pagina duplicata "${p.name}".`);
			else pageNames.add(p.name);
			if (p.kind !== 'list' && p.kind !== 'detail' && p.kind !== 'dashboard') {
				e.add(`pages[${i}].kind`, "kind deve essere 'list', 'detail' o 'dashboard'.");
			}
			if (
				(p.kind === 'list' || p.kind === 'detail') &&
				(!isStr(p.entity) || !entityNames.has(p.entity))
			) {
				e.add(`pages[${i}].entity`, "Le pagine list/detail richiedono un'entità esistente.");
			}
			if (
				p.roles !== undefined &&
				(!isArr(p.roles) || !p.roles.every((r) => isStr(r) && roleNames.has(r)))
			) {
				e.add(`pages[${i}].roles`, 'roles deve elencare ruoli esistenti.');
			}
		});
	}

	// Auth.
	const auth = input.auth;
	if (!isObj(auth)) {
		e.add('auth', 'auth obbligatorio.');
	} else {
		if (auth.strategy !== 'email_password')
			e.add('auth.strategy', "Unica strategia supportata: 'email_password'.");
		if (!isStr(auth.adminRole) || !roleNames.has(auth.adminRole)) {
			e.add('auth.adminRole', 'adminRole deve essere un ruolo esistente.');
		}
	}

	if (e.list.length > 0) return { ok: false, errors: e.list };
	return { ok: true, spec: input as unknown as Spec };
}
