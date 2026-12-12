import { test, expect } from 'vitest';
import { buildModelOptions, defaultSelection, type Presenza } from '../src/lib/chat/modelSelection';
import { canaleDi, sceltaIniziale, statoCanali, type Canale } from '../src/lib/chat/sceltaIniziale';
import type { CliId, CliProbe } from '../src/lib/transport/cli';
import type { Channels } from '../src/lib/preferences.svelte';

// #351 — con chi parte la chat nuova, mentre le sonde delle AI rispondono ognuna quando può.

const TUTTI_ACCESI: Channels = {
	subscription: true,
	antigravity: true,
	qwen: true,
	codex: true,
	opencode: true,
	qoder: true
};

function sonda(cli: CliId, installata: boolean, pronta: boolean): CliProbe {
	return { cli, detect: { installed: installata, path: null, version: null }, ready: pronta };
}

/** Il menu e i canali come li costruisce la conversazione, dalle sonde arrivate fin qui. */
function situazione(sonde: Partial<Record<CliId, CliProbe>>) {
	const presenza = (cli: CliId): Presenza => {
		const p = sonde[cli];
		return p?.detect.installed ? p.ready || 'da-collegare' : false;
	};
	const opzioni = buildModelOptions({
		subscription: presenza('claude'),
		enabledModels: {},
		modelInfo: {},
		clis: {
			antigravity: presenza('antigravity'),
			qwen: presenza('qwen'),
			codex: presenza('codex'),
			opencode: presenza('opencode'),
			qoder: presenza('qoder')
		}
	});
	const canali = statoCanali({ accesi: TUTTI_ACCESI, sonde, enabledModels: {}, apiKeyed: {} });
	return { opzioni, canali };
}

test('canaleDi: la famiglia di una scelta', () => {
	expect(canaleDi('sub:opus')).toBe('sub');
	expect(canaleDi('cli:codex:default')).toBe('cli:codex');
	expect(canaleDi('api:openrouter:meta/llama:free')).toBe('api:openrouter');
	expect(canaleDi('')).toBe('');
});

test('il caso della issue: Qwen senza accesso risponde prima di Claude → la chat non parte con Qwen', () => {
	// Qwen ha già risposto (installata, senza accesso); Claude no
	const prima = situazione({ qwen: sonda('qwen', true, false) });
	const s = sceltaIniziale(prima.opzioni, prima.canali, '');
	expect(s).toEqual({ id: '', attende: 'sub' });
	// Qwen è nel menu, ma «da collegare»
	expect(prima.opzioni.find((o) => o.id === 'cli:qwen:default')?.daCollegare).toBe(true);

	// arriva Claude, con l'accesso
	const dopo = situazione({
		qwen: sonda('qwen', true, false),
		claude: sonda('claude', true, true)
	});
	expect(sceltaIniziale(dopo.opzioni, dopo.canali, '')).toEqual({
		id: 'sub:default',
		attende: null
	});
});

test("si riparte dall'AI usata l'ultima volta, e si aspetta la sua sonda", () => {
	const presto = situazione({ claude: sonda('claude', true, true) });
	// Claude è pronta, ma l'ultima volta si è usato Codex: si aspetta Codex, non si prende Claude
	expect(sceltaIniziale(presto.opzioni, presto.canali, 'cli:codex:default')).toEqual({
		id: 'cli:codex:default',
		attende: 'cli:codex'
	});
	const poi = situazione({
		claude: sonda('claude', true, true),
		codex: sonda('codex', true, true)
	});
	expect(sceltaIniziale(poi.opzioni, poi.canali, 'cli:codex:default')).toEqual({
		id: 'cli:codex:default',
		attende: null
	});
	// anche il modello: Opus resta Opus
	expect(sceltaIniziale(poi.opzioni, poi.canali, 'sub:opus').id).toBe('sub:opus');
});

test("l'ultima usata ha perso l'accesso → la prima pronta, quando quelle davanti hanno risposto", () => {
	// Antigravity (l'ultima) senza accesso; Claude non installata; Qwen ancora in controllo; Codex pronta
	const intanto = situazione({
		claude: sonda('claude', false, false),
		antigravity: sonda('antigravity', true, false),
		codex: sonda('codex', true, true)
	});
	// Qwen sta davanti a Codex nel menu: si aspetta lei, così non si salta da Codex a Qwen
	expect(sceltaIniziale(intanto.opzioni, intanto.canali, 'cli:antigravity:default')).toEqual({
		id: '',
		attende: 'cli:qwen'
	});
	const tutte = situazione({
		claude: sonda('claude', false, false),
		antigravity: sonda('antigravity', true, false),
		qwen: sonda('qwen', false, false),
		codex: sonda('codex', true, true)
	});
	expect(sceltaIniziale(tutte.opzioni, tutte.canali, 'cli:antigravity:default')).toEqual({
		id: 'cli:codex:default',
		attende: null
	});
});

test("un'AI «da collegare» non si sceglie da sola, ma resta se è voluta e non c'è altro («usala lo stesso»)", () => {
	const sonde = {
		claude: sonda('claude', true, false),
		antigravity: sonda('antigravity', false, false),
		qwen: sonda('qwen', true, false),
		codex: sonda('codex', false, false),
		opencode: sonda('opencode', false, false),
		qoder: sonda('qoder', false, false)
	};
	const { opzioni, canali } = situazione(sonde);
	expect(sceltaIniziale(opzioni, canali, '')).toEqual({ id: '', attende: null });
	expect(sceltaIniziale(opzioni, canali, 'cli:qwen:default')).toEqual({
		id: 'cli:qwen:default',
		attende: null
	});
	// ma se un'altra è pronta, si prende quella
	const conCodex = situazione({ ...sonde, codex: sonda('codex', true, true) });
	expect(sceltaIniziale(conCodex.opzioni, conCodex.canali, 'cli:qwen:default').id).toBe(
		'cli:codex:default'
	);
});

test('i canali spenti nelle Impostazioni non fanno aspettare', () => {
	const canali = statoCanali({
		accesi: { ...TUTTI_ACCESI, subscription: false },
		sonde: {},
		enabledModels: {},
		apiKeyed: {}
	});
	expect(canali[0]).toEqual({ chiave: 'sub', stato: 'assente' });
	expect(canali[1]).toEqual({ chiave: 'cli:antigravity', stato: 'controllo' });
});

test('le chiavi API: in controllo finché il portachiavi non risponde', () => {
	const base = { accesi: TUTTI_ACCESI, sonde: {}, enabledModels: { groq: ['llama'] } };
	const attesa = statoCanali({ ...base, apiKeyed: {} });
	expect(attesa.at(-1)).toEqual({ chiave: 'api:groq', stato: 'controllo' });
	expect(statoCanali({ ...base, apiKeyed: { groq: true } }).at(-1)?.stato).toBe('pronto');
	expect(statoCanali({ ...base, apiKeyed: { groq: false } }).at(-1)?.stato).toBe('assente');
	// un provider senza modelli accesi non è un canale
	const vuoto = statoCanali({ ...base, enabledModels: { groq: [] }, apiKeyed: {} });
	expect(vuoto.some((c) => c.chiave === 'api:groq')).toBe(false);
});

test("l'ultima era un modello API spento nel frattempo → il primo della stessa chiave", () => {
	const opzioni = buildModelOptions({
		subscription: false,
		enabledModels: { groq: ['b'] },
		modelInfo: {},
		keyedProviders: { groq: true }
	});
	const canali: Canale[] = [{ chiave: 'api:groq', stato: 'pronto' }];
	expect(sceltaIniziale(opzioni, canali, 'api:groq:a')).toEqual({
		id: 'api:groq:b',
		attende: null
	});
});

// #378: un'AI troppo vecchia per la sua ricetta non si sceglie mai, nemmeno se era l'ultima usata
test("un'AI «da aggiornare» non si sceglie mai, nemmeno come ultima usata", () => {
	const vecchia: CliProbe = {
		cli: 'opencode',
		detect: { installed: true, path: null, version: '1.0.3', minVersion: '1.1.50', tooOld: true },
		ready: false
	};
	const sonde = {
		claude: sonda('claude', false, false),
		antigravity: sonda('antigravity', false, false),
		qwen: sonda('qwen', false, false),
		codex: sonda('codex', false, false),
		opencode: vecchia,
		qoder: sonda('qoder', false, false)
	};
	const presenza = (cli: CliId): Presenza => {
		const p = (sonde as Record<CliId, CliProbe>)[cli];
		return p.detect.installed
			? p.detect.tooOld
				? 'da-aggiornare'
				: p.ready || 'da-collegare'
			: false;
	};
	const opzioni = buildModelOptions({
		subscription: presenza('claude'),
		enabledModels: {},
		modelInfo: {},
		clis: { opencode: presenza('opencode') }
	});
	expect(opzioni.every((o) => o.daAggiornare)).toBe(true);
	const canali = statoCanali({ accesi: TUTTI_ACCESI, sonde, enabledModels: {}, apiKeyed: {} });
	expect(canali.find((c) => c.chiave === 'cli:opencode')?.stato).toBe('da-aggiornare');
	expect(sceltaIniziale(opzioni, canali, 'cli:opencode:default')).toEqual({
		id: '',
		attende: null
	});
	expect(sceltaIniziale(opzioni, canali, '')).toEqual({ id: '', attende: null });
	expect(defaultSelection(opzioni)).toBeNull();
});
