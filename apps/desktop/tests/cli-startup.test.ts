import { test, expect } from 'vitest';
import {
	deriveStartupStatus,
	fraseTroppoVecchia,
	probeChannel,
	TUTTE_LE_CLI,
	type CliProbe
} from '../src/lib/transport/cli';

function probe(cli: CliProbe['cli'], installed: boolean, ready: boolean): CliProbe {
	return { cli, detect: { installed, path: null, version: null }, ready };
}

// #209 fetta 0: il gate passa se ALMENO UN canale è pronto — una CLI o l'API-diretta.
// CAMBIO DICHIARATO rispetto a resolveStartupStatus: `loading` non congela più il
// verdetto. Il vecchio guardrail esisteva perché `claudeReady` partiva `true` in Tauri
// (passare presto offriva in menu un abbonamento rotto); la mappa per-canale parte
// vuota (`false`), quindi entrare subito non può più offrire un canale che non c'è.
test('una chiave API basta, anche a sonde ancora in corso', () => {
	expect(deriveStartupStatus([], true, TUTTE_LE_CLI.length)).toBe('ready');
});

// #103: chi aveva Gemini (oggi Antigravity) o Codex ma non Claude veniva bloccato da una schermata che
// diceva «Claude non è installato» — dopo aver controllato una sola delle sei CLI.
// Nella forma per-canale il caso non è più un parametro speciale: è un canale pronto.
test('UN canale pronto apre il gate senza aspettare i ritardatari', () => {
	expect(deriveStartupStatus([probe('antigravity', true, true)], false, 5)).toBe('ready');
});

test('nessun canale pronto e sonde in corso → loading', () => {
	expect(deriveStartupStatus([probe('claude', false, false)], false, 5)).toBe('loading');
});

test('a sonde concluse senza nulla di installato → not-installed', () => {
	const tutte = TUTTE_LE_CLI.map((cli) => probe(cli, false, false));
	expect(deriveStartupStatus(tutte, false, 0)).toBe('not-installed');
});

test('installata ma non pronta (claude senza login) → not-logged-in, ma solo a sonde concluse', () => {
	const settled = [probe('claude', true, false), probe('antigravity', false, false)];
	expect(deriveStartupStatus(settled, false, 4)).toBe('loading');
	const tutte = [...settled, ...TUTTE_LE_CLI.slice(2).map((cli) => probe(cli, false, false))];
	expect(deriveStartupStatus(tutte, false, 0)).toBe('not-logged-in');
});

test('claude senza login NON blocca un altro canale pronto', () => {
	const tutte = [probe('claude', true, false), probe('codex', true, true)];
	expect(deriveStartupStatus(tutte, false, 0)).toBe('ready');
});

test('in browser-dev la sonda risponde pronta per OGNI CLI, nessuna speciale', async () => {
	for (const cli of TUTTE_LE_CLI) {
		const p = await probeChannel(cli);
		expect(p).toEqual({
			cli,
			detect: { installed: true, path: '(browser-dev)', version: 'dev' },
			ready: true,
			detail: null
		});
	}
});

// #378: un'AI più vecchia della versione minima della sua ricetta non si lancia, e il gate lo dice a parole
function vecchia(cli: CliProbe['cli']): CliProbe {
	return {
		cli,
		detect: {
			installed: true,
			path: null,
			version: '1.0.3',
			minVersion: '1.1.50',
			tooOld: true
		},
		ready: false
	};
}

test('installate solo AI troppo vecchie → to-update; con una da collegare vince not-logged-in', () => {
	const altre = TUTTE_LE_CLI.filter((c) => c !== 'opencode' && c !== 'claude').map((cli) =>
		probe(cli, false, false)
	);
	expect(
		deriveStartupStatus([vecchia('opencode'), probe('claude', false, false), ...altre], false, 0)
	).toBe('to-update');
	expect(
		deriveStartupStatus([vecchia('opencode'), probe('claude', true, false), ...altre], false, 0)
	).toBe('not-logged-in');
	expect(
		deriveStartupStatus([vecchia('opencode'), probe('claude', true, true), ...altre], false, 0)
	).toBe('ready');
});

test('la sonda non lancia il controllo dell’accesso di un’AI troppo vecchia', async () => {
	const w = window as unknown as { __TAURI_INTERNALS__?: unknown };
	const chiamate: string[] = [];
	w.__TAURI_INTERNALS__ = {
		invoke: async (cmd: string) => {
			chiamate.push(cmd);
			if (cmd === 'cli_detect')
				return {
					installed: true,
					path: '/usr/bin/opencode',
					version: '1.0.3',
					minVersion: '1.1.50',
					tooOld: true
				};
			return { ready: true, detail: null };
		}
	};
	try {
		const p = await probeChannel('opencode');
		expect(p.ready).toBe(false);
		expect(p.detect.tooOld).toBe(true);
		expect(chiamate).toEqual(['cli_detect']);
	} finally {
		delete w.__TAURI_INTERNALS__;
	}
});

test('la frase di un’AI troppo vecchia, la stessa del lato Rust', () => {
	expect(fraseTroppoVecchia('opencode', vecchia('opencode').detect)).toBe(
		'La versione 1.0.3 di opencode è troppo vecchia per Reasonance: serve almeno la 1.1.50.'
	);
});
