import { browser, expect } from '@wdio/globals';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { invocaApp } from '../aiuti.js';

// #373 — «Fatto quando»: con DUE account Claude collegati, dall'app vera, si sceglie l'account per la chat e si vede quale
// risponde. QUESTA PROVA SPENDE MESSAGGI DEGLI ACCOUNT (uno cortissimo per account, col modello più piccolo) e usa gli
// account VERI di chi la lancia: gira solo se lo si chiede (`REASONANCE_E2E_ACCOUNT_VERI=1`), mai dentro `pnpm collauda`.
// Non crea, non rinomina e non toglie nessun account.
//
// Prima, a mano, nell'app: Impostazioni → La tua AI → «Aggiungi un account» (sotto Claude) e fare l'accesso con il secondo
// account nella pagina che si apre. Poi, dalla radice del repo:
//
//   REASONANCE_E2E_ACCOUNT_VERI=1 \
//   REASONANCE_PROFILI_DIR="$HOME/.local/share/com.reasonance.app/profili" \
//   pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/account-veri.e2e.js
//
// (`REASONANCE_PROFILI_DIR` deve puntare agli account veri: senza, wdio.conf.js ne dà una cartella di prova, vuota.)
// Che cosa guarda: ogni account pronto (quello di sempre e gli aggiunti) dice chi è (`cli_account`); a ognuno si manda una
// richiesta («rispondi solo OK») con il suo account; la risposta arriva, e la conversazione è finita NELLA CARTELLA di
// quell'account e non nelle altre (`projects/` dentro la cartella: il segno di chi ha risposto). Due account diversi, due
// indirizzi diversi.

const attiva = process.env.REASONANCE_E2E_ACCOUNT_VERI === '1';
const RADICE = process.env.REASONANCE_PROFILI_DIR;

/** Una richiesta cortissima a Claude con un account; restituisce le righe del suo flusso. */
async function chiedi(profile) {
	const cartella = mkdtempSync(join(tmpdir(), 'reasonance-e2e-account-'));
	return browser.execute(
		async (profile, cartella) => {
			const righe = [];
			const t = window.__TAURI_INTERNALS__;
			// i messaggi di un canale arrivano in una busta `{ index, message }` (e `{ end }` alla fine)
			const canale = t.transformCallback(
				(m) => m && m.message?.kind === 'stdout' && righe.push(m.message.line)
			);
			const sessionId = crypto.randomUUID();
			await t.invoke('agent_start', {
				sessionId,
				prompt: 'Rispondi solo con la parola OK, niente altro.',
				images: [],
				documents: [],
				resume: false,
				systemPrompt: null,
				model: 'haiku',
				cwd: cartella,
				cli: 'claude',
				...(profile ? { profile } : {}),
				onEvent: `__CHANNEL__:${canale}`
			});
			const fine = Date.now() + 120_000;
			while (!righe.some((r) => r.includes('"type":"result"')) && Date.now() < fine)
				await new Promise((ok) => setTimeout(ok, 500));
			await t.invoke('agent_stop', { sessionId });
			return righe;
		},
		profile ?? null,
		cartella
	);
}

(attiva ? describe : describe.skip)(
	'Account della stessa AI — app vera, account VERI, spende messaggi (#373)',
	() => {
		const conti = [];

		before(async () => {
			// una richiesta a Claude può durare più dei 30 s che WebDriver dà a uno script
			await browser.setTimeout({ script: 180_000 });
			expect(!!RADICE).toBe(true); // REASONANCE_PROFILI_DIR deve puntare agli account veri
			const { profili } = await invocaApp('cli_profili', { cli: 'claude' });
			const candidati = [null, ...profili.map((p) => p.id)];
			for (const id of candidati) {
				const accesso = await invocaApp('cli_access', {
					cli: 'claude',
					...(id ? { profile: id } : {})
				});
				if (!accesso.ready) continue;
				const chi = await invocaApp('cli_account', {
					cli: 'claude',
					...(id ? { profile: id } : {})
				});
				conti.push({ id, email: chi?.email ?? null, plan: chi?.plan ?? null });
			}
		});

		it('ci sono almeno due account Claude pronti, con indirizzi diversi', () => {
			console.log('account pronti:', JSON.stringify(conti));
			expect(
				conti.length,
				'servono due account Claude collegati (uno aggiunto da «Aggiungi un account»)'
			).toBeGreaterThanOrEqual(2);
			const indirizzi = conti.map((c) => c.email).filter(Boolean);
			expect(new Set(indirizzi).size).toBe(indirizzi.length);
		});

		it('ogni account risponde, e la conversazione resta nella cartella di quell’account', async () => {
			for (const c of conti) {
				const righe = await chiedi(c.id);
				const risultato = righe.map((r) => JSON.parse(r)).find((r) => r.type === 'result');
				expect(!!risultato).toBe(true); // un risultato per ogni account
				if (risultato.is_error) console.log('risultato:', JSON.stringify(risultato));
				expect(risultato.is_error).toBe(false);
				expect(String(risultato.result)).toMatch(/OK/);
				if (c.id) {
					// il segno di chi ha risposto: la sessione è in `projects/` DENTRO la cartella dell'account
					const progetti = join(RADICE, 'claude', c.id, 'projects');
					expect(existsSync(progetti), `${progetti} non c'è`).toBe(true);
					expect(readdirSync(progetti).length).toBeGreaterThan(0);
				} else {
					expect(existsSync(join(homedir(), '.claude', 'projects'))).toBe(true);
				}
			}
		});
	}
);
