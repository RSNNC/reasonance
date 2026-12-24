/**
 * La finestra del lavoro, senza il disegno (porting del design system, passo 0: uscito da `App.svelte`). Le chat e il
 * loro archivio, l'anteprima e i suoi server (quello avviato dall'agente, quello del progetto), la cartella del Codice,
 * le cartelle dei progetti (crea, lega, rinomina, elimina), e dove si va: una chat nuova, un'altra chat, un progetto.
 *
 * Non sa come si disegna (`tests/logica-senza-interfaccia.test.ts`): le colonne, il cassetto del telefono, lo
 * scorrimento e il fuoco restano nella schermata. Di ciò che si vede legge solo `ui.stretta` (al telefono l'anteprima
 * pronta non si apre da sola sopra la risposta).
 *
 * Si crea mentre la schermata nasce, poi `collega()` durante l'inizializzazione (gli effetti: le bozze alla chiusura,
 * il server del progetto cercato ogni 4 secondi, il traghetto degli strumenti dell'anteprima, la finestra staccata).
 */
import { untrack } from 'svelte';
import { avvisa } from '../avvisi.svelte';
import { ChatStore } from '../chat/chatStore.svelte';
import type { ArchivioChat, CaricoArchivio } from '../chat/archivio';
import { parseSelection } from '../chat/modelSelection';
import { passi } from '../chat/lavoro';
import {
	createPreviewStore,
	createTauriPreviewServer,
	PREVIEW_PART_EVENT,
	PREVIEW_PARTS_SYNC_EVENT,
	PREVIEW_RIPORTA_EVENT,
	PREVIEW_RICARICA_EVENT,
	PREVIEW_STATO_EVENT,
	PREVIEW_PRONTA_EVENT,
	PREVIEW_DOVE_EVENT,
	PREVIEW_AZIONE_EVENT
} from '../preview';
import type {
	PreviewAzionePayload,
	PreviewDovePayload,
	PreviewPartPayload,
	PreviewPartsSyncPayload,
	PreviewSource,
	PreviewStatoPayload
} from '../preview';
import type { DevServer, SuggestedCommand } from '../preview/preview-server';
import { anteprimaPrestata, wirePilotDriver } from '../preview/pilot-driver';
import { inTauri, browserDevProbe, TUTTE_LE_CLI } from '../transport/cli';
import { startupState } from '../transport/startupState.svelte';
import { providerClient } from '../transport/provider-client';
import { identita, puoUsareLAnteprima } from '../transport/ai';
import { preferences, API_PROVIDERS, type PanelTab } from '../preferences.svelte';
import { aggiornamenti } from '../shell/aggiornamenti.svelte';
import { nomeCartella, raggruppa } from '../shell/progetti';
import { ui } from './stato.svelte';
import { ricordaPagina, ultimaPagina } from './contesto';
import { cartellaDellAvvio, type ArrivoDaFuori } from './daFuori';
import { esempiDellaCasa, statoDelProgetto, type StatoProgetto } from './progetto';
import { contenutoDellaCartella } from '../file/cartella';
import { sitoDelComputer } from '../file/link';
import { apriNelBrowser } from '../chat/markdown';
import { m } from '../paraglide/messages.js';

/** Ogni quanto si cerca il server del progetto (ms): finché non c'è, e dopo che c'è (per vedere se riparte, #286). Le prove lo accorciano. */
export const cadenzaServer = { cerca: 4000, trovato: 10_000 };

export interface OpzioniFinestra {
	/** L'archivio delle chat (F-AA) e ciò che se ne è caricato all'avvio; senza, le chat vivono solo in memoria. */
	archivio?: ArchivioChat | undefined;
	carico?: CaricoArchivio | undefined;
}

export class Finestra {
	// ---------- Le chat ----------
	readonly store: ChatStore;
	/** L'archivio (F-AA): il salvataggio fallito resta finché uno riesce; l'avviso d'avvio si chiude a mano. */
	avvisoArchivio = $state<CaricoArchivio['avviso']>(undefined);

	progetti = $derived.by(() => raggruppa(this.store.chats));
	cartellaAperta = $derived.by(() => this.store.current?.projectDir);
	vuota = $derived.by(() => (this.store.current?.messages.length ?? 0) === 0);
	/**
	 * La casa col progetto (#426): la chat è ancora vuota ma ha già la sua cartella (avvio da `reasonance .`, «Apri una cartella» nella casa,
	 * una chat nuova dentro un progetto). A destra c'è il risultato del progetto, non «I tuoi progetti»; la prima domanda non lo tocca.
	 */
	primaDomanda = $derived.by(() => this.vuota && !!this.cartellaAperta);
	/** Il risultato c'è: la chat è cominciata, o è vuota ma ha già il suo progetto. Nella casa senza cartella non c'è. */
	conRisultato = $derived.by(() => !this.vuota || !!this.cartellaAperta);
	ai = $derived.by(
		() => ui.ai ?? identita(this.store.current?.modelSel ?? parseSelection('sub:default'))
	);
	/** L'AI che ha lavorato davvero sui file (#345): quella dell'ultima risposta; senza risposte, quella scelta. */
	aiDelLavoro = $derived.by(() => ui.aiDelLavoro ?? this.ai);

	// ---------- L'anteprima e il suo server ----------
	readonly previewStore = createPreviewStore();
	readonly previewServer = inTauri() ? createTauriPreviewServer() : undefined;
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna
	#urlAgganciati = new Set<string>();
	/** La cartella che il risultato mostrava all'ultima chiusura (#287): si rimostra una volta sola, all'avvio. */
	#paginaDiPrima = ultimaPagina();
	/**
	 * La ricerca del server all'avvio è finita, e con lei il ripristino della pagina di prima: da qui in avanti si ricorda
	 * ciò che il risultato mostra. Prima no, o il «niente» dell'avvio cancellerebbe ciò che si doveva ritrovare.
	 */
	#avviata = $state(false);
	/** Il server del progetto, riconosciuto dalla cartella (anche se l'hai avviato tu da un terminale). */
	devServer = $state<DevServer | null>(null);
	devSuggestion = $state<SuggestedCommand | null>(null);
	devBusy = $state(false);
	devError = $state('');
	/** Il risultato è in uscita verso la casa (#426): ciò che mostrava resta com'è finché non ha finito di sfumare, poi si azzera. */
	#azzeraDopo = $state(false);
	#dirUscente = $state<string | undefined>(undefined);
	/** La cartella a cui appartiene il risultato che si vede: quella della chat, o quella che il risultato in uscita aveva (#426). */
	risultatoCartella = $derived.by(() =>
		this.#azzeraDopo ? this.#dirUscente : this.store.current?.projectDir
	);
	/** La ricerca del server e della pagina della cartella di questa chat è finita (finché no, il progetto non si sa dire: `cerca`). */
	cercato = $state(false);
	/**
	 * Il sito di questa cartella è stato in vista almeno una volta: spento, «Puoi riaccenderlo tu»; mai acceso (la casa col progetto, un
	 * progetto appena aperto), «Puoi avviarlo tu» (#426).
	 */
	sitoVisto = $state(false);
	/** La cartella ha un `index.html`, e nessun sito è acceso: «Mostra il sito della cartella» ha una pagina da mostrare (#426). */
	paginaNellaCartella = $state(false);
	/**
	 * Quanti documenti ha la cartella, se è una cartella di documenti (Word, PDF, fogli: `documentiDellaCartella`), e il primo: senza pagina
	 * né sito a destra si apre «La cartella» con quello (#436). 0 e `null` dove non lo è.
	 */
	documentiNellaCartella = $state(0);
	primoDocumento = $state<string | null>(null);
	/** Che cosa mostra il risultato del progetto prima della prima domanda: valore stabile, mai il testo mostrato (#426). */
	statoProgetto: StatoProgetto = $derived.by(() =>
		statoDelProgetto({
			sito: !!this.previewStore.source,
			cercato: this.cercato,
			avviabile: !!this.devSuggestion,
			conPagina: this.paginaNellaCartella,
			documenti: this.documentiNellaCartella
		})
	);
	/** Quali esempi «Per cominciare» mostra la casa: sul progetto, di sempre, o ancora nessuno finché non si sa che cosa c'è. */
	esempi = $derived.by(() => esempiDellaCasa(this.primaDomanda ? this.statoProgetto : null));
	/** Il server degli strumenti dell'anteprima è acceso? Finché non lo si sa, non si allarma nessuno (#262). */
	serverStrumenti = $state(true);
	/** L'AI della chat non può usare l'anteprima: il pannello lo dice col suo nome (#262). */
	senzaStrumenti = $derived.by(() =>
		puoUsareLAnteprima(this.store.current?.modelSel, this.serverStrumenti)
			? undefined
			: this.ai.nome
	);
	/**
	 * Il palco non si apre più da solo sull'Attività alla prima azione (era #207): si prendeva oltre metà della finestra
	 * per ripetere i passi che la risposta mostra già. Il proprietario, 05/11/2026: «l'apertura della scheda "attività"
	 * è assolutamente inutile e occupa all'utilizzatore quasi tutto lo schermo» (scelta A). Il conto resta sul palco.
	 */
	contoAzioni = $derived(
		ui.messaggi.reduce((n, m) => n + (m.role === 'assistant' ? passi(m.blocks).length : 0), 0)
	);

	// ---------- Il codice ----------
	cartellaCodice = $state<string | undefined>(undefined);
	baseCodice = $derived.by(
		() =>
			this.cartellaCodice ??
			(this.previewStore.source?.kind === 'folder' ? this.previewStore.source.path : undefined) ??
			this.store.current?.projectDir
	);

	// ---------- Le cartelle dei progetti ----------
	/** La cartella nuova al primo invio (solo nell'app vera). */
	readonly nuovoProgetto = inTauri()
		? (nome: string) => this.creaCartella(this.store.currentId ?? '', nome)
		: undefined;

	constructor({ archivio, carico }: OpzioniFinestra = {}) {
		preferences.init();
		// Le sonde delle CLI le fa il cancello d'avvio (#296). Qui la chiave vera nel portachiavi per i fornitori con
		// modelli accesi: un fornitore senza chiave non compare nel menu («Groq fantasma»).
		if (inTauri()) {
			for (const p of API_PROVIDERS) {
				if ((preferences.enabledModels[p]?.length ?? 0) === 0) continue;
				void providerClient
					.keyStatus(p)
					.then((has) => startupState.setApiKeyed(p, has))
					.catch(() => startupState.setApiKeyed(p, false));
			}
		} else {
			// nel browser delle prove le CLI si fingono presenti, come il MockAdapter
			for (const cli of TUTTE_LE_CLI) startupState.setCliProbe(browserDevProbe(cli));
			for (const p of API_PROVIDERS)
				startupState.setApiKeyed(p, (preferences.enabledModels[p]?.length ?? 0) > 0);
		}

		this.store =
			archivio && carico ? new ChatStore({ archivio, chats: carico.chats }) : new ChatStore();
		this.store.ensureCurrent();
		this.avvisoArchivio = carico?.avviso;
		// Le bozze si salvano anche chiudendo la finestra, e prima di riavviare per un aggiornamento (#331).
		// Se non si salvano, non si riavvia: ciò che la persona stava scrivendo andrebbe perso (#391).
		aggiornamenti(() => preferences.aggiornamentiAutomatici).primaDiRiavviare = async () => {
			await this.store.salvaBozzeOra();
			return this.store.erroreBozze === null;
		};
	}

	/** Da chiamare mentre la schermata nasce: gli effetti che vivono quanto la finestra. */
	collega(): void {
		// i nuovi tentativi di salvataggio (#390) vivono quanto la finestra
		$effect(() => () => this.store.smetti());
		$effect(() => {
			const salva = () => void this.store.salvaBozzeOra();
			window.addEventListener('pagehide', salva);
			return () => window.removeEventListener('pagehide', salva);
		});
		// Il server del progetto: cercato all'apertura della chat e ogni 4 secondi finché non c'è.
		let dirPrima: string | undefined;
		$effect(() => {
			const dir = this.store.current?.projectDir;
			const dirDi = dirPrima;
			dirPrima = dir;
			// il progetto torna alla casa («I tuoi progetti», #426): il risultato esce com'è, sfumando (la sua pagina, o il pannello che aveva), e solo a uscita
			// finita si azzera. Se subito diventasse «Questa cartella non ha una pagina» si leggerebbe, per un istante, il falso
			if (!dir && dirDi !== undefined && untrack(() => ui.primaVista)) {
				this.#dirUscente = dirDi;
				this.#azzeraDopo = true;
				return;
			}
			this.#azzeraDopo = false;
			// la cartella della chat vuota cambia (la persona ne sceglie un'altra in «Dove lavoriamo», #426): il sito che si guardava era dell'altra
			if (dirDi !== undefined && dir !== dirDi) {
				if (untrack(() => this.previewStore.source)) this.previewStore.setSource(null);
				this.#spentoDallaPersona = false;
			}
			this.devServer = null;
			this.devSuggestion = null;
			this.devError = '';
			this.#dalProgetto = null;
			this.paginaNellaCartella = false;
			this.documentiNellaCartella = 0;
			this.primoDocumento = null;
			this.sitoVisto = !!untrack(() => this.previewStore.source);
			if (!dir || !this.previewServer) {
				this.#avviata = true;
				this.cercato = true; // niente da cercare: il progetto si sa dire subito (nel browser delle prove non c'è un lato Rust)
				return;
			}
			this.cercato = false;
			let vivo = true;
			let t: ReturnType<typeof setTimeout> | undefined;
			const giro = async (): Promise<void> => {
				await this.#cercaServer(dir);
				if (vivo) this.cercato = true;
				this.#avviata = true;
				if (vivo)
					t = setTimeout(giro, this.devServer ? cadenzaServer.trovato : cadenzaServer.cerca);
			};
			// fuori dall'effetto: ciò che `giro` legge prima del suo primo `await` (devServer) non deve rimetterlo in moto
			void untrack(giro);
			return () => {
				vivo = false;
				clearTimeout(t);
			};
		});
		// … e a uscita finita (la casa ha tolto il risultato dalla vista) si azzera ciò che il progetto lasciava
		$effect(() => {
			if (!this.#azzeraDopo || ui.primaVista) return;
			untrack(() => {
				this.#azzeraDopo = false;
				if (this.previewStore.source) this.previewStore.setSource(null);
				this.#spentoDallaPersona = false;
				this.devServer = null;
				this.devSuggestion = null;
				this.devError = '';
				this.#dalProgetto = null;
				this.paginaNellaCartella = false;
				this.documentiNellaCartella = 0;
				this.primoDocumento = null;
				this.sitoVisto = false;
				this.#avviata = true;
				this.cercato = true;
			});
		});
		// un sito in vista c'è stato: se poi si spegne, «riaccenderlo» (e non «avviarlo», come la prima volta)
		$effect(() => {
			if (this.previewStore.source) this.sitoVisto = true;
		});
		// Una cartella di documenti (#436): prima della prima domanda a destra si apre subito «La cartella», col primo documento aperto e
		// segnato nell'elenco, non «La pagina» con «Questa cartella non ha una pagina». Una volta per chat e cartella: poi la vista è della
		// persona. Si cambia la vista in memoria e non la scelta ricordata (`setPanelTab` la scriverebbe): «La pagina» di un progetto che
		// la ha, al prossimo avvio, è ancora «La pagina». Il foglio del telefono non si apre: lì c'è la casa, con la figurina.
		let documentiVisti = '';
		$effect(() => {
			if (!this.primaDomanda || this.statoProgetto !== 'documenti') return;
			const chiave = `${this.store.currentId}\u0000${this.cartellaAperta}`;
			untrack(() => {
				if (documentiVisti === chiave) return;
				documentiVisti = chiave;
				preferences.panelTab = 'code';
				if (this.primoDocumento) ui.fileScelto = { percorso: this.primoDocumento };
			});
		});
		$effect(() => {
			if (!inTauri()) return;
			void import('@tauri-apps/api/core')
				.then(({ invoke }) => invoke<boolean>('strumenti_anteprima_attivi'))
				.then((v) => (this.serverStrumenti = v !== false))
				.catch(() => {});
		});
		// Le finestre nuove chieste dalle pagine e dal menu di WebKit (#429): il lato Rust le passa qui (`finestre_nuove.rs`)
		$effect(() => {
			if (!inTauri()) return;
			let smetti: (() => void) | undefined;
			let vivo = true;
			void import('@tauri-apps/api/event')
				.then(({ listen }) =>
					listen<string>('finestra-nuova-chiesta', (e) => void this.apriInUnaFinestra(e.payload))
				)
				.then((u) => {
					if (vivo) smetti = u;
					else u();
				})
				.catch(() => {});
			return () => {
				vivo = false;
				smetti?.();
			};
		});
		// Il traghetto degli strumenti dell'anteprima (#249), acceso finché l'app è aperta: a pannello chiuso risponde
		// subito «nessuna anteprima aperta» invece di lasciare il modello ad aspettare 20 secondi (#262).
		$effect(() => {
			if (!inTauri()) return;
			let stacca: (() => void) | undefined;
			let vivo = true;
			void wirePilotDriver(anteprimaPrestata).then((u) => {
				if (vivo) stacca = u;
				else u();
			});
			return () => {
				vivo = false;
				stacca?.();
			};
		});
		// Ciò che il risultato mostra si ricorda per il prossimo avvio (#287): una cartella servita dai file. Il sito di un
		// server acceso lo ritrova la ricerca qui sopra.
		$effect(() => {
			const s = this.previewStore.source;
			const chat = this.store.currentId;
			if (!this.#avviata) return;
			ricordaPagina(
				s?.kind === 'folder' && s.path && chat ? { chat, path: s.path, label: s.label } : null
			);
		});
		// La finestra staccata (luogo 18): le parti indicate lì arrivano nel campo della domanda, come quelle del risultato
		$effect(() => {
			if (!inTauri()) return;
			let stop: (() => void) | undefined;
			let vivo = true;
			void (async () => {
				const { listen } = await import('@tauri-apps/api/event');
				const un = await listen<PreviewPartPayload>(PREVIEW_PART_EVENT, (e) => {
					this.previewStore.applySelection(e.payload.element, e.payload.selected);
				});
				if (vivo) stop = un;
				else un();
			})();
			return () => {
				vivo = false;
				stop?.();
			};
		});
		// … e può dire «Riportala nel risultato» (il comando nella sua testata, Esc, Ctrl W: #428): la finestra staccata non ha altro
		// potere che i suoi eventi, quindi è questa che la chiude e riporta la pagina
		$effect(() => {
			if (!inTauri()) return;
			let stop: (() => void) | undefined;
			let vivo = true;
			void (async () => {
				const { listen } = await import('@tauri-apps/api/event');
				const un = await listen(PREVIEW_RIPORTA_EVENT, () => void this.riporta());
				if (vivo) stop = un;
				else un();
			})();
			return () => {
				vivo = false;
				stop?.();
			};
		});
		// … e la finestra staccata segue il campo: le parti tolte, la cornice su quelle mandate finché l'AI lavora
		$effect(() => {
			if (!inTauri() || !this.staccata) return;
			const carico: PreviewPartsSyncPayload = {
				selettori: this.previewStore.selected.map((s) => s.selector),
				segnati: [...this.previewStore.segnati]
			};
			void this.#allaStaccata(PREVIEW_PARTS_SYNC_EVENT, carico);
		});
		// … e ciò che non può sapere da sé: se il sito è spento (la finestra mostra la pagina spenta, come nel disegno), il sito nuovo
		// quando riparte, e ciò che serve alla pagina spenta (B1 e M3 del giudizio dell'app)
		$effect(() => {
			if (!inTauri() || !this.staccata) return;
			void this.#allaStaccata(PREVIEW_STATO_EVENT, this.#statoPerLaStaccata());
		});
		// La finestra staccata dice «ci sono» quando i suoi ascolti sono attivi (altrimenti ciò che si manda mentre si apre va perso), la
		// pagina che sta mostrando (M8) e i gesti della sua pagina spenta
		this.#ascolta<PreviewDovePayload>(PREVIEW_DOVE_EVENT, (p) => {
			if (this.staccata && typeof p?.url === 'string' && p.url.length <= 4000)
				this.previewStore.dove(p.url);
		});
		this.#ascolta<PreviewAzionePayload>(PREVIEW_AZIONE_EVENT, (a) => {
			if (this.staccata) void this.#gestoDellaStaccata(a);
		});
		this.#ascolta<void>(PREVIEW_PRONTA_EVENT, () => {
			if (!this.staccata) return;
			void this.#allaStaccata(PREVIEW_STATO_EVENT, this.#statoPerLaStaccata());
			void this.#allaStaccata(PREVIEW_PARTS_SYNC_EVENT, {
				selettori: this.previewStore.selected.map((s) => s.selector),
				segnati: [...this.previewStore.segnati]
			} satisfies PreviewPartsSyncPayload);
		});
	}

	/** Un ascolto sul bus di Tauri che dura quanto l'effetto che lo chiama (solo nell'app vera). */
	#ascolta<T>(evento: string, quando: (carico: T) => void): void {
		$effect(() => {
			if (!inTauri()) return;
			let stop: (() => void) | undefined;
			let vivo = true;
			void (async () => {
				const { listen } = await import('@tauri-apps/api/event');
				const un = await listen<T>(evento, (e) => quando(e.payload));
				if (vivo) stop = un;
				else un();
			})();
			return () => {
				vivo = false;
				stop?.();
			};
		});
	}

	/** Un evento alla finestra staccata (c'è solo in Tauri, e solo mentre è aperta: se non c'è più, non è un errore). */
	async #allaStaccata(evento: string, carico?: unknown): Promise<void> {
		try {
			const { emitTo } = await import('@tauri-apps/api/event');
			await emitTo('preview-detached', evento, carico);
		} catch {
			/* la finestra staccata non c'è più */
		}
	}

	/** Ciò che la finestra staccata non può sapere da sé (`PREVIEW_STATO_EVENT`). */
	#statoPerLaStaccata(): PreviewStatoPayload {
		const s = this.previewStore.source;
		return {
			sorgente: s ? { value: s.value, label: s.label } : null,
			giro: this.previewStore.giroRicarica,
			nomeAi: this.aiDelLavoro.nome,
			lavora: ui.agenteLavora,
			cartella: this.store.current?.projectDir ?? '',
			comando: this.devSuggestion?.commandLine ?? '',
			occupato: this.devBusy,
			errore: this.devError
		};
	}

	/**
	 * I tre gesti della pagina spenta che sta nella finestra staccata: sono della finestra principale, che ha il server e la cartella. Il
	 * comando e l'indirizzo vengono dalla persona (li ha scritti nei campi della pagina spenta, come nel risultato); la cartella no: è
	 * quella della chat, che questa finestra conosce meglio di un messaggio.
	 */
	async #gestoDellaStaccata(a: PreviewAzionePayload): Promise<void> {
		// solo la pagina spenta della finestra staccata ha questi gesti: con la pagina accesa, o senza una finestra staccata, niente
		// (la finestra non deve poter far partire un comando quando la persona non vede «Avvia il progetto»; giudizio-app-bis N3)
		if (!this.staccata || this.previewStore.source || this.devBusy) return;
		if (a?.tipo === 'avvia' && typeof a.comando === 'string' && a.comando.length <= 1000)
			await this.avviaServer(a.comando, { mostra: false });
		else if (a?.tipo === 'cartella') await this.cartellaInAnteprima(this.store.current?.projectDir);
		else if (a?.tipo === 'indirizzo' && typeof a.url === 'string' && a.url.length <= 4000)
			await this.apriIndirizzo(a.url);
	}

	// ---------- Il palco ----------
	/** Apre il palco su un modo: l'Anteprima, il Codice o l'Attività. */
	modo = (t: PanelTab, { riapri = true }: { riapri?: boolean } = {}): void => {
		preferences.setPanelTab(t);
		preferences.setPanelOpen(true);
		// la persona ha chiesto di vedere: col risultato nascosto (al computer) si riapre; non per rimettere la vista di prima
		if (riapri) ui.chiediRisultato();
	};
	mostraAnteprima = (): void => {
		preferences.setPanelTab('preview');
		preferences.setPanelOpen(true);
		ui.chiediRisultato();
	};
	/**
	 * L'anteprima pronta da sola (il server dell'agente, quello del progetto): al computer il palco si apre accanto alla
	 * conversazione; al telefono no, coprirebbe la risposta. Lì la risposta offre «Guarda l'anteprima», e «Lavoro» la
	 * apre già sull'Anteprima (trovato dalla suite personas, 05/11).
	 */
	#anteprimaPronta(): void {
		preferences.setPanelTab('preview');
		// Col risultato nascosto (#418) l'anteprima pronta non lo riapre in faccia alla persona: accende il segno su «La pagina»
		// e lei lo apre quando vuole. Altrimenti com'è sempre stato: al computer il palco si segna aperto, al telefono no.
		if (ui.contenutoNuovoPerIlRisultato() === 'apri') preferences.setPanelOpen(true);
	}

	/**
	 * Che cosa hanno aperto l'agente (un suo annuncio) e il server del progetto, per sapere se la pagina in vista è ancora la
	 * loro o se la persona ne ha scelta un'altra (#286): l'indirizzo nostro che ne è uscito, e quello annunciato.
	 */
	#agganciata: { annusato: string; valore: string } | null = null;
	#dalProgetto: { valore: string } | null = null;

	/** Mette `src` in anteprima: se la pagina in vista era già quella di questo stesso sito (ripartito), la riaggancia. */
	#mostra(src: PreviewSource, riaggancia: boolean): void {
		if (riaggancia) this.previewStore.riaggancia(src);
		else this.previewStore.setSource(src);
	}

	/**
	 * L'agente ha avviato un server (lo dice il flusso che già riceviamo: zero token). Il suo server muore a fine turno:
	 * prima si prova a fargli da proxy, se è morto si serve noi la cartella.
	 *
	 * Lo stesso annuncio può tornare (#286): il server morto a fine turno, l'agente lo riavvia al turno dopo e lo riannuncia.
	 * Se la pagina in vista è quella che questo annuncio aveva aperto, la si riaggancia al server nuovo e la si ricarica; se la
	 * persona ne ha aperta un'altra, o ha spento il sito, non si tocca.
	 */
	serverLocale = async (annusato: string): Promise<void> => {
		const server = this.previewServer;
		if (!server) return;
		const sorgente = this.previewStore.source;
		const nostra = this.#agganciata;
		const riannuncio =
			!!sorgente && !!nostra && nostra.annusato === annusato && sorgente.value === nostra.valore;
		// la pagina che ha aperto da sola la ricerca del server del progetto non è una scelta della persona: il sito che l'agente
		// ha appena acceso, perché lei l'ha chiesto, ne prende il posto (#425: prima restava la pagina trovata dalla ricerca)
		const dallaRicerca = !!sorgente && this.#dalProgetto?.valore === sorgente.value;
		if (sorgente && !riannuncio && !dallaRicerca) return; // la pagina della persona
		if (!sorgente && this.#urlAgganciati.has(annusato)) return; // il sito spento dalla persona
		this.#urlAgganciati.add(annusato);
		try {
			const url = await server.serveUpstream(annusato);
			// lo stesso indirizzo della pagina trovata dalla ricerca: la cornice non si ricaricherebbe da sola e l'anteprima
			// resterebbe «non pronta» (Indica una parte spento): la si riaggancia, cioè la si ricarica
			this.#mostra(
				{ kind: 'url', value: url, label: annusato },
				riannuncio || (dallaRicerca && sorgente?.value === url)
			);
			this.#agganciata = { annusato, valore: url };
			if (dallaRicerca) this.#dalProgetto = null;
			if (!riannuncio) this.#anteprimaPronta();
			return;
		} catch {
			/* il server dell'agente è già morto: si servono i file */
		}
		const dir = this.store.current?.projectDir;
		if (!dir) return;
		try {
			const url = await server.serveFolder(dir);
			this.#mostra(
				{ kind: 'folder', value: url, label: nomeCartella(dir), path: dir },
				riannuncio || (dallaRicerca && sorgente?.value === url)
			);
			this.#agganciata = { annusato, valore: url };
			if (dallaRicerca) this.#dalProgetto = null;
			if (!riannuncio) this.#anteprimaPronta();
		} catch {
			/* né un server vivo né un sito statico */
		}
	};
	/**
	 * Il server del progetto, riconosciuto dalla cartella: all'apertura della chat lo si cerca ogni 4 secondi, e anche dopo che
	 * c'è non si smette (ogni 10): se riparte — un altro processo, o un'altra porta — la pagina che gli era agganciata si
	 * riaggancia al nuovo (#286). Se sparisce, la pagina resta com'è: spegnere il sito resta alla persona.
	 */
	async #cercaServer(dir: string): Promise<void> {
		const server = this.previewServer;
		if (!server) return;
		const prima = this.devServer;
		const trovato = await server.findDevServer(dir).catch(() => null);
		if (trovato) {
			this.devServer = trovato;
			const sorgente = this.previewStore.source;
			if (!sorgente) {
				// la prima volta che lo si trova la pagina si apre da sola; se poi la persona l'ha chiusa (un'altra chat dello
				// stesso progetto) non torna ogni 10 secondi
				if (prima) return;
				try {
					const url = await server.serveUpstream(trovato.url);
					this.previewStore.setSource({ kind: 'url', value: url, label: trovato.url });
					this.#dalProgetto = { valore: url };
					this.#anteprimaPronta();
				} catch {
					/* sparito nel frattempo */
				}
			} else if (
				prima &&
				(prima.pid !== trovato.pid || prima.port !== trovato.port) &&
				this.#dalProgetto?.valore === sorgente.value
			) {
				// riparte: la pagina in vista era di quello di prima, e la persona non l'ha cambiata
				try {
					const url = await server.serveUpstream(trovato.url);
					this.previewStore.riaggancia({ kind: 'url', value: url, label: trovato.url });
					this.#dalProgetto = { valore: url };
				} catch {
					/* sparito nel frattempo: al prossimo giro */
				}
			}
			return;
		}
		if (prima) return; // era acceso: la pagina resta com'è
		await this.#rimostraLaPaginaDiPrima(dir);
		this.devServer = null;
		const suggerito = await server.suggestDevCommand(dir).catch(() => null);
		const dentro = await contenutoDellaCartella(dir);
		// nel frattempo la persona può aver cambiato chat: ciò che si è trovato è di un'altra cartella
		if (this.store.current?.projectDir !== dir) return;
		this.devSuggestion = suggerito;
		this.#segnaIlContenuto(dentro);
	}
	/**
	 * Ciò che la ricerca ha trovato nella cartella (la pagina, i documenti). Prima della prima domanda la cartella dice com'è; dopo, una cartella
	 * che era di documenti lo resta (#436): l'agente ci scrive dei file, e le viste e le parole non cambiano sotto le mani della persona.
	 */
	#segnaIlContenuto(dentro: { conPagina: boolean; documenti: number; primo: string | null }): void {
		this.paginaNellaCartella = dentro.conPagina;
		if (this.primaDomanda || dentro.documenti > 0) {
			this.documentiNellaCartella = dentro.documenti;
			this.primoDocumento = dentro.primo;
		}
	}
	/**
	 * La cartella che il risultato mostrava prima dell'ultima chiusura, di questa chat, si serve di nuovo (la porta del
	 * server è un'altra: l'indirizzo vecchio non serve). Se la cartella non c'è più, o non ha più una pagina, il server
	 * rifiuta e si resta com'è, senza avvisi: la persona non ha chiesto niente (#287). Solo dopo che la ricerca del server
	 * del progetto non ha trovato niente: un sito vivo non si scalza, il server dell'anteprima è uno solo.
	 */
	async #rimostraLaPaginaDiPrima(dir: string): Promise<void> {
		const prima = this.#paginaDiPrima;
		this.#paginaDiPrima = null;
		const server = this.previewServer;
		if (!prima || !server || prima.chat !== this.store.currentId || this.previewStore.source)
			return;
		try {
			const url = await server.serveFolder(prima.path);
			// nel frattempo la persona ha cambiato chat o ha già una pagina: non si tocca
			if (this.previewStore.source || this.store.current?.projectDir !== dir) return;
			this.previewStore.setSource({
				kind: 'folder',
				value: url,
				label: prima.label,
				path: prima.path
			});
		} catch {
			/* la cartella non c'è più, o non ha più una pagina: si torna puliti */
		}
	}
	/** `mostra: false`: la richiesta viene dalla pagina spenta della finestra staccata, e il risultato di questa finestra non si tocca. */
	avviaServer = async (
		comando: string,
		{ mostra = true }: { mostra?: boolean } = {}
	): Promise<void> => {
		const server = this.previewServer;
		const dir = this.store.current?.projectDir;
		if (!server || !dir || this.devBusy) return;
		this.devBusy = true;
		this.devError = '';
		try {
			const info = await server.startDevServer(dir, comando);
			this.devServer = info;
			const url = await server.serveUpstream(info.url);
			this.previewStore.setSource({ kind: 'url', value: url, label: info.url });
			if (mostra) this.mostraAnteprima();
		} catch (e) {
			// l'errore VERO del processo: il comando può essere sbagliato su un altro sistema
			this.devError = e instanceof Error ? e.message : String(e);
		} finally {
			this.devBusy = false;
		}
	};
	/**
	 * Il turno ha scritto una pagina nella cartella (#426): «Se Claude fa una pagina, compare qui da sola», lo promette il pannello
	 * del risultato. Prima nessuno la guardava: compariva solo un sito annunciato con il suo indirizzo. Si mostra la cartella se il
	 * risultato non ha già una pagina e se la persona non ha spento il sito; come la pagina trovata dalla ricerca, il sito che
	 * l'agente annuncia dopo ne prende il posto.
	 */
	paginaScritta = async (cartella: string): Promise<void> => {
		const server = this.previewServer;
		if (!server || this.previewStore.source || this.#spentoDallaPersona) return;
		if (this.store.current?.projectDir !== cartella) return;
		try {
			const url = await server.serveFolder(cartella);
			if (this.previewStore.source || this.store.current?.projectDir !== cartella) return;
			this.previewStore.setSource({
				kind: 'folder',
				value: url,
				label: nomeCartella(cartella),
				path: cartella
			});
			this.#dalProgetto = { valore: url };
			this.#anteprimaPronta();
		} catch {
			/* nessuna pagina servibile: resta il pannello */
		}
	};
	/** La persona ha spento il sito di questa chat: una pagina scritta dopo non lo riaccende da sola. */
	#spentoDallaPersona = false;
	fermaServer = async (): Promise<void> => {
		this.#spentoDallaPersona = true;
		const server = this.previewServer;
		if (!server) return;
		await server.stopDevServer().catch(() => {});
		await server.stop().catch(() => {});
		this.devServer = null;
		this.previewStore.setSource(null);
		const dir = this.store.current?.projectDir;
		if (!dir) return;
		this.devSuggestion = await server.suggestDevCommand(dir).catch(() => null);
		// la cartella può avere ora una pagina che alla prima ricerca non c'era (l'agente l'ha scritta): il sito spento la offre
		const dentro = await contenutoDellaCartella(dir);
		if (this.store.current?.projectDir === dir) this.#segnaIlContenuto(dentro);
	};
	/**
	 * Un link a un sito di questo computer (`http://localhost:8765/`) toccato in una risposta (#425): il sito del progetto si
	 * guarda nell'anteprima, non nel browser del sistema (deciso il 14-15/12/2026: il progetto nell'anteprima, i siti esterni
	 * fuori). È una scelta della persona: prende il posto della pagina in vista, e la ricerca non la tocca più.
	 */
	apriSito = async (indirizzo: string): Promise<void> => {
		this.#dalProgetto = null;
		await this.apriIndirizzo(indirizzo);
	};
	apriIndirizzo = async (target: string): Promise<void> => {
		const server = this.previewServer;
		if (!server) return;
		try {
			const url = await server.serveUpstream(target);
			this.previewStore.setSource({ kind: 'url', value: url, label: target });
		} catch (e) {
			this.previewStore.setSource(null);
			avvisa(m.lavoro_non_apro_indirizzo(), String(e));
		}
	};
	/** La pagina è in una finestra sua (luogo 18): «In una finestra» è premuto, e al posto del risultato c'è «Riportala nel risultato». */
	staccata = $state(false);
	/**
	 * Quante volte la pagina è tornata nel risultato dopo essere stata in una finestra sua (il comando, Esc, Ctrl W, la × del sistema).
	 * Chi disegna lo guarda per dare il fuoco e dirlo (#428); non cresce quando la finestra non si è aperta.
	 */
	ritorni = $state(0);
	stacca = async (): Promise<void> => {
		if (!this.previewStore.source) return;
		// la pagina che si guarda, non la prima del sito: la finestra la apre dove la persona è arrivata (M8, nell'altro verso)
		await this.#staccaIndirizzo(this.previewStore.indirizzo);
	};
	/** «Ricarica la pagina» del menu «…» con la pagina in una finestra sua: la pagina da ricaricare è là, e glielo si dice (B1). */
	ricaricaStaccata = async (): Promise<void> => {
		if (this.staccata) await this.#allaStaccata(PREVIEW_RICARICA_EVENT);
	};
	/**
	 * «Apri il collegamento in una nuova finestra» (menu di WebKit), `window.open` o `target="_blank"` (#429): il lato Rust non
	 * apre finestre di WebKit e passa qui l'indirizzo. Un sito di questo computer si apre «In una finestra», la pagina staccata
	 * dell'anteprima (un indirizzo del nostro server dell'anteprima così com'è, gli altri attraverso di lui); il resto va al
	 * browser del sistema, come i link delle risposte (`file/link.ts`).
	 */
	apriInUnaFinestra = async (indirizzo: string): Promise<void> => {
		if (!sitoDelComputer(indirizzo)) {
			await apriNelBrowser(indirizzo);
			return;
		}
		const server = this.previewServer;
		if (!server) return;
		const sorgente = this.previewStore.source?.value;
		// due URL letti e buttati (solo l'origine): non sono stato da rendere reattivo
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const nostro = !!sorgente && new URL(sorgente).origin === new URL(indirizzo).origin;
		try {
			await this.#staccaIndirizzo(nostro ? indirizzo : await server.serveUpstream(indirizzo));
		} catch (e) {
			avvisa(m.lavoro_non_apro_indirizzo(), String(e));
		}
	};
	async #staccaIndirizzo(valore: string): Promise<void> {
		const server = this.previewServer;
		if (!server) return;
		const dir = this.store.current?.projectDir;
		const nome =
			(dir && (this.progetti.find((p) => p.cartella === dir)?.nome || nomeCartella(dir))) ||
			this.store.current?.title ||
			'';
		await server.detach(valore, nome);
		this.staccata = true;
		// quando la persona chiude la finestra dal sistema, la pagina torna al suo posto da sola
		try {
			const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
			const w = await WebviewWindow.getByLabel('preview-detached');
			if (!w) {
				this.staccata = false;
				return;
			}
			// chiusa dal sistema (la × della sua barra, Alt F4): la pagina torna come col comando; la finestra non c'è più, non serve chiuderla
			const via = await w.once('tauri://destroyed', () => void this.riporta({ chiudi: false }));
			this.#smettiDiAscoltare?.();
			this.#smettiDiAscoltare = via;
		} catch {
			/* senza Tauri (le prove nel browser) la finestra non c'è: resta «Riportala nel risultato» */
		}
	}
	#smettiDiAscoltare: (() => void) | undefined;
	/**
	 * «Riportala nel risultato»: chiude la finestra staccata, porta davanti questa e la pagina torna nel risultato. Da qualunque
	 * via arrivi (il comando qui o nella finestra, Esc, Ctrl W, la × del sistema) fa una volta sola. `chiudi: false` quando la finestra
	 * si è già chiusa da sé (la × del sistema): c'è solo da riportare la pagina.
	 */
	riporta = async ({ chiudi = true }: { chiudi?: boolean } = {}): Promise<void> => {
		if (!this.staccata) return;
		this.staccata = false;
		this.ritorni++;
		this.#smettiDiAscoltare?.();
		this.#smettiDiAscoltare = undefined;
		if (!chiudi) return;
		try {
			await this.previewServer?.closeDetached();
		} catch {
			/* già chiusa */
		}
	};
	cartellaInAnteprima = async (percorso?: string): Promise<void> => {
		const server = this.previewServer;
		if (!server) return;
		try {
			const path = percorso ?? (await server.pickFolder());
			if (!path) return;
			const url = await server.serveFolder(path);
			this.previewStore.setSource({ kind: 'folder', value: url, label: nomeCartella(path), path });
		} catch (e) {
			avvisa(m.lavoro_non_mostro_cartella(), String(e));
		}
	};

	// ---------- Il codice ----------
	/**
	 * Il dialogo del sistema per scegliere una cartella (solo nell'app vera). Annullare non è un errore e non dice niente;
	 * se il selettore non si apre la persona lo legge (#349): un clic che sembra non fare niente è peggio di un avviso.
	 */
	scegliCartella = async (): Promise<string | undefined> => {
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			return (await invoke<string | null>('pick_project_folder')) ?? undefined;
		} catch (e) {
			avvisa(m.lavoro_non_apro_scelta_cartella(), String(e instanceof Error ? e.message : e));
			return undefined;
		}
	};
	/** Un'altra cartella nel Codice. */
	cartellaNelCodice = async (): Promise<void> => {
		const p = await this.scegliCartella();
		if (p) this.cartellaCodice = p;
	};
	apriFile = (percorso: string, riga?: number): void => {
		ui.fileScelto = { percorso, riga };
		this.modo('code');
	};
	/** L'Attività; con la risposta, al suo turno nella storia (#381). */
	apriAttivita = (id?: string): void => {
		ui.attivitaVerso = id ?? null;
		this.modo('activity');
	};

	// ---------- Le cartelle dei progetti ----------
	creaCartella = async (id: string, nome: string): Promise<string | undefined> => {
		const c = this.store.chats.find((x) => x.id === id)?.projectDir;
		if (c) return c;
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			const path = await invoke<string>('project_create', { desiredName: nome });
			this.store.setProjectDir(id, path);
			this.store.setProgetto(id, nome);
			return path;
		} catch (e) {
			avvisa(m.lavoro_non_creo_cartella(), m.lavoro_continuo_senza({ motivo: String(e) }));
			return undefined;
		}
	};
	legaCartella = async (id: string): Promise<string | undefined> => {
		const path = await this.scegliCartella();
		if (path) this.store.setProjectDir(id, path);
		return path;
	};
	rinomina = async (id: string, titolo: string): Promise<void> => {
		const store = this.store;
		const chat = store.chats.find((c) => c.id === id);
		const prima = chat?.title;
		store.renameChat(id, titolo);
		const dopo = store.chats.find((c) => c.id === id)?.title;
		if (!chat?.projectDir || dopo === prima) return;
		// la cartella segue il titolo solo se ce l'ha una chat sola: rinominare un progetto condiviso non si fa da qui
		if (store.chats.filter((c) => c.projectDir === chat.projectDir).length > 1) return;
		try {
			const { invoke } = await import('@tauri-apps/api/core');
			const nuovo = await invoke<string>('project_rename', {
				currentPath: chat.projectDir,
				newName: dopo
			});
			for (const c of store.chats)
				if (c.projectDir === chat.projectDir) store.setProjectDir(c.id, nuovo);
		} catch {
			/* la cartella è in uso: il titolo resta, la cartella no */
		}
	};
	elimina = async (id: string, ancheIFile: boolean): Promise<void> => {
		const chat = this.store.chats.find((c) => c.id === id);
		if (ancheIFile && chat?.projectDir) {
			try {
				const { invoke } = await import('@tauri-apps/api/core');
				await invoke('project_delete', { path: chat.projectDir });
			} catch (e) {
				avvisa(m.lavoro_cartella_rimasta(), m.lavoro_non_eliminata({ motivo: String(e) }));
			}
		}
		this.store.deleteChat(id);
		if (!this.store.current) this.store.ensureCurrent();
	};

	// ---------- Navigare ----------
	/**
	 * Una chat nuova, nel progetto da cui vieni («una chat nuova qui»); riusa la chat vuota se ce n'è una.
	 *
	 * Il risultato resta se il progetto resta (#426, la casa col progetto): da una chat nuova che ha già la sua cartella, o da una chat
	 * cominciata, «Nuova chat» e Ctrl N portano a una chat vuota nella stessa cartella, e il sito che si stava guardando è ancora
	 * quello di quel progetto. Solo se la cartella cambia (un'altra chat vuota, un altro progetto) il risultato si svuota.
	 */
	nuova = (): void => {
		const store = this.store;
		const prima = store.current?.projectDir;
		const dove = store.current?.messages.length ? store.current.projectDir : undefined;
		const vuotaGia = store.chats.find((c) => c.messages.length === 0);
		const chat = vuotaGia ?? store.newChat();
		store.select(chat.id);
		store.setProjectDir(chat.id, dove ?? chat.projectDir);
		if (prima !== undefined && prima === store.current?.projectDir) return;
		this.previewStore.setSource(null);
		this.#spentoDallaPersona = false;
	};
	/**
	 * «I tuoi progetti» del menu del progetto (#426): la casa senza cartella, dove a destra ci sono i progetti. Una chat vuota senza
	 * cartella (riusa quella vuota, e le toglie la cartella: «una cartella nuova»); il risultato si svuota, è di un altro progetto.
	 * Dalla casa che è già senza cartella non cambia niente.
	 */
	casa = (): void => {
		const store = this.store;
		const prima = store.current;
		if (prima && prima.messages.length === 0 && !prima.projectDir) return;
		const chat = store.chats.find((c) => c.messages.length === 0) ?? store.newChat();
		store.select(chat.id);
		store.setProjectDir(chat.id, undefined);
		// il risultato si azzera da sé quando la cartella cambia, subito o (se la casa col progetto lo sta facendo sfumare) a uscita finita
	};
	/**
	 * Una cartella arrivata da fuori (#404, `reasonance <cartella>`): una chat nuova in quella cartella, come «una chat nuova
	 * qui» (riusa la chat vuota se ce n'è una). Se non si apre, la persona legge quale percorso e perché.
	 *
	 * Se l'AI sta lavorando nella chat aperta e la cartella è un'altra, non si cambia chat da soli: cambiarla fermerebbe il lavoro
	 * (#99, #308), e chi ha scritto `reasonance .` in un altro terminale non lo sa (la giornata tipo con due progetti, #426). Lo si
	 * dice, come quando si cambia chat dall'elenco (E6 del disegno), e la cartella nuova si apre solo se la persona lo chiede.
	 */
	apriDaFuori = (arrivo: ArrivoDaFuori): void => {
		if (!arrivo.cartella) {
			avvisa(
				m.lavoro_non_apro_cartella_da_fuori({ percorso: arrivo.chiesto }),
				arrivo.problema ?? undefined
			);
			return;
		}
		const qui = this.store.current?.projectDir;
		if (ui.agenteLavora && qui !== arrivo.cartella) {
			const altra = nomeCartella(arrivo.cartella);
			avvisa(
				m.lavoro_da_fuori_lavora({
					nome: this.ai.nome,
					cartella: qui ? nomeCartella(qui) : m.lavoro_da_fuori_questa_chat()
				}),
				m.lavoro_da_fuori_lavora_frase({ altra }),
				{
					dura: 12_000,
					azione: {
						nome: m.lavoro_da_fuori_apri_lo_stesso({ altra }),
						fa: () => this.#apriLaCartella(arrivo.cartella!)
					}
				}
			);
			return;
		}
		this.#apriLaCartella(arrivo.cartella);
	};
	#apriLaCartella = (cartella: string): void => {
		const store = this.store;
		const prima = store.current?.projectDir;
		const chat = store.chats.find((c) => c.messages.length === 0) ?? store.newChat();
		store.select(chat.id);
		store.setProjectDir(chat.id, cartella);
		// la stessa cartella di prima (una seconda chiamata dal terminale, nel progetto che già si guarda): il sito resta
		if (prima === cartella) return;
		this.previewStore.setSource(null);
	};
	/** La cartella chiesta all'avvio (#404), se c'era. Se il lato Rust non risponde la persona lo legge, non resta il silenzio. */
	apriLaCartellaDellAvvio = async (): Promise<void> => {
		try {
			const arrivo = await cartellaDellAvvio();
			if (arrivo) this.apriDaFuori(arrivo);
		} catch (e) {
			avvisa(m.lavoro_non_leggo_cartella_avvio(), String(e instanceof Error ? e.message : e));
		} finally {
			this.avvioInCorso = false;
		}
	};
	/**
	 * La cartella chiesta all'avvio (`reasonance .`, #404) non si sa ancora: il lato Rust risponde dopo che la finestra è nata. Finché non ha risposto
	 * la casa non si disegna: se no si vedrebbe, per un istante, la casa senza cartella con «I tuoi progetti · Apri una cartella» e gli esempi di sempre
	 * (#426, giudizio dell'app B3), proprio ciò che la casa col progetto toglie. Vera solo nell'app vera: fuori da Tauri non c'è niente da chiedere.
	 */
	avvioInCorso = $state(inTauri());
	scegli = (id: string): void => {
		if (id !== this.store.currentId) {
			this.previewStore.setSource(null);
			this.#spentoDallaPersona = false;
		}
		this.store.select(id);
	};
	/** L'ultima chat con messaggi di un progetto (la tessera della home lo riapre lì). */
	ultimaChatDi = (cartella: string): string | undefined =>
		this.store.chats
			.filter((c) => c.projectDir === cartella && c.messages.length > 0)
			.sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
}
