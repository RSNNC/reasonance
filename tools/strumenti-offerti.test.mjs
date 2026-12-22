// Come si legge, nella richiesta di una CLI, che gli strumenti dell'anteprima sono offerti davvero (#262): il controllo sta in
// `apps/desktop/e2e-tauri/strumenti-offerti.mjs` e lo usa `specs/istruzioni.e2e.js` sull'app vera.
//
// Perché esiste questa prova (28/11/2026): la prova dell'app vera dava rosso per Antigravity («gli strumenti non sono offerti»)
// e la causa non era il prodotto, era il controllo: cercava `call_mcp_tool` nel testo del prompt, e dalla 1.5.18 agy lo
// dichiara fra gli strumenti della richiesta. Lo strumento arrivava e veniva chiamato davvero (PROVA-STRUMENTO verde). Un
// controllo che sbaglia posto dice «manca» quando c'è, e insegna a non fidarsi del rosso: qui ciò che le CLI mandano davvero
// (le forme sono quelle registrate dal finto server, senza account) e ciò che il controllo ne deve dire, in tutti e due i versi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STRUMENTI } from '../apps/desktop/e2e-tauri/strumenti-offerti.mjs';

// ── Antigravity ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Il blocco `<mcp_servers>` del prompt di agy 1.5.23, com'è quando il plugin di Reasonance porta il suo server (copiato
 *  dalla richiesta registrata il 03/12/2026: un server con uno strumento, «Lazy»). */
const BLOCCO_CON_IL_SERVER = `<mcp_servers>
Each MCP server has a directory \`<appDataDir>/mcp/<serverName>\` containing tool schemas (\`<toolName>.json\`) and optionally an \`instructions.md\` file with best practices.
The following MCP servers and their available tools are listed below, following this format:
\`\`\`
# <serverName>
Eager:
<toolName>
Lazy:
<toolName>
\`\`\`
# reasonance_reasonance-browser
Lazy:
browser_snapshot
</mcp_servers>`;

/** La dichiarazione di `call_mcp_tool` nella richiesta di agy 1.5.23 (identica). */
const CALL_MCP_TOOL = {
	description:
		"Call a lazy-loaded MCP tool. Read the tool's schema file to understand the tool's arguments and usage.",
	name: 'call_mcp_tool',
	parametersJsonSchema: {
		$schema: 'https://json-schema.org/draft/2020-12/schema',
		additionalProperties: false,
		properties: {
			Arguments: { description: 'Arguments to pass to the tool.' },
			ServerName: { description: 'Name of the MCP server.', type: 'string' },
			ToolName: { description: 'Name of the tool to call.', type: 'string' }
		},
		required: ['ServerName', 'ToolName', 'Arguments'],
		type: 'object'
	}
};

/** Una richiesta di agy: il prompt di sistema (con o senza il blocco dei server) e gli strumenti dichiarati. */
const richiestaAgy = ({ prompt, dichiarati }) => ({
	systemInstruction: { parts: [{ text: prompt }] },
	contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
	tools: [{ functionDeclarations: dichiarati }]
});
const PROMPT_BASE = '<identity>You are Antigravity.</identity>\n# Working inside Reasonance\n';
const ALTRI = [{ name: 'run_command' }, { name: 'write_file' }, { name: 'read_file' }];

test('Antigravity 1.5.23: il server nel blocco dei server e call_mcp_tool fra gli strumenti dichiarati: offerti', () => {
	const b = richiestaAgy({
		prompt: `${PROMPT_BASE}${BLOCCO_CON_IL_SERVER}\n`,
		dichiarati: [...ALTRI, CALL_MCP_TOOL]
	});
	assert.equal(STRUMENTI.antigravity(b), true);
});

test('Antigravity 1.5.23: controprova del controllo di prima, che cercava call_mcp_tool nel testo e diceva «manca»', () => {
	const b = richiestaAgy({
		prompt: `${PROMPT_BASE}${BLOCCO_CON_IL_SERVER}\n`,
		dichiarati: [...ALTRI, CALL_MCP_TOOL]
	});
	const prima = (r) => {
		const s = JSON.stringify(r.systemInstruction ?? '');
		return s.includes('reasonance_reasonance-browser') && s.includes('call_mcp_tool');
	};
	assert.equal(prima(b), false, 'su questa richiesta il vecchio controllo sbagliava');
	assert.equal(STRUMENTI.antigravity(b), true);
});

test('Antigravity senza il plugin: nessun server nel prompt, e il controllo dice che non sono offerti', () => {
	// la cartella-plugin non c'è (tolta a fine turno, o mai scritta): agy non elenca il server, e call_mcp_tool resta dichiarato
	const b = richiestaAgy({ prompt: PROMPT_BASE, dichiarati: [...ALTRI, CALL_MCP_TOOL] });
	assert.equal(STRUMENTI.antigravity(b), false);
});

test('Antigravity col server ma senza la porta per chiamarlo: non offerti', () => {
	const b = richiestaAgy({
		prompt: `${PROMPT_BASE}${BLOCCO_CON_IL_SERVER}\n`,
		dichiarati: ALTRI
	});
	assert.equal(STRUMENTI.antigravity(b), false);
});

test('Antigravity col server ma senza lo strumento nominato dopo di lui: non offerti', () => {
	const senzaStrumento = BLOCCO_CON_IL_SERVER.replace('Lazy:\nbrowser_snapshot\n', '');
	const b = richiestaAgy({
		prompt: `${PROMPT_BASE}${senzaStrumento}\n`,
		dichiarati: [...ALTRI, CALL_MCP_TOOL]
	});
	assert.equal(STRUMENTI.antigravity(b), false);
});

test('Antigravity prima della 1.5.18: call_mcp_tool scritto nel testo del prompt: offerti anche così', () => {
	const b = richiestaAgy({
		prompt:
			`${PROMPT_BASE}MCP servers are reached with call_mcp_tool.\n` +
			'# reasonance_reasonance-browser\nbrowser_snapshot\n',
		dichiarati: ALTRI
	});
	assert.equal(STRUMENTI.antigravity(b), true);
});

test('una richiesta di Antigravity senza niente (il finto server ha ricevuto un corpo vuoto): non offerti', () => {
	assert.equal(STRUMENTI.antigravity({}), false);
});

// ── Qwen ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('Qwen 0.29.3: lo strumento differito sta elencato nel messaggio, con il nome mcp__server__strumento', () => {
	// registrata il 03/12/2026: il prompt di sistema, e un messaggio utente che elenca «### MCP servers»
	const b = {
		messages: [
			{ role: 'system', content: '# Working inside Reasonance' },
			{
				role: 'user',
				content: [
					{
						type: 'text',
						text:
							'<system-reminder>\n### MCP servers\n#### reasonance-browser\n' +
							'- "mcp__reasonance-browser__browser_snapshot": "Read the live preview page."\n</system-reminder>'
					}
				]
			}
		],
		tools: [
			{ type: 'function', function: { name: 'tool_search' } },
			{ type: 'function', function: { name: 'tool_call' } }
		]
	};
	assert.equal(STRUMENTI.qwen(b), true);
	assert.equal(
		STRUMENTI.qwen({ ...b, messages: [b.messages[0]] }),
		false,
		'senza l’elenco nei messaggi, no'
	);
});

// ── Le altre quattro: il contratto del controllo ─────────────────────────────────────────────────────────────────────

test('Claude, Codex, opencode: gli strumenti si leggono nell’elenco della richiesta', () => {
	assert.equal(
		STRUMENTI.claude({ tools: [{ name: 'mcp__reasonance-browser__browser_snapshot' }] }),
		true
	);
	assert.equal(STRUMENTI.claude({ tools: [{ name: 'Bash' }], messages: [] }), false);
	assert.equal(STRUMENTI.codex({ tools: [{ name: 'browser_snapshot' }] }), true);
	assert.equal(STRUMENTI.codex({ tools: [{ name: 'shell' }] }), false);
	assert.equal(
		STRUMENTI.opencode({ tools: [{ function: { name: 'reasonance-browser_browser_snapshot' } }] }),
		true
	);
	assert.equal(STRUMENTI.opencode({ tools: [] }), false);
});

// ── Codex coi modelli in «code mode» ─────────────────────────────────────────────────────────────────────────────────

/** Il blocco `<tools>` di Codex 0.179 con gpt-6.3-astra (`tool_mode: code_mode_only`), copiato dalla richiesta registrata
 *  dal finto modello nel giro intero della 2.3.0 (22/12/2026, codex-app-server:143): la richiesta non ha `tools`. */
const TOOLS_CODE_MODE = `<tools>
Deferred tool namespaces:
- goals: Tools in the goals namespace.
- mcp__reasonance_browser: This server is Reasonance's handle on the live preview. Reasonance is the desktop app you are running inside.
- message_user: Ask the user questions.
</tools>`;
const richiestaCodeMode = (blocco) => ({
	model: 'gpt-6.3-astra',
	input: [
		{
			type: 'message',
			role: 'developer',
			content: [
				{ type: 'input_text', text: '# Working inside Reasonance\nUse `browser_snapshot`.' }
			]
		},
		{ type: 'message', role: 'developer', content: [{ type: 'input_text', text: blocco }] },
		{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }
	]
});

test('Codex in «code mode»: il server è un namespace differito nel blocco <tools>, senza `tools`: offerti', () => {
	const b = richiestaCodeMode(TOOLS_CODE_MODE);
	assert.equal(STRUMENTI.codex(b), true);
	// il controllo di prima guardava solo `tools`, e diceva «manca» (il rosso del giro intero)
	assert.equal(JSON.stringify(b.tools ?? []).includes('browser_snapshot'), false);
	// e senza la descrizione del server (un server MCP che non la dà) la riga è solo il nome
	assert.equal(
		STRUMENTI.codex(richiestaCodeMode(TOOLS_CODE_MODE.replace(/: This server[^\n]*/, ''))),
		true
	);
});

test('Codex in «code mode» senza il server (non ancora collegato): non offerti, anche se le istruzioni nominano gli strumenti', () => {
	const senza = TOOLS_CODE_MODE.split('\n')
		.filter((l) => !l.includes('reasonance_browser'))
		.join('\n');
	assert.equal(STRUMENTI.codex(richiestaCodeMode(senza)), false);
	assert.equal(
		STRUMENTI.codex(richiestaCodeMode('<tools>\n- mcp__reasonance_browser_altro\n</tools>')),
		false
	);
});
