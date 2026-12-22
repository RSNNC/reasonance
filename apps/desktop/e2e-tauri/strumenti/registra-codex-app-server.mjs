#!/usr/bin/env node
/**
 * Registra trascrizioni VERE di `codex app-server` (#421), senza account: Codex parla col finto modello (`finto-modello.mjs`)
 * in una casa di prova, e ogni riga che va e viene sullo stdio finisce in un file JSONL. Sono le fixture delle prove della
 * traduzione (Rust: `codex_app_server.rs`; TS: `packages/transport-contract/tests/codex-app-server*.test.ts`): niente forme
 * inventate. Si rilancia a ogni versione nuova di Codex, e si guarda che cosa cambia (`git diff`).
 *
 *   node apps/desktop/e2e-tauri/strumenti/registra-codex-app-server.mjs [cartella]   (di serie: le fixture della repo)
 *
 * Le scene: `conversazione` (initialize, thread/start con le istruzioni e il server MCP, due turni, gli strumenti, il
 * ragionamento, il piano, la ricerca, la richiesta dei limiti, il turno fermato con turn/interrupt, turn/steer e thread/fork);
 * `ripresa` (un processo nuovo, thread/resume del thread di prima e un altro turno); `senza-accesso` (una casa senza nessun
 * accesso: che cosa dice Codex quando l'account non c'è). Ogni riga è `{"dir":">"|"<","msg":…}`: `>` va a Codex, `<` arriva.
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { avviaFinto } from '../finti.mjs';

const RADICE = resolve(import.meta.dirname, '../../../..');
const USCITA = resolve(
	process.argv[2] ?? join(RADICE, 'packages/transport-contract/tests/fixtures/codex-app-server')
);
const PORTA = Number(process.env.FINTO_PORTA_REGISTRA || 18797);
const PORTA_MCP = PORTA + 1;
mkdirSync(USCITA, { recursive: true });

/** Un server MCP minimo su HTTP (lo stesso trasporto di quello di Reasonance): uno strumento, `browser_snapshot`. */
function serverMcp() {
	const s = http.createServer((req, res) => {
		let b = '';
		req.on('data', (c) => (b += c));
		req.on('end', () => {
			if (req.method !== 'POST') return res.writeHead(405).end();
			let m = {};
			try {
				m = JSON.parse(b);
			} catch {}
			if (m.id === undefined) return res.writeHead(202).end();
			const risultato =
				m.method === 'initialize'
					? {
							protocolVersion: m.params?.protocolVersion ?? '2025-06-18',
							capabilities: { tools: {} },
							serverInfo: { name: 'reasonance-browser', version: '0.0.0' }
						}
					: m.method === 'tools/list'
						? {
								tools: [
									{
										name: 'browser_snapshot',
										description: 'Read the page in the preview.',
										inputSchema: { type: 'object', properties: {} }
									}
								]
							}
						: m.method === 'tools/call'
							? { content: [{ type: 'text', text: 'The page says: Hello.' }] }
							: {};
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: risultato }));
		});
	});
	return new Promise((ok) => s.listen(PORTA_MCP, '127.0.0.1', () => ok(s)));
}

/** Una casa di prova: Codex con il finto modello (come `wdio.conf.js`), o senza niente. */
function casa(conFinto) {
	const home = mkdtempSync(join(tmpdir(), 'codex-app-server-'));
	mkdirSync(join(home, '.codex'), { recursive: true });
	if (conFinto)
		writeFileSync(
			join(home, '.codex', 'config.toml'),
			`model = "finto"\nmodel_reasoning_effort = "medium"\nmodel_provider = "finto"\n[model_providers.finto]\nname = "finto"\n` +
				`base_url = "http://127.0.0.1:${PORTA}/v1"\nenv_key = "CODEX_API_KEY"\nwire_api = "responses"\n`
		);
	const progetto = join(home, 'progetto');
	mkdirSync(progetto);
	return { home, progetto };
}

/** Un `codex app-server` sullo stdio, che scrive in `righe` tutto ciò che passa. */
function avvia({ home, progetto }, conChiave) {
	const env = { ...process.env, HOME: home, CODEX_HOME: join(home, '.codex') };
	delete env.OPENAI_API_KEY;
	delete env.CODEX_API_KEY;
	if (conChiave) env.CODEX_API_KEY = 'finta';
	const p = spawn('codex', ['app-server'], { cwd: progetto, env, stdio: ['pipe', 'pipe', 'pipe'] });
	const righe = [];
	const attese = new Map();
	const ascoltatori = new Set();
	let n = 0;
	let resto = '';
	p.stdout.on('data', (d) => {
		resto += d;
		let i;
		while ((i = resto.indexOf('\n')) >= 0) {
			const riga = resto.slice(0, i);
			resto = resto.slice(i + 1);
			if (!riga.trim()) continue;
			const msg = JSON.parse(riga);
			righe.push({ dir: '<', msg });
			// una richiesta di Codex (permessi…): si accetta e si registra, come farà il nucleo
			if (msg.id !== undefined && msg.method) {
				const risposta = { id: msg.id, result: { decision: 'accept' } };
				righe.push({ dir: '>', msg: risposta });
				p.stdin.write(JSON.stringify(risposta) + '\n');
			} else if (msg.id !== undefined && attese.has(msg.id)) {
				attese.get(msg.id)(msg);
				attese.delete(msg.id);
			}
			for (const a of ascoltatori) a(msg);
		}
	});
	let stderr = '';
	p.stderr.on('data', (d) => (stderr += d));
	const manda = (method, params) => {
		const id = ++n;
		const msg = params === undefined ? { method, id } : { method, id, params };
		righe.push({ dir: '>', msg });
		p.stdin.write(JSON.stringify(msg) + '\n');
		return new Promise((ok) => attese.set(id, ok));
	};
	const notifica = (method) => {
		const msg = { method };
		righe.push({ dir: '>', msg });
		p.stdin.write(JSON.stringify(msg) + '\n');
	};
	const aspetta = (cond, ms = 60_000) =>
		new Promise((ok, no) => {
			const t = setTimeout(() => {
				ascoltatori.delete(f);
				no(new Error(`tempo scaduto; stderr: ${stderr.slice(-2000)}`));
			}, ms);
			const f = (m) => {
				if (cond(m)) {
					clearTimeout(t);
					ascoltatori.delete(f);
					ok(m);
				}
			};
			ascoltatori.add(f);
		});
	const chiudi = () =>
		new Promise((ok) => {
			p.once('exit', ok);
			p.stdin.end();
			setTimeout(() => p.kill('SIGKILL'), 5000);
		});
	return { righe, manda, notifica, aspetta, chiudi, stderr: () => stderr };
}

const ISTRUZIONI = 'You are working inside Reasonance. SPIA-ISTRUZIONI.';
const iniziale = {
	clientInfo: { name: 'reasonance', title: 'Reasonance', version: '0.0.0' },
	capabilities: { experimentalApi: false, requestAttestation: false }
};

async function saluta(c) {
	const r = await c.manda('initialize', iniziale);
	c.notifica('initialized');
	return r;
}

/** Un turno fino a `turn/completed`. */
async function turno(c, threadId, text, extra = {}) {
	const fine = c.aspetta((m) => m.method === 'turn/completed' && m.params?.threadId === threadId);
	const r = await c.manda('turn/start', {
		threadId,
		input: [{ type: 'text', text, text_elements: [] }],
		...extra
	});
	await fine;
	return r;
}

/** La repo è pubblica: il nome del computer e l'id dell'installazione di Codex non ci vanno. */
const pulisci = (riga) =>
	riga
		.replaceAll(hostname(), 'computer-di-prova')
		.replace(
			/"installationId":"[0-9a-f-]+"/g,
			'"installationId":"00000000-0000-4000-8000-000000000000"'
		);

function salva(nome, righe) {
	writeFileSync(
		join(USCITA, `${nome}.jsonl`),
		righe.map((r) => pulisci(JSON.stringify(r))).join('\n') + '\n'
	);
	console.log(`${nome}: ${righe.length} righe`);
}

const finto = await avviaFinto('modello', {
	porta: PORTA,
	corpi: mkdtempSync(join(tmpdir(), 'codex-app-server-corpi-'))
});
const mcp = await serverMcp();
try {
	// ── la conversazione ──
	const c1 = casa(true);
	let c = avvia(c1, true);
	await saluta(c);
	const t = await c.manda('thread/start', {
		cwd: c1.progetto,
		approvalPolicy: 'never',
		sandbox: 'danger-full-access',
		developerInstructions: ISTRUZIONI,
		config: { 'mcp_servers.reasonance_browser.url': `http://127.0.0.1:${PORTA_MCP}/mcp` }
	});
	if (t.error) throw new Error(`thread/start: ${JSON.stringify(t.error)}`);
	const threadId = t.result.thread.id;
	// i valori di serie (#421: «Automatico» dopo un modello o un livello scelti li manda espliciti, perché gli override di
	// turn/start restano sul thread)
	await c.manda('config/read', { cwd: c1.progetto });
	await c.manda('model/list', {});
	// un thread effimero (non resta su disco): il modello e il livello che un thread nuovo avrebbe adesso
	await c.manda('thread/start', {
		cwd: c1.progetto,
		approvalPolicy: 'never',
		sandbox: 'danger-full-access',
		ephemeral: true
	});
	await turno(c, threadId, 'ciao');
	await turno(c, threadId, 'PROVA-AZIONI', { effort: 'high' });
	await turno(c, threadId, 'PROVA-RAGIONA');
	await turno(c, threadId, 'PROVA-STRUMENTO');
	await turno(c, threadId, 'PROVA-CERCA');
	await c.manda('account/rateLimits/read');
	// fermato a metà
	const partito = c.aspetta((m) => m.method === 'turn/started');
	const fine = c.aspetta((m) => m.method === 'turn/completed');
	await c.manda('turn/start', {
		threadId,
		input: [{ type: 'text', text: 'PROVA-LENTO 20', text_elements: [] }]
	});
	const avviato = await partito;
	// turn/steer sul turno in corso, poi lo si ferma
	await c.manda('turn/steer', {
		threadId,
		expectedTurnId: avviato.params.turn.id,
		input: [{ type: 'text', text: 'anche questo', text_elements: [] }]
	});
	await c.manda('turn/interrupt', { threadId, turnId: avviato.params.turn.id });
	await fine;
	await turno(c, threadId, 'dopo il ferma');
	const f = await c.manda('thread/fork', { threadId, excludeTurns: true });
	if (f.error) throw new Error(`thread/fork: ${JSON.stringify(f.error)}`);
	await c.chiudi();
	salva('conversazione', c.righe);

	// ── la ripresa, da un processo nuovo ──
	c = avvia(c1, true);
	await saluta(c);
	const r = await c.manda('thread/resume', {
		threadId,
		cwd: c1.progetto,
		approvalPolicy: 'never',
		sandbox: 'danger-full-access',
		developerInstructions: ISTRUZIONI,
		excludeTurns: true
	});
	if (r.error) throw new Error(`thread/resume: ${JSON.stringify(r.error)}`);
	await turno(c, threadId, 'ancora qui?');
	// una ripresa di un thread che non c'è
	await c.manda('thread/resume', { threadId: '00000000-0000-7000-8000-000000000000' });
	await c.chiudi();
	salva('ripresa', c.righe);

	// ── senza accesso: una casa vuota, nessuna chiave ──
	const c3 = casa(false);
	c = avvia(c3, false);
	await saluta(c);
	await c.manda('account/read', { refreshToken: false });
	const t3 = await c.manda('thread/start', {
		cwd: c3.progetto,
		approvalPolicy: 'never',
		sandbox: 'danger-full-access'
	});
	if (!t3.error) {
		const id3 = t3.result.thread.id;
		// Codex riprova da sé (`willRetry`), poi si arrende; si aspetta anche la fine del turno che viene dopo
		const fine3 = c.aspetta((m) => m.method === 'turn/completed', 120_000);
		await c.manda('turn/start', {
			threadId: id3,
			input: [{ type: 'text', text: 'ciao', text_elements: [] }]
		});
		await fine3.catch((e) => console.error('senza-accesso:', e.message));
	}
	await c.chiudi();
	salva('senza-accesso', c.righe);
} finally {
	mcp.close();
	await finto.ferma();
}
