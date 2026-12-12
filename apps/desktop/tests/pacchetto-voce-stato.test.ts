import { test, expect, beforeEach, vi } from 'vitest';

/**
 * Lo scaricamento del pacchetto voce vive fuori dal pannello (#389): chiudendo le Impostazioni o cambiando sezione continua,
 * e chi torna lo ritrova (avanzamento, «Annulla»). Qui lo stato e i suoi passaggi con un finto Tauri, senza interfaccia: parte
 * una volta sola, «Annulla» premuto prima che sia in mano lo ferma appena parte, l'errore resta e non si perde.
 */
import {
	annullaLoScaricamento,
	scaricaIlPacchetto,
	scaricoVoce
} from '../src/lib/chat/pacchettoVoceStato.svelte';
import { ponteTauri, type PonteScarico } from '../src/lib/chat/scaricoVoce';
import { annunci } from '../src/lib/annunci.svelte';
import { voce as vociDelRegistro } from '../src/lib/registro.svelte';

type Interni = { __TAURI_INTERNALS__?: unknown };
const w = window as unknown as Interni;

const rust = {
	chiamate: [] as string[],
	/** Chi sta scaricando: lo si chiude (bene o male) a comando. */
	inCorso: undefined as undefined | { fine: () => void; rifiuta: (e: unknown) => void },
	annullaRisponde: 'ok' as 'ok' | 'errore'
};

/** Il lato Rust finto: `voice_model_download` resta in corso finché la prova non lo chiude, bene o male. */
const comando = async (cmd: string): Promise<unknown> => {
	rust.chiamate.push(cmd);
	if (cmd === 'voice_model_download_cancel') {
		if (rust.annullaRisponde === 'errore') throw new Error('non risponde');
		const c = rust.inCorso;
		rust.inCorso = undefined;
		c?.rifiuta('annullato');
		return c !== undefined;
	}
	return new Promise((fine, rifiuta) => {
		rust.inCorso = { fine: () => fine(null), rifiuta };
	});
};
/**
 * Il ponte verso Tauri, finto, dato allo stato (#409). Prima lo stato prendeva il ponte vero con un `import()` di
 * `@tauri-apps/api/core` e la prova aspettava il comando con `waitFor` di serie (1 s): a macchina carica l'`import()` e il
 * giro del comando arrivavano oltre il secondo (misurato fino a 0,8 s in un pacchetto di 23 file di prova) e le prove
 * cadevano con «expected undefined to be defined». Qui il ponte arriva asincrono come l'`import()` (la prova di «Annulla»
 * prima che sia in mano lo vuole), ma senza rete di mezzo. Il ponte vero lo prova una prova a sé, sull'ultima riga.
 */
const ponte = async (): Promise<PonteScarico> => ({
	invoke: (cmd) => comando(cmd),
	nuovoCanale: () => ({})
});
const scarica = (modelli: readonly string[] = ['a']) =>
	scaricaIlPacchetto(modelli, { a: 100 }, 100, ponte);

beforeEach(() => {
	rust.chiamate.length = 0;
	rust.inCorso = undefined;
	rust.annullaRisponde = 'ok';
	annunci.splice(0);
	scaricoVoce.occupato = false;
	scaricoVoce.risultato = null;
	scaricoVoce.finiti = 0;
	w.__TAURI_INTERNALS__ = { transformCallback: () => 1, invoke: comando };
});
/** Aspetta che il lato Rust abbia ricevuto `voice_model_download`. */
const parte = () => vi.waitFor(() => expect(rust.inCorso).toBeDefined());
const frasi = () => annunci.map((a) => a.testo);

test('#389 finito bene: «ok», il lettore di schermo lo sente, e chi guarda sa che ne è finito uno', async () => {
	const fatto = scarica();
	await parte();
	expect(scaricoVoce.occupato).toBe(true);
	expect(scaricoVoce.daScaricare).toBe(100);
	rust.inCorso!.fine();
	const r = await fatto;
	expect(r.esito).toBe('ok');
	expect(scaricoVoce.occupato).toBe(false);
	expect(scaricoVoce.finiti).toBe(1);
	expect(frasi()).toEqual(['Il pacchetto voce è pronto.']);
});

test('#389 annullato: non è un errore, niente testo, ma il lettore di schermo lo sente; il file a metà lo toglie il lato Rust', async () => {
	const fatto = scarica();
	await parte();
	await annullaLoScaricamento();
	const r = await fatto;
	expect(r).toEqual({ esito: 'annullato', testo: '', visto: false });
	expect(frasi()).toEqual(['Scaricamento annullato.']);
	expect(rust.chiamate).toEqual(['voice_model_download', 'voice_model_download_cancel']);
	expect(scaricoVoce.occupato).toBe(false);
});

test('#389 un errore vero resta: lo ritrova anche chi riapre il pannello dopo', async () => {
	const fatto = scarica();
	await parte();
	rust.inCorso!.rifiuta('download fallito (404 Not Found): a.onnx');
	const r = await fatto;
	expect(r.esito).toBe('errore');
	// D23: la frase è breve; l'errore vero (404, il file) sta nel registro
	expect(r.testo).toBe('Non sono riuscito a scaricare il pacchetto voce.');
	expect(scaricoVoce.risultato?.testo).toBe(r.testo);
	expect(scaricoVoce.risultato?.visto, 'nessun pannello l’ha ancora mostrato').toBe(false);
	expect(frasi()).toEqual([r.testo]);
});

test('d12 «Vedi i dettagli»: l’errore porta l’id della sua riga del registro, che dice il perché vero', async () => {
	const fatto = scarica();
	await parte();
	rust.inCorso!.rifiuta('HTTP 404 Not Found');
	const r = await fatto;
	expect(r.esito).toBe('errore');
	expect(typeof r.registro, 'l’errore dice quale riga del registro apre «Vedi i dettagli»').toBe(
		'number'
	);
	const riga = vociDelRegistro(r.registro);
	expect(riga?.livello).toBe('errore');
	expect(riga?.testo).toBe('Il pacchetto voce non si è scaricato.');
	expect(riga?.dettaglio, 'il perché vero sta nel registro, non nella finestra').toBe(
		'HTTP 404 Not Found'
	);
	expect(r.testo).not.toContain('404');
});

test('d12 uno scaricamento riuscito o fermato non porta nessuna riga del registro', async () => {
	const ok = scarica();
	await parte();
	rust.inCorso!.fine();
	expect((await ok).registro).toBeUndefined();
	const fermato = scarica();
	await parte();
	await annullaLoScaricamento();
	expect((await fermato).registro).toBeUndefined();
});

test('#389 lo scaricamento parte una volta sola: «Scarica» mentre scarica non ne avvia un altro', async () => {
	const primo = scarica();
	await parte();
	await scarica();
	expect(rust.chiamate.filter((c) => c === 'voice_model_download').length).toBe(1);
	rust.inCorso!.fine();
	await primo;
});

test('#389 «Annulla» arrivato prima che lo scaricamento sia in mano: si ferma appena parte', async () => {
	const fatto = scarica();
	// il ponte non è ancora pronto (import dinamico di Tauri): lo scaricamento non è in mano, ma «Annulla» è già premuto
	await annullaLoScaricamento();
	const r = await fatto;
	expect(r.esito).toBe('annullato');
	expect(rust.chiamate).toContain('voice_model_download_cancel');
	expect(scaricoVoce.occupato).toBe(false);
});

test('#389 il lato Rust non risponde all’annullamento: lo si sa (rifiuta) e lo scaricamento va avanti', async () => {
	const fatto = scarica();
	await parte();
	rust.annullaRisponde = 'errore';
	await expect(annullaLoScaricamento()).rejects.toThrow('non risponde');
	expect(scaricoVoce.occupato).toBe(true);
	rust.inCorso!.fine();
	expect((await fatto).esito).toBe('ok');
});

test('#389 «Annulla» senza uno scaricamento in corso non fa niente', async () => {
	await annullaLoScaricamento();
	expect(rust.chiamate).toEqual([]);
});

test('#389 il ponte vero: `ponteTauri()` porta i comandi a window.__TAURI_INTERNALS__ (import dinamico compreso)', async () => {
	const vero = await ponteTauri();
	void vero.invoke('voice_model_download', { id: 'a' }).catch(() => undefined);
	await vi.waitFor(() => expect(rust.chiamate).toEqual(['voice_model_download']), {
		timeout: 15_000
	});
	rust.inCorso?.fine();
});
