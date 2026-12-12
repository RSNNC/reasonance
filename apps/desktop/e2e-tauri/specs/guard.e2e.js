import { $, $$, browser, expect } from '@wdio/globals';
import { azzeraChat, campo, confermaCartella, conClaude } from '../aiuti.js';

// Valida la difesa in profondità `webview_guard::ensure_main` (PR sicurezza): i comandi guardati
// devono FUNZIONARE dalla webview `main`. Esercita il più critico — `agent_start` — inviando un
// messaggio reale a Claude: se la guardia scattasse per errore sulla main, l'invoke fallirebbe con
// "comando non consentito da questa webview" (l'errore in chat) e nessuna risposta arriverebbe.
// ⚠️ Spende messaggi dell'abbonamento Claude di chi la lancia (manda richieste a Claude vero): NON gira di default
// (D21: le prove che spendono messaggi degli account si lanciano solo al passo 6 del porting). Attivazione:
//    REASONANCE_E2E_AGENT=1 pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/guard.e2e.js
const conClaudeVera = process.env.REASONANCE_E2E_AGENT ? describe : describe.skip;

conClaudeVera('Reasonance — guardia webview: i comandi sensibili girano dalla main', () => {
	it('agent_start funziona dalla main: messaggio → risposta, nessun blocco permessi', async () => {
		// Si riparte da zero: la chat nasce pulita, il primo turno è un `agent_start` vero (collaudo Windows
		// #270/#272); una chat rimasta da un altro spec partirebbe in `--resume` di una conversazione non sua.
		await azzeraChat();

		const c = await campo();
		await conClaude();
		await c.setValue('Rispondi con una sola parola tutta maiuscola: PRONTO');
		await (await $('button[aria-label="Invia"]')).click();
		// Il primo invio di una chat nuova chiede il nome della cartella: finché non si conferma, il turno non parte.
		await confermaCartella();

		// Un segno di vita dell'agente (il testo della risposta) entro il timeout; se compare l'errore della guardia
		// si fallisce subito.
		await browser.waitUntil(
			async () => {
				const txt = String(await $('main').getProperty('textContent'));
				if (/non consentito/i.test(txt)) {
					throw new Error('la guardia webview ha BLOCCATO agent_start dalla webview main');
				}
				if ((await $$('#turni .errore-scheda')).length > 0) {
					const err = String(await $('#turni .errore-scheda').getProperty('textContent'));
					throw new Error(`l'agente si è fermato con un errore: ${err}`);
				}
				return (await $$('#turni .turno__risposta .md')).length > 0;
			},
			{
				timeout: 90_000,
				interval: 1000,
				timeoutMsg: 'nessuna risposta dall’agente entro 90s (agent_start non ha risposto)'
			}
		);

		await expect(String(await $('main').getProperty('textContent'))).not.toContain(
			'non consentito'
		);
	});
});
