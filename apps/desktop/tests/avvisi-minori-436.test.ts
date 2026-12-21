// I minori della pila degli avvisi (#436; `percorso-v1.8.35`, `cartella.js`): mai una carta sopra un'altra (punto 1, m3), con meno movimento la pila non scivola
// (punto 2), l'avviso fermo che la persona chiude (punto 3), il fuoco dopo «Copia l'indirizzo» e dopo la × (punto 4), l'ordine del Tab (punto 7, M5). Si guarda
// ciò che si vede, un fotogramma per volta, come le prove accanto (`avvisi-pila-che-esce.test.ts`).
import { afterEach, beforeEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import Avvisi from '../src/lib/interfaccia/avvisi/Avvisi.svelte';
import { avvisa, avvisi } from '../src/lib/avvisi.svelte';

const radice = document.documentElement;
let movimento: string | null = null;
beforeEach(() => {
	// di serie il movimento pieno: la prova guarda ciò che si vede mentre si muove
	movimento = radice.getAttribute('data-movimento');
	radice.removeAttribute('data-movimento');
});
afterEach(() => {
	if (movimento !== null) radice.setAttribute('data-movimento', movimento);
	cleanup();
	avvisi.splice(0);
	document.getElementById('prova')?.remove();
});

const attendi = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
function opacita(el: Element | null | undefined): number {
	if (!el || el.getBoundingClientRect().width === 0) return 0;
	let o = 1;
	for (let n: Element | null = el; n; n = n.parentElement) o *= +getComputedStyle(n).opacity;
	return +o.toFixed(3);
}
interface Visto {
	titolo: string;
	op: number;
	top: number;
	bottom: number;
	trasforma: string;
}
interface Fotogramma {
	t: number;
	visti: Visto[];
}
const visto = (a: HTMLElement): Visto => {
	const r = a.getBoundingClientRect();
	return {
		titolo: a.querySelector('.avviso__titolo')?.textContent?.trim() ?? '',
		op: opacita(a),
		top: Math.round(r.top * 10) / 10,
		bottom: Math.round(r.bottom * 10) / 10,
		trasforma: getComputedStyle(a).transform
	};
};
function guarda(max: number): { fine: Promise<Fotogramma[]>; parte: () => void } {
	const righe: Fotogramma[] = [];
	let t0 = 0;
	let acceso = false;
	let fine!: (r: Fotogramma[]) => void;
	const promessa = new Promise<Fotogramma[]>((ok) => (fine = ok));
	const f = (): void => {
		if (acceso)
			righe.push({
				t: Math.round(performance.now() - t0),
				visti: [...document.querySelectorAll<HTMLElement>('.avviso')].map(visto)
			});
		if (!acceso || performance.now() - t0 < max) requestAnimationFrame(f);
		else fine(righe);
	};
	requestAnimationFrame(f);
	return {
		fine: promessa,
		parte: () => {
			t0 = performance.now();
			acceso = true;
		}
	};
}
const di = (r: Fotogramma, titolo: string): Visto | undefined =>
	r.visti.find((x) => x.titolo === titolo);
const siToccano = (f: Fotogramma[], soglia = 0.02): Fotogramma[] =>
	f.filter((r) => {
		const v = r.visti.filter((x) => x.op > soglia);
		for (let i = 0; i < v.length; i++)
			for (let j = i + 1; j < v.length; j++)
				if (Math.min(v[i]!.bottom, v[j]!.bottom) - Math.max(v[i]!.top, v[j]!.top) > 2) return true;
		return false;
	});

const UNO = 'Primo avviso';
const DUE = 'Secondo avviso';

async function conUnAvviso(): Promise<void> {
	await render(Avvisi);
	avvisa(UNO, 'Il primo sta già in cima.', { dura: Infinity });
	await expect.poll(() => opacita(document.querySelector('.avviso'))).toBeGreaterThan(0.99);
	await attendi(300);
}

// ---------- punto 1 (m3): mai una carta che passa sopra un'altra ----------

test('m3: un avviso nuovo aspetta che la pila sia ferma: prima scende quello che c’era, poi entra il nuovo, e nessuna carta passa sopra un’altra', async () => {
	await conUnAvviso();
	const v = guarda(2200);
	v.parte();
	avvisa(DUE, 'Il secondo arriva mentre il primo sta fermo.', { dura: Infinity });
	const f = await v.fine;
	expect(siToccano(f), 'due carte leggibili una sull’altra').toEqual([]);
	// il nuovo sta in cima, il primo scende sotto di lui
	const ultimo = f.at(-1)!;
	expect(di(ultimo, DUE)!.top).toBeLessThan(di(ultimo, UNO)!.top);
	// il nuovo comincia a vedersi solo quando il primo è arrivato dov'è alla fine: la pila era ferma
	const finale = di(ultimo, UNO)!.top;
	const entra = f.find((r) => (di(r, DUE)?.op ?? 0) > 0.05);
	expect(entra, 'il secondo si è visto').toBeDefined();
	expect(
		Math.abs(di(entra!, UNO)!.top - finale),
		'quando entra il nuovo, il primo è già al suo posto'
	).toBeLessThanOrEqual(1);
	// e finché la pila si muove il nuovo non si vede e non si raggiunge (visibility)
	const prima = f.filter((r) => Math.abs(di(r, UNO)!.top - finale) > 1);
	expect(prima.length, 'il primo si è mosso davvero').toBeGreaterThan(0);
	for (const r of prima) expect(di(r, DUE)?.op ?? 0, `a ${r.t} ms`).toBeLessThan(0.02);
});

test('m3: il nuovo che aspetta la pila non è nel Tab né nel lettore finché non compare (data-in-arrivo, hidden)', async () => {
	await conUnAvviso();
	avvisa(DUE, 'Il secondo.', {
		dura: Infinity,
		azione: { nome: 'Fai', fa: () => {}, resta: true }
	});
	await expect.poll(() => document.querySelectorAll('.avviso').length).toBe(2);
	const nuovo = [...document.querySelectorAll<HTMLElement>('.avviso')].find(
		(a) => a.querySelector('.avviso__titolo')?.textContent === DUE
	)!;
	expect(nuovo.hasAttribute('data-in-arrivo')).toBe(true);
	expect(getComputedStyle(nuovo).visibility).toBe('hidden');
	await expect.poll(() => nuovo.hasAttribute('data-in-arrivo'), { timeout: 3000 }).toBe(false);
	expect(getComputedStyle(nuovo).visibility).toBe('visible');
});

test('m3: il tempo del nuovo parte da quando compare: la pila che si muove non lo accorcia', async () => {
	await render(Avvisi);
	avvisa(UNO, 'Il primo.', { dura: Infinity });
	await attendi(700);
	avvisa(DUE, 'Il secondo.', { dura: 1200 });
	// 1200 ms dal momento in cui compare (dopo il posto fatto dalla pila): ancora lì a 1200 ms dalla nascita
	await attendi(1100);
	expect(
		avvisi.some((a) => a.titolo === DUE),
		'è ancora in vista'
	).toBe(true);
	await expect.poll(() => avvisi.some((a) => a.titolo === DUE), { timeout: 4000 }).toBe(false);
});

// ---------- punto 2: con meno movimento la pila non scivola ----------

test('con meno movimento la pila non scivola: l’avviso che c’era cambia posto di colpo dentro una sfumatura, e il nuovo entra solo con l’opacità', async () => {
	radice.setAttribute('data-movimento', 'ridotto');
	await conUnAvviso();
	const v = guarda(2200);
	v.parte();
	avvisa(DUE, 'Il secondo.', { dura: Infinity });
	const f = await v.fine;
	expect(siToccano(f), 'due carte leggibili una sull’altra').toEqual([]);
	// il primo ha due posti soltanto, mai uno in mezzo: non è scivolato
	const tops = [...new Set(f.map((r) => di(r, UNO)?.top).filter((x) => x !== undefined))];
	expect(tops.length, `i posti del primo: ${tops.join(', ')}`).toBeLessThanOrEqual(2);
	// e nel mezzo sfuma: da quasi 1 a quasi 0 e di nuovo su, senza muoversi mentre si vede
	const opaci = f.map((r) => di(r, UNO)?.op ?? 0);
	expect(Math.min(...opaci), 'il primo sfuma via per cambiare posto').toBeLessThan(0.3);
	expect(opaci.at(-1)).toBeGreaterThan(0.99);
	// il nuovo non si sposta: nessuna trasformazione, solo l'opacità
	for (const r of f) {
		const t = di(r, DUE)?.trasforma;
		if (t) expect(t, `a ${r.t} ms`).toBe('none');
	}
	expect(f.some((r) => (di(r, DUE)?.op ?? 0) > 0.99)).toBe(true);
});

// ---------- punto 3: l'avviso fermo che la persona chiude ----------

test('un avviso fermo non ha la ×, salvo quello che la persona può chiudere (il disco pieno): la ×, e la logica lo sa e non lo ripete', async () => {
	await render(Avvisi);
	let chiuso = 0;
	avvisa('Aggiornamento pronto', 'Si installa alla chiusura.', { fermo: true, chiave: 'agg' });
	avvisa('Le chat non si salvano sul disco', 'La frase lunga che al telefono non si vede.', {
		fermo: true,
		errore: true,
		chiudibile: true,
		corto: true,
		alChiudere: () => chiuso++,
		chiave: 'archivio-errore',
		azione: { nome: 'Vedi i dettagli', fa: () => {}, resta: true }
	});
	await expect.poll(() => document.querySelectorAll('.avviso').length, { timeout: 4000 }).toBe(2);
	const carta = (titolo: string): HTMLElement =>
		[...document.querySelectorAll<HTMLElement>('.avviso')].find(
			(a) => a.querySelector('.avviso__titolo')?.textContent === titolo
		)!;
	expect(carta('Aggiornamento pronto').querySelector('.avviso__chiudi')).toBeNull();
	const x = carta('Le chat non si salvano sul disco').querySelector<HTMLElement>('.avviso__chiudi');
	expect(x, 'la × c’è').not.toBeNull();
	// Esc non lo chiude, come ogni avviso fermo
	x!.focus();
	await userEvent.keyboard('{Escape}');
	await attendi(500);
	expect(avvisi.some((a) => a.chiave === 'archivio-errore')).toBe(true);
	// la × sì, e lo dice alla logica
	await userEvent.click(x!);
	expect(chiuso).toBe(1);
	expect(avvisi.some((a) => a.chiave === 'archivio-errore')).toBe(false);
	expect(
		avvisi.some((a) => a.chiave === 'agg'),
		'l’altro resta'
	).toBe(true);
});

// ---------- punti 4 e 7: il fuoco dopo il comando e dopo la ×, l'ordine del Tab ----------

/** Una pagina con tre controlli in fila, come il «…» della pagina e i suoi vicini. */
function conIControlli(): { prima: HTMLElement; altro: HTMLElement; dopo: HTMLElement } {
	const d = document.createElement('div');
	d.id = 'prova';
	d.innerHTML =
		'<button id="prima">Prima</button><button id="altro">Altro sulla pagina</button><button id="dopo">Dopo</button>';
	document.body.prepend(d);
	return {
		prima: d.querySelector('#prima')!,
		altro: d.querySelector('#altro')!,
		dopo: d.querySelector('#dopo')!
	};
}
const comandi = (): HTMLElement[] => [
	...document.querySelectorAll<HTMLElement>('.avviso button:not([hidden])')
];

/** Come `apriNelBrowser`: dal gesto su «Altro» nasce un avviso con «Copia l'indirizzo». */
async function avvisoDaUnGesto(): Promise<ReturnType<typeof conIControlli>> {
	await render(Avvisi);
	const c = conIControlli();
	c.altro.addEventListener('click', () => {
		avvisa('Ho chiesto al browser di aprirlo', 'http://127.0.0.1:5173/', {
			azione: { nome: 'Copia l’indirizzo', fa: () => {} }
		});
	});
	await userEvent.click(c.altro);
	await expect.poll(() => document.querySelectorAll('.avviso').length, { timeout: 4000 }).toBe(1);
	await attendi(200);
	return c;
}

test('M5: l’avviso nato da un gesto si raggiunge col Tab subito dopo il controllo che l’ha fatto nascere, non in fondo alla pagina', async () => {
	const c = await avvisoDaUnGesto();
	c.altro.focus();
	await userEvent.tab();
	expect(document.activeElement?.textContent, 'il primo Tab: il suo comando').toBe(
		'Copia l’indirizzo'
	);
	await userEvent.tab();
	expect(document.activeElement?.classList.contains('avviso__chiudi'), 'il secondo: la ×').toBe(
		true
	);
	await userEvent.tab();
	expect(document.activeElement, 'il terzo: dove sarebbe andato senza l’avviso').toBe(c.dopo);
	// e al contrario
	await userEvent.tab({ shift: true });
	expect(document.activeElement?.classList.contains('avviso__chiudi')).toBe(true);
	await userEvent.tab({ shift: true });
	expect(document.activeElement?.textContent).toBe('Copia l’indirizzo');
	await userEvent.tab({ shift: true });
	expect(document.activeElement).toBe(c.altro);
});

test('M5: l’ordine dei comandi nel documento (per il lettore di schermo) non cambia: i comandi, poi la ×', async () => {
	await avvisoDaUnGesto();
	const nomi = comandi().map((b) => b.textContent?.trim() || b.getAttribute('aria-label'));
	expect(nomi).toEqual(['Copia l’indirizzo', "Chiudi l'avviso"]);
	// la zona che si annuncia è sempre quella
	expect(document.querySelector('.avvisi')?.getAttribute('role')).toBe('status');
});

test('un avviso nato da un tempo o da un errore (nessun gesto) resta in fondo alla pagina: il Tab non lo tocca', async () => {
	await render(Avvisi);
	const c = conIControlli();
	avvisa('Un errore', 'Nato da solo.', {
		azione: { nome: 'Riprova', fa: () => {} },
		dura: Infinity
	});
	await expect.poll(() => document.querySelectorAll('.avviso').length).toBe(1);
	c.altro.focus();
	await userEvent.tab();
	expect(document.activeElement, 'dopo «Altro» viene «Dopo»').toBe(c.dopo);
});

test('punto 4: «Copia l’indirizzo» col Invio: il fuoco resta sul controllo che l’aveva fatto nascere, mai sul corpo della pagina', async () => {
	const c = await avvisoDaUnGesto();
	c.altro.focus();
	await userEvent.tab();
	expect(document.activeElement?.textContent).toBe('Copia l’indirizzo');
	await userEvent.keyboard('{Enter}');
	await attendi(100);
	expect(document.activeElement, 'il fuoco è tornato al controllo').toBe(c.altro);
	expect(document.activeElement).not.toBe(document.body);
});

test('punto 4: la × da tastiera, con il fuoco arrivato da un altro controllo, lo riporta lì', async () => {
	await render(Avvisi);
	const c = conIControlli();
	avvisa('Un errore', 'Nato da solo.', { dura: Infinity });
	await expect.poll(() => document.querySelectorAll('.avviso').length).toBe(1);
	c.prima.focus();
	// dalla pagina, con Tab e Maiusc+Tab si arriva alla ×: l'avviso (senza origine) sta in fondo
	const x = document.querySelector<HTMLElement>('.avviso__chiudi')!;
	x.focus();
	expect(document.activeElement).toBe(x);
	await userEvent.keyboard('{Enter}');
	await attendi(100);
	expect(document.activeElement, 'dov’era prima di entrarci').toBe(c.prima);
});
