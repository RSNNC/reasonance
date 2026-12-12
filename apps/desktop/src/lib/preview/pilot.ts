/**
 * `pilot`: lo script che permette all'**agente** di usare l'anteprima come la userebbe una persona
 * (#249, chiude il buco di #205).
 *
 * Gira **dentro** la pagina, iniettato dal proxy in ogni HTML servito — la stessa strada di Cypress
 * (proxy che re-inietta lo script a ogni risposta) e di TestCafe (reverse-proxy che riscrive l'HTML).
 * Non c'è nessun browser esterno, nessun Chromium scaricato, e la config MCP dell'utente resta
 * isolata: `--strict-mcp-config` non si tocca.
 *
 * ## Perché ruolo+nome e non i selettori CSS
 *
 * L'agente agisce su un **albero di accessibilità**: ogni elemento interattivo con il suo ruolo, il
 * nome che uno screen reader annuncerebbe, e un riferimento stabile (`e12`). I selettori CSS si
 * rompono al primo re-render di React/Svelte; ruolo e nome no. Costa anche molto meno in token.
 * Effetto collaterale che ci fa piacere: **un'app accessibile è un'app pilotabile** — la WCAG AAA
 * diventa infrastruttura, non solo un dovere.
 *
 * ## Perché gli eventi sintetici bastano (misurato, non dedotto)
 *
 * Un click da JS ha `isTrusted=false`, ma i framework (React/Vue/Svelte) reagiscono lo stesso:
 * verificato in WebKit, lo stesso motore di WebKitGTK. Il browser nega solo alcune API a un evento
 * non fidato (aprire il selettore file, clipboard, fullscreen) — e l'upload si fa comunque,
 * iniettando il file con `DataTransfer`, che è poi ciò che fa TestCafe con `setFilesToUpload`.
 *
 * ## Vincolo di forma
 *
 * `pilotRuntime` viene **serializzato con `toString()`** e iniettato: può referenziare solo i propri
 * parametri e i global del DOM. Niente import, niente closure esterne — o il sorgente iniettato si
 * rompe dopo il bundling.
 */

/** Elementi che l'agente può azionare: quelli che un utente può azionare. */
function pilotRuntime() {
	// ⚠️ Letterali allineati a PILOT_CMD/PILOT_EVT in messages.ts (qui non si può importare).
	const CMD = 'reasonance-pilot-cmd';
	const EVT = 'reasonance-pilot-evt';

	/** ref → elemento, rifatta a ogni `guarda`: i `ref` valgono per lo snapshot che li ha emessi. */
	const refs = new Map<string, Element>();
	let contatore = 0;

	// ── contatore delle richieste di rete in volo (per «aspetta rete-quieta») ─────────────────────
	// Intercettiamo fetch e XHR per sapere quando la pagina ha SMESSO di parlare col server — proxy
	// di «ha finito di caricare i dati». Lo fanno tutti i motori di test in-page. Best-effort e
	// non distruttivo: se qualcosa va storto, il conteggio non blocca nulla (c'è comunque il timeout).
	let inVolo = 0;
	let ultimaAttivita = Date.now();
	const segna = (delta: number): void => {
		inVolo = Math.max(0, inVolo + delta);
		ultimaAttivita = Date.now();
	};
	const _fetch = window.fetch;
	if (typeof _fetch === 'function') {
		window.fetch = function (...args: Parameters<typeof fetch>) {
			segna(1);
			return _fetch.apply(this, args).finally(() => segna(-1));
		};
	}
	const _send = XMLHttpRequest.prototype.send;
	XMLHttpRequest.prototype.send = function (
		...args: [Document | XMLHttpRequestBodyInit | null | undefined]
	) {
		segna(1);
		this.addEventListener('loadend', () => segna(-1));
		return _send.apply(this, args);
	};

	function post(id: string, ok: boolean, dati?: string, errore?: string): void {
		window.parent.postMessage({ source: EVT, id, ok, dati, errore }, '*');
	}

	// ── come l'agente VEDE la pagina ────────────────────────────────────────────────────────────

	/** Ruolo esplicito, o quello implicito del tag (sottoinsieme utile, non tutto l'HTML-AAM). */
	function ruoloDi(el: Element): string {
		const esplicito = el.getAttribute('role');
		if (esplicito) return esplicito.trim().toLowerCase();
		const tag = el.tagName.toLowerCase();
		if (tag === 'a') return el.hasAttribute('href') ? 'link' : '';
		if (tag === 'button') return 'button';
		if (tag === 'select') return 'combobox';
		if (tag === 'textarea') return 'textbox';
		if (/^h[1-6]$/.test(tag)) return 'heading';
		if (tag === 'input') {
			const t = (el.getAttribute('type') || 'text').toLowerCase();
			if (t === 'checkbox') return 'checkbox';
			if (t === 'radio') return 'radio';
			if (t === 'submit' || t === 'button' || t === 'reset') return 'button';
			if (t === 'file') return 'file';
			return 'textbox'; // text/email/password/search/number/tel/url…
		}
		return '';
	}

	/** Il nome che uno screen reader annuncerebbe. Versione pragmatica dell'algoritmo AccName. */
	function nomeDi(el: Element): string {
		const pulisci = (s: string | null | undefined): string =>
			(s || '').replace(/\s+/g, ' ').trim().slice(0, 120);

		const aria = pulisci(el.getAttribute('aria-label'));
		if (aria) return aria;

		const labelledby = el.getAttribute('aria-labelledby');
		if (labelledby) {
			const testi = labelledby
				.split(/\s+/)
				.map((id) => pulisci(document.getElementById(id)?.textContent))
				.filter(Boolean);
			if (testi.length) return pulisci(testi.join(' '));
		}
		// <label for=…> o <label> che avvolge il campo.
		const id = el.getAttribute('id');
		if (id) {
			const l = document.querySelector(`label[for="${CSS.escape(id)}"]`);
			const t = pulisci(l?.textContent);
			if (t) return t;
		}
		const avvolgente = el.closest('label');
		if (avvolgente) {
			const t = pulisci(avvolgente.textContent);
			if (t) return t;
		}
		const alt = pulisci(el.getAttribute('alt'));
		if (alt) return alt;
		const ph = pulisci(el.getAttribute('placeholder'));
		if (ph) return ph;
		const testo = pulisci(el.textContent);
		if (testo) return testo;
		return pulisci(el.getAttribute('title'));
	}

	/**
	 * Visibile per un utente: niente `display:none`, dimensioni nulle, `aria-hidden`.
	 *
	 * ⚠️ `aria-hidden` va cercato sugli **ANTENATI**, non solo sull'elemento: nasconde tutto il
	 * sottoalbero. Guardando solo l'elemento, un bottone dentro `<div aria-hidden>` finiva
	 * nell'albero — cioè l'agente avrebbe visto (e cliccato) roba che l'utente non vede. Preso da un
	 * test, non da una rilettura fortunata.
	 */
	function visibile(el: Element): boolean {
		if (el.closest('[aria-hidden="true"]')) return false;
		if ((el as HTMLElement).hidden) return false;
		const r = el.getBoundingClientRect();
		if (r.width === 0 && r.height === 0) return false;
		const s = getComputedStyle(el);
		return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
	}

	function statiDi(el: Element): string[] {
		const stati: string[] = [];
		const i = el as HTMLInputElement;
		if (i.disabled || el.getAttribute('aria-disabled') === 'true') stati.push('disabled');
		if (i.checked || el.getAttribute('aria-checked') === 'true') stati.push('checked');
		if (i.required) stati.push('required');
		const exp = el.getAttribute('aria-expanded');
		if (exp === 'true') stati.push('expanded');
		if (exp === 'false') stati.push('collapsed');
		return stati;
	}

	/**
	 * L'albero: solo elementi interattivi + intestazioni (che danno il contesto «dove sono»).
	 * Nessun `div` di layout: sono rumore per il modello e costano token.
	 */
	function guarda(): string {
		refs.clear();
		contatore = 0;
		const righe: string[] = [];
		const tutti = document.querySelectorAll(
			'a,button,input,select,textarea,h1,h2,h3,h4,h5,h6,[role],[onclick],[tabindex]'
		);
		for (const el of Array.from(tutti)) {
			const ruolo = ruoloDi(el);
			if (!ruolo) continue;
			if (!visibile(el)) continue;
			const ref = 'e' + ++contatore;
			refs.set(ref, el);
			const nome = nomeDi(el);
			const val = (el as HTMLInputElement).value;
			const stati = statiDi(el);
			let riga = `@${ref} ${ruolo}`;
			if (nome) riga += ` "${nome}"`;
			if (val) riga += ` [value: "${String(val).slice(0, 60)}"]`;
			if (stati.length) riga += ` (${stati.join(', ')})`;
			righe.push(riga);
		}
		const titolo = document.title || location.pathname;
		if (!righe.length) return `page "${titolo}": no visible interactive elements`;
		return `page "${titolo}" (${location.pathname})\n` + righe.join('\n');
	}

	// ── come l'agente AGISCE ────────────────────────────────────────────────────────────────────

	function risolvi(ref: string): Element {
		const el = refs.get(ref.replace(/^@/, ''));
		if (!el) {
			throw new Error(
				`unknown reference ${ref}: references are valid only for the latest browser_snapshot. Run it again.`
			);
		}
		if (!el.isConnected) {
			throw new Error(
				`element ${ref} is no longer on the page (redrawn?): run browser_snapshot again.`
			);
		}
		return el;
	}

	function clicca(ref: string): string {
		const el = risolvi(ref);
		if ((el as HTMLInputElement).disabled) {
			throw new Error(`"${nomeDi(el) || ref}" is disabled: a person could not click it.`);
		}
		(el as HTMLElement).scrollIntoView({ block: 'center' });
		(el as HTMLElement).click();
		return `clicked ${ruoloDi(el)} "${nomeDi(el)}"`;
	}

	/**
	 * Scrivere in un campo **in modo che il framework se ne accorga**.
	 *
	 * Assegnare `.value` e basta NON basta con React: lui rimpiazza il setter della proprietà e non
	 * vede la scrittura. Si passa dal setter NATIVO del prototipo e poi si emette `input`. È il
	 * trucco che usano tutti i motori di test in-page — e l'ho verificato in WebKit.
	 */
	function scrivi(ref: string, testo: string): string {
		const el = risolvi(ref) as HTMLInputElement;
		if (el.disabled)
			throw new Error(`"${nomeDi(el) || ref}" is disabled: it cannot be typed into.`);
		const proto =
			el.tagName.toLowerCase() === 'textarea'
				? window.HTMLTextAreaElement.prototype
				: window.HTMLInputElement.prototype;
		const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
		el.focus();
		if (setter) setter.call(el, testo);
		else el.value = testo;
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.dispatchEvent(new Event('change', { bubbles: true }));
		return `typed "${testo}" into "${nomeDi(el) || ref}"`;
	}

	function leggi(ref?: string): string {
		const el = ref ? risolvi(ref) : document.body;
		const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
		return t.slice(0, 4000);
	}

	/**
	 * Carica un file in un `<input type=file>`, iniettandolo con `DataTransfer`.
	 *
	 * APRIRE il selettore file da codice è vietato (blocco di sicurezza sugli eventi non fidati); ma
	 * il file si può mettere DIRETTAMENTE in `input.files` — è ciò che fa TestCafe (`setFilesToUpload`),
	 * e l'ho verificato in WebKit. `contenuto` è testo (basta ai form che l'agente costruisce); si
	 * passa base64 con `base64:true` per file binari.
	 */
	function carica(ref: string, nome: string, contenuto: string, base64: boolean): string {
		const el = risolvi(ref) as HTMLInputElement;
		if (el.tagName.toLowerCase() !== 'input' || el.type !== 'file') {
			throw new Error(`"${nomeDi(el) || ref}" is not a file upload field.`);
		}
		const dati = base64
			? Uint8Array.from(atob(contenuto), (c) => c.charCodeAt(0))
			: new TextEncoder().encode(contenuto);
		const dt = new DataTransfer();
		dt.items.add(new File([dati], nome));
		el.files = dt.files;
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.dispatchEvent(new Event('change', { bubbles: true }));
		return `uploaded "${nome}" (${dati.length} bytes) into "${nomeDi(el) || ref}"`;
	}

	/**
	 * Attesa: la pagina non è pronta quando finisce il click. È la `retry-ability` di Cypress in
	 * piccolo — si ri-guarda finché la condizione è vera o scade il tempo, invece di sperare.
	 */
	function aspetta(a: {
		nome?: string;
		ruolo?: string;
		testo?: string;
		rete?: boolean;
		msMax?: number;
	}): Promise<string> {
		const limite = Math.min(a.msMax || 5000, 15000);
		const scadenza = Date.now() + limite;
		// Modalità RETE-QUIETA: aspetta che la pagina smetta di parlare col server (nessuna richiesta
		// in volo, ferma da 500ms). Proxy di «ha finito di caricare» quando non sai QUALE elemento
		// aspettare. Se non ci sono mai richieste, è quieta subito (giustamente).
		if (a.rete) {
			const QUIETE = 500;
			return new Promise((res, rej) => {
				const tenta = (): void => {
					if (inVolo === 0 && Date.now() - ultimaAttivita >= QUIETE) {
						return res(
							'network idle. Run browser_snapshot or browser_see again for the updated state.'
						);
					}
					if (Date.now() > scadenza) {
						return rej(
							new Error(
								`the network did not go idle within ${limite} ms (${inVolo} requests still in flight). Do NOT assume the action succeeded.`
							)
						);
					}
					setTimeout(tenta, 100);
				};
				tenta();
			});
		}
		const cerca = (): string | null => {
			if (a.testo) {
				const corpo = (document.body.textContent || '').replace(/\s+/g, ' ');
				return corpo.includes(a.testo) ? `the text "${a.testo}" appeared` : null;
			}
			const tutti = Array.from(document.querySelectorAll('a,button,input,select,textarea,[role]'));
			const trovato = tutti.find(
				(el) =>
					visibile(el) &&
					(!a.ruolo || ruoloDi(el) === a.ruolo) &&
					(!a.nome || nomeDi(el).toLowerCase().includes(a.nome.toLowerCase()))
			);
			return trovato ? `${ruoloDi(trovato)} "${nomeDi(trovato)}" appeared` : null;
		};
		return new Promise((res, rej) => {
			const tenta = (): void => {
				const esito = cerca();
				if (esito) return res(esito + '. Run browser_snapshot again for updated references.');
				if (Date.now() > scadenza) {
					return rej(
						new Error(
							`waited ${limite} ms in vain. Do NOT assume the action succeeded: the page did not reach the expected state.`
						)
					);
				}
				setTimeout(tenta, 120);
			};
			tenta();
		});
	}

	// ── ricezione comandi ───────────────────────────────────────────────────────────────────────

	window.addEventListener('message', (e: MessageEvent) => {
		const d = e.data;
		if (!d || d.source !== CMD || typeof d.id !== 'string') return;
		const a = d.azione;
		try {
			if (a.tipo === 'guarda') post(d.id, true, guarda());
			else if (a.tipo === 'clicca') post(d.id, true, clicca(a.ref));
			else if (a.tipo === 'scrivi') post(d.id, true, scrivi(a.ref, a.testo));
			else if (a.tipo === 'carica')
				post(d.id, true, carica(a.ref, a.nome, a.contenuto, !!a.base64));
			else if (a.tipo === 'leggi') post(d.id, true, leggi(a.ref));
			else if (a.tipo === 'aspetta') {
				aspetta(a).then(
					(msg) => post(d.id, true, msg),
					(err: Error) => post(d.id, false, undefined, err.message)
				);
			} else post(d.id, false, undefined, `unknown action: ${String(a.tipo)}`);
		} catch (err) {
			// L'errore torna al modello COM'È: deve poter dire «non ci sono riuscito», non inventare.
			post(d.id, false, undefined, err instanceof Error ? err.message : String(err));
		}
	});
}

/** Sorgente auto-contenuto del pilota, da concatenare a quello del bridge di annotazione. */
export const pilotSource = ';\n(' + pilotRuntime.toString() + ')()';
