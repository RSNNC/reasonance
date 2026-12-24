#!/usr/bin/env node
/**
 * Claude Code ha ancora la coda dei messaggi che Reasonance legge? (#396)
 *
 * Ciò che la CLI descrive come `@internal` (`command_lifecycle`, l'`uuid` del messaggio, `cancel_async_message`, `interrupt` con
 * `cancel_queued`, le capacità di `system/init`) può cambiare da una versione all'altra senza avviso. Reasonance li legge in
 * `packages/transport-contract/src/claude-coda.ts` e li scrive in `apps/desktop/src-tauri/src/claude_coda.rs`: se una versione
 * li toglie, la chat non manda messaggi a metà turno e li tiene lei (`MidTurnMode` `after-turn`). Questo script lo chiede alla CLI
 * installata, con UN messaggio cortissimo al modello più piccolo (haiku), e dice per ognuno dei segni se c'è ancora:
 *
 *   node apps/desktop/e2e-tauri/strumenti/controlla-coda-claude.mjs [claude]      (uscita 0 se c'è tutto, 1 se manca qualcosa, 3 se non si può provare)
 *
 * Un account vero (si usa quello di chi lancia, senza chiedere), nessun file toccato: la CLI gira in una cartella temporanea. Mai
 * stampa token, id d'account o e-mail.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const programma = process.argv[2] ?? 'claude';
if (
	spawnSync(process.platform === 'win32' ? 'where' : 'which', [programma], { stdio: 'ignore' })
		.status !== 0
) {
	console.log(`non si può provare: ${programma} non è sul PATH`);
	process.exit(3);
}
const versione = spawnSync(programma, ['--version'], { encoding: 'utf8' }).stdout.trim();
const cartella = mkdtempSync(join(tmpdir(), 'reasonance-coda-'));
const figlio = spawn(
	programma,
	[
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
		'--disallowedTools',
		'AskUserQuestion',
		'--dangerously-skip-permissions',
		'--model',
		'haiku'
	],
	{ cwd: cartella, stdio: ['pipe', 'pipe', 'ignore'] }
);

const righe = [];
let resto = '';
figlio.stdout.on('data', (d) => {
	resto += d;
	let i;
	while ((i = resto.indexOf('\n')) >= 0) {
		const r = resto.slice(0, i);
		resto = resto.slice(i + 1);
		try {
			righe.push(JSON.parse(r));
		} catch {
			/* una riga che non è JSON non è del flusso */
		}
	}
});
const scrivi = (o) => figlio.stdin.write(`${JSON.stringify(o)}\n`);
const aspetta = async (cosa, ms, f) => {
	const fine = Date.now() + ms;
	while (Date.now() < fine) {
		const x = righe.find(f);
		if (x) return x;
		await new Promise((r) => setTimeout(r, 100));
	}
	return null;
};

const uuid = randomUUID();
scrivi({
	type: 'user',
	message: { role: 'user', content: [{ type: 'text', text: 'Rispondi solo con la parola OK.' }] },
	uuid
});

const esiti = [];
const dice = (nome, ok, dettaglio = '') => {
	esiti.push(ok);
	console.log(`${ok ? '✓' : '✗'} ${nome}${dettaglio ? ` — ${dettaglio}` : ''}`);
};

const init = await aspetta('init', 60_000, (r) => r.type === 'system' && r.subtype === 'init');
const capacita = Array.isArray(init?.capabilities) ? init.capabilities : [];
console.log(`Claude Code ${versione}`);
dice('system/init dichiara msg_lifecycle_v1', capacita.includes('msg_lifecycle_v1'));
dice(
	'system/init dichiara interrupt_cancel_queued_v1',
	capacita.includes('interrupt_cancel_queued_v1')
);
dice('system/init dichiara interrupt_send_now_v1', capacita.includes('interrupt_send_now_v1'));
dice(
	'command_lifecycle queued col nostro uuid',
	!!(await aspetta(
		'queued',
		30_000,
		(r) => r.type === 'command_lifecycle' && r.command_uuid === uuid && r.state === 'queued'
	))
);
dice(
	'command_lifecycle started col nostro uuid',
	!!(await aspetta(
		'started',
		30_000,
		(r) => r.type === 'command_lifecycle' && r.command_uuid === uuid && r.state === 'started'
	))
);
dice(
	'system/status requesting nomina i messaggi (user_message_uuids)',
	!!(await aspetta(
		'requesting',
		30_000,
		(r) =>
			r.type === 'system' &&
			r.subtype === 'status' &&
			r.status === 'requesting' &&
			Array.isArray(r.user_message_uuids) &&
			r.user_message_uuids.includes(uuid)
	))
);
const risultato = await aspetta('result', 90_000, (r) => r.type === 'result');
dice(
	'il turno finisce con un result',
	!!risultato,
	risultato ? `is_error=${risultato.is_error}` : ''
);
dice(
	'command_lifecycle completed col nostro uuid',
	!!(await aspetta(
		'completed',
		15_000,
		(r) => r.type === 'command_lifecycle' && r.command_uuid === uuid && r.state === 'completed'
	))
);
// «Ritira» e «Ferma» con la fila: la CLI risponde senza errore (un messaggio che non c'è non è un errore del protocollo)
scrivi({
	type: 'control_request',
	request_id: 'coda-ritira',
	request: { subtype: 'cancel_async_message', message_uuid: randomUUID() }
});
const ritiro = await aspetta(
	'ritiro',
	15_000,
	(r) => r.type === 'control_response' && r.response?.request_id === 'coda-ritira'
);
dice('cancel_async_message ha una risposta', !!ritiro, ritiro ? ritiro.response?.subtype : '');
scrivi({
	type: 'control_request',
	request_id: 'coda-ferma',
	request: { subtype: 'interrupt', cancel_queued: true }
});
const ferma = await aspetta(
	'ferma',
	15_000,
	(r) => r.type === 'control_response' && r.response?.request_id === 'coda-ferma'
);
dice(
	'interrupt con cancel_queued ha una risposta di successo',
	ferma?.response?.subtype === 'success',
	ferma ? ferma.response?.subtype : ''
);

figlio.stdin.end();
setTimeout(() => figlio.kill(), 3000);
const tutto = esiti.every(Boolean);
console.log(
	tutto
		? 'La coda c\u2019è ancora: la chat può mandare messaggi a metà turno.'
		: 'Manca qualcosa: la chat tiene la fila da sé (after-turn). Si guarda claude-coda.ts e claude_coda.rs.'
);
process.exit(tutto ? 0 : 1);
