/**
 * Il movimento di «Quanto ragiona» (#417, `percorso-v1.8.22`, `percorso/livelli.js`): il gruppo dei livelli dentro «Chi lavora con
 * te» e il livello nella frase della testata. Tempi e curve si leggono dai token quando il movimento parte; con meno movimento e con
 * la modalità tranquilla resta la sola dissolvenza (l'altezza e la larghezza cambiano in un colpo), come per il menu.
 *
 * - Il gruppo che entra si apre in altezza (`--t-entrata`, `--curva-entrata`) e si chiarisce (`--t-dissolvenza`); quello che esce
 *   sfuma (`--t-uscita`, lineare) mentre si chiude in altezza (`--curva-uscita`), insieme al suo filetto, al suo spazio e al vuoto
 *   che la riga dell'AI mette fra i suoi pezzi (`gap`): se no a inizio animazione compare di colpo il vuoto e il resto scatta.
 * - Un livello che il nuovo modello non ha esce: sfuma e si chiude in larghezza, gli altri si spartiscono lo spazio; uno che arriva si
 *   apre. Se le righe dei segmenti cambiano anche il gruppo cresce o si accorcia (`altezzaChePassa`) invece di scattare.
 * - Il livello nella frase («Claude · Alto») compare, cambia ed esce in dissolvenza (`Suffisso`).
 *
 * Sono transizioni di Svelte che fanno partire un'animazione del browser (WAAPI) e dicono quanto dura: ciò che esce resta nella
 * pagina, inerte, finché ha finito.
 */
import type { TransitionConfig } from 'svelte/transition';
import { durata, ridotto, token } from './movimento';

interface Tempi {
	misura: number;
	curvaMisura: string;
	opacita: number;
	curvaOpacita: string;
}

/** Entrata: la misura con la curva d'entrata, l'opacità con la sua dissolvenza; uscita: tutte e due in `--t-uscita`, l'opacità lineare. */
function tempi(verso: 'entra' | 'esce', el: Element): Tempi {
	if (verso === 'entra')
		return {
			misura: durata('--t-entrata', el),
			curvaMisura: token('--curva-entrata', el),
			// con meno movimento la dissolvenza è quella breve dell'entrata (`entra` del menu: `--t-medio`)
			opacita: ridotto() ? durata('--t-medio', el) : durata('--t-dissolvenza', el),
			curvaOpacita: ridotto() ? token('--curva-entrata', el) : token('--curva-dissolvenza', el)
		};
	return {
		misura: durata('--t-uscita', el),
		curvaMisura: token('--curva-uscita', el),
		opacita: durata('--t-uscita', el),
		curvaOpacita: token('--curva-sfuma-via', el)
	};
}

const opacita = (verso: 'entra' | 'esce') =>
	verso === 'entra' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }];

/** Il gruppo intero entra o esce in altezza (e in dissolvenza). */
function gruppo(nodo: HTMLElement, verso: 'entra' | 'esce'): TransitionConfig {
	const t = tempi(verso, nodo);
	const cs = getComputedStyle(nodo);
	const gap = parseFloat(getComputedStyle(nodo.parentElement ?? nodo).rowGap) || 0;
	const pieno = {
		height: `${nodo.offsetHeight}px`,
		paddingTop: cs.paddingTop,
		paddingBottom: cs.paddingBottom,
		borderTopWidth: cs.borderTopWidth,
		marginTop: '0px'
	};
	const vuoto = {
		height: '0px',
		paddingTop: '0px',
		paddingBottom: '0px',
		borderTopWidth: '0px',
		marginTop: `${-gap}px`
	};
	const fill = verso === 'esce' ? 'forwards' : 'none';
	nodo.animate(opacita(verso), { duration: t.opacita, easing: t.curvaOpacita, fill });
	if (ridotto()) return { duration: t.opacita };
	nodo.style.overflow = 'hidden';
	const mis = nodo.animate(verso === 'entra' ? [vuoto, pieno] : [pieno, vuoto], {
		duration: t.misura,
		easing: t.curvaMisura,
		fill
	});
	void mis.finished.then(
		() => {
			nodo.style.overflow = '';
		},
		() => {
			/* interrotta: ci pensa chi la interrompe */
		}
	);
	return { duration: Math.max(t.misura, t.opacita) };
}

export const gruppoEntra = (nodo: Element): TransitionConfig =>
	gruppo(nodo as HTMLElement, 'entra');
export const gruppoEsce = (nodo: Element): TransitionConfig => gruppo(nodo as HTMLElement, 'esce');

/** Un segmento che entra o esce: si apre o si chiude in larghezza mentre sfuma (solo sfuma con meno movimento). */
function segmento(nodo: HTMLElement, verso: 'entra' | 'esce'): TransitionConfig {
	const t = tempi(verso, nodo);
	// ciò che entra torna com'è (senza fill: la larghezza e l'opacità finali sono quelle di sempre); ciò che esce resta com'è finito, finché Svelte lo toglie
	const fill = verso === 'esce' ? 'forwards' : 'none';
	if (ridotto()) {
		nodo.animate(opacita(verso), { duration: t.opacita, easing: t.curvaOpacita, fill });
		return { duration: t.opacita };
	}
	const p = getComputedStyle(nodo).paddingLeft;
	const w = nodo.getBoundingClientRect().width;
	// la parola non esce dal segmento mentre questo è ancora stretto (entra e esce)
	nodo.style.overflow = 'hidden';
	const pieno = { maxWidth: `${w}px`, paddingLeft: p, paddingRight: p, opacity: 1 };
	const vuoto = { maxWidth: '0px', paddingLeft: '0px', paddingRight: '0px', opacity: 0 };
	const a = nodo.animate(verso === 'entra' ? [vuoto, pieno] : [pieno, vuoto], {
		duration: t.misura,
		easing: t.curvaMisura,
		fill
	});
	if (verso === 'entra')
		void a.finished.then(
			() => {
				nodo.style.overflow = '';
			},
			() => {
				/* interrotta */
			}
		);
	return { duration: t.misura };
}

export const segmentoEntra = (nodo: Element): TransitionConfig =>
	segmento(nodo as HTMLElement, 'entra');
export const segmentoEsce = (nodo: Element): TransitionConfig =>
	segmento(nodo as HTMLElement, 'esce');

/**
 * Le righe dei segmenti cambiano (un livello esce o arriva e un altro va a capo): il gruppo cresce o si accorcia invece di
 * scattare. Si ricorda l'altezza di prima; quando l'elenco cambia, si misura com'è il gruppo a cose finite (senza i segmenti
 * che escono, coi nuovi a misura piena) e si anima da una all'altra. Non serve per una differenza di 1 px. `livelli` è solo il
 * segnale che l'elenco è cambiato.
 */
export function altezzaChePassa(nodo: HTMLElement, _livelli: readonly string[]) {
	let prima = nodo.offsetHeight;
	return {
		update(_nuovi: readonly string[]) {
			if (ridotto()) {
				prima = nodo.offsetHeight;
				return;
			}
			const figli = [...nodo.querySelectorAll<HTMLElement>('[data-livello]')];
			const escono = figli.filter((f) => f.hasAttribute('inert'));
			const arrivano = figli.filter((f) => !f.hasAttribute('inert'));
			// com'è a cose finite: via quelli che escono, e i nuovi senza la loro animazione d'entrata
			const stile = arrivano.map((f) => [f, f.style.animation] as const);
			for (const f of escono) f.style.display = 'none';
			for (const f of arrivano) f.style.animation = 'none';
			const dopo = nodo.offsetHeight;
			for (const f of escono) f.style.display = '';
			for (const [f, a] of stile) f.style.animation = a;
			if (Math.abs(prima - dopo) > 1) {
				nodo.style.overflow = 'hidden';
				const a = nodo.animate([{ height: `${prima}px` }, { height: `${dopo}px` }], {
					duration: durata('--t-entrata', nodo),
					easing: token('--curva-entrata', nodo)
				});
				void a.finished.then(
					() => {
						nodo.style.overflow = '';
					},
					() => {
						/* interrotta */
					}
				);
			}
			prima = dopo;
		}
	};
}

/** La dissolvenza del livello nella frase: entra (`--t-dissolvenza`), da un livello a un altro il vecchio sfuma in `--t-rapido`, esce in `--t-uscita`. */
export function dissolvi(
	el: Element,
	verso: 'entra' | 'esce' | 'cambia',
	fine?: () => void
): Animation {
	const a = el.animate(
		verso === 'entra' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }],
		verso === 'entra'
			? { duration: durata('--t-dissolvenza', el), easing: token('--curva-dissolvenza', el) }
			: {
					duration: durata(verso === 'cambia' ? '--t-rapido' : '--t-uscita', el),
					easing: token('--curva-sfuma-via', el),
					fill: 'forwards'
				}
	);
	a.onfinish = () => {
		if (verso !== 'entra') a.cancel();
		fine?.();
	};
	return a;
}
