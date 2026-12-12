import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { colora, COLORA_MAX } from '../src/lib/code/highlight';
import { originePunto, TESTO_MAX } from '../src/lib/file/comEra.svelte';

/**
 * Un file di codice lungo si apre (#199). Prima il lato Rust rifiutava ogni file sopra i 256 KB («file troppo grande»), e il
 * Codice non si apre mai col programma del computer: un `package-lock.json` non si leggeva in nessun modo. Disegnato tutto
 * insieme, però, un file di qualche megabyte ferma la finestra (misurato qui: 75.000 righe, 44 secondi). Il lettore lo
 * disegna a blocchi di righe man mano che si scorre, e oltre i 256 KB non lo colora (il colore è per i file che lo reggono).
 */
const FILE: Record<string, string> = {};
const CHIAMATE: { cmd: string; args: Record<string, unknown> }[] = [];
// Il finto Tauri è `window.__TAURI_INTERNALS__`, non un `vi.mock` di moduli (#409): vedi `panel-races.test.ts`.
type Interni = { __TAURI_INTERNALS__?: unknown };
const w = window as unknown as Interni;
const invoke = (
	cmd: string,
	args: { rel: string; percorso?: string; percorsi?: string[] }
): Promise<unknown> => {
	CHIAMATE.push({ cmd, args });
	if (cmd === 'files_list')
		return Promise.resolve(Object.keys(FILE).map((name) => ({ name, is_dir: false })));
	if (cmd === 'files_read') return Promise.resolve(FILE[args.rel] ?? '');
	if (cmd === 'files_trova')
		return Promise.resolve(
			(args.percorsi ?? []).map((p) => {
				const rel = p.replace(/^\/proj\//, '');
				return rel in FILE ? { stato: 'dentro', rel, natura: 'testo' } : { stato: 'assente' };
			})
		);
	if (cmd === 'ripristino_leggi')
		return Promise.resolve(new TextEncoder().encode(FILE[args.percorso ?? ''] ?? '').buffer);
	return Promise.resolve(undefined);
};

import PalcoCodice from '../src/lib/interfaccia/risultato/Cartella.svelte';
import { ui } from '../src/lib/lavoro/stato.svelte';

beforeEach(async () => {
	w.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke };
	await page.viewport(1100, 700);
	for (const k of Object.keys(FILE)) delete FILE[k];
	CHIAMATE.length = 0;
	ui.messaggi = [];
	ui.fileScelto = null;
});

afterEach(() => {
	delete w.__TAURI_INTERNALS__;
});

const riga = (i: number) =>
	`  "voce-${i}": { "versione": "1.${i}.0", "integrity": "sha512-abcdefghijklmnop" },`;
/** Un `package-lock.json` finto di `n` righe (circa 80 byte l'una). */
const lungo = (n: number) => Array.from({ length: n }, (_, i) => riga(i + 1)).join('\n');
const righeNelDom = () => document.querySelectorAll('.sorgente__riga').length;

test('#199 il limite di lettura è lo stesso di Rust: 8 MiB, e il colore si ferma a 256 KiB', () => {
	expect(TESTO_MAX).toBe(8 * 1024 * 1024);
	expect(COLORA_MAX).toBe(262_144);
});

test('#199 oltre 256 KB il file non si colora (testo nudo), sotto sì', async () => {
	expect(await colora(lungo(100), 'json')).not.toBeNull();
	const grande = lungo(5000);
	expect(grande.length).toBeGreaterThan(COLORA_MAX);
	expect(await colora(grande, 'json')).toBeNull();
});

test('#199 un file di 20.000 righe si apre subito: poche righe nel DOM, il resto arriva scorrendo, fino all’ultima', async () => {
	const n = 20_000;
	FILE['package-lock.json'] = lungo(n);
	expect(FILE['package-lock.json'].length).toBeGreaterThan(COLORA_MAX);
	const screen = await render(PalcoCodice, { base: '/proj' });
	const voce = screen.getByRole('treeitem', { name: 'package-lock.json' });
	await expect.element(voce).toBeVisible();
	// Il tempo si misura dal clic alle righe, e il clic è del DOM: `.click()` del locator è un comando di vitest (browser,
	// server, Playwright, browser), e nei giri interi, con tanti file insieme, ci mette da 2 a 9 s da solo (#409): la
	// prova misurava lui («expected 3835.5 to be less than 3000») e non il disegno del file, che è ciò che deve restare
	// sotto i 3 s e che con 20.000 righe disegnate tutte insieme andrebbe oltre i 40.
	const t0 = performance.now();
	(voce.element() as HTMLElement).click();
	await vi.waitFor(() => expect(righeNelDom()).toBeGreaterThan(0), { timeout: 5000 });
	const primaVolta = performance.now() - t0;
	// non tutte insieme: è questo che teneva ferma la finestra
	expect(righeNelDom()).toBeLessThan(5000);
	expect(primaVolta, 'il file si vede subito').toBeLessThan(3000);
	expect(
		document.querySelector('.sorgente [class^="cod-"]'),
		'oltre 256 KB niente colori'
	).toBeNull();
	expect(document.querySelector('[data-riga="1"]')!.textContent).toContain('voce-1"');

	// si scorre: il lettore aggiunge righe finché il file è tutto qui, e l'ultima riga è quella vera
	const corpo = document.querySelector('.lettore__corpo') as HTMLElement;
	for (let giro = 0; giro < 40 && righeNelDom() < n; giro++) {
		corpo.scrollTop = corpo.scrollHeight;
		corpo.dispatchEvent(new Event('scroll'));
		await new Promise((r) => setTimeout(r, 30));
	}
	expect(righeNelDom()).toBe(n);
	expect(document.querySelector(`[data-riga="${n}"]`)!.textContent).toContain(`voce-${n}"`);
});

test('#199 un lettore nascosto (altezza zero) non disegna tutto il file: i blocchi arrivano solo scorrendo', async () => {
	const n = 20_000;
	FILE['nascosto.json'] = lungo(n);
	ui.fileScelto = { percorso: '/proj/nascosto.json' };
	const nascosto = document.createElement('div');
	nascosto.style.display = 'none';
	document.body.append(nascosto);
	try {
		await render(PalcoCodice, { base: '/proj' }, { baseElement: nascosto });
		await vi.waitFor(
			() => expect(nascosto.querySelectorAll('.sorgente__riga').length).toBeGreaterThan(0),
			{
				timeout: 5000
			}
		);
		await new Promise((r) => setTimeout(r, 300));
		expect(nascosto.querySelectorAll('.sorgente__riga').length).toBeLessThan(5000);
	} finally {
		nascosto.remove();
	}
});

test('#199 «Copia il file» copia tutto il file, non solo le righe già disegnate', async () => {
	const n = 12_000;
	FILE['dati.json'] = lungo(n);
	const scritti: string[] = [];
	const clip = {
		writeText: async (t: string) => {
			scritti.push(t);
		}
	};
	vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(clip as unknown as Clipboard);
	try {
		const screen = await render(PalcoCodice, { base: '/proj' });
		await screen.getByRole('treeitem', { name: 'dati.json' }).click();
		await vi.waitFor(() => expect(righeNelDom()).toBeGreaterThan(0), { timeout: 5000 });
		expect(righeNelDom()).toBeLessThan(n);
		await screen.getByRole('button', { name: /Copia il contenuto del file/ }).click();
		await vi.waitFor(() => expect(scritti.length).toBe(1));
		expect(scritti[0]).toBe(FILE['dati.json']);
	} finally {
		vi.restoreAllMocks();
	}
});

test('#199 la riga citata dalla risposta, lontana dall’inizio, si apre al centro', async () => {
	const n = 15_000;
	FILE['elenco.json'] = lungo(n);
	ui.fileScelto = { percorso: '/proj/elenco.json', riga: 12_000 };
	await render(PalcoCodice, { base: '/proj' });
	await vi.waitFor(() => expect(document.querySelector('[data-riga="12000"]')).not.toBeNull(), {
		timeout: 5000
	});
	const corpo = document.querySelector('.lettore__corpo') as HTMLElement;
	await vi.waitFor(() => expect(corpo.scrollTop).toBeGreaterThan(0));
	const r = document.querySelector('[data-riga="12000"]') as HTMLElement;
	const rc = r.getBoundingClientRect();
	const bc = corpo.getBoundingClientRect();
	expect(rc.top).toBeGreaterThanOrEqual(bc.top);
	expect(rc.bottom).toBeLessThanOrEqual(bc.bottom);
	expect(righeNelDom()).toBeLessThan(n);
});

test('#199 un file di allora (l’archivio dei punti) lungo si legge come uno di adesso; oltre il limite, una frase', async () => {
	FILE['a.json'] = lungo(5000); // ~ 400 KB, sopra i vecchi 256 KB
	const origine = originePunto('/proj', 'p1');
	expect((await origine.testo('a.json')).length).toBe(FILE['a.json'].length);
	FILE['enorme.json'] = 'x'.repeat(TESTO_MAX + 1);
	await expect(origine.testo('enorme.json')).rejects.toBe(
		"file troppo grande per l'anteprima (9 MB)"
	);
});
