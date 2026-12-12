import { test, expect, beforeEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Domanda from '../src/lib/interfaccia/campo/Campo.svelte';
import type { DocAttachment } from '../src/lib/chat/attachments';
import type { ImageAttachment } from '@reasonance/transport-contract';
import { propDomanda } from './aiuti/chat';

beforeEach(async () => {
	await page.viewport(1280, 800);
});

// #58: gli allegati della domanda. La graffetta apre la scelta dei file; un file di testo diventa una pillola e arriva
// all'invio come documento (poi la chat lo piega nel messaggio). Esercita la catena vera: classifyFile → aggiungiFile →
// la pillola → l'invio.

function scegli(file: File) {
	const input = document.querySelector('input[type="file"]') as HTMLInputElement;
	expect(input).toBeTruthy();
	const dt = new DataTransfer();
	dt.items.add(file);
	input.files = dt.files;
	input.dispatchEvent(new Event('change', { bubbles: true }));
}

test('#58 un file di testo diventa una pillola e arriva all’invio come documento di testo', async () => {
	let inviato: { testo: string; documenti: DocAttachment[] } | undefined;
	const screen = await render(
		Domanda,
		propDomanda({
			onInvia: (testo: string, _i: unknown[], documenti: DocAttachment[]) =>
				(inviato = { testo, documenti }),
			canAttach: true,
			canAttachPdf: false
		})
	);
	scegli(new File(['ciao dal file'], 'note.txt', { type: 'text/plain' }));

	await expect.element(screen.getByRole('list', { name: 'Gli allegati' })).toBeInTheDocument();
	await expect.element(screen.getByText('note.txt')).toBeInTheDocument();
	// la × lo toglierebbe: ha il nome del file
	await expect
		.element(screen.getByRole('button', { name: 'Togli il file note.txt' }))
		.toBeVisible();

	await screen.getByRole('button', { name: 'Invia' }).click();
	expect(inviato?.documenti?.[0]).toMatchObject({
		kind: 'text',
		name: 'note.txt',
		text: 'ciao dal file'
	});
	// dopo l'invio la domanda è vuota, allegati compresi
	await expect.element(screen.getByRole('list', { name: 'Gli allegati' })).not.toBeInTheDocument();
});

test('#58 un tipo non gestito non diventa un allegato e lo si dice', async () => {
	const screen = await render(Domanda, propDomanda({ canAttach: true, canAttachPdf: false }));
	scegli(new File(['PK...'], 'archivio.zip', { type: 'application/zip' }));

	await expect.element(screen.getByText('archivio.zip')).not.toBeInTheDocument();
	await expect
		.element(screen.getByRole('status'))
		.toMatchTextContent('Tipo di file non supportato');
	await expect.element(screen.getByRole('button', { name: 'Invia' })).toBeDisabled();
});

test('#58 il modello che non legge le immagini: l’immagine non entra, e lo si dice (niente allegato fantasma)', async () => {
	let immagini: ImageAttachment[] | undefined;
	const screen = await render(
		Domanda,
		propDomanda({
			canAttach: false,
			onInvia: (_t: string, i: ImageAttachment[]) => (immagini = i)
		})
	);
	// 1×1 PNG
	const png = Uint8Array.from(
		atob(
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
		),
		(c) => c.charCodeAt(0)
	);
	scegli(new File([png], 'foto.png', { type: 'image/png' }));
	await expect
		.element(screen.getByRole('status'))
		.toMatchTextContent('Il modello scelto non accetta immagini.');
	await expect
		.element(screen.getByRole('img', { name: /Immagine allegata/ }))
		.not.toBeInTheDocument();
	void immagini;
});

test('#58 un’immagine accettata diventa una miniatura con la sua ×, e arriva all’invio', async () => {
	let immagini: ImageAttachment[] | undefined;
	const screen = await render(
		Domanda,
		propDomanda({ canAttach: true, onInvia: (_t: string, i: ImageAttachment[]) => (immagini = i) })
	);
	const png = Uint8Array.from(
		atob(
			'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
		),
		(c) => c.charCodeAt(0)
	);
	scegli(new File([png], 'foto.png', { type: 'image/png' }));
	await expect.element(screen.getByRole('img', { name: 'Immagine allegata 1' })).toBeVisible();
	await screen.getByRole('button', { name: 'Invia' }).click();
	expect(immagini?.[0]?.mediaType).toBe('image/png');
});
