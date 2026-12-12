import { test, expect, beforeEach, vi } from 'vitest';

/**
 * «Collega» e un altro accesso alla stessa AI (09/12/2026, #405). Il login di Codex ascolta su una porta fissa del computer, e un
 * secondo `codex login` (un terminale, un editor, un secondo account in Reasonance) annulla il primo: la CLI scrive «Error logging
 * in: Login cancelled» ed esce con 1. Prima la finestra diceva solo «Non sono riuscito a collegare Codex.»; ora dice perché e che
 * cosa fare. Le righe sono quelle vere (`src/routes/dev/collega/righe-vere.ts`, codex 0.174.0); chi le riconosce è la ricetta
 * (`login.methods[].failSigns`), non il nucleo: una CLI che non le dichiara non ha la frase nuova.
 */
import { Collegamento } from '../src/lib/transport/collega.svelte';
import type { EventoLogin, MotoreLogin } from '../src/lib/transport/login';
import type { CliId } from '../src/lib/transport/cli';
import {
	CODEX_LOGIN_ANNULLATO_FINE,
	CODEX_LOGIN_ANNULLATO_PRIMA,
	CODEX_LOGIN_PORTA_OCCUPATA
} from '../src/routes/dev/collega/righe-vere';
import { voce as vociDelRegistro } from '../src/lib/registro.svelte';

const TITOLO_ALTRO =
	'Non sono riuscito a collegare Codex perché su questo computer è iniziato un altro accesso.';
const FRASE_ALTRO = 'Chiudi la finestra in cui hai avviato l’altro accesso e riprova.';
const TITOLO_OCCUPATA =
	'Non riesco a collegare Codex perché un altro programma sta usando la connessione che mi serve per l’accesso.';
const FRASE_OCCUPATA = 'Chiudi il programma che sta usando la connessione e riprova.';
const GENERICA = 'Non sono riuscito a collegare Codex.';

/** Un motore che non fa niente da sé: la prova recita la CLI mandando gli eventi che sceglie. */
function banco(cli: CliId = 'codex') {
	let suEvento: ((e: EventoLogin) => void) | undefined;
	const avvii: string[] = [];
	const motore: MotoreLogin = {
		avvia: async (_c, metodo, ev) => {
			avvii.push(metodo);
			suEvento = ev;
			return `prova-${avvii.length}`;
		},
		rispondi: async () => {},
		annulla: async () => {},
		chiave: async () => {},
		terminale: async () => {},
		accesso: async () => ({ ready: false, detail: 'not authenticated yet' }),
		apriLink: async () => {}
	};
	const col = new Collegamento({ motore });
	col.segui(cli);
	return { col, avvii, ev: (e: EventoLogin) => suEvento?.(e) };
}

/** Codex, «Con il tuo account ChatGPT» (il modo che passa dalla porta locale), avviato. */
async function codexAvviato() {
	const b = banco('codex');
	b.col.segnato = 'chatgpt';
	b.col.continua();
	await vi.waitFor(() => expect(b.avvii).toEqual(['chatgpt']));
	return b;
}

const righe = (b: ReturnType<typeof banco>, testi: readonly string[]) =>
	testi.forEach((text) => b.ev({ kind: 'line', text }));

beforeEach(() => vi.useRealTimers());

test('Codex annullato da un altro accesso: lo dice perché, e che cosa fare, sul passo «Controllo l’accesso»', async () => {
	const b = await codexAvviato();
	righe(b, CODEX_LOGIN_ANNULLATO_PRIMA);
	b.ev({ kind: 'link', url: 'https://auth.openai.com/oauth/authorize?state=prova' });
	await b.col.apriPagina(); // la persona è nel browser: Collega aspetta
	righe(b, [CODEX_LOGIN_ANNULLATO_FINE]);
	b.ev({ kind: 'exit', code: 1 });

	expect(b.col.errore).toMatchObject({
		passo: 'controllo',
		tipo: 'altro-accesso',
		titolo: TITOLO_ALTRO,
		frase: FRASE_ALTRO
	});
	// le parole della CLI vanno nel registro (D23): l'uscita e l'ultima riga, non nella frase
	expect(b.col.errore?.parole).toBe(`uscita 1\n${CODEX_LOGIN_ANNULLATO_FINE}`);
	expect(b.col.errore?.titolo).not.toContain('cancelled');
	const riga = vociDelRegistro(b.col.errore?.registro);
	expect(riga?.testo).toContain(TITOLO_ALTRO);
	expect(riga?.dettaglio).toContain(CODEX_LOGIN_ANNULLATO_FINE);
	expect(b.col.passi.map((p) => p.stato)).toEqual(['fatto', 'fatto', 'errore', 'dopo']);
});

test('Codex annullato prima che la persona apra la pagina: la frase è la stessa, sul passo «Accedi»', async () => {
	const b = await codexAvviato();
	righe(b, CODEX_LOGIN_ANNULLATO_PRIMA);
	righe(b, [CODEX_LOGIN_ANNULLATO_FINE]);
	b.ev({ kind: 'exit', code: 1 });
	expect(b.col.errore).toMatchObject({
		passo: 'accedi',
		tipo: 'altro-accesso',
		titolo: TITOLO_ALTRO
	});
	expect(b.col.passi.map((p) => p.stato)).toEqual(['fatto', 'errore', 'dopo', 'dopo']);
});

test('Codex con le due porte occupate da altri programmi: la CLI non parte, e la frase lo dice', async () => {
	const b = await codexAvviato();
	righe(b, [CODEX_LOGIN_PORTA_OCCUPATA]);
	b.ev({ kind: 'exit', code: 1 });
	expect(b.col.link).toBeNull();
	expect(b.col.errore).toMatchObject({
		passo: 'accedi',
		tipo: 'altro-accesso',
		titolo: TITOLO_OCCUPATA,
		frase: FRASE_OCCUPATA
	});
	expect(b.col.errore?.parole).toBe(`uscita 1\n${CODEX_LOGIN_PORTA_OCCUPATA}`);
});

test('«Riprova» dopo la frase riparte da capo, con lo stesso modo e senza l’errore', async () => {
	const b = await codexAvviato();
	righe(b, [CODEX_LOGIN_ANNULLATO_FINE]);
	b.ev({ kind: 'exit', code: 1 });
	expect(b.col.errore?.tipo).toBe('altro-accesso');
	b.col.riprova();
	expect(b.col.errore).toBeNull();
	await vi.waitFor(() => expect(b.avvii).toEqual(['chatgpt', 'chatgpt']));
});

// ── le controprove: senza il segno della ricetta, o con un'altra causa, vale la frase di sempre ──

test('controprova: Codex che esce con un’altra riga resta «Non sono riuscito a collegare Codex.»', async () => {
	const b = await codexAvviato();
	righe(b, ['Error: login was cancelled in the browser']);
	b.ev({ kind: 'exit', code: 1 });
	expect(b.col.errore).toMatchObject({ tipo: 'collega', titolo: GENERICA });
	expect(b.col.errore?.frase).toBeUndefined();
});

test('controprova: Codex che esce senza dire niente resta la frase di sempre', async () => {
	const b = await codexAvviato();
	b.ev({ kind: 'exit', code: 1 });
	expect(b.col.errore).toMatchObject({ tipo: 'collega', titolo: GENERICA });
});

test('controprova: le stesse righe su una CLI la cui ricetta non le dichiara non cambiano la frase (il nucleo non le sa)', async () => {
	// Qoder ha lo stesso modo di Codex (link e attesa) ma nessun `failSigns`
	const b = banco('qoder'); // un solo modo: `segui` lo avvia da sé
	await vi.waitFor(() => expect(b.avvii.length).toBe(1));
	righe(b, [CODEX_LOGIN_ANNULLATO_FINE]);
	b.ev({ kind: 'exit', code: 1 });
	expect(b.col.errore?.tipo).toBe('collega');
	expect(b.col.errore?.titolo).toBe('Non sono riuscito a collegare Qoder.');
});

test('controprova: il modo con la chiave non legge il flusso, e un login finito bene non dice niente', async () => {
	const b = await codexAvviato();
	righe(b, CODEX_LOGIN_ANNULLATO_PRIMA);
	b.ev({ kind: 'exit', code: 0 });
	expect(b.col.errore).toBeNull();
});
