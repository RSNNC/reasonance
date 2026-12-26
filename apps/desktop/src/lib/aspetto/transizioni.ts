/**
 * Le transizioni del design system per Svelte (porting, PIANO §2.5): ciò che entra sale di poco e sfuma, ciò che esce
 * sfuma con passo costante e scende di un soffio (la regola di `menu.css` e `scheda.css`: entra in 500 ms con la curva
 * d'entrata e l'opacità in 400 ms, esce in 300 ms lineare). Tempi, curve e spostamenti si leggono dai token quando la
 * transizione parte: con meno movimento e con la modalità tranquilla i token danno spostamento zero e tempi brevi, quindi
 * restano dissolvenze brevi.
 *
 * `ritardo`: lo sfalsamento fra pezzi che arrivano insieme, in passi di `--t-scatto` (l'arrivo a scaglioni).
 */
import type { TransitionConfig } from 'svelte/transition';
import { curva, durata, ridotto, spostamento } from './movimento';

export interface OpzioniEntrata {
	/** Quanti scatti (`--t-scatto`) aspettare prima di partire. */
	ritardo?: number;
	/** Da dove arriva: dal basso (`1`, di serie: sale) o dall'alto (`-1`: scende). Lo spostamento è lo stesso (`--spostamento-entrata`). */
	verso?: 1 | -1;
}

/** Ciò che entra: l'opacità con `--t-dissolvenza`, lo spostamento dal basso (o dall'alto, `verso`) con `--t-entrata`. */
export function entra(
	nodo: Element,
	{ ritardo = 0, verso = 1 }: OpzioniEntrata = {}
): TransitionConfig {
	const tEntrata = durata('--t-entrata', nodo);
	const tDissolvenza = durata('--t-dissolvenza', nodo);
	const totale = Math.max(tEntrata, tDissolvenza);
	const su = spostamento('--spostamento-entrata', nodo);
	const cEntrata = curva('--curva-entrata', nodo);
	const cDissolvenza = curva('--curva-dissolvenza', nodo);
	return {
		delay: ritardo * durata('--t-scatto', nodo),
		duration: totale,
		css: (t) => {
			const ms = t * totale;
			const opacita = cDissolvenza(tDissolvenza ? Math.min(1, ms / tDissolvenza) : 1);
			const via = cEntrata(tEntrata ? Math.min(1, ms / tEntrata) : 1);
			const y = (1 - via) * su * verso;
			return `opacity: ${opacita};${y ? ` transform: translateY(${y}px);` : ''}`;
		}
	};
}

/**
 * Ciò che arriva dopo che ciò che c'era è uscito, senza spostarsi: aspetta `--t-uscita` (attesa zero: parte nel momento in cui l'altro ha
 * finito, `sfumaVia`), poi sfuma in `--t-dissolvenza` con `--curva-dissolvenza`. Il tempo totale è la somma dei due, circa 700 ms. Lo fanno:
 * - la casa col progetto (#426): la cartella senza pagina, alla prima domanda, lascia il posto a «La pagina arriva appena il sito è pronto»
 *   come nel percorso `primaDomanda`;
 * - la pagina che torna dalla finestra staccata (#428, #432: `riporta()` del percorso): il riquadro «La pagina è in una finestra sua» sfuma
 *   via in `--t-uscita` e solo allora la pagina entra con la sola opacità.
 * Con meno movimento è lo stesso: le dissolvenze restano.
 */
export function dissolviDopo(nodo: Element): TransitionConfig {
	const t = durata('--t-dissolvenza', nodo);
	const c = curva('--curva-dissolvenza', nodo);
	return { delay: durata('--t-uscita', nodo), duration: t, css: (p) => `opacity: ${c(p)};` };
}

/**
 * Ciò che lascia il posto a qualcosa che gli arriva dopo (`dissolviDopo`): sfuma sul posto, senza muoversi, con passo costante
 * (`--t-uscita`, `--curva-sfuma-via`: come ogni uscita del disegno), e quando ha finito non c'è più niente da leggere. È il riquadro «La
 * pagina è in una finestra sua» quando la pagina torna (#432: prima i due si leggevano uno sull'altro per tutta la dissolvenza incrociata).
 */
export function sfumaVia(nodo: Element): TransitionConfig {
	const t = durata('--t-uscita', nodo);
	const c = curva('--curva-sfuma-via', nodo);
	return { duration: t, css: (p) => `opacity: ${c(p)};` };
}

/** Ciò che esce: sfuma con passo costante (`--t-uscita`, `--curva-sfuma-via`) e scende di `--spostamento-uscita`. */
export function esce(nodo: Element): TransitionConfig {
	const t = durata('--t-uscita', nodo);
	const giu = spostamento('--spostamento-uscita', nodo);
	const c = curva('--curva-sfuma-via', nodo);
	return {
		duration: t,
		css: (p) => {
			const v = c(p);
			const y = (1 - v) * giu;
			return `opacity: ${v};${y ? ` transform: translateY(${y}px);` : ''}`;
		}
	};
}

// ---------- Ciò che se ne va, e ciò che nasce dal suo gesto ----------

/** Fino a quando (`performance.now()`) un menu sta uscendo; 0 se non ne esce nessuno. */
let menuViaFinoA = 0;
/** Fino a quando (`performance.now()`) un avviso sta uscendo; 0 se non ne esce nessuno. */
let avvisoViaFinoA = 0;

/**
 * Ciò che esce dal menu: `esce`, e dice fino a quando. Chi nasce da una voce del menu che si chiude (un avviso: «Apri nel browser» da «Altro sulla
 * pagina», `percorso-v1.8.33`, `app.js`) aspetta che il menu abbia finito (`quantoMancaAUscire`): insieme, per ~115 ms si leggevano due scritte
 * una sull'altra (giudizio dell'app, B1). È una regola di ogni menu, non di una voce.
 */
export function menuEsce(nodo: Element): TransitionConfig {
	const t = esce(nodo);
	menuViaFinoA = performance.now() + (t.delay ?? 0) + (t.duration ?? 0);
	return t;
}

/**
 * L'avviso che se ne va: sfuma sul posto e basta, in `--t-uscita` con `--curva-sfuma-via` (`chiudiAvviso` del percorso: l'opacità da 1 a 0, nessuno
 * spostamento; giudizio dell'app, m1: l'app lo faceva scendere di 4 px), e dice fino a quando. Un avviso che nasce mentre questo esce, nello
 * stesso posto (il bottone «Copia l'indirizzo» di un avviso che si chiude e ne dice un altro, «Indirizzo copiato»), aspetta che abbia finito
 * (`quantoMancaAUscire`): insieme, per ~120 ms si leggevano due scritte una sull'altra (giudizio dell'app, B2). È una regola di ogni avviso.
 */
export function avvisoEsce(nodo: Element): TransitionConfig {
	const t = sfumaVia(nodo);
	avvisoViaFinoA = Math.max(avvisoViaFinoA, performance.now() + (t.delay ?? 0) + (t.duration ?? 0));
	return t;
}

/** Quanti millisecondi mancano a che ciò che sta uscendo (un menu, un avviso) abbia finito; 0 se non ne sta uscendo niente. */
export function quantoMancaAUscire(): number {
	return Math.max(0, Math.max(menuViaFinoA, avvisoViaFinoA) - performance.now());
}

/**
 * Un comando che compare nella testata (il chip «Com'era alle…», «Torna ad adesso»), come lo fa il percorso (`sale()` di
 * `app.js`): opacità e spostamento insieme, nella stessa curva d'entrata e in `--t-entrata`. Un'unica curva per tutti e due
 * (a differenza di `entra`, che sfuma più piano): così a vista dura quanto nel disegno.
 */
export function sale(nodo: Element): TransitionConfig {
	const t = durata('--t-entrata', nodo);
	const su = spostamento('--spostamento-entrata', nodo);
	const c = curva('--curva-entrata', nodo);
	return {
		duration: t,
		css: (p) => {
			const v = c(p);
			const y = (1 - v) * su;
			return `opacity: ${v};${y ? ` transform: translateY(${y}px);` : ''}`;
		}
	};
}

/** Lo spazio che la lista lascia fra un elemento e l'altro (`gap`): quando un elemento nasce o se ne va, il suo spazio nasce o se ne va con lui. */
function spazioFraGliElementi(nodo: Element): number {
	const lista = nodo.parentElement;
	return lista ? parseFloat(getComputedStyle(lista).rowGap) || 0 : 0;
}

/** Il posto che un elemento tiene nella lista: la sua altezza e lo spazio che lo separa dal vicino. */
export function postoNellaLista(nodo: Element): number {
	return nodo.getBoundingClientRect().height + spazioFraGliElementi(nodo);
}

/**
 * Una riga della conversazione che nasce da un gesto (la riga del cambio d'AI, #345, `percorso-v1.8.45`): sale e sfuma come la riga del cambio di modello, in `--t-medio`
 * (300 ms) con `--curva-entrata`: la riga è alta tre righe e la lista scende di più, e con `--t-entrata` tutto durava più del doppio della gemella. Anche l'altezza
 * (e lo spazio fra gli elementi) cresce da zero nello stesso tempo: in una chat corta, che sta in fondo e non scorre, il turno sopra non salta di colpo di
 * un'altezza intera (giudizio dell'app, 8) ma sale con la riga. `flex-shrink: 0`: la lista è una colonna che scorre, e un elemento con `overflow: hidden` ha l'altezza
 * minima zero e la colonna lo stringerebbe in un fotogramma fino a far sparire lo scorrimento (la lista saltava di quanto scorreva).
 */
export function saleMedio(nodo: Element): TransitionConfig {
	const t = durata('--t-medio', nodo);
	const su = spostamento('--spostamento-entrata', nodo);
	const c = curva('--curva-entrata', nodo);
	// l'altezza cresce con la curva dell'uscita al contrario: se nello stesso momento se ne va una carta («Resta poco» a cambio fatto) la lista non sale per scendere
	// (la riga cresceva con `--curva-entrata`, veloce all'inizio, e la carta si chiudeva piano: ciò che sta sopra andava su di una quarantina di px e poi giù; giudizio
	// dell'app, 9). Con la stessa curva, una cresce di quanto l'altra cala e la lista fa un tratto solo.
	const via = curva('--curva-sfuma-via', nodo);
	const alto = nodo.getBoundingClientRect().height;
	const spazio = spazioFraGliElementi(nodo);
	return {
		duration: t,
		css: (p) => {
			const v = c(p);
			const h = 1 - via(1 - p);
			const y = (1 - v) * su;
			return (
				`opacity: ${v}; overflow: hidden; flex-shrink: 0; height: ${alto * h}px; margin-top: ${-spazio * (1 - h)}px;` +
				(y ? ` transform: translateY(${y}px);` : '')
			);
		}
	};
}

/**
 * Una riga o una carta che se ne va perché ciò che diceva non vale più («Resta poco» a cambio fatto, la riga di un cambio annullato, #345): l'altezza e l'opacità
 * scendono insieme, in `--t-uscita` con `--curva-sfuma-via`, e lo spazio che occupava si chiude (i margini, i riempimenti e lo spazio fra gli elementi della lista
 * con lei). Nessuno spostamento: sfuma sul posto, e ciò che sta sopra scende piano invece di saltare.
 */
export function esceInAltezza(nodo: Element): TransitionConfig {
	const t = durata('--t-uscita', nodo);
	const c = curva('--curva-sfuma-via', nodo);
	const el = nodo as HTMLElement;
	const alto = el.getBoundingClientRect().height;
	const stile = getComputedStyle(el);
	const margine = [parseFloat(stile.marginTop) || 0, parseFloat(stile.marginBottom) || 0];
	const riempimento = [parseFloat(stile.paddingTop) || 0, parseFloat(stile.paddingBottom) || 0];
	const spazio = spazioFraGliElementi(nodo);
	return {
		duration: t,
		css: (p) => {
			const v = c(p);
			return (
				`overflow: hidden; flex-shrink: 0; opacity: ${v}; height: ${alto * v}px; ` +
				`margin-top: ${margine[0]! * v - spazio * (1 - v)}px; margin-bottom: ${margine[1]! * v}px; ` +
				`padding-top: ${riempimento[0]! * v}px; padding-bottom: ${riempimento[1]! * v}px;`
			);
		}
	};
}

/** Lo stesso comando che se ne va, come nel percorso: opacità e discesa insieme, in `--t-uscita` e con `--curva-uscita`. */
export function scende(nodo: Element): TransitionConfig {
	const t = durata('--t-uscita', nodo);
	const giu = spostamento('--spostamento-uscita', nodo);
	const c = curva('--curva-uscita', nodo);
	return {
		duration: t,
		css: (p) => {
			const v = c(p);
			const y = (1 - v) * giu;
			return `opacity: ${v};${y ? ` transform: translateY(${y}px);` : ''}`;
		}
	};
}

/**
 * Il passo in corso se ne va quando il turno finisce («Fatto», «Fermato»): come nel percorso (`chiudiTurno` di `app.js`) sfuma
 * con passo costante in `--t-uscita` (`--curva-sfuma-via`), **al suo posto**: la sua altezza non cambia. Quando ha finito, e solo
 * allora, ciò che nasce a turno finito prende il suo posto (l'esito, i file, la domanda: `data-passo-in-uscita` di `Turno.svelte`
 * lo tiene fuori dal disegno, e `arriva` con `dopo: 'uscita'` lo fa salire e sfumare). Così la conversazione cambia una volta sola,
 * di quasi niente, e non sale e scende (revisione estetica, giudizio b15 e secondo sguardo, N2). `subito`: un errore non aspetta
 * (nel percorso il passo sparisce e la scheda entra).
 */
export function passoVia(
	nodo: Element,
	{
		subito = false,
		rapido = false,
		perLaChiave = false
	}: { subito?: boolean; rapido?: boolean; perLaChiave?: boolean } = {}
): TransitionConfig {
	// `rapido`: «Ferma e manda ora» (#396, `percorso-v1.8.47`: `fine(..., {rapido})`): il passo sfuma in `--t-rapido` e il turno nuovo non aspetta di più
	// `perLaChiave` (#398, `percorso-v1.8.49`, m6): la carta di una chiave prende il posto del passo, che sfuma in `--t-breve` **fuori dal flusso**, sopra di lei, dove stava:
	// la carta entra nello stesso momento e nessun fotogramma ha il turno vuoto (se il passo tenesse il suo posto, la carta salirebbe di colpo quando se ne va)
	if (perLaChiave && nodo instanceof HTMLElement) {
		Object.assign(nodo.style, {
			position: 'absolute',
			top: `${nodo.offsetTop}px`,
			left: `${nodo.offsetLeft}px`,
			width: `${nodo.offsetWidth}px`,
			pointerEvents: 'none'
		});
		const cc = curva('--curva-sfuma-via', nodo);
		return { duration: durata('--t-breve', nodo), css: (p) => `opacity: ${cc(p)};` };
	}
	const t = subito ? 0 : durata(rapido ? '--t-rapido' : '--t-uscita', nodo);
	const c = curva('--curva-sfuma-via', nodo);
	return {
		duration: t,
		css: (p) => `opacity: ${c(p)};`
	};
}

// ---------- Scrivere mentre l'AI lavora (#396, `percorso-v1.8.47`) ----------

/**
 * Come `saleMedio`, con il tempo che si dice: il messaggio che sale al suo posto sopra il passo, quando l'AI lo ha letto, lo fa in `--t-breve` (200 ms: la
 * presa misurata dal disegno è 399 ms in tutto, e questa è la metà che entra). Stessa curva d'entrata, e l'altezza che cresce con lui perché nulla salti.
 */
export function saleIn(
	nodo: Element,
	{ tempo = '--t-medio', senza = false }: { tempo?: string; senza?: boolean } = {}
): TransitionConfig {
	// `senza`: nasce nascosto e si vedrà dopo, con il suo gesto (la presa: il messaggio sale da dove stava, `MessaggioPreso`)
	const t = senza ? 0 : durata(tempo, nodo);
	const su = spostamento('--spostamento-entrata', nodo);
	const c = curva('--curva-entrata', nodo);
	const via = curva('--curva-sfuma-via', nodo);
	const alto = nodo.getBoundingClientRect().height;
	const spazio = spazioFraGliElementi(nodo);
	return {
		duration: t,
		css: (p) => {
			const v = c(p);
			const h = 1 - via(1 - p);
			const y = (1 - v) * su;
			return (
				`opacity: ${v}; overflow: hidden; flex-shrink: 0; height: ${alto * h}px; margin-top: ${-spazio * (1 - h)}px;` +
				(y ? ` transform: translateY(${y}px);` : '')
			);
		}
	};
}

/**
 * Come `esceInAltezza`, con il tempo che si dice: il messaggio in attesa che l'AI ha letto (si chiude in `--t-rapido`, mentre quello che sale sopra il passo
 * entra) o che la persona ha ritirato (`--t-breve`). Sfuma e chiude il suo posto insieme, senza spostarsi.
 */
export function esceInAltezzaIn(
	nodo: Element,
	{ tempo = '--t-uscita' }: { tempo?: string } = {}
): TransitionConfig {
	const t = durata(tempo, nodo);
	const c = curva('--curva-sfuma-via', nodo);
	const el = nodo as HTMLElement;
	const alto = el.getBoundingClientRect().height;
	const stile = getComputedStyle(el);
	const margine = [parseFloat(stile.marginTop) || 0, parseFloat(stile.marginBottom) || 0];
	const riempimento = [parseFloat(stile.paddingTop) || 0, parseFloat(stile.paddingBottom) || 0];
	const spazio = spazioFraGliElementi(nodo);
	return {
		duration: t,
		css: (p) => {
			const v = c(p);
			return (
				`overflow: hidden; flex-shrink: 0; opacity: ${v}; height: ${alto * v}px; ` +
				`margin-top: ${margine[0]! * v - spazio * (1 - v)}px; margin-bottom: ${margine[1]! * v}px; ` +
				`padding-top: ${riempimento[0]! * v}px; padding-bottom: ${riempimento[1]! * v}px;`
			);
		}
	};
}

/**
 * La presa (#396, `percorso-v1.8.47`, `sposta()` del disegno): il messaggio che l'AI ha letto sale da dove stava «in attesa» (`da.cima`) al suo posto sopra il passo, in
 * `--t-breve` con `--curva-sfuma-via`. È lo stesso messaggio che si sposta, e non si vede due volte.
 *
 * Un'animazione sola, che parte nel fotogramma in cui la riga «in attesa» se ne va (la schermata la toglie e mostra il messaggio nello stesso aggiornamento). Porta tre cose
 * con la stessa curva `w = via(1 − p)`:
 * - lo spostamento: nel punto p il messaggio sta a `cima·w + arrivo·(1 − w)`;
 * - il posto che la riga teneva e che adesso non c'è più (`da.posto`, meno il suo): sotto il messaggio un vuoto che si chiude, e la chat sopra non salta di quanto era alta la riga
 *   né sale per scendere: cala come calava il posto della riga, e quella in fondo, che sta ferma, non lo sa;
 * - nient'altro: niente seconda animazione sullo stesso elemento, niente animazione sulla riga che se n'è andata. Il tempo è uno, e il messaggio non può restare indietro
 *   rispetto al suo posto (la riga e il messaggio, due animazioni partite da fotogrammi diversi, lasciavano il messaggio una dozzina di pixel fuori dal percorso per tutta la salita,
 *   e poi lo facevano scattare: 4 volte su 12 sul computer finto).
 *
 * Partenza e arrivo si misurano qui, nello stesso fotogramma, con la lista già impaginata come sarà al primo istante (il vuoto aperto): non c'è una misura fatta prima e una dopo.
 * Con meno movimento niente.
 */
export function saliAlSuoPosto(nodo: HTMLElement, da: { cima: number; posto: number }): void {
	if (ridotto() || typeof nodo.animate !== 'function') return;
	const t = durata('--t-breve', nodo);
	if (t <= 0) return;
	const via = curva('--curva-sfuma-via', nodo);
	// quanto posto teneva la riga più di quanto ne tiene il messaggio: è il vuoto che sta sotto di lui al primo istante, e che si chiude
	const vuoto = da.posto - postoNellaLista(nodo);
	// la sua cima di partenza si misura con il vuoto aperto, com'è al primo istante (lo si mette un momento, si legge, e si toglie)
	nodo.style.marginBottom = `${vuoto}px`;
	const d = da.cima - nodo.getBoundingClientRect().top;
	nodo.style.marginBottom = '';
	const passi = 12;
	nodo.animate(
		Array.from({ length: passi + 1 }, (_, k) => {
			const p = k / passi;
			const w = via(1 - p);
			return {
				marginBottom: `${vuoto * w}px`,
				...(Math.abs(d) >= 1 ? { transform: `translateY(${d * w}px)` } : {}),
				offset: p
			};
		}),
		{ duration: t, easing: 'linear' }
	);
}

/**
 * Il messaggio scelto da «Ferma e manda ora» se ne va col passo del turno fermato (#396, `percorso-v1.8.47`): sfuma sul posto in `--t-rapido`, senza chiudere il suo posto, così
 * la conversazione cambia una volta sola, quando il passo e lui hanno finito.
 */
export function dissolviViaIn(
	nodo: Element,
	{ tempo = '--t-rapido' }: { tempo?: string } = {}
): TransitionConfig {
	const t = durata(tempo, nodo);
	const c = curva('--curva-sfuma-via', nodo);
	return { duration: t, css: (p) => `opacity: ${c(p)};` };
}

/**
 * Un comando che compare in un posto che c'era già («Ferma» nel campo quando comincia un turno, `segnaVivo` del percorso): sfuma in `--t-dissolvenza` con
 * `--curva-dissolvenza`, senza spostarsi. Esce con `sfumaVia`.
 */
export function dissolviIn(nodo: Element): TransitionConfig {
	const t = durata('--t-dissolvenza', nodo);
	const c = curva('--curva-dissolvenza', nodo);
	return { duration: t, css: (p) => `opacity: ${c(p)};` };
}
