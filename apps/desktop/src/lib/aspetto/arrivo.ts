/**
 * L'arrivo di ciò che nasce mentre si guarda (revisione estetica del 07/12/2026, giudizi a P1 e b1; porting dal percorso
 * `sale()` di `app.js`): un turno nuovo, la scheda d'errore, l'esito dopo il passo in corso. Sale di `--spostamento-entrata`
 * e sfuma insieme, in `--t-entrata` con `--curva-entrata`; con meno movimento e con la modalità tranquilla lo spostamento
 * è zero (`sale()` del percorso: `ridotto() ? '0rem'`) e i token danno 200 ms.
 *
 * È un'azione e non una transizione di Svelte (`in:`) perché una transizione `in:` non gira quando il componente nasce con
 * la pagina (`mount` senza `intro`) né per il pezzo che sta alla radice di un componente figlio: il benvenuto e la Casa
 * arrivavano in un fotogramma proprio per questo. L'azione parte al montaggio, sempre, se `quando` lo dice: chi la usa
 * dice se il pezzo nasce adesso (un turno mandato ora) o c'era già (una chat riaperta, che non deve rifare l'arrivo).
 *
 * `dopo`: aspetta, prima di partire, che finisca l'uscita di ciò che c'era (`'uscita'`: `--t-uscita`, il passo che sfuma
 * prima che l'esito arrivi, come nel percorso) o un numero di scatti (`--t-scatto`, l'arrivo a scaglioni); fino a quel
 * momento il pezzo non si vede (`fill: backwards`) ma tiene il suo posto.
 */
import { durata, ridotto, spostamento, token } from './movimento';

export interface OpzioniArrivo {
	/** Il pezzo nasce adesso: se no, nessun arrivo (di serie sì). */
	quando?: boolean;
	/** `'uscita'` aspetta `--t-uscita`; un numero aspetta quanti scatti (`--t-scatto`). */
	dopo?: 'uscita' | number;
}

/** Quanto aspettare, in millisecondi, prima che il pezzo parta. */
export function ritardoDi(nodo: Element, dopo: OpzioniArrivo['dopo']): number {
	if (dopo === undefined) return 0;
	return dopo === 'uscita' ? durata('--t-uscita', nodo) : dopo * durata('--t-scatto', nodo);
}

export function arriva(nodo: HTMLElement, opz: OpzioniArrivo | boolean = true): void {
	const o: OpzioniArrivo = typeof opz === 'boolean' ? { quando: opz } : opz;
	if (o.quando === false || typeof nodo.animate !== 'function') return;
	const su = ridotto() ? 0 : spostamento('--spostamento-entrata', nodo);
	const t = durata('--t-entrata', nodo);
	if (t <= 0) return;
	// la curva dei token è una curva CSS: la applica il browser, qui si passa il testo
	const easing = token('--curva-entrata', nodo) || 'ease';
	const animazione = nodo.animate(
		[
			{ opacity: 0, transform: `translateY(${su}px)` },
			{ opacity: 1, transform: 'none' }
		],
		{ duration: t, delay: ritardoDi(nodo, o.dopo), easing, fill: 'backwards' }
	);
	// finché sale, il pezzo ha un `transform`, e un pezzo con un `transform` è il riferimento di chi dentro è `position: absolute`
	// (i comandi del turno, `.turno__azioni`, stanno in fondo all'esito): nel frattempo andrebbero a finire sotto di lui, e la
	// conversazione, che sta attaccata in fondo, salirebbe di un'altezza di comandi per poi ridiscendere. `data-arriva` li tiene
	// fuori finché dura (aspetto.css): compaiono dove devono, al posto loro.
	nodo.setAttribute('data-arriva', '');
	const finita = () => nodo.removeAttribute('data-arriva');
	animazione.addEventListener('finish', finita);
	animazione.addEventListener('cancel', finita);
}

// ── L'arrivo della pagina: il benvenuto e la Casa, quando l'app si apre ──────────────────────────────────────────────

const scenePassate = new Set<string>();

/**
 * Vero la prima volta che una scena arriva in questa apertura dell'app (il benvenuto, la Casa): chi riapre l'app la vede
 * arrivare, chi cambia chat dopo no. Il percorso fa arrivare la scena a ogni caricamento (`arrivo()` di `app.js`), l'app è
 * una pagina sola che si apre una volta.
 */
export function primaVolta(scena: 'benvenuto' | 'casa'): boolean {
	if (scenePassate.has(scena)) return false;
	scenePassate.add(scena);
	return true;
}

/** Solo per le prove: l'app si riapre. */
export function dimenticaLeScene(): void {
	scenePassate.clear();
}

/**
 * Un pezzo dell'arrivo come lo fa il percorso (`anima()` di `app.js`): se si muove, lo spostamento ha la curva d'entrata e
 * l'opacità una curva più piana (`--curva-dissolvenza`, almeno `--t-dissolvenza`), perché ogni punto sfumi e non salti;
 * se solo appare, la dissolvenza.
 */
function anima(
	el: Element | null | undefined,
	spostato: boolean,
	durataMs: number,
	ritardoMs: number
): void {
	if (!el || typeof el.animate !== 'function') return;
	const dissolvenza = durata('--t-dissolvenza', el);
	const cd = token('--curva-dissolvenza', el) || 'ease';
	const ce = token('--curva-entrata', el) || 'ease';
	const su = spostamento('--spostamento-entrata', el);
	const base = { fill: 'backwards', delay: ritardoMs } as const;
	if (!spostato) {
		el.animate([{ opacity: 0 }, { opacity: 1 }], {
			...base,
			easing: cd,
			duration: Math.max(durataMs, dissolvenza)
		});
		return;
	}
	el.animate([{ transform: `translateY(${ridotto() ? 0 : su}px)` }, { transform: 'none' }], {
		...base,
		easing: ce,
		duration: durataMs
	});
	el.animate([{ opacity: 0 }, { opacity: 1 }], {
		...base,
		easing: cd,
		duration: Math.max(durataMs * 0.8, dissolvenza)
	});
}

/**
 * L'arrivo della Casa (percorso `arrivo()` con `scena === 'casa'`): la barra appare, poi salgono in fila la testata, il
 * saluto con gli esempi, i progetti (e con loro sfuma il confine, #423) e il campo, e la linea appare. Sfalsati di `--t-scatto`; con meno movimento solo
 * dissolvenze. `dove` è la finestra (`.app`): i pezzi si cercano lì.
 */
export function arrivoDellaCasa(dove: ParentNode): void {
	const S = durata('--t-scatto');
	const E = durata('--t-entrata');
	const M = durata('--t-medio');
	const q = (s: string) => dove.querySelector(s);
	anima(q('.barra-titolo'), false, M, 0);
	anima(q('.conversazione__testa'), true, E, S);
	anima(q('.casa__inizio'), true, E, S * 2);
	anima(q('.casa__progetti'), true, E, S * 3);
	anima(q('[data-confine]'), false, E, S * 3); // #423: il confine arriva con i progetti, sfuma e non si sposta
	anima(q('.conversazione__campo'), true, E, S * 6);
	anima(q('section.linea'), false, M, S * 4);
}

/**
 * L'arrivo del benvenuto (percorso `primo.js`, «Il benvenuto»): i pezzi della colonna salgono uno dopo l'altro, in
 * `--t-lungo` con `--curva-arrivo`, sfalsati di `--t-scatto`; la riga in fondo sfuma dopo l'ultimo. Con meno movimento i pezzi
 * non salgono (come nel percorso: restano fermi), la riga sfuma lo stesso.
 */
export function arrivoDelBenvenuto(colonna: HTMLElement, linea: HTMLElement | undefined): void {
	if (typeof colonna.animate !== 'function') return;
	const S = durata('--t-scatto', colonna);
	const L = durata('--t-lungo', colonna);
	const pezzi = [...colonna.children].filter(
		(el): el is HTMLElement => el instanceof HTMLElement && !el.hidden
	);
	if (!ridotto()) {
		const su = spostamento('--spostamento-entrata', colonna);
		const curvaArrivo = token('--curva-arrivo', colonna) || 'ease';
		pezzi.forEach((el, i) =>
			el.animate(
				[
					{ opacity: 0, transform: `translateY(${su}px)` },
					{ opacity: 1, transform: 'none' }
				],
				{
					duration: L,
					easing: curvaArrivo,
					delay: i * S,
					fill: 'backwards'
				}
			)
		);
	}
	linea?.animate([{ opacity: 0 }, { opacity: 1 }], {
		duration: L,
		easing: token('--curva-dissolvenza', colonna) || 'ease',
		delay: pezzi.length * S,
		fill: 'backwards'
	});
}
