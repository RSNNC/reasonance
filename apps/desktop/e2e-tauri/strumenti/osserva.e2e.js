import { browser } from '@wdio/globals';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// Osservare l'app VERA mentre la usa una persona (non è una prova: si lancia solo per nome). Apre Reasonance sullo
// schermo e, finché la persona la usa, scrive in un registro ogni cambio di schermata (la finestra aperta, i titoli,
// gli annunci, l'inizio dell'ultima risposta), con una foto. Usato il 05/11/2026 per la prova vera di Antigravity
// (#359), insieme a una sorveglianza dei processi della CLI.
//
//   OSSERVA_DIR=/tmp/claude-1000/osserva REASONANCE_E2E_HOME=<casa di prova> pnpm -C apps/desktop test:tauri \
//     --spec e2e-tauri/strumenti/osserva.e2e.js
// Si ferma creando il file `$OSSERVA_DIR/fine` (o dopo 60 minuti).
//
// ⚠️ Che cosa NON fa, imparato il 05/11/2026:
// - sotto WebDriver la finestra del sistema per scegliere i file NON si apre (WebKit pilotato aspetta che i file li
//   passi il pilota): la graffetta sembra rotta. Per provare gli allegati, l'app va aperta normale, senza osservatore;
// - i comandi verso il lato Rust non si vedono da fuori: nell'app vera l'oggetto interno di Tauri non si lascia
//   avvolgere. Si osservano i processi delle CLI a parte;
// - una foto al secondo (il contatore del tempo cambia di continuo) ha incastrato WebKitWebDriver dopo ~10 minuti: i
//   numeri del tempo si tolgono dal riassunto, così la foto si fa solo quando cambia davvero qualcosa.

const DIR = process.env.OSSERVA_DIR ?? '/tmp/osserva';
const FOTO = resolve(DIR, 'foto');
const REGISTRO = resolve(DIR, 'app.log');

const ora = () => new Date().toTimeString().slice(0, 8);
const scrivi = (riga) => appendFileSync(REGISTRO, `${riga}\n`);

/** Che cosa si vede: la finestra aperta, i titoli, gli annunci, l'inizio dell'ultima risposta (senza i tempi). */
function schermata() {
	const t = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
	const senzaTempi = (s) =>
		s.replace(/\d+(?:[,.]\d+)?\s*(?:min|s)\b/g, '·').replace(/\d{1,2}:\d{2}/g, '·');
	const finestra = document.querySelector('dialog[open]');
	const titoli = [...document.querySelectorAll('h1, h2')]
		.filter((h) => h.getClientRects().length > 0)
		.map(t)
		.slice(0, 4);
	const annunci = [...document.querySelectorAll('[role=status], [role=alert]')]
		.map(t)
		.filter(Boolean)
		.slice(0, 4);
	const ultima = senzaTempi(t([...document.querySelectorAll('.msg-agente')].at(-1))).slice(0, 200);
	return JSON.stringify({
		finestra: finestra ? t(finestra.querySelector('h2')) : '',
		titoli,
		annunci: annunci.map(senzaTempi),
		ultima
	});
}

describe('Osserva l’app vera', () => {
	it('registra ciò che si vede finché la persona non ha finito', async function () {
		this.timeout(0);
		mkdirSync(FOTO, { recursive: true });
		scrivi(`${ora()} app aperta`);
		let prima = '';
		let n = 0;
		const fine = Date.now() + 60 * 60_000;
		while (!existsSync(resolve(DIR, 'fine')) && Date.now() < fine) {
			const adesso = await browser.execute(schermata);
			if (adesso !== prima) {
				prima = adesso;
				n += 1;
				const nome = `${String(n).padStart(3, '0')}.png`;
				await browser.saveScreenshot(resolve(FOTO, nome)).catch(() => {});
				scrivi(`${ora()} SCHERMATA ${nome} ${adesso}`);
			}
			await browser.pause(1000);
		}
		scrivi(`${ora()} fine dell'osservazione`);
	});
});
