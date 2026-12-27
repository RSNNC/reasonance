/**
 * L'arrivo di ciò che nasce mentre si guarda (revisione estetica del 07/12/2026, giudizi a P1 e b1; porting dal percorso
 * `sale()` di `app.js`): un turno nuovo, la scheda d'errore, l'esito dopo il passo in corso. Sale di `--spostamento-entrata` in
 * `--t-entrata` con `--curva-entrata`, e **a parte** sfuma: l'opacità ha la sua durata, `max(0,8 × la durata, --t-dissolvenza)`, e la
 * sua curva, `--curva-dissolvenza`, più piane dello spostamento, perché ogni punto sfumi e non salti (#434: con l'opacità e lo spostamento
 * insieme nella stessa curva ogni punto passava in 120 ms, nel disegno in 166). È la regola di `anima()` e di `entra()`, qui di ogni
 * arrivo. Con meno movimento e con la modalità tranquilla lo spostamento è zero e restano le dissolvenze.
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
	/**
	 * Il pezzo prende il posto di uno che se n'è andato nello stesso punto (il turno di «Ferma e manda ora», #396: `percorso-v1.8.47`, `parte()` del disegno):
	 * sfuma in `--t-breve`, senza salire. Se no, sale e sfuma come ogni arrivo.
	 */
	soloSfuma?: boolean;
	/**
	 * Ciò che nasce a turno finito quando il turno è stato fermato da «Ferma e manda ora» (#396, `chiudiTurno(..., {rapido})` del disegno): aspetta `--t-rapido` (il passo sfuma
	 * in `--t-rapido`) e sale in `--t-breve`, invece di `--t-uscita` e `--t-entrata`.
	 */
	rapido?: boolean;
	/**
	 * Il fuoco che entra nel pezzo lo fa arrivare subito (`rivela`, di serie sì: ciò che è tagliato si vede). La carta della chiave (#398) prende il fuoco da sé appena arriva, e
	 * il fuoco di un campo di testo è sempre «da tastiera»: con la rivelazione l'arrivo finiva in un fotogramma e la carta compariva intera, senza salire né sfumare.
	 */
	rivela?: boolean;
}

/** Quanto aspettare, in millisecondi, prima che il pezzo parta. */
export function ritardoDi(nodo: Element, dopo: OpzioniArrivo['dopo']): number {
	if (dopo === undefined) return 0;
	return dopo === 'uscita' ? durata('--t-uscita', nodo) : dopo * durata('--t-scatto', nodo);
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
): Animation[] {
	if (!el || typeof el.animate !== 'function') return [];
	const dissolvenza = durata('--t-dissolvenza', el);
	const cd = token('--curva-dissolvenza', el) || 'ease';
	const ce = token('--curva-entrata', el) || 'ease';
	const su = spostamento('--spostamento-entrata', el);
	const base = { fill: 'backwards', delay: ritardoMs } as const;
	if (!spostato)
		return [
			el.animate([{ opacity: 0 }, { opacity: 1 }], {
				...base,
				easing: cd,
				duration: Math.max(durataMs, dissolvenza)
			})
		];
	return [
		el.animate([{ transform: `translateY(${ridotto() ? 0 : su}px)` }, { transform: 'none' }], {
			...base,
			easing: ce,
			duration: durataMs
		}),
		el.animate([{ opacity: 0 }, { opacity: 1 }], {
			...base,
			easing: cd,
			duration: Math.max(durataMs * 0.8, dissolvenza)
		})
	];
}

export function arriva(nodo: HTMLElement, opz: OpzioniArrivo | boolean = true): void {
	const o: OpzioniArrivo = typeof opz === 'boolean' ? { quando: opz } : opz;
	if (o.quando === false || typeof nodo.animate !== 'function') return;
	const t = durata(o.soloSfuma || o.rapido ? '--t-breve' : '--t-entrata', nodo);
	if (t <= 0) return;
	// lo spostamento e l'opacità sono due animazioni, ognuna con la sua durata e la sua curva (`anima`, sopra). Il turno di «Ferma e manda ora» (`soloSfuma`) sfuma e basta,
	// in `--t-breve` (la dissolvenza minima di `anima` sarebbe più lunga: nel disegno `parte()` sfuma in `--t-breve`)
	const animazioni = o.soloSfuma
		? [
				nodo.animate([{ opacity: 0 }, { opacity: 1 }], {
					fill: 'backwards',
					delay: ritardoDi(nodo, o.dopo),
					easing: token('--curva-dissolvenza', nodo) || 'ease',
					duration: t
				})
			]
		: o.rapido
			? // «Ferma e manda ora»: sale e sfuma nello stesso tempo (`--t-breve`), come `el.animate(sale(), {duration: --t-breve})` del disegno: la dissolvenza minima di `anima` sarebbe il doppio
				[
					nodo.animate(
						[
							{
								transform: `translateY(${ridotto() ? 0 : spostamento('--spostamento-entrata', nodo)}px)`
							},
							{ transform: 'none' }
						],
						{
							fill: 'backwards',
							delay: durata('--t-rapido', nodo),
							easing: token('--curva-entrata', nodo) || 'ease',
							duration: t
						}
					),
					nodo.animate([{ opacity: 0 }, { opacity: 1 }], {
						fill: 'backwards',
						delay: durata('--t-rapido', nodo),
						easing: token('--curva-dissolvenza', nodo) || 'ease',
						duration: t
					})
				]
			: anima(nodo, true, t, ritardoDi(nodo, o.dopo));
	// finché sale, il pezzo ha un `transform`, e un pezzo con un `transform` è il riferimento di chi dentro è `position: absolute`
	// (i comandi del turno, `.turno__azioni`, stanno in fondo all'esito): nel frattempo andrebbero a finire sotto di lui, e la
	// conversazione, che sta attaccata in fondo, salirebbe di un'altezza di comandi per poi ridiscendere. `data-arriva` li tiene
	// fuori finché dura (aspetto.css): compaiono dove devono, al posto loro.
	nodo.setAttribute('data-arriva', '');
	// il fuoco da tastiera che entra nel pezzo lo fa arrivare subito: ciò che è tagliato si vede (il fuoco rivela). Quello del
	// puntatore no: col clic il pezzo è già in vista, e un salto fra la pressione e il rilascio farebbe cadere il clic accanto (#438)
	const rivela = (e: FocusEvent) => {
		if (!(e.target instanceof Element) || !e.target.matches(':focus-visible')) return;
		for (const a of animazioni) a.finish();
		nodo.removeAttribute('data-arriva');
	};
	if (o.rivela !== false) nodo.addEventListener('focusin', rivela);
	void Promise.allSettled(animazioni.map((a) => a.finished)).then(() => {
		nodo.removeEventListener('focusin', rivela);
		nodo.removeAttribute('data-arriva');
	});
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
 * L'arrivo della Casa (percorso `arrivo()` con `scena === 'casa'`): la barra appare, poi salgono in fila la testata, il
 * saluto con gli esempi, i progetti (e con loro sfuma il confine, #423) e il campo, e la linea appare. Sfalsati di `--t-scatto`; con meno movimento solo
 * dissolvenze. `dove` è la finestra (`.app`): i pezzi si cercano lì.
 *
 * `conProgetto` (#426, la casa col progetto): a destra non ci sono i progetti ma il risultato, e arriva come nel percorso (`arrivo()` con la
 * scena `nuovo`): la testata del risultato appare, la pagina arriva da `scale(0.985)` con `--curva-arrivo` e il confine con loro.
 */
export function arrivoDellaCasa(dove: ParentNode, { conProgetto = false } = {}): void {
	const S = durata('--t-scatto');
	const E = durata('--t-entrata');
	const M = durata('--t-medio');
	const q = (s: string) => dove.querySelector(s);
	anima(q('.barra-titolo'), false, M, 0);
	anima(q('.conversazione__testa'), true, E, S);
	anima(q('.casa__inizio'), true, E, S * 2);
	if (conProgetto) risultatoCheArriva(dove, { telefono: false, ritardo: S * 2, pagina: true });
	else anima(q('.casa__progetti'), true, E, S * 3);
	anima(q('[data-confine]'), false, E, S * 3); // #423: il confine arriva con la parte destra (i progetti, o il risultato), sfuma e non si sposta
	anima(q('.conversazione__campo'), true, E, S * 6);
	anima(q('section.linea'), false, M, S * 4);
}

/**
 * Il risultato del progetto che arriva (#426; percorso `versoIlProgetto` e `arrivo()`): la testata appare, la pagina arriva da
 * `scale(0.985)` con `--curva-arrivo` e il comando «Mostra solo la chat» appare dopo di loro. Al telefono la pagina non è in vista:
 * arrivano «La pagina» nella testata e il progetto in figurina, che sale. Con meno movimento solo dissolvenze.
 */
export function risultatoCheArriva(
	dove: ParentNode,
	{
		telefono,
		ritardo = 0,
		pagina = false
	}: { telefono: boolean; ritardo?: number; pagina?: boolean }
): void {
	const S = durata('--t-scatto');
	const E = durata('--t-entrata');
	const L = durata('--t-lungo');
	const D = durata('--t-dissolvenza');
	const cd = token('--curva-dissolvenza') || 'ease';
	const q = (s: string) => dove.querySelector(s);
	const appare = (el: Element | null | undefined, durataMs: number, delay: number) =>
		el?.animate?.([{ opacity: 0 }, { opacity: 1 }], {
			fill: 'backwards',
			easing: cd,
			duration: durataMs,
			delay
		});
	if (telefono) {
		appare(q('.conversazione__testa [data-apri-anteprima]'), D, ritardo);
		// la figurina arriva `--t-breve` dopo: il saluto, che scivola giù di oltre 200 px, prima le passava attraverso (giudizio dell'app M1, percorso v1.8.31)
		const figurina = q('[data-tessera-progetto]');
		const dopoIlSaluto = ritardo + durata('--t-breve');
		appare(figurina, E, dopoIlSaluto);
		if (!ridotto() && figurina?.animate)
			figurina.animate(
				[
					{ transform: `translateY(${spostamento('--spostamento-entrata')}px)` },
					{ transform: 'none' }
				],
				{
					duration: E,
					delay: dopoIlSaluto,
					easing: token('--curva-entrata') || 'ease',
					fill: 'backwards'
				}
			);
		return;
	}
	appare(q('.anteprima__testa'), E, ritardo + S);
	const finestra = q('.anteprima__finestra');
	if (!ridotto() && finestra?.animate)
		finestra.animate([{ transform: 'scale(0.985)' }, { transform: 'none' }], {
			duration: L,
			delay: ritardo,
			easing: token('--curva-arrivo') || 'ease',
			fill: 'backwards'
		});
	// la pagina arriva (la finestra del risultato): la prima volta insieme alla casa, dopo un passaggio da sola
	appare(finestra, Math.max(L * 0.8, D), ritardo);
	if (!pagina) appare(q('.confine-comando'), E, ritardo + S * 3);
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
