import { test, expect } from 'vitest';
import {
	scaricaPacchetto,
	SCARICO_ANNULLATO,
	type PonteScarico
} from '../src/lib/chat/scaricoVoce';

/**
 * Lo scaricamento del pacchetto voce si può fermare (#389). Prima il lato Rust non sapeva fermarlo: chi aveva una connessione
 * lenta, o aveva sbagliato a cliccare, aspettava la fine (centinaia di MB) o chiudeva l'app. Qui la logica che lo dice al lato
 * Rust, con un finto Tauri: si ferma subito, il secondo modello non parte, e «annullato» non è un errore.
 */
function ponteFinto() {
	const chiamate: { cmd: string; id?: string }[] = [];
	/** Gli scaricamenti in corso: chi li prova li chiude (bene o con «annullato») quando vuole. */
	const inCorso: {
		id: string;
		fine: () => void;
		rifiuta: (e: unknown) => void;
		progresso: (r: number, t: number) => void;
	}[] = [];
	const ponte: PonteScarico = {
		nuovoCanale: (suProgresso) => ({ suProgresso }),
		invoke: (cmd, args) => {
			const id = (args as { id?: string } | undefined)?.id;
			chiamate.push({ cmd, ...(id ? { id } : {}) });
			if (cmd === 'voice_model_download_cancel') {
				// come il lato Rust: chi stava scaricando riceve «annullato»
				const eraInCorso = inCorso.length > 0;
				for (const s of inCorso.splice(0)) s.rifiuta(SCARICO_ANNULLATO);
				return Promise.resolve(eraInCorso);
			}
			return new Promise((risolvi, rifiuta) => {
				const canale = (
					args as { onProgress: { suProgresso: (p: { received: number; total: number }) => void } }
				).onProgress;
				inCorso.push({
					id: id ?? '',
					fine: () => risolvi(null),
					rifiuta,
					progresso: (received, total) => canale.suProgresso({ received, total })
				});
			});
		}
	};
	return { ponte, chiamate, inCorso };
}
const pausa = () => new Promise((r) => setTimeout(r, 0));

test('#389 due modelli uno dopo l’altro, con un avanzamento solo che pesa ciascuno per la sua taglia', async () => {
	const f = ponteFinto();
	const percenti: number[] = [];
	const s = scaricaPacchetto(f.ponte, ['a', 'b'], { a: 300, b: 100 }, (p) => percenti.push(p));
	await pausa();
	f.inCorso[0]!.progresso(150, 300); // metà del primo = 150 di 400
	f.inCorso[0]!.fine();
	f.inCorso.shift();
	await pausa();
	f.inCorso[0]!.progresso(100, 100);
	f.inCorso[0]!.fine();
	expect(await s.fine).toBe('ok');
	expect(percenti).toEqual([38, 100]);
	expect(f.chiamate.map((c) => c.cmd)).toEqual(['voice_model_download', 'voice_model_download']);
});

test('#389 annullare a metà: lo dice al lato Rust, chi scaricava finisce «annullato» e il modello dopo non parte', async () => {
	const f = ponteFinto();
	const s = scaricaPacchetto(f.ponte, ['a', 'b'], { a: 300, b: 100 }, () => {});
	await pausa();
	await s.annulla();
	expect(await s.fine).toBe('annullato');
	expect(f.chiamate).toEqual([
		{ cmd: 'voice_model_download', id: 'a' },
		{ cmd: 'voice_model_download_cancel' }
	]);
});

test('#389 annullare fra un modello e l’altro (niente in corso lato Rust): il secondo non parte', async () => {
	const f = ponteFinto();
	const s = scaricaPacchetto(f.ponte, ['a', 'b'], { a: 300, b: 100 }, () => {});
	await pausa();
	// il primo finisce; la persona annulla prima che il secondo sia partito
	f.inCorso.shift()!.fine();
	await s.annulla();
	expect(await s.fine).toBe('annullato');
	expect(f.chiamate.filter((c) => c.cmd === 'voice_model_download').map((c) => c.id)).toEqual([
		'a'
	]);
});

test('#389 un errore vero non è un annullamento: arriva com’è', async () => {
	const f = ponteFinto();
	const s = scaricaPacchetto(f.ponte, ['a'], { a: 10 }, () => {});
	await pausa();
	f.inCorso.shift()!.rifiuta('download fallito (404 Not Found): a.onnx');
	await expect(s.fine).rejects.toBe('download fallito (404 Not Found): a.onnx');
});

test('#389 annullare a scaricamento finito non fa niente (nessuna chiamata al lato Rust)', async () => {
	const f = ponteFinto();
	const s = scaricaPacchetto(f.ponte, ['a'], { a: 10 }, () => {});
	await pausa();
	f.inCorso.shift()!.fine();
	expect(await s.fine).toBe('ok');
	await s.annulla();
	expect(f.chiamate.map((c) => c.cmd)).toEqual(['voice_model_download']);
});

test('#389 annullare due volte manda un solo comando', async () => {
	const f = ponteFinto();
	const s = scaricaPacchetto(f.ponte, ['a'], { a: 10 }, () => {});
	await pausa();
	await Promise.all([s.annulla(), s.annulla()]);
	expect(await s.fine).toBe('annullato');
	expect(f.chiamate.filter((c) => c.cmd === 'voice_model_download_cancel').length).toBe(1);
});

test('#389 «Annulla» subito dopo «Scarica»: se il lato Rust non ha ancora registrato lo scaricamento, riprova e lo ferma', async () => {
	// i due comandi sono due messaggi: il secondo può arrivare prima che il primo si registri (risposta «niente da fermare»)
	const chiamate: string[] = [];
	let registrato = false;
	let rifiuta: (e: unknown) => void = () => {};
	const ponte: PonteScarico = {
		nuovoCanale: () => ({}),
		invoke: (cmd) => {
			chiamate.push(cmd);
			if (cmd === 'voice_model_download_cancel') {
				if (!registrato) return Promise.resolve(false);
				rifiuta(SCARICO_ANNULLATO);
				return Promise.resolve(true);
			}
			return new Promise((_ok, no) => {
				rifiuta = no;
				// si registra dopo il primo tentativo di annullare
				setTimeout(() => (registrato = true), 30);
			});
		}
	};
	const s = scaricaPacchetto(ponte, ['a'], { a: 10 }, () => {});
	await s.annulla();
	expect(await s.fine).toBe('annullato');
	expect(chiamate.filter((c) => c === 'voice_model_download_cancel').length).toBeGreaterThan(1);
});

test('#389 annullare quando lo scaricamento è già finito da sé non riprova all’infinito', async () => {
	const chiamate: string[] = [];
	const ponte: PonteScarico = {
		nuovoCanale: () => ({}),
		invoke: (cmd) => {
			chiamate.push(cmd);
			return cmd === 'voice_model_download_cancel' ? Promise.resolve(false) : Promise.resolve(null);
		}
	};
	const s = scaricaPacchetto(ponte, ['a'], { a: 10 }, () => {});
	expect(await s.fine).toBe('ok');
	await s.annulla();
	expect(chiamate).toEqual(['voice_model_download']);
});

test('#389 se il lato Rust non risponde all’annullamento lo scaricamento va avanti e finisce com’è, non «annullato»', async () => {
	const f = ponteFinto();
	const invokeVero = f.ponte.invoke;
	const ponte: PonteScarico = {
		...f.ponte,
		invoke: (cmd, args) =>
			cmd === 'voice_model_download_cancel'
				? Promise.reject(new Error('non risponde'))
				: invokeVero(cmd, args)
	};
	const s = scaricaPacchetto(ponte, ['a'], { a: 10 }, () => {});
	await pausa();
	await expect(s.annulla()).rejects.toThrow('non risponde');
	f.inCorso.shift()!.fine();
	expect(await s.fine).toBe('ok');
});
