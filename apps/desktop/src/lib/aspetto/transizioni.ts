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
import { curva, durata, spostamento } from './movimento';

export interface OpzioniEntrata {
	/** Quanti scatti (`--t-scatto`) aspettare prima di partire. */
	ritardo?: number;
}

/** Ciò che entra: l'opacità con `--t-dissolvenza`, lo spostamento dal basso con `--t-entrata`. */
export function entra(nodo: Element, { ritardo = 0 }: OpzioniEntrata = {}): TransitionConfig {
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
			const y = (1 - via) * su;
			return `opacity: ${opacita};${y ? ` transform: translateY(${y}px);` : ''}`;
		}
	};
}

/**
 * Ciò che torna al suo posto senza spostarsi: solo la dissolvenza, `--t-dissolvenza` con `--curva-dissolvenza`. È la pagina che
 * la finestra staccata riporta nel risultato (#428: nel percorso `riporta()` la fa riapparire così, dopo che la finestra si è
 * stretta nel suo posto; nell'app la prima metà è della finestra del sistema). Uguale con meno movimento: la dissolvenza resta.
 */
export function dissolvi(nodo: Element): TransitionConfig {
	const t = durata('--t-dissolvenza', nodo);
	const c = curva('--curva-dissolvenza', nodo);
	return { duration: t, css: (p) => `opacity: ${c(p)};` };
}

/**
 * Ciò che arriva dopo che ciò che c'era è uscito (la casa col progetto, #426: la cartella senza pagina, alla prima domanda, lascia il posto
 * a «La pagina arriva appena il sito è pronto» come nel percorso `primaDomanda`): aspetta `--t-uscita`, poi sfuma in `--t-dissolvenza` con
 * `--curva-dissolvenza`. Il tempo totale è la somma dei due, circa 600 ms.
 */
export function dissolviDopo(nodo: Element): TransitionConfig {
	const t = durata('--t-dissolvenza', nodo);
	const c = curva('--curva-dissolvenza', nodo);
	return { delay: durata('--t-uscita', nodo), duration: t, css: (p) => `opacity: ${c(p)};` };
}

/**
 * Il contrario di `dissolvi`: ciò che lascia il posto a una pagina che gli arriva sopra nella stessa cella. Insieme a `dissolvi` (la pagina che
 * entra) fa una dissolvenza incrociata: stessi tempo e curva dei token, e a ogni istante quanto la pagina è entrata tanto il riquadro è uscito,
 * così non si leggono insieme i due testi (#428, M6 del giudizio dell'app: prima la zona restava vuota e poi la pagina sfumava).
 */
export function dissolviVia(nodo: Element): TransitionConfig {
	const t = durata('--t-dissolvenza', nodo);
	const c = curva('--curva-dissolvenza', nodo);
	return { duration: t, css: (_p, u) => `opacity: ${1 - c(u)};` };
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
	{ subito = false }: { subito?: boolean } = {}
): TransitionConfig {
	const t = subito ? 0 : durata('--t-uscita', nodo);
	const c = curva('--curva-sfuma-via', nodo);
	return {
		duration: t,
		css: (p) => `opacity: ${c(p)};`
	};
}
