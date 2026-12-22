import { test, expect, afterEach } from 'vitest';
import {
	MARGINE_DEL_TETTO,
	passaggioPrimaDomanda,
	passaggioVersoIlProgetto,
	passaggioVersoLaCasa
} from '../src/lib/aspetto/passaggi';

// I passaggi della casa col progetto (#426) cambiano la scena solo quando TUTTO ciò che esce è sparito. A macchina carica le animazioni create
// insieme partono a fotogrammi diversi: aspettando solo la prima, le parole (la frase della linea) cambiavano ancora a vista, al 33-38%
// (giornata tipo dal menu, nel giro intero del 18/12). Qui l'ultima animazione d'uscita finisce dopo le altre, come allora.

const originale = Element.prototype.animate;
let pezzi: HTMLElement[] = [];

afterEach(() => {
	Element.prototype.animate = originale;
	for (const p of pezzi) p.remove();
	pezzi = [];
});

function pezzo(html: string): void {
	const d = document.createElement('div');
	d.innerHTML = html;
	document.body.append(d);
	pezzi.push(d);
}

/** Ogni animazione d'uscita (verso opacità 0) finisce quando la si fa finire; le altre subito. */
function uscitePilotate(): { finisci: (quale: number) => void; quante: () => number } {
	const fini: (() => void)[] = [];
	Element.prototype.animate = function (keyframes: Keyframe[] | PropertyIndexedKeyframes | null) {
		const kf = Array.isArray(keyframes) ? keyframes : [];
		const esce = kf.length > 0 && Number(kf.at(-1)?.opacity) === 0;
		let fatto: () => void = () => {};
		const finished = esce ? new Promise<void>((r) => (fatto = r)) : Promise.resolve();
		if (esce) fini.push(() => fatto());
		return { finished, cancel() {} } as unknown as Animation;
	};
	return { finisci: (i) => fini[i]?.(), quante: () => fini.length };
}

const pausa = () => new Promise((r) => setTimeout(r, 30));

/** Fa finire tutte le uscite tranne l'ultima, e guarda che la scena non sia ancora cambiata; poi l'ultima. */
async function provaCheAspetta(
	avvia: (cambia: () => Promise<void>) => Promise<void>
): Promise<void> {
	const uscite = uscitePilotate();
	let cambiata = false;
	const finito = avvia(async () => {
		cambiata = true;
	});
	await pausa();
	const n = uscite.quante();
	expect(n).toBeGreaterThan(1);
	for (let i = 0; i < n - 1; i++) uscite.finisci(i);
	await pausa();
	expect(cambiata, 'la scena è cambiata con un pezzo ancora a vista').toBe(false);
	uscite.finisci(n - 1);
	await finito;
	expect(cambiata).toBe(true);
}

test('verso il progetto: la scena cambia solo quando progetti, esempi e frase della linea sono spariti', async () => {
	pezzo(`<div class="casa__progetti"></div>
		<ul class="casa__esempi"><li><b class="esempio__nome">uno</b></li><li><b class="esempio__nome">due</b></li></ul>
		<p class="linea__vuota"><span class="linea__vuota-testo" data-varia>frase</span></p>`);
	await provaCheAspetta(passaggioVersoIlProgetto);
});

test('verso la casa: la scena cambia solo quando risultato, esempi e frase della linea sono spariti', async () => {
	pezzo(`<div id="palco"></div><button class="confine-comando"></button>
		<ul class="casa__esempi"><li><b class="esempio__nome">uno</b></li></ul>
		<p class="linea__vuota"><span class="linea__vuota-testo" data-varia>frase</span></p>`);
	await provaCheAspetta(passaggioVersoLaCasa);
});

test('la prima domanda: la scena cambia solo quando la casa e la frase della linea sono sparite', async () => {
	pezzo(`<div id="casa-inizio"></div><p class="linea__vuota">frase</p>`);
	await provaCheAspetta((cambia) => passaggioPrimaDomanda(cambia, null));
});

test('la prima domanda si chiude anche se un’uscita non dice mai di aver finito: un tetto oltre la sua fine prevista (#438)', async () => {
	pezzo(`<div id="casa-inizio"></div><p class="linea__vuota">frase</p>`);
	// le uscite vere, ma ferme: `finished` non arriva mai
	Element.prototype.animate = function (...a: Parameters<typeof originale>) {
		const anim = originale.apply(this, a);
		anim.pause();
		return anim;
	};
	let cambiata = false;
	const prima = performance.now();
	await passaggioPrimaDomanda(async () => {
		cambiata = true;
	}, null);
	expect(cambiata).toBe(true);
	expect(performance.now() - prima).toBeLessThan(MARGINE_DEL_TETTO + 1500);
});
