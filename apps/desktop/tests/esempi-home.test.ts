import { test, expect, beforeEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import type { Adapter } from '@reasonance/transport-contract';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import { campo, animazioniFinite } from './aiuti/chat';

// #309 — gli esempi della casa («Per cominciare», design system): tre lavori diversi che riempiono la domanda e NON
// inviano; con la tastiera come col mouse; spariscono dal primo messaggio; a norma.

beforeEach(async () => {
	await page.viewport(1280, 800);
});

function adapterContato() {
	const inviati: string[] = [];
	const adapter: Adapter = {
		send: async (o) => {
			inviati.push(o.prompt);
			return 's1';
		},
		stop: async () => {},
		interrupt: async () => {},
		onEvent: () => () => {}
	};
	return { adapter, inviati };
}

test('un esempio mette la frase nella domanda, ci porta il cursore, e non invia niente', async () => {
	const { adapter, inviati } = adapterContato();
	const screen = await render(Conversazione, { adapter });
	await screen.getByRole('button', { name: 'Riordina le foto di una cartella' }).click();
	await expect
		.element(campo(screen))
		.toHaveValue(
			'Nella cartella Foto delle vacanze metti le foto in cartelle per mese e rinominale con la data.'
		);
	await expect.element(campo(screen)).toHaveFocus();
	await userEvent.keyboard(' Grazie');
	await expect
		.element(campo(screen))
		.toHaveValue(
			'Nella cartella Foto delle vacanze metti le foto in cartelle per mese e rinominale con la data. Grazie'
		);
	expect(inviati).toEqual([]);
});

test('gli esempi si usano anche da tastiera, e sono un elenco con un nome', async () => {
	const { adapter } = adapterContato();
	const screen = await render(Conversazione, { adapter });
	await expect.element(screen.getByRole('list', { name: 'Per cominciare' })).toBeInTheDocument();
	(
		screen
			.getByRole('button', { name: 'Fai i conti dal file della banca' })
			.element() as HTMLElement
	).focus();
	await userEvent.keyboard('{Enter}');
	await expect
		.element(campo(screen))
		.toHaveValue(
			'Dal file della banca dividimi le spese per mese e per categoria, e fammi un grafico.'
		);
	await animazioniFinite();
	await expectNoA11yViolations(document.body);
});

test('dal primo messaggio gli esempi non ci sono più: servono solo alla chat vuota', async () => {
	const { adapter, inviati } = adapterContato();
	const screen = await render(Conversazione, { adapter });
	await screen.getByRole('button', { name: 'Una pagina per il negozio' }).click();
	await userEvent.keyboard('{Enter}');
	await expect
		.poll(() => inviati)
		.toEqual(['Fammi una pagina per il mio negozio: orari, prezzi e come prenotare.']);
	await expect
		.element(screen.getByRole('list', { name: 'Per cominciare' }))
		.not.toBeInTheDocument();
});
