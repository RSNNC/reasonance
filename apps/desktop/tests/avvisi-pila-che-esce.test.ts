// La pila degli avvisi quando uno esce (#432/#434, terzo giudizio dell'app: N1 e m2; il disegno, `percorso-v1.8.33`, ha un solo avviso e non dice come si
// comporta una pila). Il posto di un avviso che esce resta suo finché non è uscito del tutto, e se un avviso nuovo lo aspetta, finché il nuovo non è
// entrato: quello che sta sotto si muove una volta sola, in un verso solo, e mai mentre chi sta sopra sfuma (nessuna carta passa sopra un'altra che
// sfuma). Prima («Copia l'indirizzo» con «Archivio delle chat» sotto) quello sotto saliva di 111 px mentre l'avviso sfumava e riscendeva di 71 quando
// entrava «Indirizzo copiato»: su e giù senza che nessuno l'avesse toccato (N1), e saliva sopra la carta che stava ancora sfumando (m2).
import { afterEach, beforeEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import Avvisi from '../src/lib/interfaccia/avvisi/Avvisi.svelte';
import { avvisa, avvisi, togli } from '../src/lib/avvisi.svelte';

const radice = document.documentElement;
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
	Reflect.deleteProperty(document, 'hidden');
});

const attendi = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Opacità come si vede: il prodotto di quelle di tutti gli antenati; 0 se non c'è o non si vede. */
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
}
interface Fotogramma {
	t: number;
	visti: Visto[];
}
/** Un avviso come lo vede la persona: il suo titolo, l'opacità come si vede, dove sta. */
function visto(a: HTMLElement): Visto {
	const r = a.getBoundingClientRect();
	return {
		titolo: a.querySelector('.avviso__titolo')?.textContent?.trim() ?? '',
		op: opacita(a),
		top: Math.round(r.top * 10) / 10,
		bottom: Math.round(r.bottom * 10) / 10
	};
}

/** A ogni fotogramma, per `max` ms dal momento in cui si dice `parte()`: ogni avviso nel documento, con l'opacità come si vede e dove sta. */
function guarda(max: number): { fine: Promise<Fotogramma[]>; parte: () => void } {
	const righe: Fotogramma[] = [];
	let t0 = 0;
	let acceso = false;
	let fine!: (r: Fotogramma[]) => void;
	const promessa = new Promise<Fotogramma[]>((ok) => (fine = ok));
	const f = (): void => {
		if (acceso) {
			righe.push({
				t: Math.round(performance.now() - t0),
				visti: [...document.querySelectorAll<HTMLElement>('.avviso')].map(visto)
			});
		}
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

const ARCHIVIO = 'Archivio delle chat';
const VECCHIO = 'Ho chiesto al browser di aprirlo';
const NUOVO = 'Indirizzo copiato';
const INDIRIZZO = 'http://127.0.0.1:5173/';

const di = (r: Fotogramma, titolo: string): Visto | undefined =>
	r.visti.find((x) => x.titolo === titolo);
/** La serie di `top` di un avviso, un valore per ogni fotogramma in cui c'è. */
const serie = (f: Fotogramma[], titolo: string): number[] =>
	f.flatMap((r) => {
		const v = di(r, titolo);
		return v ? [v.top] : [];
	});
/** Quanto sale e quanto scende in tutto una serie (i passi sotto il decimo di pixel sono rumore di arrotondamento). */
function percorso(ys: number[]): { su: number; giu: number } {
	let su = 0;
	let giu = 0;
	for (let i = 1; i < ys.length; i++) {
		const d = ys[i]! - ys[i - 1]!;
		if (d < -0.15) su -= d;
		else if (d > 0.15) giu += d;
	}
	return { su: +su.toFixed(1), giu: +giu.toFixed(1) };
}
/** Due avvisi che si toccano (i rettangoli si sovrappongono di più di 2 px) mentre tutti e due si vedono (opacità sopra la soglia). */
const siToccano = (f: Fotogramma[], soglia = 0.02): Fotogramma[] =>
	f.filter((r) => {
		const v = r.visti.filter((x) => x.op > soglia);
		for (let i = 0; i < v.length; i++)
			for (let j = i + 1; j < v.length; j++)
				if (Math.min(v[i]!.bottom, v[j]!.bottom) - Math.max(v[i]!.top, v[j]!.top) > 2) return true;
		return false;
	});

/** Gli avvisi nel documento dal più alto al più basso, come stanno alla fine: la pila è assestata se ognuno sta a un passo (`--s-2`) dal precedente. */
function pilaAssestata(): { titoli: string[]; scarti: number[] } {
	const nodi = [...document.querySelectorAll<HTMLElement>('.avviso')].sort(
		(a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top
	);
	const radiceStile = getComputedStyle(radice);
	const passo =
		parseFloat(radiceStile.getPropertyValue('--s-2')) * parseFloat(radiceStile.fontSize);
	return {
		titoli: nodi.map((n) => n.querySelector('.avviso__titolo')?.textContent?.trim() ?? ''),
		scarti: nodi.slice(1).map((n, i) => {
			const sopra = nodi[i]!.getBoundingClientRect();
			return +(n.getBoundingClientRect().top - sopra.bottom - passo).toFixed(1);
		})
	};
}

/** «Archivio delle chat» (come lo dice `AvvisiArchivio.svelte`: resta finché non lo si chiude) con sopra «Ho chiesto al browser di aprirlo» e «Copia l'indirizzo». */
async function pilaConArchivio(quantoTardaLaCopia: number | null = null): Promise<void> {
	await render(Avvisi);
	avvisa(ARCHIVIO, 'Sto leggendo le chat salvate: ci mette qualche secondo.', {
		chiave: 'archivio-avvio',
		dura: Infinity
	});
	await attendi(150);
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
	await expect.poll(() => opacita(document.querySelector('.avviso'))).toBeGreaterThan(0.99);
	await attendi(700); // hanno finito di entrare, e la pila si è assestata
	expect(pilaAssestata().titoli, 'la scena: quello nuovo in cima, l’archivio sotto').toEqual([
		VECCHIO,
		ARCHIVIO
	]);
}
const copia = (): HTMLElement =>
	[...document.querySelectorAll<HTMLElement>('.avviso button')].find((b) =>
		b.textContent?.includes('Copia')
	)!;
const chiudiDi = (titolo: string): HTMLElement =>
	[...document.querySelectorAll<HTMLElement>('.avviso')]
		.find((a) => a.querySelector('.avviso__titolo')?.textContent?.trim() === titolo)!
		.querySelector<HTMLElement>('.avviso__chiudi')!;

for (const [quando, tarda] of [
	['nello stesso gesto', null],
	['dopo pochi millisecondi (gli appunti rispondono)', 25],
	['mentre quello esce (gli appunti sono lenti)', 150]
] as const)
	test(`N1: «Copia l’indirizzo» ${quando}, con «Archivio delle chat» sotto: l’archivio non si muove mentre l’altro esce e si muove una volta sola, verso l’alto, quando entra «Indirizzo copiato»`, async () => {
		await pilaConArchivio(tarda);
		const partenza = di(
			{ t: 0, visti: [...document.querySelectorAll<HTMLElement>('.avviso')].map(visto) },
			ARCHIVIO
		)!.top;
		const v = guarda(1600);
		v.parte();
		await userEvent.click(copia());
		const f = await v.fine;
		const ys = serie(f, ARCHIVIO);
		const { su, giu } = percorso(ys);
		// prima: 111 px su (0-340 ms) e 71 giù (390-640 ms)
		expect(giu, 'quanto scende l’archivio').toBeLessThan(0.5);
		expect(su, 'quanto sale l’archivio, una volta sola').toBeGreaterThan(20);
		expect(su, 'e di quanto: la differenza fra le due altezze, non fino in cima').toBeLessThan(60);
		// mentre «Ho chiesto…» si legge (anche appena) l’archivio sta fermo dov'era
		const mentreEsce = f.filter((r) => (di(r, VECCHIO)?.op ?? 0) > 0.02);
		expect(mentreEsce.length, 'si vede uscire').toBeGreaterThan(5);
		expect(
			mentreEsce.filter((r) => Math.abs(di(r, ARCHIVIO)!.top - partenza) > 0.5),
			'fotogrammi in cui l’archivio si è mosso mentre l’altro esce'
		).toEqual([]);
		// e non si legge mai una carta sull'altra
		expect(
			siToccano(f).map((r) => r.t),
			'fotogrammi con due avvisi che si toccano'
		).toEqual([]);
		// alla fine «Indirizzo copiato» sta in cima e l'archivio a un passo sotto
		const fine = pilaAssestata();
		expect(fine.titoli).toEqual([NUOVO, ARCHIVIO]);
		expect(
			fine.scarti.map(Math.abs).every((s) => s < 1),
			`scarti dal passo ${fine.scarti}`
		).toBe(true);
	});

test('m2: la × su un avviso con un altro sotto: quello sotto sale solo dopo che il primo è sfumato, una volta sola, e non gli passa mai sopra', async () => {
	await pilaConArchivio();
	const partenza = visto(document.querySelectorAll<HTMLElement>('.avviso')[1]!).top;
	const cima = visto(document.querySelectorAll<HTMLElement>('.avviso')[0]!).top;
	const v = guarda(1300);
	v.parte();
	chiudiDi(VECCHIO).click();
	const f = await v.fine;
	const { su, giu } = percorso(serie(f, ARCHIVIO));
	expect(giu, 'quanto scende').toBeLessThan(0.5);
	expect(su, 'quanto sale, una volta sola').toBeGreaterThan(80);
	// finché «Ho chiesto…» si legge, anche appena, l'archivio non si muove (prima: saliva da 187 a 116 nei 300 ms dell'uscita)
	const mentreSfuma = f.filter((r) => (di(r, VECCHIO)?.op ?? 0) > 0.02);
	expect(mentreSfuma.length, 'si vede sfumare').toBeGreaterThan(5);
	expect(
		mentreSfuma.filter((r) => Math.abs(di(r, ARCHIVIO)!.top - partenza) > 0.5),
		'fotogrammi in cui l’archivio si è mosso mentre l’altro sfuma'
	).toEqual([]);
	expect(
		siToccano(f).map((r) => r.t),
		'fotogrammi con due avvisi che si toccano'
	).toEqual([]);
	// poi sale al posto di prima, il primo
	expect(pilaAssestata().titoli).toEqual([ARCHIVIO]);
	expect(Math.abs(visto(document.querySelector<HTMLElement>('.avviso')!).top - cima)).toBeLessThan(
		0.5
	);
});

test('la × su quello di mezzo di tre: quello in cima non si muove, quello in fondo sale dopo la sfumatura, una volta sola', async () => {
	await render(Avvisi);
	avvisa('Fondo', 'Il più vecchio.', { dura: Infinity });
	await attendi(120);
	avvisa('Mezzo', 'Quello che si chiude.', { dura: Infinity });
	await attendi(120);
	avvisa('Cima', 'Il più nuovo.', { dura: Infinity });
	await expect.poll(() => document.querySelectorAll('.avviso').length).toBe(3);
	await attendi(800);
	const prima = pilaAssestata();
	expect(prima.titoli).toEqual(['Cima', 'Mezzo', 'Fondo']);
	const tops = Object.fromEntries(
		[...document.querySelectorAll<HTMLElement>('.avviso')].map((a) => [
			a.querySelector('.avviso__titolo')!.textContent!.trim(),
			visto(a).top
		])
	);
	const v = guarda(1300);
	v.parte();
	chiudiDi('Mezzo').click();
	const f = await v.fine;
	expect(percorso(serie(f, 'Cima')), 'quello in cima').toEqual({ su: 0, giu: 0 });
	const fondo = percorso(serie(f, 'Fondo'));
	expect(fondo.giu, 'quanto scende il fondo').toBeLessThan(0.5);
	expect(fondo.su, 'quanto sale il fondo, una volta sola').toBeGreaterThan(20);
	const mentreSfuma = f.filter((r) => (di(r, 'Mezzo')?.op ?? 0) > 0.02);
	expect(
		mentreSfuma.filter((r) => Math.abs(di(r, 'Fondo')!.top - tops['Fondo']!) > 0.5),
		'fotogrammi in cui il fondo si è mosso mentre quello di mezzo sfuma'
	).toEqual([]);
	expect(siToccano(f).map((r) => r.t)).toEqual([]);
	expect(pilaAssestata().titoli).toEqual(['Cima', 'Fondo']);
	expect(pilaAssestata().scarti.every((s) => Math.abs(s) < 1)).toBe(true);
});

test('la × e subito un avviso nuovo (un esito che arriva mentre lo si chiude): quello sotto si muove una volta sola', async () => {
	await pilaConArchivio();
	const v = guarda(1600);
	v.parte();
	chiudiDi(VECCHIO).click();
	setTimeout(() => avvisa(NUOVO, INDIRIZZO, { dura: 30_000 }), 60);
	const f = await v.fine;
	const { su, giu } = percorso(serie(f, ARCHIVIO));
	expect(giu, 'quanto scende l’archivio').toBeLessThan(0.5);
	expect(su, 'quanto sale l’archivio, una volta sola').toBeGreaterThan(20);
	expect(su).toBeLessThan(60);
	expect(
		siToccano(f).map((r) => r.t),
		'fotogrammi con due avvisi che si toccano'
	).toEqual([]);
	expect(pilaAssestata().titoli).toEqual([NUOVO, ARCHIVIO]);
});

test('il tempo scade e nasce un avviso mentre quello esce: quello sotto non va su e giù', async () => {
	await render(Avvisi);
	avvisa(ARCHIVIO, 'Sto leggendo le chat salvate.', { dura: Infinity });
	await attendi(150);
	// il tempo di questo avviso è breve: scade da solo
	radice.style.setProperty('--t-avviso', '700ms');
	try {
		avvisa(VECCHIO, INDIRIZZO);
		await expect.poll(() => opacita(document.querySelector('.avviso'))).toBeGreaterThan(0.99);
		const v = guarda(2200);
		v.parte();
		// quando il tempo scade e comincia l'uscita, ne nasce un altro
		await expect
			.poll(() => document.querySelector('.avviso[data-esce]') !== null, { timeout: 4000 })
			.toBe(true);
		avvisa(NUOVO, undefined, { dura: 30_000 }); // più basso del vecchio: quello sotto sale di quella differenza
		const f = await v.fine;
		const { su, giu } = percorso(serie(f, ARCHIVIO));
		expect(giu, 'quanto scende l’archivio').toBeLessThan(0.5);
		expect(su, 'quanto sale l’archivio, una volta sola').toBeGreaterThan(8);
		expect(siToccano(f).map((r) => r.t)).toEqual([]);
		expect(pilaAssestata().titoli).toEqual([NUOVO, ARCHIVIO]);
	} finally {
		radice.style.removeProperty('--t-avviso');
	}
});

test('il nuovo avviso è più alto di quello che esce: quello sotto si muove una volta sola, verso il basso', async () => {
	await render(Avvisi);
	avvisa(ARCHIVIO, 'Sto leggendo le chat salvate.', { dura: Infinity });
	await attendi(150);
	avvisa('Fatto', undefined, { dura: Infinity });
	await expect.poll(() => opacita(document.querySelector('.avviso'))).toBeGreaterThan(0.99);
	await attendi(700);
	const v = guarda(1600);
	v.parte();
	chiudiDi('Fatto').click();
	setTimeout(
		() =>
			avvisa('Un avviso più lungo', 'Con una riga di spiegazione e un comando per rimediare.', {
				dura: 30_000,
				azione: { nome: 'Riprova', fa: () => undefined }
			}),
		40
	);
	const f = await v.fine;
	const { su, giu } = percorso(serie(f, ARCHIVIO));
	expect(su, 'quanto sale l’archivio').toBeLessThan(0.5);
	expect(giu, 'quanto scende l’archivio, una volta sola').toBeGreaterThan(10);
	expect(pilaAssestata().titoli).toEqual(['Un avviso più lungo', ARCHIVIO]);
	expect(pilaAssestata().scarti.every((s) => Math.abs(s) < 1)).toBe(true);
});

test('l’avviso che aspettava viene tolto prima di entrare: quello sotto sale al posto lasciato libero, dopo la sfumatura', async () => {
	await pilaConArchivio();
	const cima = visto(document.querySelectorAll<HTMLElement>('.avviso')[0]!).top;
	const v = guarda(1300);
	v.parte();
	chiudiDi(VECCHIO).click();
	const toglila = avvisa(NUOVO, INDIRIZZO, { dura: 30_000 });
	setTimeout(toglila, 120); // se ne va prima di essere entrato
	const f = await v.fine;
	const { su, giu } = percorso(serie(f, ARCHIVIO));
	expect(giu, 'quanto scende l’archivio').toBeLessThan(0.5);
	expect(su, 'quanto sale l’archivio, una volta sola').toBeGreaterThan(80);
	const partenza = f[0]!.visti.find((x) => x.titolo === ARCHIVIO)!.top;
	expect(
		f.filter(
			(r) => (di(r, VECCHIO)?.op ?? 0) > 0.02 && Math.abs(di(r, ARCHIVIO)!.top - partenza) > 0.5
		),
		'fotogrammi in cui l’archivio si è mosso mentre l’altro sfuma'
	).toEqual([]);
	expect(
		f.filter((r) => r.visti.some((x) => x.titolo === NUOVO)),
		'l’avviso tolto non è mai entrato'
	).toEqual([]);
	expect(pilaAssestata().titoli).toEqual([ARCHIVIO]);
	expect(Math.abs(visto(document.querySelector<HTMLElement>('.avviso')!).top - cima)).toBeLessThan(
		0.5
	);
});

test('con meno movimento è lo stesso: nessun su e giù, e la pila si assesta', async () => {
	radice.setAttribute('data-movimento', 'ridotto');
	await pilaConArchivio();
	const v = guarda(1500);
	v.parte();
	await userEvent.click(copia());
	const f = await v.fine;
	const { su, giu } = percorso(serie(f, ARCHIVIO));
	expect(giu, 'quanto scende l’archivio').toBeLessThan(0.5);
	expect(su, 'quanto sale l’archivio, una volta sola').toBeGreaterThan(20);
	expect(siToccano(f).map((r) => r.t)).toEqual([]);
	expect(pilaAssestata().titoli).toEqual([NUOVO, ARCHIVIO]);
	expect(pilaAssestata().scarti.every((s) => Math.abs(s) < 1)).toBe(true);
});

test('con la scheda in secondo piano il nuovo non aspetta, ma la pila si assesta lo stesso: nessun buco e nessuna carta sull’altra', async () => {
	await pilaConArchivio();
	Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
	copia().click();
	await expect
		.poll(() => [...document.querySelectorAll('.avviso__titolo')].map((t) => t.textContent))
		.toContain(NUOVO);
	Reflect.deleteProperty(document, 'hidden');
	await attendi(1200);
	expect(pilaAssestata().titoli).toEqual([NUOVO, ARCHIVIO]);
	expect(pilaAssestata().scarti.every((s) => Math.abs(s) < 1)).toBe(true);
});

test('il quarto avviso: la pila scivola una volta sola, quando entra il nuovo, non prima', async () => {
	await render(Avvisi);
	avvisa('Uno', 'Primo.', { dura: 30_000 });
	await attendi(100);
	avvisa('Due', 'Secondo.', { dura: 30_000 });
	await attendi(100);
	avvisa('Tre', 'Terzo.', { dura: 30_000 });
	await expect.poll(() => document.querySelectorAll('.avviso').length).toBe(3);
	await attendi(800);
	const v = guarda(1800);
	v.parte();
	avvisa('Quattro', 'Quarto.', { dura: 30_000 });
	const f = await v.fine;
	for (const titolo of ['Due', 'Tre']) {
		const { su, giu } = percorso(serie(f, titolo));
		expect(su, `quanto sale «${titolo}»`).toBeLessThan(0.5);
		expect(giu, `quanto scende «${titolo}», una volta sola`).toBeGreaterThan(20);
	}
	// «Due» e «Tre» non si muovono finché «Uno» si legge: la pila scivola quando entra «Quattro»
	const mentreEsce = f.filter((r) => (di(r, 'Uno')?.op ?? 0) > 0.02);
	expect(mentreEsce.length).toBeGreaterThan(3);
	const treFerma = di(mentreEsce[0]!, 'Tre')!.top;
	expect(
		mentreEsce.filter((r) => Math.abs((di(r, 'Tre')?.top ?? treFerma) - treFerma) > 0.5),
		'fotogrammi in cui «Tre» si è mosso mentre «Uno» esce'
	).toEqual([]);
	expect(pilaAssestata().titoli).toEqual(['Quattro', 'Tre', 'Due']);
});

test('togli un avviso già uscito e la pila resta com’è: nessuno spostamento a vuoto', async () => {
	await pilaConArchivio();
	togli(avvisi.find((a) => a.titolo === VECCHIO)!.id);
	await attendi(1000);
	expect(pilaAssestata().titoli).toEqual([ARCHIVIO]);
	const top = visto(document.querySelector<HTMLElement>('.avviso')!).top;
	const v = guarda(500);
	v.parte();
	const f = await v.fine;
	expect(percorso(serie(f, ARCHIVIO))).toEqual({ su: 0, giu: 0 });
	expect(serie(f, ARCHIVIO).every((y) => Math.abs(y - top) < 0.5)).toBe(true);
});

test('due × una dopo l’altra, in fretta: ognuno sfuma sul posto, nessuno si muove né passa sopra l’altro, e alla fine la pila è vuota', async () => {
	await pilaConArchivio();
	const v = guarda(1200);
	v.parte();
	chiudiDi(VECCHIO).click();
	await attendi(60);
	chiudiDi(ARCHIVIO).click();
	const f = await v.fine;
	expect(percorso(serie(f, ARCHIVIO)), 'quello sotto non si muove').toEqual({ su: 0, giu: 0 });
	expect(percorso(serie(f, VECCHIO)), 'quello sopra non si muove').toEqual({ su: 0, giu: 0 });
	expect(
		siToccano(f).map((r) => r.t),
		'fotogrammi con due avvisi che si toccano'
	).toEqual([]);
	expect(document.querySelectorAll('.avviso'), 'alla fine non resta nessuno').toHaveLength(0);
});

test('Esc due volte in fretta: chiude il più nuovo e poi l’altro, ognuno sul posto, senza spostamenti', async () => {
	await pilaConArchivio();
	const v = guarda(1200);
	v.parte();
	await userEvent.keyboard('{Escape}');
	await attendi(50);
	await userEvent.keyboard('{Escape}');
	const f = await v.fine;
	expect(percorso(serie(f, ARCHIVIO)), 'quello sotto non si muove').toEqual({ su: 0, giu: 0 });
	expect(
		siToccano(f).map((r) => r.t),
		'fotogrammi con due avvisi che si toccano'
	).toEqual([]);
	expect(document.querySelectorAll('.avviso'), 'alla fine non resta nessuno').toHaveLength(0);
});
