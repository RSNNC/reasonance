<!--
	La pagina, la prima vista del risultato (design system, componenti/anteprima.css e segnale.css; luogo 6): il sito della
	persona com'è adesso, servito dal nostro server, a tutta la finestra del risultato. La pagina è di un'altra origine: non
	tocca l'IPC dell'app; i suoi messaggi si accettano solo dalla sua finestra e dalla sua origine, e restano dati non fidati.

	- «Indica una parte» (il comando sta nella testata del risultato): le parti toccate nella pagina vanno nel campo della
	  domanda, fino a sei, e la pagina le segna nell'accento; mandata la domanda, la cornice resta sulle parti indicate
	  finché l'AI ci lavora, anche se la pagina si ricarica (D14, D18). Esc, anche dentro la pagina, smette di indicare.
	- Il cambio di versione è un taglio (N2): la pagina nuova si carica dietro quella di adesso e prende il suo posto di
	  colpo quando è pronta, senza il lampo bianco del caricamento.
	- Una pagina che arriva dove c'era un pannello (il sito che si accende con «Avvia il progetto», una cartella mostrata, un indirizzo) non
	  compare di colpo (#434: il pannello lasciava due fotogrammi bianchi e la pagina saltava fuori): il pannello sfuma via (`--t-uscita`, come
	  `esce(spento)` del percorso) e la pagina, che finché non è caricata non si vede, entra con la sola opacità (`--t-dissolvenza`,
	  `--curva-dissolvenza`) quando il pannello ha finito, come ogni pagina nuova del disegno e come la pagina che torna dalla finestra
	  staccata (#432).
	- Senza un sito: la pagina spenta, con che cosa si può fare senza chiedere all'AI (D2, D3); mentre l'AI lavora, che la
	  pagina arriva appena il sito è pronto.
	- «Guarda com'era» (#387): la pagina di un punto della linea, servita in sola lettura dal lato Rust, sta sopra quella di
	  adesso (che resta dov'è, spenta al fuoco e al lettore di schermo) finché si guarda; se il punto non ha una pagina da
	  ridisegnare (la cartella vuota, un sito che va costruito) lo dice, e offre la cartella com'era.
	- A fine turno, su Linux, la foto della pagina diventa la figurina del punto del turno dopo e quella di «adesso» nella
	  linea; se la pagina non si vede in quel momento (un'altra vista, il foglio chiuso al telefono) la foto non si fa, e la
	  figurina è il file di allora.
-->
<script lang="ts">
	import Icona from '../../aspetto/Icona.svelte';
	import { escPrima } from '../../aspetto/tastiera';
	import { durata, token } from '../../aspetto/movimento';
	import { dissolviDopo, passoVia } from '../../aspetto/transizioni';
	import { annuncia } from '../../annunci.svelte';
	import { avvisa } from '../../avvisi.svelte';
	import { PREVIEW_CMD, isPreviewEvent, readPreviewTheme } from '../../preview';
	import type { PreviewStore } from '../../preview/previewStore.svelte';
	import type { SuggestedCommand } from '../../preview/preview-server';
	import { prestaAnteprima } from '../../preview/pilot-driver';
	import { capturePreview } from '../../preview/capture';
	import { inTauri } from '../../transport/cli';
	import { miniature } from '../../lavoro/miniature.svelte';
	import { passato } from '../../lavoro/passato.svelte';
	import * as comEra from '../../file/comEra.svelte';
	import { fileCambiati } from '../../file/ripristino.svelte';
	import { ora as oraDi } from '../../chat/ore';
	import { apriNelBrowser } from '../../chat/markdown';
	import { untrack } from 'svelte';
	import { m } from '../../paraglide/messages.js';

	let {
		store,
		cartella,
		nomeAi = m.risultato_pagina_l_ai(),
		lavora = false,
		devSuggestion = null,
		devBusy = false,
		devError = '',
		onOpenFolder,
		onOpenUrl,
		onStartDev,
		onCartella,
		senzaStrumenti,
		pilota = true,
		maiAcceso = false,
		chatVuota = false,
		conPagina = false,
		cerca = false,
		onTasto
	}: {
		store: PreviewStore;
		/** La cartella del progetto della chat: la miniatura della casa si salva per lei. */
		cartella?: string | undefined;
		nomeAi?: string;
		lavora?: boolean;
		devSuggestion?: SuggestedCommand | null;
		devBusy?: boolean;
		devError?: string;
		/** Mostra il sito di una cartella: con un percorso lo serve subito, senza il selettore. */
		onOpenFolder?: ((percorso?: string) => void) | undefined;
		onOpenUrl?: ((url: string) => void) | undefined;
		onStartDev?: ((comando: string) => void) | undefined;
		/** «Vai alla cartella»: la seconda vista del risultato. */
		onCartella?: (() => void) | undefined;
		/** Il nome dell'AI della chat, se lei qui non può usare l'anteprima (#262): la pagina lo dice. */
		senzaStrumenti?: string | undefined;
		/** La pagina presta la sua finestra ai comandi del browser dell'AI (#249): sì nel risultato, no nella finestra staccata. */
		pilota?: boolean;
		/** Il sito spento non è mai stato acceso (la casa col progetto, #426): «Puoi avviarlo tu», non «riaccenderlo». */
		maiAcceso?: boolean;
		/** La chat non ha ancora una richiesta (#426): la cartella senza pagina non è stata lavorata, e lo dice senza «ha lavorato sui file». */
		chatVuota?: boolean;
		/** La cartella ha un `index.html` (e il sito è spento): è un sito spento che si mostra da qui, anche se non c'è un comando che lo avvia (#426). */
		conPagina?: boolean;
		/** Si sta ancora cercando che cosa c'è nella cartella: niente da dire finché non si sa (non «non ha una pagina» per un istante). */
		cerca?: boolean;
		/**
		 * Esc (fuori da «Indica una parte») o Ctrl W / ⌘W premuti con il fuoco dentro il sito: il ponte lo dice (`preview:tasto`) e la
		 * pagina lo passa a chi la contiene. La finestra staccata riporta la pagina (#428); nel risultato nessuno lo ascolta.
		 */
		onTasto?: ((tasto: 'esc' | 'chiudi') => void) | undefined;
	} = $props();

	// ---------- Due cornici per il taglio: la pagina nuova si carica dietro, poi prende il posto ----------
	let cornici = $state<(HTMLIFrameElement | undefined)[]>([undefined, undefined]);
	let src = $state<[string, string]>(['', '']);
	let davanti = $state(0);
	const attiva = () => cornici[davanti];
	let caricata = '';
	// ---------- La pagina che arriva dove c'era un pannello (#434) ----------
	type Pannello = 'cerca' | 'attesa' | 'spento' | null;
	/**
	 * La cornice davanti aspetta la sua pagina: finché non è caricata non si vede (un riquadro bianco non è una pagina); poi entra con la sola
	 * opacità, ma non prima che il pannello abbia finito di uscire (`--t-uscita`, `partito` è il momento in cui è cominciata): attesa zero, e mai
	 * il pannello e la pagina leggibili insieme (la stessa regola della pagina che torna dalla finestra staccata, #432).
	 */
	let inArrivo = $state<[boolean, boolean]>([false, false]);
	let partito = 0;
	function arrivata(i: number): void {
		if (!inArrivo[i]) return;
		inArrivo[i] = false;
		cornici[i]?.animate?.([{ opacity: 0 }, { opacity: 1 }], {
			delay: Math.max(0, partito + durata('--t-uscita') - performance.now()),
			duration: durata('--t-dissolvenza'),
			easing: token('--curva-dissolvenza') || 'ease',
			fill: 'backwards'
		});
	}
	/** Carica `url` nella cornice dietro; quando è pronta (`preview:ready`, o `load` se il ponte non c'è) passa davanti. */
	function carica(url: string, dopoUnPannello: boolean): void {
		const dietro = 1 - davanti;
		// la prima volta, o senza una pagina davanti, si carica davanti e basta
		if (!src[davanti]) {
			inArrivo[davanti] = dopoUnPannello;
			partito = performance.now();
			src[davanti] = url;
			return;
		}
		src[dietro] = '';
		queueMicrotask(() => (src[dietro] = url));
	}
	function passaDavanti(i: number): void {
		if (i === davanti || !src[i]) return;
		davanti = i;
		inArrivo[1 - i] = false;
		src[1 - i] = '';
	}
	$effect(() => {
		// la pagina aperta, se la persona ha seguito un link dentro il sito (anche in un'altra finestra: M8); se no la prima
		const v = store.indirizzo;
		// c'era un pannello vero (sito spento, pagina che arriva) e adesso c'è una pagina: entra dissolvendo. Non all'apertura, quando il risultato
		// nasce con la sua pagina (l'arrivo della finestra la porta già), né per la cerca, che non ha niente da lasciare
		const prima = pannelloDiPrima;
		pannelloDiPrima = pannelloOra;
		const dopoUnPannello = !giroUno && (prima === 'spento' || prima === 'attesa');
		giroUno = false;
		if (v === caricata) return;
		caricata = v;
		if (!v) {
			src = ['', ''];
			inArrivo = [false, false];
			davanti = 0;
			return;
		}
		carica(v, dopoUnPannello);
	});
	/** Ricarica la pagina com'è adesso (quella aperta, non la prima del sito), con il taglio. */
	export function ricarica(): void {
		const v = store.indirizzo;
		if (!v) return;
		const dietro = 1 - davanti;
		src[dietro] = '';
		queueMicrotask(() => (src[dietro] = v));
	}
	// il sito è ripartito (#286): la pagina in vista era del server di prima, e si ricarica da quello nuovo, con lo stesso taglio.
	// Un indirizzo nuovo lo carica già l'effetto qui sopra; lo stesso indirizzo — il server è lo stesso, la pagina era morta —
	// si ricarica qui
	let giroRiagganciato = untrack(() => store.giroRicarica);
	let valorePrima = untrack(() => store.source?.value ?? '');
	$effect(() => {
		const g = store.giroRicarica;
		const v = store.source?.value ?? '';
		untrack(() => {
			const stesso = v === valorePrima;
			valorePrima = v;
			if (g === giroRiagganciato) return;
			giroRiagganciato = g;
			if (stesso && v) ricarica();
		});
	});

	// Il ponte dei comandi del browser (#249): la pagina presta la sua finestra finché c'è.
	$effect(() => (pilota ? prestaAnteprima(() => attiva()) : undefined));

	const origine = $derived.by(() => {
		const v = store.source?.value;
		if (!v) return null;
		try {
			return new URL(v, window.location.href).origin;
		} catch {
			return null;
		}
	});
	function manda(msg: Record<string, unknown>): void {
		// una pagina senza origine (about:, data:) non ha un ponte: postMessage verso «null» lancerebbe un errore
		if (!origine || origine === 'null') return;
		attiva()?.contentWindow?.postMessage({ ...msg, source: PREVIEW_CMD }, origine);
	}
	$effect(() => {
		const mode = store.mode;
		if (store.ready) manda({ type: 'preview:setMode', mode });
	});
	// il tema si cambia a caldo: i segni della scelta dentro la pagina lo seguono. Due strade: la persona sceglie (cambia un
	// attributo della radice) e il computer cambia da sé (con «Come il computer» nessun attributo cambia: lo dice solo la media
	// query, e i colori nuovi li dà il foglio). Senza la seconda strada la pagina restava nei colori di prima (passo 6b, difetto 9).
	$effect(() => {
		const rimanda = () => {
			if (store.ready) manda({ type: 'preview:theme', theme: readPreviewTheme() });
		};
		const os = new MutationObserver(rimanda);
		os.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['data-tema', 'data-contrasto', 'style', 'class']
		});
		// il giorno e la notte, e «più contrasto»: i due modi in cui il computer cambia i colori dei token
		const sistema = ['(prefers-color-scheme: dark)', '(prefers-contrast: more)'].map((q) =>
			globalThis.matchMedia?.(q)
		);
		for (const m of sistema) m?.addEventListener('change', rimanda);
		return () => {
			os.disconnect();
			for (const m of sistema) m?.removeEventListener('change', rimanda);
		};
	});
	// una parte tolta dal campo: via anche il suo segno nella pagina (quelle mandate restano segnate, sotto)
	let scelteDiPrima: string[] = [];
	$effect(() => {
		const adesso = store.selected.map((s) => s.selector);
		for (const s of scelteDiPrima)
			if (!adesso.includes(s) && !store.segnati.includes(s))
				manda({ type: 'preview:deselect', selector: s });
		scelteDiPrima = adesso;
	});
	// la cornice sulle parti mandate, finché l'AI ci lavora (finito il turno la toglie App.svelte)
	$effect(() => {
		const segnati = [...store.segnati];
		if (store.ready) manda({ type: 'preview:mark', selectors: segnati });
	});
	// «Indica una parte» acceso: la radice lo dice (Esc lo chiude al suo gradino, aspetto/tastiera.ts)
	$effect(() => {
		const r = document.documentElement;
		r.toggleAttribute('data-indica-attiva', store.mode === 'select');
		return () => r.removeAttribute('data-indica-attiva');
	});
	function smettiDiIndicare(): void {
		store.mode = 'browse';
		annuncia(m.risultato_pagina_smesso());
	}
	function tasti(e: KeyboardEvent): void {
		if (e.key !== 'Escape' || e.defaultPrevented || store.mode !== 'select' || escPrima('lavoro'))
			return;
		e.preventDefault();
		smettiDiIndicare();
	}

	// le parti di cui si è già detto che la foto non c'è: una volta sola per parte
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna, non stato dell'interfaccia
	const senzaFoto = new Set<string>();
	function messaggio(e: MessageEvent): void {
		if (dalPassato(e)) return;
		const i = cornici.findIndex((c) => c && e.source === c.contentWindow);
		if (i < 0) return;
		if (origine && e.origin !== origine) return;
		if (!isPreviewEvent(e.data)) return;
		const d = e.data;
		// un sito su internet: nel browser della persona, da qualunque cornice venga (RSNNC/reasonance#3)
		if (d.type === 'preview:external') {
			void apriNelBrowser(d.url);
			return;
		}
		if (d.type === 'preview:ready') {
			passaDavanti(i);
			paginaAperta(d.href);
			store.setReady();
			manda({ type: 'preview:setMode', mode: store.mode });
			manda({ type: 'preview:theme', theme: readPreviewTheme() });
			if (store.segnati.length) manda({ type: 'preview:mark', selectors: [...store.segnati] });
		} else if (i !== davanti) return;
		else if (d.type === 'preview:dove') paginaAperta(d.href);
		else if (d.type === 'preview:selected') {
			store.applySelection(d.element, d.selected);
			const n = store.selected.length;
			if (d.selected)
				annuncia(n === 1 ? m.risultato_pagina_parte_una() : m.risultato_pagina_parte_molte({ n }));
			// la foto della parte non si è presa (#280): la domanda parte lo stesso, ma la persona lo sa prima di mandarla
			if (d.selected && d.element.guaio !== undefined && !senzaFoto.has(d.element.selector)) {
				senzaFoto.add(d.element.selector);
				avvisa(
					m.risultato_pagina_foto_non_presa(),
					d.element.guaio
						? m.risultato_pagina_foto_non_presa_perche({ guaio: d.element.guaio })
						: m.risultato_pagina_foto_non_presa_resto(),
					{ dura: 9000 }
				);
			}
		} else if (d.type === 'preview:esc') smettiDiIndicare();
		else if (d.type === 'preview:tasto' && (d.tasto === 'esc' || d.tasto === 'chiudi'))
			onTasto?.(d.tasto);
	}

	/**
	 * Il ponte dice quale pagina del sito è aperta (M8): la si ricorda nello store, così chi sposta la pagina in un'altra finestra, o la
	 * riporta qui, la apre su quella e non sulla prima. È già quella caricata: l'effetto che carica la pagina non deve ricaricarla.
	 */
	function paginaAperta(href: string | undefined): void {
		if (href && store.dove(href)) caricata = store.indirizzo;
	}

	// La foto per la casa: quando il sito è pronto e si è assestato, una volta per sorgente.
	let fotografata = '';
	$effect(() => {
		const v = store.source?.value;
		const dir = cartella;
		if (!store.ready || !v || !dir || fotografata === v || !inTauri()) return;
		const t = setTimeout(async () => {
			try {
				const png = await capturePreview(attiva());
				if (png) {
					miniature.salva(dir, png);
					fotografata = v;
				}
			} catch {
				/* niente foto: la tessera si disegna da sola */
			}
		}, 1500);
		return () => clearTimeout(t);
	});

	// ---------- A fine turno: la foto della pagina, per la figurina (#387) ----------
	let tempoFoto: ReturnType<typeof setTimeout> | undefined;
	/** La pagina si vede davvero adesso: non un'altra vista, non il foglio del telefono chiuso. */
	function sivede(f: HTMLIFrameElement): boolean {
		const r = f.getBoundingClientRect();
		return (
			r.width > 1 &&
			r.height > 1 &&
			f.checkVisibility?.({ visibilityProperty: true }) !== false &&
			!f.closest('[inert]')
		);
	}
	/**
	 * La foto di fine turno che non si è potuta fare perché la pagina non era ancora pronta (#433): il turno che accende soltanto
	 * un server finisce prima che la pagina arrivi, e senza la foto «Adesso» restava bianca. Si fa appena la pagina è pronta;
	 * un turno nuovo la lascia cadere (a fine turno se ne fa un'altra).
	 */
	let fotoInSospeso = $state(false);
	/** `volo`: è la foto di fine turno, e la figurina di adesso ci arriva volando; dopo un ritorno si rifà senza volo (c P8). */
	function fotoDelLavoro(volo = false): void {
		const dir = cartella;
		if (!dir || !inTauri() || passato.guardato) return;
		clearTimeout(tempoFoto);
		// la pagina nuova ha il tempo di caricarsi e di assestarsi
		tempoFoto = setTimeout(async () => {
			const f = attiva();
			if (!f || !store.source || !store.ready || !sivede(f) || passato.guardato) {
				// non ancora: la si fa quando la pagina è pronta (la figurina ci arriva senza volo: «Fatto» è già passato)
				fotoInSospeso = true;
				return;
			}
			fotoInSospeso = false;
			try {
				const png = await capturePreview(f);
				if (!png) return;
				const piccola = await comEra.riduciLaFoto(png);
				await comEra.salvaFotoAdesso(dir, piccola);
				comEra.foto.da = (f.closest('.anteprima__finestra') ?? f).getBoundingClientRect();
				comEra.foto.url = piccola;
				comEra.foto.volo = volo;
				comEra.foto.giro++;
			} catch {
				/* niente foto: la figurina è il file di allora (D6: altrove niente foto) */
			}
		}, 1800);
	}
	let lavoravaPrima = false;
	$effect(() => {
		const l = lavora;
		if (l) fotoInSospeso = false;
		if (lavoravaPrima && !l) untrack(() => fotoDelLavoro(true));
		lavoravaPrima = l;
	});
	$effect(() => {
		if (fotoInSospeso && store.ready && store.source?.value && !lavora) {
			fotoInSospeso = false;
			untrack(() => fotoDelLavoro());
		}
	});
	// un ritorno a prima di una risposta cambia la pagina: la foto di adesso si rifà
	let giroVisto = untrack(() => fileCambiati.giro);
	$effect(() => {
		const g = fileCambiati.giro;
		if (g === giroVisto) return;
		giroVisto = g;
		untrack(fotoDelLavoro);
	});
	$effect(() => () => clearTimeout(tempoFoto));

	// ---------- La pagina di allora: si carica dietro, e Esc dentro la pagina torna ad adesso ----------
	let cornicePassata = $state<HTMLIFrameElement>();
	let passataPronta = $state(false);
	$effect(() => {
		void passato.url;
		passataPronta = false;
	});
	/** L'origine della pagina di allora: i suoi messaggi si accettano solo da lei. */
	const origineDelPassato = $derived.by(() => {
		try {
			return passato.url ? new URL(passato.url, window.location.href).origin : null;
		} catch {
			return null;
		}
	});
	/**
	 * Il solo messaggio che la pagina di allora può mandare: Esc premuto dentro la pagina (il lato Rust le mette un
	 * ponte di una riga, `PONTE_PASSATO`: non è il ponte di «Indica una parte», che nel passato non c'è). Il fuoco dentro
	 * una pagina non arriva alla finestra: senza questo Esc non farebbe niente mentre l'annuncio lo promette.
	 */
	function dalPassato(e: MessageEvent): boolean {
		if (!cornicePassata || e.source !== cornicePassata.contentWindow) return false;
		const d = e.data as { type?: unknown; url?: unknown } | null;
		if (!origineDelPassato || e.origin !== origineDelPassato) return true;
		if (d?.type === 'reasonance:passato-esc') passato.torna();
		// un sito su internet, dalla pagina di allora: nel browser della persona (RSNNC/reasonance#3)
		else if (d?.type === 'reasonance:passato-esterno' && typeof d.url === 'string')
			void apriNelBrowser(d.url);
		return true;
	}

	/** La cornice ha caricato una risposta d'errore (404, 500…)? `false` se non si sa (un'altra origine). */
	function rispostaConErrore(f: HTMLIFrameElement): boolean {
		try {
			const nav = f.contentWindow?.performance.getEntriesByType('navigation')[0] as
				PerformanceNavigationTiming | undefined;
			return !!nav && nav.responseStatus >= 400;
		} catch {
			return false;
		}
	}

	/** «Alle 18:36 la cartella era ancora vuota.», o «Allora …» se l'ora non si sa. */
	const FRASE_PASSATO: Record<
		string,
		{ alle: (i: { ora: string }) => string; allora: () => string }
	> = {
		vuota: { alle: m.risultato_passato_vuota_alle, allora: m.risultato_passato_vuota_allora },
		'da-costruire': {
			alle: m.risultato_passato_costruire_alle,
			allora: m.risultato_passato_costruire_allora
		},
		nessuna: { alle: m.risultato_passato_nessuna_alle, allora: m.risultato_passato_nessuna_allora }
	};
	function frasePassato(t: number | undefined, pagina: string): string {
		const f = FRASE_PASSATO[pagina];
		if (!f) return '';
		return t ? f.alle({ ora: oraDi(t) }) : f.allora();
	}

	// ---------- Il fuoco, quando il pannello del sito spento lascia il posto alla pagina ----------
	// «Avvia il progetto», «Mostra il sito della cartella» e «Apri un indirizzo» sparivano col fuoco sopra e lo lasciavano sul corpo della pagina: da
	// tastiera, e per un lettore di schermo, il gesto finiva nel nulla (giudizio dell'app #426, M3). Il percorso (`sito.focus()`) porta il fuoco alla
	// pagina: qui alla sua cornice, che dice com'è («La pagina, com'è adesso»). Si guarda prima che il pannello se ne vada.
	let fuocoEraNelPannello = false;
	$effect.pre(() => {
		void store.source;
		fuocoEraNelPannello = !!document.activeElement?.closest?.('.spento');
	});
	$effect(() => {
		if (!store.source || !untrack(() => fuocoEraNelPannello)) return;
		fuocoEraNelPannello = false;
		let giri = 0;
		const allaPagina = () => {
			const f = attiva();
			if (f?.isConnected) f.focus({ preventScroll: true });
			else if (giri++ < 30) requestAnimationFrame(allaPagina);
		};
		requestAnimationFrame(allaPagina);
	});

	// ---------- Senza un sito ----------
	let comando = $state('');
	let pannello = $state<HTMLElement>();
	$effect(() => {
		const c = devSuggestion?.commandLine;
		if (c && !comando) comando = c;
	});
	let indirizzo = $state('');
	let conIndirizzo = $state(false);
	let altriAperti = $state(false);
	/** Un progetto che si avvia (c'è il comando) o una cartella con la sua pagina è un sito spento; altrimenti la cartella non ha (ancora) una pagina. */
	const conSito = $derived(!!devSuggestion || conPagina);
	// Che pannello c'è al posto della pagina (#434): la cartella che si cerca, la pagina che arriva appena il sito è pronto, o il sito spento
	const pannelloOra = $derived<Pannello>(
		store.source ? null : cerca && !lavora ? 'cerca' : lavora && !conSito ? 'attesa' : 'spento'
	);
	let pannelloDiPrima: Pannello = untrack(() => pannelloOra);
	let giroUno = true;
	function apriIndirizzo(e: Event): void {
		e.preventDefault();
		const v = indirizzo.trim();
		if (v) onOpenUrl?.(v);
	}
</script>

<svelte:window onmessage={messaggio} onkeydown={tasti} />

{#each [0, 1] as i (i)}
	{#if src[i]}
		<iframe
			bind:this={cornici[i]}
			class="pagina__cornice"
			data-dietro={i !== davanti || undefined}
			title={i === davanti ? m.risultato_pagina_adesso() : m.risultato_pagina_nuova()}
			inert={i !== davanti || !!passato.guardato}
			aria-hidden={i === davanti && !passato.guardato ? undefined : 'true'}
			src={src[i]}
			data-in-arrivo={inArrivo[i] || undefined}
			onload={() => {
				arrivata(i);
				// senza il ponte (un indirizzo esterno) non arriva `preview:ready`: il taglio lo fa il caricamento
				if (i !== davanti) setTimeout(() => passaDavanti(i), 1200);
			}}
		></iframe>
	{/if}
{/each}

{#if passato.guardato}
	{@const g = passato.guardato}
	{@const ora = g.at ?? passato.albero?.creato}
	{#if passato.pagina === 'si' && passato.url}
		<!-- si carica dietro (nascosta) e prende il posto di colpo quando è pronta: niente fotogramma bianco prima della pagina -->
		<iframe
			bind:this={cornicePassata}
			class="pagina__cornice pagina__passato"
			data-dietro={!passataPronta || undefined}
			title={ora
				? m.risultato_pagina_comera_alle({ ora: oraDi(ora) })
				: m.risultato_pagina_comera()}
			src={passato.url}
			onload={(e) => {
				// la pagina d'errore del server non si mostra (c P18). Lo stato della sua navigazione lo legge solo chi ha la stessa
				// origine (il browser di sviluppo, le prove): nell'app vera la risposta è di un'altra origine e il browser non lo dice
				if (rispostaConErrore(e.currentTarget as HTMLIFrameElement)) passato.nonSiCarica();
				else passataPronta = true;
			}}
		></iframe>
	{:else if passato.pagina === 'vuota'}
		<!-- la cartella era ancora vuota: una riga quieta, grigia e piccola, al centro della cornice gialla (percorso `.sito--vuoto`),
		     non un titolo nero grande (c P4) -->
		<p class="pagina__passato-vuoto" role="status">{frasePassato(ora, 'vuota')}</p>
	{:else if passato.pagina !== 'carico'}
		<div class="spento pagina__passato-nota" role="status">
			<p class="spento__titolo">
				{#if passato.pagina === 'errore' || passato.pagina === 'non-si-carica'}{m.risultato_passato_errore()}{:else}{frasePassato(
						ora,
						passato.pagina
					)}{/if}
			</p>
			<p class="spento__frase">
				{#if passato.pagina === 'da-costruire'}
					{m.risultato_passato_costruire_frase()}
				{:else if passato.pagina === 'errore'}
					{passato.errore}
				{:else}
					<!-- se la pagina di allora non si carica (c P18) questo è lo stato di Reasonance: mai l'errore del server in vista -->
					{m.risultato_passato_file_nella_cartella()}
				{/if}
			</p>
			{#if onCartella && passato.pagina !== 'errore'}
				<button type="button" class="comando" onclick={onCartella}
					>{m.risultato_passato_guarda_i_file()}</button
				>
			{/if}
		</div>
	{/if}
{/if}

{#if store.source && senzaStrumenti}
	<!-- #262: con la pagina accesa, l'AI che qui non può usarla lo dice in una riga sopra il piede della pagina (il disegno
	     non ha questo caso: nella pagina spenta la frase sta con le altre) -->
	<p class="pagina__nota">
		{m.risultato_pagina_senza_strumenti({ nome: senzaStrumenti })}
	</p>
{/if}

{#if !store.source && cerca && !lavora}
	<!-- si cerca che cosa c'è nella cartella (il server, la pagina): finché non si sa non si dice niente, invece di «non ha una pagina» per un istante -->
	<div class="spento" data-cerca aria-busy="true"></div>
{:else if !store.source && lavora && !conSito}
	<!-- la cartella senza pagina mentre l'AI lavora (la prima domanda della casa col progetto, #426): il pannello esce sfumando e questa frase arriva dopo di
	     lui (percorso `primaDomanda`: circa 600 ms in tutto). Con un sito che si può avviare, o una pagina da mostrare, il pannello resta com'è: la persona
	     può ancora accendere il sito, e a destra non si muove niente mentre l'AI lavora -->
	<div class="spento" data-attesa in:dissolviDopo out:passoVia>
		<p class="spento__frase">{m.risultato_spenta_arriva()}</p>
	</div>
{:else if !store.source}
	<div
		class="spento"
		data-senza-sito={!conSito || undefined}
		data-aperto={altriAperti || undefined}
		out:passoVia={{ subito: !((lavora && !conSito) || store.source) }}
		onoutrostart={(e) => ((e.currentTarget as HTMLElement).inert = true)}
		bind:this={pannello}
	>
		<p class="spento__titolo">
			{conSito ? m.risultato_spenta_sito_spento() : m.risultato_spenta_senza_pagina()}
		</p>
		<p class="spento__frase">
			{#if conSito}
				{(maiAcceso ? m.risultato_spenta_avvia_tu : m.risultato_spenta_riaccendi)({
					nome: nomeAi
				})}
			{:else}
				{(chatVuota ? m.risultato_spenta_file_prima : m.risultato_spenta_file)({
					nome: nomeAi
				})}
			{/if}
		</p>
		{#if senzaStrumenti}
			<p class="spento__frase">
				{m.risultato_pagina_senza_strumenti({ nome: senzaStrumenti })}
			</p>
		{/if}
		{#if !conSito}
			{#if onCartella}<button type="button" class="comando" onclick={onCartella}
					>{m.risultato_spenta_vai_alla_cartella()}</button
				>{/if}
			{#if (devSuggestion && onStartDev) || onOpenFolder || onOpenUrl}<button
					type="button"
					class="comando comando--discreto"
					data-spento-altri
					aria-expanded={altriAperti}
					onclick={() => (altriAperti = !altriAperti)}
					>{m.risultato_spenta_mostrare_lo_stesso()}</button
				>{/if}
		{/if}
		<ul class="spento__scelte">
			{#if devSuggestion && onStartDev}
				<li>
					<button
						type="button"
						class="spento__scelta"
						aria-busy={devBusy || undefined}
						aria-disabled={devBusy || comando.trim() === '' || undefined}
						onclick={() => {
							if (!devBusy && comando.trim()) onStartDev?.(comando);
						}}
						><b>{m.risultato_spenta_avvia()}</b><span>{m.risultato_spenta_avvia_frase()}</span
						></button
					>
					<details class="spento__dettaglio">
						<summary>{m.risultato_spenta_comando()}</summary>
						<label class="solo-lettore" for="comando-avvio"
							>{m.risultato_spenta_comando_etichetta()}</label
						>
						<input
							id="comando-avvio"
							class="spento__comando"
							bind:value={comando}
							autocomplete="off"
							spellcheck="false"
							disabled={devBusy}
						/>
					</details>
					{#if devError}<pre class="errore-scheda__vero" role="alert">{devError}</pre>{/if}
				</li>
			{/if}
			{#if onOpenFolder && cartella}
				<li>
					<button type="button" class="spento__scelta" onclick={() => onOpenFolder(cartella)}
						><b>{m.risultato_spenta_mostra_sito()}</b><span
							>{m.risultato_spenta_mostra_sito_frase()}</span
						></button
					>
				</li>
			{:else if onOpenFolder}
				<li>
					<button type="button" class="spento__scelta" onclick={() => onOpenFolder()}
						><b>{m.risultato_spenta_apri_cartella()}</b><span
							>{m.risultato_spenta_apri_cartella_frase()}</span
						></button
					>
				</li>
			{/if}
			{#if onOpenUrl}
				<li>
					<button
						type="button"
						class="spento__scelta"
						aria-expanded={conIndirizzo}
						onclick={() => (conIndirizzo = !conIndirizzo)}
						><b>{m.risultato_spenta_indirizzo()}</b><span
							>{m.risultato_spenta_indirizzo_frase()}</span
						></button
					>
					{#if conIndirizzo}
						<form class="spento__dettaglio conferma__dove" onsubmit={apriIndirizzo}>
							<label class="solo-lettore" for="indirizzo-anteprima"
								>{m.risultato_spenta_indirizzo_etichetta()}</label
							>
							<input
								id="indirizzo-anteprima"
								class="conferma__campo file"
								bind:value={indirizzo}
								placeholder="http://localhost:5173"
								autocomplete="off"
								spellcheck="false"
							/>
							<button type="submit" class="comando" disabled={indirizzo.trim() === ''}
								><Icona nome="occhio" />{m.risultato_spenta_apri()}</button
							>
						</form>
					{/if}
				</li>
			{/if}
		</ul>
	</div>
{/if}

<style>
	/* la pagina della persona prende tutta la finestra del risultato; quella nuova si carica dietro, nascosta, finché
	   non è pronta (il taglio) */
	.pagina__cornice {
		position: absolute;
		inset: 0;
		inline-size: 100%;
		block-size: 100%;
		border: 0;
		background: var(--sito-fondo);
	}
	.pagina__cornice[data-dietro] {
		visibility: hidden;
	}
	/* una pagina che arriva dove c'era un pannello non si vede finché non è caricata: un riquadro bianco non è una pagina (#434); poi entra dissolvendo */
	.pagina__cornice[data-in-arrivo] {
		opacity: 0;
	}
	/* com'era: sopra la pagina di adesso, a tutta la finestra; la sua nota usa il posto della pagina spenta */
	.pagina__passato {
		z-index: 2;
	}
	/* la cartella com'era, ancora vuota: una riga quieta al centro (percorso: `.sito--vuoto`, `--testo-base`, secondo testo) */
	.pagina__passato-vuoto {
		position: absolute;
		inset: 0;
		z-index: 3;
		display: grid;
		place-items: center;
		padding: var(--s-8);
		background: var(--c-superficie-alta);
		color: var(--c-testo-2);
		font-size: var(--testo-base);
		text-align: center;
	}
	.pagina__passato-nota {
		z-index: 2;
	}
	/* il disegno (v1.8.6) nasconde «il sito è spento» mentre si guarda com'era (`.anteprima[data-passato] .spento`): questa
	   nota usa la stessa scatola ma è la risposta alla domanda «com'era?» (la cartella era vuota, la pagina andava costruita):
	   resta */
	:global(.anteprima[data-passato]) .pagina__passato-nota {
		display: grid;
	}
	.pagina__nota {
		position: absolute;
		inset-inline: var(--s-3);
		inset-block-end: var(--s-3);
		z-index: 1;
		padding: var(--s-2) var(--s-3);
		border-radius: var(--r-comando);
		background: var(--c-superficie-sopra);
		box-shadow: var(--ombra-sopra);
		color: var(--c-testo-2);
		font-size: var(--testo-piccolo);
		text-wrap: pretty;
	}

	/* «Il comando» del sito spento: si legge come il codice in riga del percorso (`<code>`: il carattere dei file a `--testo-piccolo`),
	   non come un campo di conferma a 17 px accanto a un'etichetta di 11. Resta un campo (il comando dedotto si corregge), ma
	   non ha il riquadro: la sottolineatura c'è solo mentre ci si lavora (revisione estetica, c P16) */
	.spento__comando {
		display: block;
		inline-size: 100%;
		min-inline-size: 0;
		padding: 0;
		border: 0;
		border-radius: var(--r-chip);
		background: transparent;
		color: var(--c-testo-2);
		font-family: var(--font-file);
		font-size: var(--testo-piccolo);
		letter-spacing: 0;
	}
	.spento__comando:hover,
	.spento__comando:focus-visible {
		box-shadow: 0 var(--filetto) 0 var(--c-linea-forte);
	}
</style>
