#!/usr/bin/env node
/**
 * Un finto `codex app-server` che RIPRODUCE una trascrizione vera (#421), per le prove del driver Rust
 * (`apps/desktop/src-tauri/src/codex_app_server.rs`): nessuna forma inventata, solo le righe che Codex 0.179.0 ha scritto.
 *
 *   node riproduci.mjs <trascrizione.jsonl>
 *
 * A ogni richiesta che arriva sullo stdin cerca, nella trascrizione, la prossima richiesta registrata con lo stesso metodo
 * (per `turn/start` con lo stesso testo, per `thread/resume` con lo stesso thread, se c'è) e scrive le righe che Codex
 * aveva mandato dopo, fino alla richiesta registrata seguente. Gli id delle risposte diventano quelli delle richieste di
 * adesso; una risposta a una richiesta che adesso non è arrivata non si scrive. Una richiesta che la trascrizione non ha
 * riceve un errore JSON-RPC. Lo stdin chiuso: esce.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const righe = readFileSync(process.argv[2], 'utf8')
	.split('\n')
	.filter((r) => r.trim())
	.map((r) => JSON.parse(r));
let cursore = 0;
/** id registrato → id di adesso */
const ids = new Map();

const scrivi = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const testo = (p) => p?.input?.[0]?.text;

function trova(msg) {
	for (let j = cursore; j < righe.length; j++) {
		const r = righe[j];
		if (r.dir !== '>' || r.msg.method !== msg.method) continue;
		if (msg.method === 'turn/start' && testo(msg.params) !== testo(r.msg.params)) continue;
		if (
			msg.method === 'thread/resume' &&
			msg.params?.threadId &&
			r.msg.params?.threadId !== msg.params.threadId
		)
			continue;
		return j;
	}
	return -1;
}

createInterface({ input: process.stdin }).on('line', (riga) => {
	if (!riga.trim()) return;
	const msg = JSON.parse(riga);
	if (!msg.method) return; // la risposta del client a una richiesta del server
	const j = trova(msg);
	if (j < 0) {
		if (msg.id !== undefined)
			scrivi({
				id: msg.id,
				error: { code: -32601, message: `${msg.method}: not in the transcript` }
			});
		return;
	}
	if (msg.id !== undefined && righe[j].msg.id !== undefined) ids.set(righe[j].msg.id, msg.id);
	cursore = j + 1;
	while (cursore < righe.length && righe[cursore].dir === '<') {
		const r = { ...righe[cursore].msg };
		cursore++;
		if (r.method === undefined && r.id !== undefined) {
			if (!ids.has(r.id)) continue;
			r.id = ids.get(r.id);
		}
		scrivi(r);
	}
});
process.stdin.on('end', () => process.exit(0));
