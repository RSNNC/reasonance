import { test, expect, beforeEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { expectNoA11yViolations } from '@reasonance/a11y';
import ImpAi from '../src/lib/interfaccia/impostazioni/ImpAi.svelte';
import ImpChiave from '../src/lib/interfaccia/impostazioni/ImpChiave.svelte';
import { avvisi } from '../src/lib/avvisi.svelte';
import { registro } from '../src/lib/registro.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';
import type { ProviderClient } from '../src/lib/transport/provider-client';
import { buildModelOptions } from '../src/lib/chat/modelSelection';
import { startupState } from '../src/lib/transport/startupState.svelte';
import {
	API_PROVIDERS,
	preferences,
	type ApiProviderId,
	type ProviderModelInfo
} from '../src/lib/preferences.svelte';

/**
 * Impostazioni → La tua AI (`interfaccia/impostazioni/ImpAi.svelte`, design system `#imp-ai`): le AI del computer, una
 * riga ciascuna con lo stato in parole e l'interruttore che la mette nel menu della domanda; le chiavi API, una riga per
 * chiave con «Scegli i modelli», e «Aggiungi una chiave». Tutte e due aprono la pagina della chiave
 * (`ImpChiave.svelte`, `#imp-chiave`): gli undici fornitori come una scelta sola con le frecce, la chiave che si prova prima
 * di salvarla, i modelli da offrire. Se niente è acceso lo dice: il menu sarebbe vuoto.
 */
const MODELS: ProviderModelInfo[] = [
	{ id: 'claude-opus-4-8', displayName: 'Claude Opus 4.8' },
	{ id: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5' }
];

function client(over: Partial<ProviderClient> = {}): ProviderClient {
	return {
		keyStatus: over.keyStatus ?? (async () => false),
		setKey: over.setKey ?? (async () => MODELS),
		clearKey: over.clearKey ?? (async () => {}),
		models: over.models ?? (async () => MODELS),
		customBase: over.customBase ?? (async () => null)
	};
}

beforeEach(async () => {
	await page.viewport(1100, 900);
	document.documentElement.dataset.movimento = 'ridotto';
	preferences.setChannel('subscription', true);
	for (const p of API_PROVIDERS) {
		preferences.setProviderModels(p, []);
		preferences.setEnabledModels(p, []);
	}
	// nel browser Claude è «pronta» (come il MockAdapter); le altre CLI non installate
	startupState.setCliProbe({
		cli: 'claude',
		detect: { installed: true, path: '/x/claude', version: '2.1.195' },
		ready: true
	});
	for (const cli of ['codex', 'antigravity', 'qwen', 'opencode', 'qoder'] as const)
		startupState.setCliProbe({
			cli,
			detect: { installed: false, path: null, version: null },
			ready: false
		});
	ui.impostazioni = { aperta: false, sezione: 'ai' };
	avvisi.splice(0);
	return () => {
		delete document.documentElement.dataset.movimento;
	};
});

type Schermo = Awaited<ReturnType<typeof render>>;
const riga = (s: Schermo, nome: string) => s.getByRole('listitem').filter({ hasText: nome });
const fornitori = (s: Schermo) => s.getByRole('radiogroup', { name: 'Fornitore' });
const campoChiave = (s: Schermo) => s.getByLabelText('La chiave', { exact: true });
const prova = (s: Schermo) => s.getByRole('button', { name: 'Prova e salva' });

// ── La tua AI ────────────────────────────────────────────────────────────────

test('struttura: le AI del computer una per riga con lo stato in parole, le chiavi vuote guidate; a11y pulita', async () => {
	const screen = await render(ImpAi, { client: client() });
	await expect.element(screen.getByText('Sul computer')).toBeVisible();
	await expect
		.element(screen.getByRole('switch', { name: 'Claude Code nel menu «Chi lavora con te»' }))
		.toBeChecked();
	await expect.element(riga(screen, 'Codex').getByText('Non è installata.')).toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Come si installa Codex' }))
		.toBeVisible();
	await expect.element(screen.getByText(/Nessuna chiave API configurata/)).toBeVisible();
	await expect.element(screen.getByRole('button', { name: 'Aggiungi una chiave' })).toBeVisible();
	// la frase dei patti in fondo, come nel disegno
	await expect
		.element(
			screen.getByText(/Quando c’è un punto di ripristino, puoi tornare a prima della risposta/)
		)
		.toBeVisible();
	await expectNoA11yViolations(document.body);
});

test('la versione della CLI va nel Registro una volta, con «La tua AI» come origine e non sulla riga (D10, D23; secondo sguardo, d N2)', async () => {
	registro.splice(0);
	const screen = await render(ImpAi, { client: client() });
	await expect.element(riga(screen, 'Claude Code')).toBeVisible();
	await expect.element(riga(screen, 'Claude Code').getByText(/2\.1\.195/)).not.toBeInTheDocument();
	const righe = registro.filter((r) => r.testo.includes('2.1.195'));
	expect(righe).toHaveLength(1);
	expect(righe[0]!.area).toBe('La tua AI');
	expect(righe[0]!.testo).toBe('Claude Code 2.1.195');
});

test('«Aggiungi una chiave» apre la pagina della chiave, senza fornitore già scelto', async () => {
	const screen = await render(ImpAi, { client: client() });
	await screen.getByRole('button', { name: 'Aggiungi una chiave' }).click();
	expect(ui.impostazioni.sezione).toBe('chiave');
	expect(ui.impostazioni.chiave).toBeUndefined();
});

test('Claude installata senza accesso: «Collega Claude Code» apre la finestra «Collega» (#200)', async () => {
	ui.collega = null;
	startupState.setCliProbe({
		cli: 'claude',
		detect: { installed: true, path: '/x/claude', version: '2.1.195' },
		ready: false
	});
	const screen = await render(ImpAi, { client: client() });
	await expect
		.element(riga(screen, 'Claude Code').getByText("Trovata. Serve l'accesso."))
		.toBeVisible();
	await screen.getByRole('button', { name: 'Collega Claude Code' }).click();
	expect(ui.collega).toBe('claude');
	ui.collega = null;
});

// #351: «da collegare» vale per tutte e sei, non solo per Claude; sotto, che cosa risponde la CLI adesso.
test("Qwen installata senza accesso: «Serve l'accesso», la risposta della CLI, «Collega» apre la finestra", async () => {
	startupState.setCliProbe({
		cli: 'qwen',
		detect: { installed: true, path: '/x/qwen', version: '0.19.9' },
		ready: false,
		detail: 'No auth type is selected. Please configure an auth type'
	});
	const screen = await render(ImpAi, { client: client() });
	const qwen = riga(screen, 'Qwen Code');
	await expect.element(qwen.getByText("Trovata. Serve l'accesso.")).toBeVisible();
	// D23: che cosa risponde la CLI va nel registro, non sulla riga
	expect(qwen.getByText(/No auth type is selected/).query()).toBeNull();
	expect(registro.some((v) => v.dettaglio?.includes('No auth type is selected'))).toBe(true);
	await qwen.getByRole('button', { name: 'Collega Qwen Code' }).click();
	expect(ui.collega).toBe('qwen');
	ui.collega = null;
	await expectNoA11yViolations(screen.container);
});

test('niente di acceso (Claude spenta, zero chiavi) → avviso «menu vuoto»; riaccendendo sparisce', async () => {
	preferences.setChannel('subscription', false);
	const screen = await render(ImpAi, { client: client() });
	await expect.element(screen.getByText(/Nessuna AI attiva/)).toBeVisible();
	await screen.getByRole('switch', { name: 'Claude Code nel menu «Chi lavora con te»' }).click();
	expect(preferences.channels.subscription).toBe(true);
	await expect.element(screen.getByText(/Nessuna AI attiva/)).not.toBeInTheDocument();
});

// #303: dopo #296 una AI del computer accesa e collegata è una sorgente come l'abbonamento o una chiave. Il caso visto in
// una prova (Claude spenta, altre due AI accese, nessuna chiave) diceva «nessuna sorgente» mentre la chat le offriva.
function collegata(cli: 'codex' | 'antigravity' | 'qwen' | 'opencode' | 'qoder', ready = true) {
	startupState.setCliProbe({
		cli,
		detect: { installed: true, path: `/x/${cli}`, version: '1.0.0' },
		ready
	});
}
const MENU_VUOTO = /Nessuna AI attiva/;
const modelliNelMenu = () =>
	buildModelOptions({
		subscription: false,
		enabledModels: preferences.enabledModels,
		modelInfo: preferences.providerModels,
		keyedProviders: startupState.apiKeyed,
		clis: { codex: true, antigravity: true }
	}).length;

test('#303 Claude spenta, Codex e Antigravity collegate e accese, nessuna chiave: nessun avviso «menu vuoto»', async () => {
	preferences.setChannel('subscription', false);
	collegata('codex');
	collegata('antigravity');
	preferences.setChannel('codex', true);
	preferences.setChannel('antigravity', true);
	const screen = await render(ImpAi, { client: client() });
	await expect.element(riga(screen, 'Codex').getByText(/pronta/)).toBeVisible();
	await expect.element(screen.getByText(MENU_VUOTO)).not.toBeInTheDocument();
	// …e la chat le offre davvero: l'avviso e il menu dicono la stessa cosa
	expect(modelliNelMenu()).toBeGreaterThan(0);
});

test('#303 Claude spenta, una sola AI del computer accesa (Qwen): nessun avviso', async () => {
	preferences.setChannel('subscription', false);
	collegata('qwen');
	preferences.setChannel('qwen', true);
	const screen = await render(ImpAi, { client: client() });
	await expect.element(riga(screen, 'Qwen Code').getByText(/pronta/)).toBeVisible();
	await expect.element(screen.getByText(MENU_VUOTO)).not.toBeInTheDocument();
});

test('#303 l’avviso torna se l’ultima AI accesa si spegne, e se resta accesa ma senza accesso', async () => {
	preferences.setChannel('subscription', false);
	collegata('codex');
	preferences.setChannel('codex', true);
	const screen = await render(ImpAi, { client: client() });
	await expect.element(screen.getByText(MENU_VUOTO)).not.toBeInTheDocument();
	await screen.getByRole('switch', { name: 'Codex nel menu «Chi lavora con te»' }).click();
	expect(preferences.channels.codex).toBe(false);
	await expect.element(screen.getByText(MENU_VUOTO)).toBeVisible();
	// riaccesa, ma la CLI ha perso l'accesso: niente di pronto, l'avviso c'è
	await screen.getByRole('switch', { name: 'Codex nel menu «Chi lavora con te»' }).click();
	await expect.element(screen.getByText(MENU_VUOTO)).not.toBeInTheDocument();
	collegata('codex', false);
	await expect.element(screen.getByText(MENU_VUOTO)).toBeVisible();
});

test('una riga per ogni chiave salvata, sotto «Con una chiave», con quanti modelli sono nel menu', async () => {
	preferences.setProviderModels('anthropic', MODELS);
	preferences.setProviderModels('groq', [
		{ id: 'llama-3.3-70b-versatile', displayName: 'llama-3.3-70b-versatile' }
	]);
	preferences.setEnabledModels('groq', []);
	const screen = await render(ImpAi, {
		client: client({ keyStatus: async (p) => p === 'anthropic' || p === 'groq' })
	});
	await expect.element(screen.getByText('Con una chiave')).toBeVisible();
	await expect
		.element(riga(screen, 'Anthropic (Claude)').getByText(/2 modelli di 2/))
		.toBeVisible();
	await expect.element(riga(screen, 'Groq').getByText(/0 modelli di 1/)).toBeVisible();
	expect(screen.getByText('OpenAI (GPT)', { exact: true }).query()).toBeNull();
	await screen.getByRole('button', { name: 'Scegli i modelli di Groq' }).click();
	expect(ui.impostazioni).toMatchObject({ sezione: 'chiave', chiave: 'groq' });
});

test('fuori dall’app desktop (senza client) le chiavi non si gestiscono, e lo dice', async () => {
	const screen = await render(ImpAi);
	await expect
		.element(screen.getByText("La gestione delle chiavi è disponibile solo nell'app desktop."))
		.toBeVisible();
});

// ── La pagina della chiave ───────────────────────────────────────────────────

test('la pagina: «‹ La tua AI», gli undici fornitori con le frecce, il campo password; a11y pulita', async () => {
	ui.impostazioni = { aperta: true, sezione: 'chiave' };
	const screen = await render(ImpChiave, { client: client() });
	await expect.element(screen.getByText('Aggiungi una chiave')).toBeVisible();
	const tasti = fornitori(screen).getByRole('radio');
	await expect.poll(() => tasti.elements().length).toBe(11);
	const nomi = tasti.elements().map((e) => e.textContent?.trim());
	expect(nomi).toEqual([
		'Anthropic',
		'OpenAI',
		'Google',
		'Cerebras',
		'Groq',
		'OpenRouter',
		'Kimi',
		'Qwen',
		'GLM',
		'Lumo',
		'Personalizzato'
	]);
	await expect
		.element(fornitori(screen).getByRole('radio', { name: 'Anthropic' }))
		.toHaveAttribute('aria-checked', 'true');
	// la chiave non si vede mai: è un campo password
	await expect.element(campoChiave(screen)).toHaveAttribute('type', 'password');
	await expect.element(screen.getByText(/pagina delle chiavi API di Anthropic/)).toBeVisible();
	// Lumo (Proton): dove si crea la chiave e quale piano serve
	(fornitori(screen).getByRole('radio', { name: 'Lumo' }).element() as HTMLElement).click();
	await expect.element(screen.getByText(/Lumo Ultra, Proton Visionary/)).toBeVisible();
	await expect
		.element(campoChiave(screen))
		.toHaveAttribute('placeholder', 'Incolla la chiave (chiave API di Lumo)');
	(fornitori(screen).getByRole('radio', { name: 'Anthropic' }).element() as HTMLElement).click();
	// il fuoco entra su «‹ La tua AI»
	await expect.element(screen.getByRole('button', { name: 'La tua AI' })).toHaveFocus();

	// le frecce scelgono: un solo posto nel giro del Tab
	(fornitori(screen).getByRole('radio', { name: 'Anthropic' }).element() as HTMLElement).focus();
	await userEvent.keyboard('{ArrowRight}');
	await expect
		.element(fornitori(screen).getByRole('radio', { name: 'OpenAI' }))
		.toHaveAttribute('aria-checked', 'true');
	await userEvent.keyboard('{ArrowLeft}');
	await userEvent.keyboard('{ArrowLeft}');
	await expect
		.element(fornitori(screen).getByRole('radio', { name: 'Personalizzato' }))
		.toHaveAttribute('aria-checked', 'true');
	await expect.element(screen.getByLabelText('Indirizzo')).toBeVisible();
	await expectNoA11yViolations(document.body);

	await screen.getByRole('button', { name: 'La tua AI' }).click();
	expect(ui.impostazioni.sezione).toBe('ai');
});

test('chiave valida: la salva, la pagina diventa «La chiave di Google», i modelli nascono tutti accesi', async () => {
	const saved: Array<[ApiProviderId, string]> = [];
	const gemini = [
		{ id: 'gemini-3.5-flash', displayName: 'Gemini 3.5 Flash' },
		{ id: 'gemini-3.5-pro', displayName: 'Gemini 3.5 Pro' }
	];
	ui.impostazioni = { aperta: true, sezione: 'chiave' };
	const screen = await render(ImpChiave, {
		client: client({
			setKey: async (p, k) => {
				saved.push([p, k]);
				return gemini;
			}
		})
	});
	await fornitori(screen).getByRole('radio', { name: 'Google' }).click();
	await expect.element(screen.getByText(/Da giugno 2026 Google rifiuta/)).toBeVisible();
	await campoChiave(screen).fill('AQ.test-123');
	await userEvent.keyboard('{Enter}');

	expect(saved).toEqual([['google', 'AQ.test-123']]);
	await expect.element(screen.getByText('La chiave di Google')).toBeVisible();
	expect(ui.impostazioni.chiave).toBe('google');
	expect(preferences.enabledModels.google).toEqual(['gemini-3.5-flash', 'gemini-3.5-pro']);
	await expect.element(screen.getByText('Scegli i modelli da offrire')).toBeVisible();
	await expect.element(screen.getByRole('checkbox', { name: 'Gemini 3.5 Flash' })).toHaveFocus();
	await expect.element(screen.getByText(/2 di 2 modelli nel menu/)).toBeVisible();
	// la chiave non torna nel campo
	await expect.element(campoChiave(screen)).toHaveValue('');
	// con la chiave salvata gli altri fornitori non si scelgono
	await expect
		.element(fornitori(screen).getByRole('radio', { name: 'OpenAI' }))
		.toHaveAttribute('aria-disabled', 'true');
});

test("chiave rifiutata: l'errore sotto il campo (role=alert), il campo segnato, niente modelli salvati", async () => {
	ui.impostazioni = { aperta: true, sezione: 'chiave' };
	const screen = await render(ImpChiave, {
		client: client({
			setKey: async () => {
				throw new Error('chiave API non valida o revocata');
			}
		})
	});
	await campoChiave(screen).fill('sk-ant-sbagliata');
	await prova(screen).click();
	await expect
		.element(screen.getByRole('alert'))
		.toHaveTextContent('chiave API non valida o revocata');
	await expect.element(campoChiave(screen)).toHaveAttribute('aria-invalid', 'true');
	await expect.element(campoChiave(screen)).toHaveFocus();
	expect(preferences.providerModels.anthropic).toEqual([]);
	await expect.element(screen.getByText('Aggiungi una chiave')).toBeVisible();
});

test('il campo vuoto si dice vicino al campo, senza provare niente', async () => {
	let chiamato = false;
	ui.impostazioni = { aperta: true, sezione: 'chiave' };
	const screen = await render(ImpChiave, {
		client: client({
			setKey: async () => {
				chiamato = true;
				return MODELS;
			}
		})
	});
	await prova(screen).click();
	await expect.element(screen.getByRole('alert')).toMatchTextContent(/campo della chiave è vuoto/);
	await expect.element(campoChiave(screen)).toHaveAttribute('aria-invalid', 'true');
	expect(chiamato).toBe(false);
});

test('Personalizzato: l’indirizzo dev’essere un indirizzo, poi setKey riceve indirizzo e chiave', async () => {
	let received: { p: ApiProviderId; k: string; b?: string } | null = null;
	ui.impostazioni = { aperta: true, sezione: 'chiave' };
	const screen = await render(ImpChiave, {
		client: client({
			setKey: async (p, k, b) => {
				received = { p, k, ...(b !== undefined ? { b } : {}) };
				return [{ id: 'mistral-large', displayName: 'mistral-large' }];
			}
		})
	});
	await fornitori(screen).getByRole('radio', { name: 'Personalizzato' }).click();
	const indirizzo = screen.getByLabelText('Indirizzo');
	await expect.element(indirizzo).toBeVisible();

	await campoChiave(screen).fill('sk-qualcosa');
	await indirizzo.fill('api.mistral.ai');
	await prova(screen).click();
	await expect.element(screen.getByRole('alert')).toMatchTextContent(/non sembra un indirizzo/);
	await expect.element(indirizzo).toHaveAttribute('aria-invalid', 'true');
	expect(received).toBeNull();

	await indirizzo.fill('https://api.mistral.ai/v1');
	await prova(screen).click();
	expect(received).toEqual({ p: 'custom', k: 'sk-qualcosa', b: 'https://api.mistral.ai/v1' });
	await expect.element(screen.getByText('La chiave di Personalizzato')).toBeVisible();
	await expect
		.element(screen.getByText('https://api.mistral.ai/v1', { exact: true }))
		.toBeInTheDocument();
});

test('i modelli di una chiave salvata: quelli spuntati sono quelli offerti nel menu della domanda', async () => {
	preferences.setProviderModels('anthropic', MODELS);
	ui.impostazioni = { aperta: true, sezione: 'chiave', chiave: 'anthropic' };
	const screen = await render(ImpChiave, {
		client: client({ keyStatus: async (p) => p === 'anthropic' })
	});
	await expect.element(screen.getByText('La chiave di Anthropic')).toBeVisible();
	await expect.element(screen.getByText(/2 di 2 modelli nel menu/)).toBeInTheDocument();
	await expect.element(screen.getByRole('checkbox', { name: 'Claude Opus 4.8' })).toBeChecked();
	await screen.getByRole('checkbox', { name: 'Claude Haiku 4.5' }).click();
	expect(preferences.enabledModels.anthropic).toEqual(['claude-opus-4-8']);
	await expect.element(screen.getByText(/1 di 2 modelli nel menu/)).toBeInTheDocument();

	const labels = buildModelOptions({
		subscription: preferences.channels.subscription,
		enabledModels: preferences.enabledModels,
		modelInfo: preferences.providerModels
	}).map((o) => o.label);
	expect(labels).toContain('Anthropic (Claude) — Claude Opus 4.8');
	expect(labels).not.toContain('Anthropic (Claude) — Claude Haiku 4.5');
	await expectNoA11yViolations(document.body);
});

test('la spunta di tutti a tre stati: «togli tutto» azzera, «spunta tutto» riaccende', async () => {
	preferences.setProviderModels('anthropic', MODELS);
	ui.impostazioni = { aperta: true, sezione: 'chiave', chiave: 'anthropic' };
	const screen = await render(ImpChiave, {
		client: client({ keyStatus: async (p) => p === 'anthropic' })
	});
	const tutti = screen.getByRole('checkbox', { name: 'Tutti nel menu' });
	await expect.element(tutti).toBeChecked();
	await tutti.click();
	expect(preferences.enabledModels.anthropic).toEqual([]);
	await expect.element(screen.getByText(/0 di 2 modelli nel menu/)).toBeInTheDocument();
	await screen.getByRole('checkbox', { name: 'Nessuno nel menu' }).click();
	expect(preferences.enabledModels.anthropic).toEqual(['claude-opus-4-8', 'claude-haiku-4-5']);
	await screen.getByRole('checkbox', { name: 'Claude Haiku 4.5' }).click();
	const meta = screen.getByRole('checkbox', { name: 'Alcuni nel menu' });
	expect((meta.element() as HTMLInputElement).indeterminate).toBe(true);
});

test('«Aggiorna l’elenco» richiede i modelli; «Rimuovi la chiave» la toglie, lo dice e torna a «La tua AI»', async () => {
	preferences.setProviderModels('anthropic', MODELS);
	let cleared: ApiProviderId | null = null;
	let chiesti = 0;
	ui.impostazioni = { aperta: true, sezione: 'chiave', chiave: 'anthropic' };
	const screen = await render(ImpChiave, {
		client: client({
			keyStatus: async (p) => p === 'anthropic',
			models: async () => {
				chiesti++;
				return [...MODELS, { id: 'claude-sonnet-5', displayName: 'Claude Sonnet 5' }];
			},
			clearKey: async (p) => {
				cleared = p;
			}
		})
	});
	await screen.getByRole('button', { name: "Aggiorna l'elenco" }).click();
	await expect.element(screen.getByRole('checkbox', { name: 'Claude Sonnet 5' })).toBeVisible();
	expect(chiesti).toBe(1);

	await screen.getByRole('button', { name: 'Rimuovi la chiave' }).click();
	await expect.poll(() => cleared).toBe('anthropic');
	expect(preferences.providerModels.anthropic).toEqual([]);
	expect(avvisi.map((a) => a.titolo)).toContain('Ho rimosso la chiave di Anthropic');
	expect(ui.impostazioni.sezione).toBe('ai');
});

test('la pagina propone un fornitore SENZA chiave (niente chiave rifatta per sbaglio)', async () => {
	preferences.setProviderModels('anthropic', MODELS);
	ui.impostazioni = { aperta: true, sezione: 'chiave' };
	const screen = await render(ImpChiave, {
		client: client({ keyStatus: async (p) => p === 'anthropic' })
	});
	await expect
		.element(fornitori(screen).getByRole('radio', { name: 'OpenAI' }))
		.toHaveAttribute('aria-checked', 'true');
});

test('a prova di distrazione: una chiave con zero modelli accesi e Claude spenta → avviso «nessuna sorgente»', async () => {
	preferences.setChannel('subscription', false);
	preferences.setProviderModels('anthropic', MODELS);
	preferences.setEnabledModels('anthropic', []);
	const screen = await render(ImpAi, {
		client: client({ keyStatus: async (p) => p === 'anthropic' })
	});
	await expect
		.element(riga(screen, 'Anthropic (Claude)').getByText(/0 modelli di 2/))
		.toBeVisible();
	await expect.element(screen.getByText(/Nessuna AI attiva/)).toBeVisible();
});
