/**
 * `edit-bridge`: lo script che gira **dentro** l'anteprima (FR3.9a). Evidenzia gli elementi al
 * passaggio del mouse, li (de)seleziona al clic (selezione multipla), e comunica col contenitore
 * via `postMessage`. È auto-contenuto: `previewBridgeSource` è il suo sorgente serializzato,
 * pronto da iniettare in un `<iframe>` (B1) o come init-script di una webview Tauri (B2).
 *
 * `bridgeRuntime` referenzia **solo** i propri parametri e i global del DOM: riceve il costruttore
 * di selettore e `describeElement` come argomenti (vedi nota in `element-context.ts`), così il
 * sorgente resta valido anche dopo bundling/minificazione.
 */
import { cssSelector, describeElement } from './element-context';
import type { ElementContext } from './messages';
// SnapDOM IIFE (espone `window.snapdom`), VENDORIZZATO da @zumer/snapdom v2.15.0 (MIT): il
// pacchetto non esporta i path in `dist/` (exports map), quindi ne teniamo l'IIFE prebuilt in
// `vendor/` e lo anteponiamo allo script iniettato → la cattura screenshot gira in-pagina,
// cross-platform (#222 slice-1b). Aggiornarlo = ricopiare il dist della versione desiderata.
import snapdomIife from './vendor/snapdom.iife.js?raw';
import { pilotSource } from './pilot';
import { paroleDelleParti } from './parti';
import { m } from '../paraglide/messages.js';

/**
 * Le parole che il bridge dice dentro la pagina. Il bridge gira nel sito della persona e non può importare niente: le
 * parole gli arrivano come ultimo argomento, già nella lingua dell'app. `parole` dà a ogni tipo di elemento il suo nome
 * («il titolo», «la foto»), che sta nella linguetta della cornice (percorso, `.segnale__nome`); dove il tipo non c'è, `elemento`
 * con il segnaposto `{tag}`.
 */
interface TestiBridge {
	parole: Record<string, string>;
	elemento: string;
	motoreNonDisponibile: string;
	catturaVuota: string;
}

function testiDelBridge(): TestiBridge {
	return {
		parole: paroleDelleParti(),
		elemento: m.preview_parte_elemento({ tag: '{tag}' }),
		motoreNonDisponibile: m.preview_bridge_motore_non_disponibile(),
		catturaVuota: m.preview_bridge_cattura_vuota()
	};
}

function bridgeRuntime(
	makeSelector: (el: Element) => string,
	describe: (el: Element, selector: (el: Element) => string) => ElementContext,
	testi: TestiBridge
) {
	// ⚠️ Letterali allineati a PREVIEW_EVT/PREVIEW_CMD in messages.ts (qui non si può importare).
	const EVT = 'reasonance-preview-evt';
	const CMD = 'reasonance-preview-cmd';
	const Z = '2147483000';
	let mode: 'browse' | 'select' = 'browse';
	/** Quante parti si indicano insieme (il design system, `--parti-max`). */
	const MAX_PARTI = 6;

	// ── tema ──
	// La cornice vive DENTRO il sito dell'utente: i CSS e le variabili dell'app qui non arrivano. L'app ce li SPEDISCE
	// (`preview:theme`, vedi `readPreviewTheme`): la cornice nasce con l'accento e le misure del design system. Questi
	// restano solo il ripiego per il mezzo secondo prima che il tema arrivi.
	const theme: Record<string, string> = {
		accent: '#005eb8',
		accentVelo: 'rgba(0,94,184,.14)',
		onAccent: '#ffffff',
		font: 'system-ui, -apple-system, sans-serif',
		chip: '4px',
		filetto: '2px',
		spazio1: '4px',
		spazio2: '8px',
		testoMinimo: '12px',
		pesoMedio: '500',
		linea: 'rgba(0,0,0,.28)'
	};
	let styleEl: HTMLStyleElement | null = null;

	/**
	 * La cornice sulla parte (percorso, `segnale.css`: `.segnale` e `.segnale__nome`): un riquadro pieno nell'accento
	 * attorno alla parte, con il suo nome in parole in una linguetta sopra. Sta sopra la pagina senza prendere i clic, ed è
	 * larga quanto la parte (mai oltre la finestra: niente che allarghi la pagina).
	 */
	function stylesheet(): string {
		return (
			// la barra di scorrimento della pagina in anteprima è sottile e discreta, come quella del resto dell'app e del
			// percorso, non la barra grigia con le frecce del sistema (revisione estetica, c P13)
			`html{scrollbar-width:thin;scrollbar-color:${theme.linea} transparent;}` +
			`[data-reasonance-cornici]{position:absolute;left:0;top:0;width:0;height:0;overflow:visible;` +
			`pointer-events:none;z-index:${Z};}` +
			`[data-reasonance-cornici] .rzp-cornice{position:absolute;box-sizing:border-box;margin:0;` +
			`border:${theme.filetto} solid ${theme.accent};border-radius:${theme.chip};` +
			`box-shadow:0 0 0 ${theme.spazio1} ${theme.accentVelo};pointer-events:none;}` +
			`[data-reasonance-cornici] .rzp-nome{position:absolute;box-sizing:border-box;margin:0;` +
			`left:calc(-1 * ${theme.filetto});bottom:100%;max-width:calc(100% + 2 * ${theme.filetto});` +
			`overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 ${theme.spazio2};` +
			`border-radius:${theme.chip} ${theme.chip} 0 0;background:${theme.accent};color:${theme.onAccent};` +
			`font:${theme.pesoMedio} ${theme.testoMinimo}/1.5 ${theme.font};text-align:left;}` +
			// una parte in cima alla pagina non ha posto sopra di sé: la linguetta sta dentro, in alto
			`[data-reasonance-cornici] .rzp-cornice[data-dentro] .rzp-nome{bottom:auto;top:0;` +
			`border-radius:0 0 ${theme.chip} 0;}` +
			// colori forzati: l'accento non c'è, la cornice resta con i colori del sistema
			`@media (forced-colors:active){[data-reasonance-cornici] .rzp-cornice{border-color:Highlight;}` +
			`[data-reasonance-cornici] .rzp-nome{forced-color-adjust:none;background:Highlight;color:HighlightText;}}`
		);
	}

	function applyTheme(t: Record<string, string> | undefined): void {
		if (t) for (const k in theme) if (typeof t[k] === 'string' && t[k]) theme[k] = t[k];
		if (!styleEl) {
			styleEl = document.createElement('style');
			styleEl.setAttribute('data-reasonance-pin-style', '');
			(document.head || document.documentElement).appendChild(styleEl);
		}
		styleEl.textContent = stylesheet();
	}

	// Una cornice per parte indicata; una per la parte sotto il puntatore (si sposta); una per ogni parte mandata con la
	// domanda mentre l'AI ci lavora (D14, D18).
	interface Cornice {
		el: Element;
		box: HTMLElement;
		nome: HTMLElement;
	}
	interface Item {
		el: Element;
		ctx: ElementContext;
		cornice: Cornice;
	}
	const items: Item[] = [];
	let sopra: Cornice | null = null;
	let segnate: Cornice[] = [];

	/** Il contenitore delle cornici: un solo elemento, in cima al documento, che non prende i clic. */
	let contenitore: HTMLElement | null = null;
	function ensureContenitore(): HTMLElement {
		if (!contenitore || !contenitore.isConnected) {
			contenitore = document.createElement('div');
			contenitore.setAttribute('data-reasonance-cornici', '');
			contenitore.setAttribute('aria-hidden', 'true');
			(document.body || document.documentElement).appendChild(contenitore);
		}
		return contenitore;
	}

	// Trasporto pagina → app: SOLO postMessage. La pagina gira in un iframe servito dal nostro
	// server loopback → è CROSS-ORIGIN rispetto all'app e non può (né deve) raggiungere l'IPC di
	// Tauri. Il vecchio canale IPC e la capability remota sono stati rimossi: meno superficie
	// d'attacco, e postMessage cross-origin funziona benissimo.
	// NB: questo corpo viene serializzato e iniettato nella pagina dell'UTENTE → niente riferimenti
	// a comandi dell'app qui dentro, nemmeno nei commenti.
	const w = window as unknown as {
		__PREVIEW__?: unknown;
		snapdom?: { toCanvas(el: Element, opts?: unknown): Promise<HTMLCanvasElement> };
		preCache?: (root: Element, opts?: unknown) => Promise<void> | void;
	};
	// Screenshot della regione dell'elemento via SnapDOM → PNG base64 (senza prefisso data-URL).
	// Qualità (ricerca #222): `embedFonts` rende i font del progetto come li vedi (senza, fallback
	// di sistema); `compress:false` evita il downsampling delle immagini raster; si attende
	// `document.fonts.ready` per metriche corrette. Il warmup anti-WebKit di SnapDOM scatta da solo
	// (UA WebKitGTK = "Safari"); DPR/scala sono già retina-corretti in automatico. Best-effort:
	// SnapDOM assente o canvas "tainted" (immagini cross-origin) → undefined (degrada pulito).
	function capture(el: Element): Promise<{ shot?: string; guaio?: string }> {
		const sd = w.snapdom;
		if (!sd) return Promise.resolve({ guaio: testi.motoreNonDisponibile });
		const fontsReady =
			document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
		return fontsReady
			.then(() => sd.toCanvas(el, { embedFonts: true, compress: false }))
			.then((canvas) => {
				// `toDataURL` LANCIA se il canvas è "tainted" da immagini cross-origin: è il candidato
				// numero uno per lo screenshot che su Windows non arriva (#280).
				const dataUrl = canvas.toDataURL('image/png');
				const comma = dataUrl.indexOf(',');
				return comma >= 0 ? { shot: dataUrl.slice(comma + 1) } : { guaio: testi.catturaVuota };
			})
			.catch((e: unknown) => {
				// ⚠️ #280 — qui c'era `.catch(() => undefined)`: qualunque cosa andasse storta spariva
				// nel nulla, il prompt partiva senza immagine e nessuno diceva niente a nessuno.
				// Ora il motivo esce e l'app lo dice (`ElementContext.guaio`).
				const msg = e && (e as Error).message ? (e as Error).message : String(e);
				return { guaio: msg };
			});
	}
	function post(msg: Record<string, unknown>): void {
		msg.source = EVT;
		// `'*'` come target: l'app (il parent) valida mittente e origine in ricezione.
		window.parent.postMessage(msg, '*');
	}
	function isCornice(el: Element): boolean {
		return !!(el.closest && el.closest('[data-reasonance-cornici]'));
	}
	function indexOfEl(el: Element): number {
		for (let i = 0; i < items.length; i++) if (items[i]!.el === el) return i;
		return -1;
	}
	/** Il nome della parte in parole («Il titolo»), con la maiuscola della linguetta. */
	function nomeDi(el: Element): string {
		const tag = el.tagName.toLowerCase();
		const parola = testi.parole[tag] ?? testi.elemento.replace('{tag}', tag);
		return parola.charAt(0).toUpperCase() + parola.slice(1);
	}

	function creaCornice(el: Element): Cornice {
		const box = document.createElement('div');
		box.className = 'rzp-cornice';
		const nome = document.createElement('span');
		nome.className = 'rzp-nome';
		nome.textContent = nomeDi(el);
		box.appendChild(nome);
		ensureContenitore().appendChild(box);
		const c = { el, box, nome };
		posiziona(c);
		return c;
	}
	function togliCornice(c: Cornice | null): void {
		if (c && c.box.parentNode) c.box.parentNode.removeChild(c.box);
	}
	/**
	 * Mette la cornice sulla parte, in coordinate di pagina (resta ancorata al contenuto se si scorre). Dentro il documento:
	 * la sua larghezza non supera la finestra, così la cornice non crea uno scorrimento di lato che la pagina non aveva.
	 */
	function posiziona(c: Cornice): void {
		const origine = ensureContenitore().getBoundingClientRect();
		const r = c.el.getBoundingClientRect();
		const finestra = document.documentElement.clientWidth;
		const sinistra = Math.max(0, r.left - origine.left);
		const larghezza = Math.max(0, Math.min(r.width, finestra - sinistra));
		const alto = r.top - origine.top;
		c.box.style.left = `${Math.round(sinistra)}px`;
		c.box.style.top = `${Math.round(alto)}px`;
		c.box.style.width = `${Math.round(larghezza)}px`;
		c.box.style.height = `${Math.round(r.height)}px`;
		// la linguetta sta sopra la parte; se in cima alla pagina non c'è posto, sta dentro
		const posto = alto + origine.top + window.scrollY;
		c.box.toggleAttribute('data-dentro', posto < 24);
	}
	function repositionAll(): void {
		for (const it of items) posiziona(it.cornice);
		for (const c of segnate) posiziona(c);
		if (sopra) posiziona(sopra);
	}
	function mostra(visibile: boolean): void {
		for (const it of items) it.cornice.box.style.display = visibile ? '' : 'none';
		if (!visibile && sopra) {
			togliCornice(sopra);
			sopra = null;
		}
	}

	function select(el: Element): void {
		const ctx = describe(el, makeSelector);
		const it: Item = { el, ctx, cornice: creaCornice(el) };
		items.push(it);
		// la cornice piena prende il posto di quella al passaggio
		if (sopra && sopra.el === el) {
			togliCornice(sopra);
			sopra = null;
		}
		// Post immediato (cornice subito, feedback reattivo); lo screenshot arriva dopo.
		post({ type: 'preview:selected', selected: true, element: ctx });
		// Screenshot della regione (async): se l'elemento è ancora selezionato, aggiornalo.
		void capture(el).then((esito) => {
			if (indexOfEl(el) === -1) return; // deselezionato nel frattempo
			if (esito.shot) {
				ctx.screenshot = esito.shot;
				post({ type: 'preview:selected', selected: true, element: ctx });
			} else {
				// La domanda parte lo stesso, ma senza immagine: dirlo è l'unico modo perché la persona sappia che l'agente
				// NON vedrà ciò che sta guardando (#280). Lo dice l'app, non la pagina.
				ctx.guaio = esito.guaio ?? '';
				post({ type: 'preview:selected', selected: true, element: ctx });
			}
		});
	}
	function deselect(el: Element): void {
		const i = indexOfEl(el);
		if (i === -1) return;
		const it = items[i]!;
		togliCornice(it.cornice);
		items.splice(i, 1);
		post({ type: 'preview:selected', selected: false, element: it.ctx });
	}

	function onOver(e: Event): void {
		if (mode !== 'select') return;
		const el = e.target as Element;
		if (!el || el.nodeType !== 1 || isCornice(el) || indexOfEl(el) !== -1) return;
		if (sopra && sopra.el === el) return;
		togliCornice(sopra);
		sopra = creaCornice(el);
	}
	function onOut(e: Event): void {
		if (mode !== 'select') return;
		const el = e.target as Element;
		if (sopra && sopra.el === el) {
			togliCornice(sopra);
			sopra = null;
		}
	}
	// Un sito su internet si apre nel browser della persona, mai dentro l'anteprima (il proprietario, 14/12/2026,
	// RSNNC/reasonance#3). Esterno = un altro sito che non è questo computer: le pagine del progetto (la stessa origine,
	// o un server di sviluppo su localhost) restano qui.
	function esterno(href: string): string | null {
		let u: URL;
		try {
			u = new URL(href, location.href);
		} catch {
			return null;
		}
		if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
		if (u.origin === location.origin) return null;
		if (/^(localhost|127(\.\d+){3}|\[::1\])$/i.test(u.hostname)) return null;
		return u.href;
	}
	function apriFuori(e: Event): void {
		if (mode === 'select' || e.defaultPrevented) return;
		const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
		const url = a ? esterno(a.href) : null;
		if (!url) return;
		e.preventDefault();
		post({ type: 'preview:external', url });
	}
	const apriOriginale = window.open.bind(window);
	window.open = (url?: string | URL, ...resto: [string?, string?]) => {
		const fuori = url === undefined ? null : esterno(String(url));
		if (!fuori) return apriOriginale(url, ...resto);
		post({ type: 'preview:external', url: fuori });
		return null;
	};
	function onClick(e: Event): void {
		if (mode !== 'select') return;
		const el = e.target as Element;
		if (!el || el.nodeType !== 1 || isCornice(el)) return;
		e.preventDefault();
		e.stopPropagation();
		if (indexOfEl(el) === -1) {
			// fino a sei parti insieme (--parti-max del disegno, come le immagini allegate)
			if (items.length >= MAX_PARTI) return;
			select(el);
		} else deselect(el);
	}
	function setMode(m: 'browse' | 'select'): void {
		mode = m;
		if (document.body) document.body.style.cursor = m === 'select' ? 'crosshair' : '';
		mostra(m === 'select');
	}
	function clearAll(): void {
		for (const it of items) togliCornice(it.cornice);
		items.length = 0;
		togliCornice(sopra);
		sopra = null;
	}

	// Ricezione comandi app → pagina. B1 (iframe): messaggi postMessage. B2 (webview Tauri):
	// l'app fa `webview.eval("window.__PREVIEW__.setMode(...)")`, quindi esponiamo gli hook.
	window.addEventListener('message', (e: MessageEvent) => {
		const d = e.data;
		if (!d || d.source !== CMD) return;
		if (d.type === 'preview:setMode') setMode(d.mode);
		else if (d.type === 'preview:clear') clearAll();
		else if (d.type === 'preview:theme') applyTheme(d.theme);
		else if (d.type === 'preview:deselect') {
			// la parte tolta dal campo dell'app (porting, passo 3): via anche la sua cornice nella pagina
			for (let i = items.length - 1; i >= 0; i--)
				if (items[i]!.ctx.selector === d.selector) deselect(items[i]!.el);
		} else if (d.type === 'preview:mark') segna(Array.isArray(d.selectors) ? d.selectors : []);
	});
	// La cornice sulle parti indicate mentre l'AI ci lavora (D14, D18): anche dopo che la pagina si è ricaricata, l'app
	// rimanda i selettori e la cornice torna dov'era.
	function segna(selettori: string[]): void {
		for (const c of segnate) togliCornice(c);
		segnate = [];
		for (let i = 0; i < selettori.length; i++) {
			let el: Element | null;
			try {
				el = document.querySelector(String(selettori[i]));
			} catch {
				el = null;
			}
			if (el && indexOfEl(el) === -1) segnate.push(creaCornice(el));
		}
	}
	// Esc dentro «Indica una parte» esce dal modo: la pagina ha il fuoco, e l'app non sentirebbe il tasto. Si prende **in cattura**, prima
	// del sito, perché dentro «Indica» il sito non deve ricevere il tasto per altro.
	document.addEventListener(
		'keydown',
		(e: KeyboardEvent) => {
			if (e.isComposing) return;
			if (e.key === 'Escape' && mode === 'select') post({ type: 'preview:esc' });
			else if (
				(e.ctrlKey || e.metaKey) &&
				!e.shiftKey &&
				!e.altKey &&
				!e.repeat &&
				e.key.toLowerCase() === 'w'
			)
				post({ type: 'preview:tasto', tasto: 'chiudi' });
			// Esc fuori da «Indica»: si decide dopo il sito (sotto). Qui si guarda se il sito ha una finestrella aperta, e si comincia a
			// guardare se il sito risponde al tasto.
			else if (e.key === 'Escape') {
				escServiva = finestrellaAperta();
				guardaIlSito(e);
			}
		},
		true
	);
	/**
	 * Il sito ha una sua finestrella aperta (un `<dialog>`, un menu a comparsa, un elemento `aria-modal`)? Allora Esc serve a lei: la
	 * chiude, e non riporta la pagina (M5 del giudizio dell'app). Si guarda in cattura, **prima** che il sito risponda al tasto, perché
	 * dopo la finestrella potrebbe essere già chiusa.
	 */
	let escServiva = false;
	function finestrellaAperta(): boolean {
		// solo le finestrelle che si vedono: un `role="dialog"` nascosto dal CSS non tiene Esc per sé (giudizio-app-bis N2)
		const visibile = (el: Element) =>
			typeof (el as HTMLElement).checkVisibility === 'function'
				? (el as HTMLElement).checkVisibility()
				: (el as HTMLElement).getClientRects().length > 0;
		const quali =
			'dialog[open], [aria-modal="true"], [role="dialog"]:not([hidden]), [role="alertdialog"]:not([hidden])';
		try {
			if (document.querySelector(':popover-open')) return true;
		} catch {
			// un motore senza `:popover-open`: le altre finestrelle si vedono lo stesso
		}
		return Array.from(document.querySelectorAll(quali)).some(visibile);
	}
	// Esc fuori da «Indica una parte», **in bolla** e dopo il sito (M5): il sito che usa Esc per chiudere una sua finestrella lo
	// dice con `preventDefault()` (o la finestrella era aperta, e lo si è visto sopra), e allora Esc è suo e non si manda niente.
	// Altrimenti lo si dice a chi ospita la pagina, che se lo vuole lo prende (la finestra staccata riporta la pagina, #428; il
	// risultato della finestra principale non lo ascolta). Il ponte non manda altro della pagina che il tasto.
	//
	// #432: un sito che chiude un suo menu con Esc senza `preventDefault()` e senza una finestrella riconoscibile (un menu fatto con una
	// classe, `hidden`, `aria-expanded`) chiudeva anche la finestra staccata. Ora si guarda se il sito ha risposto al tasto: se mentre
	// il tasto passava (e subito dopo, quando i suoi gestori hanno finito) ha cambiato com'è la pagina o dove sta il fuoco, Esc era suo.
	// Il testo che cambia da sé (un orologio) non conta.
	let escArrivato: KeyboardEvent | null = null;
	function guardaIlSito(e: KeyboardEvent): void {
		if (mode === 'select' || e.isComposing || e.repeat) return;
		const fuocoPrima = document.activeElement;
		// i cambiamenti si contano nella funzione dell'osservatore: quando la si chiama, `takeRecords()` non li ha più
		let cambi = 0;
		const osserva = new MutationObserver((r) => (cambi += r.length));
		osserva.observe(document.documentElement, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-expanded', 'aria-hidden']
		});
		const sua = escServiva;
		escServiva = false;
		escArrivato = null;
		setTimeout(() => {
			const cambiato =
				cambi + osserva.takeRecords().length > 0 || document.activeElement !== fuocoPrima;
			osserva.disconnect();
			// arrivato in bolla (nessuno ha fermato la propagazione), non preso, nessuna finestrella, niente cambiato: è della finestra
			if (escArrivato !== e || e.defaultPrevented || sua || cambiato) return;
			post({ type: 'preview:tasto', tasto: 'esc' });
		}, 0);
	}
	window.addEventListener('keydown', (e: KeyboardEvent) => {
		if (e.key !== 'Escape' || mode === 'select' || e.isComposing || e.repeat) return;
		escArrivato = e;
	});
	// La pagina aperta (M8): chi ospita la pagina deve sapere quale pagina del sito si sta guardando, anche quando il sito cambia
	// indirizzo senza ricaricarsi. Un caricamento nuovo lo dice già `preview:ready`.
	let ultimoIndirizzo = location.href;
	const indirizzoCambiato = (): void => {
		if (location.href === ultimoIndirizzo) return;
		ultimoIndirizzo = location.href;
		post({ type: 'preview:dove', href: ultimoIndirizzo });
	};
	for (const nome of ['pushState', 'replaceState'] as const) {
		const originale = history[nome];
		history[nome] = function (this: History, ...argomenti: Parameters<History['pushState']>) {
			const r = originale.apply(this, argomenti);
			indirizzoCambiato();
			return r;
		};
	}
	window.addEventListener('popstate', indirizzoCambiato);
	window.addEventListener('hashchange', indirizzoCambiato);
	// Le cornici sono ancorate alla parte nella pagina: seguila se la pagina cambia misura (la finestra, un'immagine che
	// arriva, un testo che va a capo).
	window.addEventListener('resize', repositionAll);
	if (typeof ResizeObserver !== 'undefined')
		new ResizeObserver(repositionAll).observe(document.documentElement);
	w.__PREVIEW__ = { setMode, clear: clearAll };
	document.addEventListener('mouseover', onOver, true);
	document.addEventListener('mouseout', onOut, true);
	document.addEventListener('click', onClick, true);
	// in bolla: un sito che gestisce da sé il clic (preventDefault) non viene scavalcato
	document.addEventListener('click', apriFuori);
	// Scalda la cache immagini/font (SnapDOM preCache) così il PRIMO screenshot è già pronto e
	// completo, senza pagarne il costo sincrono al primo clic. Best-effort, non blocca.
	if (w.preCache && document.body) {
		try {
			void Promise.resolve(w.preCache(document.body, { embedFonts: true })).catch(() => {});
		} catch {
			// preCache non disponibile o fallita: si prosegue senza.
		}
	}
	// Il foglio col tema di ripiego esiste da subito: se l'app tardasse a mandare i token, la cornice
	// resta comunque leggibile invece di ereditare il CSS del sito dell'utente.
	applyTheme(undefined);
	post({ type: 'preview:ready', href: location.href });
}

/** Sorgente auto-contenuto da iniettare nell'anteprima: prima SnapDOM (definisce `window.snapdom`),
 *  poi il bridge che lo usa per gli screenshot, infine il **pilota** (#249) che dà all'agente le mani
 *  sulla pagina. Uno script solo, perché il proxy ne inietta uno solo. */
export const previewBridgeSource =
	snapdomIife +
	';\n(' +
	bridgeRuntime.toString() +
	')(' +
	cssSelector.toString() +
	',' +
	describeElement.toString() +
	',' +
	JSON.stringify(testiDelBridge()) +
	')' +
	pilotSource;
