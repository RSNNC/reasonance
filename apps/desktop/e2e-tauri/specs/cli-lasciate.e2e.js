import { $, $$, browser, expect } from '@wdio/globals';
import { execFileSync, spawnSync } from 'node:child_process';
import {
	azzeraChat,
	campo,
	chatInArchivio,
	colonna,
	confermaCartella,
	conClaude,
	log,
	nuovaChat
} from '../aiuti.js';

// #308 P-01 — la CLI di una chat che lasci si spegne, e la chat riprende quando ci torni.
//
// Il difetto misurato: ogni chat usata lasciava acceso il suo processo `claude` (150-190 MB) per
// sempre, anche se non sarebbe MAI stato riusato — tornando su una chat, `ChatView` rinasce con un
// adapter nuovo che riparte con `--resume`. Qui si guarda la verità del sistema: i processi vivi
// che portano l'id di sessione della chat nella riga di comando (`--session-id`/`--resume <id>`).
// Contarli per id, e non come figli dell'app, vede anche gli orfani: su Windows lo shim npm è
// `cmd.exe` → `claude.exe`, e uccidere solo `cmd.exe` lascerebbe `claude.exe` vivo senza padre.

function claudeSulPath() {
	const probe = process.platform === 'win32' ? 'where' : 'which';
	return spawnSync(probe, ['claude'], { stdio: 'ignore' }).status === 0;
}

/** Le righe di comando di tutti i processi vivi. */
function righeDiComando() {
	if (process.platform === 'win32') {
		const json = execFileSync(
			'powershell',
			[
				'-NoProfile',
				'-Command',
				'Get-CimInstance Win32_Process | Select-Object -ExpandProperty CommandLine | ConvertTo-Json -Compress'
			],
			{ encoding: 'utf8', maxBuffer: 64 << 20 }
		);
		return [JSON.parse(json)].flat().filter(Boolean);
	}
	return execFileSync('ps', ['-A', '-o', 'args='], { encoding: 'utf8', maxBuffer: 64 << 20 })
		.split('\n')
		.filter(Boolean);
}

const cliDi = (sessionId) =>
	righeDiComando().filter((r) => r.includes(sessionId) && r.includes('stream-json'));

async function aspettaCli(sessionId, attese, quando) {
	await browser
		.waitUntil(async () => cliDi(sessionId).length === attese, { timeout: 15_000, interval: 500 })
		.catch(() => {
			const vive = cliDi(sessionId);
			throw new Error(
				`${quando}: attese ${attese} CLI con la sessione ${sessionId}, vive ${vive.length}:\n` +
					vive.join('\n')
			);
		});
}

/** Gli id di sessione delle chat salvate, nell'ordine della lista. Il salvataggio su disco è
 *  asincrono (#308 P-03): si aspetta che l'archivio ne abbia almeno `quante`. */
async function sessioni(quante) {
	let ids = [];
	await browser.waitUntil(
		async () => {
			ids = (await chatInArchivio()).map((c) => c.sessionId).filter(Boolean);
			return ids.length >= quante;
		},
		{ timeout: 10_000, interval: 250, timeoutMsg: `l'archivio non ha ${quante} chat con sessione` }
	);
	return ids;
}

async function invia(testo) {
	const composer = await campo();
	await conClaude();
	await composer.setValue(testo);
	await (await $('button[aria-label="Invia"]')).click();
	// Primo invio di una chat nuova senza cartella: il nome della cartella (vedi guard.e2e.js).
	await confermaCartella();
}

/** Aspetta la fine del turno: `aria-busy` spento e `n` risposte dell'assistente. Ne dà il testo. */
async function rispostaNumero(n) {
	await browser.waitUntil(
		async () => {
			const regione = await log();
			if (!(await regione.isExisting())) return false;
			const busy = await regione.getAttribute('aria-busy');
			return busy !== 'true' && (await $$('#turni > li.turno[data-risposta]')).length >= n;
		},
		{ timeout: 120_000, interval: 1000, timeoutMsg: `nessuna risposta n. ${n} entro 120 s` }
	);
	const msgs = await $$('#turni > li.turno[data-risposta]');
	// getText() su WebKitWebDriver restituisce "": si legge textContent.
	return String(await msgs[msgs.length - 1].getProperty('textContent'));
}

// ⚠️ Spende messaggi dell'abbonamento Claude di chi la lancia (manda richieste a Claude vero): NON gira di default
// (D21: le prove che spendono messaggi degli account si lanciano solo al passo 6 del porting). Attivazione:
//    REASONANCE_E2E_AGENT=1 pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/cli-lasciate.e2e.js
const conClaudeVera = process.env.REASONANCE_E2E_AGENT ? describe : describe.skip;

conClaudeVera('Le CLI delle chat lasciate (#308 P-01)', () => {
	it('lasciando una chat la sua CLI si spegne; tornandoci la conversazione riprende', async function () {
		if (!claudeSulPath()) this.skip();
		await azzeraChat();

		// Chat A: un turno vero, poi la sua CLI è viva (è la chat che stai guardando).
		await invia('Rispondi con una sola parola tutta maiuscola: PRONTO');
		await rispostaNumero(1);
		const [idA] = await sessioni(1);
		expect(idA).toBeTruthy();
		await aspettaCli(idA, 1, 'chat A aperta');

		// Nuova chat → A è lasciata: la sua CLI deve spegnersi.
		await nuovaChat();
		await aspettaCli(idA, 0, 'chat A lasciata per una chat nuova');

		// Chat B: un turno, poi si torna su A → B è lasciata.
		await invia('Rispondi con una sola parola tutta maiuscola: SECONDA');
		await rispostaNumero(1);
		const idB = (await sessioni(2)).find((id) => id !== idA);
		expect(idB).toBeTruthy();
		await aspettaCli(idB, 1, 'chat B aperta');

		// «Progetti e chat» dal nome del progetto: le chat per nome.
		await colonna();
		const voci = await $$('aside.elenco a[data-chat]');
		let tornatoSuA = false;
		for (const v of voci) {
			if ((await v.getAttribute('aria-current')) !== 'page') {
				await v.click();
				tornatoSuA = true;
				break;
			}
		}
		expect(tornatoSuA).toBe(true);
		await aspettaCli(idB, 0, 'chat B lasciata tornando su A');

		// A riprende davvero: la CLI rinasce con `--resume` e ricorda il turno di prima.
		await invia('Quale parola mi hai scritto nella risposta precedente? Rispondi solo con quella.');
		const risposta = await rispostaNumero(2);
		expect(risposta).toContain('PRONTO');
		await aspettaCli(idA, 1, 'chat A ripresa');
	});
});
