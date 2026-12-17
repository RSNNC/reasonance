/**
 * Le colonne del design system (#418, `percorso-v1.8.25`; `percorso/colonne.js` e `componenti/colonne.css`), come
 * comportamenti di Svelte: il confine fra la chat e il risultato che si trascina e si muove con le frecce, il risultato che
 * si nasconde e si riapre (Ctrl B, «Mostra solo la chat»), il nome del comando che al tocco si legge tenendo il dito, e il
 * segno delle novità. Qui nessun valore di disegno: i minimi, i passi e i tempi si leggono dai token quando servono, e con
 * meno movimento o la modalità tranquilla restano solo dissolvenze (un ripiego, non una soppressione).
 *
 * I conti e le decisioni (i limiti, il passo, il ricordo, un contenuto che arriva) stanno nella logica, `lavoro/colonne.ts`;
 * le scelte che durano stanno in `preferences` (`colonnaChat`, `risultatoNascosto`). Qui si vede e si muove.
 *
 * Il confine c'è anche nella casa (#423, `percorso-v1.8.26`): lì a destra non c'è un risultato ma «I tuoi progetti», con la stessa
 * misura ricordata (`preferences.colonnaChat`, la chiave `reasonance-colonna`) e la stessa tastiera. A destra il limite è
 * `--destra-minima` (il disegno: `--risultato-minimo` accanto al risultato, `--progetti-minimo` nella casa); «Mostra solo la
 * chat» e Ctrl B restano solo dove c'è un risultato, e Invio sul confine nella casa non fa niente. Mentre il confine è preso nessun
 * trascinamento del sistema parte da sotto di lui (`dragstart`): spostata la colonna, sotto il punto premuto c'è una tessera, e il
 * browser fa partire il trascinamento della sua miniatura (un'immagine) e cancella il gesto al primo movimento.
 *
 * Nascondere in due tempi (il disegno, dopo il giudizio): il risultato si fa da parte sfumando (`--t-breve`), poi la chat
 * prende il posto (`--t-colonne`: la colonna scivola al centro, la linea si allunga, il campo passa davanti alla linea).
 * Insieme i due strati si attraversavano. Riaprire: la chat torna al suo posto e il risultato entra subito dopo
 * (`--t-scatto`), sfumando e scivolando da destra. Dove la linea cambia forma (compatta sotto il campo, intera accanto al
 * risultato) esce sfumando con il risultato e rientra sfumando: non si spoglia sotto gli occhi.
 */
import { flushSync } from 'svelte';
import { annuncia } from '../annunci.svelte';
import { ui } from '../lavoro/stato.svelte';
import {
	larghezzaInRem,
	limitiChat,
	nelLimite,
	passoTastiera,
	percento,
	spostamentoDaTasto
} from '../lavoro/colonne';
import { m } from '../paraglide/messages.js';
import { preferences } from '../preferences.svelte';
import { durata, ridotto, token } from './movimento';

type Azione<P = undefined> = (
	nodo: HTMLElement,
	parametri?: P
) => { update?: (p: P) => void; destroy: () => void };

const radice = (): HTMLElement => document.documentElement;
/** La scena è la casa (una chat nuova, con «I tuoi progetti» a destra): lì il risultato non c'è, e non si nasconde. */
const nellaCasa = (): boolean => document.documentElement.dataset.scena === 'casa';
const q = <T extends HTMLElement = HTMLElement>(s: string): T | null =>
	document.querySelector<T>(s);

/** I tasti come li scrive il sistema: ⌘B sul Mac, Ctrl B altrove. */
const MAC =
	typeof navigator !== 'undefined' &&
	/Mac|iPhone|iPad/i.test(
		`${(navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? ''} ${navigator.platform ?? ''}`
	);
export const TASTI = MAC ? '⌘B' : 'Ctrl B';
export const TASTI_ARIA = MAC ? 'Meta+B' : 'Control+B';

const lungo = (nome: string): number => {
	const v = token(nome);
	const n = parseFloat(v);
	return v.endsWith('rem') ? n * parseFloat(getComputedStyle(radice()).fontSize) : n;
};
const corpo = (): HTMLElement | null => q('.app__corpo');
const PEZZI = ['.conversazione__testa', '.conversazione__turni', '.conversazione__campo', '.linea'];

interface Posto {
	x: number;
	y: number;
	l: number;
	compatta: boolean;
}
const inizio = (el: HTMLElement): Posto => {
	const r = el.getBoundingClientRect();
	const cs = getComputedStyle(el);
	return {
		x: r.left + parseFloat(cs.paddingInlineStart || cs.paddingLeft),
		y: r.top,
		l: r.left,
		compatta: el.hasAttribute('data-compatta')
	};
};

/** La larghezza di adesso della chat (la prima colonna del corpo). */
function larghezzaChat(): number {
	const c = corpo();
	if (!c) return 0;
	return (
		parseFloat(getComputedStyle(c).gridTemplateColumns) ||
		q('.conversazione__testa')?.getBoundingClientRect().width ||
		0
	);
}
function misure() {
	const c = corpo();
	return {
		finestra: c?.clientWidth ?? 0,
		chatMinima: lungo('--conversazione-minima'),
		// a destra il risultato, o nella casa «I tuoi progetti»: lo dice il disegno (`--destra-minima`, `componenti/colonne.css`)
		risultatoMinimo: lungo('--destra-minima')
	};
}

class Colonne {
	/**
	 * Come si vede adesso: la radice porta `data-senza-risultato`. Cambia allo scambio dei due tempi, non quando la persona
	 * sceglie (`preferences.risultatoNascosto`): chi disegna la forma della linea e «La pagina» legge questo.
	 */
	nascostoVisto = $state(false);
	/** L'altezza non basta alla chat senza il risultato (`data-altezza-corta`, `radice.ts`: sotto i 48 rem veri): la linea è compatta. */
	corta = $state(false);
	#osserva: MutationObserver | null = null;
	#corsa: Animation[] = [];
	#uscita: Animation | null = null;
	#uscenti: HTMLElement[] = [];

	/** All'avvio: la radice l'ha già messo `app.html` prima del primo disegno; qui si allinea lo stato. */
	avvia(): void {
		this.nascostoVisto = radice().hasAttribute('data-senza-risultato');
		this.corta = radice().hasAttribute('data-altezza-corta');
		this.#applicaMisura(preferences.colonnaChat);
		// l'altezza corta la mette `guardaLaRadice` (radice.ts) sulla radice: chi disegna la linea la legge da qui
		this.#osserva?.disconnect();
		this.#osserva = new MutationObserver(() => {
			this.corta = radice().hasAttribute('data-altezza-corta');
		});
		this.#osserva.observe(radice(), { attributes: true, attributeFilter: ['data-altezza-corta'] });
	}
	/** La misura scelta (rem) sulla radice; `null` torna alla misura di serie. */
	#applicaMisura(rem: number | null): void {
		if (rem === null) radice().style.removeProperty('--colonna-scelta');
		else radice().style.setProperty('--colonna-scelta', `${rem}rem`);
	}
	/** Al computer, nella finestra larga, con una chat: lì il risultato si nasconde. */
	puoNascondere(): boolean {
		return !ui.stretta && radice().dataset.scena !== 'casa' && !!corpo();
	}

	// ── La misura ────────────────────────────────────────────────────────────────
	larghezzaChat = larghezzaChat;
	limiti = () => limitiChat(misure());
	/** Mette la larghezza della chat (px) nei limiti; la ricorda solo se `ricorda`. Dice se ha toccato un limite. */
	metti(px: number, { ricorda = true }: { ricorda?: boolean } = {}): 'min' | 'max' | '' {
		const { px: x, limite } = nelLimite(px, this.limiti());
		const rem = parseFloat(larghezzaInRem(x, parseFloat(getComputedStyle(radice()).fontSize)));
		this.#applicaMisura(rem);
		if (ricorda) preferences.setColonnaChat(rem);
		return limite;
	}
	/** Un salto (Home, Fine, doppio clic) scivola; le frecce e il trascinamento seguono la mano. */
	salta(fai: () => void): void {
		const c = corpo();
		if (c && !ridotto()) {
			c.style.transition = `grid-template-columns ${durata('--t-entrata')}ms ${token('--curva-entrata')}`;
			setTimeout(
				() => {
					c.style.transition = '';
				},
				durata('--t-entrata') + 50
			);
		}
		fai();
	}
	diSerie(): void {
		this.salta(() => {
			this.#applicaMisura(null);
			preferences.setColonnaChat(null);
		});
	}

	// ── Il movimento ─────────────────────────────────────────────────────────────
	#pezzi(): HTMLElement[] {
		return PEZZI.map((s) => q(s)).filter((e): e is HTMLElement => !!e);
	}
	#ferma(): void {
		for (const a of this.#corsa) a.cancel();
		this.#corsa = [];
		if (this.#uscita) {
			this.#uscita.cancel();
			this.#uscita = null;
		}
	}
	/**
	 * La conversazione va dal posto di prima al posto nuovo (FLIP): il testo va a capo subito alla misura nuova, la colonna
	 * scivola. La linea si allunga o si accorcia dal suo bordo; il campo passa davanti alla linea mentre sale o scende.
	 */
	#muovi(prima: Posto[], pezzi: HTMLElement[], dopo = 0): void {
		const turni = q('.conversazione__turni');
		const inFondo = !!turni && turni.scrollHeight - turni.scrollTop - turni.clientHeight < 2;
		const linea = q('.linea');
		const campo = q('.conversazione__campo');
		const piano = ridotto();
		pezzi.forEach((el, i) => {
			const a = prima[i];
			if (!a) return;
			const b = inizio(el);
			if (el === linea) {
				if (piano) {
					this.#corsa.push(
						el.animate([{ opacity: 0 }, { opacity: 1 }], {
							duration: durata('--t-medio'),
							easing: token('--curva-dissolvenza')
						})
					);
					return;
				}
				const forma = a.compatta !== b.compatta; // cambia forma: rientra sfumando
				this.#corsa.push(
					el.animate(
						[
							{
								marginInlineStart: `${a.l - b.l}px`,
								translate: `0 ${a.y - b.y}px`,
								opacity: forma ? 0 : 1
							},
							{ marginInlineStart: '0px', translate: '0 0', opacity: 1 }
						],
						{
							duration: durata('--t-colonne'),
							easing: token('--curva-entrata'),
							delay: forma ? dopo : 0,
							fill: 'backwards'
						}
					)
				);
				return;
			}
			const dx = a.x - b.x;
			const dy = a.y - b.y;
			if (piano) {
				if (dx || dy)
					this.#corsa.push(
						el.animate([{ opacity: 0 }, { opacity: 1 }], {
							duration: durata('--t-medio'),
							easing: token('--curva-dissolvenza')
						})
					);
				return;
			}
			if (!dx && !dy) return;
			const davanti = el === campo ? { zIndex: 3, position: 'relative' } : {};
			this.#corsa.push(
				el.animate(
					[
						{ translate: `${dx}px ${dy}px`, ...davanti },
						{ translate: '0 0', ...davanti }
					],
					{ duration: durata('--t-colonne'), easing: token('--curva-entrata') }
				)
			);
		});
		if (inFondo && turni) turni.scrollTop = turni.scrollHeight;
	}

	/** La linea intera, accanto al risultato, esce con lui dove la forma col risultato nascosto è la compatta. */
	#lineaCambiaForma(): boolean {
		return (
			radice().hasAttribute('data-altezza-corta') &&
			!!q('.linea') &&
			!q('.linea')!.hasAttribute('data-compatta')
		);
	}

	/** Lo scambio: la radice, lo stato visto e (con `flushSync`) i pezzi di Svelte che ne dipendono, prima di misurare. */
	#scambia(nascosto: boolean): void {
		radice().toggleAttribute('data-senza-risultato', nascosto);
		this.nascostoVisto = nascosto;
		flushSync();
	}

	/**
	 * Nascondere (`da`: il comando o i tasti). Prima il risultato si fa da parte (sfuma e scivola verso il bordo, `--t-breve`),
	 * poi la chat prende il posto (`--t-colonne`). Il fuoco va a «La pagina» se era nel risultato o su «Mostra solo la chat».
	 */
	nascondi({ da = 'comando' }: { da?: 'comando' | 'tasti' | 'confine' } = {}): void {
		const anteprima = q('#palco') ?? q('.anteprima');
		if (this.nascostoVisto || this.#uscita || !this.puoNascondere() || !anteprima) return;
		this.#ferma();
		const confine = q('[data-confine]');
		const comando = q('[data-nascondi-risultato]');
		const attivo = document.activeElement;
		const fuocoDentro = anteprima.contains(attivo) || attivo === confine || attivo === comando;
		preferences.setRisultatoNascosto(true);
		this.togliNovita();
		const piano = ridotto();
		const t1 = {
			duration: durata('--t-breve'),
			easing: token('--curva-sfuma-via'),
			fill: 'forwards' as FillMode
		};
		const lineaEsce = !piano && this.#lineaCambiaForma();
		const uscenti = [confine, comando, lineaEsce ? q('.linea') : null].filter(
			(e): e is HTMLElement => !!e
		);
		this.#uscenti = uscenti;
		const spostamentoRitorno = token('--spostamento-ritorno');
		const uscita = anteprima.animate(
			piano
				? [{ opacity: 1 }, { opacity: 0 }]
				: [
						{ opacity: 1, translate: '0 0' },
						{ opacity: 0, translate: `${spostamentoRitorno} 0` }
					],
			t1
		);
		this.#uscita = uscita;
		const insieme = uscenti.map((el) => el.animate([{ opacity: 1 }, { opacity: 0 }], t1));
		const cambia = () => {
			if (this.#uscita !== uscita) return;
			this.#uscita = null;
			this.#uscenti = [];
			const pezzi = this.#pezzi();
			const prima = pezzi.map(inizio);
			this.#scambia(true);
			// la linea ha la sua forma nuova, la misura dopo: la animazione parte dai posti di prima
			this.#muovi(prima, pezzi);
			const dopoFuoco = document.activeElement;
			if (fuocoDentro || da === 'comando' || dopoFuoco === document.body)
				q('.conversazione__testa [data-apri-anteprima]')?.focus({ preventScroll: true });
			annuncia(m.risultato_annuncio_nascosto());
			uscita.cancel();
			for (const a of insieme) a.cancel();
		};
		uscita.onfinish = cambia;
		uscita.oncancel = () => {
			for (const a of insieme) a.cancel();
		};
	}

	/**
	 * Riaprire: la chat torna al suo posto e il risultato entra subito dopo (`--t-scatto`), sfumando e scivolando da destra.
	 * Se si riapre mentre il risultato sta ancora uscendo, tutto ciò che usciva torna da dov'è.
	 */
	mostra({ fuoco = null }: { fuoco?: 'comando' | null } = {}): void {
		const anteprima = q('#palco') ?? q('.anteprima');
		if (this.#uscita) {
			const opacita: [HTMLElement, number][] = [anteprima, ...this.#uscenti]
				.filter((e): e is HTMLElement => !!e)
				.map((el) => [el, parseFloat(getComputedStyle(el).opacity)]);
			this.#ferma();
			this.#uscenti = [];
			preferences.setRisultatoNascosto(false);
			for (const [el, o] of opacita)
				this.#corsa.push(
					el.animate([{ opacity: o }, { opacity: 1 }], {
						duration: durata('--t-medio'),
						easing: token('--curva-dissolvenza')
					})
				);
			return;
		}
		// al telefono, o senza un risultato in pagina, non c'è niente da riaprire (la scelta resta ricordata)
		if (!this.nascostoVisto || !anteprima) return;
		this.#ferma();
		const piano = ridotto();
		const dopo = piano ? 0 : durata('--t-scatto'); // il risultato entra quasi subito
		const pezzi = this.#pezzi();
		const prima = pezzi.map(inizio);
		const daRiapri = document.activeElement === q('.conversazione__testa [data-apri-anteprima]');
		const vecchio = ui.novitaRisultato;
		preferences.setRisultatoNascosto(false);
		this.#scambia(false);
		this.#muovi(prima, pezzi, dopo);
		const nuova = q('#palco') ?? q('.anteprima');
		const confine = q('[data-confine]');
		const comando = q('[data-nascondi-risultato]');
		if (nuova) {
			this.#corsa.push(
				nuova.animate([{ opacity: 0 }, { opacity: 1 }], {
					duration: durata(piano ? '--t-medio' : '--t-dissolvenza'),
					easing: token('--curva-dissolvenza'),
					delay: dopo,
					fill: 'backwards'
				})
			);
			if (!piano)
				this.#corsa.push(
					nuova.animate(
						[{ translate: `${token('--spostamento-ritorno')} 0` }, { translate: '0 0' }],
						{
							duration: durata('--t-colonne'),
							easing: token('--curva-entrata'),
							delay: dopo,
							fill: 'backwards'
						}
					)
				);
		}
		for (const el of [confine, comando])
			if (el)
				this.#corsa.push(
					el.animate([{ opacity: 0 }, { opacity: 1 }], {
						duration: durata('--t-dissolvenza'),
						easing: token('--curva-dissolvenza'),
						delay: dopo,
						fill: 'backwards'
					})
				);
		this.togliNovita();
		if (fuoco === 'comando' || daRiapri) comando?.focus({ preventScroll: true });
		dispatchEvent(new Event('resize')); // il segnale sulla pagina e la linea si rimisurano al posto nuovo
		annuncia(vecchio ? m.risultato_annuncio_aperto_novita() : m.risultato_annuncio_aperto());
	}

	alterna(o: { da?: 'comando' | 'tasti' | 'confine' } = { da: 'tasti' }): void {
		if (this.nascostoVisto || this.#uscita) this.mostra();
		else this.nascondi(o);
	}

	// ── Qualcosa da vedere, col risultato nascosto ────────────────────────────────
	/** Il segno si toglie (riaprendo, nascondendo di nuovo, o quando la persona ha già visto). */
	togliNovita(): void {
		ui.novitaRisultato = false;
	}
}

export const colonne = new Colonne();

/** Il segno delle novità entra come nel disegno: da zero con la curva d'entrata; con meno movimento solo una dissolvenza. */
export const segnoNovita: Azione = (nodo) => {
	if (typeof nodo.animate !== 'function') return { destroy() {} };
	const piano = ridotto();
	nodo.animate(
		piano
			? [{ opacity: 0 }, { opacity: 1 }]
			: [
					{ opacity: 0, scale: 0 },
					{ opacity: 1, scale: 1 }
				],
		{
			duration: durata(piano ? '--t-medio' : '--t-entrata'),
			easing: token(piano ? '--curva-dissolvenza' : '--curva-entrata')
		}
	);
	return { destroy() {} };
};

// ── Il confine ───────────────────────────────────────────────────────────────────

/**
 * Il separatore fra la chat e il risultato (WAI-ARIA APG, «Window Splitter»): il trascinamento (mouse, penna, dito: pointer
 * events con la cattura, il gesto non si perde sopra la pagina), le frecce (il 5% della finestra, con Maiusc il 20%),
 * Home e Fine ai limiti, Invio nasconde il risultato, Esc durante un trascinamento lo annulla, il doppio clic torna alla
 * misura di serie. Dice al lettore il valore in per cento (`aria-valuenow`, `-valuemin`, `-valuemax`, `-valuetext`).
 */
export const confine: Azione = (nodo) => {
	let presa: { id: number; da: number; x0: number; mosso: boolean } | null = null;
	const destraSinistra = () => getComputedStyle(radice()).direction === 'rtl';
	/** Col risultato nascosto il confine non c'è (né a vista né nel Tab); nella casa sì: a destra ci sono i progetti. */
	const spento = () => colonne.nascostoVisto && !nellaCasa();

	function dici(): void {
		// un separatore che si può raggiungere con Tab ha sempre il suo valore (WAI-ARIA: `aria-valuenow` è richiesto), anche prima
		// del primo disegno e dove non si vede (telefono, risultato nascosto): lì resta quello di prima, o zero
		if (!nodo.hasAttribute('aria-valuenow')) {
			nodo.setAttribute('aria-valuemin', '0');
			nodo.setAttribute('aria-valuemax', '100');
			nodo.setAttribute('aria-valuenow', '0');
		}
		if (ui.stretta || spento()) return;
		const { min, max } = colonne.limiti();
		const finestra = corpo()?.clientWidth ?? 0;
		const x = larghezzaChat();
		nodo.setAttribute('aria-valuemin', String(percento(min, finestra)));
		nodo.setAttribute('aria-valuemax', String(percento(max, finestra)));
		nodo.setAttribute('aria-valuenow', String(percento(x, finestra)));
		nodo.setAttribute('aria-valuetext', m.colonne_confine_valore({ n: percento(x, finestra) }));
	}
	const limitato = (limite: 'min' | 'max' | '') => {
		nodo.toggleAttribute('data-al-limite', !!limite);
		radice().setAttribute('data-confine-preso', limite);
	};

	function giu(e: PointerEvent): void {
		if (e.button !== 0 || ui.stretta || spento()) return;
		// niente preventDefault: il clic del mouse dà il fuoco al confine come a ogni comando (l'anello è per la tastiera)
		presa = { id: e.pointerId, da: e.clientX, x0: larghezzaChat(), mosso: false };
		nodo.setPointerCapture(e.pointerId);
		nodo.setAttribute('data-preso', '');
		radice().setAttribute('data-confine-preso', '');
	}
	function muovi(e: PointerEvent): void {
		if (!presa || e.pointerId !== presa.id) return;
		const dx = e.clientX - presa.da;
		if (!presa.mosso && Math.abs(dx) < 2) return;
		presa.mosso = true;
		limitato(colonne.metti(presa.x0 + (destraSinistra() ? -dx : dx), { ricorda: false }));
		dici();
	}
	function lascia(e?: Event): void {
		if (!presa || (e instanceof PointerEvent && e.pointerId !== presa.id)) return;
		if (presa.mosso) {
			const rem = parseFloat(
				larghezzaInRem(larghezzaChat(), parseFloat(getComputedStyle(radice()).fontSize))
			);
			preferences.setColonnaChat(rem);
		}
		presa = null;
		nodo.removeAttribute('data-preso');
		nodo.removeAttribute('data-al-limite');
		radice().removeAttribute('data-confine-preso');
		dici();
	}
	const trascinamentoDelSistema = (e: Event) => e.preventDefault();
	// mentre il confine è preso nessun trascinamento del sistema parte da sotto di lui (#423): il browser decide da dove parte quando
	// il mouse si è già mosso, nel punto in cui è stato premuto, e spostata la colonna lì c'è ciò che stava accanto al confine (nella
	// casa la miniatura di una tessera: un'immagine si trascina da sé). Il gesto finiva al primo movimento (`pointercancel`).
	const nessunTrascinamentoSeEPreso = (e: Event) => {
		if (presa) e.preventDefault();
	};
	const alFondo = () => lascia();

	function tasto(e: KeyboardEvent): void {
		if (e.altKey || e.ctrlKey || e.metaKey || spento()) return;
		const { min, max } = colonne.limiti();
		const finestra = corpo()?.clientWidth ?? 0;
		const x = larghezzaChat();
		const passoToken = token(e.shiftKey ? '--confine-passo-lungo' : '--confine-passo');
		const passo = passoToken.endsWith('%')
			? passoTastiera(finestra, parseFloat(passoToken))
			: lungo(e.shiftKey ? '--confine-passo-lungo' : '--confine-passo');
		let limite: 'min' | 'max' | '' | null = null;
		const spostamento = spostamentoDaTasto(e.key, passo, { destraSinistra: destraSinistra() });
		if (spostamento !== null) limite = colonne.metti(x + spostamento);
		else if (e.key === 'Home') colonne.salta(() => (limite = colonne.metti(min)));
		else if (e.key === 'End') colonne.salta(() => (limite = colonne.metti(max)));
		else if (e.key === 'Enter') {
			e.preventDefault();
			if (!nellaCasa()) colonne.nascondi({ da: 'confine' }); // nella casa non c'è un risultato da nascondere
			return;
		} else if (e.key === 'Escape' && presa) {
			colonne.metti(presa.x0);
			lascia();
			return;
		} else return;
		e.preventDefault();
		dici();
		requestAnimationFrame(dici);
		// al limite il trattino si accorcia per un attimo: la freccia è arrivata, e più in là non si va
		if (limite) {
			nodo.setAttribute('data-al-limite', '');
			setTimeout(() => nodo.removeAttribute('data-al-limite'), durata('--t-entrata'));
		}
	}

	nodo.addEventListener('pointerdown', giu);
	nodo.addEventListener('pointermove', muovi);
	nodo.addEventListener('pointerup', lascia);
	nodo.addEventListener('pointercancel', lascia);
	nodo.addEventListener('lostpointercapture', lascia);
	nodo.addEventListener('dragstart', trascinamentoDelSistema);
	nodo.addEventListener('dblclick', () => {
		colonne.diSerie();
		requestAnimationFrame(dici);
	});
	nodo.addEventListener('keydown', tasto);
	// un gesto che finisce fuori dalla finestra, o un trascinamento del sistema che si prende il puntatore
	addEventListener('pointerup', alFondo, true);
	addEventListener('dragstart', nessunTrascinamentoSeEPreso, true);
	addEventListener('blur', alFondo);
	addEventListener('resize', dici);
	addEventListener('forma', dici);
	dici();
	requestAnimationFrame(dici);
	return {
		destroy() {
			nodo.removeEventListener('pointerdown', giu);
			nodo.removeEventListener('pointermove', muovi);
			nodo.removeEventListener('pointerup', lascia);
			nodo.removeEventListener('pointercancel', lascia);
			nodo.removeEventListener('lostpointercapture', lascia);
			nodo.removeEventListener('dragstart', trascinamentoDelSistema);
			nodo.removeEventListener('keydown', tasto);
			removeEventListener('pointerup', alFondo, true);
			removeEventListener('dragstart', nessunTrascinamentoSeEPreso, true);
			removeEventListener('blur', alFondo);
			removeEventListener('resize', dici);
			removeEventListener('forma', dici);
			radice().removeAttribute('data-confine-preso');
		}
	};
};

// ── Il nome del comando «Mostra solo la chat» al tocco ───────────────────────────────

/**
 * Al tocco non c'è il passaggio del mouse, e il nome del comando si legge tenendo il dito sul comando (`--tocco-lungo`,
 * 500 ms) senza nascondere il risultato; resta per `--nome-tocco-durata`, o fino a un tocco altrove. Col mouse e con la
 * penna niente: il mouse ha il passaggio, la penna il fuoco, il lettore di schermo il nome del comando.
 */
export const nomeAlTocco: Azione = (nodo) => {
	let tenuto: ReturnType<typeof setTimeout> | undefined;
	let finito: ReturnType<typeof setTimeout> | undefined;
	let tenutoAbbastanza = false;
	const togli = () => {
		clearTimeout(tenuto);
		clearTimeout(finito);
		nodo.removeAttribute('data-mostra');
	};
	const giu = (e: PointerEvent) => {
		if (e.pointerType !== 'touch') return;
		tenutoAbbastanza = false;
		clearTimeout(tenuto);
		clearTimeout(finito);
		tenuto = setTimeout(() => {
			tenutoAbbastanza = true;
			nodo.setAttribute('data-mostra', 'nome');
			finito = setTimeout(togli, durata('--nome-tocco-durata'));
		}, durata('--tocco-lungo'));
	};
	const finisce = () => clearTimeout(tenuto);
	const menuDelSistema = (e: Event) => {
		if (matchMedia('(pointer: coarse)').matches) e.preventDefault();
	};
	const altrove = (e: Event) => {
		if (!nodo.contains(e.target as Node)) togli();
	};
	// chi ha tenuto premuto per leggere il nome non ha chiesto di nascondere: il clic che segue non nasconde
	const clic = (e: MouseEvent) => {
		if (!tenutoAbbastanza) return;
		tenutoAbbastanza = false;
		e.preventDefault();
		e.stopImmediatePropagation();
	};
	nodo.addEventListener('pointerdown', giu);
	for (const n of ['pointerup', 'pointercancel', 'pointerleave']) nodo.addEventListener(n, finisce);
	nodo.addEventListener('contextmenu', menuDelSistema);
	nodo.addEventListener('click', clic, true);
	document.addEventListener('pointerdown', altrove, true);
	return {
		destroy() {
			togli();
			nodo.removeEventListener('pointerdown', giu);
			for (const n of ['pointerup', 'pointercancel', 'pointerleave'])
				nodo.removeEventListener(n, finisce);
			nodo.removeEventListener('contextmenu', menuDelSistema);
			nodo.removeEventListener('click', clic, true);
			document.removeEventListener('pointerdown', altrove, true);
		}
	};
};
