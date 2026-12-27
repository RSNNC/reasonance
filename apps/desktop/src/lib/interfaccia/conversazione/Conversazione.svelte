<!--
	La conversazione di una chat, nella composizione del design system (componenti/composizione.css): la testata, i turni,
	il campo e la linea stanno nelle loro aree della finestra (`.app__corpo`), il risultato accanto lo mette la finestra.
	Una chat vuota è la casa (componenti/casa.css): al posto dei turni il saluto e gli esempi, al posto del risultato i
	tuoi progetti, la linea vuota che dice che cosa diventerà.

	La logica (instradamento del turno, streaming, pausa, Ferma, ripresa, cartella del progetto, voce, segnali, ritorno)
	sta in `chat/turno.svelte.ts` (porting, passo 0): qui resta ciò che si vede, lo scorrimento, i menu, il nome della
	cartella al primo invio e il fuoco.
-->
<script lang="ts">
	import type { ImageAttachment } from '@reasonance/transport-contract';
	import type { DocAttachment } from '../../chat/attachments';
	import { nomeBreve } from '../../chat/nomi';
	import { testoDellAvviso } from '../../chat/quotaInParole';
	import { onMount, tick, untrack } from 'svelte';
	import type { Adapter } from '@reasonance/transport-contract';
	import Conferma from '../../aspetto/Conferma.svelte';
	import { createAdapter } from '../../transport/adapter';
	import type { AttesaSalvata, UiMessage } from '../../chat/types';
	import type { SessioneAi, SessioniAi } from '../../chat/sessioniAi';
	import {
		accountDellaScelta,
		chiaveAi,
		cliDellaScelta,
		type ModelSelection
	} from '../../chat/modelSelection';
	import { inTauri } from '../../transport/cli';
	import { ricetta } from '../../transport/recipes';
	import { nomeConAccount } from '../../transport/ai';
	import { profili } from '../../transport/profili.svelte';
	import { nomeCartella, type Progetto } from '../../shell/progetti';
	import { ui } from '../../lavoro/stato.svelte';
	import { passato } from '../../lavoro/passato.svelte';
	import type { PuntoLinea } from '../../chat/linea';
	import {
		Turno as LogicaTurno,
		type FuocoDopo,
		type RigaRitorno,
		type RitornoFallito
	} from '../../chat/turno.svelte';
	import { mettiProgetto } from '../../file/contesto';
	import { mostraNellaCartella } from '../../file/apri';
	import { durata, ridotto, scendiIn, scorriDi, tieniInFondo } from '../../aspetto/movimento';
	import { annuncia } from '../../annunci.svelte';
	import { arrivoDellaCasa, primaVolta } from '../../aspetto/arrivo';
	import {
		passaggioPrimaDomanda,
		passaggioVersoIlProgetto,
		passaggioVersoLaCasa,
		postiCheRestano,
		tieniFermaLaCasa
	} from '../../aspetto/passaggi';
	import type { EsempiDellaCasa, StatoProgetto } from '../../lavoro/progetto';
	import {
		esceInAltezza,
		postoNellaLista,
		quantoMancaAUscire,
		sale
	} from '../../aspetto/transizioni';
	import * as ripristino from '../../file/ripristino.svelte';
	import { ora as oraDi } from '../../chat/ore';
	import Testata from './Testata.svelte';
	import Turno from './Turno.svelte';
	import CampoDomanda from '../campo/Campo.svelte';
	import Casa from '../casa/Casa.svelte';
	import Tessere from '../casa/Tessere.svelte';
	import Confine from '../risultato/Confine.svelte';
	import PrimoInvio from '../casa/PrimoInvio.svelte';
	import Linea from '../linea/Linea.svelte';
	import { colonne } from '../../aspetto/colonne.svelte';
	import ChiLavora from '../menu/ChiLavora.svelte';
	import DoveLavoriamo from '../menu/DoveLavoriamo.svelte';
	import MenuProgetto from '../menu/MenuProgetto.svelte';
	import { m } from '../../paraglide/messages.js';
	import { SEGNI, SEGNO, dividi, pezzi } from '../Frase.svelte';
	import ConfermaAnnullo from './ConfermaAnnullo.svelte';
	import MessaggioInAttesa from './MessaggioInAttesa.svelte';
	import RigaCambio from './RigaCambio.svelte';

	let {
		adapter = createAdapter(),
		initialMessages,
		sessionId,
		sessioni,
		projectDir,
		modelSel,
		livello,
		chatKey,
		titolo = '',
		initialDraft,
		attesaTornata = 0,
		onAttesaTornataDetta,
		progetti = [],
		statoProgetto = 'cerca',
		documenti = 0,
		avvioInCorso = false,
		esempi = 'generici',
		parti,
		onTogliParte,
		prendiParti,
		rimettiParti,
		anteprima = false,
		onSessione,
		onFirstMessage,
		onModelSel,
		onLivello,
		onEnsureProject,
		onPersist,
		onDraft,
		onAttese,
		onRestituisci,
		onPickFolder,
		onScegliCartella,
		onLocalServer,
		onPaginaScritta,
		onApriProgetto,
		onNuovaChat,
		onCasa,
		onElenco,
		onAnteprima,
		onSito,
		onFile,
		onAttivita
	}: {
		adapter?: Adapter;
		/** La trascrizione iniziale (chat ripresa): la conversazione si rimonta a ogni chat (`{#key}`). */
		initialMessages?: UiMessage[];
		/** La sessione salvata di una chat di prima del #345: la conversazione riprende (`--resume`). */
		sessionId?: string;
		/** Una sessione per ogni AI che ha lavorato nella chat, e fin dove ha visto la chat (#345). */
		sessioni?: SessioniAi;
		projectDir?: string;
		/** Il modello fissato sulla chat; assente = chat nuova, si sceglie dal menu. */
		modelSel?: ModelSelection;
		/** il livello di ragionamento salvato con la chat (#417) */
		livello?: string;
		/** L'id della chat: la chiave del registro della storia. */
		chatKey?: string;
		/** Il titolo della chat: il nome della testata quando la chat non ha una cartella. */
		titolo?: string;
		initialDraft?: string;
		/**
		 * Quanti messaggi che la persona aveva scritto mentre l'AI lavorava e che nessuno ha preso sono tornati nella bozza di questa chat (#396): la chat è stata lasciata, o l'app
		 * chiusa, e la CLI si è fermata. Il testo è già nel campo (`initialDraft`, prima di ciò che c'era); qui si dice, una volta, con la frase di sempre.
		 */
		attesaTornata?: number;
		/** La chat ha detto che sono tornati nel campo. */
		onAttesaTornataDetta?: () => void;
		/** I messaggi in attesa di adesso, per salvarli con la chat finché aspettano (#396). */
		onAttese?: (chatId: string, attese: AttesaSalvata[]) => void;
		/** I messaggi in attesa tornano nel campo: i testi vanno subito nella bozza della chat (#396). */
		onRestituisci?: (chatId: string, tornati: AttesaSalvata[]) => void;
		/** I progetti della persona (Dove lavoriamo, le tessere della casa). */
		progetti?: readonly Progetto[];
		/** Che cosa mostra il risultato del progetto prima della prima domanda (#426): la figurina del telefono lo dice. */
		statoProgetto?: StatoProgetto;
		/** Quanti documenti ha la cartella, se è una cartella di documenti (#436). */
		documenti?: number;
		/** La cartella chiesta all'avvio non si sa ancora: la casa non dice «I tuoi progetti» e non sceglie gli esempi (#426). */
		avvioInCorso?: boolean;
		/** Gli esempi «Per cominciare» della casa: quelli di sempre, quelli sul progetto, o ancora nessuno (#426). */
		esempi?: EsempiDellaCasa;
		/** Le parti della pagina indicate con «Indica una parte», in parole (D4): nel campo, e si tolgono. */
		parti?: readonly string[];
		onTogliParte?: ((i: number) => void) | undefined;
		/** Al momento dell'invio: le parti indicate (i nomi e il contesto per l'AI, le immagini), e il campo si svuota. */
		prendiParti?:
			| (() => {
					nomi: string[];
					contesto: string;
					immagini: ImageAttachment[];
					ricordo?: unknown;
			  } | null)
			| undefined;
		/** La richiesta con cui la chat passava a un'altra AI non è partita (#345): le parti indicate con lei tornano segnate. */
		rimettiParti?: ((ricordi?: readonly unknown[]) => void) | undefined;
		/** C'è un'anteprima pronta da guardare. */
		anteprima?: boolean;
		/** Una sessione di un'AI della chat è partita o ha visto di più (#345): la chat la ricorda per chiave d'AI. */
		onSessione?: (chiave: string, sessione: SessioneAi) => void;
		onFirstMessage?: (text: string) => void;
		onModelSel?: (sel: ModelSelection) => void;
		onLivello?: (livello: string) => void;
		onEnsureProject?: (desiredName: string) => Promise<string | undefined>;
		onPersist?: (messages: UiMessage[]) => void;
		onDraft?: (text: string) => void;
		/** Il dialogo del sistema per legare la chat a una cartella che c'è già (solo nell'app vera). */
		onPickFolder?: () => Promise<string | undefined>;
		/** Lega la chat a un progetto della persona (vuoto = una cartella nuova). */
		onScegliCartella?: (cartella: string) => void;
		onLocalServer?: (url: string) => void;
		/** Il turno ha scritto una pagina (`index.html`) nella cartella: il risultato la mostra se non ne ha una (#426). */
		onPaginaScritta?: (cartella: string) => void;
		/** Una tessera della casa: riapre il progetto. */
		onApriProgetto?: (cartella: string) => void;
		onNuovaChat?: () => void;
		/** «I tuoi progetti»: la casa. */
		onCasa?: () => void;
		/** «Tutte le chat»: Progetti e chat. */
		onElenco?: () => void;
		onAnteprima?: () => void;
		/** Un sito di questo computer toccato in una risposta (`http://localhost:8765/`): si guarda nell'anteprima (#425). */
		onSito?: (indirizzo: string) => void;
		/** Un file da mostrare nella cartella del risultato: il percorso e la riga (#376). */
		onFile?: (percorso: string, riga?: number) => void;
		/** Apre la storia; con la risposta, al suo turno (#381). */
		onAttivita?: (id?: string) => void;
	} = $props();

	// Il turno: la logica della conversazione. Legge le props sempre da qui, così restano vive.
	const turno = untrack(
		() =>
			new LogicaTurno(
				{
					adapter,
					initialMessages,
					sessionId,
					sessioni,
					chatKey,
					// le notifiche del sistema dicono il nome del lavoro come lo conosce la persona (#355)
					nomeDelLavoro: (): string => cartellaNome || titolo,
					// il file della chat nel progetto (#345): il titolo della chat e il nome del progetto come li conosce la persona
					titolo: (): string => titolo,
					progetto: (): string => cartellaNome,
					get projectDir() {
						return projectDir;
					},
					get modelSel() {
						return modelSel;
					},
					get onSessione() {
						return onSessione;
					},
					get onFirstMessage() {
						return onFirstMessage;
					},
					get onModelSel() {
						return onModelSel;
					},
					livello,
					get onLivello() {
						return onLivello;
					},
					get onEnsureProject() {
						return onEnsureProject;
					},
					get onPersist() {
						return onPersist;
					},
					get onPickFolder() {
						return onPickFolder;
					},
					get onScegliCartella() {
						return onScegliCartella;
					},
					get onLocalServer() {
						return onLocalServer;
					},
					get onPaginaScritta() {
						return onPaginaScritta;
					},
					get onNuovaChat() {
						return onNuovaChat;
					},
					// i messaggi in attesa che stanno per partire quando la schermata si smonta restano salvati con la chat (#396)
					get onAttese() {
						return onAttese;
					},
					// i messaggi che tornano nel campo entrano subito nella bozza della loro chat (#396)
					get onRestituisci() {
						return onRestituisci;
					}
				},
				{
					chiediNome,
					turnoParte: (opzioni) => {
						agganciatoAlFondo = true;
						inFondoComunque = true;
						// il turno di «Ferma e manda ora» porta la chat in fondo nel tempo del gesto (`--t-breve`), non con lo scorrimento morbido del browser
						scorriNelGesto = !!opzioni?.passaggio;
					},
					primaDiChiedere: () => {
						chiestoDa = document.activeElement?.closest('#palco') ? 'storia' : 'chat';
					},
					fuocoDopo: (id, quale) => void fuocoDopo(id, quale),
					rimettiLeParti: (ricordi) => rimettiParti?.(ricordi),
					// il messaggio in attesa che parte da solo aspetta che l'esito del turno finito sia arrivato (#396, `--t-uscita` + `--t-entrata`, come nel percorso)
					dopoLEsito: () =>
						new Promise<void>((ok) =>
							setTimeout(ok, ridotto() ? 0 : durata('--t-uscita') + durata('--t-entrata'))
						),
					// «Ferma e manda ora»: il turno nuovo comincia quando il passo fermato e il messaggio hanno sfumato (`--t-rapido`); l'esito sale intanto (#396)
					dopoIlPassaggio: (dal) =>
						new Promise<void>((ok) =>
							setTimeout(
								ok,
								ridotto()
									? 0
									: Math.max(0, durata('--t-rapido') - (dal ? performance.now() - dal : 0))
							)
						),
					// la presa: la riga del messaggio ha finito di sfumare (la fine della transizione, con una rete di sicurezza se non arriva)
					dopoLaRiga: (id) =>
						new Promise<void>((ok) => {
							const riga = document.querySelector<HTMLElement>(
								`[data-attesa="${CSS.escape(id)}"] .attesa__sotto`
							);
							if (ridotto() || !riga) return ok();
							const rete = setTimeout(ok, durata('--t-rapido') + 150);
							riga.addEventListener(
								'transitionend',
								() => {
									clearTimeout(rete);
									ok();
								},
								{ once: true }
							);
						}),
					// la presa: da dove sale il messaggio che l'AI ha letto (la sua cima) e quanto posto teneva la sua riga (la sua altezza e lo spazio che la separa dal passo) (#396)
					postoDelMessaggio: (id) => {
						const riga = document.querySelector<HTMLElement>(`[data-attesa="${CSS.escape(id)}"]`);
						if (!riga) return undefined;
						return { cima: riga.getBoundingClientRect().top, posto: postoNellaLista(riga) };
					}
				}
			)
	);
	turno.collega();
	onMount(() => turno.ascolta());
	// I messaggi in attesa restano della loro chat (#396). Chi li aveva scritti li ritrova nel campo se la chat era stata lasciata o l'app chiusa (la CLI si è fermata: non c'è più
	// niente che li possa prendere), prima di ciò che c'è già, con la frase di sempre; e finché aspettano si salvano con la chat.
	const fraseTornati = untrack(() =>
		attesaTornata <= 0
			? ''
			: attesaTornata === 1
				? m.chat_attesa_tornato_nel_campo()
				: m.chat_attesa_tornati_nel_campo({ n: attesaTornata })
	);
	// Il testo è nel campo da quando il campo è nato (la bozza della chat), e la frase sta sotto finché la persona non scrive o manda: gli arrivano con le sue proprietà, non
	// dalla bozza condivisa (la schermata che sta uscendo, o la casa che arriva, potrebbe prenderla per prima). La chat la dice, e si dà per detta, solo quando la persona la può
	// vedere: aperta con `reasonance <cartella>` la chat di prima nasce mentre la finestra ancora non si disegna, e un attimo dopo la cartella chiesta la sostituisce con una chat
	// nuova: dirla lì la brucerebbe, e quando la persona aprisse la chat di prima il testo sarebbe nel campo senza una parola.
	let tornatiDetti = false;
	$effect(() => {
		if (!fraseTornati || avvioInCorso || tornatiDetti) return;
		tornatiDetti = true;
		untrack(() => {
			turno.annuncia(fraseTornati);
			onAttesaTornataDetta?.();
		});
	});
	$effect(() => {
		// la lista, i messaggi in transito e la chat: quando uno cambia, i messaggi che aspettano si salvano con la chat (la chat lasciata ha già tolto la lista: restano salvati, e
		// tornano nel campo quando la chat si riapre)
		void turno.messaggiInAttesa;
		void turno.inTransito;
		void turno.messages.length;
		untrack(() => turno.salvaLeAttese());
	});
	// la domanda di «Annulla il ritorno» aperta dentro la riga (la conversazione ha i nomi; la leggono la sua riga e quella della storia, #392)
	$effect(() => {
		const t = turno.tornaAperto ? turno.tornaDi : null;
		const id = t?.annulla ? turno.messages[t.idx]?.id : undefined;
		ui.annulloAperto =
			t?.annulla && id
				? {
						id,
						k: t.annulla.k,
						alle: t.annulla.alle,
						piano: t.piano,
						errore: t.errore,
						dopo: t.dopo,
						cartella: cartellaNome,
						ai: turno.ai.nome,
						da: t.da ?? 'chat'
					}
				: null;
	});
	$effect(() => () => {
		ui.annulloAperto = null;
	});

	// ---------- La scena: la casa, la casa col progetto o il lavoro (gli attributi della radice che i fogli leggono) ----------
	const inCasa = $derived(turno.messages.length === 0);
	/**
	 * La casa col progetto (#426): la chat è ancora vuota ma ha già la sua cartella (avvio da `reasonance .`, «Apri una cartella» nella
	 * casa, una chat nuova dentro un progetto). A destra c'è il risultato del progetto, non «I tuoi progetti»; la prima domanda non lo tocca.
	 */
	const primaDomanda = $derived(inCasa && !!turno.cartellaChat);
	/**
	 * Ciò che si disegna. Segue `primaDomanda`, tranne nei tre passaggi, dove aspetta l'uscita di ciò che se ne va: «I tuoi progetti»
	 * che sfumano prima che arrivi il risultato, il risultato che si fa da parte prima che tornino i progetti, la casa che sfuma alla prima
	 * domanda mentre a destra non si muove niente (`aspetto/passaggi.ts`).
	 */
	let primaVista = $state(untrack(() => primaDomanda));
	/**
	 * Gli esempi che la casa mostra. Quelli che la logica dice finché si vede la casa col progetto; nei passaggi non cambiano sotto gli occhi mentre
	 * qualcosa sfuma: quando arriva il progetto (i progetti sfumano via) restano quelli di sempre fino al cambio di scena, e quando il progetto se ne va, o alla
	 * prima domanda (la logica li riporta a quelli di sempre appena c'è un messaggio), restano quelli di prima (#426).
	 */
	let esempiVisti = $state(
		untrack(() => (avvioInCorso ? 'attesa' : primaVista ? esempi : 'generici'))
	);
	$effect(() => {
		if (!inCasa || (primaVista && !primaDomanda)) return;
		esempiVisti = avvioInCorso ? 'attesa' : primaVista ? esempi : 'generici';
	});
	/**
	 * La cartella che la linea conosce: quella che si vede, non quella della logica. La frase della linea vuota dice «una miniatura di com'era il lavoro» solo
	 * dove si possono prendere (un progetto con la sua cartella): nei passaggi non cambia sotto gli occhi mentre il resto sfuma (giudizio dell'app N1).
	 */
	let ultimaCartella = $state(untrack(() => turno.cartellaChat));
	$effect(() => {
		if (turno.cartellaChat) ultimaCartella = turno.cartellaChat;
	});
	const cartellaDellaLinea = $derived(
		primaVista
			? (turno.cartellaChat ?? ultimaCartella)
			: inCasa && primaDomanda
				? undefined
				: turno.cartellaChat
	);
	/**
	 * Si disegna la casa (sinistra): la chat vuota, o ancora per il tempo dell'uscita. Alla prima domanda della casa col progetto la chat ha già
	 * il suo turno ma `primaVista` resta vera finché il passaggio non ha finito: la casa sfuma al suo posto, e il turno sale dopo (#426).
	 */
	const casaVista = $derived(inCasa || primaVista);
	let dentro = false;
	let passaggio = 0;
	$effect(() => {
		ui.primaVista = primaVista;
		return () => {
			ui.primaVista = false;
		};
	});
	/** La conversazione si mostra e la finestra non è dietro il cancello: da qui in avanti ogni cambio è un passaggio che si vede. */
	const siVede = () => dentro && !ui.cancello && casaArrivata;
	/** La casa e la frase della linea tenute ferme dal momento dell'invio, finché il passaggio della prima domanda non ha finito (#426). */
	let tenuta: { smetti: () => void } | null = null;
	$effect(() => {
		const voluta = primaDomanda;
		const incasa = inCasa;
		// anche ciò che si vede: finito un passaggio si rimette a confronto con la logica (due gesti di fila non lasciano la scena a metà)
		const vista = primaVista;
		untrack(() => {
			if (voluta === vista) return;
			const questo = ++passaggio;
			const ancora = () => questo === passaggio;
			if (!siVede() || document.hidden) {
				// la finestra ancora non si vede (il cancello, l'arrivo, un'altra scheda): niente da far vedere, la scena è subito quella giusta
				primaVista = voluta;
				return;
			}
			if (voluta) {
				void passaggioVersoIlProgetto(async () => {
					if (!ancora()) return;
					primaVista = true;
					await tick();
				});
			} else if (incasa) {
				void passaggioVersoLaCasa(async () => {
					if (!ancora()) return;
					primaVista = false;
					await tick();
				});
			} else {
				void passaggioPrimaDomanda(async () => {
					if (ancora()) primaVista = false;
					await tick();
				}, tenuta);
			}
		});
	});
	onMount(() => {
		dentro = true;
		return () => {
			passaggio++;
			dentro = false;
		};
	});
	$effect(() => {
		const r = document.documentElement;
		r.dataset.scena = casaVista && !primaVista ? 'casa' : 'lavoro';
		if (casaVista && primaVista) r.dataset.primaDomanda = '';
		else delete r.dataset.primaDomanda;
		return () => {
			delete r.dataset.scena;
			delete r.dataset.primaDomanda;
		};
	});
	/** Il nome tecnico della cartella: si legge solo dove si parla della cartella, a un clic (D10). */
	const cartellaTecnica = $derived(turno.cartellaChat ? nomeCartella(turno.cartellaChat) : '');
	/** Il nome del progetto con gli spazi, come la persona l'ha confermato (A1); le chat di prima, la cartella. */
	const cartellaNome: string = $derived(
		(turno.cartellaChat && progetti?.find((p) => p.cartella === turno.cartellaChat)?.nome) ||
			cartellaTecnica
	);
	const nomeProgetto = $derived(
		inCasa ? m.conversazione_nuova_chat() : cartellaNome || titolo || m.conversazione_chat()
	);
	$effect(() => {
		// il benvenuto ha il suo titolo («Benvenuto · Reasonance», percorso `primo.js`): lo legge il lettore di schermo e lo mostra la
		// barra delle applicazioni; la chat vuota dietro di lui non si chiama «Nuova chat» finché non lo si lascia
		const nome = ui.cancello && ui.primoAvvio ? m.primo_titolo_finestra() : nomeProgetto;
		document.title = `${nome} · Reasonance`;
	});

	// ---------- Il nome della cartella al primo invio ----------
	let nomeAperto = $state(false);
	let nomeValore = $state('');
	let nomeRisolvi: ((n: string | null) => void) | null = null;
	function chiediNome(prompt: string): Promise<string | null> {
		nomeValore = nomeBreve(prompt);
		nomeAperto = true;
		return new Promise((r) => (nomeRisolvi = r));
	}
	function confermaNome(): void {
		const n = nomeValore.trim();
		if (!n) return;
		const r = nomeRisolvi;
		nomeRisolvi = null;
		nomeAperto = false;
		r?.(n);
		fuocoDopoIlNome();
	}
	function annullaNome(): void {
		const r = nomeRisolvi;
		nomeRisolvi = null;
		nomeAperto = false;
		r?.(null);
		fuocoDopoIlNome();
	}
	/**
	 * Chiusa la domanda del nome, il fuoco torna al campo, come nel disegno (`chiudiConferma` e la pagina del progetto nuovo):
	 * la finestra lo renderebbe a «Invia», che mentre l'AI lavora non c'è più, e il fuoco cadeva sul corpo della pagina. Chi
	 * scriveva subito dopo «Crea e comincia» perdeva ciò che scriveva (#443). Si aspetta che la finestra sia chiusa davvero:
	 * finché è aperta il resto della pagina è inerte e il fuoco non ci va; chiudendosi lo rende per un attimo a «Invia», che
	 * poi lascia il posto a «Ferma» (provato sull'app vera). Al tocco no: aprirebbe la tastiera.
	 */
	function fuocoDopoIlNome(): void {
		if (matchMedia('(pointer: coarse)').matches) return;
		let giri = 0;
		const prova = () => {
			if (document.getElementById('nome-cartella')?.closest('dialog[open]')) {
				if (++giri < 60) setTimeout(prova, 16);
				return;
			}
			campoEl?.fuoco();
		};
		void tick().then(prova);
	}

	// ---------- Lo scorrimento: chi è in fondo ci resta ----------
	let lista = $state<HTMLElement>();
	const SOGLIA_FONDO = 48;
	let agganciatoAlFondo = $state(true);
	function distanzaDalFondo(el: HTMLElement): number {
		return el.scrollHeight - el.scrollTop - el.clientHeight;
	}
	// Dove l'app ha messo la chat l'ultima volta che è tornata in fondo: l'evento di quello scorrimento arriva un
	// fotogramma dopo; chi legge è salito solo se la chat sta più su di dove l'avevamo messa.
	let messaNoi = Infinity;
	// uno scorrimento morbido che abbiamo chiesto noi (il turno nuovo, giudizio b1): gli eventi che fa per strada non sono di chi legge
	let scorrimentoNostroFinoA = 0;
	function scorre() {
		if (!lista) return;
		if (performance.now() < scorrimentoNostroFinoA) return;
		if (distanzaDalFondo(lista) <= SOGLIA_FONDO) {
			agganciatoAlFondo = true;
			return;
		}
		if (agganciatoAlFondo && lista.scrollTop >= messaNoi - 1) return; // l'eco del nostro scorrimento
		agganciatoAlFondo = false;
		messaNoi = Infinity;
	}
	// al massimo una volta per fotogramma: leggere l'altezza a ogni evento rifà l'impaginazione di tutta la chat
	let inFondoInAttesa = false;
	// chi invia torna in coda (#276) anche se arriva un evento di scorrimento rimasto indietro
	let inFondoComunque = false;
	let scorriNelGesto = false;
	function tornaInFondo() {
		if (!lista || !(agganciatoAlFondo || inFondoComunque) || inFondoInAttesa) return;
		inFondoInAttesa = true;
		requestAnimationFrame(() => {
			inFondoInAttesa = false;
			if (!lista || !(agganciatoAlFondo || inFondoComunque)) return;
			// la riga di un'altra AI porta giù la lista da sé, con il tempo e la curva della riga (#345): qui non si salta
			if (performance.now() < passaggioScendeFinoA) return;
			// il turno nuovo porta la conversazione in fondo scorrendo, come il percorso (`scrollTo` smooth): prima saltava (b1)
			const morbido =
				inFondoComunque &&
				!ridotto() &&
				lista.scrollHeight - lista.clientHeight > lista.scrollTop + 1;
			if (morbido && scorriNelGesto) {
				scorrimentoNostroFinoA = performance.now() + 900;
				scendiIn(lista, durata('--t-breve'));
			} else if (morbido) {
				scorrimentoNostroFinoA = performance.now() + 900;
				lista.scrollTo({ top: lista.scrollHeight, behavior: 'smooth' });
			} else lista.scrollTop = lista.scrollHeight;
			scorriNelGesto = false;
			// anche quando era già in fondo: se poi il browser sposta la chat in giù da sé (l'ancoraggio dello scorrimento,
			// quando una riga sopra cresce) non è chi legge che sale (porting, passo 5: a 800×600 la fine del turno restava
			// sotto il campo). Mai 0: con la chat ancora corta il fondo è 0, e chi sale in cima sembrerebbe l'eco (#276)
			messaNoi = morbido
				? lista.scrollHeight - lista.clientHeight
				: lista.scrollTop > 0
					? lista.scrollTop
					: Infinity;
			if (inFondoComunque) {
				inFondoComunque = false;
				agganciatoAlFondo = true;
			}
		});
	}
	/**
	 * Dove scorre tutta la finestra (il testo dal 150% in su, il testo grande del sistema, la forma bassa: primo.css) la
	 * chat non scorre da sé: si porta la finestra sull'ultima richiesta, la sua domanda in cima (come il percorso, P7). La
	 * casa no: lì si comincia dal saluto.
	 */
	function suLUltimaRichiesta(): void {
		if (!lista || inCasa || getComputedStyle(lista).overflowY !== 'visible') return;
		const corpo = lista.closest<HTMLElement>('.app__corpo');
		const ultimo = lista.lastElementChild;
		if (!corpo || !ultimo) return;
		const mezzaRiga = parseFloat(getComputedStyle(document.documentElement).fontSize) / 2;
		corpo.scrollTop +=
			ultimo.getBoundingClientRect().top - corpo.getBoundingClientRect().top - mezzaRiga;
		sopraIlCampo(corpo);
	}
	/**
	 * Il campo resta attaccato in fondo mentre la finestra scorre: ciò che lo precede (la linea, con le sue ore) non deve restare
	 * sotto di lui. Con il testo al 200% la domanda in cima lasciava le ore della linea tagliate a metà dal campo (giudizio di
	 * «Guarda com'era», importante 4): si scorre quanto basta perché la linea finisca sopra il campo.
	 */
	function sopraIlCampo(corpo: HTMLElement, animato = false): void {
		const linea = corpo.querySelector<HTMLElement>('section.linea');
		const campo = corpo.querySelector<HTMLElement>('.conversazione__campo');
		if (!linea || !campo || !linea.offsetParent) return;
		const sotto = linea.getBoundingClientRect().bottom - campo.getBoundingClientRect().top;
		if (sotto <= 0) return;
		// non oltre ciò che serve a leggere la richiesta: nelle finestre basse (800×600 al 200%) la linea e la richiesta non ci
		// stanno insieme sopra il campo, e vince la richiesta (almeno la sua ultima riga resta in vista)
		const domanda = lista?.lastElementChild?.querySelector<HTMLElement>('.turno__domanda');
		const riga = (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) * 1.5;
		const concesso = domanda
			? Math.max(
					0,
					domanda.getBoundingClientRect().bottom - corpo.getBoundingClientRect().top - riga
				)
			: sotto;
		// a turno finito la finestra scende col tempo e la curva di ciò che è arrivato (n2 di #398): saltare di centinaia di pixel in un fotogramma non si capisce
		if (animato) scorriDi(corpo, Math.min(sotto, concesso));
		else corpo.scrollTop += Math.min(sotto, concesso);
	}
	$effect(() => {
		if (turno.version >= 0) tornaInFondo();
	});
	// un messaggio scritto mentre l'AI lavora nasce sotto il passo e sale in `--t-medio` (#396): chi guarda in fondo ci resta, e dove la chat non scorre da sé (il testo al 200%
	// sul telefono: scorre tutta la colonna) scende la colonna, perché il messaggio e i suoi comandi stiano sopra il campo e non dietro di lui
	let attesePrima = 0;
	$effect(() => {
		const n = turno.messaggiInAttesa.length;
		untrack(() => {
			if (n > attesePrima && lista) {
				const colonna = getComputedStyle(lista).overflowY === 'visible';
				const scorre = colonna ? lista.closest<HTMLElement>('.app__corpo') : lista;
				if (scorre && (colonna || agganciatoAlFondo)) tieniInFondo(scorre, durata('--t-medio'));
			}
			attesePrima = n;
		});
	});
	// finito il turno la risposta è cresciuta, e con la finestra che scorre da sola la linea può essere finita sotto il campo
	let eraInCorso = false;
	$effect(() => {
		const s = turno.streaming;
		// «Ferma» (o «Pausa») era sotto il dito e col turno finito sparisce: il fuoco va nel campo, come nel percorso, invece di
		// cadere sul corpo della pagina (giudizio b15)
		if (eraInCorso && !s && document.activeElement?.closest('.passo')) campoEl?.fuoco();
		if (eraInCorso && !s)
			void tick().then(() =>
				requestAnimationFrame(() => {
					if (!lista || inCasa || getComputedStyle(lista).overflowY !== 'visible') return;
					const corpo = lista.closest<HTMLElement>('.app__corpo');
					if (corpo) sopraIlCampo(corpo, true);
				})
			);
		eraInCorso = s;
	});
	// all'apertura della chat e a ogni richiesta nuova; non mentre la risposta cresce (chi legge più su resta dov'è)
	$effect(() => {
		if (turni.length >= 0)
			void tick().then(() => requestAnimationFrame(() => untrack(suLUltimaRichiesta)));
	});
	onMount(() => void document.fonts?.ready.then(suLUltimaRichiesta));
	// quanto è alto il campo, che con la finestra che scorre resta attaccato in fondo: lo scorrimento che porta in vista
	// una riga (l'errore, «Torna qui») ne tiene conto e non la lascia sotto il campo (primo.css, `--ingombro-campo`)
	onMount(() => {
		const campo = document.querySelector<HTMLElement>('.conversazione__campo');
		const corpo = campo?.closest<HTMLElement>('.app__corpo');
		if (!campo || !corpo) return;
		const misura = () => corpo.style.setProperty('--ingombro-campo', `${campo.offsetHeight}px`);
		const os = new ResizeObserver(misura);
		os.observe(campo);
		misura();
		return () => {
			os.disconnect();
			corpo.style.removeProperty('--ingombro-campo');
		};
	});
	// l'altezza cambia anche senza eventi: i caratteri che finiscono di caricarsi, la finestra che cambia misura
	onMount(() => {
		void document.fonts?.ready.then(tornaInFondo);
		const os = new ResizeObserver(() => tornaInFondo());
		if (!lista) return;
		os.observe(lista);
		// e i turni: un turno cresce anche dopo l'ultima parola (l'esito, i file, il risultato che si apre accanto e stringe
		// la colonna), senza che cambi niente del turno
		for (const li of lista.children) os.observe(li);
		const nuovi = new MutationObserver((ms) => {
			for (const m of ms) for (const n of m.addedNodes) if (n instanceof Element) os.observe(n);
		});
		nuovi.observe(lista, { childList: true });
		return () => {
			os.disconnect();
			nuovi.disconnect();
		};
	});

	// ---------- La carta della chiave (#398): la lista la segue in un verso solo ----------
	// La carta si porta in vista da sé (`aspetto/chiave.ts`, `portaInVista`) e lo dice; mentre sale la lista non torna in fondo per conto suo (saltava e risaliva), e quando si
	// chiude resta in fondo scendendo con lei.
	onMount(() => {
		if (!lista) return;
		const arrivata = (e: Event) => {
			const { ms } = (e as CustomEvent<{ seguiIlFondo: boolean; ms: number }>).detail;
			passaggioScendeFinoA = performance.now() + ms + 150;
			scorrimentoNostroFinoA = passaggioScendeFinoA;
		};
		const inChiusura = () => tienilaInFondo(durata('--t-uscita'));
		lista.addEventListener('chiave-arrivata', arrivata);
		lista.addEventListener('chiave-in-chiusura', inChiusura);
		return () => {
			lista?.removeEventListener('chiave-arrivata', arrivata);
			lista?.removeEventListener('chiave-in-chiusura', inChiusura);
		};
	});

	// ---------- La domanda dell'AI (#356): il fuoco va nel campo, dove si risponde ----------
	let campoEl: { fuoco: () => void } | undefined = $state();

	// ---------- L'arrivo della Casa e il fuoco nel campo (revisione estetica, giudizi a P1 e P12) ----------
	// Aprendo l'app su una chat vuota la finestra arriva come nel percorso (`arrivo()`): la barra, la testata, il saluto, i
	// progetti, il campo e la linea uno dopo l'altro; e il fuoco è nel campo, dove si scrive (dove il campo aprirebbe la tastiera
	// dello schermo, il puntatore grosso, no: lì il fuoco resta alla pagina). Dietro il benvenuto aspetta che il benvenuto se ne vada.
	let casaArrivata = false;
	$effect(() => {
		if (ui.cancello || avvioInCorso || !inCasa || casaArrivata) return;
		casaArrivata = true;
		untrack(() => {
			if (primaVolta('casa'))
				arrivoDellaCasa(document.getElementById('app') ?? document, { conProgetto: primaVista });
			if (!matchMedia('(pointer: coarse)').matches && !document.querySelector('dialog[open]'))
				void tick().then(() => {
					const a = document.activeElement;
					if (!a || a === document.body) campoEl?.fuoco();
				});
		});
	});
	// all'apertura della casa col progetto lo si dice a chi non vede la pagina a destra: dove sta, e che c'è se il progetto la ha (parole.md, 5)
	$effect(() => {
		if (ui.cancello || !primaVista) return;
		// una cartella di documenti dice dov'è la cartella, non una pagina che forse c'è (#436, parole definitive); finché non si sa si dice di sempre
		const t = setTimeout(
			() =>
				annuncia(
					statoProgetto === 'documenti'
						? m.casa_progetto_annuncio_documenti()
						: m.casa_progetto_annuncio()
				),
			durata('--t-lungo')
		);
		return () => clearTimeout(t);
	});
	let eraInSospeso = false;
	let hoVistoLavorare = false;
	$effect(() => {
		if (turno.streaming) hoVistoLavorare = true;
	});
	$effect(() => {
		const aspetta = !!turno.domandaInSospeso;
		untrack(() => {
			const prima = eraInSospeso;
			eraInSospeso = aspetta;
			// solo quando la domanda arriva mentre si guarda (non riaprendo una chat), e solo se il fuoco è andato perso
			// (il pulsante «Ferma» è sparito col turno) o è già nel campo: il fuoco di chi sta altrove non si ruba
			if (!aspetta || prima || !hoVistoLavorare) return;
			void tick().then(() => {
				const a = document.activeElement;
				if (!a || a === document.body || !a.isConnected || a.closest('#campo')) campoEl?.fuoco();
			});
		});
	});

	// ---------- Il fuoco dopo un ritorno ----------
	/** Da dove si è chiesto: la chat o la storia. Dopo, il fuoco va al comando che prende il posto. */
	let chiestoDa: 'chat' | 'storia' = 'chat';
	async function fuocoDopo(id: string, quale: FuocoDopo): Promise<void> {
		await tick();
		for (let i = 0; i < 40 && document.querySelector('dialog[open]'); i++)
			await new Promise((ok) => setTimeout(ok, 25));
		await tick();
		const a = document.activeElement;
		if (a && a !== document.body && a.isConnected) return;
		// dalla chat: il comando nuovo sta nella riga del ritorno (percorso: «Annulla il ritorno» col fuoco, «Riprova» col fuoco);
		// annullato il ritorno, la riga non ha più comandi e il fuoco va al campo, dove si continua
		if (chiestoDa === 'chat') {
			if (quale === 'torna-prima') return void campoEl?.fuoco();
			const riga = [
				...document.querySelectorAll<HTMLElement>(
					quale === 'riprova-il-ritorno'
						? '[data-ritorno-fallito]'
						: `[data-ritorno-di="${CSS.escape(id)}"]`
				)
			].at(-1);
			riga?.querySelector<HTMLButtonElement>('button')?.focus();
			return;
		}
		const dove = document.querySelector('#palco .storia');
		// il comando si cerca per il nome che ha dove si trova: nella storia, che dice «richiesta» e non «risposta»
		const nome =
			quale === 'annulla-il-ritorno'
				? m.risultato_storia_annulla_ritorno()
				: m.risultato_storia_torna();
		const comandi = [...(dove?.querySelectorAll<HTMLButtonElement>('button') ?? [])].filter(
			(b) =>
				(b.textContent?.trim() === nome || b.getAttribute('aria-label') === nome) &&
				b.closest(`[data-turno="${CSS.escape(id)}"], [data-ritorno-di="${CSS.escape(id)}"]`)
		);
		comandi.at(-1)?.focus();
	}

	// i file nominati nelle risposte (#376): il testo e l'esito li aprono nella cartella del risultato
	mettiProgetto({
		get base() {
			return inTauri() ? turno.cartellaChat : undefined;
		},
		nelCodice: (rel, riga) => {
			const b = turno.cartellaChat?.replace(/[\\/]+$/, '');
			onFile?.(b ? `${b}/${rel}` : rel, riga);
		},
		nelSito: (indirizzo) => onSito?.(indirizzo)
	});
	const conCartella = $derived(progetti.filter((p) => p.cartella));

	// ---------- I turni: una domanda e la sua risposta ----------
	interface UnTurno {
		domanda?: UiMessage;
		risposta?: UiMessage;
		/** La posizione della domanda (o della risposta, se manca) fra i messaggi. */
		i: number;
		/** La posizione della risposta. */
		j?: number;
	}
	const turni = $derived.by(() => {
		const out: UnTurno[] = [];
		turno.messages.forEach((m, i) => {
			if (m.role === 'user') out.push({ domanda: m, i });
			else {
				const t = out.at(-1);
				if (t && !t.risposta) {
					t.risposta = m;
					t.j = i;
				} else out.push({ risposta: m, i, j: i });
			}
		});
		return out;
	});

	/** I turni che c'erano quando la chat si è aperta: non rifanno l'arrivo. Quelli nati dopo (una domanda mandata) salgono e sfumano (b1). */
	const turniDiPrima = new Set(untrack(() => turni.map((t) => t.domanda?.id ?? t.risposta?.id)));
	/**
	 * Ciò che sta nella conversazione, nell'ordine del tempo: i turni, le righe dei ritorni (percorso, `.evento-riga`: una riga in
	 * fondo, con l'ora) e quelle dei ritorni non riusciti. Una riga sta dopo l'ultimo turno cominciato prima di lei.
	 */
	type Elemento =
		| { tipo: 'turno'; t: UnTurno; k: number }
		| { tipo: 'ritorno'; r: RigaRitorno }
		| { tipo: 'fallito'; f: RitornoFallito };
	const elementi = $derived.by((): Elemento[] => {
		const quando = (t: UnTurno) => t.domanda?.at ?? t.risposta?.at ?? 0;
		const righe: { at: number; e: Elemento }[] = [
			...turno.righeDiRitorno().map((r) => ({ at: r.at, e: { tipo: 'ritorno', r } as Elemento })),
			...turno.ritorniFalliti.map((f) => ({ at: f.at, e: { tipo: 'fallito', f } as Elemento }))
		];
		const out: Elemento[] = [];
		turni.forEach((t, k) => {
			out.push({ tipo: 'turno', t, k });
			const prossimo = turni[k + 1];
			for (const r of righe.filter(
				(x) => x.at >= quando(t) && (!prossimo || x.at < quando(prossimo))
			))
				out.push(r.e);
		});
		// le righe cadute prima del primo turno (chat senza ora) non ci sono: il ritorno viene sempre dopo una risposta
		return out;
	});
	/**
	 * La risposta che porta «Guarda la pagina» al telefono: l'ultima. Se l'ultima è una domanda che aspetta la risposta (sta da sola:
	 * né «Guarda la pagina» né copia né rifai, b21), il comando resta sull'ultimo turno finito sopra, come nel percorso (b N4).
	 */
	const rispostaConGuarda = $derived(
		turno.domandaInSospeso
			? turno.messages.filter((m) => m.role === 'assistant').at(-2)?.id
			: turno.ultimaRisposta
	);
	/** La prima risposta della chat partita senza il punto di ripristino: è lei che dice che la cartella è troppo grande (D15). */
	const primaSenzaPunto = $derived(turno.messages.find((m) => m.senzaPunto)?.id);

	// ---------- I menu della testata ----------
	let menuProgetto = $state(false);
	/** I numeri dello spazio nell'avviso della chat quasi piena, a richiesta. */
	let numeriAperti = $state(false);
	let menuCartella = $state(false);
	let menuAi = $state(false);
	let ancoraProgetto = $state<HTMLElement>();
	let ancoraCartella = $state<HTMLElement>();
	let ancoraAi = $state<HTMLElement>();
	/** Lo spazio della chat nel menu dell'AI: la frase, e i numeri per chi li vuole (a un clic, D10). */
	const spazio = $derived(
		turno.contesto ? [turno.contesto.frase, turno.contesto.numeri].filter(Boolean).join(' ') : ''
	);

	// ---------- Un'altra AI nella stessa chat (#345) ----------
	/** «Continua con un'altra AI»: il comando da cui si è aperto il menu; Esc ci riporta il fuoco (giudizio, 5), e il cambio lo dà al comando che serve. */
	let continuaDa = $state<HTMLElement | null>(null);
	let escDaContinua = false;
	/** Il passaggio è stato scelto dal menu aperto da «Continua…»: a cambio fatto il fuoco va al comando che ora serve («Riprova la stessa domanda»). */
	let fuocoAlRiprova = false;
	function continuaConUnAltraAi(da: HTMLElement): void {
		continuaDa = da;
		menuAi = true;
	}
	$effect(() => {
		if (!menuAi) {
			const da = untrack(() => continuaDa);
			const esc = escDaContinua;
			escDaContinua = false;
			if (da) {
				continuaDa = null;
				if (esc)
					setTimeout(() => {
						if (da.isConnected) da.focus({ preventScroll: true });
					}, 0);
			}
			return;
		}
		if (!untrack(() => continuaDa)) return;
		const k = (e: KeyboardEvent) => {
			if (e.key === 'Escape') escDaContinua = true;
		};
		addEventListener('keydown', k, true);
		return () => removeEventListener('keydown', k, true);
	});
	/** La scelta dal menu: se il menu era aperto da «Continua…», lo si ricorda per il fuoco di dopo. */
	function scegliDalMenu(id: string): void {
		fuocoAlRiprova = !!continuaDa;
		turno.scegliModello(id);
	}
	/** «Preparo la chat per Codex…» si vede solo se dura più di un attimo (`--t-attimo`): di solito la scelta e il file sono locali e non c'è tempo. */
	let preparaVisibile = $state(false);
	$effect(() => {
		const p = turno.passaggio;
		if (!p || p.stato !== 'prepara') {
			preparaVisibile = false;
			return;
		}
		const t = setTimeout(() => (preparaVisibile = true), durata('--t-attimo'));
		return () => clearTimeout(t);
	});
	/** La riga del passaggio in fondo alla chat, finché la domanda che la porta non c'è: nasce da una scelta, e sale come la gemella. */
	const rigaInFondo = $derived.by(() => {
		const r = turno.rigaDelPassaggio;
		// «Riprova»: la riga c'è già, e «Preparo…» si vede subito dentro di lei (sfuma al posto della scheda d'errore, non sparisce per tornare dopo un attimo)
		return r && (r.passaggio.stato !== 'prepara' || preparaVisibile || r.passaggio.riprova)
			? r
			: null;
	});
	/**
	 * La lista resta in fondo mentre la riga nasce o se ne va (la riga cresce e si chiude in `--t-medio` e `--t-uscita`, con la loro curva): ciò che sta sopra scende e
	 * sale piano insieme a lei, non salta di colpo (una chat corta) e non va su per un fotogramma per riscendere. Se la persona sta rileggendo più su non si tocca.
	 */
	let passaggioScendeFinoA = 0;
	let rigaVista = false;
	function tienilaInFondo(ms: number): void {
		if (!lista || !agganciatoAlFondo) return;
		passaggioScendeFinoA = performance.now() + ms + 100;
		tieniInFondo(lista, ms + 60);
	}
	$effect(() => {
		const c = !!rigaInFondo;
		untrack(() => {
			const era = rigaVista;
			rigaVista = c;
			if (c && !era) void tick().then(() => tienilaInFondo(durata('--t-medio')));
			// la riga se ne va: il passaggio è stato annullato (si è tornati all'AI di prima senza mandare niente) o la domanda l'ha portata con sé
			else if (!c && era) tienilaInFondo(durata('--t-uscita'));
		});
	});
	// la carta «Resta poco» se ne va a cambio fatto: la lista non sale per un fotogramma per riscendere
	let cartaVista = false;
	$effect(() => {
		const c = !!turno.avvisoQuotaAttivo && !turno.streaming;
		untrack(() => {
			const era = cartaVista;
			cartaVista = c;
			if (!c && era) tienilaInFondo(durata('--t-uscita'));
		});
	});
	/** Il passaggio non riuscito cresce dopo che la lista è scesa: la riga resta tutta in vista sopra il campo. */
	$effect(() => {
		if (turno.passaggio?.stato !== 'non-riuscito' || !lista) return;
		void tick().then(() => {
			if (!lista) return;
			tienilaInFondo(durata('--t-medio'));
			lista
				.querySelector<HTMLElement>('[data-cambio-ai][data-stato="non-riuscito"]')
				?.scrollIntoView({ block: 'nearest' });
		});
	});
	/**
	 * Dopo un passaggio non riuscito il fuoco va a «Riprova» (giudizio dell'app, 10): il menu che si chiude lo riporta al nome dell'AI nella testata, e lo si prende dopo
	 * che il menu è uscito. Solo se il fuoco era lì, nel menu o sul corpo della pagina: chi sta scrivendo (la richiesta è tornata nel campo) non lo perde.
	 */
	$effect(() => {
		if (turno.passaggio?.stato !== 'non-riuscito') return;
		const t = setTimeout(() => {
			const a = document.activeElement;
			if (a && a !== document.body && !a.closest('.testata__scelta, #menu-ai')) return;
			lista
				?.querySelector<HTMLElement>(
					'[data-cambio-ai][data-stato="non-riuscito"] [data-riprova-cambio]'
				)
				?.focus({ preventScroll: true });
		}, quantoMancaAUscire() + 80);
		return () => clearTimeout(t);
	});
	/** A cambio fatto da «Continua con un'altra AI» il fuoco va al comando che ora serve: «Riprova la stessa domanda» nella scheda del limite. */
	$effect(() => {
		if (turno.passaggio?.stato !== 'fatto' || !fuocoAlRiprova) return;
		fuocoAlRiprova = false;
		setTimeout(() => {
			const comando = lista?.querySelector<HTMLElement>('.errore-scheda [data-riprova-primario]');
			comando?.focus({ preventScroll: true });
			comando?.scrollIntoView({ block: 'nearest' });
		}, 120);
	});
	/** «Apri la chat salvata»: il file si riscrive con tutto fino a questo momento e si apre dove si aprono i file del progetto. */
	async function apriLaChatSalvata(): Promise<void> {
		const percorso = await turno.aggiornaIlFile();
		if (percorso) onFile?.(percorso);
	}
	/** «Riprova» sulla riga del passaggio non riuscito: il fuoco va al campo, dove si continua (al tocco no: non apre la tastiera). */
	function riprovaIlPassaggio(): void {
		turno.riprovaIlPassaggio();
		if (!matchMedia('(pointer: coarse)').matches) campoEl?.fuoco();
	}

	// ---------- «Guarda com'era» (#387) ----------
	/** Il punto della linea, guardato: il risultato torna a com'era in quel momento (la linea sa disegnare solo il suo). */
	function guardaPunto(p: PuntoLinea): void {
		const cartella = turno.cartellaChat;
		if (!p.punto || !cartella) return;
		void passato.guarda({ id: p.id, punto: p.punto, cartella, at: p.at });
		// al telefono il risultato è un foglio a tutto schermo: il punto lo apre, «Torna alla chat» riporta ad adesso
		if (ui.stretta) onAnteprima?.();
	}
	// una richiesta nuova, o il cambio di chat: non si guarda più com'era (i file stanno per cambiare, o sono di un'altra chat)
	$effect(() => {
		if (turno.streaming) untrack(() => passato.torna({ silenzio: true }));
	});
	$effect(() => () => passato.torna({ silenzio: true }));
	// il turno guardato è segnato nella conversazione con il filetto del ritorno (turno.css, `[data-guardato]`) e portato in vista
	$effect(() => {
		const id = passato.guardato?.id;
		const l = lista;
		if (!l) return;
		for (const li of l.querySelectorAll<HTMLElement>('li.turno[data-guardato]'))
			li.removeAttribute('data-guardato');
		if (!id) return;
		const li = l.querySelector<HTMLElement>(`li.turno[data-turno="${CSS.escape(id)}"]`);
		li?.setAttribute('data-guardato', '');
		li?.scrollIntoView({ block: 'nearest', behavior: ridotto() ? 'auto' : 'smooth' });
	});

	/** Un punto della linea porta al suo turno: in vista e segnato per un momento. */
	async function alPunto(id: string): Promise<void> {
		const li = lista?.querySelector<HTMLElement>(`[data-turno="${CSS.escape(id)}"]`);
		if (!li) return;
		li.scrollIntoView({ block: 'nearest' });
		li.setAttribute('data-evidenza', '');
		setTimeout(() => li.removeAttribute('data-evidenza'), 1600);
	}

	/** Il turno e il suo punto si indicano a vicenda: il turno sotto il puntatore alza il suo punto, e viceversa. */
	let turnoSotto = $state<string | null>(null);
	function sopraIlTurno(e: Event): void {
		const li = (e.target as HTMLElement).closest<HTMLElement>('li.turno[data-turno]');
		turnoSotto = li?.dataset.turno ?? null;
	}
	function evidenziaTurno(id: string | null): void {
		for (const li of lista?.querySelectorAll<HTMLElement>('li.turno[data-evidenza]') ?? [])
			li.removeAttribute('data-evidenza');
		if (id)
			lista
				?.querySelector<HTMLElement>(`li.turno[data-turno="${CSS.escape(id)}"]`)
				?.setAttribute('data-evidenza', '');
	}
	/** La conferma del ritorno sta nella scheda del punto della linea (P5); l'annullamento, o una risposta senza la sua
	 *  domanda (non ha un punto), nella conferma al centro. */
	const confermaNellaLinea = $derived(
		!!turno.tornaAperto &&
			!!turno.tornaDi &&
			!turno.tornaDi.annulla &&
			turno.messages.slice(0, turno.tornaDi.idx).some((m) => m.role === 'user')
	);

	/** L'invio dal campo: con le parti della pagina indicate, se ce ne sono (D4). */
	function invia(
		testo: string,
		immagini: ImageAttachment[],
		documenti: DocAttachment[],
		opts?: { dettato?: boolean }
	): void {
		// la prima domanda della casa col progetto: la casa esce da dove si trova, non da dove la porta il campo che si svuota (#426)
		if (primaVista) {
			tenuta?.smetti();
			tenuta = tieniFermaLaCasa(postiCheRestano());
		}
		const p = prendiParti?.() ?? null;
		// la foto di una parte va all'AI e basta: nel turno la parte è il suo nome in parole, non un riquadro con una foto
		// quasi trasparente (revisione estetica, c P2)
		void turno.invia(testo, immagini, documenti, {
			...opts,
			...(p
				? {
						parti: {
							nomi: p.nomi,
							contesto: p.contesto,
							immagini: p.immagini,
							// ciò che serve a rimetterle segnate se il messaggio torna nel campo (#396)
							ricordo: p.ricordo
						}
					}
				: {})
		});
	}

	/**
	 * Dove sta un messaggio in attesa: dentro il turno in corso (Claude Code lo legge a fine passo) o in un turno suo dopo quello in corso (le CLI di un messaggio per
	 * volta). Lo decide ciò che la CLI farà (`modoMentreLavora`), non chi lo tiene adesso: un messaggio scritto prima che Claude dica che cosa sa fare (`system/init`,
	 * un attimo dopo la partenza) sta già dentro il turno, e quando la CLI lo prende non cambia posto.
	 */
	const dentroIlTurno = (a: { chi: 'cli' | 'chat'; dopoFerma?: true }) =>
		a.chi === 'cli' || (turno.modoMentreLavora === 'next-step' && !a.dopoFerma);

	// «Ritira» e «Ferma e manda ora» (#396): il comando premuto si spegne o se ne va, e il fuoco non cade sulla pagina: va nel campo, dove si continua a scrivere
	function ritiraDalCampo(id: string): void {
		campoEl?.fuoco();
		turno.ritira(id);
	}
	/** Il turno che «Ferma e manda ora» ha fermato: la carta dei suoi comandi non passa sopra il turno nuovo finché il puntatore non esce (o passa `--t-avviso`). */
	let appenaFermatoId = $state<string | undefined>();
	function mandaOraDalCampo(id: string): void {
		campoEl?.fuoco();
		const di = turno.messaggiInAttesa.find((a) => a.id === id)?.turno;
		appenaFermatoId = di;
		setTimeout(() => (appenaFermatoId = undefined), durata('--t-avviso'));
		void turno.mandaOra(id);
	}

	/** Il nome della testata, per chi apre «Progetti e chat» e ci torna. */
	export function fuocoAlProgetto(): void {
		ancoraProgetto?.focus({ preventScroll: true });
	}
	/** Il punto della linea che si guardava (o un altro), senza aprirne la scheda. */
	export function fuocoAlPunto(id: string): void {
		lineaDelLavoro?.fuocoAlPunto(id);
	}
	let lineaDelLavoro = $state<ReturnType<typeof Linea>>();
</script>

<Testata
	progetto={nomeProgetto}
	cartella={cartellaNome}
	ai={nomeConAccount(turno.ai)}
	livello={turno.livello !== 'default' &&
	(turno.livelliMostrati as readonly string[]).includes(turno.livello)
		? turno.livello
		: ''}
	{menuProgetto}
	{menuCartella}
	{menuAi}
	anteprima={!inCasa || primaVista}
	soloCartella={statoProgetto === 'documenti'}
	nascosto={colonne.nascostoVisto}
	novita={ui.novitaRisultato}
	bind:ancoraProgetto
	bind:ancoraCartella
	bind:ancoraAi
	onProgetto={() => (menuProgetto = !menuProgetto)}
	onCartella={() => (menuCartella = !menuCartella)}
	onAi={() => (menuAi = !menuAi)}
	{onAnteprima}
/>

{#if casaVista}
	<Casa
		ai={turno.ai.nome}
		esempi={esempiVisti}
		progetto={primaVista
			? { nome: cartellaNome, cartella: turno.cartellaChat ?? '', stato: statoProgetto, documenti }
			: undefined}
		onApriPagina={onAnteprima}
	/>
{/if}
<ol
	class="conversazione__turni"
	id="turni"
	bind:this={lista}
	onscroll={scorre}
	onmouseover={sopraIlTurno}
	onfocusin={sopraIlTurno}
	onmouseleave={() => (turnoSotto = null)}
	aria-label={m.conversazione_titolo()}
	aria-busy={turno.streaming}
	tabindex="-1"
>
	{#each elementi as el (el.tipo === 'turno' ? (el.t.domanda?.id ?? el.t.risposta?.id) : el.tipo === 'ritorno' ? el.r.chiave : `fallito-${el.f.id}`)}
		{#if el.tipo === 'turno'}
			{@const t = el.t}
			{@const ultimoTurno = el.k === turni.length - 1}
			{@const cambio = t.domanda ? turno.cambioDiModello(t.i) : null}
			{@const aiTurno = turno.aiDelTurno(t.domanda, t.risposta)}
			{@const selTurno = turno.sceltaDelTurno(t.domanda, t.risposta)}
			{#if cambio?.ai}
				<!-- un'altra AI o un altro account (#345): la riga a due livelli, che la domanda ha salvato -->
				<RigaCambio riga={cambio.ai} onApri={() => void apriLaChatSalvata()} />
			{:else if cambio}
				<li class="evento-riga evento-riga--modello">
					{#if cambio.livello}<span
							>{#each pezzi(m.chat_turno_da_qui_risponde_livello( { chi: SEGNI[0], livello: SEGNI[1] } )) as p, k (k)}{#if p.segno === 0}<b
										>{cambio.chi}</b
									>{:else if p.segno === 1}{cambio.livello}{:else}{p.testo}{/if}{/each}</span
						>{:else}<span>{cambio.frase} <b>{cambio.chi}</b></span>{/if}{@render oraNellaRiga(
						t.domanda?.at
					)}
				</li>
			{/if}
			<Turno
				domanda={t.domanda}
				risposta={t.risposta}
				inCorso={turno.streaming && ultimoTurno}
				inPausa={turno.paused}
				inizio={ultimoTurno ? (turno.inizioTurno ?? turno.ultimaDomanda) : undefined}
				nuovo={!turniDiPrima.has(t.domanda?.id ?? t.risposta?.id)}
				arrivaDopo={primaVista ? 'uscita' : undefined}
				nomeAi={aiTurno.nome}
				modello={t.risposta ? turno.modelloDellaRisposta(t.risposta) : ''}
				frase={turno.workingPhrase}
				anteprima={anteprima && !!t.risposta && t.risposta.id === rispostaConGuarda}
				soloCartella={statoProgetto === 'documenti'}
				copiato={!!t.risposta && turno.copiedId === t.risposta.id}
				leggendo={!!t.risposta && turno.readingId === t.risposta.id}
				ultimo={!!t.risposta && t.risposta.id === turno.ultimaRisposta && !turno.streaming}
				interrotta={!!t.domanda && !t.risposta && !(turno.streaming && ultimoTurno)}
				interrottaUltima={ultimoTurno && !turno.streaming}
				inAttesa={!!turno.domandaInSospeso && t.risposta?.id === turno.messages.at(-1)?.id}
				senzaPunto={!!t.risposta && t.risposta.id === primaSenzaPunto}
				cliAccesso={cliDellaScelta(selTurno)}
				accountAccesso={accountDellaScelta(selTurno)}
				nomeAccount={aiTurno.account}
				altraAiOra={!!selTurno &&
					!!turno.selezione &&
					chiaveAi(selTurno) !== chiaveAi(turno.selezione)}
				onContinua={continuaConUnAltraAi}
				onAnnuncia={turno.annuncia}
				attese={turno.messaggiInAttesa.filter((a) => dentroIlTurno(a) && a.turno === t.domanda?.id)}
				modoDelleAttese={turno.modoMentreLavora}
				tuttiInAttesa={turno.messaggiInAttesa.length}
				ultimaInAttesa={turno.messaggiInAttesa.at(-1)?.id}
				onRitira={ritiraDalCampo}
				onMandaOra={mandaOraDalCampo}
				appenaFermato={appenaFermatoId === t.domanda?.id}
				passaggioRapido={turno.inPassaggio && ultimoTurno}
				presiInAttesaDiSalire={turno.presiInAttesaDiSalire}
				presaDa={turno.presaDa}
				soloSfuma={!!t.domanda && t.domanda.id === turno.passaggioDomanda}
				senzaAnnuncioDelRimasto={turno.fermatoPerMandaOra(t.risposta?.id)}
				onPausa={turno.pausa}
				onSalvaChiave={turno.salvaLaChiave}
				onNonOraChiave={turno.nonOraPerLaChiave}
				{onFile}
				{onAnteprima}
				onCopia={() => t.risposta && turno.copia(t.risposta)}
				onLeggi={() => t.risposta && turno.leggi(t.risposta)}
				onRifai={turno.ritirataQui || turno.senzaAccountQui ? undefined : turno.rifai}
				onTornaPrima={t.risposta && t.j !== undefined && turno.puoTornarePrima(t.risposta)
					? () => t.j !== undefined && turno.chiediDiTornare(t.j)
					: undefined}
				onAttivita={onAttivita && t.risposta ? () => onAttivita(t.risposta?.id) : undefined}
				{onNuovaChat}
				onApriLaTuaAi={() => ui.apriImpostazioni('ai')}
				onCollega={(cli, account) => {
					const conto = account ? profili.conto(cli, account)?.nome : undefined;
					ui.apriCollega(
						cli,
						{
							nome: m.conversazione_errore_riprova(),
							frase: account
								? m.conversazione_di_nuovo_collegato_account({
										nome: conto ?? ricetta(cli).displayName
									})
								: m.conversazione_di_nuovo_collegata({ nome: ricetta(cli).displayName }),
							fa: turno.rifai
						},
						account
					);
				}}
			/>
		{:else if el.tipo === 'ritorno'}
			{@render rigaRitorno(el.r)}
		{:else}
			{@render rigaFallita(el.f)}
		{/if}
	{/each}
	<!-- i messaggi scritti mentre l'AI lavora con una CLI di un messaggio per volta (#396): aspettano dopo il turno in corso, e partono quando ha finito -->
	{#each turno.messaggiInAttesa.filter((a) => !dentroIlTurno(a)) as a (a.id)}
		<MessaggioInAttesa
			messaggio={a}
			modo={turno.modoMentreLavora}
			fila
			nomeAi={turno.ai.nome}
			tutti={turno.messaggiInAttesa.length}
			ultima={a.id === turno.messaggiInAttesa.at(-1)?.id}
			sfumaSubito={turno.inPassaggio}
			onRitira={ritiraDalCampo}
			onMandaOra={mandaOraDalCampo}
		/>
	{/each}
	<!-- gli avvisi dentro la conversazione (design system, `percorso-v1.2`, #ritirata-chat e #chat-quasi-piena): dopo
	     l'ultimo turno, una carta neutra, perché non sono errori; restano, perché dicono com'è la chat da lì in poi.
	     Il ruolo «status» sta sulla carta, non sul li come nel percorso: un li con un altro ruolo esce dalla lista (axe, «list») -->
	{#if turno.ritirataQui && turno.successore}
		<li class="avviso-chat">
			<div class="avviso-chat__carta" role="status">
				<p class="avviso-chat__titolo">{turno.ritirataQui.perche}</p>
				<p class="avviso-chat__testo">
					{turno.successore.presenza
						? m.conversazione_ritirata({ nome: turno.successore.nome })
						: m.conversazione_ritirata_altra()}
				</p>
				<div class="avviso-chat__comandi">
					<button type="button" class="comando" onclick={turno.continuaColSuccessore}
						>{turno.successore.presenza === 'da-collegare'
							? m.conversazione_ritirata_collega({ nome: turno.successore.nome })
							: turno.successore.presenza
								? m.conversazione_ritirata_continua({ nome: turno.successore.nome })
								: m.conversazione_apri_chat_nuova()}</button
					>{@render oraAvviso()}
				</div>
			</div>
		</li>
	{/if}
	{#if turno.avvisoQuotaAttivo && !turno.streaming}
		{@const avviso = turno.avvisoQuotaAttivo}
		<!-- «Resta poco con Claude» (#354, `percorso-v1.8.39`): la riga calma di «La chat è quasi piena», una volta per finestra e per
		     rinnovo. Dice quanto resta e quando inizia il prossimo periodo, e che si può continuare con un'altra AI. Mai un blocco, mai
		     un conto alla rovescia: la chat continua com'era. Al 100% c'è l'errore del limite. -->
		<li class="avviso-chat" data-avviso-quota in:sale out:esceInAltezza>
			<div class="avviso-chat__carta" role="status">
				<p class="avviso-chat__titolo">{m.quota_avviso_titolo({ nome: avviso.nome })}</p>
				<p class="avviso-chat__testo">
					{testoDellAvviso(avviso.finestra, avviso.etichetta)}
				</p>
				<div class="avviso-chat__comandi">
					<!-- #345: prima continuare nella stessa chat con un'altra AI (apre «Chi lavora con te» sul gruppo delle AI), poi la chat nuova -->
					<button
						type="button"
						class="comando"
						data-continua-altra
						onclick={(e) => continuaConUnAltraAi(e.currentTarget)}
						>{m.conversazione_continua_altra_ai()}</button
					><button type="button" class="comando comando--discreto" onclick={onNuovaChat}
						>{m.conversazione_apri_chat_nuova()}</button
					>{@render oraAvviso()}
				</div>
			</div>
		</li>
	{/if}
	{#if turno.contesto?.livello === 'vicino' && !turno.streaming}
		<li class="avviso-chat">
			<div class="avviso-chat__carta" role="status">
				<p class="avviso-chat__titolo">{m.conversazione_quasi_piena()}</p>
				<p class="avviso-chat__testo">
					<!-- la frase dice già che cosa conviene fare (contestoInParole.ts): una volta sola -->
					{turno.contesto.frase}
				</p>
				<div class="avviso-chat__comandi">
					<button type="button" class="comando" onclick={onNuovaChat}
						>{m.conversazione_apri_chat_nuova()}</button
					>
					{#if turno.contesto.numeri}
						<button
							type="button"
							class="comando comando--discreto"
							aria-expanded={numeriAperti}
							aria-controls="numeri-spazio"
							onclick={() => (numeriAperti = !numeriAperti)}
							>{numeriAperti
								? m.conversazione_nascondi_numeri()
								: m.conversazione_mostra_numeri()}</button
						>
					{/if}{@render oraAvviso()}
				</div>
				{#if turno.contesto.numeri}
					<p class="avviso-chat__numeri" id="numeri-spazio" hidden={!numeriAperti}>
						{turno.contesto.numeri}
					</p>
				{/if}
			</div>
		</li>
	{/if}
	{#if rigaInFondo}
		<!-- la scelta di un'altra AI o di un altro account, finché la richiesta che la porta non c'è (#345): la riga arriva subito, e alla domanda
		     lascia il posto alla sua (la stessa, salvata sulla domanda) -->
		<RigaCambio
			riga={rigaInFondo.riga}
			stato={rigaInFondo.passaggio.stato}
			da={rigaInFondo.da}
			motivo={rigaInFondo.passaggio.motivo}
			arriva
			onApri={() => void apriLaChatSalvata()}
			onRiprova={riprovaIlPassaggio}
			onDettagli={() => ui.apriRegistro(rigaInFondo?.passaggio.registro ?? null)}
		/>
	{/if}
</ol>

<!-- il ritorno a prima di una risposta, in fondo alla conversazione (percorso, `.evento-riga`): che cosa è successo, «Annulla il
     ritorno», che agisce subito se il ritorno è tutto ciò che cambierebbe e se no lo chiede qui dentro, nella riga (#392), e l'ora in
     cui è successo in fondo a destra; annullato, la stessa riga lo dice -->
{#snippet rigaRitorno(r: RigaRitorno)}
	<li class="evento-riga" data-ritorno-di={r.id} data-k={r.k} in:sale>
		{#if r.annullato}
			<span data-ritorno-testo
				>{m.conversazione_ritorno_annullato({ ora: oraDi(r.annullato) })}</span
			>{@render oraNellaRiga(r.at)}
		{:else}
			<span data-ritorno-testo>{m.conversazione_ritorno_riga({ ora: oraDi(r.punto ?? r.at) })}</span
			>
			{@const chiede = r.annullabile && ui.annulloAperto?.id === r.id && ui.annulloAperto.k === r.k}
			{#if r.annullabile && !chiede}
				<button
					type="button"
					class="comando"
					onclick={() => {
						// chi guarda una riga più su non segue la coda: la riga che si allarga non deve spingersi fuori vista
						agganciatoAlFondo = false;
						void turno.annullaDallaRiga(r.idx, r.k);
					}}>{m.conversazione_turno_annulla_ritorno()}</button
				>
			{/if}
			<!-- l'ora in fondo a destra, dopo «Annulla il ritorno» e prima della domanda che si apre sotto (percorso-v1.8.40) -->
			{@render oraNellaRiga(r.at)}
			{#if r.annullabile}
				<!-- se annullare butta via altro lavoro, la domanda sta qui, nella riga del ritorno (#392) -->
				<ConfermaAnnullo
					id={r.id}
					k={r.k}
					qui="chat"
					tornaA={() =>
						document.querySelector<HTMLElement>(
							`li.evento-riga[data-ritorno-di="${CSS.escape(r.id)}"][data-k="${r.k}"] button.comando`
						)}
				/>
			{/if}
		{/if}
	</li>
{/snippet}

<!-- il ritorno che non è riuscito (percorso, `#curriculum-ritorno-non-riuscito`): una riga d'errore nella conversazione, con
     «Riprova»; i file sono come prima -->
{#snippet rigaFallita(f: RitornoFallito)}
	<li class="evento-riga evento-riga--errore" data-ritorno-fallito={f.id} in:sale>
		<span
			>{f.k === undefined
				? m.conversazione_ritorno_non_riuscito({ motivo: f.motivo })
				: m.conversazione_annullo_non_riuscito({ motivo: f.motivo })}</span
		>
		<button type="button" class="comando" onclick={() => void turno.riprovaIlRitorno(f.id)}
			>{m.conversazione_turno_riprova()}</button
		>{@render oraNellaRiga(f.at)}
	</li>
{/snippet}

<!-- L'ora di una riga o di una carta della conversazione (#354, `percorso-v1.8.40`): l'ultima cosa della riga in fondo al blocco, a
     destra (turno.css, `.evento-riga > .ora`, `.avviso-chat__comandi > .ora`); il lettore di schermo la sente alla fine. -->
{#snippet oraNellaRiga(at: number | undefined)}
	{#if at}<time class="ora" datetime={new Date(at).toISOString()}>{oraDi(at)}</time>{/if}
{/snippet}

<!-- l'ora di un avviso: quella dell'ultimo messaggio della chat, nella riga dei comandi della carta -->
{#snippet oraAvviso()}
	{@render oraNellaRiga(turno.messages.at(-1)?.at)}
{/snippet}

{#if turno.senzaAccountQui}
	<!-- l'account di questa chat è stato rimosso (#373, C29, `#account-rimossa`): la chat resta da leggere, come per un'AI
	     ritirata; per andare avanti si apre una chat nuova -->
	<section class="conversazione__campo" aria-label={m.campo_sezione()}>
		<div class="errore-scheda">
			<p>
				<b>{m.conversazione_senza_account_titolo()}</b>
				{m.conversazione_senza_account_resto()}
			</p>
			<div class="errore-scheda__comandi">
				<button type="button" class="comando" data-senza-account-nuova onclick={onNuovaChat}
					>{m.conversazione_senza_account_apri()}</button
				>
			</div>
		</div>
	</section>
{:else if !turno.ritirataQui}
	<CampoDomanda
		bind:this={campoEl}
		{inCasa}
		soloCartella={statoProgetto === 'documenti'}
		attesa={turno.attesa}
		lavora={turno.streaming || turno.inPassaggio}
		modo={turno.modoMentreLavora}
		nomeAi={turno.ai.nome}
		onFerma={turno.ferma}
		rispondeA={turno.domandaInSospeso ? turno.ai.nome : ''}
		perLaChiave={!!turno.chiaveAperta}
		canAttach={turno.canAttach}
		canAttachPdf={turno.canAttachPdf}
		valoreIniziale={initialDraft}
		avvisoIniziale={fraseTornati}
		onInvia={invia}
		parti={parti ?? []}
		{onTogliParte}
		onBozza={onDraft}
	/>
{:else}
	<section class="conversazione__campo" aria-label={m.campo_sezione()}></section>
{/if}

{#if inCasa && !primaVista && !avvioInCorso}
	<!-- il confine fra la chat nuova e «I tuoi progetti» (#423), prima di loro nel Tab come nel lavoro viene prima del risultato. Con la cartella
	     già scelta (#426) a destra c'è il risultato e il confine è quello della finestra (`App.svelte`): qui non c'è, e nemmeno le tessere -->
	{#if !primaDomanda}<Confine casa />{/if}
	<Tessere
		progetti={conCartella}
		onApri={onApriProgetto}
		onApriCartella={onPickFolder ? turno.apriCartella : undefined}
	/>
{/if}

<Linea
	bind:this={lineaDelLavoro}
	messaggi={turno.messages}
	primaDomanda={primaVista}
	inCorso={turno.streaming}
	nomeAi={turno.ai.nome}
	conferma={confermaNellaLinea ? turno.tornaDi : null}
	evidenza={turnoSotto}
	cartella={cartellaDellaLinea}
	puntoInCorso={turno.puntoInCorso}
	guardato={passato.guardato?.id ?? null}
	onGuarda={guardaPunto}
	onTornaAdesso={(opzioni) => passato.torna(opzioni)}
	onAdesso={onAnteprima}
	onPunto={alPunto}
	onTorna={(idx) => void turno.chiediDiTornare(idx)}
	onConferma={turno.tornaDavvero}
	onLasciaStare={() => (turno.tornaAperto = false)}
	onEvidenza={evidenziaTurno}
/>

<p class="solo-lettore" role="status">{turno.turnStatus}</p>
<!-- l'annunciatore (#379): c'è sempre, così il primo annuncio non si perde; le frasi si aggiungono e poi si tolgono -->
<div class="solo-lettore annunci" aria-live="polite" aria-relevant="additions">
	<!-- eslint-disable svelte/no-useless-mustaches -- uno spazio fra le frasi: chi legge il testo della regione non le trova attaccate -->
	{#each turno.annunci as a (a.id)}<p>{a.testo}</p>
		{' '}{/each}
	<!-- eslint-enable svelte/no-useless-mustaches -->
</div>

<MenuProgetto
	bind:aperto={menuProgetto}
	ancora={ancoraProgetto}
	onNuova={() => onNuovaChat?.()}
	onProgetti={() => (onCasa ?? onNuovaChat)?.()}
	onChat={() => onElenco?.()}
	onImpostazioni={() => ui.apriImpostazioni()}
/>
<DoveLavoriamo
	bind:aperto={menuCartella}
	ancora={ancoraCartella}
	cominciata={!inCasa}
	cartella={cartellaTecnica}
	progetti={conCartella}
	scelta={turno.boundFolder ?? ''}
	onScegli={turno.scegliCartella}
	onApri={onPickFolder ? turno.apriCartella : undefined}
	onMostra={inTauri() && turno.cartellaChat
		? () => turno.cartellaChat && void mostraNellaCartella(turno.cartellaChat, '')
		: undefined}
/>
<ChiLavora
	bind:aperto={menuAi}
	ancora={ancoraAi}
	opzioni={turno.modelOptions}
	scelto={turno.sceltoNelMenu}
	usate={turno.aiUsate}
	conNovita={turno.aiConNovita}
	sulleAi={!!continuaDa}
	aiDellaChat={turno.aiFissa ? turno.ai.chiave : undefined}
	{spazio}
	inUso={turno.modelloAutomatico}
	livelli={turno.livelliMostrati}
	livello={turno.livello}
	onLivello={turno.scegliLivello}
	onScegli={scegliDalMenu}
	onCollega={() => ui.apriImpostazioni('ai')}
	onDaCollegare={(cli, account) => ui.apriCollega(cli, null, account)}
	onDaAggiornare={turno.daAggiornare}
/>

<PrimoInvio
	bind:aperta={nomeAperto}
	bind:valore={nomeValore}
	ai={turno.ai.nome}
	onCrea={confermaNome}
	onAnnulla={annullaNome}
/>

<!-- #353: tornare a prima di una risposta senza la sua domanda (non ha un punto sulla linea): la conferma al centro. Con la
     domanda la conferma sta nella scheda del punto; annullare un ritorno la chiede dentro la sua riga (`ConfermaAnnullo`, #392).
     Si annulla (l'avviso dopo offre «Annulla»), quindi non è il comando di pericolo: dice che cosa cambia, che cosa non torna,
     e che si potrà annullare. -->
<Conferma
	bind:aperta={
		() => turno.tornaAperto && !confermaNellaLinea && !turno.tornaDi?.annulla,
		(v) => (turno.tornaAperto = v)
	}
>
	{#snippet titolo()}{m.conversazione_tornare_titolo()}{/snippet}
	{#if turno.tornaDi?.errore}
		<p class="conferma__frase">{turno.tornaDi.errore}</p>
	{:else if !turno.tornaDi?.piano}
		<p class="conferma__frase" role="status">{m.conversazione_controllo()}</p>
	{:else}
		{@const righe = ripristino.pianoInParole(turno.tornaDi.piano)}
		{@const quanti = ripristino.quanti(turno.tornaDi.piano)}
		{@const normale = dividi(
			m.conversazione_tornano_prima({ cartella: SEGNO, nome: turno.ai.nome })
		)}
		{#if quanti === 0}
			<p class="conferma__frase">{m.conversazione_gia_come_prima_risposta()}</p>
		{:else}
			<p class="conferma__frase">
				{normale[0]}<b>{cartellaNome}</b>{normale[1]}
			</p>
		{/if}
		{#if righe.length}
			<ul class="scheda__file">
				{#each righe as r (r.frase)}
					<li>
						{r.frase}:
						{#each r.nomi as n, k (n)}<code>{n}</code>{k < r.nomi.length - 1
								? ', '
								: ''}{/each}{#if r.altri}&nbsp;{m.conversazione_e_altri({ n: r.altri })}{/if}.
					</li>
				{/each}
			</ul>
		{/if}
		{#if quanti > 0}
			{#if turno.tornaDi.dopo > 0}
				<p class="conferma__frase">
					{turno.tornaDi.dopo === 1
						? m.conversazione_dopo_una()
						: m.conversazione_dopo_molte({ n: turno.tornaDi.dopo })}
				</p>
			{/if}
			<p class="conferma__frase">
				{m.conversazione_non_torna({ nome: turno.ai.nome })}
			</p>
		{/if}
	{/if}
	{#snippet comandi()}
		<!-- il primo comando resta lo stesso mentre il conto arriva: ha il fuoco dall'apertura -->
		{@const pronto = !!turno.tornaDi?.piano && ripristino.quanti(turno.tornaDi.piano) > 0}
		{@const inAttesa = !turno.tornaDi?.piano && !turno.tornaDi?.errore}
		<button
			type="button"
			class="comando comando--discreto"
			onclick={() => (turno.tornaAperto = false)}
			>{pronto || inAttesa ? m.conversazione_annulla() : m.conversazione_chiudi()}</button
		>
		{#if pronto || inAttesa}
			<button
				type="button"
				class="comando comando--ritorno"
				disabled={!pronto}
				onclick={turno.tornaDavvero}>{m.conversazione_torna_a_prima()}</button
			>
		{/if}
	{/snippet}
</Conferma>
