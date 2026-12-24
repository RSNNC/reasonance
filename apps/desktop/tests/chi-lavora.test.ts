import { test, expect, vi, beforeEach } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import ChiLavora from '../src/lib/interfaccia/menu/ChiLavora.svelte';
import { buildModelOptions, type ModelOption } from '../src/lib/chat/modelSelection';
import { profili } from '../src/lib/transport/profili.svelte';
import { startupState } from '../src/lib/transport/startupState.svelte';

// #197 — «Chi lavora con te» (design system, #menu-ai; non il `<select>` del sistema, che su Linux/GTK è bianco e rompe
// il tema): una riga per AI con il suo stato in parole; l'AI di adesso porta i suoi modelli come scelte con la spunta.
// Si apre, si sceglie col mouse e con la tastiera, Esc chiude senza scegliere, «Collega un'altra AI» porta alle
// Impostazioni. In una chat già cominciata le altre AI dicono che aprono una chat nuova (#350; il cambio vero è in
// chat-interaction.test.ts).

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
		id: 'sub:sonnet',
		label: 'Claude (abbonamento) — Sonnet',
		selection: { channel: 'subscription', model: 'sonnet' }
	},
	{
		id: 'cli:codex:default',
		label: 'Codex (account ChatGPT) — Automatico',
		selection: { channel: 'cli', cli: 'codex', model: 'default' }
	},
	{
		id: 'api:groq:llama',
		label: 'Groq — llama',
		selection: { channel: 'api', provider: 'groq', modelId: 'llama' }
	}
];

let ancora: HTMLButtonElement;
beforeEach(async () => {
	await page.viewport(1280, 800);
	ancora = document.createElement('button');
	ancora.textContent = 'apri';
	document.body.appendChild(ancora);
	return () => ancora.remove();
});

const menu = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('dialog', { name: 'Chi lavora con te' });

test('chiuso non si vede; aperto ha le AI per gruppo, con il loro stato, e i modelli dell’AI di adesso', async () => {
	const screen = await render(ChiLavora, {
		aperto: false,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:sonnet',
		onScegli: () => {},
		onCollega: () => {}
	});
	await expect.element(menu(screen)).not.toBeInTheDocument();

	await screen.rerender({ aperto: true });
	await expect.element(menu(screen)).toBeVisible();
	await expect.element(screen.getByText('Sul computer')).toBeVisible();
	await expect.element(screen.getByText('Con una chiave')).toBeVisible();
	// l'AI di adesso è Claude, e dentro il modello scelto è Sonnet
	await expect.element(screen.getByText(/^pronta · /).first()).toBeVisible();
	await expect
		.element(screen.getByRole('radio', { name: 'Sonnet' }))
		.toHaveAttribute('aria-checked', 'true');
	await expect
		.element(screen.getByRole('radio', { name: 'Opus' }))
		.toHaveAttribute('aria-checked', 'false');
	// le altre AI sono righe da toccare, senza le loro scelte dentro
	await expect.element(screen.getByRole('button', { name: /^Codex/ })).toBeVisible();
	await expect
		.element(screen.getByRole('radiogroup', { name: 'Modelli di Codex' }))
		.not.toBeInTheDocument();
});

test('click: scegliere un modello o un’AI chiama onScegli e chiude', async () => {
	const onScegli = vi.fn();
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:default',
		onScegli,
		onCollega: () => {}
	});
	await screen.getByRole('radio', { name: 'Opus' }).click();
	expect(onScegli).toHaveBeenLastCalledWith('sub:opus');
	await expect.element(menu(screen)).not.toBeInTheDocument();

	await screen.rerender({ aperto: true });
	await screen.getByRole('button', { name: /^Groq/ }).click();
	expect(onScegli).toHaveBeenLastCalledWith('api:groq:llama');
	await expect.element(menu(screen)).not.toBeInTheDocument();
});

test('tastiera: il fuoco parte dalla scelta, le frecce si muovono, Invio sceglie, Esc chiude senza scegliere', async () => {
	const onScegli = vi.fn();
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:default',
		onScegli,
		onCollega: () => {}
	});
	// il fuoco va sulla scelta di adesso (Automatico di Claude)
	await expect.element(screen.getByRole('radio', { name: 'Automatico' })).toHaveFocus();
	await userEvent.keyboard('{ArrowDown}');
	await expect.element(screen.getByRole('radio', { name: 'Opus' })).toHaveFocus();
	await userEvent.keyboard('{Enter}');
	expect(onScegli).toHaveBeenCalledWith('sub:opus');

	await screen.rerender({ aperto: true });
	await expect.element(menu(screen)).toBeVisible();
	await userEvent.keyboard('{Escape}');
	await expect.element(menu(screen)).not.toBeInTheDocument();
	expect(onScegli).toHaveBeenCalledTimes(1);
	// Esc riporta il fuoco a chi l'ha aperto
	expect(document.activeElement).toBe(ancora);
});

test('«Collega un’altra AI» porta alle Impostazioni; senza AI collegate il menu lo dice', async () => {
	const onCollega = vi.fn();
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: [],
		scelto: '',
		onScegli: () => {},
		onCollega
	});
	await expect
		.element(screen.getByText('Nessuna AI collegata. Collegane una per cominciare.'))
		.toBeVisible();
	await screen.getByRole('button', { name: "Collega un'altra AI" }).click();
	expect(onCollega).toHaveBeenCalledTimes(1);
	await expect.element(menu(screen)).not.toBeInTheDocument();
});

test('lo spazio della chat sta in fondo al menu, quando si sa', async () => {
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI,
		scelto: 'sub:default',
		spazio: 'C’è ancora molto spazio in questa chat.',
		onScegli: () => {},
		onCollega: () => {}
	});
	await expect.element(screen.getByText('C’è ancora molto spazio in questa chat.')).toBeVisible();
});

test('#350 chat cominciata: i modelli della sua AI si scelgono, le altre AI dicono che aprono una chat nuova', async () => {
	const onScegli = vi.fn();
	const OPZIONI_CODEX: ModelOption[] = [
		...OPZIONI,
		{
			id: 'cli:codex:gpt-5.5',
			label: 'Codex (account ChatGPT) — gpt-5.5',
			selection: { channel: 'cli', cli: 'codex', model: 'gpt-5.5' }
		}
	];
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: OPZIONI_CODEX,
		scelto: 'sub:opus',
		aiDellaChat: 'sub',
		onScegli,
		onCollega: () => {}
	});
	// Claude, l'AI della chat: i suoi modelli ci sono e si scelgono
	await expect.element(screen.getByRole('radiogroup', { name: 'Modelli di Claude' })).toBeVisible();
	await screen.getByRole('radio', { name: 'Sonnet' }).click();
	expect(onScegli).toHaveBeenLastCalledWith('sub:sonnet');

	await screen.rerender({ aperto: true });
	// le altre AI restano, dicono che cosa succede (#345: la chat continua con loro e ricevono la chat fin qui) e non mostrano i loro modelli
	const codex = screen.getByRole('button', { name: /^Codex/ });
	await expect.element(codex).toMatchTextContent(/riceve le parti principali della chat/);
	await expect
		.element(screen.getByRole('button', { name: /^Groq/ }))
		.toMatchTextContent(/riceve le parti principali della chat/);
	await expect.element(screen.getByText('apre una chat nuova')).not.toBeInTheDocument();
	await codex.click();
	expect(onScegli).toHaveBeenLastCalledWith('cli:codex:default');

	// un'AI che ha già lavorato nella chat, se intanto è successo qualcosa, dice che riceve solo quello; se non è successo niente non dice «intanto»
	// (nessuna nota: la chat non ha niente da farle sapere)
	await screen.rerender({ aperto: true, usate: ['sub', 'cli:codex'], conNovita: [] });
	await expect.element(codex).not.toMatchTextContent(/intanto/);
	await expect.element(codex).not.toMatchTextContent(/riceve le parti principali/);
	await screen.rerender({ aperto: true, usate: ['sub', 'cli:codex'], conNovita: ['cli:codex'] });
	await expect.element(codex).toMatchTextContent(/riceve ciò che è successo intanto/);
	await expect
		.element(screen.getByRole('button', { name: /^Groq/ }))
		.toMatchTextContent(/riceve le parti principali della chat/);

	// prima del primo messaggio (nessuna AI della chat) nessuna nota; scelto Codex, i suoi modelli
	await screen.rerender({ aperto: true, aiDellaChat: undefined, scelto: 'cli:codex:default' });
	await expect.element(screen.getByRole('radiogroup', { name: 'Modelli di Codex' })).toBeVisible();
	await expect.element(screen.getByText(/riceve le parti principali/)).not.toBeInTheDocument();
});

// #373 (P19, giudizio 6 e 9): con più account l'account della chat è il primo di quelli della sua AI (come nel disegno: il
// blocco con i modelli sta dove sta l'AI, gli altri le vengono dietro), e «Collega» di un account senza accesso, a chat
// cominciata, non lascia la chat (apre Collega e basta: prima apriva subito una chat nuova).
const A = 'p-2f9a1c00';
const B = 'p-8d03be00';
function treAccount(): ModelOption[] {
	startupState.setCliProbe({
		cli: 'claude',
		detect: { installed: true, path: null, version: '1' },
		ready: true
	});
	profili.elenchi = {
		claude: {
			base: null,
			profili: [
				{ id: A, nome: null, numero: 2 },
				{ id: B, nome: null, numero: 3 }
			]
		}
	};
	profili.info = {
		'claude|': { email: 'marta@casa.it', plan: 'pro', organization: null },
		[`claude|${A}`]: { email: 'lavoro@studio.it', plan: 'max', organization: null }
	};
	profili.accesso = { [`claude|${A}`]: 'si', [`claude|${B}`]: 'no' };
	return buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		conti: {
			claude: profili.conti('claude').map((c) => ({
				id: c.id,
				nome: c.nome,
				presenza: c.stato === 'pronto' ? true : 'da-collegare'
			}))
		}
	});
}

test('#373 con più account, quello della chat è il primo e porta i modelli; gli altri vengono dietro', async () => {
	const opzioni = treAccount();
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni,
		scelto: `sub@${A}:opus`,
		aiDellaChat: `sub@${A}`,
		onScegli: () => {},
		onCollega: () => {}
	});
	await expect.element(menu(screen)).toBeVisible();
	const righe = [...document.querySelectorAll('#menu-ai .menu__voce')].map((r) =>
		(r.querySelector('.menu__stato')?.textContent ?? '').trim()
	);
	expect(righe.slice(0, 3)).toEqual([
		'pronta · lavoro@studio.it',
		'pronta · marta@casa.it',
		'da collegare · Account 3'
	]);
	// il primo è quello con i modelli
	await expect.element(screen.getByRole('radiogroup', { name: 'Modelli di Claude' })).toBeVisible();
	expect(document.querySelector('#menu-ai .menu__voce--ai .menu__stato')?.textContent).toContain(
		'lavoro@studio.it'
	);
});

test('#373 «Collega» di un account senza accesso, a chat cominciata: non apre una chat nuova, apre Collega', async () => {
	const opzioni = treAccount();
	const onScegli = vi.fn();
	const onDaCollegare = vi.fn();
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni,
		scelto: `sub@${A}:opus`,
		aiDellaChat: `sub@${A}`,
		onScegli,
		onCollega: () => {},
		onDaCollegare
	});
	await screen.getByRole('button', { name: /da collegare · Account 3/ }).click();
	expect(onScegli).not.toHaveBeenCalled();
	expect(onDaCollegare).toHaveBeenCalledWith('claude', B);
});

test('#373 «Collega» di un account senza accesso in una chat nuova: lo sceglie e apre Collega (come prima)', async () => {
	const opzioni = treAccount();
	const onScegli = vi.fn();
	const onDaCollegare = vi.fn();
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni,
		scelto: `sub@${A}:opus`,
		onScegli,
		onCollega: () => {},
		onDaCollegare
	});
	await screen.getByRole('button', { name: /da collegare · Account 3/ }).click();
	expect(onScegli).toHaveBeenCalledWith(`sub@${B}:default`);
	expect(onDaCollegare).toHaveBeenCalledWith('claude', B);
});

// Corsa dell'avvio (#373, giudizio-373-quater): i controlli delle AI finiscono uno alla volta, e chi apre il menu nel primo
// secondo ha davanti solo quelle che hanno già risposto. Una riga che si inserisce sopra quella che la mano sta per toccare
// la sposta: nell'app vera «Codex» finiva su Antigravity (o, se la riga arrivava fra il tocco e il rilascio, il clic andava
// perso e il menu restava aperto). Qui le righe di quando il menu si è aperto restano dove sono.
const ANTIGRAVITY: ModelOption = {
	id: 'cli:antigravity:default',
	label: 'Antigravity — Automatico',
	selection: { channel: 'cli', cli: 'antigravity', model: 'default' }
};
const FABLE: ModelOption = {
	id: 'sub:fable',
	label: 'Claude (abbonamento) — Fable',
	selection: { channel: 'subscription', model: 'fable' }
};
/** Come l'avvio: Claude e Codex hanno già risposto, Antigravity e i modelli veri di Claude no. */
const PRESTO = OPZIONI.filter((o) => !o.id.startsWith('api:'));
/** Poi Antigravity risponde (sta fra Claude e Codex), e Claude dice anche Fable (fra Opus e Sonnet). */
const DOPO: ModelOption[] = [PRESTO[0]!, PRESTO[1]!, FABLE, PRESTO[2]!, ANTIGRAVITY, PRESTO[3]!];
const alto = (el: { element(): Element }) => Math.round(el.element().getBoundingClientRect().top);

test('corsa dell’avvio: un’AI che risponde a menu aperto non sposta le righe sotto la mano, e alla prossima apertura va al suo posto', async () => {
	const onScegli = vi.fn();
	const screen = await render(ChiLavora, {
		aperto: true,
		ancora,
		opzioni: PRESTO,
		scelto: 'sub:default',
		onScegli,
		onCollega: () => {}
	});
	const codex = screen.getByRole('button', { name: /^Codex/ });
	await expect.element(codex).toBeVisible();
	const prima = alto(codex);

	await screen.rerender({ opzioni: DOPO });
	// Antigravity c'è, in fondo; Fable non si vede finché il menu è aperto; Codex non si è mosso di un pixel
	await expect.element(screen.getByRole('button', { name: /^Antigravity/ })).toBeVisible();
	await expect.element(screen.getByRole('radio', { name: 'Fable' })).not.toBeInTheDocument();
	expect(alto(codex)).toBe(prima);
	expect(alto(screen.getByRole('button', { name: /^Antigravity/ }))).toBeGreaterThan(prima);
	// e il tocco dove stava Codex è su Codex
	await codex.click();
	expect(onScegli).toHaveBeenLastCalledWith('cli:codex:default');

	// riaperto: l'ordine è quello vero (Claude, Antigravity, Codex) e Fable c'è
	await screen.rerender({ aperto: true });
	await expect.element(screen.getByRole('radio', { name: 'Fable' })).toBeVisible();
	expect(alto(screen.getByRole('button', { name: /^Antigravity/ }))).toBeLessThan(
		alto(screen.getByRole('button', { name: /^Codex/ }))
	);
});

test('corsa dell’avvio, forma del telefono: il foglio cresce verso l’alto, e le AI nuove aspettano la prossima apertura', async () => {
	document.documentElement.setAttribute('data-stretta', '');
	try {
		const screen = await render(ChiLavora, {
			aperto: true,
			ancora,
			opzioni: PRESTO,
			scelto: 'sub:default',
			onScegli: () => {},
			onCollega: () => {}
		});
		const codex = screen.getByRole('button', { name: /^Codex/ });
		await expect.element(codex).toBeVisible();
		const prima = alto(codex);
		await screen.rerender({ opzioni: DOPO });
		await expect
			.element(screen.getByRole('button', { name: /^Antigravity/ }))
			.not.toBeInTheDocument();
		expect(alto(codex)).toBe(prima);
		await screen.rerender({ aperto: false });
		await screen.rerender({ aperto: true });
		await expect.element(screen.getByRole('button', { name: /^Antigravity/ })).toBeVisible();
	} finally {
		document.documentElement.removeAttribute('data-stretta');
	}
});
