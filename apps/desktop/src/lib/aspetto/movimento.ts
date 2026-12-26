/**
 * Il movimento del design system (porting, PIANO §2.5). I tempi e le curve stanno nei token (`token.css`: `--t-*`,
 * `--curva-*`) e si leggono qui al momento in cui servono, così valgono sempre quelli di adesso: con meno movimento (dal
 * sistema o dalle Impostazioni) e con la modalità tranquilla i token stessi diventano più brevi e lo spostamento zero.
 * Meno movimento è un ripiego, non una soppressione: le entrate diventano dissolvenze brevi, ciò che cambia posto si
 * sposta e basta.
 *
 * Le curve `cubic-bezier` diventano funzioni con l'algoritmo dei browser (Newton-Raphson con il ripiego per bisezione,
 * lo stesso di WebKit e di Firefox), senza dipendenze.
 */

const radice = (): Element => document.documentElement;

/** La persona ha chiesto meno movimento: dal sistema, dalle Impostazioni, o con la modalità tranquilla. */
export function ridotto(): boolean {
	const r = radice() as HTMLElement;
	return (
		r.dataset.movimento === 'ridotto' ||
		r.hasAttribute('data-tranquilla') ||
		globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
	);
}

/** Il valore di un token, letto adesso (vuoto se non c'è). */
export function token(nome: string, el: Element = radice()): string {
	return getComputedStyle(el).getPropertyValue(nome).trim();
}

/** Una durata CSS («150ms», «0.3s») in millisecondi; 0 se non si capisce. */
export function inMillisecondi(valore: string): number {
	const m = /^(-?\d*\.?\d+)\s*(ms|s)$/.exec(valore.trim());
	if (!m) return 0;
	return Number(m[1]) * (m[2] === 's' ? 1000 : 1);
}

/** La durata di un tempo del disegno (`--t-breve`, `--t-entrata`…), in millisecondi, quella che vale adesso. */
export function durata(nome: string, el?: Element): number {
	return inMillisecondi(token(nome, el));
}

/** Uno spostamento del disegno (`--spostamento-entrata`…) in pixel, alla misura del testo di adesso. */
export function spostamento(nome: string, el: Element = radice()): number {
	const v = token(nome, el);
	const m = /^(-?\d*\.?\d+)(rem|px)?$/.exec(v);
	if (!m) return 0;
	const n = Number(m[1]);
	return m[2] === 'rem' ? n * parseFloat(getComputedStyle(radice()).fontSize) : n;
}

/** La funzione di una curva `cubic-bezier(x1, y1, x2, y2)`: dal tempo (0-1) all'avanzamento. */
export function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
	const cx = 3 * x1;
	const bx = 3 * (x2 - x1) - cx;
	const ax = 1 - cx - bx;
	const cy = 3 * y1;
	const by = 3 * (y2 - y1) - cy;
	const ay = 1 - cy - by;
	const x = (t: number) => ((ax * t + bx) * t + cx) * t;
	const y = (t: number) => ((ay * t + by) * t + cy) * t;
	const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
	const risolvi = (v: number) => {
		let t = v;
		for (let i = 0; i < 8; i++) {
			const e = x(t) - v;
			if (Math.abs(e) < 1e-6) return t;
			const d = dx(t);
			if (Math.abs(d) < 1e-6) break;
			t -= e / d;
		}
		let a = 0;
		let b = 1;
		t = v;
		while (a < b) {
			const e = x(t);
			if (Math.abs(e - v) < 1e-6) return t;
			if (v > e) a = t;
			else b = t;
			t = (b - a) / 2 + a;
			if (b - a < 1e-7) break;
		}
		return t;
	};
	return (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : y(risolvi(t)));
}

/** Le parole chiave delle curve CSS, come le definisce la specifica. */
const PAROLE: Record<string, [number, number, number, number]> = {
	ease: [0.25, 0.1, 0.25, 1],
	'ease-in': [0.42, 0, 1, 1],
	'ease-out': [0, 0, 0.58, 1],
	'ease-in-out': [0.42, 0, 0.58, 1]
};

/** Una curva CSS («cubic-bezier(…)», «ease», «linear») come funzione; lineare se non si capisce. */
export function curvaDa(valore: string): (t: number) => number {
	const v = valore.trim();
	if (v === 'linear' || v === '') return (t) => t;
	const p = PAROLE[v];
	if (p) return bezier(...p);
	const m = /^cubic-bezier\(\s*([^)]+)\)$/.exec(v);
	if (m) {
		const n = m[1]!.split(',').map(Number);
		if (n.length === 4 && n.every(Number.isFinite)) return bezier(n[0]!, n[1]!, n[2]!, n[3]!);
	}
	return (t) => t;
}

/** La curva di un token del disegno (`--curva-entrata`…), quella che vale adesso. */
export function curva(nome: string, el?: Element): (t: number) => number {
	return curvaDa(token(nome, el));
}

/**
 * FLIP (§15): una cosa che ha cambiato posto scorre da dov'era (`prima`, misurato prima del cambio) a dove sta. Con meno
 * movimento si sposta e basta. Tempo e curva dai token (`--t-medio`, `--curva-standard`), o quelli chiesti.
 */
export function scorriDaDovEra(
	el: HTMLElement,
	prima: DOMRect,
	opzioni: { tempo?: string; curva?: string } = {}
): Animation | null {
	if (ridotto() || typeof el.animate !== 'function') return null;
	const dopo = el.getBoundingClientRect();
	const dx = prima.left - dopo.left;
	const dy = prima.top - dopo.top;
	if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return null;
	const ms = durata(opzioni.tempo ?? '--t-medio', el);
	if (ms <= 0) return null;
	return el.animate(
		[{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
		{ duration: ms, easing: token(opzioni.curva ?? '--curva-standard', el) || 'ease' }
	);
}

/**
 * La lista che scende in fondo nello stesso tempo e con la stessa curva di ciò che le è appena arrivato (la riga del cambio d'AI, #345): scorrere da sé
 * con `smooth` durava ~500 ms, saltare di colpo spostava tutta la chat in un fotogramma (`percorso-v1.8.45`, misure/mv-6, mv-7). Tempo e curva dai token;
 * con meno movimento si salta in fondo. Chi legge più su non si tocca (lo decide chi chiama).
 */
export function scendiInFondo(
	el: HTMLElement,
	opzioni: { tempo?: string; curva?: string } = {}
): void {
	const da = el.scrollTop;
	const a = el.scrollHeight - el.clientHeight;
	const ms = durata(opzioni.tempo ?? '--t-medio', el);
	if (ridotto() || !ms || a <= da) {
		el.scrollTop = a;
		return;
	}
	const f = curva(opzioni.curva ?? '--curva-entrata', el);
	const t0 = performance.now();
	const passo = (adesso: number) => {
		const k = Math.min(1, (adesso - t0) / ms);
		el.scrollTop = da + (el.scrollHeight - el.clientHeight - da) * f(k);
		if (k < 1) requestAnimationFrame(passo);
	};
	requestAnimationFrame(passo);
}

/**
 * La lista resta attaccata in fondo mentre qualcosa nasce o se ne va dentro di lei (#345): la riga del cambio d'AI che cresce, la carta «Resta poco» che si chiude, la riga
 * di un cambio annullato. A ogni fotogramma si riporta in fondo, per `ms`: ciò che sta sopra segue il movimento di ciò che cambia, e la lista non sale per un
 * fotogramma (il browser la riporta su quando l'altezza cala) per poi riscendere (giudizio dell'app, 9). Con meno movimento si porta in fondo una volta.
 */
export function tieniInFondo(el: HTMLElement, ms: number): void {
	const fine = performance.now() + (ridotto() ? 0 : ms);
	const passo = () => {
		el.scrollTop = el.scrollHeight - el.clientHeight;
		if (performance.now() < fine) requestAnimationFrame(passo);
	};
	requestAnimationFrame(passo);
}

/**
 * La lista scende fino in fondo in `ms` con `--curva-entrata`, seguendo il fondo se cambia (il turno nuovo di «Ferma e manda ora», #396: nel disegno `inFondo(--t-breve)`;
 * lo scorrimento morbido del browser dura più del gesto). Con meno movimento ci va subito.
 */
export function scendiIn(el: HTMLElement, ms: number): void {
	if (ridotto() || ms <= 0) {
		el.scrollTop = el.scrollHeight - el.clientHeight;
		return;
	}
	const da = el.scrollTop;
	const t0 = performance.now();
	const c = curva('--curva-entrata', el);
	const passo = () => {
		const p = Math.min(1, (performance.now() - t0) / ms);
		el.scrollTop = da + (el.scrollHeight - el.clientHeight - da) * c(p);
		if (p < 1) requestAnimationFrame(passo);
	};
	requestAnimationFrame(passo);
}

/**
 * Scorre `el` di `delta` pixel in `--t-entrata` con `--curva-entrata`, invece di saltare (n2 del secondo giudizio di #398: all'arrivo di «Fatto», dove scorre la colonna intera, la
 * finestra saltava di 476 px in un fotogramma). Non oltre il fondo; con meno movimento, di colpo. Torna quando ha finito.
 */
export function scorriDi(el: HTMLElement, delta: number): void {
	const da = el.scrollTop;
	const a = Math.max(0, Math.min(da + delta, el.scrollHeight - el.clientHeight));
	const ms = durata('--t-entrata', el);
	if (ridotto() || ms <= 0 || Math.abs(a - da) < 24) {
		el.scrollTop = a;
		return;
	}
	const c = curva('--curva-entrata', el);
	const t0 = performance.now();
	const passo = () => {
		const p = Math.min(1, (performance.now() - t0) / ms);
		el.scrollTop = da + (a - da) * c(p);
		if (p < 1) requestAnimationFrame(passo);
	};
	requestAnimationFrame(passo);
}
