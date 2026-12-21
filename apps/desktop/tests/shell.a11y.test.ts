import { test, expect, beforeEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import App from '../src/lib/interfaccia/App.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { registro } from '../src/lib/registro.svelte';
import { animazioniFinite } from './aiuti/chat';

/**
 * La finestra (`interfaccia/App.svelte`) nella composizione del design system: la barra della finestra con le
 * Impostazioni, la testata con il nome del progetto da cui sale «Progetti e chat», la conversazione, il campo, la linea.
 * Al telefono «Progetti e chat» prende tutto lo schermo. Le scorciatoie, gli avvisi dell'archivio.
 * Viewport largo e fisso di serie; si stringe solo nei test della finestra stretta.
 */
beforeEach(async () => {
	await page.viewport(1280, 800);
	localStorage.clear(); // App crea un ChatStore che legge localStorage: ogni test parte pulito
	preferences.init();
	preferences.setPanelOpen(false);
	ui.impostazioni = { aperta: false, sezione: 'ai' };
});

test('landmark: barra, corpo, «Vai alla domanda», il nome del progetto come titolo; zero violazioni WCAG 2.2', async () => {
	const screen = await render(App);
	await expect.element(screen.getByRole('banner')).toBeInTheDocument();
	await expect.element(screen.getByRole('main')).toBeInTheDocument();
	await expect
		.element(screen.getByRole('link', { name: 'Vai alla domanda' }))
		.toHaveAttribute('href', '#domanda');
	// la casa: il titolo è il nome del progetto, «Nuova chat», che apre il menu del progetto
	await expect
		.element(screen.getByRole('heading', { level: 1, name: 'Nuova chat' }))
		.toBeInTheDocument();
	await expect.element(screen.getByRole('textbox', { name: 'La tua domanda' })).toBeInTheDocument();
	await expectNoA11yViolations(document.body);
});

test('«Progetti e chat» sale dal nome del progetto; Esc lo chiude e il fuoco torna al nome', async () => {
	const screen = await render(App);
	const nome = screen.getByRole('button', { name: 'Nuova chat' }).first();
	await nome.click();
	await screen.getByRole('button', { name: /^Tutte le chat/ }).click();
	const elenco = screen.getByRole('complementary', { name: 'Progetti e chat' });
	await expect.element(elenco).toBeVisible();
	await expect.element(screen.getByRole('searchbox', { name: 'Cerca nelle chat' })).toHaveFocus();
	// l'elenco entra sfumando: il contrasto si misura a entrata finita (a metà il testo è più chiaro di com'è)
	await animazioniFinite();
	await expectNoA11yViolations(document.body);
	await userEvent.keyboard('{Escape}');
	await expect.element(elenco).not.toBeInTheDocument();
	await expect.element(screen.getByRole('button', { name: 'Nuova chat' }).first()).toHaveFocus();
});

test('finestra stretta: «Progetti e chat» prende tutto lo schermo, «Chiudi» lo richiude; zero violazioni', async () => {
	await page.viewport(560, 720);
	const screen = await render(App);
	await screen.getByRole('button', { name: 'Nuova chat' }).first().click();
	await screen.getByRole('button', { name: /^Tutte le chat/ }).click();
	const elenco = screen.getByRole('complementary', { name: 'Progetti e chat' });
	await expect.element(elenco).toBeVisible();
	const r = elenco.element().getBoundingClientRect();
	expect(r.width).toBeGreaterThan(550);
	await animazioniFinite();
	await expectNoA11yViolations(document.body);
	await screen.getByRole('button', { name: 'Chiudi', exact: true }).click();
	await expect.element(elenco).not.toBeInTheDocument();
});

test('«Vai alla domanda» è il primo del giro del Tab, per chi parte dal principio della pagina', async () => {
	await render(App);
	// aprendo l'app sulla Casa il fuoco è già nel campo (a P12): per chi parte da capo il collegamento resta il primo
	const giro = [
		...document.querySelectorAll<HTMLElement>(
			'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]'
		)
	].filter((e) => e.tabIndex >= 0 && !e.closest('[inert], [hidden]'));
	expect(giro[0]?.getAttribute('href')).toBe('#domanda');
});

test('aprendo l’app sulla Casa il fuoco è nel campo, dove si scrive (giudizio a P12)', async () => {
	await render(App);
	await expect.poll(() => document.activeElement?.id).toBe('domanda');
});

test('Ctrl+N apre una chat nuova; Ctrl+, apre le Impostazioni', async () => {
	localStorage.setItem(
		'reasonance.chats.v1',
		JSON.stringify([
			{
				id: 'c1',
				title: 'Sito pizzeria',
				createdAt: 1,
				updatedAt: 1,
				messages: [
					{
						id: 'm',
						role: 'user',
						blocks: [{ kind: 'text', id: 't', role: 'user', sentences: ['ciao'], draft: '' }]
					}
				]
			}
		])
	);
	const screen = await render(App);
	await expect
		.element(screen.getByRole('heading', { level: 1, name: 'Sito pizzeria' }))
		.toBeInTheDocument();
	await userEvent.keyboard('{Control>}n{/Control}');
	await expect
		.element(screen.getByRole('heading', { level: 1, name: 'Nuova chat' }))
		.toBeInTheDocument();
	expect(JSON.parse(localStorage.getItem('reasonance.chats.v1') ?? '[]')).toHaveLength(2);

	await userEvent.keyboard('{Control>},{/Control}');
	await expect.element(screen.getByRole('dialog', { name: 'Impostazioni' })).toBeVisible();
});

test('una chat nuova non si moltiplica: Ctrl+N su una chat vuota la riusa', async () => {
	await render(App);
	await userEvent.keyboard('{Control>}n{/Control}');
	await userEvent.keyboard('{Control>}n{/Control}');
	expect(JSON.parse(localStorage.getItem('reasonance.chats.v1') ?? '[]')).toHaveLength(1);
});

test('zero violazioni anche nel tema Carta', async () => {
	document.documentElement.setAttribute('data-tema', 'giorno');
	const screen = await render(App);
	await expect.element(screen.getByRole('main')).toBeInTheDocument();
	await expectNoA11yViolations(document.body);
});

test('#308 P-03 archivio: salvataggio fallito e avviso d’avvio si DICONO, a norma; solo l’avviso si chiude', async () => {
	const archivio = {
		salvaChat: () => Promise.reject(new Error('spazio su disco esaurito')),
		eliminaChat: () => Promise.resolve(),
		salvaBozze: () => Promise.resolve()
	};
	const carico = {
		chats: [],
		avviso:
			'Non riesco a leggere un file dell’archivio (c1/chat.json). Li lascio dove sono, intatti.'
	};
	const screen = await render(App, { archivio, carico });
	// L'avvio crea la chat corrente e prova a salvarla: il rifiuto diventa un avviso visibile, che resta.
	// un avviso fermo con il filetto dell'errore (percorso-v1.5.1, #archivio-avviso); il motivo vero nel registro (D23)
	await expect.element(screen.getByText('Le chat non si salvano sul disco')).toBeInTheDocument();
	// l'app riprova già da sola (#390, 2 s, poi il doppio, fino a un minuto): l'avviso lo dice (decisione dell'08/12/2026)
	await expect
		.element(
			screen.getByText(
				"Finché l'app resta aperta le modifiche ci sono, ma chiudendola andrebbero perse. Riprovo automaticamente."
			)
		)
		.toBeInTheDocument();
	expect(document.querySelector('.avviso[data-fermo][data-errore][role="alert"]')).not.toBeNull();
	expect(
		registro.some((v) => v.area === 'Archivio' && v.dettaglio?.includes('spazio su disco esaurito'))
	).toBe(true);
	await expect.element(screen.getByRole('button', { name: 'Vedi i dettagli' })).toBeInTheDocument();
	await expect.element(screen.getByText(/c1\/chat\.json/)).toBeInTheDocument();
	await expectNoA11yViolations(document.body);
	await page.screenshot({ path: '../../../screenshot-app-test/archivio/avvisi.png' });

	// la × dell'avviso d'avvio (non quella dell'errore: anche lui si chiude, dal #436)
	const carta = (titolo: string) =>
		[...document.querySelectorAll<HTMLElement>('.avviso')].find(
			(a) => a.querySelector('.avviso__titolo')?.textContent === titolo
		)!;
	carta('Archivio delle chat').querySelector<HTMLElement>('.avviso__chiudi')!.click();
	await expect.element(screen.getByText(/c1\/chat\.json/)).not.toBeInTheDocument();
	// L'errore di salvataggio non scade e Esc non lo chiude: resta finché un salvataggio non riesce o la persona non lo chiude con la ×
	await new Promise((r) => setTimeout(r, 300));
	await expect.element(screen.getByText('Le chat non si salvano sul disco')).toBeInTheDocument();
	expect(carta('Le chat non si salvano sul disco').querySelector('.avviso__chiudi')).not.toBeNull();
	// chiuso con la × non torna, anche se il disco continua a rifiutare (#436, punto 3)
	carta('Le chat non si salvano sul disco').querySelector<HTMLElement>('.avviso__chiudi')!.click();
	await expect
		.element(screen.getByText('Le chat non si salvano sul disco'))
		.not.toBeInTheDocument();
	await new Promise((r) => setTimeout(r, 2500));
	expect(screen.getByText('Le chat non si salvano sul disco').query()).toBeNull();
});
