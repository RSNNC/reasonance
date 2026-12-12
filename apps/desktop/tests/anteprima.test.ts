import { test, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import {
	byteDelDocumento,
	motivo,
	programmaDi,
	tabelle,
	tipoAnteprima
} from '../src/lib/file/anteprima';
import AnteprimaDocumento from '../src/lib/interfaccia/risultato/AnteprimaDocumento.svelte';

/**
 * Le anteprime dei documenti (#388), la parte che non ha bisogno di un file vero: che file ne ha una e che programma li
 * apre (le parole del percorso), che comandi si chiamano, e il componente con le tabelle che manda il lato Rust: la
 * didascalia, la nota sui limiti, le schede, le colonne che mancano, il rifiuto, l'attesa e il file cambiato mentre si carica.
 * I PDF veri li prova `anteprime-pdf.test.ts`; il lato Rust `cargo test anteprime`.
 */

type Chiamata = { cmd: string; args: Record<string, unknown> | undefined };
const w = window as unknown as { __TAURI_INTERNALS__?: unknown; [k: string]: unknown };
let chiamate: Chiamata[] = [];
let risposte: Record<string, (args: Record<string, unknown>) => Promise<unknown>> = {};

beforeEach(() => {
	chiamate = [];
	risposte = {};
	w.__TAURI_INTERNALS__ = {
		transformCallback: () => 1,
		unregisterCallback: () => {},
		invoke: (cmd: string, args?: Record<string, unknown>) => {
			chiamate.push({ cmd, args });
			return (risposte[cmd] ?? (() => Promise.resolve(null)))(args ?? {});
		}
	};
});

const foglio = (
	righe: string[][],
	extra: Partial<{ nome: string; righeTotali: number; colonneTotali: number }> = {}
) => ({
	nome: extra.nome ?? '',
	righe,
	righeTotali: extra.righeTotali ?? righe.length,
	colonneTotali: extra.colonneTotali ?? Math.max(0, ...righe.map((r) => r.length))
});

test('che file ha un’anteprima, e che programma lo apre', () => {
	for (const f of ['spese.csv', 'Spese.CSV', 'dati.tsv', 'a/b/c/relazione.pdf'])
		expect(tipoAnteprima(f), f).not.toBeNull();
	expect(tipoAnteprima('spese.csv')).toBe('foglio');
	expect(tipoAnteprima('relazione.pdf')).toBe('pdf');
	for (const f of [
		'appunti.md',
		'foto.png',
		'senza-estensione',
		'archivio.zip',
		'.csv.bak',
		'x.pdf.exe'
	])
		expect(tipoAnteprima(f), f).toBeNull();
	// le parole di `#curriculum-docx` e `#spese-foglio`
	expect(programmaDi('spese.csv')).toBe('il foglio di calcolo');
	expect(programmaDi('relazione.pdf')).toBe('il lettore di PDF');
	expect(programmaDi('VID_2026.mp4')).toBe('il lettore video');
	expect(programmaDi('archivio.zip')).toBeNull();
});

test('i comandi: il foglio e i byte, con la cartella e il percorso', async () => {
	risposte['anteprima_foglio'] = () =>
		Promise.resolve({ fogli: [], fogliTotali: 0, formuleSenzaRisultato: 0 });
	risposte['anteprima_pdf'] = () => Promise.resolve(new ArrayBuffer(4));
	await tabelle('/p', 'spese.csv');
	await byteDelDocumento('/p', 'sub/a.pdf');
	expect(chiamate).toEqual([
		{ cmd: 'anteprima_foglio', args: { base: '/p', rel: 'spese.csv' } },
		{ cmd: 'anteprima_pdf', args: { base: '/p', rel: 'sub/a.pdf' } }
	]);
	expect(motivo('è troppo grande')).toBe('è troppo grande');
	expect(motivo(new Error('Error: così'))).toBe('così');
});

test('la tabella: la prima riga è l’intestazione, le righe corte si completano', async () => {
	risposte['anteprima_foglio'] = () =>
		Promise.resolve({
			fogli: [
				foglio([
					['mese', 'casa', ''],
					['gennaio', '720'],
					['febbraio', '720', 'x']
				])
			],
			fogliTotali: 1,
			formuleSenzaRisultato: 0
		});
	const s = await render(AnteprimaDocumento, { base: '/p', rel: 'spese.csv' });
	await expect.element(s.getByRole('columnheader', { name: 'mese' })).toBeVisible();
	await expect.element(s.getByRole('columnheader', { name: 'colonna 3' })).toBeInTheDocument();
	expect(s.container.querySelectorAll('tbody tr')).toHaveLength(2);
	for (const riga of s.container.querySelectorAll('tbody tr'))
		expect(riga.querySelectorAll('td')).toHaveLength(3);
	expect(s.container.querySelector('.nota')).toBeNull(); // dentro i limiti, nessuna nota
	await expect
		.element(
			s.getByText(
				'Anteprima da guardare: si guarda soltanto, per lavorarci si apre con il programma del computer'
			)
		)
		.toBeVisible();
});

test('la nota dei limiti: righe, colonne, schede e formule senza risultato', async () => {
	risposte['anteprima_foglio'] = () =>
		Promise.resolve({
			fogli: [
				foglio(
					[
						['a', 'b'],
						['1', '2']
					],
					{ righeTotali: 1234567, colonneTotali: 99 }
				)
			],
			fogliTotali: 40,
			formuleSenzaRisultato: 3
		});
	const s = await render(AnteprimaDocumento, { base: '/p', rel: 'grande.csv' });
	await expect.element(s.getByRole('columnheader', { name: 'a' })).toBeVisible();
	expect(s.container.querySelector('.nota')?.textContent).toBe(
		'Mostro le prime 2 righe di 1.234.567. Mostro le prime 2 colonne di 99. Mostro le prime 1 schede di 40. ' +
			'3 celle hanno una formula senza risultato salvato: si calcolano nel programma del computer. Il resto lo vedi nel programma del computer.'
	);
});

test('un foglio con più schede: i segmenti cambiano la tabella', async () => {
	risposte['anteprima_foglio'] = () =>
		Promise.resolve({
			fogli: [
				foglio([['uno'], ['1']], { nome: 'Gennaio' }),
				foglio([['due'], ['2']], { nome: 'Febbraio' })
			],
			fogliTotali: 2,
			formuleSenzaRisultato: 0
		});
	const s = await render(AnteprimaDocumento, { base: '/p', rel: 'mesi.csv' });
	await expect.element(s.getByRole('columnheader', { name: 'uno' })).toBeVisible();
	await expect
		.element(s.getByRole('region', { name: 'Anteprima di mesi.csv, scheda Gennaio' }))
		.toBeVisible();
	await s.getByRole('radio', { name: 'Febbraio' }).click();
	await expect.element(s.getByRole('columnheader', { name: 'due' })).toBeVisible();
	await expect
		.element(s.getByRole('region', { name: 'Anteprima di mesi.csv, scheda Febbraio' }))
		.toBeVisible();
});

test('un rifiuto: la frase del lato Rust, e niente tabella', async () => {
	risposte['anteprima_foglio'] = () =>
		Promise.reject('è troppo grande per l’anteprima (40 MB, al massimo 32 MB)');
	const s = await render(AnteprimaDocumento, { base: '/p', rel: 'enorme.csv' });
	await expect
		.element(s.getByRole('status'))
		.toHaveTextContent(
			"Non riesco a mostrare l'anteprima: è troppo grande per l’anteprima (40 MB, al massimo 32 MB). Per guardarlo, aprilo con il programma del computer."
		);
	expect(s.container.querySelector('table')).toBeNull();
});

test('l’attesa, e un file cambiato mentre si carica non lascia il vecchio', async () => {
	let scioglieIlPrimo: (v: unknown) => void = () => {};
	risposte['anteprima_foglio'] = (a) =>
		a['rel'] === 'lento.csv'
			? new Promise((ok) => (scioglieIlPrimo = ok))
			: Promise.resolve({
					fogli: [foglio([['veloce'], ['x']])],
					fogliTotali: 1,
					formuleSenzaRisultato: 0
				});
	const s = await render(AnteprimaDocumento, { base: '/p', rel: 'lento.csv' });
	await expect.element(s.getByText("Preparo l'anteprima…")).toBeVisible();
	expect(s.container.querySelector('[aria-busy="true"]')).not.toBeNull();
	await s.rerender({ base: '/p', rel: 'veloce.csv' });
	await expect.element(s.getByRole('columnheader', { name: 'veloce' })).toBeVisible();
	scioglieIlPrimo({
		fogli: [foglio([['lento'], ['y']])],
		fogliTotali: 1,
		formuleSenzaRisultato: 0
	});
	await new Promise((r) => setTimeout(r, 100));
	expect(s.container.querySelector('th')?.textContent).toBe('veloce');
});

test('un file senza anteprima non disegna niente e non chiama niente', async () => {
	const s = await render(AnteprimaDocumento, { base: '/p', rel: 'archivio.zip' });
	await new Promise((r) => setTimeout(r, 50));
	expect(s.container.querySelector('figure, .fuori')).toBeNull();
	expect(chiamate).toEqual([]);
});
