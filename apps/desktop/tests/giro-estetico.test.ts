import { test, expect } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Impostazioni from '../src/lib/interfaccia/Impostazioni.svelte';
import Domanda from '../src/lib/interfaccia/campo/Campo.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';
import { propDomanda } from './aiuti/chat';

// Il giro estetico dell'app (#346, 03/11/2026): i difetti trovati guardando ogni
// schermata e ogni stato, nei due temi, nel browser e nell'app vera. Una prova per ciascuno.

test('aperte le Impostazioni il fuoco va al titolo della finestra, non alla sezione (niente anello col mouse)', async () => {
	await page.viewport(1280, 800);
	await render(Impostazioni);
	ui.apriImpostazioni('aspetto');
	await expect.poll(() => document.activeElement?.id).toBe('titolo-impostazioni');
	ui.impostazioni = { ...ui.impostazioni, aperta: false };
});

test('un’immagine allegata che il browser non sa leggere: il segno di un file, non il testo alternativo', async () => {
	await page.viewport(1280, 800);
	await render(Domanda, propDomanda({ inCasa: true }));
	const input = document.querySelector<HTMLInputElement>('form.campo input[type=file]')!;
	const dt = new DataTransfer();
	dt.items.add(new File([new Uint8Array([1, 2, 3, 4])], 'foto.heic', { type: 'image/png' }));
	input.files = dt.files;
	input.dispatchEvent(new Event('change', { bubbles: true }));
	await expect
		.poll(() => document.querySelector('.campo__allegati .allegato svg[data-icona="immagine"]'), {
			timeout: 3000
		})
		.not.toBeNull();
	expect(document.querySelector('.campo__allegati img')).toBeNull();
});
