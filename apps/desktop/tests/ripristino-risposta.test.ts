import { test, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Turno from '../src/lib/interfaccia/conversazione/Turno.svelte';
import type { UiMessage } from '../src/lib/chat/types';

// #353 — «Torna a prima di questa risposta» fra i comandi della risposta, nel margine del turno (design system): con i
// file cambiati e senza (un comando nel terminale); mai mentre lavora.

const conFile = (): UiMessage =>
	({
		id: 'm1',
		role: 'assistant',
		at: 1,
		blocks: [
			{
				kind: 'tool_use',
				id: 'w1',
				toolName: 'Write',
				input: { file_path: '/p/negozio/index.html', content: 'a\nb\n' },
				toolUseId: 'w1',
				at: 1
			},
			{ kind: 'tool_result', id: 'w1r', output: 'ok', isError: false, toolUseId: 'w1', at: 2 },
			{ kind: 'text', id: 't1', role: 'assistant', sentences: ['Ho creato la pagina.'], draft: '' }
		],
		ripristino: { punto: '1730000000000-001', cambiati: 1 }
	}) as UiMessage;

const soloTesto = (): UiMessage => ({
	id: 'm2',
	role: 'assistant',
	at: 1,
	blocks: [
		{
			kind: 'text',
			id: 't1',
			role: 'assistant',
			sentences: ['Ho tolto la cartella vecchia.'],
			draft: ''
		}
	],
	ripristino: { punto: '1730000000000-002', cambiati: 3 }
});

const nome = 'Torna a prima di questa risposta';

test('fra i comandi della risposta, nel margine del turno; il clic chiede di tornare', async () => {
	const onTornaPrima = vi.fn();
	const screen = await render(Turno, { risposta: conFile(), nomeAi: 'Claude', onTornaPrima });
	const pulsante = screen.getByRole('button', { name: nome });
	expect(pulsante.element().closest('.turno__azioni')).not.toBeNull();
	(pulsante.element() as HTMLElement).focus();
	await expect.element(pulsante).toBeVisible();
	await pulsante.click();
	expect(onTornaPrima).toHaveBeenCalledOnce();
});

test('senza file nella risposta (un comando nel terminale), lo stesso posto', async () => {
	const screen = await render(Turno, {
		risposta: soloTesto(),
		nomeAi: 'Claude',
		onTornaPrima: () => {}
	});
	const pulsante = screen.getByRole('button', { name: nome });
	expect(pulsante.element().closest('.turno__azioni')).not.toBeNull();
});

test('mentre lavora, o senza punto, il pulsante non c’è', async () => {
	const lavora = await render(Turno, {
		risposta: conFile(),
		inCorso: true,
		nomeAi: 'Claude',
		onTornaPrima: () => {}
	});
	expect(lavora.getByRole('button', { name: nome }).all()).toHaveLength(0);
	lavora.unmount();
	const senza = await render(Turno, { risposta: conFile(), nomeAi: 'Claude' });
	expect(senza.getByRole('button', { name: nome }).all()).toHaveLength(0);
});

// La riga del ritorno non sta più dentro il turno tornato indietro: è una riga della conversazione, nell'ordine del tempo
// (percorso, `.evento-riga`, revisione estetica c P6). La provano `e2e/ripristino.spec.ts` e la suite personas.
test('il turno tornato indietro non porta più la riga del ritorno', async () => {
	const screen = await render(Turno, { risposta: conFile(), nomeAi: 'Claude' });
	expect(screen.container.querySelector('.evento-riga')).toBeNull();
	expect(screen.container.querySelector('.tornato')).toBeNull();
});

// D15: la cartella troppo grande per il punto di ripristino si dice nel turno che parte senza, una volta (c P14)
test('la cartella troppo grande: il turno lo dice, e solo se è il primo che lo dice', async () => {
	const msg = { ...conFile(), senzaPunto: 'la cartella ha più di 100.000 file' } as UiMessage;
	delete (msg as { ripristino?: unknown }).ripristino;
	const dice = await render(Turno, { risposta: msg, nomeAi: 'Claude', senzaPunto: true });
	await expect
		.element(
			dice.getByText(
				'Questa cartella è troppo grande per tornare indietro. Claude lavora lo stesso, ma questa volta non potrai tornare a prima.'
			)
		)
		.toBeVisible();
	dice.unmount();
	const tace = await render(Turno, { risposta: msg, nomeAi: 'Claude', senzaPunto: false });
	expect(tace.container.querySelector('.turno__nota')).toBeNull();
});

// un comando nel terminale non dice quali file tocca: «Che cosa ha fatto» conta quelli del punto di ripristino, come la
// storia della chat (prima diceva «0 file» accanto a «3 file cambiati», trovato con la #381 sull'app vera)
test('i file cambiati da un comando si contano dal punto di ripristino', async () => {
	const msg: UiMessage = {
		id: 'm3',
		role: 'assistant',
		at: 1,
		blocks: [
			{
				kind: 'tool_use',
				id: 'c1',
				toolName: 'Bash',
				input: { command: "printf 'x' > index.html && rm vecchio.txt && printf 'y' > nuovo.txt" },
				toolUseId: 'c1',
				at: 1
			},
			{ kind: 'tool_result', id: 'c1r', output: '', isError: false, toolUseId: 'c1', at: 2 },
			{ kind: 'text', id: 't1', role: 'assistant', sentences: ['Fatto.'], draft: '' }
		],
		ripristino: { punto: '1730000000000-003', cambiati: 3 }
	} as UiMessage;
	const screen = await render(Turno, { risposta: msg, nomeAi: 'Claude', modello: 'Opus 5.5' });
	const dettaglio = screen.container.querySelector('.dettaglio')!;
	expect(dettaglio.textContent?.replace(/\s+/g, ' ')).toMatch(/1 azione, 3 file/);
	expect(dettaglio.textContent).toContain('Claude · Opus 5.5');
});
