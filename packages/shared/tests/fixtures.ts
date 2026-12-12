import type { Spec } from '../src/spec';

/** Spec valido di riferimento per i test: due entità (con reference), RBAC, pagine, auth. */
export function validSpec(): Spec {
	return {
		specVersion: 1,
		name: 'gestione-clienti',
		label: 'Gestione clienti',
		entities: [
			{
				name: 'cliente',
				label: 'Cliente',
				labelPlural: 'Clienti',
				displayField: 'nome',
				fields: [
					{ name: 'nome', label: 'Nome', type: 'text', required: true },
					{ name: 'email', label: 'Email', type: 'email', unique: true },
					{ name: 'stato', label: 'Stato', type: 'enum', options: ['attivo', 'sospeso'] }
				]
			},
			{
				name: 'fattura',
				label: 'Fattura',
				labelPlural: 'Fatture',
				fields: [
					{ name: 'numero', label: 'Numero', type: 'text', required: true, unique: true },
					{ name: 'importo', label: 'Importo', type: 'number', required: true, min: 0 },
					{ name: 'cliente', label: 'Cliente', type: 'reference', refEntity: 'cliente' }
				]
			}
		],
		roles: [
			{ name: 'admin', label: 'Amministratore' },
			{ name: 'operatore', label: 'Operatore' }
		],
		permissions: [
			{ role: 'admin', entity: '*', actions: ['create', 'read', 'update', 'delete'] },
			{ role: 'operatore', entity: 'cliente', actions: ['read', 'update'], scope: 'all' },
			{ role: 'operatore', entity: 'fattura', actions: ['create', 'read'] }
		],
		pages: [
			{ name: 'clienti', label: 'Clienti', kind: 'list', entity: 'cliente' },
			{
				name: 'fatture',
				label: 'Fatture',
				kind: 'list',
				entity: 'fattura',
				roles: ['admin', 'operatore']
			},
			{ name: 'cruscotto', label: 'Cruscotto', kind: 'dashboard' }
		],
		auth: { strategy: 'email_password', adminRole: 'admin' }
	};
}
