import { test, expect } from 'vitest';
import {
	buildModelOptions,
	defaultSelection,
	parseSelection,
	placeholderComposer,
	nomeInterlocutore,
	diInterlocutore,
	serializeSelection,
	stessaAi,
	nomeDellaScelta,
	instradamento,
	type ModelSelection
} from '../src/lib/chat/modelSelection';
import { nomeDelModello } from '../src/lib/transport/ai';

test('serialize/parse round-trip per abbonamento e api (modelId con ":" incluso)', () => {
	const cases: ModelSelection[] = [
		{ channel: 'subscription', model: 'default' },
		{ channel: 'subscription', model: 'opus' },
		{ channel: 'api', provider: 'groq', modelId: 'llama-3.3-70b-versatile' },
		{ channel: 'api', provider: 'openrouter', modelId: 'z-ai/glm-5.2:free' }
	];
	for (const sel of cases) {
		expect(parseSelection(serializeSelection(sel))).toEqual(sel);
	}
	expect(parseSelection('spazzatura')).toBeNull();
});

test('buildModelOptions: abbonamento attivo → 4 voci alias etichettate', () => {
	const opts = buildModelOptions({ subscription: true, enabledModels: {}, modelInfo: {} });
	expect(opts.map((o) => o.label)).toEqual([
		'Claude (abbonamento) — Automatico',
		'Claude (abbonamento) — Opus',
		'Claude (abbonamento) — Sonnet',
		'Claude (abbonamento) — Haiku'
	]);
	expect(opts[0]?.selection).toEqual({ channel: 'subscription', model: 'default' });
});

test('buildModelOptions: solo i modelli ABILITATI per provider, etichetta "Provider — Modello"', () => {
	const opts = buildModelOptions({
		subscription: false,
		enabledModels: { groq: ['llama-3.3-70b-versatile'], anthropic: ['claude-opus-4-8'] },
		modelInfo: {
			groq: [{ id: 'llama-3.3-70b-versatile', displayName: 'llama-3.3-70b-versatile' }],
			anthropic: [
				{ id: 'claude-opus-4-8', displayName: 'Claude Opus 4.8' },
				{ id: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5' } // disponibile ma NON abilitato
			]
		}
	});
	const labels = opts.map((o) => o.label);
	expect(labels).toContain('Groq — llama-3.3-70b-versatile');
	expect(labels).toContain('Anthropic (Claude) — Claude Opus 4.8');
	expect(labels).not.toContain('Anthropic (Claude) — Claude Haiku 4.5'); // non abilitato → assente
});

test('buildModelOptions: aggregazione abbonamento + API insieme (canali multipli)', () => {
	const opts = buildModelOptions({
		subscription: true,
		enabledModels: { groq: ['m1'] },
		modelInfo: { groq: [{ id: 'm1', displayName: 'Modello 1' }] }
	});
	// 4 abbonamento + 1 api
	expect(opts).toHaveLength(5);
	expect(opts.at(-1)?.label).toBe('Groq — Modello 1');
});

test('gate chiave: un provider senza chiave confermata NON compare (niente «fantasma»)', () => {
	const opts = buildModelOptions({
		subscription: false,
		enabledModels: { groq: ['m1'], anthropic: ['claude-opus-4-8'] },
		modelInfo: {
			groq: [{ id: 'm1', displayName: 'Modello 1' }],
			anthropic: [{ id: 'claude-opus-4-8', displayName: 'Claude Opus 4.8' }]
		},
		// groq ha modelli abilitati ma NESSUNA chiave; anthropic sì.
		keyedProviders: { anthropic: true }
	});
	const labels = opts.map((o) => o.label);
	expect(labels).toContain('Anthropic (Claude) — Claude Opus 4.8');
	expect(labels).not.toContain('Groq — Modello 1'); // gate: chiave assente → nascosto
});

test('gate chiave: `keyedProviders` omesso → nessun filtro (retro-compatibile)', () => {
	const opts = buildModelOptions({
		subscription: false,
		enabledModels: { groq: ['m1'] },
		modelInfo: { groq: [{ id: 'm1', displayName: 'Modello 1' }] }
	});
	expect(opts.map((o) => o.label)).toEqual(['Groq — Modello 1']);
});

test('disambiguazione: stesso modelId su due provider → etichette distinte', () => {
	const opts = buildModelOptions({
		subscription: false,
		enabledModels: { groq: ['gpt-oss-120b'], cerebras: ['gpt-oss-120b'] },
		modelInfo: {
			groq: [{ id: 'gpt-oss-120b', displayName: 'gpt-oss-120b' }],
			cerebras: [{ id: 'gpt-oss-120b', displayName: 'gpt-oss-120b' }]
		}
	});
	expect(opts.map((o) => o.label)).toEqual(['Groq — gpt-oss-120b', 'Cerebras — gpt-oss-120b']);
	// e gli id serializzati sono distinti (provider nel prefisso)
	expect(new Set(opts.map((o) => o.id)).size).toBe(2);
});

test('defaultSelection: prima opzione, o null se nessun canale/modello attivo', () => {
	const none = buildModelOptions({ subscription: false, enabledModels: {}, modelInfo: {} });
	expect(defaultSelection(none)).toBeNull();
	const some = buildModelOptions({ subscription: true, enabledModels: {}, modelInfo: {} });
	expect(defaultSelection(some)).toEqual({ channel: 'subscription', model: 'default' });
});

// ── #209 fetta 1: canale CLI aggiuntive (oggi antigravity, al posto di gemini: #359) ──

test('#209 roundtrip cli: serializza/parsa la selezione della CLI antigravity', () => {
	const sel = { channel: 'cli', cli: 'antigravity', model: 'default' } as const;
	expect(parseSelection(serializeSelection(sel))).toEqual(sel);
	expect(serializeSelection(sel)).toBe('cli:antigravity:default');
	expect(parseSelection('cli:')).toBeNull();
});

test('#359 buildModelOptions: antigravity attiva → voce «Antigravity (account Google) — Automatico»', () => {
	const opts = buildModelOptions({
		subscription: false,
		enabledModels: {},
		modelInfo: {},
		clis: { antigravity: true }
	});
	expect(opts.map((o) => o.label)).toEqual(['Antigravity (account Google) — Automatico']);
	expect(opts[0]?.selection).toEqual({ channel: 'cli', cli: 'antigravity', model: 'default' });
});

test('#209 buildModelOptions: antigravity spenta/non rilevata → nessuna voce CLI', () => {
	const off = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		clis: { antigravity: false }
	});
	expect(off.some((o) => o.selection.channel === 'cli')).toBe(false);
	const absent = buildModelOptions({ subscription: true, enabledModels: {}, modelInfo: {} });
	expect(absent.some((o) => o.selection.channel === 'cli')).toBe(false);
});

test('#209 fetta 2: qwen attiva → voce «Qwen Code — Automatico»; roundtrip id', () => {
	const sel = { channel: 'cli', cli: 'qwen', model: 'default' } as const;
	expect(parseSelection(serializeSelection(sel))).toEqual(sel);
	const opts = buildModelOptions({
		subscription: false,
		enabledModels: {},
		modelInfo: {},
		clis: { antigravity: true, qwen: true }
	});
	expect(opts.map((o) => o.label)).toEqual([
		'Antigravity (account Google) — Automatico',
		'Qwen Code — Automatico'
	]);
});

test('#209 fetta 3: codex attiva → voce «Codex (account ChatGPT) — Automatico»; roundtrip id', () => {
	const sel = { channel: 'cli', cli: 'codex', model: 'default' } as const;
	expect(parseSelection(serializeSelection(sel))).toEqual(sel);
	const opts = buildModelOptions({
		subscription: false,
		enabledModels: {},
		modelInfo: {},
		clis: { codex: true }
	});
	expect(opts.map((o) => o.label)).toEqual(['Codex (account ChatGPT) — Automatico']);
});

test('#209 fetta 4: opencode attiva → voce «opencode — Automatico»; roundtrip id', () => {
	const sel = { channel: 'cli', cli: 'opencode', model: 'default' } as const;
	expect(parseSelection(serializeSelection(sel))).toEqual(sel);
	const opts = buildModelOptions({
		subscription: false,
		enabledModels: {},
		modelInfo: {},
		clis: { opencode: true }
	});
	expect(opts.map((o) => o.label)).toEqual(['opencode — Automatico']);
});

test('#271 il composer dice a CHI stai scrivendo, non sempre «Claude»', () => {
	// Il bug: placeholder cablato su «Scrivi a Claude…» anche in una chat con Codex o Gemini.
	expect(placeholderComposer(parseSelection('sub:default'))).toBe('Scrivi a Claude…');
	expect(placeholderComposer(parseSelection('sub:opus'))).toBe('Scrivi a Claude…');
	expect(placeholderComposer(parseSelection('cli:codex:default'))).toBe('Scrivi a Codex…');
	expect(placeholderComposer(parseSelection('cli:antigravity:default'))).toBe(
		'Scrivi ad Antigravity…'
	);
	// una chat salvata con Gemini CLI (ritirata, #359) dice ancora con chi era
	expect(placeholderComposer(parseSelection('cli:gemini:default'))).toBe('Scrivi a Gemini…');
	expect(placeholderComposer(parseSelection('cli:qwen:default'))).toBe('Scrivi a Qwen…');
	expect(placeholderComposer(parseSelection('cli:opencode:default'))).toBe('Scrivi a opencode…');
	expect(placeholderComposer(parseSelection('cli:qoder:default'))).toBe('Scrivi a Qoder…');

	// Provider API: generico, perché il nome che conosciamo è quello del fornitore, non
	// dell'interlocutore («Scrivi a Groq…» direbbe la cosa sbagliata).
	expect(placeholderComposer(parseSelection('api:groq:llama-3.3-70b'))).toBe(
		'Scrivi il tuo messaggio…'
	);
	// Nessuna selezione (o id illeggibile): mai un nome inventato.
	expect(placeholderComposer(parseSelection(''))).toBe('Scrivi il tuo messaggio…');
	expect(placeholderComposer(null)).toBe('Scrivi il tuo messaggio…');
});

test('#271 anche il testo per lo screen reader dice a CHI stai parlando', () => {
	// Il difetto peggiore della #271: il placeholder VISIVO seguiva già il canale, ma l'etichetta
	// sr-only, il nome di chi parla e l'aria-label della conversazione dicevano «Claude» anche in una
	// chat con Codex. Chi vede leggeva il nome giusto, chi ascolta no: la versione accessibile era
	// quella sbagliata.
	expect(nomeInterlocutore(parseSelection('sub:default'))).toBe('Claude');
	expect(nomeInterlocutore(parseSelection('cli:codex:default'))).toBe('Codex');
	expect(nomeInterlocutore(parseSelection('cli:opencode:default'))).toBe('opencode');

	// Provider API: generico, per la stessa ragione del placeholder.
	expect(nomeInterlocutore(parseSelection('api:groq:llama-3.3-70b'))).toBe("l'assistente");
	expect(nomeInterlocutore(null)).toBe("l'assistente");
});

test('#271 il genitivo è corretto in italiano, non concatenato a mano', () => {
	// «Ragionamento di » + nome produrrebbe «di l'assistente», che uno screen reader legge davvero.
	expect(diInterlocutore(parseSelection('sub:default'))).toBe('di Claude');
	expect(diInterlocutore(parseSelection('cli:antigravity:default'))).toBe('di Antigravity');
	expect(diInterlocutore(parseSelection('cli:gemini:default'))).toBe('di Gemini');
	expect(diInterlocutore(parseSelection('api:groq:llama-3.3-70b'))).toBe("dell'assistente");
	expect(diInterlocutore(null)).toBe("dell'assistente");
});

// #351: un'AI installata senza accesso resta nel menu, segnata, e non è mai la scelta di partenza.
test('#351 buildModelOptions: «da collegare» resta nel menu segnata; defaultSelection la salta', () => {
	const opts = buildModelOptions({
		subscription: 'da-collegare',
		enabledModels: {},
		modelInfo: {},
		clis: { qwen: 'da-collegare', codex: true }
	});
	expect(opts.filter((o) => o.daCollegare).map((o) => o.id)).toEqual([
		'sub:default',
		'sub:opus',
		'sub:sonnet',
		'sub:haiku',
		'cli:qwen:default'
	]);
	expect(opts.find((o) => o.id === 'cli:codex:default')?.daCollegare).toBeUndefined();
	expect(defaultSelection(opts)).toEqual({ channel: 'cli', cli: 'codex', model: 'default' });
	const soloDaCollegare = buildModelOptions({
		subscription: 'da-collegare',
		enabledModels: {},
		modelInfo: {}
	});
	expect(defaultSelection(soloDaCollegare)).toBeNull();
});

test('#350 la stessa AI: stesso canale e stessa CLI o stesso provider', () => {
	const opus: ModelSelection = { channel: 'subscription', model: 'opus' };
	const sonnet: ModelSelection = { channel: 'subscription', model: 'sonnet' };
	const codex: ModelSelection = { channel: 'cli', cli: 'codex', model: 'default' };
	const codex55: ModelSelection = { channel: 'cli', cli: 'codex', model: 'gpt-5.5' };
	const antigravity: ModelSelection = { channel: 'cli', cli: 'antigravity', model: 'default' };
	const groqA: ModelSelection = { channel: 'api', provider: 'groq', modelId: 'a' };
	const groqB: ModelSelection = { channel: 'api', provider: 'groq', modelId: 'b' };
	const anthropic: ModelSelection = { channel: 'api', provider: 'anthropic', modelId: 'a' };
	expect(stessaAi(opus, sonnet)).toBe(true);
	expect(stessaAi(codex, codex55)).toBe(true);
	expect(stessaAi(groqA, groqB)).toBe(true);
	// Claude con l'abbonamento e Claude con la chiave API sono due posti diversi per la conversazione
	expect(stessaAi(opus, anthropic)).toBe(false);
	expect(stessaAi(anthropic, opus)).toBe(false);
	expect(stessaAi(codex, antigravity)).toBe(false);
	expect(stessaAi(groqA, anthropic)).toBe(false);
	expect(stessaAi(codex, opus)).toBe(false);
});

test('#350 il nome della scelta e il nome del modello vero', () => {
	expect(nomeDellaScelta({ channel: 'subscription', model: 'default' })).toBe('Automatico');
	expect(nomeDellaScelta({ channel: 'subscription', model: 'sonnet' })).toBe('Sonnet');
	expect(nomeDellaScelta({ channel: 'cli', cli: 'codex', model: 'default' })).toBe('Automatico');
	expect(nomeDellaScelta({ channel: 'cli', cli: 'codex', model: 'gpt-5.5' })).toBe('gpt-5.5');
	expect(nomeDellaScelta({ channel: 'api', provider: 'groq', modelId: 'llama-4' })).toBe('llama-4');

	expect(nomeDelModello('claude-sonnet-5-5')).toBe('Sonnet 5.5');
	expect(nomeDelModello('claude-opus-4-8[1m]')).toBe('Opus 4.8');
	expect(nomeDelModello('claude-fable-5')).toBe('Fable 5');
	expect(nomeDelModello('claude-sonnet-4-20250514')).toBe('Sonnet 4');
	expect(nomeDelModello('claude-haiku-4-5-20251001')).toBe('Haiku 4.5');
	// gli altri restano come li dice la CLI
	expect(nomeDelModello('gpt-5.5-codex')).toBe('gpt-5.5-codex');
	expect(nomeDelModello('qwen3-coder-plus')).toBe('qwen3-coder-plus');
	expect(nomeDelModello('claude-3-5-sonnet-20241022')).toBe('claude-3-5-sonnet-20241022');
});

test('#350 ogni turno porta il suo canale e il suo modello (Automatico = «default»)', () => {
	expect(instradamento({ channel: 'subscription', model: 'default' })).toEqual({
		channel: 'subscription',
		model: 'default'
	});
	expect(instradamento({ channel: 'cli', cli: 'codex', model: 'gpt-5.5' })).toEqual({
		channel: 'cli',
		cli: 'codex',
		model: 'gpt-5.5'
	});
	expect(instradamento({ channel: 'api', provider: 'groq', modelId: 'x:free' })).toEqual({
		channel: 'api',
		provider: 'groq',
		model: 'x:free'
	});
	expect(instradamento(null)).toEqual({});
});

test('#350 il menu usa i modelli che ogni CLI ha detto; senza elenco quelli di sempre', () => {
	const opzioni = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		clis: { codex: true, antigravity: true },
		modelli: {
			claude: [
				{ id: 'opus', nome: 'Opus 5.5' },
				{ id: 'fable', nome: 'Fable 5.1' }
			],
			codex: [{ id: 'gpt-6.1-sol', nome: 'GPT-6.1-Sol' }],
			antigravity: []
		}
	});
	expect(opzioni.map((o) => o.id)).toEqual([
		'sub:default',
		'sub:opus',
		'sub:fable',
		'cli:antigravity:default',
		'cli:codex:default',
		'cli:codex:gpt-6.1-sol'
	]);
	expect(opzioni.find((o) => o.id === 'sub:fable')?.label).toBe('Claude (abbonamento) — Fable 5.1');
	expect(opzioni.find((o) => o.id === 'cli:codex:gpt-6.1-sol')?.label).toBe(
		'Codex (account ChatGPT) — GPT-6.1-Sol'
	);
	expect(parseSelection('sub:fable')).toEqual({ channel: 'subscription', model: 'fable' });
	// senza elenco (sonda non ancora tornata): Claude con gli alias di sempre, le altre con Automatico
	const prima = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		clis: { codex: true }
	});
	expect(prima.map((o) => o.id)).toEqual([
		'sub:default',
		'sub:opus',
		'sub:sonnet',
		'sub:haiku',
		'cli:codex:default'
	]);
});

// #345 — la chiave dell'AI: con quella la chat ricorda la sessione di ogni AI. Non dipende dal modello, dipende dall'account.
test('chiaveAi: Claude, le altre CLI e le chiavi API, col modello che non conta e l’account che sì', async () => {
	const { chiaveAi } = await import('../src/lib/chat/modelSelection');
	const { identita } = await import('../src/lib/transport/ai');
	const sceglie = (id: string) => parseSelection(id)!;
	expect(chiaveAi(sceglie('sub:opus'))).toBe('sub');
	expect(chiaveAi(sceglie('sub:sonnet'))).toBe('sub');
	expect(chiaveAi(sceglie('sub@p-2f9a1c00:opus'))).toBe('sub@p-2f9a1c00');
	expect(chiaveAi(sceglie('cli:codex:gpt-5.5'))).toBe('cli:codex');
	expect(chiaveAi(sceglie('cli:codex@p-8d03be00:gpt-5.5'))).toBe('cli:codex@p-8d03be00');
	expect(chiaveAi(sceglie('api:openrouter:anthropic/claude-sonnet-4.5'))).toBe('api:openrouter');
	expect(chiaveAi(null)).toBe('sub');
	// è la stessa chiave dell'identità che il menu raggruppa
	for (const id of ['sub:opus', 'sub@p-2f9a1c00:x', 'cli:codex:y', 'api:groq:llama'])
		expect(identita(sceglie(id)).chiave).toBe(chiaveAi(sceglie(id)));
});
