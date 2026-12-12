import { $, browser, expect } from '@wdio/globals';
import { impostazioni } from '../aiuti.js';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

// I suoni di stato sull'app VERA: WebKitGTK suona attraverso GStreamer, e il 31/10/2026 su
// EndeavourOS l'app diceva «il sistema ha rifiutato di avviare l'audio (InvalidStateError: Failed
// to start the audio device)» perché mancava `gst-plugins-good`. Il test vale in due giri:
// - normale: i plugin ci sono → acceso «Suoni di stato», nessun avviso;
// - coi plugin «good» nascosti all'app, come quel computer. Su Debian/Ubuntu:
//     D=/tmp/gst-senza-good; mkdir -p $D
//     for f in /usr/lib/x86_64-linux-gnu/gstreamer-1.0/*.so; do
//       dpkg -S "$f" | grep -q plugins-good || ln -s "$f" $D/; done
//     GST_PLUGIN_SYSTEM_PATH_1_0=$D GST_REGISTRY_1_0=$D.bin \
//       pnpm -C apps/desktop test:tauri --spec e2e-tauri/specs/suoni.e2e.js
//   → l'avviso nomina il pacchetto e dà il comando, invece della frase del motore.
const SCREENSHOT_DIR = resolve(import.meta.dirname, '../../../../screenshot-app-test/suoni');
const cartelle = (process.env.GST_PLUGIN_SYSTEM_PATH_1_0 ?? '').split(':').filter(Boolean);
const senzaGood =
	cartelle.length > 0 && !cartelle.some((c) => existsSync(join(c, 'libgstautodetect.so')));

/** Il testo dell'avviso dei suoni, o '' se non c'è (getText() su WebKitWebDriver può tornare ''). */
const avviso = () =>
	browser.execute(
		() => document.querySelector('.imp-riga__dopo--errore')?.textContent?.trim() ?? ''
	);

describe('Suoni quando l’AI finisce o si ferma — app vera', () => {
	before(() => mkdirSync(SCREENSHOT_DIR, { recursive: true }));

	it(
		senzaGood
			? 'senza gst-plugins-good: l’avviso nomina il pacchetto e dà il comando'
			: 'coi plugin di GStreamer: acceso, nessun avviso',
		async () => {
			// Impostazioni › Voce e lettura: l'interruttore «Suoni quando l'AI finisce o si ferma».
			await impostazioni('Voce e lettura');

			// Un clic VERO (WebDriver): il motore fa partire l'audio solo dentro un gesto dell'utente.
			// Se la preferenza è rimasta accesa da un giro precedente, prima la si spegne.
			const interruttore = $('dialog.impostazioni [role="switch"][aria-labelledby="suoni-titolo"]');
			if ((await interruttore.getAttribute('aria-checked')) === 'true') await interruttore.click();
			await interruttore.click();
			await expect(interruttore).toHaveAttribute('aria-checked', 'true');

			if (!senzaGood) {
				// Il motore risponde in un attimo; si lascia il tempo a un avviso di comparire.
				await browser.pause(1500);
				expect(await avviso()).toBe('');
				return;
			}

			let testo = '';
			await browser.waitUntil(async () => (testo = await avviso()) !== '', {
				timeout: 10_000,
				timeoutMsg: 'coi plugin nascosti nessun avviso: i suoni sembrerebbero accesi e muti'
			});
			console.log(`[suoni] avviso: «${testo}»`);
			expect(testo).toContain('GStreamer');
			expect(testo).toMatch(
				/gst-plugins-good|gstreamer1(\.0)?-plugins-good|gstreamer-plugins-good/
			);
			expect(testo).not.toContain('InvalidStateError');
			const comando = await browser.execute(
				() => document.querySelector('.imp-riga__dopo--errore code')?.textContent ?? ''
			);
			expect(comando).toMatch(/^sudo (pacman|apt|dnf|zypper) /);
			// La pagina delle Impostazioni scorre dentro un suo contenitore: lo si porta all'avviso.
			await browser.execute(() => {
				const guaio = document.querySelector('.imp-riga__dopo--errore');
				let c = guaio?.parentElement;
				while (c && c.scrollHeight <= c.clientHeight) c = c.parentElement;
				if (guaio && c) c.scrollTop += guaio.getBoundingClientRect().top - c.clientHeight / 2;
			});
			await browser.pause(300);
			await browser.saveScreenshot(resolve(SCREENSHOT_DIR, 'avviso-senza-good.png'));
		}
	);
});
