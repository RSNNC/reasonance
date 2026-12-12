import { browser, expect } from '@wdio/globals';
import { execFileSync } from 'node:child_process';

// #349 — scegliere una cartella sull'app VERA: il selettore del sistema (una finestra GTK) si apre davvero, e annullarlo non
// è un errore (la risposta è «nessuna cartella»). Prima nessuna prova apriva il selettore: i quattro punti dell'app lo
// chiamano (`pick_project_folder`) e, se non si fosse aperto, la persona non l'avrebbe saputo.
// Serve un display virtuale con `xdotool` (come `notifiche-vere.sh`): REASONANCE_E2E_SPECS="selettore-cartella" apps/desktop/e2e-tauri/anteprime-vere.sh
const x = (...args) => execFileSync('xdotool', args, { encoding: 'utf8' });
const finestre = () =>
	new Set(
		(() => {
			try {
				return x('search', '--onlyvisible', '--name', '').split('\n').filter(Boolean);
			} catch {
				return [];
			}
		})()
	);

// `xdotool` vede solo le finestre X11: in una sessione Wayland (WAYLAND_DISPLAY senza GDK_BACKEND=x11) il selettore si apre come
// finestra Wayland e la prova non lo troverebbe mai (rossa anche su main, 07/12/2026). Lì si salta, e il titolo dice perché;
// `anteprime-vere.sh` (lanciato da `senza-account.mjs`) la fa girare su X11.
const xdotoolVede = process.env.GDK_BACKEND === 'x11' || !process.env.WAYLAND_DISPLAY;

(xdotoolVede ? describe : describe.skip)(
	'Reasonance — scegliere una cartella: il selettore del sistema si apre (#349; su Wayland si salta: xdotool vede solo X11)',
	() => {
		it('«Scegli una cartella» apre una finestra del sistema, e annullarla non cambia niente', async () => {
			const prima = finestre();
			await browser.execute(() => {
				window.__selettore = window.__TAURI_INTERNALS__.invoke('pick_project_folder').then(
					(r) => ({ scelta: r }),
					(e) => ({ errore: String(e) })
				);
			});
			let nuova = '';
			await browser.waitUntil(
				async () => {
					nuova = [...finestre()].find((w) => !prima.has(w)) ?? '';
					return nuova !== '';
				},
				{ timeout: 20_000, interval: 250, timeoutMsg: 'il selettore del sistema non si è aperto' }
			);
			const nome = x('getwindowname', nuova).trim();
			console.log(`selettore aperto: «${nome}»`);
			expect(nome.length).toBeGreaterThan(0);
			// la persona annulla: Esc sulla finestra del selettore
			x('windowfocus', '--sync', nuova);
			x('key', '--clearmodifiers', 'Escape');
			const r = await browser.execute(() => window.__selettore);
			expect(r).toEqual({ scelta: null });
		});
	}
);
