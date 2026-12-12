/**
 * spec.ts — il modello `spec.json`: il contratto che descrive un'app gestionale (CRUD) da
 * generare e pubblicare. È la fonte di verità del percorso CRUD (FR3.2b/3.3): l'intervista
 * produce uno `Spec`, il codegen (3.2+) lo trasforma in schema/API/auth/UI.
 *
 * Solo tipi + costanti (nessun effetto). La validazione vive in `validate.ts`, l'editing
 * incrementale in `operations.ts`.
 */

/** Tipi di campo supportati (insieme MVP, estendibile). */
export type FieldType =
	| 'text'
	| 'longtext'
	| 'number'
	| 'integer'
	| 'boolean'
	| 'date'
	| 'datetime'
	| 'email'
	| 'enum'
	| 'reference';

/** Un campo di un'entità (→ colonna). */
export interface Field {
	/** Identificatore snake_case (nome colonna). */
	name: string;
	/** Etichetta leggibile. */
	label: string;
	type: FieldType;
	required?: boolean;
	unique?: boolean;
	/** Valori ammessi per `type: 'enum'`. */
	options?: string[];
	/** Entità referenziata per `type: 'reference'` (foreign key). */
	refEntity?: string;
	/** Limiti per numeri (valore) o testo (lunghezza). */
	min?: number;
	max?: number;
}

/** Un'entità di dominio (→ tabella). Il core aggiunge sempre id/created_at/updated_at. */
export interface Entity {
	/** Identificatore snake_case singolare (base del nome tabella). */
	name: string;
	label: string;
	labelPlural: string;
	fields: Field[];
	/** Campo usato per rappresentare una riga (liste, reference). Default: primo campo testo. */
	displayField?: string;
}

/** Un ruolo applicativo (RBAC). */
export interface Role {
	/** Identificatore snake_case (es. 'admin', 'operatore'). */
	name: string;
	label: string;
}

/** Azione CRUD soggetta a permesso. */
export type Action = 'create' | 'read' | 'update' | 'delete';

/** Permesso di un ruolo su un'entità (RBAC + opzionale row-level). */
export interface Permission {
	role: string;
	/** Nome entità, oppure `'*'` per tutte. */
	entity: string;
	actions: Action[];
	/** Ambito riga: 'all' (default) o 'own' (solo le righe possedute dall'utente). */
	scope?: 'all' | 'own';
}

export type PageKind = 'list' | 'detail' | 'dashboard';

/** Una pagina dell'area admin generata. */
export interface Page {
	/** Identificatore snake_case. */
	name: string;
	label: string;
	kind: PageKind;
	/** Entità gestita (per kind 'list'/'detail'). */
	entity?: string;
	/** Ruoli che vedono la pagina (default: tutti). */
	roles?: string[];
}

/** Configurazione di autenticazione dell'app generata. */
export interface AuthConfig {
	strategy: 'email_password';
	/** Ruolo del seed admin (deve esistere in `roles`). */
	adminRole: string;
}

/** La specifica completa di un'app gestionale. */
export interface Spec {
	specVersion: 1;
	/** Slug dell'app (subdomain-safe). */
	name: string;
	label: string;
	entities: Entity[];
	roles: Role[];
	permissions: Permission[];
	pages: Page[];
	auth: AuthConfig;
}

// ---- costanti condivise (usate da validate.ts e operations.ts) -------------

/** Identificatore snake_case: lettera minuscola iniziale, poi lettere/cifre/underscore. */
export const IDENT_RE = /^[a-z][a-z0-9_]*$/;

/** Slug subdomain-safe (come il gateway: kebab-case, max 63). */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Tipi di campo validi (per la validazione). */
export const FIELD_TYPES: readonly FieldType[] = [
	'text',
	'longtext',
	'number',
	'integer',
	'boolean',
	'date',
	'datetime',
	'email',
	'enum',
	'reference'
];

/** Azioni CRUD valide. */
export const ACTIONS: readonly Action[] = ['create', 'read', 'update', 'delete'];

/** Colonne riservate aggiunte dal core a ogni entità: l'utente non può ridefinirle. */
export const RESERVED_FIELD_NAMES: readonly string[] = ['id', 'created_at', 'updated_at'];

/** Nomi tabella riservati al core (auth/sessioni): non usabili come entità. */
export const RESERVED_ENTITY_NAMES: readonly string[] = [
	'user',
	'users',
	'session',
	'sessions',
	'role',
	'roles',
	'permission',
	'permissions'
];
