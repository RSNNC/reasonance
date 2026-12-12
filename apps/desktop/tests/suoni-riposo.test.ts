import { test, expect, beforeEach, afterEach, vi } from 'vitest';
// ⚠️ Import statici, in testa al file (#409). Prima `suoni()` faceva `await import('../src/lib/earcons')` DENTRO la prima
// prova: `earcons` porta con sé `paraglide/messages.js`, cioè circa 1400 moduli piccoli che il browser chiede uno per
// uno al server di Vite, e quel costo finiva nel limite di tempo della prova (15 s). Da soli bastano un paio di secondi;
// a macchina carica (il giro intero, altri lavori) non bastano, e la prima prova cadeva con «Test timed out». Gli import
// di testa si fanno prima delle prove, fuori da quel limite, come in ogni altra prova di questa cartella.
import * as earcons from '../src/lib/earcons';
import { preferences } from '../src/lib/preferences.svelte';

// 03/11/2026: il motore audio dorme quando non deve suonare. Un AudioContext acceso
// lavora anche in silenzio, e dove non c'è una scheda audio (il contenitore) occupava un processore intero.

let gesto = false;

class Contesto {
	static ultimo: Contesto | undefined;
	state: 'running' | 'suspended' = 'running';
	currentTime = 0;
	destination = {};
	oscillatori = 0;
	/** Il motore vuole un gesto per risvegliarlo: fuori da un gesto `resume()` resta in sospeso. */
	vuoleGesto = false;
	constructor() {
		Contesto.ultimo = this;
	}
	resume() {
		if (this.vuoleGesto && !gesto) return new Promise<void>(() => {});
		this.state = 'running';
		return Promise.resolve();
	}
	suspend() {
		this.state = 'suspended';
		return Promise.resolve();
	}
	createOscillator() {
		return {
			type: 'sine',
			frequency: { value: 0 },
			connect: (n: unknown) => n,
			start: () => {
				this.oscillatori++;
			},
			stop() {}
		};
	}
	createGain() {
		return {
			gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
			connect: (n: unknown) => n
		};
	}
}

const w = window as unknown as { AudioContext: unknown };
const vero = w.AudioContext;

async function suoni() {
	const e = earcons;
	e.azzeraPerLeProve();
	preferences.setSound(true);
	gesto = true;
	await e.sbloccaAudio(); // il clic su «Suoni di stato»
	gesto = false;
	return { e, preferences, c: Contesto.ultimo! };
}

beforeEach(() => {
	vi.useFakeTimers();
	w.AudioContext = Contesto;
	Contesto.ultimo = undefined;
});
afterEach(() => {
	preferences.setSound(false);
	vi.useRealTimers();
	w.AudioContext = vero;
});

test('dopo un suono il motore audio si addormenta, non resta acceso per sempre', async () => {
	const { e, c } = await suoni();
	e.playEarcon('complete');
	expect(c.oscillatori).toBe(2);
	expect(c.state).toBe('running');
	await vi.advanceTimersByTimeAsync(e.RIPOSO_MS + 500);
	expect(c.state, 'a riposo il contesto dorme').toBe('suspended');
});

test('mentre l’agente lavora resta sveglio; il suono di fine parte, poi si addormenta', async () => {
	const { e, c } = await suoni();
	e.turnoInizia();
	e.playEarcon('attention'); // a metà turno: l'agente chiede un permesso
	await vi.advanceTimersByTimeAsync(10_000); // un turno lungo
	expect(c.state, 'durante il turno resta sveglio, anche dopo un suono').toBe('running');
	e.playEarcon('complete');
	e.turnoFinisce();
	expect(c.oscillatori).toBe(4);
	await vi.advanceTimersByTimeAsync(e.RIPOSO_MS + 500);
	expect(c.state).toBe('suspended');
});

test('addormentato, si risveglia da solo per il suono dopo (e all’invio)', async () => {
	const { e, c } = await suoni();
	await vi.advanceTimersByTimeAsync(e.RIPOSO_MS + 500);
	expect(c.state).toBe('suspended');
	e.playEarcon('error');
	await vi.advanceTimersByTimeAsync(10);
	expect(c.state).toBe('running');
	expect(c.oscillatori, 'il suono è partito dopo il risveglio').toBe(2);
	await vi.advanceTimersByTimeAsync(e.RIPOSO_MS + 500);
	expect(c.state).toBe('suspended');
	gesto = true; // l'invio è un gesto
	e.turnoInizia();
	gesto = false;
	await vi.advanceTimersByTimeAsync(10);
	expect(c.state, 'all’invio si sveglia per il turno').toBe('running');
	e.turnoFinisce();
});

test('un motore che vuole un gesto: niente silenzio muto, e da lì in poi resta sveglio', async () => {
	const { e, c } = await suoni();
	c.vuoleGesto = true;
	await vi.advanceTimersByTimeAsync(e.RIPOSO_MS + 500);
	expect(c.state).toBe('suspended');
	e.playEarcon('complete'); // fine di un turno, senza gesto
	await vi.advanceTimersByTimeAsync(1000);
	expect(c.oscillatori, 'il motore non si è risvegliato').toBe(0);
	expect(e.guaioAudio()?.perche).toContain('solo dopo un gesto');
	// il prossimo clic lo riaccende, e da lì non si addormenta più
	gesto = true;
	await e.sbloccaAudio();
	gesto = false;
	expect(c.state).toBe('running');
	e.playEarcon('complete');
	await vi.advanceTimersByTimeAsync(60_000);
	expect(c.state, 'resta sveglio: un altro risveglio senza gesto fallirebbe').toBe('running');
});

test('suoni spenti: il motore si addormenta subito', async () => {
	const { e, c, preferences } = await suoni();
	preferences.setSound(false);
	e.spegniAudio();
	expect(c.state).toBe('suspended');
});
