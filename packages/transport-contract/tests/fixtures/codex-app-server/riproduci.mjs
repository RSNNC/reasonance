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
 * adesso; una risposta a una richiesta che adesso non è arrivata non si scrive. Le richieste che leggono e basta
 * (`config/read`, `model/list`, i limiti) si cercano in tutta la trascrizione e non spostano il punto a cui si è arrivati. Una richiesta che la trascrizione non ha
 * riceve un errore JSON-RPC. Lo stdin chiuso: esce. Con `RIPRODUCI_REGISTRO=<file>` scrive lì, una per riga, le richieste
 * arrivate (le prove guardano che cosa ha mandato il driver). Con `RIPRODUCI_STDERR_DOPO=<testo>` scrive quel testo sullo
 * stderr subito dopo ogni `turn/completed`.
 */
import { appendFileSync, readFileSync } from 'node:fs';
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

/** Le richieste che leggono e basta: si cercano in tutta la trascrizione e non spostano il punto a cui si è arrivati. */
const LETTURE = new Set(['config/read', 'model/list', 'account/read', 'account/rateLimits/read']);

function trova(msg, da = cursore) {
	for (let j = da; j < righe.length; j++) {
		const r = righe[j];
		if (r.dir !== '>' || r.msg.method !== msg.method) continue;
		if (msg.method === 'thread/start' && !!msg.params?.ephemeral !== !!r.msg.params?.ephemeral)
			continue;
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

/** Le righe che Codex aveva mandato dopo la richiesta `j`, fino alla richiesta registrata seguente. */
function rispondi(j) {
	let k = j + 1;
	while (k < righe.length && righe[k].dir === '<') {
		const r = { ...righe[k].msg };
		k++;
		if (r.method === undefined && r.id !== undefined) {
			if (!ids.has(r.id)) continue;
			r.id = ids.get(r.id);
		}
		scrivi(r);
		// una riga di stderr subito dopo la fine del turno (stdout e stderr non hanno un ordine fra loro)
		if (r.method === 'turn/completed' && process.env.RIPRODUCI_STDERR_DOPO)
			process.stderr.write(process.env.RIPRODUCI_STDERR_DOPO + '\n');
	}
	return k;
}

createInterface({ input: process.stdin }).on('line', (riga) => {
	if (!riga.trim()) return;
	const msg = JSON.parse(riga);
	if (process.env.RIPRODUCI_REGISTRO) appendFileSync(process.env.RIPRODUCI_REGISTRO, riga + '\n');
	if (!msg.method) return; // la risposta del client a una richiesta del server
	// un thread effimero è una lettura anche lui: il modello e il livello di serie, nessuna conversazione
	const lettura =
		LETTURE.has(msg.method) || (msg.method === 'thread/start' && msg.params?.ephemeral);
	const j = lettura ? trova(msg, 0) : trova(msg);
	if (j < 0) {
		if (msg.id !== undefined)
			scrivi({
				id: msg.id,
				error: { code: -32601, message: `${msg.method}: not in the transcript` }
			});
		return;
	}
	if (msg.id !== undefined && righe[j].msg.id !== undefined) ids.set(righe[j].msg.id, msg.id);
	const dopo = rispondi(j);
	if (!lettura) cursore = dopo;
});
process.stdin.on('end', () => process.exit(0));
