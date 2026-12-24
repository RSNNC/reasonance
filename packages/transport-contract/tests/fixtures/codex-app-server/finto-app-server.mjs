#!/usr/bin/env node
/**
 * Un finto `codex app-server` CON STATO (#421), per la prova di forza dell'attore (`codex_app_server/tests.rs`): risponde a
 * qualunque sequenza di richieste, con le forme delle trascrizioni vere (Codex 0.179.0), e controlla da sé le regole del
 * protocollo che il nucleo deve rispettare.
 *
 *   node finto-app-server.mjs
 *
 * - `turn/start` col testo «LENTO» non finisce finché non arriva `turn/interrupt`; con «MAI» non finisce nemmeno allora (un
 *   turno bloccato); gli altri finiscono dopo pochi millisecondi (`FINTO_RITARDO`, il massimo, di serie 15).
 * - «MUTO»: `turn/start` non riceve mai risposta. «SENZA-STARTED»: il turno non manda `turn/started` (l'id è solo nella
 *   risposta). «CHIUDI-STDOUT»: chiude lo stdout e resta acceso (il nucleo deve spegnerlo). «ERRORE»: `turn/start` risponde
 *   con un errore (il turno non parte, il processo resta). «COMPLETO-PRESTO»: il turno finisce prima della risposta a
 *   `turn/start`, che arriva dopo 700 ms, e senza `turn/started`. «COMPLETO-ERRORE»: il turno finisce, poi `turn/start`
 *   risponde con un errore. «SENZA-ID»: la risposta a `turn/start` non ha l'id del turno, e non c'è `turn/started`.
 *   Il modo è il testo intero del messaggio, confrontato esatto («COMPLETO-ERRORE» non è «ERRORE»).
 * - `turn/steer` (#396): con un turno in volo lo prende (`result.turnId`, e il messaggio entra come `userMessage`); senza turno risponde
 *   `-32600` «no active turn to steer», con un id che non è quello del turno «expected active turn id … but found …», come la 0.180.0.
 *   `FINTO_STEER=<file>` ci scrive i parametri di ogni `turn/steer` ricevuto. Un messaggio che contiene «NON-RISPONDE» non riceve risposta (l'app-server bloccato).
 * - «LENTO-COMANDO» (#396): come «LENTO», ma il turno ha un comando in corso (`item/started`); `turn/interrupt` chiude il turno
 *   «interrupted» subito e il comando finisce comunque dopo 300 ms: il suo `item/completed` arriva col `turnId` VECCHIO, quando il
 *   turno nuovo è già partito (la forma vera di «Ferma e manda ora», provata sulla 0.180.0).
 * - Dopo ogni turno finito, a volte, una riga di stderr e un `turn/completed` ripetuto di un turno vecchio (notifiche tardive).
 * - `FINTO_VIOLAZIONI=<file>`: ci scrive ogni violazione (un `turn/start` con un turno ancora in volo nello stesso thread).
 * - `FINTO_PID=<file>`: ci aggiunge il suo pid all'avvio (la prova guarda che nessuno resti acceso).
 */
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

if (process.env.FINTO_PID) appendFileSync(process.env.FINTO_PID, `${process.pid}\n`);
const RITARDO = Number(process.env.FINTO_RITARDO || 15);
const scrivi = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const viola = (perche) => {
	if (process.env.FINTO_VIOLAZIONI) appendFileSync(process.env.FINTO_VIOLAZIONI, perche + '\n');
};
const caso = () => Math.random();

/** thread → turno in volo { id, modo } */
const inVolo = new Map();
const finiti = [];

function turno(threadId, id, status) {
	return {
		threadId,
		turn: { id, clientTurnId: null, items: [], itemsView: 'notLoaded', status, error: null }
	};
}

function finisci(threadId, id, status) {
	const t = inVolo.get(threadId);
	if (!t || t.id !== id) return;
	inVolo.delete(threadId);
	if (status === 'completed') {
		scrivi({
			method: 'item/agentMessage/delta',
			params: { threadId, turnId: id, itemId: 'msg_finto', delta: 'ok' }
		});
		scrivi({
			method: 'item/completed',
			params: {
				threadId,
				turnId: id,
				item: { type: 'agentMessage', id: 'msg_finto', text: 'ok', phase: null }
			}
		});
	}
	scrivi({ method: 'turn/completed', params: turno(threadId, id, status) });
	finiti.push([threadId, id]);
	// le notifiche tardive: stderr, e un turn/completed vecchio
	if (caso() < 0.3) process.stderr.write('WARN something after the turn\n');
	if (caso() < 0.3 && finiti.length > 1) {
		const [t, vecchio] = finiti[Math.floor(caso() * (finiti.length - 1))];
		setTimeout(
			() => scrivi({ method: 'turn/completed', params: turno(t, vecchio, 'completed') }),
			caso() * 20
		);
	}
}

createInterface({ input: process.stdin }).on('line', (riga) => {
	if (!riga.trim()) return;
	const m = JSON.parse(riga);
	if (!m.method || m.id === undefined) return;
	const p = m.params ?? {};
	switch (m.method) {
		case 'initialize':
			return scrivi({ id: m.id, result: { userAgent: 'finto/0.179.0', platformOs: 'linux' } });
		case 'config/read':
			return scrivi({
				id: m.id,
				result: { config: { model: 'finto', model_reasoning_effort: null } }
			});
		case 'thread/start':
		case 'thread/resume': {
			const id = p.threadId ?? randomUUID();
			scrivi({ id: m.id, result: { thread: { id }, model: 'finto', reasoningEffort: null } });
			if (m.method === 'thread/start')
				scrivi({ method: 'thread/started', params: { thread: { id } } });
			return;
		}
		case 'turn/start': {
			const t = p.threadId;
			if (inVolo.has(t)) viola(`turn/start con un turno in volo nel thread ${t}`);
			const id = randomUUID();
			const testo = p.input?.[0]?.text ?? '';
			if (testo === 'CHIUDI-STDOUT') {
				process.stdout.end();
				setInterval(() => {}, 1000);
				return;
			}
			if (testo === 'ERRORE')
				return scrivi({ id: m.id, error: { code: -32600, message: 'turn/start refused' } });
			if (testo === 'COMPLETO-ERRORE') {
				inVolo.set(t, { id, modo: 'presto' });
				finisci(t, id, 'completed');
				return scrivi({ id: m.id, error: { code: -32603, message: 'turn/start failed late' } });
			}
			if (testo === 'SENZA-ID') {
				inVolo.set(t, { id, modo: 'presto' });
				scrivi({ id: m.id, result: {} });
				setTimeout(() => finisci(t, id, 'completed'), caso() * RITARDO);
				return;
			}
			if (testo === 'COMPLETO-PRESTO') {
				inVolo.set(t, { id, modo: 'presto' });
				finisci(t, id, 'completed');
				setTimeout(
					() => scrivi({ id: m.id, result: { turn: turno(t, id, 'inProgress').turn } }),
					700
				);
				return;
			}
			const modo =
				testo === 'MAI'
					? 'mai'
					: testo === 'LENTO-COMANDO'
						? 'lento-comando'
						: testo === 'LENTO'
							? 'lento'
							: 'presto';
			inVolo.set(t, { id, modo });
			if (testo !== 'MUTO') scrivi({ id: m.id, result: { turn: turno(t, id, 'inProgress').turn } });
			setTimeout(() => {
				if (testo !== 'SENZA-STARTED')
					scrivi({ method: 'turn/started', params: turno(t, id, 'inProgress') });
				if (modo === 'lento-comando')
					scrivi({
						method: 'item/started',
						params: {
							threadId: t,
							turnId: id,
							item: {
								type: 'commandExecution',
								id: `call_${id.slice(0, 8)}`,
								command: 'sleep 4',
								status: 'inProgress'
							}
						}
					});
				if (modo === 'presto') setTimeout(() => finisci(t, id, 'completed'), caso() * RITARDO);
			}, caso() * 5);
			return;
		}
		case 'turn/interrupt': {
			scrivi({ id: m.id, result: {} });
			const v = inVolo.get(p.threadId);
			if (v && v.id === p.turnId && v.modo !== 'mai')
				setTimeout(() => finisci(p.threadId, p.turnId, 'interrupted'), caso() * 5);
			if (v && v.id === p.turnId && v.modo === 'lento-comando')
				// il comando in corso non si ferma: finisce comunque, e lo dice col turnId di prima
				setTimeout(
					() =>
						scrivi({
							method: 'item/completed',
							params: {
								threadId: p.threadId,
								turnId: p.turnId,
								item: {
									type: 'commandExecution',
									id: `call_${p.turnId.slice(0, 8)}`,
									command: 'sleep 4',
									status: 'completed',
									aggregatedOutput: 'TARDIVO',
									exitCode: 0
								}
							}
						}),
					1200
				);
			return;
		}
		case 'turn/steer': {
			if (process.env.FINTO_STEER)
				appendFileSync(process.env.FINTO_STEER, JSON.stringify(p) + '\n');
			// «NON-RISPONDE»: l'app-server si blocca sullo steer, e non risponde mai (#396)
			if (JSON.stringify(p.input).includes('NON-RISPONDE')) return;
			const v = inVolo.get(p.threadId);
			if (!v)
				return scrivi({ id: m.id, error: { code: -32600, message: 'no active turn to steer' } });
			if (v.id !== p.expectedTurnId)
				return scrivi({
					id: m.id,
					error: {
						code: -32600,
						message: `expected active turn id \`${p.expectedTurnId}\` but found \`${v.id}\``
					}
				});
			scrivi({ id: m.id, result: { turnId: v.id } });
			// il messaggio entra nel turno come un userMessage
			const item = { type: 'userMessage', id: `u_${randomUUID().slice(0, 8)}`, content: p.input };
			scrivi({ method: 'item/started', params: { threadId: p.threadId, turnId: v.id, item } });
			scrivi({ method: 'item/completed', params: { threadId: p.threadId, turnId: v.id, item } });
			return;
		}
		default:
			return scrivi({ id: m.id, error: { code: -32600, message: `${m.method}: not in the fake` } });
	}
});
process.stdin.on('end', () => process.exit(0));
