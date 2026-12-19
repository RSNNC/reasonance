// Gli avvisi che escono e quelli che nascono dal loro gesto (#432, secondo giudizio dell'app, B2 e m1; `percorso-v1.8.33`, `cartella.js`, `chiudiAvviso`).
// «Copia l'indirizzo» nell'avviso «Ho chiesto al browser di aprirlo» lo chiude e dice «Indirizzo copiato»: i due stanno nello stesso posto, e per ~120 ms si
// leggevano una sull'altra (7 fotogrammi con tutti e due sopra il 30%). Il proprietario vuole un riscontro a ogni gesto, quindi l'avviso nuovo resta, ma
// entra quando quello che esce ha finito (`--t-uscita`), come l'avviso che nasce da un menu che si chiude: è una regola di ogni avviso, non di un comando.
// L'avviso che esce sfuma soltanto, sul posto, senza scendere di 4 px (m1: il disegno fa così). L'annuncio al lettore di schermo resta com'era.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { tick } from 'svelte';
import { cleanup, render } from 'vitest-browser-svelte';
import Avvisi from '../src/lib/interfaccia/avvisi/Avvisi.svelte';
import { avvisa, avvisi, togli } from '../src/lib/avvisi.svelte';
import { durata } from '../src/lib/aspetto/movimento';

const radice = document.documentElement;
const INDIRIZZO = 'http://127.0.0.1:5173/';
let movimento: string | null = null;
beforeEach(() => {
	// il movimento pieno: la prova guarda ciò che si vede mentre si muove
	movimento = radice.getAttribute('data-movimento');
	radice.removeAttribute('data-movimento');
});
afterEach(() => {
	if (movimento !== null) radice.setAttribute('data-movimento', movimento);
	// prima si smonta la pila, poi si svuota la coda: così nessun avviso esce (e nessuna uscita resta in corso per la prova dopo)
	cleanup();
	avvisi.splice(0);
	radice.style.removeProperty('--t-uscita');
});

/** Opacità come si vede: il prodotto di quelle di tutti gli antenati; 0 se non c'è o non si vede. */
function opacita(el: Element | null | undefined): number {
	if (!el || el.getBoundingClientRect().width === 0) return 0;
	let o = 1;
	for (let n: Element | null = el; n; n = n.parentElement) o *= +getComputedStyle(n).opacity;
	return +o.toFixed(3);
}
const spostaY = (el: Element): number => {
	const t = getComputedStyle(el).transform;
	return t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0;
};

interface Visto {
	titolo: string;
	op: number;
	top: number;
	y: number;
}
interface Fotogramma {
	t: number;
	visti: Visto[];
}
/**
 * Un fotogramma per volta, dal momento in cui si dice `parte()`: ogni avviso nel documento con il suo titolo, la sua opacità come si vede, dove sta e di
 * quanto è spostato. Si ferma quando `basta` lo dice o passano `max` millisecondi (la fine dipende da ciò che si è visto, non da un tempo fisso: a
 * macchina carica i fotogrammi si diradano, l'ordine delle cose resta).
 */
function guarda(
	basta: (righe: Fotogramma[]) => boolean,
	max = 6000
): { fine: Promise<Fotogramma[]>; parte: () => void } {
	const righe: Fotogramma[] = [];
	let t0 = 0;
	let acceso = false;
	let fine!: (r: Fotogramma[]) => void;
	const promessa = new Promise<Fotogramma[]>((ok) => (fine = ok));
	const f = (): void => {
		if (acceso) {
			righe.push({
				t: Math.round(performance.now() - t0),
				visti: [...document.querySelectorAll<HTMLElement>('.avviso')].map((a) => ({
					titolo: a.querySelector('.avviso__titolo')?.textContent?.trim() ?? '',
					op: opacita(a),
					top: Math.round(a.getBoundingClientRect().top * 10) / 10,
					y: +spostaY(a).toFixed(2)
				}))
			});
		}
		if (!acceso || (!basta(righe) && performance.now() - t0 < max)) requestAnimationFrame(f);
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
const op = (r: Fotogramma, titolo: string): number =>
	r.visti.find((x) => x.titolo === titolo)?.op ?? 0;
/** Il nuovo è arrivato del tutto e il vecchio non c'è più. */
const finito =
	(vecchio: string, nuovo: string) =>
	(r: Fotogramma[]): boolean =>
		r.some((x) => op(x, nuovo) > 0.95) && !r.at(-1)!.visti.some((v) => v.titolo === vecchio);
/** Fotogrammi in cui due avvisi diversi sono tutti e due leggibili. */
const insieme = (f: Fotogramma[], soglia = 0.3): Fotogramma[] =>
	f.filter((r) => r.visti.filter((v) => v.op > soglia).length >= 2);

const VECCHIO = 'Ho chiesto al browser di aprirlo';
const NUOVO = 'Indirizzo copiato';

/** Come `apriNelBrowser` (chat/markdown.ts): l'avviso con «Copia l'indirizzo», che scrive negli appunti e poi dice «Indirizzo copiato». */
function avvisoConCopia(quantoTardaLaCopia: number | null): void {
	avvisa(VECCHIO, INDIRIZZO, {
		azione: {
			nome: 'Copia l’indirizzo',
			fa: () => {
				const dillo = (): void => void avvisa(NUOVO, INDIRIZZO, { dura: 2600 });
				if (quantoTardaLaCopia === null) dillo();
				else setTimeout(dillo, quantoTardaLaCopia);
			}
		}
	});
}
const copia = (): HTMLElement =>
	[...document.querySelectorAll<HTMLElement>('.avviso button')].find((b) =>
		b.textContent?.includes('Copia')
	)!;

async function mostraIlVecchio(quantoTardaLaCopia: number | null): Promise<void> {
	await render(Avvisi);
	avvisoConCopia(quantoTardaLaCopia);
	await expect.poll(() => opacita(document.querySelector('.avviso'))).toBeGreaterThan(0.99);
	await new Promise((r) => setTimeout(r, 500)); // ha finito di entrare, e il suo posto si è assestato
}

for (const [quando, tarda] of [
	['nello stesso gesto (la copia è subito)', null],
	['dopo pochi millisecondi (gli appunti rispondono)', 25],
	['mentre quello esce (gli appunti sono lenti)', 150]
] as const)
	test(`«Copia l’indirizzo» ${quando}: «Indirizzo copiato» entra quando «Ho chiesto…» ha finito di uscire, mai le due scritte insieme`, async () => {
		await mostraIlVecchio(tarda);
		const uscita = durata('--t-uscita');
		expect(uscita, 'il tempo viene dal token').toBe(300);
		const topVecchio = document.querySelector<HTMLElement>('.avviso')!.getBoundingClientRect().top;
		const v = guarda(finito(VECCHIO, NUOVO));
		v.parte();
		await userEvent.click(copia());
		const f = await v.fine;
		expect(insieme(f), 'fotogrammi con i due avvisi tutti e due sopra il 30%').toEqual([]);
		const nuovoSi = f.find((r) => op(r, NUOVO) > 0.05)!;
		const vecchioVia = f.find((r) => r.visti.every((x) => x.titolo !== VECCHIO || x.op < 0.05))!;
		expect(nuovoSi, 'l’avviso nuovo compare').toBeTruthy();
		expect(vecchioVia, 'il vecchio se ne va').toBeTruthy();
		// non prima che il vecchio abbia finito (un fotogramma di tolleranza)
		expect(nuovoSi.t, 'quando compare «Indirizzo copiato»').toBeGreaterThanOrEqual(
			vecchioVia.t - 20
		);
		// e subito dopo, non molto più tardi
		expect(nuovoSi.t - vecchioVia.t, 'quanto dopo che il vecchio è andato').toBeLessThan(300);
		// nasce nel posto dove stava il vecchio
		const dove = f.find((r) => op(r, NUOVO) > 0.05)!.visti.find((x) => x.titolo === NUOVO)!;
		expect(
			Math.abs(dove.top - topVecchio),
			'dove entra (a meno dello scarto dell’entrata)'
		).toBeLessThan(10);
		// niente nel documento prima del tempo: l'avviso nuovo non c'è finché il vecchio è ancora leggibile (non solo trasparente)
		expect(
			f.filter(
				(r) =>
					r.visti.some((x) => x.titolo === NUOVO) &&
					r.visti.some((x) => x.titolo === VECCHIO && x.op > 0.3)
			),
			'un avviso nuovo già nel documento mentre il vecchio è ancora leggibile'
		).toEqual([]);
		// resta uno solo
		expect(document.querySelectorAll('.avviso')).toHaveLength(1);
	});

test('se «Indirizzo copiato» nasce quando il vecchio è già andato, entra subito: non aspetta niente', async () => {
	await mostraIlVecchio(900); // più dei 300 ms dell'uscita
	const v = guarda((r) => r.some((x) => op(x, NUOVO) > 0.95));
	v.parte();
	await userEvent.click(copia());
	const f = await v.fine;
	expect(insieme(f)).toEqual([]);
	// il vecchio se n'è andato quando è nato il nuovo: dal gesto ai ~900 ms ci sono solo 300 ms di uscita e il resto è vuoto
	const quandoNasce = f.find((r) => r.visti.some((x) => x.titolo === NUOVO))!;
	const vecchioVia = f.find((r) => r.visti.every((x) => x.titolo !== VECCHIO))!;
	expect(vecchioVia.t, 'il vecchio se n’è già andato quando nasce il nuovo').toBeLessThan(
		quandoNasce.t
	);
	expect(quandoNasce.t, 'il nuovo nasce appena chiesto (900 ms)').toBeLessThan(1150);
});

test('un avviso che nasce mentre un altro si chiude con la ×, o per il tempo, aspetta anche lui: non solo quello di «Copia»', async () => {
	await render(Avvisi);
	avvisa('Primo avviso', 'Il primo.');
	await expect.poll(() => opacita(document.querySelector('.avviso'))).toBeGreaterThan(0.99);
	await new Promise((r) => setTimeout(r, 500));
	const v = guarda(finito('Primo avviso', 'Secondo avviso'));
	v.parte();
	// la persona chiude il primo e subito arriva un altro (un esito che arriva mentre lo si chiude)
	document.querySelector<HTMLElement>('.avviso__chiudi')!.click();
	setTimeout(() => avvisa('Secondo avviso', 'Il secondo.'), 60);
	const f = await v.fine;
	expect(insieme(f), 'due avvisi leggibili insieme').toEqual([]);
	const nuovoSi = f.find((r) => op(r, 'Secondo avviso') > 0.05)!;
	const vecchioVia = f.find((r) =>
		r.visti.every((x) => x.titolo !== 'Primo avviso' || x.op < 0.05)
	)!;
	expect(nuovoSi.t).toBeGreaterThanOrEqual(vecchioVia.t - 20);
});

test('il quarto avviso: il più vecchio che esce non si legge sotto il nuovo, che entra dopo', async () => {
	await render(Avvisi);
	avvisa('Uno', 'Primo.', { dura: 30_000 });
	await new Promise((r) => setTimeout(r, 100));
	avvisa('Due', 'Secondo.', { dura: 30_000 });
	await new Promise((r) => setTimeout(r, 100));
	avvisa('Tre', 'Terzo.', { dura: 30_000 });
	await expect.poll(() => document.querySelectorAll('.avviso').length).toBe(3);
	await new Promise((r) => setTimeout(r, 800));
	const v = guarda(finito('Uno', 'Quattro'));
	v.parte();
	avvisa('Quattro', 'Quarto.', { dura: 30_000 });
	const f = await v.fine;
	// il più vecchio che esce non si legge insieme al nuovo (che entra dopo), e nessun altro avviso gli sta sopra mentre si legge
	expect(
		f.filter((r) => op(r, 'Uno') > 0.3 && op(r, 'Quattro') > 0.3),
		'fotogrammi con «Uno» (che esce) e «Quattro» (che entra) tutti e due leggibili'
	).toEqual([]);
	const sopra = f.filter((r) => {
		const uno = r.visti.find((x) => x.titolo === 'Uno' && x.op > 0.3);
		return (
			uno && r.visti.some((x) => x.titolo !== 'Uno' && x.op > 0.3 && Math.abs(x.top - uno.top) < 30)
		);
	});
	expect(sopra, 'fotogrammi con un altro avviso leggibile sopra quello che esce').toEqual([]);
	expect(document.querySelectorAll('.avviso')).toHaveLength(3);
});

test('l’avviso esce sfumando soltanto: nessuno spostamento, resta dov’è finché non è sparito (m1)', async () => {
	await render(Avvisi);
	avvisa('Un avviso', 'Che se ne va.');
	await expect.poll(() => opacita(document.querySelector('.avviso'))).toBeGreaterThan(0.99);
	await new Promise((r) => setTimeout(r, 500));
	const top = Math.round(document.querySelector('.avviso')!.getBoundingClientRect().top * 10) / 10;
	const v = guarda((r) => r.length > 3 && r.at(-1)!.visti.length === 0);
	v.parte();
	document.querySelector<HTMLElement>('.avviso__chiudi')!.click();
	const f = await v.fine;
	const uscendo = f.filter((r) => r.visti.length && r.visti[0]!.op < 0.99);
	expect(uscendo.length, 'si vede sfumare').toBeGreaterThan(3);
	expect(
		uscendo.filter((r) => r.visti[0]!.y !== 0),
		'fotogrammi in cui è spostato'
	).toEqual([]);
	expect(
		uscendo.filter((r) => Math.abs(r.visti[0]!.top - top) > 0.5),
		'fotogrammi in cui sta in un altro posto'
	).toEqual([]);
	// l'opacità scende di continuo, a passo costante
	const ops = uscendo.map((r) => r.visti[0]!.op);
	for (let i = 1; i < ops.length; i++) expect(ops[i]!).toBeLessThanOrEqual(ops[i - 1]! + 0.001);
});

test('con meno movimento è lo stesso: entra dopo quello che esce, e nessuno spostamento', async () => {
	radice.setAttribute('data-movimento', 'ridotto');
	await mostraIlVecchio(null);
	const v = guarda(finito(VECCHIO, NUOVO));
	v.parte();
	await userEvent.click(copia());
	const f = await v.fine;
	expect(insieme(f)).toEqual([]);
	const nuovoSi = f.find((r) => op(r, NUOVO) > 0.05)!;
	const vecchioVia = f.find((r) => r.visti.every((x) => x.titolo !== VECCHIO || x.op < 0.05))!;
	expect(nuovoSi.t).toBeGreaterThanOrEqual(vecchioVia.t - 20);
	expect(
		f.filter((r) => r.visti.some((x) => x.y !== 0)),
		'nessuno spostamento'
	).toEqual([]);
});

test('l’attesa viene dal token di uscita: con --t-uscita lungo il nuovo aspetta di più', async () => {
	radice.style.setProperty('--t-uscita', '700ms');
	await mostraIlVecchio(null);
	const v = guarda(finito(VECCHIO, NUOVO));
	v.parte();
	await userEvent.click(copia());
	const f = await v.fine;
	expect(insieme(f)).toEqual([]);
	const nuovoSi = f.find((r) => op(r, NUOVO) > 0.05)!;
	expect(nuovoSi.t, 'compare dopo i 700 ms dell’uscita').toBeGreaterThanOrEqual(700 - 40);
});

test('con la scheda in secondo piano non si aspetta: nessuno guarda, e i timer là si fermano per secondi', async () => {
	await mostraIlVecchio(null);
	Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
	try {
		copia().click();
		await tick();
		await tick();
		expect(
			[...document.querySelectorAll('.avviso__titolo')].map((t) => t.textContent),
			'«Indirizzo copiato» c’è già'
		).toContain(NUOVO);
	} finally {
		Reflect.deleteProperty(document, 'hidden');
	}
});

test('il nuovo avviso non c’è nel documento finché il vecchio esce, e il suo tempo parte quando compare', async () => {
	radice.style.setProperty('--t-avviso', '900ms');
	try {
		await mostraIlVecchio(null);
		const gesto = performance.now();
		copia().click();
		await tick();
		await tick();
		const titoli = (): (string | null)[] =>
			[...document.querySelectorAll('.avviso__titolo')].map((t) => t.textContent);
		expect(titoli(), 'il vecchio sta uscendo').toContain(VECCHIO);
		expect(titoli(), 'il nuovo non c’è ancora').not.toContain(NUOVO);
		await expect.poll(titoli).toContain(NUOVO);
		const nato = performance.now();
		expect(nato - gesto, 'nasce quando il vecchio ha finito').toBeGreaterThan(250);
		await expect.poll(() => !titoli().includes(NUOVO), { timeout: 5000 }).toBe(true);
		expect(performance.now() - nato, 'quanto resta').toBeGreaterThan(800);
	} finally {
		radice.style.removeProperty('--t-avviso');
	}
});

test('al lettore di schermo si annuncia come prima: «Indirizzo copiato» entra una volta sola nella zona che si legge, e il vecchio non vi rientra', async () => {
	await mostraIlVecchio(null);
	const zona = document.querySelector<HTMLElement>('.avvisi[aria-live]')!;
	expect(zona.getAttribute('role')).toBe('status');
	expect(zona.getAttribute('aria-live')).toBe('polite');
	const entrati: string[] = [];
	const osserva = new MutationObserver((voci) => {
		for (const voce of voci)
			for (const n of voce.addedNodes)
				if (n instanceof HTMLElement && n.matches('.avviso'))
					entrati.push(n.querySelector('.avviso__titolo')?.textContent ?? '');
	});
	osserva.observe(zona, { childList: true, subtree: true });
	copia().click();
	await expect.poll(() => entrati.includes(NUOVO)).toBe(true);
	await expect.poll(() => document.querySelectorAll('.avviso')).toHaveLength(1);
	osserva.disconnect();
	expect(entrati, 'gli avvisi entrati nella zona dal gesto in poi').toEqual([NUOVO]);
	// e la zona dice ora il solo avviso nuovo
	expect(zona.textContent).toContain(NUOVO);
	expect(zona.textContent).not.toContain(VECCHIO);
});

test('un secondo clic su «Copia l’indirizzo» mentre il primo avviso sta uscendo non fa nascere un secondo «Indirizzo copiato»: uno solo', async () => {
	await mostraIlVecchio(null);
	const bottone = copia();
	bottone.click();
	await tick();
	await tick();
	// il vecchio sta uscendo e il suo bottone c'è ancora: la persona ci clicca di nuovo
	expect(document.querySelectorAll('.avviso')).toHaveLength(1);
	bottone.click();
	await expect
		.poll(() => [...document.querySelectorAll('.avviso__titolo')].map((t) => t.textContent))
		.toEqual([NUOVO]);
	// e resta uno solo (anche dopo che il tempo del secondo clic sarebbe passato)
	await new Promise((r) => setTimeout(r, 500));
	expect([...document.querySelectorAll('.avviso__titolo')].map((t) => t.textContent)).toEqual([
		NUOVO
	]);
	expect(avvisi.filter((a) => a.titolo === NUOVO)).toHaveLength(1);
});

test('lo stesso avviso detto di nuovo subito dopo che è stato tolto è un avviso nuovo: aspetta che l’altro sia andato e non si raddoppia', async () => {
	await render(Avvisi);
	avvisa('Percorso copiato', '/a/b');
	await expect.poll(() => opacita(document.querySelector('.avviso'))).toBeGreaterThan(0.99);
	const vecchio = String(avvisi[0]!.id);
	togli(avvisi[0]!.id);
	avvisa('Percorso copiato', '/a/b');
	const nodi = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.avviso')];
	await tick();
	await tick();
	// finché il vecchio esce, il nuovo non c'è
	expect(nodi().map((n) => n.dataset.avviso)).toEqual([vecchio]);
	await expect
		.poll(
			() =>
				nodi().length === 1 && nodi()[0]!.dataset.avviso !== vecchio && opacita(nodi()[0]) > 0.95
		)
		.toBe(true);
	expect(avvisi).toHaveLength(1);
});
