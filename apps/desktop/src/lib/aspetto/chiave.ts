/**
 * Il movimento della carta della chiave (#398, `percorso-v1.8.49`, `chiavi.js` del disegno): dove sta la carta quando arriva, e come si chiude. Tempi e curve dai
 * token (`--t-entrata`, `--t-uscita`, `--curva-*`): qui non c'è un numero.
 *
 * - `portaInVista`: all'arrivo la lista porta in vista la carta intera se ci sta; se no il pozzetto (la frase col lucchetto, il campo, i comandi); se no il campo
 *   e i comandi; se no il campo, sempre sopra il campo della chat e sopra la linea. Dove nemmeno così ci sta, prima si nasconde la linea finché la carta è aperta
 *   (`data-chiave-aperta`), poi Allega e Detta (`data-chiave-stretta`, il telefono col testo al 200%). Dove la colonna intera scorre (il campo della chat le sta sopra) la
 *   carta, che è l'ultima cosa, prende sotto lo spazio che manca, e se lo porta via chiudendosi.
 * - `chiudiLaCarta`: la carta si chiude in un movimento solo (I2 del disegno). Un contenitore alto quanto lei prende il suo posto e si stringe fino all'altezza
 *   della riga mentre lei sfuma dentro; la riga, e ciò che segue nel turno, compaiono alla fine. Nessun fotogramma in cui la lista sale per poi scendere.
 */
import { curva, durata, ridotto, token } from './movimento';

const radice = (): HTMLElement => document.documentElement;
const R = (el: Element): DOMRect => el.getBoundingClientRect();

/** La lista dei turni, se scorre da sé; se no (il testo grande sul telefono) scorre l'intera colonna. */
export function chiScorre(lista: HTMLElement): HTMLElement {
	return getComputedStyle(lista).overflowY === 'visible'
		? (lista.closest<HTMLElement>('.app__corpo') ?? (document.scrollingElement as HTMLElement))
		: lista;
}

/** Ciò che sta sopra il contenuto della lista e lo copre: il campo della chat e, se non è nascosta, la linea. */
function coperture(): HTMLElement[] {
	const aperta = radice().hasAttribute('data-chiave-aperta');
	return [
		document.querySelector<HTMLElement>('.conversazione__campo'),
		aperta ? null : document.querySelector<HTMLElement>('section.linea')
	].filter(
		(el): el is HTMLElement =>
			!!el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden'
	);
}

/** Il rettangolo dove si vede il contenuto della lista, senza ciò che le sta sopra (il campo della chat, la linea). */
function spazio(lista: HTMLElement, s: HTMLElement): { alto: number; basso: number } {
	const r = s === lista ? R(lista) : { top: 0, bottom: innerHeight };
	let alto = r.top;
	let basso = r.bottom;
	for (const el of coperture()) {
		const e = R(el);
		if (e.top < basso && e.bottom > alto + 1 && e.top > alto) basso = Math.min(basso, e.top);
	}
	if (s !== lista) {
		const testa = document.querySelector<HTMLElement>(
			'.conversazione__testa, .conversazione__progetto'
		);
		if (testa && getComputedStyle(testa).position === 'sticky')
			alto = Math.max(alto, R(testa).bottom);
	}
	return { alto, basso };
}

/** Scorre `s` fino a `meta` in `ms`, con la curva d'entrata (con meno movimento, di colpo). */
function scorriA(s: HTMLElement, meta: number, ms: number): void {
	const da = s.scrollTop;
	const a = Math.max(0, Math.min(meta, s.scrollHeight - s.clientHeight));
	if (ridotto() || !ms || Math.abs(a - da) < 1) {
		s.scrollTop = a;
		return;
	}
	const f = curva('--curva-entrata', s);
	const t0 = performance.now();
	const passo = (adesso: number) => {
		const k = Math.min(1, (adesso - t0) / ms);
		s.scrollTop = da + (a - da) * f(k);
		if (k < 1) requestAnimationFrame(passo);
	};
	requestAnimationFrame(passo);
}

/**
 * La carta appena arrivata, in vista (I1). Torna vero se la lista deve restare attaccata in fondo (la lista la porta in fondo e la segue da sé: il chiamante),
 * falso se qui si è già scelto dove sta (la carta troppo alta mostra il suo inizio, e la lista non segue la coda).
 */
export function portaInVista(lista: HTMLElement, carta: HTMLElement): { seguiIlFondo: boolean } {
	const pozzo = carta.querySelector<HTMLElement>('.chiave__pozzo');
	const campoK = carta.querySelector<HTMLElement>('.chiave__campo');
	const comandi = carta.querySelector<HTMLElement>('.chiave__comandi');
	if (!pozzo || !campoK || !comandi) return { seguiIlFondo: true };
	const s = chiScorre(lista);
	const aria = parseFloat(getComputedStyle(radice()).fontSize) * 0.75;
	const misura = () => {
		const sp = spazio(lista, s);
		const alto = sp.basso - sp.alto - 2 * aria;
		const k = R(carta);
		const p = R(pozzo);
		const f = R(campoK);
		const m = R(comandi);
		return { sp, alto, k, p, f, m, fm: m.bottom - f.top };
	};
	let x = misura();
	// dove non ci stanno nemmeno il campo e i comandi, prima via la linea; poi, se ancora non bastasse, Allega e Detta del campo della chat
	if (x.fm > x.alto) {
		radice().setAttribute('data-chiave-aperta', '');
		x = misura();
	}
	if (x.fm > x.alto) {
		radice().setAttribute('data-chiave-stretta', '');
		x = misura();
	}
	// la carta intera, se ci sta; se no il pozzetto in fondo allo spazio; se no il campo e i comandi; se no il campo
	let delta: number;
	if (x.k.height <= x.alto) delta = x.k.bottom + aria - x.sp.basso;
	else if (x.p.height <= x.alto) delta = x.p.bottom + aria - x.sp.basso;
	else if (x.fm <= x.alto) delta = x.m.bottom + aria - x.sp.basso;
	else delta = x.f.bottom + aria - x.sp.basso;
	// dove la colonna intera scorre e il campo della chat le sta sopra, la carta non può salire oltre il fondo: le si dà sotto lo spazio che manca
	const manca = s.scrollTop + delta - (s.scrollHeight - s.clientHeight);
	if (manca > 1) carta.style.marginBlockEnd = `${Math.ceil(manca)}px`;
	const meta = s.scrollTop + delta;
	const inFondo = meta >= s.scrollHeight - s.clientHeight - 2;
	scorriA(s, meta, durata('--t-entrata', carta));
	// a entrata finita si guarda com'è andata: il layout può cambiare dopo la misura (l'invito del campo della chat, i caratteri, Allega e Detta che spariscono) e con la
	// carta più alta dello spazio la misura sola non basta (390×844 al 200% con l'avviso «già in Git»: il campo restava 8 px sotto il campo della chat)
	setTimeout(() => ripassa(lista, carta, aria), durata('--t-entrata', carta) + 80);
	return { seguiIlFondo: inFondo };
}

/** Il campo della chiave, dove sta il fuoco, deve stare in vista sopra ciò che lo copre: se non c'è, si scorre di quanto manca (e se non c'è posto sotto la carta, glielo si dà). */
export function ripassa(lista: HTMLElement, carta: HTMLElement, aria?: number): void {
	aria ??= parseFloat(getComputedStyle(radice()).fontSize) * 0.75;
	const campoK = carta.querySelector<HTMLElement>('.chiave__campo');
	if (!carta.isConnected || !campoK || carta.classList.contains('chiave--via')) return;
	const s = chiScorre(lista);
	const sp = spazio(lista, s);
	const f = R(campoK);
	const manca =
		f.bottom + aria > sp.basso ? f.bottom + aria - sp.basso : f.top < sp.alto ? f.top - sp.alto : 0;
	if (Math.abs(manca) < 1) return;
	const meta = s.scrollTop + manca;
	const oltre = meta - (s.scrollHeight - s.clientHeight);
	if (oltre > 1)
		carta.style.marginBlockEnd = `${(parseFloat(carta.style.marginBlockEnd) || 0) + Math.ceil(oltre)}px`;
	scorriA(s, meta, durata('--t-breve', carta));
}

/** La carta è troppo alta per ciò che la lista lascia in vista (con meno di tre righe d'aria sopra, la sua prima riga finirebbe sotto il bordo sfumato)? */
export function piuAltaDiCioCheSiVede(lista: HTMLElement, carta: HTMLElement): boolean {
	const s = chiScorre(lista);
	const campo = document.querySelector<HTMLElement>('.conversazione__campo');
	const visibile = s.clientHeight - (s === lista ? 0 : (campo?.offsetHeight ?? 0));
	return carta.offsetHeight > visibile - 3 * parseFloat(getComputedStyle(radice()).fontSize);
}

/**
 * Togli gli attributi che nascondono la linea, Allega e Detta mentre la carta è aperta. La linea e i comandi tornano sotto ciò che c'è: il browser, che tiene fermo ciò che
 * sta sotto di loro (l'ancoraggio dello scorrimento, `overflow-anchor`), farebbe scorrere la colonna della loro altezza in un fotogramma (a 320×568 al 200%: 263 px).
 * Per un attimo l'ancoraggio non c'è (`data-chiave-chiude`, `aspetto.css`): il turno resta dov'è e la linea ricompare sotto.
 */
export function ridaiLaLineaEIComandi(): void {
	const r = radice();
	if (!r.hasAttribute('data-chiave-aperta') && !r.hasAttribute('data-chiave-stretta')) return;
	r.setAttribute('data-chiave-chiude', '');
	r.removeAttribute('data-chiave-aperta');
	r.removeAttribute('data-chiave-stretta');
	requestAnimationFrame(() => requestAnimationFrame(() => r.removeAttribute('data-chiave-chiude')));
}

export interface ChiusuraDellaCarta {
	/** Il posto della carta, che diventa il contenitore che si stringe (`.chiave-chiude`). */
	posto: HTMLElement;
	carta: HTMLElement;
	riga: HTMLElement;
	/** Ciò che segue nel turno e compare alla fine insieme alla riga (il passo che riprende, la risposta di «Fermato»), già al suo posto. */
	seguito: readonly HTMLElement[];
	/** L'altezza della carta prima di tutto, con lo spazio che le è stato dato sotto. */
	altezzaCarta: number;
	/** Quando il movimento è finito (subito, con meno movimento). */
	fatto: () => void;
}

/**
 * La carta che si chiude (I2): un contenitore alto quanto lei (meno ciò che segue nel turno, che c'è già) si stringe fino alla riga mentre la carta sfuma dentro di lui;
 * la riga e ciò che segue compaiono alla fine. Chi chiama ha già messo carta e riga dentro il contenitore (la carta fuori dal flusso, `.chiave--via`).
 */
export function chiudiLaCarta({
	posto,
	carta,
	riga,
	seguito,
	altezzaCarta,
	fatto
}: ChiusuraDellaCarta): void {
	if (ridotto()) {
		fatto();
		return;
	}
	const h2 = riga.offsetHeight;
	const gap = parseFloat(getComputedStyle(posto.parentElement ?? posto).rowGap) || 0;
	const uscita = durata('--t-uscita', posto);
	const breve = durata('--t-breve', posto);
	const standard = token('--curva-standard', posto) || 'ease';
	// il contenitore parte alto quanto la carta (n3 del secondo giudizio: se parte più basso per far posto a ciò che segue, la carta viene tagliata in basso al primo
	// fotogramma e al suo posto resta un vuoto), e si stringe fino alla riga. Ciò che segue (il passo che riprende) apre il suo posto nello stesso tempo, dal nulla:
	// il turno cresce di quanto il passo aggiunge e cala di quanto la carta lascia, con la stessa curva, in un verso solo
	posto.style.height = `${altezzaCarta}px`;
	carta.animate([{ opacity: 1 }, { opacity: 0 }], {
		duration: uscita,
		easing: token('--curva-sfuma-via', posto) || 'ease',
		fill: 'forwards'
	});
	for (const el of [riga, ...seguito])
		el.animate([{ opacity: 0 }, { opacity: 1 }], {
			duration: breve,
			delay: uscita - breve / 2,
			easing: token('--curva-dissolvenza', posto) || 'ease',
			fill: 'backwards'
		});
	for (const el of seguito) {
		// il posto di ciò che segue si apre dal nulla: l'altezza, i riempimenti e lo spazio che lo separa dal vicino partono da zero (un riempimento che resta lo terrebbe
		// più alto di zero e il turno crescerebbe di quanto vale), e fino alla fine ciò che non ci sta è tagliato
		const stile = getComputedStyle(el);
		const pieno = stile.boxSizing === 'border-box';
		const riempimento = [parseFloat(stile.paddingTop) || 0, parseFloat(stile.paddingBottom) || 0];
		const h = pieno ? el.offsetHeight : el.offsetHeight - riempimento[0]! - riempimento[1]!;
		const sicuro = el.style.overflow;
		el.style.overflow = 'hidden';
		const apri = el.animate(
			[
				{ height: '0px', paddingTop: '0px', paddingBottom: '0px' },
				{
					height: `${h}px`,
					paddingTop: `${riempimento[0]}px`,
					paddingBottom: `${riempimento[1]}px`
				}
			],
			{ duration: uscita, easing: standard, fill: 'backwards' }
		);
		const rimetti = () => {
			el.style.overflow = sicuro;
		};
		apri.onfinish = rimetti;
		apri.oncancel = rimetti;
	}
	// il turno è una griglia: lo spazio fra la carta e ciò che segue (`gap`) c'è da subito, e il turno crescerebbe di quanto vale (8 px: la lista sale per poi scendere). Il
	// contenitore lo cede con un margine che parte negativo (conta nella traccia della griglia) e arriva a zero con lui
	if (seguito.length)
		posto.animate([{ marginBlockEnd: `${-gap}px` }, { marginBlockEnd: '0px' }], {
			duration: uscita,
			easing: standard,
			fill: 'backwards'
		});
	const a = posto.animate([{ height: `${altezzaCarta}px` }, { height: `${h2}px` }], {
		duration: uscita,
		easing: standard,
		fill: 'forwards'
	});
	a.onfinish = fatto;
	// la carta interrotta (la chat lasciata, l'elemento tolto) non lascia il contenitore a metà
	a.oncancel = fatto;
}
