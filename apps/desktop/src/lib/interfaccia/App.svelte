<!--
	La finestra di Reasonance nella composizione del design system «La linea del lavoro» (componenti/composizione.css):
	sopra la barra della finestra; sotto, a sinistra la conversazione (la testata, i turni), a destra il risultato; in
	basso una fascia sola che tiene insieme il campo della domanda e la linea del lavoro. Una chat vuota è la casa: al
	posto del risultato i tuoi progetti. «Progetti e chat» sale dal nome del progetto. Al telefono una colonna sola, e il
	risultato si apre a tutto schermo.

	La logica della finestra (l'anteprima e il suo server, il server del progetto, le cartelle, la ripresa delle chat,
	le bozze, gli aggiornamenti, dove si va) sta in `lavoro/finestra.svelte.ts` (porting, passo 0): qui resta ciò che
	si vede, l'elenco, il fuoco e le scorciatoie.
-->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import { EVENTO_FORMA, guardaLaRadice, stretta as formaStretta } from '../aspetto/radice';
	import { durata } from '../aspetto/movimento';
	import { TASTI, colonne } from '../aspetto/colonne.svelte';
	import { annuncia } from '../annunci.svelte';
	import type { ArchivioChat, CaricoArchivio } from '../chat/archivio';
	import { inTauri } from '../transport/cli';
	import { preferences, fontSizeAccanto, type PanelTab } from '../preferences.svelte';
	import BarraTitolo from './BarraTitolo.svelte';
	import BordiFinestra from './BordiFinestra.svelte';
	import Conversazione from './conversazione/Conversazione.svelte';
	import ProgettiEChat from './elenco/ProgettiEChat.svelte';
	import Avvisi from './avvisi/Avvisi.svelte';
	import Palco from './Palco.svelte';
	import Confine from './risultato/Confine.svelte';
	import Pagina from './risultato/Pagina.svelte';
	import { nomeDellaParte } from '../preview/parti';
	import Storia from './risultato/Storia.svelte';
	import Cartella from './risultato/Cartella.svelte';
	import Impostazioni from './Impostazioni.svelte';
	import AvvisoAggiornamento from './AvvisoAggiornamento.svelte';
	import AvvisiArchivio from './AvvisiArchivio.svelte';
	import { ui } from '../lavoro/stato.svelte';
	import { passato } from '../lavoro/passato.svelte';
	import { ora as oraDi } from '../chat/ore';
	import { collegaRegistroAlDisco, registra } from '../registro.svelte';
	import { avvisaCrash, leggiCrashPrecedente } from '../crash.svelte';
	import { apriNelBrowser } from '../chat/markdown';
	import { Finestra } from '../lavoro/finestra.svelte';
	import { ascoltaIClic } from '../notifiche';
	import { ascoltaLeCartelleDaFuori } from '../lavoro/daFuori';
	import { m } from '../paraglide/messages.js';
	import { fuocoAllaPaginaSpenta } from '../aspetto/tastiera';

	// ---------- Le chat, l'anteprima, le cartelle: la logica della finestra ----------
	let { archivio, carico }: { archivio?: ArchivioChat; carico?: CaricoArchivio } = $props();
	const finestra = untrack(() => new Finestra({ archivio, carico }));
	finestra.collega();
	const store = finestra.store;
	const previewStore = finestra.previewStore;
	const previewServer = finestra.previewServer;
	/**
	 * Il risultato è disegnato: la chat è cominciata, o è ancora vuota ma ha già la sua cartella (la casa col progetto, #426). Nei passaggi
	 * resta disegnato finché sfuma (`ui.primaVista` aspetta l'uscita), e non prima che «I tuoi progetti» abbiano finito di sfumare.
	 */
	const risultatoDisegnato = $derived(finestra.conRisultato || ui.primaVista);
	/** La casa col progetto che si vede: a destra il risultato, a sinistra la casa. */
	const primaDomanda = $derived(ui.primaVista);

	// il registro (D23): la prima riga dice che Reasonance è partita, con la versione e il sistema; in Tauri resta sul
	// disco 7 giorni e porta qui le righe dei giorni prima (D25)
	onMount(() => {
		// il crash dell'ultima volta (#414) va nel registro dopo le righe dei giorni prima
		if (inTauri())
			void collegaRegistroAlDisco()
				.then(() => leggiCrashPrecedente())
				.then(
					(c) =>
						c && avvisaCrash(c, { apri: apriNelBrowser, apriRegistro: (id) => ui.apriRegistro(id) })
				);
		const parti = (v: string | null | undefined) =>
			registra(
				'Reasonance',
				v ? m.app_registro_partita_versione({ versione: v }) : m.app_registro_partita(),
				`reasonance ${v || 'di sviluppo'} · ${navigator.platform}\n${navigator.userAgent}`
			);
		if (!inTauri()) {
			parti(null);
			return;
		}
		void import('@tauri-apps/api/app')
			.then((a) => a.getVersion())
			.catch(() => null)
			.then(parti);
	});

	// il clic su una notifica del sistema (#355): la finestra l'ha già portata davanti il lato Rust; qui si apre la chat
	onMount(() => {
		let smetti: (() => void) | undefined;
		let finito = false;
		void ascoltaIClic((id) => {
			if (store.chats.some((c) => c.id === id)) scegli(id);
		}).then((s) => {
			if (finito) s();
			else smetti = s;
		});
		return () => {
			finito = true;
			smetti?.();
		};
	});

	// una cartella chiesta da fuori (#404, `reasonance <cartella>`): quella dell'avvio, poi quelle di una seconda chiamata
	onMount(() => {
		if (!inTauri()) return;
		let smetti: (() => void) | undefined;
		let finito = false;
		void finestra.apriLaCartellaDellAvvio();
		void ascoltaLeCartelleDaFuori((a) => finestra.apriDaFuori(a)).then((s) => {
			if (finito) s();
			else smetti = s;
		});
		return () => {
			finito = true;
			smetti?.();
		};
	});

	// ---------- La forma stretta del disegno (il telefono, o lo spazio vero ≤ 48rem: percorso-v1.6, P12) ----------
	// Gli attributi della radice che i fogli leggono, con la misura vera del testo (aspetto/radice.ts): li mette già
	// app.html prima del primo disegno, qui si tengono giusti. `stretta` legge `data-stretta`, non la media query: a
	// 800×600 col testo al 200% lo spazio vero è di 25rem e la finestra prende la forma del telefono.
	let stretta = $state(typeof document !== 'undefined' && formaStretta());
	onMount(() => {
		const smetti = guardaLaRadice();
		const aggiorna = (e?: Event) => {
			const ora = formaStretta();
			// al cambio di forma (la finestra, la misura del testo): chi ha il fuoco nel risultato resta nel risultato, ora a
			// tutto schermo; chi è nella chat resta nella chat (il risultato si chiude). Il fuoco non si sposta.
			if (e && ora && !stretta)
				preferences.setPanelOpen(
					!!document.getElementById('palco')?.contains(document.activeElement)
				);
			stretta = ora;
			ui.stretta = ora;
			if (e) void tick().then(tieniInVistaIlFuoco);
		};
		aggiorna();
		addEventListener(EVENTO_FORMA, aggiorna);
		return () => {
			removeEventListener(EVENTO_FORMA, aggiorna);
			smetti();
		};
	});
	// ---------- Le colonne (#418): la chat larga quanto vuole la persona, il risultato che si nasconde ----------
	// app.html ha già messo prima del primo disegno la misura e il risultato nascosto; qui si allinea lo stato
	onMount(() => colonne.avvia());
	// la persona ha chiesto di vedere qualcosa (un file, la pagina) col risultato nascosto: lo riapre col suo movimento. Si
	// differisce di un giro: lo scambio dei pezzi (`flushSync`) non si fa dentro un effetto.
	let richiestePrima = untrack(() => ui.richiestaRisultato);
	$effect(() => {
		const r = ui.richiestaRisultato;
		if (r === richiestePrima) return;
		richiestePrima = r;
		void tick().then(() => colonne.mostra());
	});
	// qualcosa di nuovo nel risultato nascosto: il segno sta su «La pagina» (Testata); al lettore di schermo lo dice una volta
	let novitaPrima = false;
	$effect(() => {
		const n = ui.novitaRisultato;
		if (n && !novitaPrima) annuncia(m.risultato_annuncio_novita({ tasti: TASTI }));
		novitaPrima = n;
	});
	/** Dopo il cambio di forma il comando che ha il fuoco (la misura nelle Impostazioni) resta in vista. */
	function tieniInVistaIlFuoco(): void {
		const f = document.activeElement;
		if (!(f instanceof HTMLElement) || f === document.body) return;
		const r = f.getBoundingClientRect();
		if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth)
			f.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}
	/** Al telefono il risultato è un foglio a tutto schermo, aperto dalla risposta o dalla testata. */
	const risultatoAperto = $derived(stretta && preferences.panelOpen && risultatoDisegnato);
	/**
	 * Il risultato a tutto schermo copre la chat (#386): ciò che sta sotto non si vede, e allora non si raggiunge col Tab né
	 * lo si sente dal lettore di schermo. Come nel percorso (`inerteConversazione`): inerte tutto ciò che sta accanto al
	 * risultato, la testata, i turni, il campo e la linea; tolto quando si torna alla chat. Chi chiude («Torna alla chat»)
	 * mette il fuoco dopo che l'effetto ha girato, quindi trova la chat già viva.
	 */
	$effect(() => {
		if (!risultatoAperto) return;
		const coperti = [
			...document.querySelectorAll<HTMLElement>(
				'#main .conversazione__testa, #main .conversazione__turni, #main .casa__inizio, #main .conversazione__campo, #main .linea'
			)
		];
		for (const c of coperti) c.inert = true;
		return () => {
			for (const c of coperti) c.inert = false;
		};
	});

	// ---------- La pagina: le parti indicate vanno nel campo della domanda (D4) ----------
	let pagina = $state<ReturnType<typeof Pagina>>();
	const parti = $derived(previewStore.selected.map(nomeDellaParte));
	/** All'invio: le parti indicate, il loro contesto per l'AI e le loro immagini; restano segnate finché l'AI lavora. */
	function prendiParti() {
		if (!previewStore.selected.length) return null;
		const req = previewStore.buildRequest();
		const nomi = previewStore.selected.map(nomeDellaParte);
		const ricordo = previewStore.selected.slice();
		partiPartite = ricordo;
		previewStore.segnati = previewStore.selected.map((s) => s.selector);
		previewStore.clear();
		previewStore.mode = 'browse';
		// `ricordo`: le parti di questo messaggio, per rimetterle se torna nel campo (#396: un messaggio in attesa ritirato, o fermato con «Ferma»)
		return { nomi, contesto: req.text, immagini: req.images, ricordo };
	}
	/** Le parti partite con l'ultima richiesta, per rimetterle se la richiesta non parte (#345: l'AI nuova non è partita, la domanda torna nel campo con tutto ciò che portava). */
	let partiPartite: typeof previewStore.selected = [];
	/**
	 * Con i `ricordi` dei messaggi che tornano nel campo (#396) tornano segnate le parti di tutti, in ordine e senza ripeterne una; senza, quelle dell'ultima richiesta.
	 */
	function rimettiParti(ricordi?: readonly unknown[]) {
		const daRimettere = ricordi?.length
			? (ricordi as (typeof previewStore.selected)[])
					.flat()
					.filter((p, i, tutte) => tutte.findIndex((q) => q.selector === p.selector) === i)
			: partiPartite;
		if (!daRimettere.length) return;
		previewStore.selected = daRimettere;
		partiPartite = [];
		previewStore.segnati = [];
	}
	// finito il turno la cornice se ne va, anche con la pagina in una finestra sua (lì la segue, finestra.svelte.ts)
	let lavoravaPrima = false;
	$effect(() => {
		const l = ui.agenteLavora;
		if (lavoravaPrima && !l && untrack(() => previewStore.segnati.length))
			previewStore.segnati = [];
		lavoravaPrima = l;
	});

	// ---------- «Guarda com'era» (#387): il risultato mostra un punto della linea ----------
	/** Cambiando chat o cartella non si guarda più com'era: è di un'altra chat. */
	$effect(() => {
		void store.currentId;
		untrack(() => passato.torna({ silenzio: true }));
	});
	/** La testata del risultato dice che cosa si guarda e da dove si torna ad adesso. */
	const guardandoPalco = $derived(
		passato.guardato
			? {
					ora: (() => {
						const t = passato.guardato.at ?? passato.albero?.creato;
						return t ? oraDi(t) : '';
					})(),
					onAdesso: () => passato.torna()
				}
			: undefined
	);
	/**
	 * La vista giusta per guardare: la pagina di allora se c'era, altrimenti la cartella com'era; dalla storia, che non ha
	 * file, si passa all'una o all'altra. Tornando ad adesso la vista di prima torna, se non l'ha cambiata la persona.
	 */
	let vistaDiPrima: PanelTab | null = null;
	let vistaMessa: PanelTab | null = null;
	$effect(() => {
		const g = passato.guardato;
		const p = passato.pagina;
		untrack(() => {
			if (!g) {
				if (vistaDiPrima && vistaMessa && preferences.panelTab === vistaMessa)
					finestra.modo(vistaDiPrima, { riapri: false });
				vistaDiPrima = vistaMessa = null;
				return;
			}
			if (p === 'carico') return;
			const adesso = preferences.panelTab;
			const voluta: PanelTab = p === 'si' ? 'preview' : 'code';
			if (adesso === 'activity' || (adesso === 'preview' && p !== 'si' && !previewStore.source)) {
				if (!vistaDiPrima) vistaDiPrima = adesso;
				vistaMessa = voluta;
				finestra.modo(voluta);
			}
		});
	});
	/** Chi lascia la pagina di adesso per altro (indicare, staccarla, spegnerla) esce prima dal passato. */
	const daAdesso =
		<T extends unknown[]>(fa: (...a: T) => void) =>
		(...a: T) => {
			passato.torna({ silenzio: true });
			fa(...a);
		};

	/** «Spegni il sito» (#432): spento il sito, il fuoco va sulla pagina spenta e lo si annuncia, come nel disegno. */
	async function spegniIlSito(): Promise<void> {
		await finestra.fermaServer();
		await tick();
		fuocoAllaPaginaSpenta();
		annuncia(m.risultato_spenta_sito_spento());
	}

	// ---------- Progetti e chat ----------
	let elenco = $state(false);
	let conversazione = $state<ReturnType<typeof Conversazione>>();
	async function chiudiElenco(): Promise<void> {
		elenco = false;
		await tick();
		conversazione?.fuocoAlProgetto();
	}

	// ---------- Navigare ----------
	function fuocoAlCampo(): void {
		void tick().then(() => document.querySelector<HTMLTextAreaElement>('#domanda')?.focus());
	}
	function nuova() {
		finestra.nuova();
		elenco = false;
		fuocoAlCampo();
	}
	/** «I tuoi progetti»: la casa senza cartella, con i progetti a destra (#426). */
	function casa() {
		finestra.casa();
		elenco = false;
		fuocoAlCampo();
	}
	function scegli(id: string) {
		finestra.scegli(id);
		elenco = false;
		fuocoAlCampo();
	}
	function apriProgetto(cartella: string) {
		const ultima = finestra.ultimaChatDi(cartella);
		if (ultima) scegli(ultima);
	}
	/** «La pagina» dalla testa o dalla risposta. Nella forma stretta il risultato copre la chat: il fuoco va su «Torna
	 *  alla chat», che lo richiude (il percorso, P12), invece di restare su un comando nascosto sotto. */
	let apertaDallaFigurina = false;
	async function apriAnteprima(e?: Event): Promise<void> {
		// il progetto in figurina (la casa col progetto, al telefono e nella finestra stretta): «Torna alla chat» riporta il fuoco a lei (#426)
		apertaDallaFigurina = !!(e?.target as Element | null)?.closest?.('[data-tessera-progetto]');
		// col risultato nascosto, al computer, «La pagina» (e «Guarda la pagina») lo riapre al suo posto (#418); da «La pagina»
		// nella testata il fuoco va a «Mostra solo la chat», da dove si è partiti per nascondere
		if (!stretta && colonne.nascostoVisto) {
			preferences.setPanelTab(finestra.statoProgetto === 'documenti' ? 'code' : 'preview');
			const dallaTestata = !!(e?.target as Element | null)?.closest?.('.conversazione__testa');
			colonne.mostra({ fuoco: dallaTestata ? 'comando' : null });
			return;
		}
		// una cartella di documenti non ha una pagina da mostrare: il comando dice «La cartella» e apre quella (#436)
		if (finestra.statoProgetto === 'documenti') finestra.modo('code');
		else finestra.mostraAnteprima();
		if (!stretta) return;
		await tick();
		document.querySelector<HTMLElement>('#palco .anteprima__chiudi')?.focus();
	}
	/**
	 * La pagina è tornata dalla finestra sua (#428: il comando nella sua testata, Esc, Ctrl W, la × del sistema, «Riportala nel
	 * risultato» qui): se nel campo aspettano parti indicate il fuoco va al campo (lì sono, e lì si scrive); se no su «In una
	 * finestra», il comando che l'aveva staccata. Lo dice anche al lettore di schermo. Si guarda il contatore `ritorni` e non
	 * `staccata`: una finestra che non è mai riuscita ad aprirsi non è «tornata».
	 */
	let ritorniVisti = untrack(() => finestra.ritorni);
	$effect(() => {
		const r = finestra.ritorni;
		if (r === ritorniVisti) return;
		ritorniVisti = r;
		void tick().then(() => {
			const conParti = untrack(() => previewStore.selected.length) > 0;
			document
				.querySelector<HTMLElement>(conParti ? '#domanda' : '#palco [data-stacca]')
				?.focus({ preventScroll: true });
			annuncia(m.app_palco_pagina_tornata());
		});
	});
	/** Un link a un sito di questo computer, in una risposta (#425): il sito nell'anteprima, e l'anteprima davanti. */
	async function apriSito(indirizzo: string): Promise<void> {
		await finestra.apriSito(indirizzo);
		await apriAnteprima();
	}
	async function chiudiRisultato(): Promise<void> {
		// al telefono «Torna alla chat» riporta anche ad adesso (il percorso, `chiudiAnteprima`): a foglio sceso, non prima
		// (mentre scende si vede ancora com'era), e il fuoco va al punto che si guardava, non nel campo
		const id = passato.guardato?.id;
		preferences.setPanelOpen(false);
		if (id) await new Promise((r) => setTimeout(r, durata('--t-dissolvenza') || 0));
		passato.torna();
		await tick();
		const figurina = apertaDallaFigurina
			? document.querySelector<HTMLElement>('[data-tessera-progetto]')
			: null;
		apertaDallaFigurina = false;
		if (id) conversazione?.fuocoAlPunto(id);
		else if (figurina && figurina.offsetParent !== null) figurina.focus({ preventScroll: true });
		else document.querySelector<HTMLElement>('#domanda')?.focus();
	}
	function tasti(e: KeyboardEvent) {
		// Ctrl B (⌘B sul Mac) nasconde e riapre il risultato da qualunque punto, anche dal campo della domanda (il fuoco resta
		// dov'è); non sopra una finestra con il velo, non al telefono, non nella casa (#418)
		if (
			(e.ctrlKey || e.metaKey) &&
			!e.shiftKey &&
			!e.altKey &&
			e.key.toLowerCase() === 'b' &&
			!stretta &&
			risultatoDisegnato &&
			!document.querySelector('dialog[open]')
		) {
			e.preventDefault();
			colonne.alterna({ da: 'tasti' });
		}
		if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'n') {
			e.preventDefault();
			nuova();
		}
		if ((e.ctrlKey || e.metaKey) && e.key === ',') {
			e.preventDefault();
			ui.apriImpostazioni();
		}
		// La misura del testo da tastiera (#383): Ctrl/Cmd + (anche «=», lo stesso tasto senza Maiusc) e −, 0 la rimette
		// normale. Al posto dello zoom del motore: cresce tutta l'interfaccia e la scelta si ricorda.
		if ((e.ctrlKey || e.metaKey) && !e.altKey) {
			const misura =
				e.key === '+' || e.key === '='
					? fontSizeAccanto(preferences.fontSize, 1)
					: e.key === '-' || e.key === '_'
						? fontSizeAccanto(preferences.fontSize, -1)
						: e.key === '0'
							? 'normal'
							: null;
			if (misura) {
				e.preventDefault();
				preferences.setFontSize(misura);
			}
		}
	}
</script>

<svelte:window onkeydown={tasti} />

{#if !ui.cancello && !risultatoAperto}
	<!-- «Vai alla domanda»: il primo Tab porta al campo (progetto.md §1.6); il fuoco va davvero nel campo. Col risultato a tutto
	     schermo il campo è coperto (inerte, #386): il collegamento non c'è, invece di portare a un campo dove il fuoco non entra -->
	<a
		class="salta"
		href="#domanda"
		onclick={(e) => {
			e.preventDefault();
			document.querySelector<HTMLTextAreaElement>('#domanda')?.focus();
		}}>{m.app_vai_alla_domanda()}</a
	>
{/if}

<div class="app" id="app">
	<BordiFinestra />
	<BarraTitolo onImpostazioni={ui.cancello ? undefined : () => ui.apriImpostazioni()} />

	{#if ui.cancello && ui.primoAvvio}{@render ui.primoAvvio()}{/if}
	<!-- finché non si sa se l'app è stata aperta dentro un progetto (`reasonance .`) il corpo non si vede: arriva, con il suo arrivo, quando lo si sa (#426) -->
	<main
		class="app__corpo"
		id="main"
		inert={ui.cancello || elenco}
		style:visibility={finestra.avvioInCorso ? 'hidden' : undefined}
	>
		<!-- la chat di questo ramo: `id` è presa quando il ramo nasce e non cambia più (senza `untrack` si ricalcola, e un turno che salva dopo che la persona è andata in un'altra chat
		     scriverebbe in quella: #396, quinto giro) -->
		{#key store.currentId}
			{@const id = untrack(() => store.currentId)}
			{#if id}
				<Conversazione
					bind:this={conversazione}
					initialMessages={store.current?.messages}
					sessionId={store.current?.sessionId}
					sessioni={store.current?.sessioni}
					projectDir={store.current?.projectDir}
					modelSel={store.current?.modelSel}
					chatKey={id}
					titolo={store.current?.title}
					initialDraft={store.current?.draft}
					attesaTornata={store.current?.attesaTornata}
					onAttesaTornataDetta={() => store.attesaTornataDetta(id)}
					onAttese={(chatId, t) => store.setAttese(chatId, t)}
					onRestituisci={(chatId, t) => store.rimettiNellaBozza(chatId, t)}
					progetti={finestra.progetti}
					statoProgetto={finestra.statoProgetto}
					documenti={finestra.documentiNellaCartella}
					avvioInCorso={finestra.avvioInCorso}
					esempi={finestra.esempi}
					anteprima={!!previewStore.source}
					onSessione={(chiave, s) => store.setSessioneAi(id, chiave, s)}
					onFirstMessage={(t) => store.setTitleFromFirstMessage(id, t)}
					onModelSel={(sel) => store.setModelSel(id, sel)}
					livello={store.current?.livello}
					onLivello={(l) => store.setLivello(id, l)}
					onEnsureProject={finestra.nuovoProgetto}
					onPersist={(m) => store.setMessages(id, m)}
					onDraft={(t) => store.setDraft(id, t)}
					onPickFolder={inTauri() ? () => finestra.legaCartella(id) : undefined}
					onScegliCartella={(c) => store.setProjectDir(id, c)}
					onLocalServer={finestra.serverLocale}
					onPaginaScritta={finestra.paginaScritta}
					onApriProgetto={apriProgetto}
					onNuovaChat={nuova}
					onCasa={casa}
					onElenco={() => (elenco = true)}
					onAnteprima={apriAnteprima}
					onSito={apriSito}
					onFile={finestra.apriFile}
					onAttivita={finestra.apriAttivita}
					{parti}
					onTogliParte={(i) => previewStore.removeAt(i)}
					{prendiParti}
					{rimettiParti}
				/>
			{/if}
		{/key}

		{#if risultatoDisegnato}
			<Confine {primaDomanda} />
			<Palco
				{stretta}
				aperto={risultatoAperto}
				modo={primaDomanda && preferences.panelTab === 'activity'
					? 'preview'
					: preferences.panelTab}
				storiaSpenta={primaDomanda}
				senzaPagina={finestra.statoProgetto === 'vuota'}
				soloCartella={finestra.statoProgetto === 'documenti'}
				indirizzo={previewStore.source?.label?.startsWith('http')
					? previewStore.source.label
					: previewStore.source?.kind === 'folder'
						? previewStore.source.value
						: undefined}
				onModo={finestra.modo}
				onChiudi={chiudiRisultato}
				onStacca={previewServer && previewStore.source ? daAdesso(finestra.stacca) : undefined}
				onFermaServer={previewServer && finestra.devServer ? daAdesso(spegniIlSito) : undefined}
				onRicarica={previewStore.source
					? daAdesso(() =>
							finestra.staccata ? void finestra.ricaricaStaccata() : pagina?.ricarica()
						)
					: undefined}
				indica={{
					acceso: previewStore.mode === 'select',
					pronto: !!previewStore.source && previewStore.ready,
					onIndica: daAdesso(() => previewStore.toggleSelect())
				}}
				passato={guardandoPalco}
				spenta={!previewStore.source}
				staccata={finestra.staccata}
				onRiporta={finestra.riporta}
			>
				{#snippet anteprima()}
					<Pagina
						bind:this={pagina}
						store={previewStore}
						cartella={finestra.risultatoCartella}
						nomeAi={finestra.aiDelLavoro.nome}
						lavora={ui.agenteLavora}
						senzaStrumenti={finestra.senzaStrumenti}
						devSuggestion={finestra.devSuggestion}
						devBusy={finestra.devBusy}
						devError={finestra.devError}
						onOpenFolder={previewServer ? finestra.cartellaInAnteprima : undefined}
						onOpenUrl={previewServer ? finestra.apriIndirizzo : undefined}
						onStartDev={previewServer ? finestra.avviaServer : undefined}
						onCartella={() => finestra.modo('code')}
						maiAcceso={!finestra.sitoVisto}
						chatVuota={finestra.vuota}
						conPagina={finestra.paginaNellaCartella}
						cerca={!finestra.cercato}
					/>
				{/snippet}
				{#snippet attivita()}
					<Storia />
				{/snippet}
				{#snippet codice()}
					<Cartella
						base={finestra.baseCodice}
						titolo={finestra.progetti.find((p) => p.cartella === finestra.baseCodice)?.nome ?? ''}
						conSito={!!previewStore.source}
						onPickFolder={inTauri() ? finestra.cartellaNelCodice : undefined}
					/>
				{/snippet}
			</Palco>
		{/if}
	</main>

	<ProgettiEChat
		bind:aperto={elenco}
		chats={store.chats}
		currentId={store.currentId}
		agenteLavora={ui.agenteLavora}
		nomeAi={finestra.ai.nome}
		archivioNonSalva={store.erroreSalvataggio !== null}
		onNuova={nuova}
		onScegli={scegli}
		onRinomina={finestra.rinomina}
		onElimina={finestra.elimina}
		onChiuso={chiudiElenco}
	/>
</div>

<Impostazioni />
<AvvisiArchivio
	errore={store.erroreSalvataggio}
	avviso={finestra.avvisoArchivio}
	onChiudiAvviso={() => (finestra.avvisoArchivio = undefined)}
/>
<AvvisoAggiornamento />
<Avvisi elencoAperto={elenco} />

<style>
	/* «Vai alla domanda» resta sopra alla barra del titolo e ai bordi della finestra (BarraTitolo, BordiFinestra: 100) */
	.salta {
		z-index: 110;
	}
</style>
