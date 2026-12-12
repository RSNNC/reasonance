import { test, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { colora, langOf, isMarkdown } from '../src/lib/code/highlight';

/**
 * La cartella del risultato (`interfaccia/risultato/Cartella.svelte`, porting passo 3) — i tre difetti del collaudo
 * 0.0.33, ognuno con la sua misura:
 *  «non è formattato»            → i token escono COLORATI con i tre ruoli del disegno (Shiki, `codeToTokens`);
 *  «non permette lo scorrimento» → una riga lunga SCORRE, non va a capo (a capo = indentazione distrutta);
 *  «di un .md vorrei sceglierne» → markdown: o lo leggi, o ne guardi il sorgente.
 * In più: il file toccato nella conversazione si apre qui, con le righe nuove; l'albero si chiude per leggere largo.
 */
const FILE: Record<string, string> = {};
/** Le immagini finte: i byte di un PNG 2×1 vero. */
const PNG_2x1 = Uint8Array.from(
	atob(
		'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQv8BD/kD/YURmXYAAAAASUVORK5CYII='
	),
	(c) => c.charCodeAt(0)
);
const CHIAMATE: { cmd: string; args: Record<string, unknown> }[] = [];
/** La natura come la direbbe il lato Rust (#376), qui dall'estensione. */
const naturaDi = (rel: string) =>
	/\.(png|jpg|svg)$/.test(rel)
		? 'immagine'
		: /\.(docx|pdf)$/.test(rel)
			? 'altro'
			: /\.(exe|desktop)$/.test(rel)
				? 'programma'
				: 'testo';
// Il finto Tauri è `window.__TAURI_INTERNALS__`, non un `vi.mock` di `@tauri-apps/api/core` e di `transport/cli` (#409): vedi
// `panel-races.test.ts`. `inTauri()` e `invoke()` veri lo leggono.
type Interni = { __TAURI_INTERNALS__?: unknown };
const w = window as unknown as Interni;
const invoke = (cmd: string, args: { rel: string; percorsi?: string[] }) => {
	CHIAMATE.push({ cmd, args });
	if (cmd === 'files_list')
		return Promise.resolve(Object.keys(FILE).map((name) => ({ name, is_dir: false })));
	if (cmd === 'files_read') return Promise.resolve(FILE[args.rel] ?? '');
	if (cmd === 'files_trova')
		return Promise.resolve(
			(args.percorsi ?? []).map((p) => {
				const rel = p.replace(/^\/proj\//, '');
				return rel in FILE
					? { stato: 'dentro', rel, natura: naturaDi(rel) }
					: { stato: p.startsWith('/proj/') || !p.startsWith('/') ? 'assente' : 'fuori' };
			})
		);
	if (cmd === 'files_immagine') return Promise.resolve(PNG_2x1.buffer.slice(0));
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

// L'evidenziatore si carica alla prima richiesta (`code/highlight.ts`, «caricamento pigro»): il nucleo di Shiki, il motore e la
// grammatica di ogni lingua sono moduli che il browser chiede uno per uno a Vite. Nelle prove lo stesso: il primo `colora()` di
// una pagina ci metteva da 0,8 a 4,6 s e la lingua dopo da 0,7 a 2,9 s (misurato in un pacchetto di 23 file di prova), contro
// i 5 s di `shiki()` qui sotto, che cadeva («expected null not to be null», 3 giri interi su 5). Si caricano prima delle
// prove, fuori dai loro tempi: poi `shiki()` aspetta solo che il componente disegni.
beforeAll(async () => {
	await colora('<p></p>\n', 'html');
	await colora('const a = 1;', 'typescript');
}, 30_000);

const shiki = () =>
	vi.waitFor(() => expect(document.querySelector('.sorgente [class^="cod-"]')).not.toBeNull(), {
		timeout: 5000
	});

test('la lingua si deduce dal nome del file (e uno sconosciuto non è un errore)', () => {
	expect(langOf('index.html')).toBe('html');
	expect(langOf('App.tsx')).toBe('tsx');
	expect(langOf('main.rs')).toBe('rust');
	expect(langOf('README.md')).toBe('markdown');
	expect(isMarkdown('README.md')).toBe(true);
	expect(isMarkdown('index.html')).toBe(false);
	expect(langOf('archivio.tar.gz')).toBeUndefined(); // → testo nudo, senza drammi
});

test('un HTML esce COLORATO: i tag non sono testo grigio', async () => {
	FILE['index.html'] = '<h1 class="titolo">Ciao</h1>\n<p>mondo</p>\n';
	const screen = await render(PalcoCodice, { base: '/proj' });
	await screen.getByRole('treeitem', { name: 'index.html' }).click();
	await shiki();
	// i colori ci sono davvero: i tag nell'accento, il testo fra virgolette nell'esito (i tre ruoli del disegno)
	const k = [...document.querySelectorAll('.sorgente .cod-k')].map((e) => e.textContent);
	expect(k.join(' ')).toContain('h1');
	expect(document.querySelector('.sorgente .cod-s')!.textContent).toContain('titolo');
	expect(getComputedStyle(document.querySelector('.cod-k')!).color).not.toBe(
		getComputedStyle(document.querySelector('.sorgente')!).color
	);
	// i numeri di riga non si leggono né si copiano: aria-hidden e user-select del foglio
	const n = document.querySelector('.sorgente__n')!;
	expect(n.getAttribute('aria-hidden')).toBe('true');
	expect(getComputedStyle(n).userSelect).toBe('none');
});

test('una riga lunghissima SCORRE, non va a capo (l’indentazione è struttura)', async () => {
	FILE['app.ts'] = `const x = [${Array.from({ length: 300 }, (_, i) => i).join(', ')}];`;
	const screen = await render(PalcoCodice, { base: '/proj' });
	await screen.getByRole('treeitem', { name: 'app.ts' }).click();
	await shiki();
	const box = document.querySelector('.lettore__corpo') as HTMLElement;
	expect(box.scrollWidth).toBeGreaterThan(box.clientWidth);
	expect(getComputedStyle(box).overflowX).toBe('auto');
});

test('un README si apre LETTO, con il link raggiungibile; il sorgente è a un tocco', async () => {
	FILE['README.md'] = '# Titolo\n\nUn [link](https://esempio.it) e del testo.\n';
	const screen = await render(PalcoCodice, { base: '/proj' });
	await screen.getByRole('treeitem', { name: 'README.md' }).click();
	await vi.waitFor(() =>
		expect(document.querySelector('.lettore__corpo--carta .prosa h1')?.textContent).toBe('Titolo')
	);
	// qui il markdown è il contenuto vero: il link si raggiunge da tastiera (in chat no: lì è uno strato aria-hidden)
	expect(
		(document.querySelector('.prosa a') as HTMLAnchorElement).getAttribute('tabindex')
	).toBeNull();

	await screen.getByRole('radio', { name: "Com'è scritto" }).click();
	await shiki();
	expect(document.querySelector('.prosa')).toBeNull();
	expect(document.querySelector('.sorgente')!.textContent).toContain('# Titolo');
});

test('il file toccato nella conversazione si apre qui, con le righe nuove di questa chat', async () => {
	FILE['stile.css'] = '.eroe { display: grid; }\n';
	ui.messaggi = [
		{
			id: 'r',
			role: 'assistant',
			blocks: [
				{
					kind: 'tool_use',
					id: 'w',
					toolName: 'Write',
					input: { file_path: '/proj/stile.css', content: 'a\nb\nc' }
				}
			]
		}
	];
	const screen = await render(PalcoCodice, { base: '/proj' });
	await expect.element(screen.getByRole('treeitem', { name: /stile\.css/ })).toBeVisible();
	ui.fileScelto = { percorso: '/proj/stile.css' };
	await expect.element(screen.getByText('Righe nuove: +3')).toBeVisible();
	await expect
		.element(screen.getByRole('treeitem', { name: /stile\.css/ }))
		.toHaveAttribute('aria-current', 'true');
	expect(ui.fileScelto, 'la richiesta si consuma').toBeNull();
});

test('l’albero si chiude per leggere largo, e torna', async () => {
	FILE['a.txt'] = 'ciao';
	const screen = await render(PalcoCodice, { base: '/proj' });
	await expect.element(screen.getByRole('tree', { name: 'I file di proj' })).toBeVisible();
	await screen.getByRole('button', { name: "Nascondi l'albero dei file" }).click();
	await vi.waitFor(() =>
		expect(getComputedStyle(document.querySelector('nav.albero')!).display).toBe('none')
	);
	await screen.getByRole('button', { name: "Mostra l'albero dei file" }).click();
	await expect
		.element(screen.getByRole('navigation', { name: 'I file del progetto' }))
		.toBeVisible();
});

test('senza cartella lo dice, e offre di guardarne un’altra', async () => {
	const onPickFolder = vi.fn();
	const screen = await render(PalcoCodice, { base: undefined, onPickFolder });
	await expect.element(screen.getByText(/non ha ancora una cartella/)).toBeVisible();
	await screen.getByRole('button', { name: "Guarda un'altra cartella…" }).click();
	expect(onPickFolder).toHaveBeenCalled();
});

// ---------- #376: ciò che si apre nel Codice dipende da che cosa è il file ----------

test("un'immagine si guarda: adattata, con le misure vere, e a grandezza vera a un tocco", async () => {
	FILE['grafico.png'] = '';
	const screen = await render(PalcoCodice, { base: '/proj' });
	await screen.getByRole('treeitem', { name: 'grafico.png' }).click();
	const img = screen.getByRole('img', { name: 'grafico.png' });
	await expect.element(img).toBeVisible();
	expect((img.element() as HTMLImageElement).src).toMatch(/^blob:/);
	await expect.element(screen.getByText('2 × 1')).toBeVisible();
	expect(
		CHIAMATE.some((c) => c.cmd === 'files_read'),
		"un'immagine non si legge come testo"
	).toBe(false);
	await screen.getByRole('radio', { name: 'Grandezza vera' }).click();
	expect(document.querySelector('.lettore__corpo--vera')).not.toBeNull();
	await expect
		.element(screen.getByRole('button', { name: 'Apri con il programma del computer' }))
		.toBeVisible();
});

test('un documento si apre col programma del computer, a un tocco', async () => {
	FILE['relazione.docx'] = '';
	const screen = await render(PalcoCodice, { base: '/proj' });
	await screen.getByRole('treeitem', { name: 'relazione.docx' }).click();
	await expect.element(screen.getByText(/si apre con il programma del computer/)).toBeVisible();
	await screen.getByRole('button', { name: 'Apri con il programma del computer' }).click();
	await vi.waitFor(() =>
		expect(CHIAMATE.find((c) => c.cmd === 'files_apri_fuori')?.args).toMatchObject({
			base: '/proj',
			rel: 'relazione.docx'
		})
	);
	expect(CHIAMATE.some((c) => c.cmd === 'files_read')).toBe(false);
});

test('un programma non parte: si mostra nella cartella', async () => {
	FILE['setup.exe'] = '';
	const screen = await render(PalcoCodice, { base: '/proj' });
	await screen.getByRole('treeitem', { name: 'setup.exe' }).click();
	await expect
		.element(screen.getByText(/è un programma: Reasonance non lo fa partire/))
		.toBeVisible();
	await expect
		.element(screen.getByRole('button', { name: 'Apri con il programma del computer' }))
		.not.toBeInTheDocument();
	await screen.getByRole('button', { name: 'Mostra nella cartella' }).click();
	await vi.waitFor(() =>
		expect(CHIAMATE.some((c) => c.cmd === 'files_mostra_nella_cartella')).toBe(true)
	);
	expect(CHIAMATE.some((c) => c.cmd === 'files_apri_fuori')).toBe(false);
});

test('il file citato con la riga si apre lì: la riga segnata, al centro, e detta in testa', async () => {
	FILE['app.ts'] = Array.from({ length: 120 }, (_, i) => `const riga${i + 1} = ${i + 1};`).join(
		'\n'
	);
	const screen = await render(PalcoCodice, { base: '/proj' });
	ui.fileScelto = { percorso: '/proj/app.ts', riga: 80 };
	await shiki();
	await vi.waitFor(() => expect(document.querySelector('.sorgente__riga--citata')).not.toBeNull());
	const citata = document.querySelector('.sorgente__riga--citata')!;
	expect(citata.textContent).toContain('riga80');
	await expect.element(screen.getByText('riga 80')).toBeVisible();
	await vi.waitFor(() => {
		const b = document.querySelector('.lettore__corpo')!.getBoundingClientRect();
		const c = document.querySelector('.sorgente__riga--citata')!.getBoundingClientRect();
		expect(c.top).toBeGreaterThan(b.top);
	});
	const box = document.querySelector('.lettore__corpo')!.getBoundingClientRect();
	const r = citata.getBoundingClientRect();
	expect(r.top).toBeGreaterThan(box.top);
	expect(r.bottom).toBeLessThan(box.bottom);
});

test('un link relativo nel README apre il file della sua cartella', async () => {
	FILE['docs/LEGGIMI.md'] = 'Vedi [la guida](guida.md).\n';
	FILE['docs/guida.md'] = '# Guida\n';
	await render(PalcoCodice, { base: '/proj' });
	ui.fileScelto = { percorso: '/proj/docs/LEGGIMI.md' };
	await vi.waitFor(() => expect(document.querySelector('.prosa a')).not.toBeNull());
	(document.querySelector('.prosa a') as HTMLAnchorElement).click();
	await vi.waitFor(() => expect(document.querySelector('.prosa h1')?.textContent).toBe('Guida'));
	// la testata mostra il nome in due pezzi (c P10, `.lettore__nome-inizio` e `-fine`, per il disegno) e lo dice intero, una volta, al
	// lettore di schermo (`.solo-lettore`): il percorso che si vede e quello che si sente sono lo stesso
	const percorso = document.querySelector('.lettore__percorso')!;
	const visto = [...percorso.querySelectorAll('.lettore__dove, .lettore__cartelle, [aria-hidden]')]
		.map((x) => x.textContent)
		.join('');
	expect(visto).toBe('proj/docs/guida.md');
	expect(percorso.querySelector('.solo-lettore')!.textContent).toBe('guida.md');
});
