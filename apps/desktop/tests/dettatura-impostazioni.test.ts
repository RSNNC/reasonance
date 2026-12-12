import { test, expect, vi, beforeEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

// La voce si scarica (o si elimina) nelle Impostazioni, che sono una finestra SOPRA la domanda: la domanda non rinasce.
// Chiudendo le Impostazioni il microfono deve rileggere se la voce c'è, o resta a dire «serve la voce» con la voce
// appena scaricata (e «Detta» con la voce appena eliminata). Trovato portando gli e2e dell'app vera, 03/11/2026.
const voce = vi.hoisted(() => ({ modello: undefined as string | undefined }));
vi.mock('../src/lib/chat/dictation', async (originale) => ({
	...(await originale<typeof import('../src/lib/chat/dictation')>()),
	dictationModelReady: async () => voce.modello
}));

import Domanda from '../src/lib/interfaccia/campo/Campo.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';
import { propDomanda } from './aiuti/chat';

beforeEach(async () => {
	await page.viewport(1280, 800);
	voce.modello = undefined;
	ui.impostazioni = { aperta: false, sezione: 'ai' };
});

test('scaricata la voce nelle Impostazioni, chiudendole il microfono è pronto; eliminata, torna a guidare', async () => {
	const screen = await render(Domanda, propDomanda());
	await expect
		.element(screen.getByRole('button', { name: 'Detta a voce (serve il pacchetto voce)' }))
		.toBeVisible();

	ui.apriImpostazioni('voce');
	voce.modello = 'parakeet-tdt-v3-int8'; // scaricata lì dentro
	ui.impostazioni = { ...ui.impostazioni, aperta: false };
	await expect
		.element(screen.getByRole('button', { name: 'Detta a voce', exact: true }))
		.toBeVisible();

	ui.apriImpostazioni('voce');
	voce.modello = undefined; // eliminata lì dentro
	ui.impostazioni = { ...ui.impostazioni, aperta: false };
	await expect
		.element(screen.getByRole('button', { name: 'Detta a voce (serve il pacchetto voce)' }))
		.toBeVisible();
});
