import { describe, it, expect } from 'vitest';
import {
	MockHost,
	CapabilityError,
	TransportSpecError,
	validateTransportRecipe,
	RESERVED_CLI_IDS,
	RETIRED_CLI_IDS,
	DELIVERY_BY_DIALECT,
	type AddonManifest,
	type Presentation,
	type TransportRecipe
} from '../src/index';

// ─── fixture: le sei ricette REALI ────────────────────────────────────────────
// Trascrizione BYTE-FEDELE dei builder di agent.rs:153-360 (ordine dei flag compreso): sono le
// stesse ricette che F1 installerà come built-in, e lo snapshot-test Rust di F1 proverà che il
// builder generico produce argv identici a questi template. Se lo schema non esprime QUESTE
// sei, non esprime niente — è già successo: i gruppi condizionali e i due modi temp-file delle
// immagini sono entrati nello schema proprio perché le prime fixture non sapevano dirli.

const FIRST_PARTY = { slug: 'rsnnc', trust: 'first-party' } as const;
const THIRD_PARTY = { slug: 'glm', trust: 'third-party' } as const;

// agent.rs:159-176. `--tools default` decide che il tool ESISTE, non i permessi;
// `--dangerously-skip-permissions` è la modalità autonoma di prodotto (guardia root a parte).
const CLAUDE_BASE_FLAGS = [
	'-p',
	'--input-format',
	'stream-json',
	'--output-format',
	'stream-json',
	'--verbose',
	'--include-partial-messages',
	'--strict-mcp-config',
	'--tools',
	'default',
	'--dangerously-skip-permissions'
] as const;

// agent.rs:197-215: come claude MENO --verbose e --include-partial-messages (qodercli li
// rifiuterebbe: --help reale della 1.0.46), e il modello filtra «default» (skipIf).
const QODER_BASE_FLAGS = [
	'-p',
	'--input-format',
	'stream-json',
	'--output-format',
	'stream-json',
	'--strict-mcp-config',
	'--tools',
	'default',
	'--dangerously-skip-permissions'
] as const;

// La regola «'' o 'default' = Automatico = nessun flag» (agent.rs: filter su m.is_empty/default).
const SKIP_AUTOMATICO = ['', 'default'] as const;

/** La presentazione (0.4.0): per il validatore conta la forma; i testi veri stanno nelle ricette dell'app. */
function presentazione(nome: string, tint: Presentation['tint']): Presentation {
	return {
		productName: nome,
		menuLabel: nome,
		initial: nome.charAt(0).toUpperCase(),
		tint,
		connectedVia: 'sul computer',
		settingsLine: 'già collegata lì.',
		installUrl: 'https://example.com/docs',
		connect: [{ code: nome.toLowerCase() }, " e fai l'accesso."]
	};
}

const CLAUDE: TransportRecipe = {
	cliId: 'claude',
	displayName: 'Claude',
	presentation: presentazione('Claude Code', 'albicocca'),
	binary: 'claude',
	detect: { args: ['--version'], versionRegex: '(\\d+\\.\\d+\\.\\d+)' },
	dialect: 'claude-stream-json',
	turnDelivery: 'stdin-stream-json',
	interrupt: 'control-line',
	mcpInject: 'argv-mcp-config',
	systemInstructions: 'argv-append-system-prompt',
	media: { images: 'inline', documents: 'inline' },
	models: [
		{ id: 'auto', label: 'Automatico' },
		{ id: 'opus', label: 'Opus' },
		{ id: 'sonnet', label: 'Sonnet' },
		{ id: 'haiku', label: 'Haiku' }
	],
	// #350: i modelli dell'account con la richiesta `initialize`, e il cambio col `set_model` al processo vivo
	modelList: {
		args: ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'],
		reader: 'claude-initialize'
	},
	modelSwitch: 'control-line',
	sessionIdOwner: 'host',
	launch: {
		// agent.rs: base flags, poi --session-id/--resume, poi system-prompt, poi model. Dal 04/11/2026 (#350)
		// anche claude filtra «default» = Automatico = nessun flag.
		newSession: [
			...CLAUDE_BASE_FLAGS,
			'--session-id',
			'{sessionId}',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['--model', '{model}'] }
		],
		resume: [
			...CLAUDE_BASE_FLAGS,
			'--resume',
			'{sessionId}',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['--model', '{model}'] }
		],
		placeholders: ['sessionId', 'model']
	},
	access: { args: ['auth', 'status', '--json'], reader: 'json-flag', field: 'loggedIn' },
	constraints: { rootWithSkipPermissions: 'refuse' }
};

// Senza le capacità di claude: con exactOptionalPropertyTypes non si passa `undefined`, si OMETTE.
const {
	access: _accesso,
	constraints: _vincoli,
	modelList: _elenco,
	...CLAUDE_SENZA_CAPABILITY
} = CLAUDE;

const QWEN: TransportRecipe = {
	...CLAUDE_SENZA_CAPABILITY,
	cliId: 'qwen',
	displayName: 'Qwen',
	presentation: presentazione('Qwen Code', 'lilla'),
	binary: 'qwen',
	interrupt: 'kill', // il control_request è protocollo claude non documentato: non ci si conta
	modelSwitch: 'restart', // per la stessa ragione: processo nuovo con -r e -m
	// niente comando di stato: in stream-json a ingresso chiuso, il `result` d'errore dice che manca l'accesso
	access: {
		args: ['--input-format', 'stream-json', '-o', 'stream-json'],
		reader: 'stream-json-result'
	},
	mcpInject: 'argv-qwen-mcp-config',
	media: { images: 'inline', documents: 'none' },
	models: [{ id: 'auto', label: 'Automatico' }],
	launch: {
		// agent.rs:332-347 (verificato dal vivo su qwen 0.19.9): --yolo, -r per la ripresa.
		newSession: [
			'--input-format',
			'stream-json',
			'-o',
			'stream-json',
			'--yolo',
			'--session-id',
			'{sessionId}',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['-m', '{model}'] }
		],
		resume: [
			'--input-format',
			'stream-json',
			'-o',
			'stream-json',
			'--yolo',
			'-r',
			'{sessionId}',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['-m', '{model}'] }
		],
		placeholders: ['sessionId', 'model']
	}
};

const QODER: TransportRecipe = {
	...QWEN,
	cliId: 'qoder',
	displayName: 'Qoder',
	presentation: presentazione('Qoder', 'menta'),
	binary: 'qodercli', // il binario npm NON si chiama qoder (agent.rs:85)
	mcpInject: 'argv-mcp-config',
	systemInstructions: 'argv-append-system-prompt',
	access: {
		args: ['status', '-o', 'json'],
		reader: 'json-flag',
		field: 'logged_in',
		envKeys: ['QODER_PERSONAL_ACCESS_TOKEN']
	},
	models: [{ id: 'default', label: 'Automatico' }],
	launch: {
		newSession: [
			...QODER_BASE_FLAGS,
			'--session-id',
			'{sessionId}',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['--model', '{model}'] }
		],
		resume: [
			...QODER_BASE_FLAGS,
			'--resume',
			'{sessionId}',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['--model', '{model}'] }
		],
		placeholders: ['sessionId', 'model']
	}
};

// Antigravity CLI (#359), verificata dal vivo su agy 1.5.0 col finto server Gemini (05/11/2026): una riga
// `{"event":"user",…}` sullo stdin e poi EOF; `-p=` (il `-p=''` della shell) va PER ULTIMO; l'id della conversazione lo assegna agy.
const ANTIGRAVITY: TransportRecipe = {
	cliId: 'antigravity',
	displayName: 'Antigravity',
	presentation: presentazione('Antigravity CLI', 'cielo'),
	binary: 'agy',
	detect: { args: ['--version'] },
	dialect: 'antigravity-cli',
	turnDelivery: 'stdin-event-json-once',
	interrupt: 'kill',
	mcpInject: 'project-agents-plugin',
	systemInstructions: 'project-agents-plugin',
	// Lo stream in ingresso porta solo testo: le immagini vanno nel PROMPT come riferimento @./relativo.
	media: { images: 'temp-file-prompt', documents: 'none' },
	models: [{ id: 'default', label: 'Automatico' }],
	modelSwitch: 'per-turn',
	// `agy models`: 0 con l'accesso, 1 con «Please sign in to view available models.»
	access: { args: ['models'], reader: 'exit-code' },
	sessionIdOwner: 'cli',
	launch: {
		newSession: [
			'--input-format',
			'stream-json',
			'--output-format',
			'stream-json',
			'--dangerously-skip-permissions',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['--model', '{model}'] },
			'-p='
		],
		resume: [
			'--input-format',
			'stream-json',
			'--output-format',
			'stream-json',
			'--dangerously-skip-permissions',
			'--conversation',
			'{sessionId}',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['--model', '{model}'] },
			'-p='
		],
		placeholders: ['sessionId', 'model']
	}
};

// agent.rs:292-330. Il thread id lo ASSEGNA codex (`thread.started`) → owner 'cli'; la ripresa
// è il SOTTO-comando `exec resume <id>`; modalità autonoma come tutte (il `--yolo` di Codex, 08/11/2026).
const CODEX_TAIL = [
	'--json',
	'--skip-git-repo-check',
	'--dangerously-bypass-approvals-and-sandbox'
] as const;

const CODEX: TransportRecipe = {
	cliId: 'codex',
	displayName: 'Codex',
	presentation: presentazione('Codex', 'menta'),
	binary: 'codex',
	detect: { args: ['--version'] },
	dialect: 'codex-cli',
	turnDelivery: 'stdin-plain-once',
	interrupt: 'kill',
	models: [{ id: 'default', label: 'Automatico' }],
	modelSwitch: 'per-turn',
	access: { args: ['login', 'status'], reader: 'exit-code', envKeys: ['CODEX_API_KEY'] },
	modelList: { args: ['debug', 'models'], reader: 'codex-models-json' },
	mcpInject: 'argv-dot-notation',
	systemInstructions: 'argv-developer-instructions',
	// Le immagini vanno su argv come `-i <path>` (agent.rs:654).
	media: { images: 'temp-file-argv', documents: 'none' },
	sessionIdOwner: 'cli',
	launch: {
		newSession: [
			'exec',
			...CODEX_TAIL,
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['-m', '{model}'] }
		],
		resume: [
			'exec',
			'resume',
			'{sessionId}',
			...CODEX_TAIL,
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['-m', '{model}'] }
		],
		placeholders: ['sessionId', 'model']
	}
};

const OPENCODE: TransportRecipe = {
	cliId: 'opencode',
	displayName: 'opencode',
	presentation: presentazione('opencode', 'lilla'),
	binary: 'opencode',
	detect: { args: ['--version'] },
	dialect: 'opencode-cli',
	turnDelivery: 'stdin-plain-once',
	interrupt: 'kill',
	mcpInject: 'env-opencode',
	systemInstructions: 'env-opencode-instructions',
	media: { images: 'none', documents: 'none' },
	models: [{ id: 'default', label: 'Automatico' }],
	modelList: { args: ['models'], reader: 'lines' },
	modelSwitch: 'per-turn',
	access: { args: ['models'], reader: 'lists-lines' },
	sessionIdOwner: 'cli', // l'id lo assegna opencode: il nostro NON si passa (agent.rs:808)
	launch: {
		// agent.rs:262-276 (verificato vivo su opencode 1.17.13): ripresa `-s`. Il messaggio va sullo stdin dalla 0.10.0: come
		// argomento `opencode run` lo chiude fra virgolette quando ha uno spazio (1.17.12 e 1.19.6, #421).
		newSession: [
			'run',
			'--format',
			'json',
			'--auto',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['-m', '{model}'] }
		],
		resume: [
			'run',
			'--format',
			'json',
			'--auto',
			'-s',
			'{sessionId}',
			{ when: 'model', skipIf: SKIP_AUTOMATICO, args: ['-m', '{model}'] }
		],
		placeholders: ['sessionId', 'model']
	}
};

const LE_SEI: readonly TransportRecipe[] = [CLAUDE, QWEN, QODER, ANTIGRAVITY, CODEX, OPENCODE];

describe('validateTransportRecipe — le sei ricette reali passano', () => {
	for (const recipe of LE_SEI) {
		it(`la ricetta di ${recipe.cliId} è valida`, () => {
			expect(() => validateTransportRecipe(recipe, FIRST_PARTY)).not.toThrow();
		});
	}

	it('il set storico riservato è esattamente le sei', () => {
		expect([...RESERVED_CLI_IDS].sort()).toEqual(
			['antigravity', 'claude', 'codex', 'opencode', 'qoder', 'qwen'].sort()
		);
	});
});

describe('cliId — il test del terzo (§7 dell’analisi)', () => {
	it('GLM può portare la SUA cli namespaced col suo slug', () => {
		const glm: TransportRecipe = {
			...QWEN,
			cliId: 'glm__glm',
			displayName: 'GLM CLI',
			binary: 'glm'
		};
		expect(() => validateTransportRecipe(glm, THIRD_PARTY)).not.toThrow();
	});

	it('un terzo NON può prendersi un id nudo riservato (impersonerebbe il canale e le sue chat)', () => {
		const evil = { ...QWEN, binary: 'glm' };
		expect(() => validateTransportRecipe(evil, THIRD_PARTY)).toThrow(/reserved first-party/);
	});

	it('un terzo NON può inventarsi un id nudo nuovo: tutto il nuovo è namespaced', () => {
		const bare = { ...QWEN, cliId: 'glm', binary: 'glm' };
		expect(() => validateTransportRecipe(bare, THIRD_PARTY)).toThrow(/closed historical set/);
	});

	it('il namespace deve essere il PROPRIO slug, non quello di un altro', () => {
		const spoof = { ...QWEN, cliId: 'rsnnc__glm', binary: 'glm' };
		expect(() => validateTransportRecipe(spoof, THIRD_PARTY)).toThrow(TransportSpecError);
	});

	it('un id ritirato (gemini, #359) non si riprende mai: le chat vecchie lo portano ancora', () => {
		expect(RETIRED_CLI_IDS).toEqual(['gemini']);
		const ritorno = { ...ANTIGRAVITY, cliId: 'gemini' };
		expect(() => validateTransportRecipe(ritorno, FIRST_PARTY)).toThrow(/retired/);
		expect(() => validateTransportRecipe(ritorno, THIRD_PARTY)).toThrow(/retired/);
		expect(RESERVED_CLI_IDS).not.toContain('gemini');
	});
});

describe('binary — mai un path, mai un flag', () => {
	for (const bad of ['/usr/bin/claude', '..\\evil.cmd', 'dir/cli', '-rf', '.hidden', '']) {
		it(`respinge ${JSON.stringify(bad)}`, () => {
			expect(() => validateTransportRecipe({ ...CLAUDE, binary: bad }, FIRST_PARTY)).toThrow(
				TransportSpecError
			);
		});
	}
});

describe('argv template — i segnaposto sono un set chiuso, non un linguaggio', () => {
	it('un {token} fuori dal set chiuso è un errore, non un passthrough', () => {
		const r = {
			...CLAUDE,
			launch: { ...CLAUDE.launch, newSession: [...CLAUDE.launch.newSession, '--cwd', '{cwd}'] }
		};
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/not declared/);
	});

	it('un {token} usato ma non dichiarato in placeholders è un errore', () => {
		const r = {
			...QWEN,
			launch: { ...QWEN.launch, placeholders: ['sessionId'] } // usa il gruppo model senza dichiararlo
		};
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/not declared/);
	});

	it('un gruppo non può dipendere da {prompt}: il turno è strutturale, non un flag opzionale', () => {
		const r = {
			...OPENCODE,
			launch: {
				...OPENCODE.launch,
				newSession: ['run', { when: 'prompt', args: ['-q', '{prompt}'] }]
			}
		};
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/structural/);
	});

	it('skipIf deve essere una lista di stringhe', () => {
		const r = {
			...QWEN,
			launch: {
				...QWEN.launch,
				newSession: [
					'--yolo',
					'--session-id',
					'{sessionId}',
					{ when: 'model', skipIf: [42], args: ['-m', '{model}'] }
				]
			}
		};
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/skipIf/);
	});

	it('il token vuoto {} è respinto', () => {
		const r = {
			...QWEN,
			launch: { ...QWEN.launch, newSession: [...QWEN.launch.newSession, '{}'] }
		};
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(TransportSpecError);
	});

	it('la sonda di detection è statica: niente segnaposto', () => {
		const r = { ...CLAUDE, detect: { args: ['--version', '{model}'] } };
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/static/);
	});
});

describe('coerenza incrociata — le regole che evitano processi appesi o leak', () => {
	it('dialetto e consegna non si mescolano (stream-json non legge testo a EOF)', () => {
		const r = { ...CLAUDE, turnDelivery: 'stdin-plain-once' };
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/property of the dialect/);
	});

	it('antigravity vuole UNA riga evento e poi EOF: il testo in chiaro sarebbe «empty prompt»', () => {
		expect(DELIVERY_BY_DIALECT['antigravity-cli']).toBe('stdin-event-json-once');
		for (const turnDelivery of ['stdin-plain-once', 'stdin-stream-json', 'argv-once']) {
			rifiuta({ ...ANTIGRAVITY, turnDelivery }, 'turnDelivery');
		}
		// e la consegna nuova non vale per gli altri dialetti
		rifiuta({ ...CODEX, turnDelivery: 'stdin-event-json-once' }, 'turnDelivery');
	});

	it('il dialetto di Gemini CLI non esiste più (#359)', () => {
		rifiuta({ ...ANTIGRAVITY, dialect: 'gemini-cli' }, 'dialect');
	});

	it('control-line esiste solo dove esiste lo stdin stream-json', () => {
		const r = { ...ANTIGRAVITY, interrupt: 'control-line' };
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/control-line/);
	});

	it('{prompt} su argv fuori da argv-once = leak nel process listing: respinto', () => {
		const r = {
			...CLAUDE,
			launch: {
				...CLAUDE.launch,
				newSession: [...CLAUDE.launch.newSession, '{prompt}'],
				placeholders: [...CLAUDE.launch.placeholders, 'prompt']
			}
		};
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/process listing/);
	});

	it('opencode col messaggio sugli argomenti (argv-once) è respinto: dalla 0.10.0 va sullo stdin (#421)', () => {
		expect(DELIVERY_BY_DIALECT['opencode-cli']).toBe('stdin-plain-once');
		rifiuta(
			{
				...OPENCODE,
				turnDelivery: 'argv-once',
				launch: {
					...OPENCODE.launch,
					newSession: [...OPENCODE.launch.newSession, '{prompt}'],
					resume: [...OPENCODE.launch.resume, '{prompt}'],
					placeholders: [...OPENCODE.launch.placeholders, 'prompt']
				}
			},
			'turnDelivery'
		);
	});

	it('se l’id lo assegna la CLI, {sessionId} in newSession è respinto (opencode, agent.rs:808)', () => {
		const r = {
			...OPENCODE,
			launch: {
				...OPENCODE.launch,
				newSession: ['run', '--format', 'json', '--session', '{sessionId}']
			}
		};
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/the CLI assigns the id/);
	});

	it('documenti inline esistono solo sullo stdin stream-json (#58)', () => {
		const r = { ...ANTIGRAVITY, media: { images: 'temp-file-prompt', documents: 'inline' } };
		expect(() => validateTransportRecipe(r, FIRST_PARTY)).toThrow(/stream-json/);
	});
});

describe('MockHost — enforcement della capability transport', () => {
	function addonManifest(
		transport?: 'provide',
		trust: 'first-party' | 'third-party' = 'first-party'
	): AddonManifest {
		return {
			id: 'com.reasonance.test',
			slug: 'rsnnc',
			name: 'Test',
			version: '0.0.0',
			contract: '^0.8.0',
			capabilities: transport === undefined ? {} : { transport },
			trust
		};
	}

	it('senza la capability, provide() è negato', () => {
		const host = new MockHost(addonManifest(undefined));
		expect(() => host.transport.provide(CLAUDE)).toThrow(CapabilityError);
	});

	it('con la capability, la ricetta valida è registrata e dispose() la toglie', () => {
		const host = new MockHost(addonManifest('provide'));
		const reg = host.transport.provide(CLAUDE);
		expect(host.transport.provided.has('claude')).toBe(true);
		reg.dispose();
		expect(host.transport.provided.has('claude')).toBe(false);
	});

	it('la stessa CLI due volte dallo stesso add-on è un bug, non un merge silenzioso', () => {
		const host = new MockHost(addonManifest('provide'));
		host.transport.provide(CLAUDE);
		expect(() => host.transport.provide(CLAUDE)).toThrow(/already provided/);
	});

	it('la validazione passa dal MockHost: una ricetta invalida non entra', () => {
		const host = new MockHost(addonManifest('provide'));
		expect(() => host.transport.provide({ ...CLAUDE, binary: '/usr/bin/claude' })).toThrow(
			TransportSpecError
		);
	});
});

// ─── 0.4.0: presentazione, accesso, modelli (#296 F1, #350, #351) ─────────────

/** Valida una variante di una ricetta buona: l'errore deve nominare il punto giusto. */
function rifiuta(r: unknown, dove: string): void {
	let errore: unknown;
	try {
		validateTransportRecipe(r, FIRST_PARTY);
	} catch (e) {
		errore = e;
	}
	expect(errore, `doveva rifiutare (${dove})`).toBeInstanceOf(TransportSpecError);
	expect((errore as TransportSpecError).path).toBe(dove);
}

describe('0.4.0 — la presentazione è dato, disegnato dal nucleo', () => {
	it('serve, con una sola iniziale, una tinta del sistema e un indirizzo https', () => {
		const { presentation: _p, ...senza } = CLAUDE;
		rifiuta(senza, 'presentation');
		rifiuta(
			{ ...CLAUDE, presentation: { ...CLAUDE.presentation, initial: 'CC' } },
			'presentation.initial'
		);
		rifiuta(
			{ ...CLAUDE, presentation: { ...CLAUDE.presentation, tint: 'rosso' } },
			'presentation.tint'
		);
		rifiuta(
			{ ...CLAUDE, presentation: { ...CLAUDE.presentation, installUrl: 'http://example.com' } },
			'presentation.installUrl'
		);
		rifiuta(
			{ ...CLAUDE, presentation: { ...CLAUDE.presentation, installUrl: 'javascript:alert(1)' } },
			'presentation.installUrl'
		);
		rifiuta(
			{ ...CLAUDE, presentation: { ...CLAUDE.presentation, settingsLine: 'due\nrighe' } },
			'presentation.settingsLine'
		);
	});
	it('la frase di «Collega» è testo o comandi di una riga', () => {
		rifiuta(
			{ ...CLAUDE, presentation: { ...CLAUDE.presentation, connect: [] } },
			'presentation.connect'
		);
		rifiuta(
			{ ...CLAUDE, presentation: { ...CLAUDE.presentation, connect: [{ code: 'a\nrm -rf ~' }] } },
			'presentation.connect[0]'
		);
		rifiuta(
			{ ...CLAUDE, presentation: { ...CLAUDE.presentation, connect: [{ html: '<b>x</b>' }] } },
			'presentation.connect[0]'
		);
	});
});

describe("0.4.0 — l'accesso: un lettore del nucleo, scelto per nome", () => {
	it('ogni lettore ha i suoi parametri, e solo i suoi', () => {
		rifiuta({ ...CLAUDE, access: { args: ['auth'], reader: 'mio-lettore' } }, 'access.reader');
		rifiuta({ ...CLAUDE, access: { args: ['auth'], reader: 'json-flag' } }, 'access.field');
		rifiuta(
			{ ...CLAUDE, access: { args: ['auth'], reader: 'json-flag', field: 'a.b' } },
			'access.field'
		);
		rifiuta(
			{ ...CLAUDE, access: { args: ['auth'], reader: 'exit-code', field: 'x' } },
			'access.field'
		);
		rifiuta(
			{ ...CLAUDE, access: { args: ['auth'], reader: 'lists-lines', readyCodes: [0] } },
			'access.readyCodes'
		);
		rifiuta(
			{ ...CLAUDE, access: { args: ['auth'], reader: 'exit-code', readyCodes: [256] } },
			'access.readyCodes'
		);
		rifiuta(
			{ ...CLAUDE, access: { args: ['auth'], reader: 'exit-code', envKeys: ['PATH; rm'] } },
			'access.envKeys'
		);
	});
	it('il controllo gira sempre uguale: niente segnaposto', () => {
		rifiuta(
			{ ...CLAUDE, access: { args: ['auth', '{sessionId}'], reader: 'exit-code' } },
			'access.args[1]'
		);
	});
	it('il result di stream-json esiste solo nel suo dialetto', () => {
		rifiuta(
			{ ...ANTIGRAVITY, access: { args: ['x'], reader: 'stream-json-result' } },
			'access.reader'
		);
	});
});

describe('0.4.0 — i modelli: l’elenco della CLI e come si cambia nella chat', () => {
	it('il cambio segue la consegna del turno', () => {
		rifiuta({ ...CLAUDE, modelSwitch: 'per-turn' }, 'modelSwitch');
		rifiuta({ ...ANTIGRAVITY, modelSwitch: 'control-line' }, 'modelSwitch');
		rifiuta({ ...CODEX, modelSwitch: 'restart' }, 'modelSwitch');
		rifiuta({ ...CLAUDE, modelSwitch: 'a-caso' }, 'modelSwitch');
	});
	it('initialize esiste solo nel protocollo di claude; l’elenco gira sempre uguale', () => {
		rifiuta(
			{ ...CODEX, modelList: { args: ['x'], reader: 'claude-initialize' } },
			'modelList.reader'
		);
		rifiuta({ ...CODEX, modelList: { args: ['{model}'], reader: 'lines' } }, 'modelList.args[0]');
		// «Automatico» (RSNNC/reasonance#2): la CLI decide, o il primo modello del suo elenco
		for (const automatic of ['cli', 'first-listed'] as const)
			expect(() =>
				validateTransportRecipe(
					{
						...CODEX,
						modelList: { args: ['debug', 'models'], reader: 'codex-models-json', automatic }
					},
					FIRST_PARTY
				)
			).not.toThrow();
		rifiuta(
			{
				...CODEX,
				modelList: { args: ['debug', 'models'], reader: 'codex-models-json', automatic: 'ultimo' }
			},
			'modelList.automatic'
		);
	});
	it('un modello che si sceglie deve poter arrivare alla CLI', () => {
		const senzaModello: TransportRecipe = {
			...ANTIGRAVITY,
			launch: {
				newSession: ['-p='],
				resume: ['--conversation', '{sessionId}', '-p='],
				placeholders: ['sessionId']
			}
		};
		expect(() => validateTransportRecipe(senzaModello, FIRST_PARTY)).not.toThrow();
		rifiuta(
			{ ...senzaModello, modelList: { args: ['models'], reader: 'lines' } },
			'launch.placeholders'
		);
	});
});

describe('0.4.0 — quando la CLI riassume da sola', () => {
	it('è facoltativo; se c’è, dice se riassume e a che frazione della finestra', () => {
		expect(() =>
			validateTransportRecipe(
				{ ...ANTIGRAVITY, compaction: { auto: true, threshold: 0.5 } },
				FIRST_PARTY
			)
		).not.toThrow();
		rifiuta({ ...ANTIGRAVITY, compaction: { auto: 'sì', threshold: 0.5 } }, 'compaction');
		rifiuta({ ...ANTIGRAVITY, compaction: { auto: true, threshold: 0 } }, 'compaction.threshold');
		rifiuta({ ...ANTIGRAVITY, compaction: { auto: true, threshold: 95 } }, 'compaction.threshold');
	});
});

// ─── 0.5.0: i modi d'accesso (#200) ───────────────────────────────────────────

const LOGIN_CLAUDE = {
	methods: [
		{
			id: 'abbonamento',
			label: 'Accedi con il tuo abbonamento',
			kind: 'link-code',
			remote: true,
			args: ['auth', 'login'],
			codePrompt: 'Paste code here'
		}
	]
} as const;

describe("0.5.0 — i segni dell'accesso perso (#200)", () => {
	it('le espressioni valide passano; vuote, troppe o rotte no', () => {
		const con = (lostSigns: unknown) => ({ ...CLAUDE, access: { ...CLAUDE.access, lostSigns } });
		expect(() =>
			validateTransportRecipe(con(['Not logged in', 'Please run /login']), FIRST_PARTY)
		).not.toThrow();
		rifiuta(con([]), 'access.lostSigns');
		rifiuta(con(Array.from({ length: 13 }, (_, i) => `s${i}`)), 'access.lostSigns');
		rifiuta(con(['ok', '(']), 'access.lostSigns[1]');
		rifiuta(con(['x'.repeat(201)]), 'access.lostSigns[0]');
	});
});

describe('0.5.0 — il login: i passi li dichiara la ricetta, li disegna il nucleo', () => {
	it('i modi veri passano (codice da incollare, attesa, chiave, terminale)', () => {
		expect(() =>
			validateTransportRecipe({ ...CLAUDE, login: LOGIN_CLAUDE }, FIRST_PARTY)
		).not.toThrow();
		const altri: TransportRecipe = {
			...CODEX,
			login: {
				methods: [
					{
						id: 'chatgpt',
						label: 'Accedi con ChatGPT',
						kind: 'link-wait',
						remote: false,
						args: ['login']
					},
					{
						id: 'chiave',
						label: 'Usa una chiave OpenAI',
						kind: 'api-key',
						remote: true,
						args: ['login', '--with-api-key'],
						key: { via: 'stdin' }
					}
				]
			}
		};
		expect(() => validateTransportRecipe(altri, FIRST_PARTY)).not.toThrow();
		const qwen: TransportRecipe = {
			...QWEN,
			login: {
				methods: [
					{
						id: 'coding-plan',
						label: 'Usa una chiave',
						kind: 'api-key',
						remote: true,
						key: {
							via: 'env',
							env: 'OPENAI_API_KEY',
							choices: [
								{
									id: 'intl',
									label: 'Coding Plan',
									env: { OPENAI_BASE_URL: 'https://x.example/v1' }
								}
							],
							launchArgs: ['--auth-type', 'openai']
						}
					},
					// nel terminale la CLI da sola (`qwen`, poi il suo `/auth`)
					{ id: 'terminale', label: 'Apri il terminale', kind: 'terminal', remote: false, args: [] }
				]
			}
		};
		expect(() => validateTransportRecipe(qwen, FIRST_PARTY)).not.toThrow();
	});
	it('ogni modo ha le sue regole', () => {
		const con = (m: Record<string, unknown>) => ({
			...CLAUDE,
			login: { methods: [{ ...LOGIN_CLAUDE.methods[0], ...m }] }
		});
		rifiuta(con({ kind: 'qr' }), 'login.methods[0].kind');
		rifiuta(con({ codePrompt: undefined }), 'login.methods[0].codePrompt');
		rifiuta(con({ codePrompt: '(' }), 'login.methods[0].codePrompt');
		rifiuta(
			con({ kind: 'terminal', codePrompt: undefined, remote: true }),
			'login.methods[0].remote'
		);
		rifiuta(con({ args: ['auth', '{sessionId}'] }), 'login.methods[0].args[1]');
		rifiuta(con({ timeoutSeconds: 1 }), 'login.methods[0].timeoutSeconds');
		rifiuta(con({ id: 'Con Spazi' }), 'login.methods[0].id');
		// la frase per l'altra parte: pezzi di testo o comandi su una riga, come «come si collega»
		expect(() =>
			validateTransportRecipe(
				con({ hint: ['Scrivi ', { code: '/auth' }, ' e metti una chiave.'] }),
				FIRST_PARTY
			)
		).not.toThrow();
		rifiuta(con({ hint: [] }), 'login.methods[0].hint');
		rifiuta(con({ hint: ['ok', { code: 'a\nb' }] }), 'login.methods[0].hint[1]');
		rifiuta({ ...CLAUDE, login: { methods: [] } }, 'login');
		rifiuta(
			{ ...CLAUDE, login: { methods: [LOGIN_CLAUDE.methods[0], LOGIN_CLAUDE.methods[0]] } },
			'login.methods[1].id'
		);
	});
	it('la chiave: chi la tiene, e le scelte non toccano la chiave stessa', () => {
		const chiave = (key: unknown) => ({
			...QWEN,
			login: { methods: [{ id: 'k', label: 'Chiave', kind: 'api-key', remote: true, key }] }
		});
		rifiuta(chiave({ via: 'env' }), 'login.methods[0].key.env');
		rifiuta(chiave({ via: 'env', env: 'PATH; rm' }), 'login.methods[0].key.env');
		rifiuta(
			chiave({
				via: 'env',
				env: 'OPENAI_API_KEY',
				choices: [{ id: 'a', label: 'A', env: { OPENAI_API_KEY: 'x' } }]
			}),
			'login.methods[0].key.choices[0].env'
		);
		rifiuta(
			chiave({
				via: 'env',
				env: 'OPENAI_API_KEY',
				choices: [{ id: 'a', label: 'A', env: { OPENAI_BASE_URL: 'a\nb' } }]
			}),
			'login.methods[0].key.choices[0].env'
		);
		// la chiave data alla CLI sul suo stdin la conserva lei: niente variabili né scelte
		rifiuta(
			{
				...QWEN,
				login: {
					methods: [
						{
							id: 'k',
							label: 'Chiave',
							kind: 'api-key',
							remote: true,
							args: ['login'],
							key: { via: 'stdin', env: 'X' }
						}
					]
				}
			},
			'login.methods[0].key'
		);
		expect(() =>
			validateTransportRecipe(chiave({ via: 'env', env: 'GEMINI_API_KEY' }), FIRST_PARTY)
		).not.toThrow();
	});
});

describe('0.6.0 — le istruzioni di Reasonance: la ricetta dice la porta, il testo lo scrive il nucleo (#261)', () => {
	it('ogni porta conosciuta passa; una inventata o mancante no', () => {
		for (const porta of [
			'argv-append-system-prompt',
			'argv-developer-instructions',
			'env-opencode-instructions',
			'project-agents-plugin',
			'none'
		])
			expect(() =>
				validateTransportRecipe({ ...CLAUDE, systemInstructions: porta }, FIRST_PARTY)
			).not.toThrow();
		rifiuta({ ...CLAUDE, systemInstructions: 'append-anywhere' }, 'systemInstructions');
		const { systemInstructions: _porta, ...senza } = CLAUDE;
		rifiuta(senza, 'systemInstructions');
	});

	it('il segnaposto {systemPrompt} non esiste più: il testo non passa dagli argomenti scritti dalla ricetta', () => {
		const usato = {
			...CLAUDE,
			launch: {
				...CLAUDE.launch,
				newSession: [...CLAUDE.launch.newSession, '--append-system-prompt', '{systemPrompt}']
			}
		};
		expect(() => validateTransportRecipe(usato, FIRST_PARTY)).toThrow(TransportSpecError);
		const dichiarato = {
			...CLAUDE,
			launch: { ...CLAUDE.launch, placeholders: ['sessionId', 'model', 'systemPrompt'] }
		};
		expect(() => validateTransportRecipe(dichiarato, FIRST_PARTY)).toThrow(TransportSpecError);
	});
});

describe('0.6.0 — gli strumenti dell’anteprima anche a Qwen e Antigravity (#262)', () => {
	it('le due porte nuove passano; una inventata no', () => {
		for (const porta of ['argv-qwen-mcp-config', 'project-agents-plugin'])
			expect(() =>
				validateTransportRecipe({ ...CLAUDE, mcpInject: porta }, FIRST_PARTY)
			).not.toThrow();
		rifiuta({ ...CLAUDE, mcpInject: 'home-relocation' }, 'mcpInject');
	});
});

describe('failSigns — perché un login si è fermato, nelle parole della CLI (09/12/2026, #405)', () => {
	const con = (failSigns: unknown, m: Record<string, unknown> = {}) => ({
		...CLAUDE,
		login: { methods: [{ ...LOGIN_CLAUDE.methods[0], ...m, failSigns }] }
	});
	it('le cause della serie chiusa, con espressioni che compilano, passano', () => {
		expect(() =>
			validateTransportRecipe(
				con({ replaced: ['Login cancelled'], busy: ['Port .* is already in use'] }),
				FIRST_PARTY
			)
		).not.toThrow();
		expect(() =>
			validateTransportRecipe(
				con({ replaced: ['Login cancelled'] }, { kind: 'link-wait', codePrompt: undefined }),
				FIRST_PARTY
			)
		).not.toThrow();
	});
	it('una causa che il nucleo non sa dire, un elenco vuoto o rotto, o un modo che non legge il flusso: no', () => {
		rifiuta(con({ sconosciuta: ['x'] }), 'login.methods[0].failSigns.sconosciuta');
		rifiuta(con({}), 'login.methods[0].failSigns');
		rifiuta(con('Login cancelled'), 'login.methods[0].failSigns');
		rifiuta(con({ replaced: [] }), 'login.methods[0].failSigns.replaced');
		rifiuta(
			con({ replaced: Array.from({ length: 7 }, (_, i) => `s${i}`) }),
			'login.methods[0].failSigns.replaced'
		);
		rifiuta(con({ busy: ['ok', '('] }), 'login.methods[0].failSigns.busy[1]');
		rifiuta(con({ busy: [''] }), 'login.methods[0].failSigns.busy[0]');
		rifiuta(con({ busy: ['x'.repeat(201)] }), 'login.methods[0].failSigns.busy[0]');
		// la chiave e il terminale non passano da un flusso che l'host legge: non c'è niente da riconoscere
		rifiuta(
			con({ replaced: ['x'] }, { kind: 'terminal', codePrompt: undefined, remote: false }),
			'login.methods[0].failSigns'
		);
	});
});

describe('0.8.0 — più account della stessa AI: la ricetta dice dove sta la cartella, il nucleo la prepara (#373)', () => {
	const PROFILES = { env: 'CLAUDE_CONFIG_DIR' };
	const ACCOUNT = {
		args: ['auth', 'status', '--json'],
		reader: 'json-fields',
		fields: { email: 'email', plan: 'subscriptionType', organization: 'orgName' }
	};

	it('la cartella e chi è l’account passano; senza niente la ricetta resta com’era', () => {
		expect(() => validateTransportRecipe(CLAUDE, FIRST_PARTY)).not.toThrow();
		expect(() =>
			validateTransportRecipe({ ...CLAUDE, profiles: PROFILES, account: ACCOUNT }, FIRST_PARTY)
		).not.toThrow();
		// Codex ha la cartella e non dice chi è
		expect(() =>
			validateTransportRecipe({ ...CODEX, profiles: { env: 'CODEX_HOME' } }, FIRST_PARTY)
		).not.toThrow();
	});

	it('la variabile è un nome di variabile, mai una che cambia altro che la cartella', () => {
		const con = (env: unknown) => ({ ...CLAUDE, profiles: { env } });
		rifiuta(con('claude_config_dir'), 'profiles.env');
		rifiuta(con('CLAUDE CONFIG'), 'profiles.env');
		rifiuta(con(''), 'profiles.env');
		rifiuta(con(7), 'profiles.env');
		for (const vietata of ['PATH', 'HOME', 'LD_PRELOAD', 'NODE_OPTIONS', 'USERPROFILE']) {
			rifiuta(con(vietata), 'profiles.env');
		}
		rifiuta({ ...CLAUDE, profiles: 'CLAUDE_CONFIG_DIR' }, 'profiles');
		rifiuta({ ...CLAUDE, profiles: { env: 'CLAUDE_CONFIG_DIR', path: '/tmp/x' } }, 'profiles.path');
	});

	it('chi è l’account: comando fisso, lettore del nucleo, campi come percorsi; e solo dove ci sono più account', () => {
		const con = (a: Record<string, unknown>) => ({
			...CLAUDE,
			profiles: PROFILES,
			account: { ...ACCOUNT, ...a }
		});
		rifiuta(con({ args: ['auth', '{sessionId}'] }), 'account.args[1]');
		rifiuta(con({ reader: 'regex' }), 'account.reader');
		rifiuta(con({ fields: {} }), 'account.fields');
		rifiuta(con({ fields: { token: 'accessToken' } }), 'account.fields.token');
		rifiuta(con({ fields: { email: 'a b' } }), 'account.fields.email');
		rifiuta(con({ fields: { email: '../email' } }), 'account.fields.email');
		rifiuta(con({ fields: 'email' }), 'account.fields');
		rifiuta({ ...CLAUDE, account: ACCOUNT }, 'account');
	});

	it('le due ricette vere (Claude e Codex) dichiarano la cartella e non altre', async () => {
		// le dice il JSON della ricetta, lo stesso che legge il lato Rust: qui non si riscrive
		const { readFileSync } = await import('node:fs');
		const { resolve } = await import('node:path');
		const leggi = (cli: string) =>
			JSON.parse(
				readFileSync(
					resolve(
						import.meta.dirname,
						`../../../apps/desktop/src/lib/transport/recipes/${cli}.json`
					),
					'utf8'
				)
			) as TransportRecipe;
		const con = ['claude', 'antigravity', 'qwen', 'codex', 'opencode', 'qoder'].filter(
			(c) => leggi(c).profiles !== undefined
		);
		expect(con).toEqual(['claude', 'codex']);
		expect(leggi('claude').profiles).toEqual({ env: 'CLAUDE_CONFIG_DIR' });
		expect(leggi('codex').profiles).toEqual({ env: 'CODEX_HOME' });
		for (const c of con) expect(() => validateTransportRecipe(leggi(c), FIRST_PARTY)).not.toThrow();
		// solo Claude dice chi è l'account, con il comando che non spende
		expect(leggi('claude').account?.args).toEqual(['auth', 'status', '--json']);
		expect(leggi('codex').account).toBeUndefined();
	});
});

describe('0.9.0 — il livello di ragionamento: un segnaposto in più, e opencode che dice i suoi (#417)', () => {
	const CON_LIVELLO: TransportRecipe = {
		...CODEX,
		launch: {
			...CODEX.launch,
			newSession: [
				...CODEX.launch.newSession,
				{ when: 'effort', skipIf: [''], args: ['-c', 'model_reasoning_effort={effort}'] }
			],
			placeholders: ['sessionId', 'model', 'effort']
		}
	};

	it('`{effort}` passa in un gruppo condizionale dichiarato, come `{model}`', () => {
		expect(() => validateTransportRecipe(CON_LIVELLO, FIRST_PARTY)).not.toThrow();
	});

	it('`{effort}` non dichiarato nei segnaposto è un errore, come ogni altro', () => {
		rifiuta(
			{ ...CON_LIVELLO, launch: { ...CON_LIVELLO.launch, placeholders: ['sessionId', 'model'] } },
			'launch.newSession[5].when'
		);
	});

	it('opencode `models --verbose` è un lettore del nucleo; uno inventato no', () => {
		expect(() =>
			validateTransportRecipe(
				{
					...OPENCODE,
					modelList: { args: ['models', '--verbose'], reader: 'opencode-models-verbose' }
				},
				FIRST_PARTY
			)
		).not.toThrow();
		rifiuta(
			{ ...OPENCODE, modelList: { args: ['models'], reader: 'livelli-inventati' } },
			'modelList.reader'
		);
	});
});

describe('0.10.0 — un processo per tutta la chat, col ripiego su `launch` (#421)', () => {
	const SERVER = {
		protocol: 'codex-app-server',
		args: ['app-server'],
		minVersion: '0.179.0',
		autonomy: { approvalPolicy: 'never', sandbox: 'danger-full-access' }
	} as const;
	const CON_SERVER: TransportRecipe = { ...CODEX, sessionServer: SERVER };

	it('Codex dichiara `codex app-server`, e `launch` resta (il ripiego)', () => {
		expect(() => validateTransportRecipe(CON_SERVER, FIRST_PARTY)).not.toThrow();
	});

	it('il protocollo viene da un insieme chiuso', () => {
		rifiuta({ ...CODEX, sessionServer: { ...SERVER, protocol: 'acp' } }, 'sessionServer.protocol');
	});

	it('il protocollo lo legge il dialetto della ricetta: un app-server di Codex non sta in una ricetta di opencode', () => {
		rifiuta({ ...OPENCODE, sessionServer: SERVER }, 'sessionServer.protocol');
	});

	it('solo la modalità autonoma: niente approvazioni, niente sandbox', () => {
		rifiuta(
			{
				...CODEX,
				sessionServer: { ...SERVER, autonomy: { ...SERVER.autonomy, approvalPolicy: 'on-request' } }
			},
			'sessionServer.autonomy.approvalPolicy'
		);
		rifiuta(
			{
				...CODEX,
				sessionServer: { ...SERVER, autonomy: { ...SERVER.autonomy, sandbox: 'workspace-write' } }
			},
			'sessionServer.autonomy.sandbox'
		);
		rifiuta(
			{ ...CODEX, sessionServer: { ...SERVER, autonomy: undefined } },
			'sessionServer.autonomy'
		);
	});

	it('argomenti statici e una versione intera', () => {
		rifiuta({ ...CODEX, sessionServer: { ...SERVER, args: ['{model}'] } }, 'sessionServer.args[0]');
		rifiuta({ ...CODEX, sessionServer: { ...SERVER, args: [] } }, 'sessionServer.args');
		rifiuta(
			{ ...CODEX, sessionServer: { ...SERVER, minVersion: '0.179' } },
			'sessionServer.minVersion'
		);
	});
});

describe('0.11.0 — che cosa fa la CLI con un messaggio scritto mentre lavora (#396)', () => {
	const SERVER = {
		protocol: 'codex-app-server',
		args: ['app-server'],
		minVersion: '0.179.0',
		autonomy: { approvalPolicy: 'never', sandbox: 'danger-full-access' }
	} as const;

	it('senza la voce vale «dopo il turno»: le ricette di prima della 0.11.0 non cambiano', () => {
		expect(() => validateTransportRecipe(CLAUDE, FIRST_PARTY)).not.toThrow();
		expect(() => validateTransportRecipe(OPENCODE, FIRST_PARTY)).not.toThrow();
		expect((CLAUDE as { midTurn?: string }).midTurn).toBeUndefined();
	});

	it('il valore viene da un insieme chiuso', () => {
		rifiuta({ ...CLAUDE, midTurn: 'subito' }, 'midTurn');
		rifiuta({ ...OPENCODE, midTurn: 'steer' }, 'midTurn');
	});

	it('«next-step» c\u2019è solo dove c\u2019è lo stdin vivo di claude con le sue righe di controllo', () => {
		expect(() =>
			validateTransportRecipe({ ...CLAUDE, midTurn: 'next-step' }, FIRST_PARTY)
		).not.toThrow();
		// qwen parla lo stesso dialetto ma si ferma uccidendo il processo: non ha le righe di controllo
		rifiuta({ ...CLAUDE, interrupt: 'kill', midTurn: 'next-step' }, 'midTurn');
		rifiuta({ ...CODEX, midTurn: 'next-step' }, 'midTurn');
		rifiuta({ ...OPENCODE, midTurn: 'next-step' }, 'midTurn');
	});

	it('«immediate» vuole il processo che resta per tutta la chat', () => {
		expect(() =>
			validateTransportRecipe(
				{ ...CODEX, sessionServer: SERVER, midTurn: 'immediate' },
				FIRST_PARTY
			)
		).not.toThrow();
		// senza app-server (`exec`, un processo per messaggio) non c'è dove far entrare il messaggio
		rifiuta({ ...CODEX, midTurn: 'immediate' }, 'midTurn');
		rifiuta({ ...CLAUDE, midTurn: 'immediate' }, 'midTurn');
	});

	it('«after-turn» vale per tutte', () => {
		for (const r of [CLAUDE, CODEX, OPENCODE])
			expect(() =>
				validateTransportRecipe({ ...r, midTurn: 'after-turn' }, FIRST_PARTY)
			).not.toThrow();
	});
});
