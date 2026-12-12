import { test, expect, beforeEach, afterEach } from 'vitest';
import { pilotSource } from '../src/lib/preview/pilot';
import {
	anteprimaPrestata,
	prestaAnteprima,
	runPilotAction
} from '../src/lib/preview/pilot-driver';

/**
 * Il round-trip del traghetto (#249, fetta 1b): `runPilotAction` manda un'azione al pilota e ne
 * raccoglie l'esito. Usiamo un iframe VERO (stessa-origine) con dentro il pilota VERO: così il
 * pilota risponde al suo `parent` — cioè la finestra del test — e la geometria postMessage è quella
 * di produzione. (Nota: vitest gira i test dentro un proprio iframe, quindi far coincidere host e
 * iframe non funzionerebbe: serve un iframe figlio reale.)
 */

let frame: HTMLIFrameElement;

async function apri(dom: string): Promise<void> {
	frame = document.createElement('iframe');
	document.body.appendChild(frame);
	const doc = frame.contentDocument!;
	doc.open();
	doc.write(`<!doctype html><meta charset="utf-8"><title>prova</title><body>${dom}</body>`);
	doc.close();
	// Installa il pilota DENTRO l'iframe: da lì risponde a `window.parent` = finestra del test.
	(frame.contentWindow as unknown as { eval: (s: string) => void }).eval(pilotSource);
}

beforeEach(() => {});
afterEach(() => frame?.remove());

test('«guarda» torna l’albero di accessibilità', async () => {
	await apri(`<h1>Accesso</h1>
    <input id="u" aria-label="Nome utente" /><button id="b">Entra</button>`);
	const esito = await runPilotAction(frame, 'a1', { tipo: 'guarda' });
	expect(esito.ok).toBe(true);
	expect(esito.dati).toMatch(/@e\d+ button "Entra"/);
	expect(esito.dati).toMatch(/@e\d+ textbox "Nome utente"/);
});

test('«scrivi» compila il campo davvero', async () => {
	await apri(`<input id="u" aria-label="Nome utente" />`);
	const albero = (await runPilotAction(frame, 'a2', { tipo: 'guarda' })).dati!;
	const ref = albero.match(/@(e\d+) textbox "Nome utente"/)![1];
	const esito = await runPilotAction(frame, 'a3', { tipo: 'scrivi', ref, testo: 'marta' });
	expect(esito.ok).toBe(true);
	expect((frame.contentDocument!.getElementById('u') as HTMLInputElement).value).toBe('marta');
});

test('un errore del pilota torna come ok:false, non come successo', async () => {
	await apri(`<button>x</button>`);
	// ref inventato → il pilota rifiuta con un messaggio, e il traghetto lo propaga fedele.
	const esito = await runPilotAction(frame, 'a4', { tipo: 'clicca', ref: 'e999' });
	expect(esito.ok).toBe(false);
	expect(esito.errore).toContain('browser_snapshot');
});

test('nessuna anteprima aperta → errore onesto, non un blocco', async () => {
	const esito = await runPilotAction(undefined, 'a5', { tipo: 'guarda' });
	expect(esito.ok).toBe(false);
	expect(esito.errore).toContain('no live preview');
});

// #262 — il traghetto è sempre acceso; il pannello gli presta la finestra. A pannello chiuso la risposta arriva SUBITO
// (prima nessuno ascoltava, e ogni strumento aspettava i 20 secondi del lato Rust).
test('senza anteprima prestata, lo strumento risponde subito che non c’è', async () => {
	expect(anteprimaPrestata()).toBeUndefined();
	const t0 = performance.now();
	const esito = await runPilotAction(anteprimaPrestata(), 'x', { tipo: 'guarda' });
	expect(esito.ok).toBe(false);
	expect(esito.errore).toBe('no live preview is open in Reasonance to act on');
	expect(performance.now() - t0).toBeLessThan(100);
});

test('il pannello presta la finestra e la riprende; chi la riprende tardi non toglie quella di un altro', () => {
	const a = document.createElement('iframe');
	const b = document.createElement('iframe');
	const riprendiA = prestaAnteprima(() => a);
	expect(anteprimaPrestata()).toBe(a);
	const riprendiB = prestaAnteprima(() => b);
	riprendiA();
	expect(anteprimaPrestata()).toBe(b);
	riprendiB();
	expect(anteprimaPrestata()).toBeUndefined();
});
