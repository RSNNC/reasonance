import { afterAll, beforeEach, expect, test, vi } from 'vitest';

// Gli account della stessa AI nella scelta della chat (#373): la scelta porta l'account, il menu ha una riga di voci per
// account, la chat resta col suo account, le chat di prima non cambiano.

(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
vi.mock('@tauri-apps/api/core', () => ({
	invoke: () => Promise.resolve(null),
	Channel: class {}
}));

const {
	accountDellaScelta,
	buildModelOptions,
	instradamento,
	parseSelection,
	sceltaDellaCli,
	serializeSelection,
	stessaAi
} = await import('../src/lib/chat/modelSelection');
const { canaleDi, sceltaIniziale, statoCanali } = await import('../src/lib/chat/sceltaIniziale');
const { accountDellaFamiglia, cliDellaFamiglia, famiglie, identita, nomeConAccount } =
	await import('../src/lib/transport/ai');
const { profili } = await import('../src/lib/transport/profili.svelte');
const { startupState } = await import('../src/lib/transport/startupState.svelte');
const { spiegaErrore } = await import('../src/lib/chat/lavoro');

const A = 'p-2f9a1c00';
const B = 'p-8d03be00';

test("la scelta senza account è com'è sempre stata: le chat di prima restano leggibili e uguali", () => {
	for (const id of ['sub:opus', 'sub:default', 'cli:codex:gpt-5', 'cli:qwen:default']) {
		const sel = parseSelection(id);
		expect(sel, id).not.toBeNull();
		expect(serializeSelection(sel!)).toBe(id);
		expect(accountDellaScelta(sel)).toBeUndefined();
	}
	expect(serializeSelection({ channel: 'subscription', model: 'opus' })).toBe('sub:opus');
	expect(sceltaDellaCli('claude')).toBe('sub:default');
	expect(sceltaDellaCli('codex')).toBe('cli:codex:default');
});

test('la scelta con un account: serializza, rilegge, e un id che non ha la forma di un id si rifiuta', () => {
	const sub = { channel: 'subscription', model: 'opus', profile: A } as const;
	const cod = { channel: 'cli', cli: 'codex', model: 'gpt-5', profile: B } as const;
	expect(serializeSelection(sub)).toBe(`sub@${A}:opus`);
	expect(serializeSelection(cod)).toBe(`cli:codex@${B}:gpt-5`);
	expect(parseSelection(`sub@${A}:opus`)).toEqual(sub);
	expect(parseSelection(`cli:codex@${B}:gpt-5`)).toEqual(cod);
	expect(accountDellaScelta(sub)).toBe(A);
	// un modello con i due punti dentro (opencode: provider/modello:variante) si rilegge intero
	expect(parseSelection(`cli:opencode@${A}:anthropic/x:y`)).toMatchObject({
		model: 'anthropic/x:y'
	});
	for (const male of [
		'sub@:opus',
		'sub@../..:opus',
		'sub@/etc/passwd:opus',
		'sub@P-2F9A1C00:opus',
		'sub@p-2f9a1c0:opus',
		'sub@p-2f9a1c000:opus',
		'cli:codex@x:default',
		'cli:@p-2f9a1c00:default',
		'subx:opus'
	]) {
		expect(parseSelection(male), male).toBeNull();
	}
});

test("la stessa AI e lo stesso account: per un altro account serve una chat nuova, come per un'altra AI", () => {
	const base = parseSelection('sub:opus')!;
	const base2 = parseSelection('sub:sonnet')!;
	const a = parseSelection(`sub@${A}:opus`)!;
	const a2 = parseSelection(`sub@${A}:haiku`)!;
	const b = parseSelection(`sub@${B}:opus`)!;
	expect(stessaAi(base, base2)).toBe(true); // il modello cambia restando nella chat
	expect(stessaAi(a, a2)).toBe(true);
	expect(stessaAi(base, a)).toBe(false);
	expect(stessaAi(a, b)).toBe(false);
	expect(stessaAi(a, base)).toBe(false);
	expect(stessaAi(parseSelection(`cli:codex@${A}:x`)!, parseSelection(`cli:codex@${B}:x`)!)).toBe(
		false
	);
	expect(stessaAi(parseSelection('cli:codex:x')!, parseSelection('cli:codex:y')!)).toBe(true);
});

test("l'account va al trasporto a ogni turno; senza account non c'è", () => {
	expect(instradamento(parseSelection(`sub@${A}:opus`))).toEqual({
		channel: 'subscription',
		model: 'opus',
		profile: A
	});
	expect(instradamento(parseSelection(`cli:codex@${B}:gpt-5`))).toEqual({
		channel: 'cli',
		cli: 'codex',
		model: 'gpt-5',
		profile: B
	});
	expect(instradamento(parseSelection('sub:opus'))).toEqual({
		channel: 'subscription',
		model: 'opus'
	});
	expect(instradamento(parseSelection('cli:codex:gpt-5'))).toEqual({
		channel: 'cli',
		cli: 'codex',
		model: 'gpt-5'
	});
});

test("canaleDi e la scelta iniziale: l'account non cambia il canale; si riparte dallo stesso account se è ancora pronto", () => {
	expect(canaleDi('sub:opus')).toBe('sub');
	expect(canaleDi(`sub@${A}:opus`)).toBe('sub');
	expect(canaleDi('cli:codex:default')).toBe('cli:codex');
	expect(canaleDi(`cli:codex@${A}:default`)).toBe('cli:codex');
	expect(canaleDi('api:openrouter:z-ai/glm:free')).toBe('api:openrouter');
	const opzioni = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		conti: {
			claude: [
				{ id: null, nome: 'marta@casa.it', presenza: true },
				{ id: A, nome: 'lavoro@studio.it', presenza: true }
			]
		}
	});
	const canali = [{ chiave: 'sub', stato: 'pronto' as const }];
	expect(sceltaIniziale(opzioni, canali, `sub@${A}:opus`).id).toBe(`sub@${A}:opus`);
	// l'account di prima è stato tolto: si ripiega sul primo pronto della stessa AI, mai su un id che non c'è
	expect(sceltaIniziale(opzioni, canali, `sub@${B}:opus`).id).toBe(opzioni[0]!.id);
});

test("statoCanali: se quello di sempre ha perso l'accesso ma un account no, l'AI si offre lo stesso", () => {
	const sonde = {
		claude: {
			cli: 'claude' as const,
			detect: { installed: true, path: null, version: '1' },
			ready: false
		}
	};
	const accesi = { subscription: true } as never;
	const base = { accesi, sonde, enabledModels: {}, apiKeyed: {} };
	expect(statoCanali(base)[0]).toEqual({ chiave: 'sub', stato: 'da-collegare' });
	expect(statoCanali({ ...base, contiPronti: { claude: true } })[0]).toEqual({
		chiave: 'sub',
		stato: 'pronto'
	});
});

test('buildModelOptions: con più account una riga di voci per account, ciascuna con il suo account e il suo nome', () => {
	const opzioni = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		conti: {
			claude: [
				{ id: null, nome: 'marta@casa.it', presenza: true },
				{ id: A, nome: 'lavoro@studio.it', presenza: true },
				{ id: B, nome: 'Account 3', presenza: 'da-collegare' }
			]
		}
	});
	const per = (profile: string | undefined) =>
		opzioni.filter(
			(o) => (o.selection.channel === 'subscription' ? o.selection.profile : 'x') === profile
		);
	expect(per(undefined).map((o) => o.label)).toEqual([
		'Claude (abbonamento) · marta@casa.it — Automatico',
		'Claude (abbonamento) · marta@casa.it — Opus',
		'Claude (abbonamento) · marta@casa.it — Sonnet',
		'Claude (abbonamento) · marta@casa.it — Haiku'
	]);
	expect(per(A)).toHaveLength(4);
	expect(per(A)[1]!.id).toBe(`sub@${A}:opus`);
	expect(per(B).every((o) => o.daCollegare === true)).toBe(true);
	expect(per(A).every((o) => o.daCollegare === undefined)).toBe(true);
});

test("buildModelOptions: un account solo, o nessun elenco, è com'è sempre stato", () => {
	const vecchio = buildModelOptions({ subscription: true, enabledModels: {}, modelInfo: {} });
	const uno = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		conti: { claude: [{ id: null, nome: 'marta@casa.it', presenza: true }] }
	});
	expect(uno).toEqual(vecchio);
	expect(vecchio[0]!.label).toBe('Claude (abbonamento) — Automatico');
});

test("buildModelOptions: spenta nelle Impostazioni, l'AI sparisce con tutti i suoi account; i modelli sono quelli dell'account", () => {
	const spenta = buildModelOptions({
		subscription: false,
		enabledModels: {},
		modelInfo: {},
		conti: {
			claude: [
				{ id: null, nome: 'a', presenza: false },
				{ id: A, nome: 'b', presenza: false }
			]
		}
	});
	expect(spenta).toEqual([]);
	const con = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		modelli: {
			claude: [{ id: 'sonnet', nome: 'Sonnet' }],
			[`claude@${A}`]: [
				{ id: 'opus', nome: 'Opus' },
				{ id: 'sonnet', nome: 'Sonnet' }
			]
		},
		conti: {
			claude: [
				{ id: null, nome: 'marta@casa.it', presenza: true },
				{ id: A, nome: 'lavoro@studio.it', presenza: true }
			]
		}
	});
	const dellAccount = con.filter((o) => accountDellaScelta(o.selection) === A).map((o) => o.id);
	expect(dellAccount).toEqual([`sub@${A}:default`, `sub@${A}:opus`, `sub@${A}:sonnet`]);
	const base = con.filter((o) => accountDellaScelta(o.selection) === undefined).map((o) => o.id);
	expect(base).toEqual(['sub:default', 'sub:sonnet']);
});

test("le famiglie del menu: una per account, con la chiave che le distingue; solo con più account l'account si nomina", async () => {
	startupState.setCliProbe({
		cli: 'claude',
		detect: { installed: true, path: null, version: '1' },
		ready: true
	});
	profili.elenchi = { claude: { base: null, profili: [{ id: A, nome: null, numero: 2 }] } };
	profili.info = {
		'claude|': { email: 'marta@casa.it', plan: 'pro', organization: null },
		[`claude|${A}`]: { email: 'lavoro@studio.it', plan: 'max', organization: null }
	};
	profili.accesso = { [`claude|${A}`]: 'si' };
	const opzioni = buildModelOptions({
		subscription: true,
		enabledModels: {},
		modelInfo: {},
		conti: {
			claude: profili.conti('claude').map((c) => ({ id: c.id, nome: c.nome, presenza: true }))
		}
	});
	const f = famiglie(opzioni);
	expect(f.map((x) => x.chiave)).toEqual(['sub', `sub@${A}`]);
	expect(f.map((x) => x.account)).toEqual(['marta@casa.it', 'lavoro@studio.it']);
	expect(f.map((x) => x.nome)).toEqual(['Claude', 'Claude']);
	expect(cliDellaFamiglia(`sub@${A}`)).toBe('claude');
	expect(cliDellaFamiglia(`cli:codex@${B}`)).toBe('codex');
	expect(cliDellaFamiglia('api:groq')).toBeNull();
	expect(accountDellaFamiglia(`sub@${A}`)).toBe(A);
	expect(accountDellaFamiglia('sub')).toBeNull();
	// la frase della testata: «Claude · lavoro@studio.it»
	expect(nomeConAccount(identita(parseSelection(`sub@${A}:opus`)))).toBe(
		'Claude · lavoro@studio.it'
	);
	// una chat il cui account è stato rimosso resta «Claude»: non si sa chi era
	profili.elenchi = { claude: { base: null, profili: [] } };
	expect(identita(parseSelection(`sub@${A}:opus`)).account).toBeUndefined();
	// con un account solo l'AI non si nomina con l'account
	expect(nomeConAccount(identita(parseSelection('sub:opus')))).toBe('Claude');
});

beforeEach(() => {
	localStorage.removeItem('reasonance-account-noti');
	profili.elenchi = {};
	profili.info = {};
	profili.accesso = {};
});

test("gli errori nominano l'account solo se ce n'è più d'uno (C29)", () => {
	expect(spiegaErrore('429 usage limit reached', 'Claude')).toBe(
		"Hai raggiunto il limite del tuo abbonamento con Claude. Intanto puoi continuare con un'altra AI, in una chat nuova."
	);
	expect(spiegaErrore('429 usage limit reached', 'Claude', 'lavoro@studio.it')).toBe(
		"Hai raggiunto il limite dell'account lavoro@studio.it con Claude. Intanto puoi continuare con un altro account, o con un'altra AI, in una chat nuova."
	);
	// gli altri errori non cambiano
	expect(spiegaErrore('529 overloaded', 'Claude', 'lavoro@studio.it')).toBe(
		spiegaErrore('529 overloaded', 'Claude')
	);
});

// questa prova finge di essere dentro Tauri: finita, la pagina torna com'era (il segno `__TAURI_INTERNALS__` e le chiavi di
// localStorage non devono restare alle prove dopo di lei)
afterAll(() => {
	delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
	delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
	localStorage.removeItem('reasonance-account-noti');
});
