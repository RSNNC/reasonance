/**
 * La tastiera del design system come azioni Svelte (porting, PIANO §2.5): le regole di `percorso/tastiera.js` e di
 * `costruzione.md`, riscritte per gli elementi che Svelte mette e toglie (lo script del percorso si aggancia a ciò che c'è
 * al caricamento). Non cambiano come appare né come si muove nulla: dicono dove va il fuoco e che cosa fanno i tasti.
 *
 * - `menu`: frecce fra le voci, Home e Fine, una lettera porta alla voce che comincia così, Tab e Maiusc+Tab girano
 *   dentro; nelle righe di scelte (`radiogroup`) le frecce a destra e a sinistra; Esc chiude e il fuoco torna a chi l'ha
 *   aperto (`onesc`, e `fuocoCheTorna`).
 * - `gruppo`: gruppi di scelta (`radiogroup`) e schede (`tablist`): un solo posto nel giro del Tab, le frecce, Home e
 *   Fine; la freccia sceglie.
 * - `elenco`: le righe di un elenco (Progetti e chat): frecce fra le righe e dalla ricerca alla prima, Home e Fine, a
 *   destra e a sinistra fra la riga e il suo comando.
 * - `pista`: la linea, Home e Fine fra i punti. `tessere`: le tessere della casa, le frecce, Home e Fine.
 * - `fuocoCheTorna`: chiuso ciò che si era aperto, o sparito il comando che aveva il fuoco, il fuoco torna dove la persona
 *   era, se usava la tastiera; mai una trappola per chi esce con Tab.
 * - `albero`: un `tree` con le frecce (su e giù fra le voci, a destra apre o entra, a sinistra chiude o risale), Home e
 *   Fine.
 * - Esc chiude una cosa sola, in quest'ordine (percorso-v1.3, NOTE.md «Regola della tastiera: Esc»): una conferma o una
 *   finestra con il velo; un menu, «Progetti e chat», la scheda del punto, «Indica una parte»; «com'era»; solo allora
 *   l'avviso più nuovo che si può chiudere. Con il fuoco dentro un avviso, Esc chiude quello. `escPrima` dice se c'è
 *   qualcosa che viene prima di un certo gradino.
 */

type Azione<P = undefined> = (
	nodo: HTMLElement,
	parametri?: P
) => { update?: (p: P) => void; destroy: () => void };

const FUOCO =
	'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

/** Si vede ed è nel giro: non sta in un ramo nascosto o inerte. */
export function visibile(el: Element): boolean {
	return (
		!el.closest('[hidden], [inert]') &&
		el.getClientRects().length > 0 &&
		getComputedStyle(el).visibility !== 'hidden'
	);
}

const fuoco = (el: HTMLElement | undefined) => el?.focus({ preventScroll: true });

// L'ultimo gesto: la tastiera o il puntatore. Il fuoco si rimette solo a chi usa la tastiera.
let tastiera = false;
if (typeof window !== 'undefined') {
	addEventListener('keydown', () => (tastiera = true), true);
	addEventListener('pointerdown', () => (tastiera = false), true);
}
/** Per le prove: dice quale gesto è stato l'ultimo. */
export const usaLaTastiera = (si: boolean) => (tastiera = si);

// ── Menu ─────────────────────────────────────────────────────────────────────────
export interface OpzioniMenu {
	/** Esc: chi ha aperto il menu lo chiude (e il fuoco torna a lui). */
	onesc?: () => void;
}
export const menu: Azione<OpzioniMenu> = (nodo, parametri = {}) => {
	let p = parametri;
	let scritto = '';
	let quando = 0;
	const voci = () =>
		[...nodo.querySelectorAll<HTMLElement>('button, a[href], [role^="menuitem"]')].filter(
			(v, i, a) => visibile(v) && a.indexOf(v) === i
		);
	const tasti = (e: KeyboardEvent) => {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		if (e.key === 'Escape' && p.onesc) {
			e.preventDefault();
			p.onesc();
			return;
		}
		const v = voci();
		if (!v.length) return;
		const i = v.indexOf(document.activeElement as HTMLElement);
		const vai = (j: number) => {
			e.preventDefault();
			fuoco(v[(j + v.length) % v.length]);
		};
		const t = e.target as HTMLElement;
		if (e.key === 'ArrowDown') vai(i + 1);
		else if (e.key === 'ArrowUp') vai(i < 0 ? v.length - 1 : i - 1);
		else if (e.key === 'Home') vai(0);
		else if (e.key === 'End') vai(v.length - 1);
		else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && t.matches('[role="radio"]')) {
			// i modelli di una stessa AI stanno in riga
			const g = [
				...(t.closest('[role="radiogroup"]')?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])
			];
			const k = g.indexOf(t);
			e.preventDefault();
			fuoco(g[(k + (e.key === 'ArrowRight' ? 1 : g.length - 1)) % g.length]);
		} else if (e.key === 'Tab') {
			if (e.shiftKey && i <= 0) {
				e.preventDefault();
				fuoco(v.at(-1));
			} else if (!e.shiftKey && i === v.length - 1) {
				e.preventDefault();
				fuoco(v[0]);
			}
		} else if (e.key.length === 1 && /\p{L}/u.test(e.key)) {
			// la voce che comincia con le lettere scritte, dopo quella dov'è il fuoco
			const adesso = Date.now();
			scritto = adesso - quando > 700 ? e.key.toLowerCase() : scritto + e.key.toLowerCase();
			quando = adesso;
			const nome = (b: HTMLElement) =>
				(b.querySelector('b')?.textContent ?? b.textContent ?? '').trim().toLowerCase();
			const dopo = [...v.slice(i + 1), ...v.slice(0, i + 1)];
			const trovata =
				dopo.find((b) => nome(b).startsWith(scritto)) ??
				(scritto.length > 1 ? dopo.find((b) => nome(b).startsWith(scritto[0]!)) : undefined);
			if (trovata) {
				e.preventDefault();
				fuoco(trovata);
			}
		}
	};
	nodo.addEventListener('keydown', tasti);
	return {
		update: (n) => (p = n ?? {}),
		destroy: () => nodo.removeEventListener('keydown', tasti)
	};
};

// ── Gruppi di scelta e schede ────────────────────────────────────────────────────
const vociDelGruppo = (g: HTMLElement) =>
	[
		...g.querySelectorAll<HTMLElement>(
			g.getAttribute('role') === 'tablist' ? '[role="tab"]' : '[role="radio"]'
		)
	].filter((x) => x.closest('[role="radiogroup"], [role="tablist"]') === g);
const scelta = (el: Element) =>
	el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true';
const spenta = (el: Element) =>
	el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled === true;

/** Un solo posto nel giro del Tab: la voce scelta, o la prima che si può scegliere. */
export function posto(g: HTMLElement): void {
	const v = vociDelGruppo(g);
	if (!v.length) return;
	const uno = v.find(scelta) ?? v.find((x) => !spenta(x)) ?? v[0];
	for (const x of v) {
		const t = x === uno ? '0' : '-1';
		if (x.getAttribute('tabindex') !== t) x.setAttribute('tabindex', t);
	}
}

export const gruppo: Azione = (nodo) => {
	posto(nodo);
	const osserva = new MutationObserver(() => posto(nodo));
	osserva.observe(nodo, {
		subtree: true,
		childList: true,
		attributes: true,
		attributeFilter: ['aria-checked', 'aria-selected', 'aria-disabled', 'disabled']
	});
	const tasti = (e: KeyboardEvent) => {
		if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
		const el = (e.target as HTMLElement).closest<HTMLElement>('[role="radio"], [role="tab"]');
		if (!el || el.closest('[role="radiogroup"], [role="tablist"]') !== nodo) return;
		const avanti = ['ArrowRight', 'ArrowDown'];
		const indietro = ['ArrowLeft', 'ArrowUp'];
		if (![...avanti, ...indietro, 'Home', 'End'].includes(e.key)) return;
		const v = vociDelGruppo(nodo).filter((x) => !spenta(x) && visibile(x));
		const i = v.indexOf(el);
		if (i < 0) return;
		e.preventDefault();
		const j =
			e.key === 'Home'
				? 0
				: e.key === 'End'
					? v.length - 1
					: (i + (avanti.includes(e.key) ? 1 : -1) + v.length) % v.length;
		fuoco(v[j]);
		v[j]!.click();
		posto(nodo);
		fuoco(v[j]);
	};
	nodo.addEventListener('keydown', tasti);
	return {
		destroy: () => {
			osserva.disconnect();
			nodo.removeEventListener('keydown', tasti);
		}
	};
};

// ── Elenco (Progetti e chat) ─────────────────────────────────────────────────────
export interface OpzioniElenco {
	/** La riga (per esempio `.elenco__chat`). */
	riga: string;
	/** Il collegamento principale della riga (per esempio `a[data-chat]`). */
	principale: string;
	/** Il comando accanto (il ⋯), se c'è. */
	accanto?: string;
	/** Il campo di ricerca sopra l'elenco, se c'è. */
	cerca?: string;
}
export const elenco: Azione<OpzioniElenco> = (nodo, parametri) => {
	let o = parametri!;
	const tasti = (e: KeyboardEvent) => {
		if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
		const t = e.target as HTMLElement;
		const principali = [...nodo.querySelectorAll<HTMLElement>(`${o.riga} ${o.principale}`)].filter(
			visibile
		);
		const cerca = o.cerca ? nodo.querySelector<HTMLElement>(o.cerca) : null;
		if (cerca && t === cerca && e.key === 'ArrowDown' && principali.length) {
			e.preventDefault();
			fuoco(principali[0]);
			return;
		}
		const riga = t.closest<HTMLElement>(o.riga);
		if (!riga) return;
		// un campo di testo dentro la riga (la rinomina) tiene i suoi tasti: Home e Fine muovono il cursore, non il fuoco
		// verso un'altra chat (secondo sguardo della revisione estetica, a)
		if (t.matches('input, textarea, [contenteditable]:not([contenteditable="false"])')) return;
		const a = riga.querySelector<HTMLElement>(o.principale);
		const b = o.accanto ? riga.querySelector<HTMLElement>(o.accanto) : null;
		const i = a ? principali.indexOf(a) : -1;
		const stessoPosto = (r: HTMLElement) =>
			(t === b && o.accanto ? r.querySelector<HTMLElement>(o.accanto) : null) ??
			r.querySelector<HTMLElement>(o.principale) ??
			undefined;
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const j = i + (e.key === 'ArrowDown' ? 1 : -1);
			if (j < 0) {
				if (cerca) fuoco(cerca);
				return;
			}
			if (j >= principali.length) return;
			fuoco(stessoPosto(principali[j]!.closest<HTMLElement>(o.riga)!));
		} else if (e.key === 'Home' || e.key === 'End') {
			e.preventDefault();
			const r = (e.key === 'Home' ? principali[0] : principali.at(-1))?.closest<HTMLElement>(
				o.riga
			);
			if (r) fuoco(stessoPosto(r));
		} else if (e.key === 'ArrowRight' && t === a && b) {
			e.preventDefault();
			fuoco(b);
		} else if (e.key === 'ArrowLeft' && t === b && a) {
			e.preventDefault();
			fuoco(a);
		}
	};
	nodo.addEventListener('keydown', tasti);
	return {
		update: (n) => (o = n),
		destroy: () => nodo.removeEventListener('keydown', tasti)
	};
};

// ── La linea e le tessere ────────────────────────────────────────────────────────
export const pista: Azione<{ segni: string }> = (nodo, parametri) => {
	let o = parametri ?? { segni: '.segno[data-segno]' };
	const tasti = (e: KeyboardEvent) => {
		if ((e.key !== 'Home' && e.key !== 'End') || e.altKey || e.ctrlKey || e.metaKey) return;
		const s = [...nodo.querySelectorAll<HTMLElement>(o.segni)].filter(visibile);
		if (!s.length || !s.includes(e.target as HTMLElement)) return;
		e.preventDefault();
		fuoco(e.key === 'Home' ? s[0] : s.at(-1));
	};
	nodo.addEventListener('keydown', tasti);
	return {
		update: (n) => (o = n),
		destroy: () => nodo.removeEventListener('keydown', tasti)
	};
};

export const tessere: Azione<{ tessera: string }> = (nodo, parametri) => {
	let o = parametri ?? { tessera: '.tessera' };
	const TASTI = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
	const tasti = (e: KeyboardEvent) => {
		if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !TASTI.includes(e.key)) return;
		const t = [...nodo.querySelectorAll<HTMLElement>(o.tessera)].filter(
			(x) => visibile(x) && x.tabIndex >= 0
		);
		const qui = (e.target as HTMLElement).closest<HTMLElement>(o.tessera);
		const i = qui ? t.indexOf(qui) : -1;
		if (i < 0) return;
		e.preventDefault();
		const avanti = e.key === 'ArrowRight' || e.key === 'ArrowDown';
		fuoco(
			t[
				e.key === 'Home'
					? 0
					: e.key === 'End'
						? t.length - 1
						: (i + (avanti ? 1 : t.length - 1)) % t.length
			]
		);
	};
	nodo.addEventListener('keydown', tasti);
	return {
		update: (n) => (o = n),
		destroy: () => nodo.removeEventListener('keydown', tasti)
	};
};

// ── L'albero ─────────────────────────────────────────────────────────────────────
export const albero: Azione = (nodo) => {
	const voci = () => [...nodo.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter(visibile);
	// un solo posto nel giro del Tab: la voce che aveva il fuoco, o il file aperto, o la prima
	let ultima: HTMLElement | null = null;
	const posto = () => {
		const v = [...nodo.querySelectorAll<HTMLElement>('[role="treeitem"]')];
		const uno =
			(ultima && v.includes(ultima) ? ultima : undefined) ??
			v.find((x) => x.getAttribute('aria-current') === 'true') ??
			v[0];
		for (const x of v) {
			const t = x === uno ? '0' : '-1';
			if (x.getAttribute('tabindex') !== t) x.setAttribute('tabindex', t);
		}
	};
	posto();
	const osserva = new MutationObserver(posto);
	osserva.observe(nodo, {
		subtree: true,
		childList: true,
		attributes: true,
		attributeFilter: ['aria-current']
	});
	const dentro = (e: FocusEvent) => {
		const t = (e.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
		if (t) {
			ultima = t;
			posto();
		}
	};
	nodo.addEventListener('focusin', dentro);
	const tasti = (e: KeyboardEvent) => {
		if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
		const t = (e.target as HTMLElement).closest<HTMLElement>('[role="treeitem"]');
		if (!t) return;
		const v = voci();
		const i = v.indexOf(t);
		const aperta = t.getAttribute('aria-expanded');
		if (e.key === 'ArrowDown' && i < v.length - 1) fuoco(v[i + 1]);
		else if (e.key === 'ArrowUp' && i > 0) fuoco(v[i - 1]);
		else if (e.key === 'Home') fuoco(v[0]);
		else if (e.key === 'End') fuoco(v.at(-1));
		else if (e.key === 'ArrowRight' && aperta === 'false') t.click();
		else if (e.key === 'ArrowRight' && aperta === 'true') fuoco(v[i + 1]);
		else if (e.key === 'ArrowLeft' && aperta === 'true') t.click();
		else if (e.key === 'ArrowLeft') {
			const su = t.parentElement
				?.closest<HTMLElement>('[role="group"]')
				?.closest('li, [role="none"]');
			fuoco(su?.querySelector<HTMLElement>('[role="treeitem"]') ?? undefined);
		} else return;
		e.preventDefault();
	};
	nodo.addEventListener('keydown', tasti);
	return {
		destroy: () => {
			osserva.disconnect();
			nodo.removeEventListener('keydown', tasti);
			nodo.removeEventListener('focusin', dentro);
		}
	};
};

// ── Il fuoco non cade nel vuoto ──────────────────────────────────────────────────
/**
 * Su ciò che si apre sopra (un menu, una finestra, un elenco): ricorda chi aveva il fuoco quando è nato; quando si toglie,
 * o quando il comando che aveva il fuoco sparisce, se la persona usava la tastiera e il fuoco è finito sul corpo della
 * pagina, lo rimette lì (o al primo comando dentro, se ciò che si è aperto c'è ancora). Il fuoco che esce dalla pagina con
 * Tab non si riporta dentro.
 */
export const fuocoCheTorna: Azione<{ altrimenti?: () => HTMLElement | null }> = (
	nodo,
	parametri = {}
) => {
	let o = parametri;
	const da = document.activeElement instanceof HTMLElement ? document.activeElement : null;
	const buono = (el: HTMLElement | null | undefined): el is HTMLElement =>
		!!el && el.isConnected && visibile(el) && el.getAttribute('aria-disabled') !== 'true';
	const rimetti = () => {
		if (!tastiera || document.activeElement !== document.body || !document.hasFocus()) return;
		if (nodo.isConnected && visibile(nodo)) {
			const t = [...nodo.querySelectorAll<HTMLElement>(FUOCO)].filter(
				(x) => x.tabIndex >= 0 && visibile(x)
			);
			fuoco(t[0] ?? nodo);
			return;
		}
		const altro = o.altrimenti?.();
		fuoco([da, altro].find(buono));
	};
	// un comando dentro che sparisce mentre ha il fuoco: Svelte lo toglie (non sempre arriva un focusout), o si nasconde
	let ultimo: HTMLElement | null = null;
	const entra = (e: FocusEvent) => (ultimo = e.target as HTMLElement);
	const controlla = () => {
		if (ultimo && (!ultimo.isConnected || !visibile(ultimo))) {
			ultimo = null;
			rimetti();
		}
	};
	const esce = (e: FocusEvent) => {
		if (e.relatedTarget) return;
		setTimeout(controlla, 60);
	};
	const osserva = new MutationObserver(() => setTimeout(controlla, 0));
	osserva.observe(nodo, {
		subtree: true,
		childList: true,
		attributes: true,
		attributeFilter: ['hidden', 'inert']
	});
	nodo.addEventListener('focusin', entra);
	nodo.addEventListener('focusout', esce);
	return {
		update: (n) => (o = n ?? {}),
		destroy: () => {
			osserva.disconnect();
			nodo.removeEventListener('focusin', entra);
			nodo.removeEventListener('focusout', esce);
			// ciò che si era aperto se ne va: dopo che Svelte l'ha tolto, il fuoco torna
			setTimeout(rimetti, 0);
		}
	};
};

// ── Esc: una cosa sola, in quest'ordine ─────────────────────────────────────────────
/** I gradini di Esc, dal primo: ciò che sta sopra con il velo, ciò con cui si lavora, il passato, gli avvisi. */
const GRADINI = {
	velo: 'dialog[open]',
	lavoro: '.menu, .elenco:not([hidden]), #scheda[data-aperta], [data-indica-attiva]',
	passato: '#palco[data-passato]'
} as const;
/**
 * C'è qualcosa che Esc deve chiudere prima del gradino `gradino`? Per la scheda del punto («lavoro»): una finestra con il
 * velo o un menu; per «com'era» («passato»): anche ciò con cui si lavora (la scheda del punto, «Indica una parte»,
 * «Progetti e chat»); per gli avvisi («avvisi»): qualunque cosa dei gradini prima.
 */
export function escPrima(gradino: 'lavoro' | 'passato' | 'avvisi'): boolean {
	if (typeof document === 'undefined') return false;
	if (gradino === 'lavoro') return !!document.querySelector(`${GRADINI.velo}, .menu`);
	if (gradino === 'passato') return !!document.querySelector(`${GRADINI.velo}, ${GRADINI.lavoro}`);
	return !!document.querySelector(`${GRADINI.velo}, ${GRADINI.lavoro}, ${GRADINI.passato}`);
}

/**
 * Il sito spento (#432, come nel disegno: `spegniSito` del percorso): il fuoco va sulla prima scelta della pagina spenta che si vede
 * («Avvia il progetto», «Mostra il sito della cartella», «Apri un indirizzo»), non resta sul «…» né su «Indica una parte» spento. Vale
 * nella finestra principale e in quella staccata. Dice se l'ha trovata.
 */
export function fuocoAllaPaginaSpenta(radice: ParentNode = document): boolean {
	const scelta = [...radice.querySelectorAll<HTMLElement>('.spento__scelta')].find(visibile);
	scelta?.focus({ preventScroll: true });
	return !!scelta;
}
