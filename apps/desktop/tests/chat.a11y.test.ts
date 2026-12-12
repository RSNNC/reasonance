import { test, expect, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
	expectNoA11yViolations,
	assertAccessibleLiveRegion,
	assertStreamingState
} from '@reasonance/a11y';
import { MockAdapter } from '@reasonance/transport-contract';
import Conversazione from '../src/lib/interfaccia/conversazione/Conversazione.svelte';
import { animazioniFinite, inCoda, invia, registro } from './aiuti/chat';

beforeEach(async () => {
	await page.viewport(1280, 800);
});

test('l’annunciatore c’è già nella casa vuota, fuori dalla conversazione; la conversazione è un elenco con il suo nome', async () => {
	await render(Conversazione, { adapter: new MockAdapter({ schedule: () => {} }) });
	// deve esistere PRIMA del primo messaggio, o il primo annuncio può perdersi (#379): nel DOM e nell'albero accessibile
	const annunci = document.querySelector<HTMLElement>('.annunci')!;
	assertAccessibleLiveRegion(annunci);
	expect(annunci.closest('[aria-hidden="true"], [inert]')).toBeNull();
	// la conversazione (design system): un elenco di turni con il suo nome, che non si annuncia da solo
	const log = registro();
	expect(log.tagName).toBe('OL');
	expect(log.getAttribute('aria-label')).toBe('La conversazione');
	expect(log.getAttribute('aria-live')).toBeNull();
	await expectNoA11yViolations(document.body);
});

test('streaming accessibile: aria-busy durante, solo frasi intere annunciate, niente pezzo per pezzo (#379)', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	const log = registro();
	// la conversazione non è una regione viva: ciò che va detto lo dice l'annunciatore, fuori da lei
	expect(log.getAttribute('aria-live')).toBeNull();
	const annunci = document.querySelector('.annunci[aria-live="polite"]')!;
	expect(annunci, "l'annunciatore c'è prima del primo messaggio").not.toBeNull();
	expect(log.contains(annunci)).toBe(false);

	await invia(screen, 'spiegami i landmark');
	flushSync();
	assertStreamingState(log, true);

	// i 9 pezzi del ragionamento del finto adattatore non si mostrano in chat (#377): poi 4 pezzi della risposta
	await rilascia(9 + 4);
	const md = log.querySelector('.md[aria-hidden="true"]');
	expect(md, 'mentre arriva, il testo è nascosto allo screen reader').not.toBeNull();
	const visto = md!.textContent!;
	expect(visto.length).toBeGreaterThan(0);
	expect(annunci.textContent, 'la coda parziale non si annuncia: solo frasi intere').not.toContain(
		visto.slice(-10)
	);

	await rilascia();
	assertStreamingState(log, false);
	expect(annunci.textContent).toContain('Procedo in piccoli passi');
	// finita: il testo vero per tutti, una volta sola
	expect(log.querySelector('.turno .md')?.getAttribute('aria-hidden')).toBeNull();
	expect(log.querySelector('.turno .sr-only.frasi, .testo .sr-only')).toBeNull();

	await animazioniFinite();
	await expectNoA11yViolations(document.body);
});

test('le frasi annunciate poi si tolgono: chi rilegge trova il testo una volta sola (#379)', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'spiegami i landmark');
	await rilascia();
	const annunci = document.querySelector('.annunci')!;
	expect(annunci.textContent).toContain('Procedo in piccoli passi');
	await expect.poll(() => annunci.textContent?.trim(), { timeout: 15_000 }).toBe('');
	expect(registro().textContent).toContain('Procedo in piccoli passi');
}, 20_000);

test('il lavoro si vede detto in parole, senza violazioni; il ragionamento non sta in chat (#377)', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'leggi il readme');
	await rilascia();

	const log = registro();
	// il ragionamento lo manda anche il finto adattatore, ma in chat non si mostra: sta nell'Attività
	expect(log.textContent).not.toContain('Ragionamento');
	// a turno finito l'esito dice «Fatto», e «Che cosa ha fatto» apre l'azione con lo strumento vero
	await expect.element(screen.getByText('Fatto', { exact: true })).toBeInTheDocument();
	await screen.getByRole('button', { name: 'Che cosa ha fatto' }).click();
	expect(log.querySelector('.dettaglio li')?.textContent).toMatch(/README\.md/);
	// lo screen reader sente la fine del lavoro dall'annunciatore (#379): la testata è un pulsante, e ciò che sta dentro
	// un pulsante non si annuncia (i passi mentre arrivano: in chat-interaction)
	const annunci = document.querySelector('.annunci')!.textContent!;
	expect(annunci).toContain('Fatto. 1 azione.');
	// dalla #379 il testo della risposta è nel controllo (prima era nascosto): si misura a dissolvenza finita
	await animazioniFinite();
	await expectNoA11yViolations(document.body);
});

test('l’esito del turno in TESTO: a fine risposta un role=status dice «Risposta completata.» (#82)', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await rilascia();
	const stati = [...document.querySelectorAll('[role="status"]')].map((n) => n.textContent);
	expect(stati, 'un nodo di stato annuncia la fine').toContain('Risposta completata.');
});

test('lettura ad alta voce: il tasto sulla risposta parte e diventa «Ferma la lettura» (#5)', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await rilascia();

	// i comandi della risposta stanno nel margine del turno, in vista al passaggio o col fuoco
	const leggi = screen.getByRole('button', { name: 'Leggi ad alta voce' });
	(leggi.element() as HTMLElement).focus();
	await expect.element(leggi).toBeVisible();
	await leggi.click();
	await expect.element(screen.getByRole('button', { name: 'Ferma la lettura' })).toBeVisible();
	await expectNoA11yViolations(document.body);
});

test('pausa: durante la pausa il flusso si ferma, alla ripresa riprende (FR7.6)', async () => {
	const { adapter, rilascia } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'ciao');
	await rilascia(6);

	// il testo della risposta (l'orologio del lavoro corre anche in pausa: non conta)
	const testi = () => [...registro().querySelectorAll('.md')].map((n) => n.textContent).join('|');
	const prima = testi();

	await screen.getByRole('button', { name: 'Pausa' }).click();
	await rilascia(); // ora gli eventi vanno in attesa, non si applicano
	expect(testi(), 'in pausa il contenuto non cambia').toBe(prima);

	await screen.getByRole('button', { name: 'Riprendi' }).click();
	flushSync();
	expect(testi().length, 'alla ripresa il contenuto avanza').toBeGreaterThan(prima.length);
});

test('mentre lavora, lo screen reader sente il passo in corso, dall’annunciatore (#379)', async () => {
	const { adapter, rilascia, quanti } = inCoda();
	const screen = await render(Conversazione, { adapter });
	await invia(screen, 'leggi il readme');
	// dentro questo componente: le prove di prima possono aver lasciato i loro nella pagina
	const qui = screen.container;
	const log = qui.querySelector('ol[aria-label="La conversazione"]')!;
	const annunci = qui.querySelector('.annunci')!;
	// un evento alla volta, finché il passo non c'è: a turno ancora aperto lo si deve aver sentito
	await expect.poll(() => quanti()).toBeGreaterThan(0);
	const letto = () =>
		[...log.querySelectorAll('.passo [data-testo]')].some((p) =>
			p.textContent?.includes('README.md')
		);
	while (quanti() > 0 && !letto()) await rilascia(1);
	expect(log.getAttribute('aria-busy')).toBe('true');
	await expect.poll(() => annunci.textContent).toContain('Leggo README.md');
	await rilascia();
});
