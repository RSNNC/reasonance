import { test, expect, beforeEach, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import App from '../src/lib/interfaccia/App.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { activityLog } from '../src/lib/chat/activityLog.svelte';

/**
 * Il risultato (`interfaccia/Palco.svelte` dentro `App.svelte`, design system «La linea del lavoro»): accanto alla
 * conversazione, sempre, appena la chat ha una richiesta; le tre viste «La pagina · La cartella · La storia» nella sua
 * testata, una alla volta (tablist), la vista si ricorda. Una chat vuota è la casa: lì al posto del risultato ci sono i
 * tuoi progetti. La prima azione della chat non cambia vista da sola (scelta A del proprietario, 05/11/2026).
 */
function chatConUnMessaggio(id = 'c1') {
	return {
		id,
		title: 'Sito pizzeria',
		createdAt: 1,
		updatedAt: 1,
		messages: [
			{
				id: 'm',
				role: 'user',
				blocks: [{ kind: 'text', id: 't', role: 'user', sentences: ['fammi un sito'], draft: '' }]
			}
		]
	};
}

// il registro delle azioni vive per tutta la sessione: ogni test ha la sua chat, o le azioni di uno aprirebbero il
// palco nel successivo
let n = 0;
let id = '';
beforeEach(async () => {
	await page.viewport(1280, 800);
	localStorage.clear();
	id = `c${++n}`;
	localStorage.setItem('reasonance.chats.v1', JSON.stringify([chatConUnMessaggio(id)]));
	preferences.init();
	preferences.setPanelOpen(false);
	document.documentElement.dataset.movimento = 'ridotto';
	return () => {
		delete document.documentElement.dataset.movimento;
	};
});

const palco = () => document.getElementById('palco');

test('il risultato sta accanto alla conversazione, con le tre viste nella sua testata', async () => {
	const screen = await render(App);
	await vi.waitFor(() => expect(palco()).not.toBeNull());
	await expect.element(screen.getByRole('region', { name: 'Il risultato' })).toBeVisible();
	await expect
		.element(screen.getByRole('tab', { name: 'La pagina' }))
		.toHaveAttribute('aria-selected', 'true');
	expect(document.querySelectorAll('#palco [role="tablist"]').length).toBe(1);
	expect(document.querySelectorAll('[role="tablist"][aria-label="Che cosa guardare"]').length).toBe(
		1
	);
});

test('le viste in ordine, ognuna con il suo pannello; la vista si ricorda; le frecce cambiano vista', async () => {
	const screen = await render(App);
	await vi.waitFor(() => expect(palco()).not.toBeNull());
	const nomi = [...palco()!.querySelectorAll('[role=tab]')].map((t) =>
		(t.textContent ?? '').trim()
	);
	expect(nomi).toEqual(['La pagina', 'La cartella', 'La storia']);
	await expect.element(screen.getByRole('tabpanel')).toHaveAttribute('id', 'pannello-palco');

	await screen.getByRole('tab', { name: 'La storia' }).click();
	await expect
		.element(screen.getByRole('tab', { name: 'La storia' }))
		.toHaveAttribute('aria-selected', 'true');
	// la storia della chat (#381): ogni domanda c'è, anche quella che aspetta ancora la risposta
	await expect.element(screen.getByRole('tabpanel').getByText('fammi un sito')).toBeVisible();
	expect(localStorage.getItem('reasonance-panel-tab')).toBe('activity');

	screen
		.getByRole('tab', { name: 'La pagina' })
		.element()
		.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
	await expect
		.element(screen.getByRole('tab', { name: 'La cartella' }))
		.toHaveAttribute('aria-selected', 'true');
});

test('la prima azione della chat non cambia vista da sola (scelta A del proprietario, 05/11/2026)', async () => {
	preferences.setPanelTab('preview');
	await render(App);
	activityLog.push(id, { id: 'a1', kind: 'tool_use', title: 'Legge un file' });
	activityLog.push(id, { id: 'a2', kind: 'tool_result', title: 'Fatto' });
	await new Promise((r) => setTimeout(r, 120));
	expect(preferences.panelTab).toBe('preview');
});

test('la casa (chat vuota) non ha il risultato: al suo posto i tuoi progetti', async () => {
	localStorage.setItem('reasonance.chats.v1', '[]');
	preferences.setPanelOpen(true);
	const screen = await render(App);
	await expect
		.element(screen.getByRole('heading', { level: 1, name: 'Nuova chat' }))
		.toBeInTheDocument();
	await expect.element(screen.getByText('I tuoi progetti')).toBeVisible();
	expect(palco()).toBeNull();
});

test('il risultato: zero violazioni WCAG 2.2 (viste e contenuto)', async () => {
	const screen = await render(App);
	await expect
		.element(screen.getByRole('tab', { name: 'La pagina' }))
		.toHaveAttribute('aria-selected', 'true');
	await expectNoA11yViolations(document.body);
});

/** Una chat con un'azione: scrive `file`. */
function chatConAzione(cid: string, titolo: string, file: string, quando: number) {
	return {
		id: cid,
		title: titolo,
		createdAt: quando,
		updatedAt: quando,
		messages: [
			{
				id: `${cid}-u`,
				role: 'user',
				blocks: [{ kind: 'text', id: `${cid}-t`, role: 'user', sentences: [titolo], draft: '' }]
			},
			{
				id: `${cid}-a`,
				role: 'assistant',
				blocks: [
					{
						kind: 'tool_use',
						id: `${cid}-w`,
						toolName: 'Write',
						input: { file_path: `/p/${file}`, content: 'x' },
						toolUseId: `${cid}-1`
					},
					{
						kind: 'tool_result',
						id: `${cid}-r`,
						output: 'ok',
						isError: false,
						toolUseId: `${cid}-1`
					}
				]
			}
		]
	};
}

// Trovato con la #377 (06/11/2026): cambiando chat la conversazione nuova scriveva i suoi messaggi all'Attività durante
// la nascita, la scrittura andava persa, e la vecchia morendo azzerava tutto: l'Attività restava vuota.
test('#377 cambiando chat, la storia racconta la chat aperta (prima restava vuota)', async () => {
	localStorage.setItem(
		'reasonance.chats.v1',
		JSON.stringify([
			chatConAzione(`${id}-a`, 'Primo sito', 'primo.html', 2),
			chatConAzione(`${id}-b`, 'Secondo sito', 'secondo.html', 1)
		])
	);
	preferences.init();
	await render(App);
	await expect.element(page.getByRole('list', { name: 'La conversazione' })).toBeInTheDocument();
	// da «Progetti e chat» si apre l'altra chat
	await page.getByRole('heading', { level: 1 }).getByRole('button').click();
	await page.getByRole('button', { name: /^Tutte le chat/ }).click();
	const apri = [...document.querySelectorAll<HTMLAnchorElement>('.elenco a[data-chat]')];
	const aperta = document.querySelector('#turni')?.textContent ?? '';
	const altra = apri.find(
		(b) => !aperta.includes(b.textContent?.includes('Primo') ? 'primo.html' : 'secondo.html')
	);
	expect(apri.length).toBe(2);
	altra!.click();
	const atteso = altra!.textContent?.includes('Primo') ? 'primo.html' : 'secondo.html';
	await expect
		.poll(() => document.querySelector('#turni')?.textContent ?? '')
		.toContain(atteso.replace('.html', ''));
	// la storia: c'è l'azione della chat aperta
	await page.getByRole('tab', { name: 'La storia' }).click();
	await expect
		.poll(() => document.querySelector('.storia')?.textContent ?? '')
		.toMatch(new RegExp(`Write\\s*${atteso}`));
});
