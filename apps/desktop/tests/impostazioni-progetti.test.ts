import { test, expect } from 'vitest';

// Impostazioni → I tuoi progetti (`interfaccia/impostazioni/ImpProgetti.svelte`): dove nascono le cartelle delle chat.
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import ImpProgetti from '../src/lib/interfaccia/impostazioni/ImpProgetti.svelte';
import type { ProjectClient } from '../src/lib/project/project-client';

function client(over: Partial<ProjectClient> = {}): ProjectClient {
	return {
		getRoot: over.getRoot ?? (async () => '/home/dev/.local/share/reasonance/projects'),
		getDefaultRoot:
			over.getDefaultRoot ?? (async () => '/home/dev/.local/share/reasonance/projects'),
		setRoot: over.setRoot ?? (async () => {}),
		pickFolder: over.pickFolder ?? (async () => null),
		rename: over.rename ?? (async () => '')
	};
}

test('mostra la cartella dei progetti corrente; zero violazioni a11y', async () => {
	const screen = await render(ImpProgetti, { client: client() });
	await expect.element(screen.getByText('Cartella dei progetti')).toBeInTheDocument();
	await expect
		.element(screen.getByText('/home/dev/.local/share/reasonance/projects'))
		.toBeInTheDocument();
	await expectNoA11yViolations(document.body);
});

test('cambia cartella: usa il path scelto e lo mostra', async () => {
	let saved = '';
	const screen = await render(ImpProgetti, {
		client: client({
			pickFolder: async () => '/mnt/lavoro/reasonance',
			setRoot: async (r) => {
				saved = r;
			}
		})
	});
	await screen.getByRole('button', { name: 'Cambia…' }).click();
	expect(saved).toBe('/mnt/lavoro/reasonance');
	await expect.element(screen.getByText('/mnt/lavoro/reasonance')).toBeInTheDocument();
	await expect.element(screen.getByText('Cartella dei progetti aggiornata.')).toBeInTheDocument();
});

test('annulla la scelta cartella: nessuna modifica', async () => {
	let called = false;
	const screen = await render(ImpProgetti, {
		client: client({
			pickFolder: async () => null, // utente annulla il dialog
			setRoot: async () => {
				called = true;
			}
		})
	});
	await screen.getByRole('button', { name: 'Cambia…' }).click();
	expect(called).toBe(false);
});

test('ripristina predefinita: svuota la radice e rilegge il default', async () => {
	const calls: string[] = [];
	const screen = await render(ImpProgetti, {
		client: client({
			getRoot: async () => (calls.length ? '/default/dopo/reset' : '/scelta/utente'),
			setRoot: async (r) => {
				calls.push(r);
			}
		})
	});
	await expect.element(screen.getByText('/scelta/utente')).toBeInTheDocument();
	await screen.getByRole('button', { name: 'Rimetti quella predefinita' }).click();
	expect(calls).toContain(''); // reset = radice vuota
	await expect.element(screen.getByText('/default/dopo/reset')).toBeInTheDocument();
	await expect.element(screen.getByText('Rimessa la cartella predefinita.')).toBeInTheDocument();
});

test('un errore del disco si dice (role=alert), la cartella mostrata non cambia', async () => {
	const screen = await render(ImpProgetti, {
		client: client({
			pickFolder: async () => '/sola/lettura',
			setRoot: async () => {
				throw new Error('permesso negato');
			}
		})
	});
	await screen.getByRole('button', { name: 'Cambia…' }).click();
	const avviso = screen.getByText(
		/Non sono riuscito a cambiare la cartella dei progetti: permesso negato/
	);
	await expect.element(avviso).toBeInTheDocument();
	expect(avviso.element().closest('[role="alert"]')).not.toBeNull();
	await expect
		.element(screen.getByText('/home/dev/.local/share/reasonance/projects'))
		.toBeInTheDocument();
});

test('#349 il selettore del sistema non si apre: Impostazioni lo dice (role=alert) e la cartella non cambia', async () => {
	let impostata = false;
	const screen = await render(ImpProgetti, {
		client: client({
			pickFolder: async () => {
				throw new Error('nessun selettore di cartelle sul sistema');
			},
			setRoot: async () => {
				impostata = true;
			}
		})
	});
	await screen.getByRole('button', { name: 'Cambia…' }).click();
	const avviso = screen.getByText(
		/Non sono riuscito a cambiare la cartella dei progetti: nessun selettore di cartelle sul sistema/
	);
	await expect.element(avviso).toBeInTheDocument();
	expect(avviso.element().closest('[role="alert"]')).not.toBeNull();
	expect(impostata).toBe(false);
});

test('fuori dall’app desktop (senza client) lo dice, e non offre pulsanti', async () => {
	const screen = await render(ImpProgetti);
	await expect.element(screen.getByText(/Si sceglie nell'app desktop/)).toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Cambia…' }).query()).toBeNull();
});

// #392: «Rimetti quella predefinita» si offre solo quando la cartella non è già la predefinita.
test('la cartella è già la predefinita: «Rimetti quella predefinita» non c’è', async () => {
	const screen = await render(ImpProgetti, { client: client() });
	await expect.element(screen.getByRole('button', { name: 'Cambia…' })).toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Rimetti quella predefinita' }).query()).toBeNull();
});

test('un’altra cartella: il comando c’è; rimessa la predefinita sparisce e il fuoco va a «Cambia…»', async () => {
	let radice = '/scelta/utente';
	const screen = await render(ImpProgetti, {
		client: client({
			getRoot: async () => radice,
			setRoot: async (r) => {
				if (r === '') radice = '/home/dev/.local/share/reasonance/projects';
			}
		})
	});
	const rimetti = screen.getByRole('button', { name: 'Rimetti quella predefinita' });
	await expect.element(rimetti).toBeInTheDocument();
	await rimetti.click();
	await expect.element(screen.getByText('Rimessa la cartella predefinita.')).toBeInTheDocument();
	expect(screen.getByRole('button', { name: 'Rimetti quella predefinita' }).query()).toBeNull();
	await expect.element(screen.getByRole('button', { name: 'Cambia…' })).toHaveFocus();
});

test('cambiata la cartella dalla finestra, il comando compare', async () => {
	const screen = await render(ImpProgetti, {
		client: client({ pickFolder: async () => '/mnt/lavoro/reasonance' })
	});
	expect(screen.getByRole('button', { name: 'Rimetti quella predefinita' }).query()).toBeNull();
	await screen.getByRole('button', { name: 'Cambia…' }).click();
	await expect
		.element(screen.getByRole('button', { name: 'Rimetti quella predefinita' }))
		.toBeInTheDocument();
});

test('se non si sa qual è la predefinita, il comando resta offerto come prima', async () => {
	const screen = await render(ImpProgetti, {
		client: client({
			getDefaultRoot: async () => {
				throw new Error('non si sa');
			}
		})
	});
	await expect
		.element(screen.getByRole('button', { name: 'Rimetti quella predefinita' }))
		.toBeInTheDocument();
});
