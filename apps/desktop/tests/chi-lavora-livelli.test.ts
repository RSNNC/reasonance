import { test, expect, vi, beforeEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import ChiLavora from '../src/lib/interfaccia/menu/ChiLavora.svelte';
import type { ModelOption } from '../src/lib/chat/modelSelection';

// #417 — «Quanto ragiona» dentro «Chi lavora con te» (design system `percorso-v1.8.24`): sotto i modelli della riga dell'AI di
// adesso, «Decide l’AI» e i livelli che la CLI dice per il modello scelto; un modello senza livelli non ha il gruppo. Come ogni scelta
// del menu, scegliere un livello lo chiude. Le frecce restano dentro il gruppo, Tab ci passa, il lettore di schermo lo sente come un
// gruppo di scelta con il suo nome e la sua nota.

const OPZIONI: ModelOption[] = [
	{
		id: 'sub:default',
		label: 'Claude (abbonamento) — Automatico',
		selection: { channel: 'subscription', model: 'default' }
	},
	{
		id: 'sub:opus',
		label: 'Claude (abbonamento) — Opus',
		selection: { channel: 'subscription', model: 'opus' }
	},
	{
		id: 'sub:haiku',
		label: 'Claude (abbonamento) — Haiku',
		selection: { channel: 'subscription', model: 'haiku' }
	},
	{
		id: 'cli:codex:default',
		label: 'Codex (account ChatGPT) — Automatico',
		selection: { channel: 'cli', cli: 'codex', model: 'default' }
	}
];
const CINQUE = ['low', 'medium', 'high', 'xhigh', 'max'];

let ancora: HTMLButtonElement;
beforeEach(async () => {
	await page.viewport(1280, 900);
	ancora = document.createElement('button');
	ancora.textContent = 'apri';
	document.body.appendChild(ancora);
	return () => ancora.remove();
});

const gruppo = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('radiogroup', { name: 'Quanto ragiona Claude' });
const nomi = (screen: Awaited<ReturnType<typeof render>>) =>
	[...gruppo(screen).element().querySelectorAll('[role="radio"]')].map((e) =>
		e.textContent?.trim()
	);
const menu = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('dialog', { name: 'Chi lavora con te' });

// giudizio I1: il modello «Automatico» (la CLI sceglie il modello) e il livello «Decide l’AI» (la CLI sceglie quanto ragiona) non hanno lo stesso nome:
// due scelte con lo stesso nome e due segni diversi uno sotto l'altro erano il difetto, e il lettore di schermo leggeva due radio «Automatico» di fila
test('il modello «Automatico» e il livello «Decide l’AI» hanno nomi diversi: nel menu «Automatico» c’è una volta sola', async () => {
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:default',
		livelli: CINQUE,
		livello: 'default',
		onScegli: () => {},
		onLivello: () => {},
		onCollega: () => {}
	});
	await expect.element(gruppo(screen)).toBeVisible();
	const radio = [...menu(screen).element().querySelectorAll('[role="radio"]')].map((e) =>
		e.textContent?.trim()
	);
	expect(radio.filter((n) => n === 'Automatico')).toHaveLength(1);
	expect(radio.filter((n) => n === 'Decide l’AI')).toHaveLength(1);
	// i due scelti hanno due nomi: il lettore di schermo non sente due «Automatico» di fila
	await expect
		.element(screen.getByRole('radio', { name: 'Automatico', exact: true }))
		.toHaveAttribute('aria-checked', 'true');
	await expect
		.element(gruppo(screen).getByRole('radio', { name: 'Decide l’AI' }))
		.toHaveAttribute('aria-checked', 'true');
});

test('c’è sotto i modelli: «Decide l’AI» e i livelli, con «Decide l’AI» scelto e la nota per descrizione', async () => {
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:opus',
		livelli: CINQUE,
		livello: 'default',
		onScegli: () => {},
		onLivello: () => {},
		onCollega: () => {}
	});
	await expect.element(gruppo(screen)).toBeVisible();
	expect(nomi(screen)).toEqual(['Decide l’AI', 'Basso', 'Medio', 'Alto', 'Molto alto', 'Massimo']);
	await expect
		.element(gruppo(screen).getByRole('radio', { name: 'Decide l’AI' }))
		.toHaveAttribute('aria-checked', 'true');
	await expect
		.element(gruppo(screen).getByRole('radio', { name: 'Alto' }))
		.toHaveAttribute('aria-checked', 'false');
	await expect
		.element(gruppo(screen))
		.toHaveAccessibleDescription('Più ragiona, più tempo ci mette e più consuma.');
	await expect.element(screen.getByText('Quanto ragiona')).toBeVisible();
	// sta sotto i modelli, dentro la riga dell'AI
	const sotto = await screen
		.getByRole('radiogroup', { name: 'Modelli di Claude' })
		.element()
		.compareDocumentPosition(gruppo(screen).element());
	expect(sotto & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('il livello scelto ha la spunta; scegliere un livello lo dice a chi ascolta e chiude il menu', async () => {
	const onLivello = vi.fn();
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:opus',
		livelli: CINQUE,
		livello: 'high',
		onScegli: () => {},
		onLivello,
		onCollega: () => {}
	});
	await expect
		.element(gruppo(screen).getByRole('radio', { name: 'Alto' }))
		.toHaveAttribute('aria-checked', 'true');
	await gruppo(screen).getByRole('radio', { name: 'Massimo' }).click();
	expect(onLivello).toHaveBeenLastCalledWith('max');
	await expect.element(menu(screen)).not.toBeInTheDocument();
	// il fuoco torna al comando che l'ha aperto
	expect(document.activeElement).toBe(ancora);

	await screen.rerender({ aperto: true });
	await gruppo(screen).getByRole('radio', { name: 'Decide l’AI' }).click();
	expect(onLivello).toHaveBeenLastCalledWith('default');
});

test('un modello senza livelli (Haiku) non ha il gruppo, e nemmeno un’AI che non ne dice', async () => {
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:haiku',
		livelli: [],
		livello: 'default',
		onScegli: () => {},
		onLivello: () => {},
		onCollega: () => {}
	});
	await expect.element(gruppo(screen)).not.toBeInTheDocument();
	await expect.element(screen.getByText('Quanto ragiona')).not.toBeInTheDocument();
	await expect.element(screen.getByText(/^Più ragiona/)).not.toBeInTheDocument();
	// i modelli restano
	await expect.element(screen.getByRole('radiogroup', { name: 'Modelli di Claude' })).toBeVisible();
});

test('i livelli di un modello con meno livelli sono solo quelli che ha', async () => {
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:opus',
		livelli: ['medium', 'max'],
		livello: 'default',
		onScegli: () => {},
		onLivello: () => {},
		onCollega: () => {}
	});
	await expect.element(gruppo(screen)).toBeVisible();
	expect(nomi(screen)).toEqual(['Decide l’AI', 'Medio', 'Massimo']);
});

test('il gruppo sta nella riga dell’AI di adesso: con Codex scelto è il suo, e si chiama come lei', async () => {
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'cli:codex:default',
		livelli: ['low', 'high'],
		livello: 'default',
		onScegli: () => {},
		onLivello: () => {},
		onCollega: () => {}
	});
	await expect
		.element(screen.getByRole('radiogroup', { name: 'Quanto ragiona Codex' }))
		.toBeVisible();
	await expect.element(gruppo(screen)).not.toBeInTheDocument();
});

test('tastiera: le frecce giù passano dai modelli ai livelli, destra e sinistra restano nel gruppo, Invio sceglie', async () => {
	const onLivello = vi.fn();
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:default',
		livelli: CINQUE,
		livello: 'default',
		onScegli: () => {},
		onLivello,
		onCollega: () => {}
	});
	await expect.element(screen.getByRole('radio', { name: 'Automatico' }).first()).toHaveFocus();
	// i modelli sono Automatico, Opus, Haiku; dopo l'ultimo comincia il gruppo dei livelli
	await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
	const primo = gruppo(screen).getByRole('radio', { name: 'Decide l’AI' });
	await expect.element(primo).toHaveFocus();
	await userEvent.keyboard('{ArrowRight}');
	await expect.element(gruppo(screen).getByRole('radio', { name: 'Basso' })).toHaveFocus();
	await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
	// dal primo, a sinistra, si torna all'ultimo del gruppo
	await expect.element(gruppo(screen).getByRole('radio', { name: 'Massimo' })).toHaveFocus();
	await userEvent.keyboard('{Enter}');
	expect(onLivello).toHaveBeenCalledWith('max');
});

test('i livelli sono quelli di quando il menu si è aperto: la CLI li dice dopo e il gruppo non spinge giù le righe sotto la mano', async () => {
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:opus',
		livelli: [],
		livello: 'default',
		onScegli: () => {},
		onLivello: () => {},
		onCollega: () => {}
	});
	await expect.element(screen.getByRole('radiogroup', { name: 'Modelli di Claude' })).toBeVisible();
	const codex = screen.getByRole('button', { name: /^Codex/ });
	const prima = codex.element().getBoundingClientRect().top;
	// la CLI dice i livelli a menu aperto: il gruppo non compare e la riga di Codex resta dov'è
	await screen.rerender({ livelli: CINQUE });
	await expect.element(gruppo(screen)).not.toBeInTheDocument();
	expect(codex.element().getBoundingClientRect().top).toBe(prima);
	// alla prossima apertura c'è
	await screen.rerender({ aperto: false });
	await expect.element(menu(screen)).not.toBeInTheDocument();
	await screen.rerender({ aperto: true });
	await expect.element(gruppo(screen)).toBeVisible();
	expect(nomi(screen)).toEqual(['Decide l’AI', 'Basso', 'Medio', 'Alto', 'Molto alto', 'Massimo']);
	// e a menu aperto non cambia nemmeno se la CLI ne dice altri
	await screen.rerender({ livelli: ['low', 'max'] });
	expect(nomi(screen)).toEqual(['Decide l’AI', 'Basso', 'Medio', 'Alto', 'Molto alto', 'Massimo']);
});
