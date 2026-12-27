/**
 * Il turno della conversazione (porting del design system, passo 0: uscito da `Conversazione.svelte`). Chi lavora con
 * te e il modello, l'invio della domanda, lo streaming della risposta, la pausa, «Ferma», «Rifai», il punto di
 * ripristino prima del turno, il ritorno a prima di una risposta e il suo annullamento, il cambio di modello, gli
 * annunci per il lettore di schermo, la voce, l'anteprima che si aggancia da sola al server avviato dall'agente.
 *
 * È il prodotto, e non sa come si disegna: niente da `interfaccia/` o `aspetto/`
 * (`tests/logica-senza-interfaccia.test.ts`). Ciò che tocca lo schermo lo fa la schermata, con gli agganci: la finestra
 * del nome della cartella, lo scorrimento in fondo, il fuoco dopo un ritorno.
 *
 * Si crea mentre la schermata nasce (una conversazione per chat, come prima: la schermata si rimonta a ogni chat), poi
 * `collega()` durante l'inizializzazione e `ascolta()` al montaggio.
 */
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import type {
	Adapter,
	AgentEvent,
	ImageAttachment,
	MessageEvent,
	MidTurnMode,
	RateLimitsEvent,
	TokenUsageEvent
} from '@reasonance/transport-contract';
import type { ToolAction } from '@reasonance/addon-contract';
import { avvisa } from '../avvisi.svelte';
import { registra, registraErrore } from '../registro.svelte';
import { ora as oraDi } from './ore';
import { composerDraft } from './composerDraft.svelte';
import { startupState } from '../transport/startupState.svelte';
import { extractSentences } from './sentences';
import {
	ricevutoDi,
	type AttesaSalvata,
	type ChiaveUiBlock,
	type StatoChiave,
	type UiMessage,
	type UiBlock,
	type StreamingBlock
} from './types';
import { preferences } from '../preferences.svelte';
import { pickWorkingPhrase } from './workingPhrases';
import { activityLog, toDetail } from './activityLog.svelte';
import { toolActivityPhrase } from './toolActivity';
import { azioneDi } from './azione';
import { chiede, domandaDelTurno, domandaInFrase, type DomandaDelTurno } from './domanda';
import {
	bloccoDellaRichiesta,
	chiaveRiaperta,
	chiaviAperte,
	eLaRichiestaDiUnaChiave,
	haLaChiaveProvvisoria,
	RICHIESTA_CHIUSA,
	statoDellaChiusura,
	statoDopoIlSalvataggio,
	type ChiusuraChiave,
	type RichiestaChiave
} from './chiave';
import { ascoltaLeChiavi, riOffri, rispondiAlleChiavi } from './chiaveBus';
import { playEarcon, turnoFinisce, turnoInizia } from '../earcons';
import { avvisaIlSistema, eventoDiErrore, type EventoNotifica } from '../notifiche';
import { speak as ttsSpeak, stop as ttsStop } from './tts';
import { linearizeSentences, apriNelBrowser } from './markdown';
import {
	modelAcceptsImages,
	modelAcceptsPdf,
	foldTextDocuments,
	pdfToDocumentAttachment,
	type DocAttachment
} from './attachments';
import { flattenHistory } from './resumeHistory';
import { notaDelPassaggio } from './passaggio';
import { fileDellaChat, idDelFile, nomeDelFile, percorsoDelFile } from './fileChat';
import { scriviFileDellaChat } from './fileSalvato';
import { sessioniDellaChat, type SessioneAi, type SessioniAi } from './sessioniAi';
import {
	annuncioDelCambio,
	conLaD,
	fraseDelCambio,
	nomeConModello,
	ricevutoInParole,
	type RigaCambioAi
} from './cambioAi';
import { detectLocalUrl } from '../preview/detectServer';
import { contestoInParole } from './contestoInParole';
import { testoDellAvviso } from './quotaInParole';
import {
	buildModelOptions,
	chiaveAi,
	instradamento,
	nomeDellaScelta,
	parseSelection,
	nomeInterlocutore,
	serializeSelection,
	cliDellaScelta,
	accountDellaScelta,
	sceltaDellaCli,
	type ModelSelection,
	type Presenza
} from './modelSelection';
import { ACCESSO_PERSO, eventiAccessoPerso } from '../transport/accesso-perso';
import { sceltaIniziale, statoCanali } from './sceltaIniziale';
import { livelliDiRagionamento, nomeLivello } from './livelli';
import {
	fraseTroppoVecchia,
	inTauri,
	perOgniAltraCli,
	TUTTE_LE_CLI,
	type CliId as CliTutte
} from '../transport/cli';
import { profili } from '../transport/profili.svelte';
import { finita, poco, quota, type FinestraQuota } from '../transport/quota.svelte';
import { ricetta, ritirata } from '../transport/recipes';
import { passi as passiDi, fileToccati, durataInParole, type CambioInStoria } from './lavoro';
import {
	transizione,
	transizioneSenzaMessaggio,
	type Azione,
	type ContestoAttese,
	type EsitoRitiro,
	type EventoAttesa,
	type FineDelTurno,
	type PercheRitiro,
	type RuoloAllaFine,
	type StatoAttesa
} from './attese';
import { cambioDiModello as cambioFra } from './linea';
import { identita, nomeConAccount, nomeDelModello, nomeModello, NESSUNA } from '../transport/ai';
import { ui } from '../lavoro/stato.svelte';
import * as ripristino from '../file/ripristino.svelte';
import { CARTELLA_SPARITA, CartellaSparita, cartellaCe } from '../file/cartella';
import { m } from '../paraglide/messages.js';

/** Ciò che la conversazione riceve dalla finestra. Si leggono sempre da qui: con i getter restano vivi. */
export interface PropsTurno {
	adapter: Adapter;
	/** La trascrizione iniziale (chat ripresa). */
	initialMessages?: UiMessage[] | undefined;
	/** La sessione salvata di una chat di prima del #345: la conversazione riprende (`--resume`). */
	sessionId?: string | undefined;
	/** Una sessione per ogni AI che ha lavorato nella chat, e fin dove ha visto la chat (#345). */
	sessioni?: SessioniAi | undefined;
	projectDir?: string | undefined;
	/** Il modello fissato sulla chat; assente = chat nuova, si sceglie dal menu. */
	modelSel?: ModelSelection | undefined;
	/** L'id della chat: la chiave del registro dell'Attività. */
	chatKey?: string | undefined;
	/** Il nome del lavoro come lo conosce la persona (il progetto, o la chat): le notifiche del sistema lo dicono (#355). */
	nomeDelLavoro?: (() => string) | undefined;
	/** Una sessione di un'AI della chat è partita, o ha visto di più (#345): la chat la ricorda per chiave d'AI. */
	onSessione?: ((chiave: string, sessione: SessioneAi) => void) | undefined;
	/** Il titolo della chat e il nome del progetto, per il file della chat (#345). */
	titolo?: (() => string) | undefined;
	progetto?: (() => string) | undefined;
	/** Scrive il file della chat dentro il progetto (#345): di serie il comando del lato Rust; le prove ne danno uno loro. */
	scriviFile?:
		| ((cartella: string, nome: string, contenuto: string, chiave: string) => Promise<string>)
		| undefined;
	onFirstMessage?: ((text: string) => void) | undefined;
	onModelSel?: ((sel: ModelSelection) => void) | undefined;
	/** Il livello di ragionamento salvato con la chat (#417); assente = Automatico. */
	livello?: string | undefined;
	/** La persona ha scelto un livello: si salva con la chat. */
	onLivello?: ((livello: string) => void) | undefined;
	onEnsureProject?: ((desiredName: string) => Promise<string | undefined>) | undefined;
	onPersist?: ((messages: UiMessage[]) => void) | undefined;
	/** Il dialogo del sistema per legare la chat a una cartella che c'è già (solo nell'app vera). */
	onPickFolder?: (() => Promise<string | undefined>) | undefined;
	/** Lega la chat a un progetto della persona (vuoto = una cartella nuova). */
	onScegliCartella?: ((cartella: string) => void) | undefined;
	onLocalServer?: ((url: string) => void) | undefined;
	/**
	 * Il turno ha scritto una pagina (`index.html` nato o cambiato nella cartella, anche con un comando: lo dice il punto di
	 * ripristino): il pannello dell'anteprima lo promette, «Se Claude fa una pagina, compare qui da sola» (#426, 18/12/2026).
	 */
	onPaginaScritta?: ((cartella: string) => void) | undefined;
	onNuovaChat?: (() => void) | undefined;
	/**
	 * I testi dei messaggi in attesa, nell'ordine (#396): servono a salvarli con la chat quando un messaggio sta per partire e la schermata si smonta prima che parta, dopo che
	 * la schermata ha smesso di guardare la lista.
	 */
	onAttese?: ((chatId: string, attese: AttesaSalvata[]) => void) | undefined;
	/**
	 * I messaggi in attesa tornano nel campo (#396): i loro testi vanno nella bozza della **loro** chat, subito, nello stesso passo in cui tornano (il campo che si vede, se c'è,
	 * li prende dopo, e il movimento non porta dati). Una schermata che si è smontata non scrive da nessuna parte: i suoi messaggi sono salvati con la chat (`onAttese`).
	 */
	onRestituisci?: ((chatId: string, tornati: AttesaSalvata[]) => void) | undefined;
}

/**
 * Quale comando prende il fuoco dopo un ritorno: un valore stabile, che non cambia con la lingua. La schermata lo
 * traduce nel pulsante che c'è (la chat e la storia lo dicono con parole diverse).
 */
export type FuocoDopo = 'annulla-il-ritorno' | 'torna-prima' | 'riprova-il-ritorno';

/**
 * Un ritorno (o l'annullamento di un ritorno) che non è riuscito: nella conversazione resta una riga d'errore, con
 * «Riprova» (percorso, `#curriculum-ritorno-non-riuscito`, CONTENUTI D16). Non si salva: i file sono com'erano.
 */
export interface RitornoFallito {
	id: number;
	/** La risposta a cui si tornava (la sua posizione fra i messaggi). */
	idx: number;
	/** Se era l'annullamento del ritorno `k`; assente se era il ritorno a prima della risposta. */
	k?: number;
	/** Quando è successo (ora del dispositivo). */
	at: number;
	/** Perché, come lo dice il lato Rust: una frase per la persona. */
	motivo: string;
}

/**
 * Una riga del ritorno nella conversazione (percorso, `.evento-riga`): l'ora in cui è successo, e «Annulla il ritorno» finché
 * si può; annullato, la stessa riga lo dice. Sta nell'ordine del tempo, dopo l'ultima richiesta fatta prima.
 */
export interface RigaRitorno {
	chiave: string;
	/** L'id della risposta a cui si è tornati. */
	id: string;
	idx: number;
	k: number;
	at: number;
	/** L'ora della richiesta a cui si è tornati («com'era alle …»). */
	punto: number | undefined;
	annullato: number | undefined;
	/** C'è il punto per annullarlo, e non è già annullato. */
	annullabile: boolean;
}

/** Ciò che tocca lo schermo, e quindi fa la schermata. */
export interface AgganciTurno {
	/** Il nome della cartella al primo invio: pre-compilato dal messaggio; `null` = annullato, la domanda non parte. */
	chiediNome?: (prompt: string) => Promise<string | null>;
	/** Chi invia torna in fondo alla chat (#276), anche se stava rileggendo più su. */
	turnoParte?: (opzioni?: { passaggio?: boolean }) => void;
	/** Prima di aprire la conferma del ritorno: la schermata si ricorda da dove si è chiesto (la chat o la storia). */
	primaDiChiedere?: () => void;
	/** Dopo un ritorno (o il suo annullamento) il pulsante premuto non c'è più: il fuoco va a quello nuovo. */
	fuocoDopo?: (id: string, quale: FuocoDopo) => void;
	/** La richiesta con cui la chat doveva passare a un'altra AI non è partita (#345): le parti della pagina indicate con lei tornano segnate, com'erano. Con i messaggi
	 *  scritti mentre l'AI lavorava che tornano nel campo (#396) arrivano i `ricordo` delle parti di ognuno: tornano segnate tutte. */
	rimettiLeParti?: (ricordi?: readonly unknown[]) => void;
	/**
	 * Un messaggio in attesa parte da solo come turno nuovo (#396): la schermata aspetta che l'esito del turno che è finito sia arrivato (il suo movimento), così
	 * il turno nuovo non nasce mentre il passo di prima sta ancora sfumando. Senza, parte subito.
	 */
	dopoLEsito?: () => Promise<void>;
	/**
	 * «Ferma e manda ora» (#396): il passo che finisce e il messaggio che se ne va sfumano insieme (`--t-rapido`); il turno nuovo comincia dopo di loro, senza aspettare l'esito
	 * (che sale intanto). La schermata dice quando.
	 */
	/** `dal`: da quando il passo e il messaggio hanno cominciato a sfumare (il clic, o la chiusura del turno fermato): il turno nuovo aspetta solo ciò che ne resta. */
	dopoIlPassaggio?: (dal?: number) => Promise<void>;
	/** La presa (#396): la riga di stato del messaggio in attesa con questo id ha finito di sfumare (con il passo, che sfuma alla stessa maniera). */
	dopoLaRiga?: (idAttesa: string) => Promise<void>;
	/** Dove sta adesso, sullo schermo, il messaggio in attesa con questo id (la cima, in pixel della finestra); `undefined` se non si vede. Per la presa (#396). */
	postoDelMessaggio?: (id: string) => { cima: number; posto: number } | undefined;
}

/**
 * Un messaggio che la persona ha scritto mentre l'AI lavora, finché l'AI non l'ha preso (#396). Sta nella chat, dove la persona l'ha scritto, con lo stato «in attesa»;
 * quando l'AI lo prende diventa un blocco `preso` della risposta. Non si salva: è un messaggio che non ha ancora un posto nella storia.
 */
export interface MessaggioInAttesa {
	/** Un UUID: con Claude Code è l'`uuid` della riga scritta sullo stdin, e la CLI lo ritrova negli eventi della sua fila. */
	id: string;
	testo: string;
	immagini: ImageAttachment[];
	documenti: DocAttachment[];
	/** Le parti della pagina indicate con lui: i nomi si vedono; il contesto e le foto vanno solo all'AI; `ricordo` serve a rimetterle se il messaggio torna nel campo. */
	parti?: { nomi: string[]; contesto: string; immagini?: ImageAttachment[]; ricordo?: unknown };
	/** Quando la persona lo ha scritto (ms epoch). */
	at: number;
	dettato: boolean;
	/**
	 * Chi lo tiene: `cli` (Claude Code: lo legge appena finisce il passo in corso, e finché non l'ha letto si può ritirare) o `chat` (le CLI di un messaggio per volta: parte
	 * quando il turno finisce).
	 */
	chi: 'cli' | 'chat';
	/** `parte`: «Ferma e manda ora» l'ha scelto, parte appena il turno è fermato. `ritira`: «Ritira» ha chiesto alla CLI di toglierlo dalla fila e aspetta la sua risposta. `presa`: l'AI l'ha letto, e la riga sfuma prima che il messaggio salga e questo posto se ne vada. */
	stato: StatoAttesa;
	/** La domanda del turno a cui aspetta (l'id del suo messaggio): la conversazione lo mette sotto quel turno. */
	turno: string;
	/** Scritto dopo «Ferma», mentre il turno si chiudeva: non torna nel campo, parte appena il turno è chiuso. */
	dopoFerma?: true;
	/** Aspetta il turno nuovo di «Ferma e manda ora» (#396): fino a che non c'è non si vede, per non stare sopra l'esito del turno fermato. */
	nascosto?: true;
	/** Lo steer verso Claude Code è ancora in volo (`attese.ts`): la CLI non ha ancora detto di averlo in fila. */
	inVolo?: true | undefined;
	/** Perché è in `ritiro` (`attese.ts`): che cosa farne se la CLI lo ha tolto. */
	ritiroPerche?: PercheRitiro | undefined;
	/** Codex: entra subito nel turno, non c'è una fila. Fino alla risposta dell'app-server sta nella lista, nascosto. */
	subito?: true | undefined;
	/** «Ferma e manda ora» è stato premuto mentre la riga era ancora in volo: la CLI lo saprà appena risponde (`attese.ts`). */
	ora?: true | undefined;
	/** L'ordine in cui la persona li ha scritti: i messaggi che tornano insieme nel campo ci tornano in questo ordine (#396). */
	seq?: number;
	/** «Ferma» è stato premuto dopo che l'aveva scritto (e la chat lo teneva): non parte da solo, torna nel campo (#396, quarto giro). */
	primaDiFerma?: true;
}

/**
 * Un messaggio che non è più in attesa e non è ancora altrove (#396, quarto giro): sta per diventare un turno (`apertura`: la CLI lo ha cominciato, o parte da solo, e la schermata
 * aspetta che il movimento finisca) o sta aspettando i fratelli con cui tornerà nel campo (`ritorno`). In questo tempo conta come «in attesa»: si salva con la chat, e non c'è un
 * momento in cui non sia da nessuna parte.
 */
export interface InTransito extends MessaggioInAttesa {
	fase: 'apertura' | 'ritorno';
	/** Il motivo del ritorno, per i messaggi che aspettano di tornare insieme. */
	perche?: PercheRitiro;
	/** Lo ha già cominciato la CLI (`started`): se «Ferma» arriva adesso il suo turno si apre e si ferma subito. */
	adottato?: boolean;
	/** Il turno nasce da «Ferma e manda ora» (serve se la chat viene lasciata mentre aspetta il movimento: il turno si apre lo stesso, per scriverlo nella storia). */
	passaggio?: boolean;
	/** «Ferma» è arrivato mentre aspettava di partire: non parte, torna nel campo. */
	fermato?: boolean;
}

/** La conferma di un ritorno a prima di una risposta, o dell'annullamento del suo ritorno `k` (#353, #381). */
export interface ConfermaRitorno {
	idx: number;
	/** Tornare a prima della risposta, o annullare il suo ritorno `k` (#381). */
	annulla?: { k: number; alle: number };
	piano: ripristino.Piano | null;
	errore: string;
	/** Le risposte dopo questa (o dopo il ritorno) che hanno cambiato dei file: tornano anche i loro. */
	dopo: number;
	/** Da quale riga si è chiesto di annullare (la domanda sta in quella: il fuoco ci va); la chat se non si dice. */
	da?: 'chat' | 'storia';
}

/** Quanto resta un annuncio per il lettore di schermo prima di togliersi (#379). */
const RESTA_ANNUNCIO = 10_000;
/** Dopo un minuto di silenzio la frase d'attesa lo dice (#193). */
const SILENZIO = 120_000; // «Claude non dà notizie da 2 minuti» (C15)

/** Un account di una AI nel menu (#373): `id` `null` è quello che la CLI ha già sul computer. */
interface ContoDelMenu {
	id: string | null;
	nome: string;
	presenza: Presenza;
}

/** «Resta poco» (#354): la finestra detta, di chi (la cli e l'account della misura) e con quali parole (il nome dell'AI e dell'account di allora). */
export interface AvvisoQuota {
	finestra: FinestraQuota;
	cli: string;
	account: string | null;
	nome: string;
	etichetta?: string;
}

/**
 * Il passaggio a un'altra AI o a un altro account, dalla scelta nel menu fino alla richiesta che porta la chat (#345): la riga nel
 * punto del cambio, finché la domanda non la porta con sé (`UiMessage.passaggio`). `a` e `da` sono scelte (`cli:codex:gpt-5.5`).
 *
 * - `prepara`: si sta scrivendo il file della chat (di solito è un attimo, e la riga non si vede finché dura poco);
 * - `dopo-turno`: la scelta è fatta durante un turno, vale dal messaggio dopo: la chat passa quando il turno finisce;
 * - `fatto`: la chat è pronta per l'AI nuova, la testata dice il suo nome;
 * - `non-riuscito`: la chat resta all'AI di prima (anche `modelSel`), e la riga dice perché e offre «Riprova».
 */
export interface PassaggioInCorso {
	n: number;
	a: string;
	da: string;
	stato: 'prepara' | 'dopo-turno' | 'fatto' | 'non-riuscito';
	at: number;
	/** L'AI nuova è già stata usata in questa chat. */
	ritorno: boolean;
	/** La chat ha una cartella di progetto, e il file della chat c'è (o si sta scrivendo). */
	file: boolean;
	/** Perché non è riuscito: l'AI non parte, o il file non si scrive. */
	motivo?: 'parte' | 'file';
	/** Viene da «Riprova»: la riga c'è già, e «Preparo…» si vede subito dentro di lei (sfuma al posto della scheda d'errore, non compare dopo un attimo). */
	riprova?: true;
	/** La riga del registro con l'errore vero («Vedi i dettagli»). */
	registro?: number;
}

export class Turno {
	#p: PropsTurno;
	#agganci: AgganciTurno;

	// Gli id dei messaggi sono chiavi locali al montaggio: si riassegnano (#97, chiavi doppie nelle chat salvate).
	#idCounter = 0;
	#nid = () => `m${++this.#idCounter}`;

	messages = $state<UiMessage[]>([]);
	streaming = $state(false);
	paused = $state(false);
	/** Cresce a ogni cambiamento della chat: la schermata ci aggancia lo scorrimento in fondo. */
	version = $state(0);
	inizioTurno = $state<number | undefined>(undefined);
	workingPhrase = $state('');
	/** L'esito del turno in testo (#82): l'equivalente braille dei suoni. */
	turnStatus = $state('');
	contextUsed = $state(0);
	contextWindow = $state<number | undefined>(undefined);
	/**
	 * L'ultimo consumo di token del thread e gli ultimi limiti dell'abbonamento che la CLI ha detto (#421, Codex con
	 * l'app-server): si tengono e basta, per #354. Nessuna parte dell'interfaccia li legge.
	 */
	consumo = $state.raw<TokenUsageEvent | undefined>(undefined);
	limiti = $state.raw<RateLimitsEvent | undefined>(undefined);
	/**
	 * «Resta poco con Claude» (#354): la finestra dell'abbonamento che ha passato l'80% (o che la CLI dice vicina al limite) in
	 * questa chat, detta una volta per finestra e per rinnovo. La chat la mostra dopo l'ultimo turno, come «La chat è quasi piena».
	 */
	avvisoQuota = $state.raw<AvvisoQuota | undefined>(undefined);
	/**
	 * L'avviso da mostrare adesso: quello detto, se la finestra è ancora «poco» e non si è rinnovata. Non è un ricordo ma lo stato della
	 * quota: quando la finestra si rinnova (l'ora passa), o una misura dopo dice che non è più «poco» (o è finita: allora c'è l'errore del
	 * limite), sparisce da sola. La finestra è com'è adesso (la percentuale dell'ultima misura).
	 */
	get avvisoQuotaAttivo(): AvvisoQuota | undefined {
		const a = this.avvisoQuota;
		if (!a) return undefined;
		// a cambio fatto (#345) la carta di un'AI che non è più quella della chat esce: parlava di lei
		if (this.#cambiata(a.cli, a.account)) return undefined;
		const f = quota.finestraDi(a.cli, a.account, a.finestra.id, a.finestra.rinnovo);
		if (!f || !poco(f) || finita(f)) return undefined;
		return { ...a, finestra: f };
	}
	/** L'annunciatore (#379): le frasi che il lettore di schermo deve sentire, che dopo un po' si tolgono. */
	annunci = $state<{ id: number; testo: string }[]>([]);
	/**
	 * I messaggi che la persona ha scritto mentre l'AI lavora e che l'AI non ha ancora preso (#396), in ordine. Ognuno sta nella chat sotto il suo turno finché
	 * l'AI non lo legge: allora diventa un blocco `preso` della risposta. Non si salvano con la chat.
	 */
	messaggiInAttesa = $state.raw<MessaggioInAttesa[]>([]);
	/** I messaggi che stanno per diventare un turno o per tornare nel campo (#396, quarto giro): contano come in attesa. */
	inTransito = $state.raw<InTransito[]>([]);
	#seq = 0;
	/** Ciò che l'ultima volta ho detto di salvare con la chat: una chat lasciata aggiunge a questo, non lo sostituisce (#396). */
	#ultimeAttese: AttesaSalvata[] = [];
	/** La chat di questo turno, presa quando il turno è nato: i messaggi si salvano nella sua chat, qualunque cosa decida chi lo ha montato dopo (#396, quinto giro). */
	readonly #chatId: string;
	/**
	 * Che cosa farebbe la CLI di adesso con un messaggio scritto in questo momento (#396): lo dice il processo vivo, e finché non c'è la ricetta. Il campo ne scrive l'invito
	 * («Claude lo legge appena finisce questo passo»).
	 */
	modoMentreLavora = $state<MidTurnMode>('after-turn');
	/**
	 * «Ferma e manda ora» (#396, `percorso-v1.8.47`, `inPassaggio` del disegno): dal momento in cui il turno è fermato fino a quando il turno del messaggio scelto è
	 * cominciato la persona è «al lavoro» lo stesso: il campo tiene «Ferma» e il suo invito, e non dice per un istante che nessuno lavora.
	 */
	inPassaggio = $state(false);
	/** La domanda del turno che è nato da «Ferma e manda ora»: arriva sfumando, al posto del messaggio che se n'è andato, senza salire. */
	passaggioDomanda = $state<string | undefined>(undefined);
	/**
	 * La presa (#396, `percorso-v1.8.47`): quando l'AI legge un messaggio la riga di stato e il passo sfumano (`--t-rapido`), poi il messaggio sale al suo posto sopra il passo
	 * e il passo ricompare sotto. Finché la riga sfuma il blocco `preso` della risposta c'è ma non si vede: il suo id sta qui.
	 */
	presiInAttesaDiSalire = $state.raw<string[]>([]);
	/** Da dove sale ogni messaggio preso: la cima che aveva «in attesa», in pixel della finestra. Lo legge il blocco `preso` quando si vede. */
	presaDa = new SvelteMap<string, { cima: number; posto: number }>();
	copiedId = $state('');
	readingId = $state('');
	/** La cartella scelta per la chat: un progetto della persona, una nuova, o una che c'è già (#194). */
	boundFolder = $state<string | undefined>(undefined);
	chosenModelId = $state('');
	tornaAperto = $state(false);
	tornaDi = $state<ConfermaRitorno | null>(null);

	#turnAssistantIdx = -1;
	#turnoDettato = false;
	#turnHadError = false;
	/**
	 * L'AI ha fatto una domanda con lo strumento delle domande della sua CLI (#356): il turno si ferma lì, in attesa della
	 * risposta della persona. Ciò che la CLI dice ancora (lo strumento che risponde da solo, il modello che decide al posto
	 * della persona) non si mostra: restano il consumo e la fine.
	 */
	#aspettaLaRisposta = false;
	/** La domanda è arrivata prima che l'invio avesse l'id della sessione: appena c'è, il turno si interrompe. */
	#interrompiPerLaDomanda = false;
	/** Il turno è finito su una domanda: il registro lo dice con le sue parole. */
	#haChiesto = false;
	/** Gli usi dello strumento delle chiavi (`ask_secret`) visti in questo turno: né il passo né il suo risultato sono passi da mostrare, la carta è nel blocco `chiave` (#398). */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna, non stato dell'interfaccia
	#passiDelleChiavi = new Set<string>();
	/**
	 * Le richieste di chiave a cui la persona ha appena risposto e la cui risposta non è ancora tornata dal lato Rust: finché non torna, la fine del turno e la chiusura dal lato Rust
	 * non le chiudono. L'AI riprende appena il lato Rust ha scritto il `.env`, e con un'AI veloce (o un finto modello) il suo `done` può arrivare **prima** della risposta del comando:
	 * la carta si chiudeva «non salvata» quando la chiave era stata salvata (giornata tipo, 27/12).
	 */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna, non stato dell'interfaccia
	#chiaviInRisposta = new Set<string>();
	/** La CLI con cui è partito il turno in corso (non quella del menu adesso: si può cambiare mentre lavora): è lei che dà la chiave di processo provvisoria (#398). */
	#cliDelTurno: string | null = null;
	/** L'id del messaggio con cui è cominciato il turno di adesso: i messaggi in attesa stanno sotto di lui (#396). */
	#domandaDelTurno: string | undefined;
	/** «Ferma e manda ora» ha scelto questo messaggio: appena il turno è fermato parte lui (#396). */
	#mandaOra: string | undefined;
	/** Le risposte che «Ferma e manda ora» ha fermato: l'esito dice «Fermato dopo N secondi» e il messaggio che parte, e non anche ciò che resta dei file (un annuncio solo). */
	#fermatePerManda: string[] = [];
	/** La schermata si è smontata (la chat è stata lasciata, con un turno in corso o no): niente parte più, niente si mostra (#396). */
	#smontata = false;
	/** La coda degli eventi dei messaggi in attesa: uno alla volta, nell'ordine in cui arrivano (`attese.ts`). */
	#codaEventi: (() => void)[] = [];
	#inPompa = false;
	/** Ciò che gli eventi di un giro hanno deciso: chi torna nel campo (per motivo), chi parte come turno nuovo. Si esegue alla fine del giro, una volta. */
	#tornano: { a: MessaggioInAttesa; perche: PercheRitiro }[] = [];
	#partenza: { a: MessaggioInAttesa; passaggio: boolean; subito: boolean } | undefined;
	/** Un messaggio è passato alla chat con il turno già finito: va deciso di nuovo che cosa parte. */
	#partiAlTurnoFinito = false;
	/** «Ferma» chiesto da «Ferma e manda ora»: `mandaOra` aspetta che sia partito. */
	#fermataDelPassaggio: Promise<void> | undefined;
	/** La CLI ha cominciato da sola un messaggio che la persona aveva chiesto di fermare: il turno si apre e si ferma subito (#396). */
	#fermaDopoAdotta = false;
	/** «Ferma» premuto mentre «Ferma e manda ora» aspetta il turno nuovo: appena si apre si ferma (#396, quarto giro). */
	#fermaAlPassaggio = false;
	#tieniParte = false;
	#altriTornano = false;
	#erroreVisto = false;
	/** Gli eventi arrivati mentre il turno nuovo di un messaggio in attesa non è ancora in vista (#396): si applicano dopo, nell'ordine. */
	#trattieni = false;
	/** `system/init` è arrivato per il processo di adesso: la CLI ha detto che cosa sa fare con la sua fila (#396). */
	#initVisto = false;
	/** I messaggi che l'AI ha letto in questo giro: l'annuncio è uno solo (#396, voce 12). */
	#presiDaDire: MessaggioInAttesa[] = [];
	/** La notifica del sistema per questo turno è già partita: una per evento (#355). */
	#avvisatoAlSistema = false;
	// la scelta del turno in corso e il modello che la CLI ha detto di usare (#350): vanno sulla risposta
	#sceltaTurno: string | undefined;
	/** Quanto è costata la risposta in corso, in dollari, se il fornitore lo dice (#354): la somma dei giri. */
	#costoTurno: number | undefined;
	/** L'avviso «resta poco» è nato in questo turno: lo sente anche il lettore di schermo, a turno finito, con le parole della carta (#354). */
	#quotaDaDire = false;
	#modelloTurno: string | undefined;
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna, non stato dell'interfaccia
	#streamBlocks = new Map<string, StreamingBlock>();
	#buffer: AgentEvent[] = [];
	#lastSessionId: string | undefined;
	/**
	 * Una sessione per ogni AI che ha lavorato in questa chat, e fin dove ha visto la chat (#345). `#lastSessionId` è quella dell'AI
	 * di adesso (`#chiaveSessione`): un id non va mai a un'AI che non è la sua.
	 */
	#sessioni: SessioniAi;
	#chiaveSessione: string | undefined;
	/** Le AI che hanno già lavorato in questa chat, per chiave: il menu dice «riceve ciò che è successo intanto» per loro. */
	aiUsate = $state<string[]>([]);
	/** Fin dove ha visto la chat ogni AI (l'indice dell'ultimo messaggio): il menu dice «riceve ciò che è successo intanto» solo di chi ha davvero qualcosa da ricevere. */
	vistoDelleAi = $state<Record<string, number>>({});
	/** Le AI che dalla loro ultima volta si sono perse qualcosa: ciò che è successo intanto. Senza niente di nuovo, il menu non promette niente. */
	aiConNovita = $derived(
		Object.entries(this.vistoDelleAi)
			.filter(([chiave, visto]) => this.#haLavoratoAltri(visto + 1, this.messages.length, chiave))
			.map(([chiave]) => chiave)
	);
	/** Di quale AI è il modello in uso (`modelloInUso`): con un'altra AI non è il suo. */
	#modelloDi = $state<string | undefined>(undefined);
	/** Il passaggio a un'altra AI scelto e non ancora portato da una richiesta: la sua riga sta in fondo alla chat (#345). */
	passaggio = $state.raw<PassaggioInCorso | null>(null);
	#nPassaggi = 0;
	/** La scrittura del file che il passaggio ha avviato: la richiesta che lo porta la aspetta. */
	#preparazione: Promise<void> | undefined;
	/** La chat ha il suo file nel progetto (#345): da lì in poi si aggiorna a ogni turno. */
	#fileEsiste = false;
	// l'invio di un turno è in corso (l'id della sessione non è ancora tornato), e «Ferma» premuto nel frattempo
	#avvioInCorso = false;
	// la richiesta è stata data al trasporto (`send`) e aspetta che risponda: da qui un `interrupt` la segue, e non la precede
	#sendInCorso = false;
	#fermaInAttesa = false;
	// «Ferma e manda ora»: quando la persona lo ha chiesto (il messaggio comincia a sfumare) e quando il turno fermato si è chiuso (il suo passo comincia a sfumare)
	#passaggioDal = 0;
	#chiusoIl = 0;
	// la persona ha cambiato chat mentre l'AI lavorava (#382): la conversazione si smonta, il turno non ha più niente da dire
	#lasciata = false;
	/** La chat si è aperta con dei messaggi e senza che si sappia con quale AI: ha sempre ripreso con Claude (#195). */
	#senzaScelta = false;
	/** La richiesta che aspetta la preparazione del passaggio (#345): è il suo testo; una seconda richiesta in quell'attesa non parte. */
	#inAttesaDelPassaggio: string | undefined = undefined;
	#currentProjectDir: string | undefined;
	// #353: il punto di ripristino preso prima del turno in corso, e le cartelle per cui si è già detto che non c'è
	#puntoTurno: string | undefined;
	/**
	 * Il punto di ripristino del turno in corso (#387): la risposta lo ricorda solo a fine turno, ma la linea lo vuole subito
	 * per disegnare la figurina di com'era prima che l'AI cominciasse.
	 */
	puntoInCorso = $state<string | undefined>(undefined);
	/** Perché il turno in corso parte senza il punto di ripristino (la cartella è troppo grande), se è così. */
	#perchePunto: string | undefined;
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna
	#urlVisti = new Set<string>();
	#intervalTimer: ReturnType<typeof setInterval> | undefined;
	#phraseTimer: ReturnType<typeof setInterval> | undefined;
	// «Ferma» in corso (#78): la coda d'interruzione non è un errore.
	#interrupting = false;
	#interruptFallback: ReturnType<typeof setTimeout> | undefined;
	#prossimoAnnuncio = 0;
	/** Quante frasi di ogni blocco sono già state dette (non serve che sia reattivo). */
	#annunciate: Record<string, number> = {};
	/** Quando è arrivata l'ultima notizia dall'AI. */
	#ultimaNotizia = 0;

	constructor(p: PropsTurno, agganci: AgganciTurno = {}) {
		this.#chatId = untrack(() => p.chatKey ?? '');
		this.#p = p;
		this.#agganci = agganci;
		// Le chat di prima della #350 avevano un modello solo per tutta la vita, quello salvato: i loro messaggi lo
		// ricevono adesso, prima che la persona possa cambiarlo, così le righe «Da qui risponde …» partono giuste.
		const sceltaDiPrima = p.modelSel ? serializeSelection(p.modelSel) : undefined;
		this.messages = (p.initialMessages ?? []).map((m) => ({
			...m,
			...(m.scelta || !sceltaDiPrima ? {} : { scelta: sceltaDiPrima }),
			id: this.#nid(),
			// una richiesta di chiave che era aperta non c'è più: la CLI e il lato Rust che la tenevano sono finiti con l'app (#398)
			blocks: m.blocks.map((b) => ({
				...(b.kind === 'chiave' ? chiaveRiaperta(b) : b),
				id: this.#nid()
			}))
		}));
		this.#sessioni = sessioniDellaChat({
			sessioni: p.sessioni,
			sessionId: p.sessionId,
			modelSel: p.modelSel,
			messaggi: this.messages.length
		});
		this.aiUsate = Object.keys(this.#sessioni);
		this.vistoDelleAi = Object.fromEntries(
			Object.entries(this.#sessioni).map(([chiave, s]) => [chiave, s.visto])
		);
		this.#chiaveSessione = this.#chiaveUltima();
		this.#lastSessionId = this.#chiaveSessione
			? this.#sessioni[this.#chiaveSessione]?.sessionId
			: undefined;
		this.#fileEsiste = this.messages.some((x) => x.passaggio?.file);
		this.#currentProjectDir = p.projectDir;
		this.boundFolder = p.projectDir;
		// la scelta di una chat riaperta è quella dell'ultima domanda (se la persona ha lasciato la chat mentre partiva il passaggio, `modelSel` non è ancora
		// quello della domanda: la testata direbbe l'AI di prima e il messaggio dopo farebbe un passaggio non scelto); senza domande con la scelta, quella salvata
		this.chosenModelId =
			this.messages.findLast((x) => x.role === 'user' && x.scelta)?.scelta ?? sceltaDiPrima ?? '';
		// una chat antichissima (messaggi, ma né `modelSel` né la scelta di una domanda) ha sempre ripreso con Claude (#195): non con l'ultima AI scelta da chi apre l'app
		this.#senzaScelta = (this.messages.length > 0 || !!p.sessionId) && !this.chosenModelId;
		// il livello della chat (#417); una chat nuova riparte dall'ultimo scelto, se il suo modello lo ha
		this.livelloScelto =
			p.livello ?? (this.messages.length || p.sessionId ? '' : preferences.ultimoLivello);
		// il modello che ha risposto per ultimo, nelle chat riprese (#202)
		const ultimo = this.messages.findLast((m) => m.role === 'assistant' && m.modello)?.modello;
		if (ultimo) {
			this.modelloInUso = startupState.nomeDalleCli(ultimo) ?? nomeDelModello(ultimo);
			this.#modelloDi = this.#chiaveUltima();
		}
	}

	// ---------- Chi lavora: il menu dai canali attivi; fisso dopo il primo messaggio ----------

	// troppo vecchia (#378): nel menu, «da aggiornare», e non si sceglie
	#presenza = (cli: CliTutte, acceso: boolean): Presenza =>
		acceso && startupState.cliDetected(cli)
			? startupState.cliTroppoVecchia(cli)
				? 'da-aggiornare'
				: startupState.cliReady(cli) || 'da-collegare'
			: false;

	/**
	 * Gli account di una AI che ne ha più d'uno (#373), ciascuno con la sua presenza nel menu: pronto, da collegare (manca
	 * l'accesso), o assente finché non si sa (la sua sonda non ha ancora risposto). Spenta nelle Impostazioni o troppo vecchia,
	 * l'AI intera segue la presenza di sempre.
	 */
	#conti = (cli: CliTutte, acceso: boolean): ContoDelMenu[] | undefined => {
		if (!profili.piuDiUno(cli)) return undefined;
		const intera = this.#presenza(cli, acceso);
		return profili.conti(cli).map((c) => ({
			id: c.id,
			nome: c.nome,
			presenza:
				!intera || intera === 'da-aggiornare'
					? intera
					: c.stato === 'pronto'
						? true
						: c.stato === 'accesso'
							? 'da-collegare'
							: false
		}));
	};

	/** Gli account di ogni AI che ne ha più d'uno, per il menu (#373); niente per le altre. */
	#contiDelMenu = $derived.by(() => {
		const out: Partial<Record<CliTutte, ContoDelMenu[]>> = {};
		for (const cli of TUTTE_LE_CLI) {
			const acceso =
				cli === 'claude' ? preferences.channels.subscription : preferences.channels[cli];
			const c = this.#conti(cli, acceso);
			if (c) out[cli] = c;
		}
		return out;
	});

	/** Nel menu c'è ogni AI installata e accesa; quella senza accesso è «da collegare» (#351): si sceglie solo a mano. */
	modelOptions = $derived(
		buildModelOptions({
			subscription: this.#presenza('claude', preferences.channels.subscription),
			enabledModels: preferences.enabledModels,
			modelInfo: preferences.providerModels,
			keyedProviders: startupState.apiKeyed,
			modelli: startupState.modelli,
			clis: perOgniAltraCli((c) => this.#presenza(c, preferences.channels[c])),
			conti: this.#contiDelMenu
		})
	);
	/** La chat nuova riparte dall'AI usata l'ultima volta e, finché la sua sonda non risponde, aspetta (#351). */
	iniziale = $derived(
		sceltaIniziale(
			this.modelOptions,
			statoCanali({
				accesi: preferences.channels,
				sonde: startupState.clis,
				enabledModels: preferences.enabledModels,
				apiKeyed: startupState.apiKeyed,
				contiPronti: Object.fromEntries(TUTTE_LE_CLI.map((c) => [c, profili.alcunoPronto(c)]))
			}),
			preferences.ultimaAi
		)
	);
	/** Dopo il primo messaggio la chat resta con la sua AI, ma il modello si cambia fra i suoi (#350). */
	aiFissa = $derived(this.messages.length > 0);
	/** Scelta a mano nel menu di questa chat: vale anche se l'AI è «da collegare». */
	sceltaAMano = $derived(this.modelOptions.some((o) => o.id === this.chosenModelId));
	selectedModelId = $derived.by(() => {
		const modelSel = this.#p.modelSel;
		return this.aiFissa && this.chosenModelId
			? this.chosenModelId
			: this.aiFissa && modelSel
				? serializeSelection(modelSel)
				: this.aiFissa && this.#senzaScelta
					? 'sub:default'
					: this.sceltaAMano
						? this.chosenModelId
						: this.iniziale.id;
	});
	attende = $derived(this.aiFissa || this.sceltaAMano ? null : this.iniziale.attende);
	/** In attesa della sonda si mostra già l'AI che si sta controllando, non un'altra. */
	selezione = $derived(
		parseSelection(this.selectedModelId) ??
			(this.attende ? parseSelection(`${this.attende}:default`) : null)
	);
	/**
	 * La chat è di un account aggiunto che non c'è più (#373, C29): resta da leggere, come per un'AI ritirata, e per andare
	 * avanti si apre una chat nuova (la conversazione vive nella cartella di quell'account). Solo quando l'elenco degli
	 * account è stato letto: finché non si sa, la chat non si chiude a nessuno.
	 */
	senzaAccountQui = $derived.by(() => {
		const sel = this.selezione;
		const account = accountDellaScelta(sel);
		const cli = cliDellaScelta(sel);
		return (
			this.aiFissa &&
			!!account &&
			!!cli &&
			profili.elenchi[cli] !== undefined &&
			!profili.esiste(cli, account)
		);
	});
	/** Senza AI pronte la chat nuova non ne ha una: lo si dice, invece di ripiegare su Claude. */
	ai = $derived(!this.aiFissa && !this.selezione ? NESSUNA : identita(this.selezione));
	/** Chi scrive nel registro (D23): il nome del programma per una CLI («Claude Code»), se no il nome dell'AI. */
	get #origine(): string {
		const cli = cliDellaScelta(this.selezione);
		return cli ? ricetta(cli).presentation.productName : this.ai.nome;
	}
	attesa = $derived(this.attende ? m.chat_turno_controllo({ nome: this.ai.nome }) : '');
	opzioneScelta = $derived(this.modelOptions.find((o) => o.id === this.selectedModelId));

	// ---------- Il livello di ragionamento (#417): quelli che la CLI dice per il modello scelto ----------

	/** Il livello scelto a mano per questa chat; vuoto = Automatico. */
	livelloScelto = $state('');
	/** I livelli del modello scelto, come li ha detti la CLI (vuoto = il controllo non c'è), e quello di serie se lo dice. */
	livelliDelModello = $derived.by((): { livelli: readonly string[]; predefinito?: string } => {
		const sel = this.selezione;
		const cli = cliDellaScelta(sel);
		if (!sel || !cli || sel.channel === 'api') return { livelli: [] };
		return startupState.livelliDi(cli, sel.model, accountDellaScelta(sel));
	});
	/** Quelli che si mostrano: i livelli di ragionamento fra quelli che la CLI dice (non `ultra`, `persistent`…: `chat/livelli.ts`). */
	livelliMostrati = $derived(livelliDiRagionamento(this.livelliDelModello.livelli));
	/** Il livello che parte: quello scelto se il modello lo ha, se no Automatico (`default`). */
	livello = $derived(
		this.livelloScelto && this.livelliDelModello.livelli.includes(this.livelloScelto)
			? this.livelloScelto
			: 'default'
	);

	/**
	 * Il livello che il turno che parte porta con la sua domanda (#417): quello con cui parte, se non è «Decide l'AI», e, se il livello scelto
	 * non c'era nel modello (cambiato dopo la scelta), il livello di serie che la CLI dice per questo modello: la riga «Da qui risponde …» lo dice.
	 */
	#livelloDelTurno(): Pick<UiMessage, 'livello' | 'livelloDiSerie'> {
		const serie = livelliDiRagionamento(
			this.livelliDelModello.predefinito ? [this.livelliDelModello.predefinito] : []
		)[0];
		const perso =
			this.livelloScelto && !this.livelliDelModello.livelli.includes(this.livelloScelto);
		return {
			...(this.livello !== 'default' ? { livello: this.livello } : {}),
			...(perso && serie ? { livelloDiSerie: serie } : {})
		};
	}

	/** Una scelta dal menu del livello: vale dal messaggio dopo, si salva con la chat e fa da partenza alle chat nuove. */
	scegliLivello = (livello: string): void => {
		if (livello !== 'default' && !this.livelliDelModello.livelli.includes(livello)) return;
		this.livelloScelto = livello === 'default' ? '' : livello;
		this.#p.onLivello?.(livello);
		preferences.setUltimoLivello(livello);
	};
	modello = $derived(
		this.opzioneScelta
			? nomeModello(this.opzioneScelta)
			: this.selezione
				? nomeDellaScelta(this.selezione)
				: m.chat_modello_automatico()
	);

	/**
	 * Il modello che sta rispondendo davvero, in parole («Opus 5.5»): la CLI lo dice appena comincia il turno, e resta
	 * quello dell'ultima risposta finché non ne arriva un altro (#202). Vuoto finché non si sa, o se la CLI non lo dice.
	 */
	modelloInUso = $state('');
	/**
	 * Lo stesso, ma solo con «Automatico»: scegliendo un modello a mano si sa già chi risponde, ed è con «Automatico»
	 * che la CLI decide da sé e la persona non ha altro modo di saperlo (#202).
	 */
	modelloAutomatico = $derived.by(() => {
		const sel = this.selezione;
		const automatico =
			(sel?.channel === 'subscription' || sel?.channel === 'cli') && sel.model === 'default';
		if (!automatico) return '';
		// il modello in uso è quello dell'AI che ha risposto per ultima (#345): con un'altra AI non è il suo («Antigravity … ora risponde Sonnet 5.5»); tornando a
		// un'AI già usata si ritrova il modello della sua ultima risposta
		const chiave = chiaveAi(sel);
		if (this.#modelloDi === chiave) return this.modelloInUso;
		const sua = this.messages.findLast(
			(x) =>
				x.role === 'assistant' &&
				!!x.modello &&
				chiaveAi(x.scelta ? parseSelection(x.scelta) : null) === chiave
		)?.modello;
		return sua ? (startupState.nomeDalleCli(sua) ?? nomeDelModello(sua)) : '';
	});

	/**
	 * Una chat salvata con una CLI ritirata (Gemini, #359) resta da leggere: al posto del campo per scrivere si dice
	 * perché non si può continuare, e si va avanti con chi l'ha sostituita, in una chat nuova (la conversazione vive
	 * nella vecchia CLI). Il pulsante segue lo stato del successore: pronto, da collegare, o non installato.
	 */
	ritirataQui = $derived(
		this.aiFissa && this.selezione?.channel === 'cli' ? ritirata(this.selezione.cli) : undefined
	);
	successore = $derived.by(() => {
		const r = this.ritirataQui;
		if (!r) return null;
		const s = r.successore;
		const acceso = s === 'claude' ? preferences.channels.subscription : preferences.channels[s];
		return { cli: s, nome: ricetta(s).displayName, presenza: this.#presenza(s, acceso) };
	});
	continuaColSuccessore = (): void => {
		const s = this.successore;
		if (!s) return;
		if (s.presenza === 'da-collegare') {
			ui.apriCollega(s.cli);
		} else if (s.presenza) {
			preferences.setUltimaAi(sceltaDellaCli(s.cli));
			this.#p.onNuovaChat?.();
		} else {
			// il successore non c'è sul computer: la chat resta da rileggere e si apre una chat nuova, da cui scegliere un'altra AI
			// (C23: «Apri una chat nuova»; prima apriva le Impostazioni)
			this.#p.onNuovaChat?.();
		}
	};

	/**
	 * L'AI di un turno (#345): quella con cui è partita la sua domanda, non quella che la chat userà adesso. Con un'altra AI nella stessa
	 * chat ogni turno ricorda la sua: «Claude si è fermato» resta di Claude anche quando poi lavora Codex. Senza scelta (le chat di prima del
	 * #350) è quella di adesso.
	 */
	aiDelTurno = (domanda?: UiMessage, risposta?: UiMessage): ReturnType<typeof identita> => {
		const scelta = domanda?.scelta ?? risposta?.scelta;
		const sel = scelta ? parseSelection(scelta) : null;
		return sel ? identita(sel) : this.ai;
	};
	/** La scelta di un turno: la CLI e l'account con cui lavorava, per l'accesso e per il limite. */
	sceltaDelTurno = (domanda?: UiMessage, risposta?: UiMessage): ModelSelection | null => {
		const scelta = domanda?.scelta ?? risposta?.scelta;
		return (scelta ? parseSelection(scelta) : null) ?? this.selezione;
	};

	/** Un'AI troppo vecchia toccata nel menu (#378): non si sceglie; un avviso dice perché e porta a come si aggiorna. */
	daAggiornare = (cli: CliTutte): void => {
		const p = ricetta(cli).presentation;
		const detect = startupState.clis[cli]?.detect;
		avvisa(
			m.chat_turno_da_aggiornare({ nome: p.productName }),
			detect ? fraseTroppoVecchia(p.productName, detect) : undefined,
			{
				dura: 9000,
				azione: { nome: m.chat_turno_come_si_aggiorna(), fa: () => apriNelBrowser(p.installUrl) }
			}
		);
	};

	/**
	 * Una scelta dal menu del modello. Prima del primo messaggio si sceglie qualunque AI. Dopo, un modello della stessa AI vale
	 * dal messaggio successivo e si salva con la chat (#350). Un'altra AI, o un altro account, no: la chat continua con lei (#345).
	 * La scelta vale dalla richiesta dopo (durante un turno, dopo il turno); l'AI nuova riceve la chat fin qui con quella richiesta
	 * (`passaggio.ts`), e la riga nel punto del cambio lo dice. Resta com'è solo la chat di una CLI ritirata (#359) o di un account
	 * tolto (#373): si legge e basta, e per andare avanti si apre una chat nuova.
	 */
	scegliModello = (id: string): void => {
		const sel = parseSelection(id);
		if (!sel) return;
		const ultima = this.#chiaveUltima();
		if (this.aiFissa && ultima && chiaveAi(sel) !== ultima) {
			if (this.ritirataQui || this.senzaAccountQui) {
				preferences.setUltimaAi(id);
				this.#p.onNuovaChat?.();
				return;
			}
			// scegliere un'AI dalla sua riga del menu è scegliere la sua prima voce (Automatico): se la chat l'ha già usata, si torna al modello che aveva
			// (giudizio dell'app, 12: Opus per Claude, un'altra AI, e di nuovo Claude rispondeva con «Automatico»)
			const chiaveNuova = chiaveAi(sel);
			const primaVoce = this.modelOptions.find((o) => chiaveAi(o.selection) === chiaveNuova)?.id;
			const sua = this.#ultimaSceltaDi(chiaveNuova);
			const generica = id === primaVoce || (sel.channel !== 'api' && sel.model === 'default');
			this.#passa(sua && generica ? sua : id, sel);
			return;
		}
		// la stessa AI di prima (anche se se n'era scelta un'altra e non si è mandato niente): il modello si cambia dal messaggio dopo. Il passaggio non
		// parte e si annulla: dire «riceve ciò che è successo intanto» quando non è successo niente sarebbe falso (decisione sul giudizio dell'app, 1). La riga
		// esce (con un movimento: lo fa la schermata) e chi ascolta sente chi risponde da qui, con le parole del cambio di modello
		const ora = parseSelection(this.selectedModelId);
		const annullato = this.passaggio !== null && this.aiFissa;
		this.passaggio = null;
		this.#aggiornaModo(); // tornata l'AI che lavora, ciò che si scrive di nuovo è per lei
		this.chosenModelId = id;
		if (annullato)
			this.annuncia(
				m.chat_turno_annuncio_da_qui_risponde({
					chi: `${identita(sel).nome}, ${this.#modelloDellaScelta(id)}`
				})
			);
		if (this.aiFissa) this.#p.onModelSel?.(sel);
		// prima del primo messaggio l'account scelto lo dice una frase viva (C28, P19): nel menu il fuoco torna sul comando, che ha il nome
		// nuovo, ma non lo dice nessuno a chi non lo guarda. Solo se cambia l'account della stessa AI, e solo dove se ne nomina uno. Dopo il
		// primo messaggio un altro account è un passaggio (#345), e lo dice l'annuncio del cambio.
		const cli = cliDellaScelta(sel);
		if (
			!this.aiFissa &&
			ora &&
			cli &&
			cli === cliDellaScelta(ora) &&
			accountDellaScelta(ora) !== accountDellaScelta(sel)
		) {
			const nuovo = identita(sel);
			if (nuovo.account)
				this.annuncia(m.chat_turno_ai_con_account({ nome: nuovo.nome, account: nuovo.account }));
		}
	};

	// ---------- Un'altra AI nella stessa chat (#345) ----------

	/** La scelta con cui la chat ha lavorato per ultima: quella dell'ultima domanda, o il modello fissato sulla chat. */
	#sceltaUltima(): string {
		const dalleDomande = this.messages.findLast((x) => x.role === 'user' && x.scelta)?.scelta;
		return (
			dalleDomande ??
			(this.#p.modelSel ? serializeSelection(this.#p.modelSel) : this.selectedModelId)
		);
	}
	/** L'ultima scelta (AI e modello) con cui la chat ha lavorato con un'AI, se l'ha già usata. */
	#ultimaSceltaDi(chiave: string): string | undefined {
		return this.messages.findLast(
			(x) => x.role === 'user' && !!x.scelta && chiaveAi(parseSelection(x.scelta)) === chiave
		)?.scelta;
	}
	/** La chiave dell'AI con cui la chat ha lavorato per ultima; `undefined` per una chat che non ha ancora cominciato. */
	#chiaveUltima(): string | undefined {
		const scelta = this.messages.findLast((x) => x.role === 'user' && x.scelta)?.scelta;
		const sel = (scelta ? parseSelection(scelta) : null) ?? this.#p.modelSel;
		if (sel) return chiaveAi(sel);
		// una chat vecchissima, senza scelta né modello, ha sempre ripreso con Claude (#195)
		return this.messages.length || this.#p.sessionId ? 'sub' : undefined;
	}
	/** La chiave dell'AI di un messaggio: la sua scelta; senza, quella della chat di prima (il suo `modelSel`, o Claude: #195). */
	#chiaveDelMessaggio(x: UiMessage): string {
		const sel = x.scelta ? parseSelection(x.scelta) : null;
		return chiaveAi(sel ?? this.#p.modelSel ?? { channel: 'subscription', model: 'default' });
	}
	/**
	 * Fra i messaggi `da` (compreso) e `a` (escluso) ce n'è di un'altra AI? Un'AI che torna riceve solo ciò che è successo intanto: se dopo la sua ultima volta ci sono
	 * soltanto messaggi suoi (la risposta lasciata a metà quando si è cambiato chat), non ha perso niente, e né la nota né il menu dicono il contrario.
	 */
	#haLavoratoAltri(da: number, a: number, chiave: string): boolean {
		return this.messages
			.slice(Math.max(da, 0), a)
			.some((x) => this.#chiaveDelMessaggio(x) !== chiave);
	}
	/** L'AI di una carta (la sua CLI e il suo account) non è più quella con cui la chat lavora adesso. */
	#cambiata(cli: string, account: string | null): boolean {
		const sel = this.selezione;
		if (!sel) return false;
		const questa = cliDellaScelta(sel);
		// con un'AI senza CLI (OpenRouter, Lumo: il canale API) la carta di una CLI non è più di chi lavora
		return !questa || questa !== cli || (accountDellaScelta(sel) ?? null) !== account;
	}
	/** Il nome di un'AI da una scelta, con l'account dove ce n'è più d'uno: «Claude», «Claude · lavoro@studio.it». */
	#nomeDi(scelta: string): string {
		return nomeConAccount(identita(parseSelection(scelta)));
	}
	/** Si può scrivere il file della chat: la chat ha una cartella di progetto, e c'è chi lo scrive (l'app, o la prova). */
	#puoScrivere(): boolean {
		return !!this.#currentProjectDir && (!!this.#p.scriviFile || inTauri());
	}
	/** Il menu mostra la scelta fatta anche mentre il passaggio non è finito (la testata cambia dopo). */
	sceltoNelMenu = $derived(
		this.passaggio && this.passaggio.stato !== 'non-riuscito'
			? this.passaggio.a
			: this.selectedModelId
	);

	/** Il passaggio comincia: durante un turno aspetta che finisca, se no prepara la chat per l'AI nuova. */
	#passa(id: string, sel: ModelSelection): void {
		const p: PassaggioInCorso = {
			n: ++this.#nPassaggi,
			a: id,
			da: this.#sceltaUltima(),
			stato: this.streaming ? 'dopo-turno' : 'prepara',
			at: Date.now(),
			ritorno: !!this.#sessioni[chiaveAi(sel)],
			file: this.#puoScrivere()
		};
		this.passaggio = p;
		this.#aggiornaModo(); // durante un turno ciò che si scrive adesso aspetta la fine del turno: l'invito del campo lo dice
		if (p.stato === 'dopo-turno') {
			this.annuncia(
				m.chat_cambio_annuncio_dopo_il_turno({
					da: this.#nomeDi(p.da),
					chi: identita(sel).nome
				})
			);
			return;
		}
		this.#preparazione = this.#prepara(p);
	}

	/** La riga del passaggio, come la dice la schermata: chi risponde da qui, e che cosa ha ricevuto. */
	#rigaDel(p: Pick<PassaggioInCorso, 'a' | 'ritorno' | 'file' | 'at'>): RigaCambioAi {
		const sel = parseSelection(p.a);
		const chi = identita(sel);
		return {
			chi: chi.nome,
			account: chi.account,
			modello: this.#modelloDellaScelta(p.a),
			ritorno: p.ritorno,
			file: p.file,
			at: p.at
		};
	}
	/** Il nome del modello di una scelta, come lo dice il menu; con «Automatico» quello che la CLI mette al suo posto, se lo sa. */
	#modelloDellaScelta(scelta: string): string {
		const sel = parseSelection(scelta);
		if (!sel) return '';
		const o = this.modelOptions.find((x) => x.id === scelta);
		if (sel.channel !== 'api' && sel.model === 'default') {
			const cli = cliDellaScelta(sel);
			const scelto =
				cli && sel.channel !== 'subscription'
					? startupState.modelloDiAutomatico(cli as CliTutte, accountDellaScelta(sel))
					: undefined;
			return scelto?.nome ?? m.chat_modello_automatico();
		}
		return o ? nomeModello(o) : nomeDellaScelta(sel);
	}

	/** Prepara la chat per l'AI nuova: scrive il file, poi la testata passa a lei e la riga lo dice. Se non riesce, la chat resta com'era. */
	async #prepara(p: PassaggioInCorso): Promise<void> {
		let conFile = p.file;
		try {
			// la cartella spostata o cancellata con l'app aperta (#426): il file non si scrive (fallirebbe, e «Riprova» non potrebbe riuscire); lo dice la richiesta
			// dopo, con la scheda della cartella che non c'è più
			const cartella = this.#currentProjectDir;
			if (conFile && cartella && !(await cartellaCe(cartella))) conFile = false;
			if (conFile) await this.#scriviIlFile();
		} catch (e) {
			if (this.passaggio?.n === p.n) this.#nonRiuscito(p, 'file', e);
			return;
		}
		if (this.passaggio?.n !== p.n) return;
		this.passaggio = { ...p, file: conFile, stato: 'fatto' };
		if (conFile) this.#fileEsiste = true;
		this.chosenModelId = p.a;
		this.annuncia(annuncioDelCambio(this.#rigaDel(p)));
	}

	/** Il passaggio non è riuscito: la chat resta all'AI di prima, testata e menu compresi, e la riga dice perché con «Riprova». */
	#nonRiuscito(p: PassaggioInCorso, motivo: 'parte' | 'file', errore: unknown): void {
		const sel = parseSelection(p.a);
		const chi = identita(sel).nome;
		const da = this.#nomeDi(p.da);
		const vero =
			errore instanceof Error ? errore.message : typeof errore === 'string' ? errore : '';
		const registro = registraErrore(
			motivo === 'parte' ? chi : this.#p.progetto?.() || this.#p.titolo?.() || chi,
			motivo === 'parte'
				? m.chat_cambio_non_parte({ chi, da })
				: conLaD(m.chat_cambio_file_non_scritto({ chi, da }), chi),
			vero
		);
		this.chosenModelId = p.da;
		this.passaggio = { ...p, stato: 'non-riuscito', motivo, registro };
		this.annuncia(
			conLaD(
				m.chat_cambio_annuncio_errore({
					chi,
					da,
					motivo:
						motivo === 'parte'
							? m.chat_cambio_non_parte_motivo()
							: m.chat_cambio_file_non_scritto_motivo()
				}),
				chi
			)
		);
	}

	/**
	 * La richiesta che portava la chat a un'altra AI non è partita (il file non si scrive, l'AI non parte): la domanda torna nel campo
	 * (la persona non deve riscriverla), la chat resta con l'AI di prima, sessione compresa, e la riga dice perché con «Riprova» (#345).
	 */
	#rinuncia(
		motivo: 'parte' | 'file',
		errore: unknown,
		c: {
			prompt: string;
			images: ImageAttachment[];
			docs: DocAttachment[];
			/** C'erano parti della pagina indicate con la richiesta. */
			parti: boolean;
			da: string;
			prima: { id: string | undefined; chiave: string | undefined };
			a: string;
		}
	): void {
		const domanda = this.messages.at(-1);
		if (domanda?.role === 'user') this.messages.pop();
		// la schermata è stata lasciata mentre la richiesta si preparava: non scrive nel campo di un'altra chat. Il testo torna nella bozza della sua; ciò che la chat teneva resta salvato con lei
		if (this.#smontata) {
			if (c.prompt)
				this.#p.onRestituisci?.(this.#chatId, [{ id: crypto.randomUUID(), testo: c.prompt }]);
			this.#lastSessionId = c.prima.id;
			this.#chiaveSessione = c.prima.chiave;
			this.#avvioInCorso = false;
			this.#sendInCorso = false;
			this.#fermaInAttesa = false;
			this.#persisti();
			return;
		}
		// ciò che la chat teneva (scritto mentre la richiesta si preparava) non resta «in attesa» senza un turno: torna nel campo, dopo la richiesta che non è partita, nell'ordine in cui era
		// stato scritto (#396, sesto giro)
		const tenuti = this.messaggiInAttesa.some((x) => x.chi === 'chat' && x.stato !== 'presa');
		// la richiesta torna subito nella bozza della sua chat (non fra `RITARDO_BOZZE_MS`): se l'app muore adesso non si perde
		if (c.prompt)
			this.#p.onRestituisci?.(this.#chatId, [{ id: crypto.randomUUID(), testo: c.prompt }]);
		this.#fermaInAttesa = false;
		if (tenuti) {
			this.#turnHadError = true;
			this.#sistemaLeAttese();
		}
		// tutto ciò che la richiesta portava torna dov'era: il testo, le immagini, i documenti allegati e le parti della pagina indicate. Come ogni testo che torna nel campo: prima di ciò che c'è già
		// (e dopo di lui ciò che la chat teneva), lo stesso ordine nella bozza della chat e nel campo
		composerDraft.set(c.prompt, c.images, c.docs, {
			prima: true,
			n: c.prompt ? 1 : 0,
			gruppo: 'rinuncia',
			avviso: tenuti ? composerDraft.avviso : '',
			...(tenuti && composerDraft.avvisoDi ? { avvisoDi: composerDraft.avvisoDi } : {})
		});
		if (c.parti) this.#agganci.rimettiLeParti?.();
		this.#lastSessionId = c.prima.id;
		this.#chiaveSessione = c.prima.chiave;
		this.#avvioInCorso = false;
		this.#fermaInAttesa = false;
		this.#puntoTurno = undefined;
		this.puntoInCorso = undefined;
		if (this.streaming) turnoFinisce();
		this.streaming = false;
		this.paused = false;
		this.#buffer = [];
		this.#stopInterval();
		this.#stopPhrases();
		this.#persisti();
		this.version++;
		const sel = parseSelection(c.a);
		this.#nonRiuscito(
			{
				n: ++this.#nPassaggi,
				a: c.a,
				da: c.da,
				stato: 'prepara',
				at: Date.now(),
				ritorno: !!(sel && this.#sessioni[chiaveAi(sel)]),
				file: this.#puoScrivere()
			},
			motivo,
			errore
		);
	}

	/** La sessione di un'AI della chat: l'id con cui riprende e fin dove ha visto la chat (#345). Lo ricorda la chat, per chiave d'AI. */
	#registraSessione(chiave: string, sessionId: string | undefined, visto: number): void {
		// «fin dove ha visto» non torna indietro: la risposta può finire (e dirlo) prima che l'invio abbia l'id della sessione. Se il turno è già
		// finito, quando la sessione si registra, l'AI ha visto tutto ciò che c'è (la sua risposta compresa)
		const sessione: SessioneAi = {
			...(sessionId ? { sessionId } : {}),
			visto: Math.max(
				this.#sessioni[chiave]?.visto ?? -1,
				visto,
				this.streaming ? -1 : this.messages.length - 1
			)
		};
		this.#sessioni[chiave] = sessione;
		this.vistoDelleAi = { ...this.vistoDelleAi, [chiave]: sessione.visto };
		if (!this.aiUsate.includes(chiave)) this.aiUsate = [...this.aiUsate, chiave];
		this.#p.onSessione?.(chiave, { ...sessione });
	}

	/** «Riprova» sulla riga del passaggio non riuscito: la stessa riga torna «Preparo la chat…» e poi fatta, o di nuovo l'errore. */
	riprovaIlPassaggio = (): void => {
		const p = this.passaggio;
		const sel = p ? parseSelection(p.a) : null;
		if (!p || !sel || p.stato !== 'non-riuscito') return;
		this.annuncia(m.chat_cambio_annuncio_riprova({ chi: identita(sel).nome }));
		const { motivo: _motivo, registro: _registro, ...resto } = p;
		const nuovo: PassaggioInCorso = {
			...resto,
			riprova: true,
			stato: this.streaming ? 'dopo-turno' : 'prepara',
			ritorno: !!this.#sessioni[chiaveAi(sel)],
			file: this.#puoScrivere()
		};
		this.passaggio = nuovo;
		if (nuovo.stato === 'prepara') this.#preparazione = this.#prepara(nuovo);
	};

	/** La riga del passaggio per la schermata, finché la domanda che lo porta non c'è: `null` se non c'è niente da dire. */
	rigaDelPassaggio = $derived.by(() => {
		const p = this.passaggio;
		return p ? { passaggio: p, riga: this.#rigaDel(p), da: this.#nomeDi(p.da) } : null;
	});

	/** La frase della riga, in parole semplici (senza il grassetto): per il file, la storia, il lettore di schermo. */
	frasePlainDelCambio = (r: RigaCambioAi): string => fraseDelCambio(r);

	/**
	 * Il file della chat, riscritto con tutto quello che c'è fino a qui. `undefined` se la chat non ha una cartella di progetto
	 * (niente file: la riga lo dice). Torna il percorso intero del file.
	 */
	async #scriviIlFile(): Promise<string | undefined> {
		const cartella = this.#currentProjectDir;
		if (!cartella) return undefined;
		const scrivi = this.#p.scriviFile ?? scriviFileDellaChat;
		const nome = nomeDelFile(this.#p.titolo?.() ?? '', this.#p.chatKey ?? '');
		const contenuto = fileDellaChat($state.snapshot(this.messages), {
			titolo: this.#p.titolo?.() ?? '',
			cartella: this.#p.progetto?.() ?? '',
			chi: (r) => this.#chiHaRisposto(r),
			cambio: (d) => {
				const idx = this.messages.findIndex((x) => x.id === d.id);
				const c = idx >= 0 ? this.cambioDiModello(idx) : null;
				return c?.ai
					? {
							frase: fraseDelCambio(c.ai),
							ricevuto: ricevutoInParole(ricevutoDi(c.ai)),
							at: c.ai.at ?? d.at ?? 0
						}
					: null;
			}
		});
		// la chiave è il pezzo dell'id nel nome: il lato Rust ci riconosce il file di prima e, se il titolo è cambiato, lo rinomina invece di lasciarlo
		await scrivi(cartella, nome, contenuto, idDelFile(this.#p.chatKey ?? ''));
		return `${cartella.replace(/[\\/]+$/, '')}/${percorsoDelFile(nome)}`;
	}
	/**
	 * Per «Apri la chat salvata»: il file si riscrive prima di aprirlo, così dice tutto fino a questo momento. Torna il percorso
	 * intero, o `undefined` se non si può (la schermata non apre niente).
	 */
	aggiornaIlFile = async (): Promise<string | undefined> => {
		if (!this.#puoScrivere()) return undefined;
		try {
			return await this.#scriviIlFile();
		} catch (e) {
			this.annuncia(m.chat_cambio_file_non_scritto_motivo());
			registraErrore(
				this.#p.progetto?.() || this.ai.nome,
				m.chat_cambio_file_non_scritto_motivo(),
				String(e)
			);
			return undefined;
		}
	};
	/** Chi ha scritto una risposta, per il file e per la nota all'AI nuova: «Claude (Opus 5.5)». */
	#chiHaRisposto(r: UiMessage): string {
		const sel = r.scelta ? parseSelection(r.scelta) : null;
		const chi = identita(sel ?? this.selezione);
		return nomeConModello(nomeConAccount(chi), this.modelloDellaRisposta(r));
	}

	/** Il nome del modello di una risposta: quello che ha detto la CLI, se l'ha detto; se no quello scelto. */
	modelloDellaRisposta = (msg: UiMessage): string => {
		if (msg.modello) return nomeDelModello(msg.modello);
		const sel = msg.scelta ? parseSelection(msg.scelta) : null;
		if (!sel) return this.modello;
		const o = this.modelOptions.find((x) => x.id === msg.scelta);
		return o ? nomeModello(o) : nomeDellaScelta(sel);
	};

	/**
	 * La riga «Da qui risponde …» (#350): sopra la domanda con cui comincia un modello diverso da quello della domanda
	 * prima. Con Automatico il modello lo sceglie la CLI, e lo si dice così.
	 */
	cambioDiModello = (
		i: number
	): {
		frase: string;
		chi: string;
		annuncio: string;
		livello?: string;
		ai?: RigaCambioAi;
	} | null => {
		const cambio = cambioFra(this.messages, i);
		if (!cambio) return null;
		const sel = parseSelection(cambio.a);
		if (!sel) return null;
		// un'altra AI o un altro account (#345): la riga a due livelli, con ciò che la domanda ha salvato di quel passaggio
		const daSel = parseSelection(cambio.da);
		if (daSel && chiaveAi(daSel) !== chiaveAi(sel)) {
			const domanda = this.messages[i];
			const risposta = this.messages.slice(i + 1).find((x) => x.role === 'assistant');
			const chi = identita(sel);
			const automatico = sel.channel !== 'api' && sel.model === 'default';
			const salvato = domanda?.passaggio;
			const ai: RigaCambioAi = {
				chi: salvato?.chi ?? chi.nome,
				account: salvato ? salvato.account : chi.account,
				// il nome che la riga diceva quando è nata, com'era: «Automatico» resta «Automatico» (non diventa il modello che ha risposto) e «GPT-6.3-Astra» non
				// diventa «gpt-6.3-astra» in una chat riaperta prima che le CLI dicano i loro modelli. Senza (una domanda di prima) lo si ricava
				modello:
					salvato?.modello ??
					(automatico && risposta?.modello
						? this.modelloDellaRisposta(risposta)
						: this.#modelloDellaScelta(cambio.a)),
				ritorno: !!domanda?.passaggio?.ritorno,
				file: !!domanda?.passaggio?.file,
				at: domanda?.passaggio?.at ?? domanda?.at
			};
			return { frase: fraseDelCambio(ai), chi: chi.nome, annuncio: annuncioDelCambio(ai), ai };
		}
		const o = this.modelOptions.find((x) => x.id === cambio.a);
		const quale = o ? nomeModello(o) : nomeDellaScelta(sel);
		// «Automatico» si riconosce dalla scelta ('default'), non dalla parola: cambia con la lingua
		if (sel.channel !== 'api' && sel.model === 'default') {
			const chi = identita(sel).nome;
			return {
				frase: m.chat_turno_da_qui_il_modello_lo_sceglie(),
				chi,
				annuncio: m.chat_turno_annuncio_da_qui_il_modello_lo_sceglie({ chi })
			};
		}
		// il livello scelto non c'era nel modello nuovo e la CLI dice quello di serie: lo dice la riga, e il lettore di schermo la sente (#417, M3)
		const domanda = this.messages[i];
		const prima = this.messages.slice(0, i).findLast((x) => x.role === 'user' && x.scelta);
		if (domanda?.livelloDiSerie && prima?.livello) {
			const livello = nomeLivello(domanda.livelloDiSerie);
			return {
				frase: m.chat_turno_da_qui_risponde(),
				chi: quale,
				livello,
				annuncio: m.chat_turno_da_qui_risponde_livello({ chi: quale, livello })
			};
		}
		return {
			frase: m.chat_turno_da_qui_risponde(),
			chi: quale,
			annuncio: m.chat_turno_annuncio_da_qui_risponde({ chi: quale })
		};
	};

	// La graffetta: che cosa legge ogni CLI lo dice la sua ricetta (`media`, provato una per una,
	// tools/prova-immagini-cli.sh; oggi solo opencode non legge le immagini).
	canAttach = $derived.by(() => {
		const sel = this.selezione;
		if (!sel) return true;
		if (sel.channel === 'cli')
			return !ritirata(sel.cli) && ricetta(sel.cli).media.images !== 'none';
		if (sel.channel !== 'api') return true;
		return modelAcceptsImages('api', sel.provider, sel.modelId);
	});
	canAttachPdf = $derived.by(() => {
		const sel = this.selezione;
		if (!sel) return true;
		if (sel.channel === 'cli')
			return !ritirata(sel.cli) && ricetta(sel.cli).media.documents !== 'none';
		if (sel.channel !== 'api') return true;
		return modelAcceptsPdf('api', sel.provider, sel.modelId);
	});

	contesto = $derived(
		this.contextUsed > 0
			? contestoInParole(this.contextUsed, this.contextWindow, this.selezione)
			: null
	);
	ultimaRisposta = $derived(this.messages.findLast((m) => m.role === 'assistant')?.id);
	/**
	 * La domanda a cui l'AI aspetta la risposta (#356): l'ultima cosa della chat è una sua risposta che chiede, e non sta
	 * lavorando. Appena la persona scrive, non c'è più. `null` se non aspetta niente.
	 */
	domandaInSospeso = $derived.by((): DomandaDelTurno | null => {
		const ultimo = this.messages.at(-1);
		return !this.streaming && ultimo?.role === 'assistant' ? chiede(ultimo) : null;
	});
	ultimaDomanda = $derived(this.messages.findLast((m) => m.role === 'user')?.at);
	/**
	 * La cartella della chat per le risposte: anche quella nuova, creata al primo invio (la pillola della home conosce solo
	 * quella scelta prima; senza, «1 file cambiato .» restava senza cartella, 03/11/2026).
	 */
	cartellaChat = $derived.by(() => this.boundFolder ?? this.#p.projectDir);

	// ---------- La cartella: un progetto della persona, una nuova, o una che c'è già (#194) ----------
	apriCartella = async (): Promise<void> => {
		const p = await this.#p.onPickFolder?.();
		if (p) {
			this.boundFolder = p;
			this.#currentProjectDir = p;
		}
	};
	scegliCartella = (c: string): void => {
		this.boundFolder = c || undefined;
		this.#currentProjectDir = c || undefined;
		this.#p.onScegliCartella?.(c);
	};

	// L'anteprima che si aggancia da sola al server avviato dall'agente: zero token, si legge il flusso.
	#annusa(testo: string): void {
		const onLocalServer = this.#p.onLocalServer;
		if (!onLocalServer) return;
		const url = detectLocalUrl(testo);
		if (!url || this.#urlVisti.has(url)) return;
		this.#urlVisti.add(url);
		onLocalServer(url);
	}

	// ---------- Il legame con il resto della finestra ----------

	/**
	 * Da chiamare mentre la schermata nasce: l'agente al lavoro per tutta la finestra (il risonatore della barra, il punto
	 * della chat), i messaggi all'Attività, chi lavora, e i comandi del ritorno per la storia della chat.
	 */
	collega(): void {
		$effect(() => {
			ui.agenteLavora = this.streaming;
		});
		// La cartella data alla chat da fuori, dopo che la conversazione è nata (#426, la giornata tipo, 17/12/2026): con
		// `reasonance .` la cartella arriva quando la chat vuota è già sullo schermo (`Finestra.apriDaFuori` la scrive nella
		// chat, la conversazione non rinasce). La testata la diceva, ma il primo invio chiedeva «Come chiamo la cartella?» e il
		// lavoro finiva in una cartella nuova. Finché la chat non ha messaggi, la sua cartella è quella della chat.
		// … e se la cartella le viene tolta (#426, «I tuoi progetti» dal menu: la chat vuota torna «una cartella nuova») la chat la lascia: senza
		// questo la casa col progetto restava, con a destra un risultato che la finestra non mostra più
		$effect(() => {
			const dir = this.#p.projectDir;
			if (this.messages.length > 0 || untrack(() => this.boundFolder) === dir) return;
			this.boundFolder = dir;
			this.#currentProjectDir = dir;
		});
		// I messaggi di questa chat all'Attività, a montaggio finito. Prima si scrivevano durante la nascita del componente:
		// cambiando chat la scrittura della nuova andava persa, la vecchia morendo ritrovava i suoi messaggi e li azzerava,
		// e l'Attività restava vuota dopo ogni cambio di chat (trovato con la #377, misurato il 06/11/2026: «nasce B», poi
		// «muore A» con `ui.messaggi === messages` vero). Nell'effetto la scrittura resta, in qualunque ordine muoia la
		// vecchia.
		$effect(() => {
			ui.messaggi = this.messages;
		});
		$effect(() => {
			ui.ai = this.ai;
		});
		// l'AI che ha lavorato davvero sui file (#345): quella dell'ultima risposta, non quella scelta per la prossima richiesta
		$effect(() => {
			const ultima = this.messages.findLast((x) => x.role === 'assistant');
			ui.aiDelLavoro = ultima ? this.aiDelTurno(undefined, ultima) : null;
			return () => {
				ui.aiDelLavoro = null;
			};
		});
		// La storia della chat, nell'Attività, chiede le stesse cose della chat (#381): la stessa conferma, le stesse
		// funzioni.
		$effect(() => {
			const comandi = {
				torna: (id: string) => {
					const idx = this.messages.findIndex((m) => m.id === id);
					if (idx >= 0) void this.chiediDiTornare(idx);
				},
				annulla: (id: string, k: number, da?: 'chat' | 'storia') => {
					const idx = this.messages.findIndex((m) => m.id === id);
					if (idx >= 0) void this.annullaDallaRiga(idx, k, da);
				},
				// la domanda dentro la riga del ritorno (la stessa nella chat e nella storia): conferma e «Lascia così»
				confermaAnnullo: () => void this.tornaDavvero(),
				lasciaStareAnnullo: () => {
					this.tornaAperto = false;
				}
			};
			ui.ritorno = comandi;
			return () => {
				if (ui.ritorno === comandi) ui.ritorno = null;
			};
		});
		// … e il cambio di chi risponde (un altro modello, un'altra AI, un altro account): la storia ne fa una voce come la riga della chat (#345)
		$effect(() => {
			const cambio = (i: number): CambioInStoria | null => {
				const c = this.cambioDiModello(i);
				if (!c) return null;
				const at = c.ai?.at ?? this.messages[i]?.at;
				return c.ai
					? {
							frase: c.frase,
							chi: c.chi,
							ai: c.ai,
							ricevuto: ricevutoInParole(ricevutoDi(c.ai)),
							at
						}
					: { frase: c.frase, chi: c.chi, at };
			};
			ui.cambio = cambio;
			return () => {
				if (ui.cambio === cambio) ui.cambio = null;
			};
		});
	}

	/** Da chiamare al montaggio: ascolta l'AI; il valore restituito smette, e spegne la CLI della chat (#308 P-01). */
	ascolta(): () => void {
		const off = this.#p.adapter.onEvent((e) => this.#handleEvent(e));
		const offChiavi = ascoltaLeChiavi({
			richiesta: (r) => this.#chiaveArrivata(r),
			chiusa: (c) => this.#chiaveChiusaDalLatoRust(c)
		});
		return () => {
			off();
			offChiavi();
			// da adesso nessun messaggio in attesa parte più da questa schermata, e nessuno scrive in un campo (#396): i messaggi sono salvati con la chat, e tornano nel suo campo
			// quando la si riapre (la CLI si è fermata)
			// ciò che la CLI ha già cominciato (`started`) e aspettava solo il movimento non si salva come «in attesa»: andrebbe due volte. Il suo turno si apre adesso (con ciò che la CLI
			// aveva già detto, tenuto da parte), e subito si lascia come ogni turno di una chat lasciata: sta nella storia come mandato, con la risposta fermata dal cambio di chat. Ciò
			// che la CLI non ha cominciato resta salvato com'era: la fine del processo (la CLI si ferma lasciando la chat) lo decide, e torna nel campo
			const adottato = this.inTransito.find((x) => x.adottato && x.fase === 'apertura');
			if (adottato) {
				this.#trattieni = false;
				this.#apriIlTurno(adottato, adottato.passaggio === true, true);
				this.#salvaAttese(true);
			}
			this.#smontata = true;
			if (this.streaming) {
				turnoFinisce();
				const s = this.inizioTurno ? Math.round((Date.now() - this.inizioTurno) / 1000) : null;
				registra(
					this.ai.nome,
					s !== null
						? m.chat_turno_registro_lasciata_dopo({ nome: this.ai.nome, s })
						: m.chat_turno_registro_lasciata({ nome: this.ai.nome })
				);
				this.#lasciaLaChat();
			}
			this.#stopInterval();
			this.#stopPhrases();
			if (ui.messaggi === this.messages) {
				ui.agenteLavora = false;
				ui.messaggi = [];
			}
			// Lasciando la chat la sua CLI si spegne sempre (#308 P-01).
			if (this.#lastSessionId) void this.#p.adapter.stop(this.#lastSessionId);
		};
	}

	/**
	 * La persona ha lasciato la chat mentre l'AI lavorava (#382, E6 del disegno): la CLI si ferma (lo fa chi chiama), e la
	 * risposta arrivata fin lì si salva con il suo segno, così tornandoci si legge, dice che si è fermata perché si è
	 * cambiato chat e offre «Riprova». Prima si perdeva in silenzio: nessuno la salvava, e la conversazione smontata
	 * non sapeva più di avere un turno aperto.
	 */
	#lasciaLaChat(): void {
		// la richiesta del lato Rust si chiude subito (la CLI se ne va): non resta aperta 25 minuti
		this.#chiudiLeChiaviAperte('ferma', true);
		this.#lasciata = true;
		this.#interrupting = true;
		clearTimeout(this.#interruptFallback);
		for (const b of this.#streamBlocks.values()) this.#finalize(b);
		const risposta = this.#ensureAssistant();
		risposta.fermata = true;
		risposta.lasciata = true;
		if (this.inizioTurno) risposta.durata = Date.now() - this.inizioTurno;
		this.streaming = false;
		this.paused = false;
		this.#buffer = [];
		this.messaggiInAttesa = [];
		this.#persisti();
		// la risposta lasciata a metà l'ha scritta l'AI che lavorava: tornando a lei non è «ciò che è successo intanto» (lo si dice solo di un'AI che ha già la sua sessione:
		// una che non è ancora partita la registra l'invio, quando torna)
		const chiave = this.#chiaveSessione;
		const sua = chiave ? this.#sessioni[chiave] : undefined;
		if (chiave && sua) this.#registraSessione(chiave, sua.sessionId, this.messages.length - 1);
		const punto = this.#puntoTurno;
		this.#puntoTurno = undefined;
		this.puntoInCorso = undefined;
		const cartella = this.#currentProjectDir;
		if (punto && ripristino.siPuo(cartella)) void this.#ricordaIlPunto(risposta, cartella, punto);
	}

	// ---------- Gli eventi dell'AI ----------

	#handleEvent(e: AgentEvent): void {
		if (this.#lastSessionId && e.sessionId !== this.#lastSessionId) return;
		// la richiesta non è ancora stata data al trasporto (aspetta la cartella, i profili, il file della chat): non c'è un turno suo di cui sentire, e ciò che arriva è di quello di prima (il
		// `done` di un processo che è morto, una riga in ritardo) e non lo chiude
		if (this.#avvioInCorso && !this.#sendInCorso) return;
		this.#ultimaNotizia = Date.now();
		if (this.paused || this.#trattieni) {
			this.#buffer.push(e);
			return;
		}
		this.#apply(e);
		this.version++;
	}
	#ensureAssistant(): UiMessage {
		if (this.#turnAssistantIdx < 0) {
			this.messages.push({
				id: this.#nid(),
				role: 'assistant',
				blocks: [],
				at: Date.now(),
				...(this.#sceltaTurno ? { scelta: this.#sceltaTurno } : {}),
				...(this.#modelloTurno ? { modello: this.#modelloTurno } : {}),
				...(this.#perchePunto ? { senzaPunto: this.#perchePunto } : {})
			});
			this.#turnAssistantIdx = this.messages.length - 1;
		}
		return this.messages[this.#turnAssistantIdx]!;
	}

	// ---------- Copia e lettura ad alta voce di una risposta ----------
	testoDi = (msg: UiMessage, lineare = false): string =>
		msg.blocks
			.filter((b) => b.kind === 'text')
			.map((b) =>
				lineare
					? linearizeSentences([...b.sentences, b.draft])
							.join('')
							.trim()
					: [...b.sentences, b.draft].join(' ').trim()
			)
			.filter(Boolean)
			.join('\n\n');
	copia = async (msg: UiMessage): Promise<void> => {
		const t = this.testoDi(msg);
		if (!t) return;
		try {
			await navigator.clipboard.writeText(t);
			this.copiedId = msg.id;
			setTimeout(() => (this.copiedId = ''), 1500);
		} catch {
			/* appunti non disponibili */
		}
	};
	// Mai più la voce di sistema in silenzio: se la lettura ci scivola sopra, lo si dice.
	#voce(esito: Awaited<ReturnType<typeof ttsSpeak>>): void {
		if (esito?.engine !== 'system') return;
		avvisa(
			m.chat_turno_voce_sistema_titolo(),
			m.chat_turno_voce_sistema_motivo({ motivo: esito.reason ?? '' }),
			{ dura: 12000 }
		);
	}
	leggi = async (msg: UiMessage): Promise<void> => {
		if (this.readingId === msg.id) {
			this.readingId = '';
			await ttsStop();
			return;
		}
		const t = this.testoDi(msg, true);
		if (!t) return;
		this.readingId = msg.id;
		this.#voce(await ttsSpeak(t));
	};
	/** A fine risposta si legge se «Leggi le risposte» è acceso, o se si sta conversando a voce davvero (#278). */
	#autoReadLast(): void {
		const aVoce = preferences.dictationMode === 'conversation' && this.#turnoDettato;
		if (!preferences.readAloud && !aVoce) return;
		const last = this.messages[this.messages.length - 1];
		if (last?.role !== 'assistant') return;
		// una domanda fatta con lo strumento delle domande non ha testo di risposta: si legge la domanda
		const t =
			this.testoDi(last, true) ||
			(chiede(last)?.origine === 'evento' ? domandaInFrase(chiede(last)!) : '');
		if (!t) return;
		this.readingId = last.id;
		void ttsSpeak(t).then((e) => this.#voce(e));
	}

	/** «X ha perso l'accesso», e con quale account se l'AI ne ha più d'uno (#373). */
	#fraseAccessoPerso(): string {
		return this.ai.account
			? m.chat_turno_perso_accesso_account({ nome: this.ai.nome, account: this.ai.account })
			: m.chat_turno_perso_accesso({ nome: this.ai.nome });
	}

	// ---------- L'annunciatore (#379) ----------
	// La conversazione non è una regione viva: il testo che arriva starebbe sotto il lettore di schermo a pezzi. Ciò che
	// va detto lo dice questo annunciatore: le frasi della risposta con la cadenza scelta (per frase, a fine risposta, a
	// intervalli), la testata del lavoro (in `MessaggioAgente`), il cambio di modello. Ogni frase resta qualche secondo e
	// poi si toglie: chi rilegge la risposta la trova una volta sola, nel testo vero. ChatGPT e Claude.ai tengono il
	// testo della risposta fuori da ogni regione viva allo stesso modo (ricerca nella #379).
	annuncia = (testo: string): void => {
		const id = this.#prossimoAnnuncio++;
		this.annunci.push({ id, testo });
		setTimeout(() => {
			const i = this.annunci.findIndex((a) => a.id === id);
			if (i >= 0) this.annunci.splice(i, 1);
		}, RESTA_ANNUNCIO);
	};
	/** «2 azioni, 1 file cambiato»: che cosa ha fatto l'AI in questo turno; niente se non ha fatto azioni. */
	#riepilogoDelLavoro(): string | undefined {
		const ultimo = this.messages.at(-1);
		if (ultimo?.role !== 'assistant') return undefined;
		const lista = passiDi(ultimo.blocks);
		if (!lista.length) return undefined;
		const toccati = fileToccati(lista);
		const azioni =
			lista.length === 1
				? m.chat_riepilogo_azioni_uno({ n: lista.length })
				: m.chat_riepilogo_azioni_molte({ n: lista.length });
		const file = toccati.length
			? toccati.length === 1
				? m.chat_turno_file_cambiato_uno({ n: toccati.length })
				: m.chat_turno_file_cambiato_molti({ n: toccati.length })
			: '';
		return [azioni, file].filter(Boolean).join(', ');
	}
	/**
	 * Se l'AI ha cambiato dei file, ciò che il risultato mostra è cambiato (#418): col risultato nascosto la persona lo viene a
	 * sapere dal segno su «La pagina»; il risultato non si riapre da sé. Solo per la chat che si guarda.
	 */
	#risultatoCambiato(): void {
		if (ui.messaggi !== this.messages) return;
		const ultimo = this.messages.at(-1);
		if (ultimo?.role !== 'assistant') return;
		if (fileToccati(passiDi(ultimo.blocks)).length) ui.contenutoNuovoPerIlRisultato();
	}
	/** «Fatto. 2 azioni, 1 file cambiato.»: ciò che dice la testata del lavoro a turno finito, per lo screen reader. */
	#annunciaLaFine(): void {
		const riepilogo = this.#riepilogoDelLavoro();
		if (riepilogo) this.annuncia(m.chat_turno_fatto_riepilogo({ riepilogo }));
	}
	/**
	 * La notifica del sistema (#355): una per turno, con le parole della persona (il nome del lavoro, che cosa è
	 * successo), mai il testo dell'AI. Parte solo se la finestra non è in primo piano e se le notifiche sono accese: lo
	 * decidono `avvisaIlSistema` e il lato Rust, non il turno.
	 */
	#alSistema(evento: EventoNotifica): void {
		const chat = this.#p.chatKey;
		if (!chat || this.#avvisatoAlSistema) return;
		this.#avvisatoAlSistema = true;
		void avvisaIlSistema({
			evento,
			ai: this.ai.nome,
			lavoro: this.#p.nomeDelLavoro?.(),
			chat,
			...(evento === 'finito' ? { riepilogo: this.#riepilogoDelLavoro() } : {})
		});
	}
	/** Le frasi chiuse da poco di un blocco della risposta, come le sente lo screen reader (senza i segni del markdown). */
	#annunciaFrasi(block: StreamingBlock): void {
		if (block.kind !== 'text') return; // il ragionamento sta nell'Attività (#377)
		const frasi = linearizeSentences(block.sentences);
		const da = this.#annunciate[block.id] ?? 0;
		this.#annunciate[block.id] = frasi.length;
		for (const f of frasi.slice(da)) if (f.trim()) this.annuncia(f.trim());
	}

	// ---------- Lo streaming ----------
	#ensureStreamBlock(kind: 'text' | 'thinking', blockId: string): StreamingBlock {
		const existing = this.#streamBlocks.get(blockId);
		if (existing) return existing;
		const message = this.#ensureAssistant();
		if (kind === 'text')
			message.blocks.push({
				kind: 'text',
				id: blockId,
				role: 'assistant',
				sentences: [],
				draft: ''
			});
		else message.blocks.push({ kind: 'thinking', id: blockId, sentences: [], draft: '' });
		const proxied = message.blocks[message.blocks.length - 1] as StreamingBlock;
		this.#streamBlocks.set(blockId, proxied);
		return proxied;
	}
	#feed(block: StreamingBlock, delta: string, done: boolean): void {
		block.draft += delta;
		if (preferences.verbosity === 'sentence') {
			const { sentences, rest } = extractSentences(block.draft);
			if (sentences.length > 0) {
				block.sentences.push(...sentences);
				block.draft = rest;
				this.#annunciaFrasi(block);
			}
		}
		if (done) this.#finalize(block);
	}
	#finalize(block: StreamingBlock): void {
		if (block.draft.trim() !== '') block.sentences.push(block.draft);
		block.draft = '';
		this.#annunciaFrasi(block);
	}
	#flushAll = (): void => {
		for (const b of this.#streamBlocks.values()) this.#finalize(b);
		this.version++;
	};
	#logActivity(entry: {
		kind: 'tool_use' | 'tool_result' | 'diff' | 'error';
		title: string;
		detail?: string;
		isError?: boolean;
	}): void {
		const chatKey = this.#p.chatKey;
		if (chatKey) activityLog.push(chatKey, { id: this.#nid() + '-act', ...entry });
	}

	/**
	 * I limiti dell'abbonamento arrivati con questa risposta (#354): si ricordano per AI e per account (il menu e le Impostazioni li
	 * leggono da lì) e, se una finestra ha passato l'80%, la chat lo dice, una volta per finestra e per rinnovo.
	 */
	#limitiArrivati(e: RateLimitsEvent): void {
		const cli = cliDellaScelta(this.selezione);
		if (!cli) return;
		const account = accountDellaScelta(this.selezione) ?? null;
		quota.applica(cli, account, e, 'risposta');
		const finestra = quota.daAvvisare(cli, account);
		if (finestra) {
			// il nome dell'AI e quello dell'account si prendono ora, con la cli e l'account della misura: chi scrive nella chat può cambiare
			// account (o modello) dopo, e l'avviso resta di ciò che l'ha detto
			this.avvisoQuota = {
				finestra,
				cli,
				account,
				nome: this.ai.nome,
				...(this.ai.account ? { etichetta: this.ai.account } : {})
			};
			this.#quotaDaDire = true;
		}
	}

	#apply(e: AgentEvent): void {
		// dopo la domanda dell'AI il turno non va avanti (#356): quel che la CLI dice ancora non si mostra
		if (
			this.#aspettaLaRisposta &&
			e.type !== 'done' &&
			e.type !== 'usage' &&
			e.type !== 'model' &&
			e.type !== 'rate_limits' &&
			e.type !== 'message'
		)
			return;
		switch (e.type) {
			case 'text':
				this.#feed(this.#ensureStreamBlock('text', e.blockId), e.text, e.done);
				this.#annusa(e.text);
				break;
			case 'thinking':
				this.#feed(this.#ensureStreamBlock('thinking', e.blockId), e.text, e.done);
				break;
			case 'tool_use': {
				// l'azione tradotta dall'host con la tabella della ricetta (#374): il tipo dell'evento la porta generica
				const action = e.action as ToolAction | undefined;
				// la domanda dell'AI, fatta con lo strumento delle domande della sua CLI (#356): non è un'azione, è una domanda
				if (action?.kind === 'ask') {
					this.#domandaDallAgente(e, action);
					break;
				}
				// la richiesta di una chiave (#398): il passo dello strumento è la carta, che nasce dall'evento del lato Rust; non è un passo qualunque
				if (eLaRichiestaDiUnaChiave(e.toolName, e.input)) {
					if (e.toolUseId) this.#passiDelleChiavi.add(e.toolUseId);
					break;
				}
				// il server che si accende si riconosce dal comando, con qualunque AI (e nelle prove senza host, dai nomi di
				// Claude)
				const azione = azioneDi({ toolName: e.toolName, input: e.input, action });
				if (azione?.kind === 'run-command') this.#annusa(azione.command ?? '');
				this.#ensureAssistant().blocks.push({
					kind: 'tool_use',
					id: e.id,
					toolName: e.toolName,
					input: e.input,
					...(action ? { action } : {}),
					toolUseId: e.toolUseId,
					at: Date.now()
				});
				this.#logActivity({
					kind: 'tool_use',
					title: toolActivityPhrase(
						{ toolName: e.toolName, input: e.input, action },
						{ withCommand: true }
					),
					detail: toDetail(e.input)
				});
				break;
			}
			case 'tool_result':
				if (e.toolUseId && this.#passiDelleChiavi.has(e.toolUseId)) break; // ciò che è tornato all'AI dalla richiesta di una chiave: lo dice la carta
				if (this.#interrupting && e.isError) break;
				this.#ensureAssistant().blocks.push({
					kind: 'tool_result',
					id: e.id,
					output: e.output,
					isError: e.isError,
					toolUseId: e.toolUseId,
					at: Date.now()
				});
				this.#logActivity({
					kind: 'tool_result',
					title: e.isError
						? m.chat_turno_attivita_risultato_errore()
						: m.chat_turno_attivita_risultato(),
					detail: toDetail(e.output),
					isError: e.isError
				});
				break;
			case 'error':
				if (this.#interrupting) {
					// durante «Ferma» l'errore non si mostra, ma il turno è finito con un errore: ciò che aspettava non parte da solo
					this.#erroreVisto = true;
					break;
				}
				this.#ensureAssistant().blocks.push({
					kind: 'error',
					id: e.id,
					message: e.message,
					...(e.code ? { code: e.code } : {}),
					registro: registraErrore(
						this.#origine,
						e.code === ACCESSO_PERSO
							? this.#fraseAccessoPerso()
							: m.chat_turno_fermato_con_errore({ nome: this.ai.nome }),
						e.message
					)
				});
				this.#logActivity({ kind: 'error', title: e.message, isError: true });
				this.#turnHadError = true;
				playEarcon('error');
				this.#alSistema(eventoDiErrore(e.code, e.message));
				if (e.code === ACCESSO_PERSO) {
					// la CLI ha perso l'accesso (#200): da adesso è «da collegare» anche nel menu e nelle Impostazioni
					const cli = cliDellaScelta(this.selezione);
					const account = accountDellaScelta(this.selezione);
					if (cli && account) {
						// un account aggiunto (#373): è lui a non avere più l'accesso, non quello di sempre
						profili.segnaAccessoPerso(cli, account);
					} else {
						const sonda = cli ? startupState.clis[cli] : undefined;
						if (cli && sonda)
							startupState.setCliProbe({ ...sonda, ready: false, detail: e.message });
					}
					this.turnStatus = this.#fraseAccessoPerso();
				} else this.turnStatus = m.chat_turno_errore_generico();
				break;
			case 'diff':
				this.#ensureAssistant().blocks.push({
					kind: 'diff',
					id: e.id,
					path: e.path,
					patch: e.patch
				});
				this.#logActivity({
					kind: 'diff',
					title: m.chat_turno_attivita_modifica({ percorso: e.path }),
					detail: toDetail(e.patch)
				});
				break;
			case 'permission_request':
				this.#ensureAssistant().blocks.push({
					kind: 'permission',
					id: e.id,
					toolName: e.toolName,
					input: e.input,
					requestId: e.requestId
				});
				playEarcon('attention');
				this.turnStatus = m.chat_turno_chiede_permesso({
					nome: nomeInterlocutore(this.selezione)
				});
				break;
			case 'usage':
				if (e.contextTokens != null) this.contextUsed = e.contextTokens;
				if (e.contextWindow != null) this.contextWindow = e.contextWindow;
				if (e.costUsd !== undefined) this.#costoTurno = (this.#costoTurno ?? 0) + e.costUsd;
				break;
			case 'token_usage':
				this.consumo = e;
				break;
			case 'rate_limits':
				this.limiti = e;
				this.#limitiArrivati(e);
				break;
			case 'status':
				break;
			case 'message':
				this.#laCliDiceDelMessaggio(e);
				break;
			case 'model':
				// arriva all'inizio del turno, prima della risposta: la si ricorda e la si mette sulla risposta
				this.#modelloTurno = e.model;
				this.modelloInUso = startupState.nomeDalleCli(e.model) ?? nomeDelModello(e.model);
				this.#modelloDi = this.#chiaveSessione;
				if (this.#turnAssistantIdx >= 0) this.messages[this.#turnAssistantIdx]!.modello = e.model;
				// `system/init` ha detto che cosa la CLI sa fare con la sua fila (#396): l'invito del campo lo sa, e ciò che la persona ha scritto prima si dà alla CLI
				this.#initVisto = true;
				this.#aggiornaModo();
				this.#consegnaLeAttese();
				break;
			case 'done': {
				if (this.#interrupting) this.turnStatus = m.chat_turno_interrotto();
				else if (!this.#turnHadError) {
					// il testo finito, per vedere se finisce su una domanda (#356): a parole o con lo strumento delle domande
					for (const b of this.#streamBlocks.values()) this.#finalize(b);
					const risposta =
						this.#turnAssistantIdx >= 0 ? this.messages[this.#turnAssistantIdx] : undefined;
					const domanda = risposta ? domandaDelTurno(risposta.blocks) : null;
					if (domanda) this.#domandaFatta(domanda);
					else {
						playEarcon('complete');
						this.#alSistema('finito');
						this.turnStatus = m.chat_turno_risposta_completata();
						this.#annunciaLaFine();
						this.#risultatoCambiato();
					}
				}
				this.#finishTurn();
				// «Resta poco con Claude. Per queste 5 ore resta il 18%…»: la carta compare dopo la risposta, e chi non la vede la sente (come `avvisoChat` del disegno)
				if (this.#quotaDaDire && this.avvisoQuota) {
					this.#quotaDaDire = false;
					const a = this.avvisoQuota;
					this.annuncia(
						`${m.quota_avviso_titolo({ nome: a.nome })}. ${testoDellAvviso(a.finestra, a.etichetta)}`
					);
				}
				if (!this.#interrupting && !this.#turnHadError) this.#autoReadLast();
				break;
			}
		}
	}

	/**
	 * L'AI ha fatto una domanda con lo strumento delle domande della sua CLI (#356). Mai una scelta presa al posto della
	 * persona: se la CLI non le ha dato risposta andrebbe avanti da sola. Allora la domanda si mostra, il turno si
	 * interrompe (la sessione resta: la risposta della persona sarà il messaggio dopo) e ciò che la CLI dice ancora si butta.
	 * Senza limite di tempo: nessuna risposta, nessun avanzamento.
	 */
	#domandaDallAgente(e: Extract<AgentEvent, { type: 'tool_use' }>, action: ToolAction): void {
		this.#ensureAssistant().blocks.push({
			kind: 'question',
			id: e.id,
			domande: [...(action.questions ?? [])],
			opzioni: [...(action.options ?? [])],
			strumento: e.toolName
		});
		this.#logActivity({
			kind: 'tool_use',
			title: toolActivityPhrase(
				{ toolName: e.toolName, input: e.input, action },
				{ withCommand: true, passato: true }
			),
			detail: toDetail(e.input)
		});
		this.#aspettaLaRisposta = true;
		const sessione = this.#lastSessionId;
		if (sessione) {
			// la domanda è un'interruzione dell'app come «Ferma»: i messaggi che la CLI ha in fila li toglie lei (se no passerebbero davanti alla domanda), e tornano nel campo
			this.#svuotaLaFila('domanda');
			void this.#p.adapter.interrupt(sessione, { dropQueued: true }).catch(() => {});
		} else if (this.#avvioInCorso) this.#interrompiPerLaDomanda = true;
		// se la CLI non risponde all'interruzione il turno si chiude lo stesso, con la domanda
		clearTimeout(this.#interruptFallback);
		this.#interruptFallback = setTimeout(() => {
			if (this.streaming && this.#aspettaLaRisposta) {
				const risposta =
					this.#turnAssistantIdx >= 0 ? this.messages[this.#turnAssistantIdx] : undefined;
				const domanda = risposta ? domandaDelTurno(risposta.blocks) : null;
				if (domanda) this.#domandaFatta(domanda);
				this.#finishTurn();
				this.version++;
			}
		}, 5000);
	}
	/**
	 * Il turno è finito su una domanda (#356): un suono d'attenzione, la notifica del sistema («… ti chiede una cosa», mai le
	 * parole dell'AI) se la finestra è dietro, e la frase per il lettore di schermo. Le parole della domanda a parole sono già
	 * state dette con la risposta; quelle di un evento no, e si dicono qui.
	 */
	#domandaFatta(d: DomandaDelTurno): void {
		if (this.#haChiesto) return;
		this.#haChiesto = true;
		const ai = this.ai.nome;
		playEarcon('attention');
		this.#alSistema('domanda');
		this.turnStatus = m.chat_turno_ti_chiede_una_cosa({ nome: ai });
		this.annuncia(
			d.origine === 'evento' && d.domande.length
				? m.chat_turno_ti_chiede_domanda({ nome: ai, domanda: domandaInFrase(d) })
				: m.chat_turno_ti_chiede_una_cosa_rispondi({ nome: ai })
		);
	}

	// ---------- Le chiavi che l'AI chiede (#398) ----------
	/**
	 * La richiesta di chiave che aspetta la persona adesso: la prima aperta dell'ultima risposta (la seconda, se l'AI ne ha chieste due, aspetta la sua volta). Il campo
	 * ne cambia l'invito, la linea il punto, la conversazione la lista.
	 */
	chiaveAperta = $derived.by((): ChiaveUiBlock | undefined => {
		const ultima = this.messages.at(-1);
		return ultima?.role === 'assistant' ? chiaviAperte(ultima.blocks)[0] : undefined;
	});

	#bloccoChiave(id: string): ChiaveUiBlock | undefined {
		for (let i = this.messages.length - 1; i >= 0; i--) {
			const b = this.messages[i]!.blocks.find((x) => x.kind === 'chiave' && x.id === id);
			if (b?.kind === 'chiave') return b;
		}
		return undefined;
	}

	/**
	 * La richiesta è di questa chat se la sessione è la sua, o se la chat sta lavorando: Codex, opencode e Antigravity ricevono dal lato Rust una chiave di processo provvisoria e la
	 * sessione che la chat conosce è l'id vero che la CLI assegna dopo (`CapturedIdCliAdapter`), e le due non coincidono; ma una chat lasciata ferma la sua AI (#99, #308), quindi
	 * l'AI che lavora è sempre una sola, quella di questa schermata. Torna vero se la prende.
	 */
	#chiaveArrivata(r: RichiestaChiave): boolean {
		if (this.#smontata) return false;
		const sua = !!this.#lastSessionId && r.sessione === this.#lastSessionId;
		// un'altra sessione solo per la chiave di processo provvisoria di Codex, opencode e Antigravity (la chat conosce l'id vero), e solo mentre questa chat lavora
		const provvisoria =
			!sua && (this.streaming || this.#avvioInCorso) && haLaChiaveProvvisoria(this.#cliDelTurno);
		if (!sua && !provvisoria) return false;
		const risposta = this.#ensureAssistant();
		if (risposta.blocks.some((b) => b.kind === 'chiave' && b.richiesta === r.id)) return true;
		const prima = risposta.blocks.find((b) => b.kind === 'chiave' && b.stato === 'aperta');
		const blocco = bloccoDellaRichiesta(r, this.#nid(), Date.now());
		risposta.blocks.push(blocco);
		this.#persisti();
		playEarcon('attention');
		this.#alSistema('domanda');
		// una carta alla volta: la seconda richiesta lo dice quando la prima si chiude (`#chiudiChiave`)
		if (!prima) this.#annunciaLaChiave(blocco);
		this.version++;
		return true;
	}

	#annunciaLaChiave(b: ChiaveUiBlock): void {
		this.annuncia(
			m.chiave_annuncio_arrivo({ nome: this.ai.nome, nome_chiave: b.nome, perche: b.scopo })
		);
	}

	/** Come lo dice il lettore di schermo che una richiesta si è chiusa (parole 18, 20, 21): mai il valore. */
	#fraseDellaChiusura(b: ChiaveUiBlock, stato: StatoChiave): string {
		const nome = this.ai.nome;
		const p = { nome, nome_chiave: b.nome };
		switch (stato) {
			case 'salvata':
				return b.tracciato
					? m.chiave_annuncio_salvata_tracciato(p)
					: b.nonIgnorato
						? m.chiave_annuncio_salvata_non_ignorato(p)
						: b.ignorato
							? m.chiave_annuncio_salvata_gitignore(p)
							: m.chiave_annuncio_salvata(p);
			case 'sostituita':
				return b.nonIgnorato
					? m.chiave_annuncio_sostituita_non_ignorato(p)
					: m.chiave_annuncio_sostituita(p);
			case 'no':
				return m.chiave_annuncio_non_data(p);
			case 'scaduta':
				return m.chiave_annuncio_scaduta({ ...p, minuti: b.minuti });
			default:
				return m.chiave_annuncio_ferma(p);
		}
	}

	/** Chiude una richiesta: lo stato dice com'è finita, e il blocco non porta mai il valore. */
	#chiudiChiave(b: ChiaveUiBlock, stato: StatoChiave, ignorato = false, nonIgnorato = false): void {
		if (b.stato !== 'aperta') return;
		b.stato = stato;
		delete b.richiesta;
		if (ignorato && stato === 'salvata') b.ignorato = true;
		if (nonIgnorato && (stato === 'salvata' || stato === 'sostituita')) b.nonIgnorato = true;
		this.annuncia(this.#fraseDellaChiusura(b, stato));
		this.#persisti();
		// la prossima richiesta, se l'AI ne aveva chieste due, ha la sua carta adesso
		const prossima = this.chiaveAperta;
		if (prossima && prossima.id !== b.id) this.#annunciaLaChiave(prossima);
		this.version++;
	}

	/** Le richieste ancora aperte si chiudono senza salvare niente: «Ferma», il turno che finisce, la chat lasciata. `avvisaRust`: la richiesta del lato Rust si chiude subito. */
	#chiudiLeChiaviAperte(stato: StatoChiave, avvisaRust = false): void {
		for (const risposta of this.messages)
			for (const b of risposta.blocks)
				if (b.kind === 'chiave' && b.stato === 'aperta' && !this.#chiaviInRisposta.has(b.id)) {
					const id = b.richiesta;
					if (avvisaRust && id) void rispondiAlleChiavi(id, { fermata: true }).catch(() => {});
					this.#chiudiChiave(b, stato);
				}
	}

	/** Il lato Rust ha chiuso una richiesta senza la persona: i minuti sono passati, o la CLI se n'è andata. */
	#chiaveChiusaDalLatoRust(c: ChiusuraChiave): void {
		for (const risposta of this.messages)
			for (const b of risposta.blocks)
				if (b.kind === 'chiave' && b.richiesta === c.id && !this.#chiaviInRisposta.has(b.id))
					this.#chiudiChiave(b, statoDellaChiusura(b, c, Date.now()));
	}

	/**
	 * «Salva»: il valore va al lato Rust e da lì nel `.env`. Un errore di scrittura torna come errore e la richiesta resta aperta (la carta lo dice e si riprova). Il valore non
	 * resta qui: sta nel campo della carta finché la carta c'è.
	 */
	salvaLaChiave = async (id: string, valore: string): Promise<void> => {
		const b = this.#bloccoChiave(id);
		if (!b || b.stato !== 'aperta' || !b.richiesta) throw new Error('key request already closed');
		this.#chiaviInRisposta.add(b.id);
		try {
			const r = await rispondiAlleChiavi(b.richiesta, { valore });
			this.#chiudiChiave(b, statoDopoIlSalvataggio(b), r.ignorato_ora, r.non_ignorato);
		} catch (e) {
			// la richiesta non c'è più (scaduta, la CLI se n'è andata) o il turno è finito: non c'è nessuno che aspetti, e la carta non resta lì con un errore che non si può
			// riparare. Resta aperta solo per un errore di scrittura vero su una richiesta ancora aperta
			if (!this.streaming || String(e).includes(RICHIESTA_CHIUSA)) {
				// la richiesta può essere tornata al suo posto nel lato Rust (la scrittura non è riuscita): si chiude anche lì, o la CLI aspetta 25 minuti. Se non c'è più, l'errore non conta
				if (b.richiesta)
					void rispondiAlleChiavi(b.richiesta, { fermata: true }).catch(() => undefined);
				this.#chiudiChiave(b, 'ferma');
				return;
			}
			throw e;
		} finally {
			this.#chiaviInRisposta.delete(b.id);
		}
	};

	/** «Non ora»: la richiesta si chiude senza una chiave e l'AI continua senza. */
	nonOraPerLaChiave = async (id: string): Promise<void> => {
		const b = this.#bloccoChiave(id);
		if (!b || b.stato !== 'aperta') return;
		this.#chiaviInRisposta.add(b.id);
		try {
			if (b.richiesta) await rispondiAlleChiavi(b.richiesta, {}).catch(() => undefined);
			this.#chiudiChiave(b, 'no');
		} finally {
			this.#chiaviInRisposta.delete(b.id);
		}
	};

	#finishTurn(): void {
		// il turno è finito: la richiesta rimasta aperta (la CLI se n'è andata) si chiude anche dal lato Rust
		this.#chiudiLeChiaviAperte('ferma', true);
		this.#chiusoIl = performance.now();
		clearTimeout(this.#interruptFallback);
		for (const b of this.#streamBlocks.values()) this.#finalize(b);
		// fermato prima che l'AI scrivesse qualcosa: la risposta vuota c'è lo stesso, così il turno dice «Fermato» e che cosa è rimasto
		const risposta = this.#interrupting
			? this.#ensureAssistant()
			: this.#turnAssistantIdx >= 0
				? this.messages[this.#turnAssistantIdx]
				: undefined;
		if (risposta && this.inizioTurno) risposta.durata = Date.now() - this.inizioTurno;
		if (risposta && this.#interrupting) risposta.fermata = true;
		// il costo di una risposta, solo dove il fornitore lo dice (#354): mai un numero per un abbonamento
		if (risposta && this.#costoTurno !== undefined) risposta.costo = this.#costoTurno;
		this.#costoTurno = undefined;
		if (this.streaming) {
			turnoFinisce();
			const s = this.inizioTurno ? Math.round((Date.now() - this.inizioTurno) / 1000) : null;
			const nome = this.ai.nome;
			registra(
				this.#origine,
				this.#interrupting
					? m.chat_turno_registro_fermato({ nome })
					: this.#haChiesto
						? s !== null
							? m.chat_turno_registro_domanda_dopo({ nome, s })
							: m.chat_turno_registro_domanda({ nome })
						: this.#turnHadError
							? s !== null
								? m.chat_turno_registro_finito_errore_in({ nome, s })
								: m.chat_turno_registro_finito_errore({ nome })
							: s !== null
								? m.chat_turno_registro_finito_in({ nome, s })
								: m.chat_turno_registro_finito({ nome })
			);
		}
		this.streaming = false;
		this.paused = false;
		this.#buffer = [];
		this.#stopInterval();
		this.#stopPhrases();
		this.#persisti();
		const punto = this.#puntoTurno;
		this.#puntoTurno = undefined;
		this.puntoInCorso = undefined;
		const cartella = this.#currentProjectDir;
		if (punto && risposta && ripristino.siPuo(cartella))
			void this.#ricordaIlPunto(risposta, cartella, punto);
		this.#dopoIlTurno();
		// «Ferma e manda ora»: l'esito dice già il messaggio che parte, e non ripete ciò che resta dei file
		if (this.#mandaOra && risposta) this.#fermatePerManda.push(risposta.id);
		// ciò che la persona ha scritto mentre l'AI lavorava e non è stato preso: parte, o torna nel campo (#396)
		this.#sistemaLeAttese();
	}
	/**
	 * Finito il turno (#345): l'AI che ha risposto ha visto la chat fin qui (la sua risposta compresa); il file della chat, se c'è, si
	 * aggiorna; e un passaggio scelto durante il turno comincia adesso.
	 */
	#dopoIlTurno(): void {
		const chiave = this.#chiaveSessione;
		const s = chiave ? this.#sessioni[chiave] : undefined;
		if (chiave && s && s.visto < this.messages.length - 1)
			this.#registraSessione(chiave, s.sessionId, this.messages.length - 1);
		if (this.#fileEsiste && this.#puoScrivere()) void this.#scriviIlFile().catch(() => {});
		const p = this.passaggio;
		if (p?.stato === 'dopo-turno') {
			const nuovo: PassaggioInCorso = { ...p, stato: 'prepara', file: this.#puoScrivere() };
			this.passaggio = nuovo;
			this.#preparazione = this.#prepara(nuovo);
		}
	}
	#persisti(): void {
		this.#p.onPersist?.($state.snapshot(this.messages));
	}

	// ---------- #353: «Torna a prima di questa risposta» ----------
	/** La fotografia dei file prima del turno. Senza, il turno parte lo stesso, e lo si dice. */
	async #puntoPrimaDelTurno(cartella: string | undefined): Promise<string | undefined> {
		this.#perchePunto = undefined;
		if (!ripristino.siPuo(cartella)) return undefined;
		try {
			const f = await ripristino.fotografa(cartella);
			if (f.punto) return f.punto;
			// la cartella troppo grande si dice nel turno (la prima risposta che parte senza il punto, CONTENUTI D15): la risposta
			// ricorda il motivo (`ensureAssistant`), e la scheda del punto lo ripete
			if (f.perche) this.#perchePunto = f.perche;
		} catch (e) {
			avvisa(
				m.chat_turno_punto_non_riuscito_titolo(),
				m.chat_turno_punto_non_riuscito_motivo({ errore: String(e) }),
				{ dura: 9000 }
			);
		}
		return undefined;
	}
	/**
	 * A fine turno la risposta ricorda il suo punto (#387: da lì si guarda com'era, anche se non ha cambiato niente); se
	 * ha cambiato dei file, compare «Torna qui», appena fatto il conto. Finché il conto non c'è la risposta lo dice
	 * (`senzaConto`): un turno fermato non può dire «nessun file è stato cambiato» su uno zero che è solo «non ancora»
	 * (`chat/fermato.ts`).
	 */
	async #ricordaIlPunto(risposta: UiMessage, cartella: string, punto: string): Promise<void> {
		risposta.ripristino = { punto, cambiati: 0, senzaConto: true };
		this.#persisti();
		try {
			const piano = await ripristino.anteprima(cartella, punto);
			if ([...piano.tolti, ...piano.tornano].some((f) => /^index\.html?$/i.test(f)))
				this.#p.onPaginaScritta?.(cartella);
			const cambiati = ripristino.quanti(piano);
			if (cambiati === 0) {
				// contato: davvero nessuno
				delete risposta.ripristino?.senzaConto;
				this.#persisti();
				return;
			}
			risposta.ripristino = { punto, cambiati };
			this.#persisti();
		} catch {
			// senza il conto, niente pulsante: meglio che uno che promette e non sa (e `senzaConto` resta: niente «nessun file»)
		}
	}
	/**
	 * Dopo un ritorno, il modello lo sa al messaggio dopo: la nota (in inglese) va davanti al testo. Se la persona annulla
	 * un ritorno di cui il modello era già stato avvisato, lo sa allo stesso modo (#381).
	 */
	#notaDiRitorno(): string {
		const messages = this.messages;
		const ultimaDomanda = messages.findLast((m) => m.role === 'user')?.at ?? 0;
		const domandaDi = (idx: number) => {
			const d = messages.slice(0, idx).findLast((m) => m.role === 'user');
			return d ? this.testoDi(d) : '';
		};
		// l'ultima cosa successa ai file dopo l'ultima domanda: un ritorno, o l'annullamento di uno già detto al modello
		let ultima: { quando: number; nota: string } | undefined;
		messages.forEach((m, idx) => {
			for (const r of ripristino.ritorniDi(m.ripristino)) {
				if (!r.annullato && r.at > ultimaDomanda && r.at > (ultima?.quando ?? 0))
					ultima = { quando: r.at, nota: ripristino.notaPerIlModello(domandaDi(idx)) };
				if (
					r.annullato &&
					r.at < ultimaDomanda &&
					r.annullato > ultimaDomanda &&
					r.annullato > (ultima?.quando ?? 0)
				)
					ultima = {
						quando: r.annullato,
						nota: ripristino.notaRitornoAnnullato(domandaDi(idx))
					};
			}
		});
		return ultima?.nota ?? '';
	}
	chiediDiTornare = async (idx: number): Promise<void> => {
		const punto = this.messages[idx]?.ripristino?.punto;
		const cartella = this.#currentProjectDir;
		if (!punto || !ripristino.siPuo(cartella)) return;
		const dopo = this.messages
			.slice(idx + 1)
			.filter((m) => m.role === 'assistant' && (m.ripristino?.cambiati ?? 0) > 0).length;
		await this.#chiedi({ idx, piano: null, errore: '', dopo }, cartella, punto);
	};
	async #chiedi(di: ConfermaRitorno, cartella: string, punto: string): Promise<void> {
		this.#agganci.primaDiChiedere?.();
		this.tornaDi = di;
		this.tornaAperto = true;
		const stesso = () => this.tornaDi?.idx === di.idx && this.tornaDi?.annulla?.k === di.annulla?.k;
		try {
			const piano = await ripristino.anteprima(cartella, punto);
			if (stesso() && this.tornaDi) this.tornaDi.piano = piano;
		} catch (e) {
			if (stesso() && this.tornaDi) this.tornaDi.errore = String(e);
		}
	}
	tornaDavvero = async (): Promise<void> => {
		const di = this.tornaDi;
		this.tornaAperto = false;
		if (!di) return;
		if (di.annulla) return void this.annullaIlRitorno(di.idx, di.annulla.k);
		await this.#tornaAPrima(di.idx);
	};
	/**
	 * Il ritorno a prima della risposta `idx`: i file tornano, e la conversazione lo dice con la sua riga (`righeDiRitorno`),
	 * senza avvisi sopra il lavoro (percorso, P6). Se non riesce, lo dice una riga d'errore con «Riprova» (P15).
	 */
	async #tornaAPrima(idx: number): Promise<void> {
		const r = this.messages[idx]?.ripristino;
		const cartella = this.#currentProjectDir;
		if (!r || !ripristino.siPuo(cartella)) return;
		try {
			const fatto = await ripristino.applica(cartella, r.punto);
			const esito = ripristino.esitoInParole(fatto.piano);
			ripristino.ricordaIlRitorno(r, {
				at: Date.now(),
				annulla: fatto.annulla,
				esito,
				file: ripristino.fileDelPiano(fatto.piano)
			});
			this.#persisti();
			const id = this.messages[idx]?.id;
			if (id) this.#agganci.fuocoDopo?.(id, 'annulla-il-ritorno');
			const domanda = this.messages.slice(0, idx).findLast((x) => x.role === 'user');
			this.annuncia(
				m.chat_turno_ritorno_annuncio({ ora: oraDi(domanda?.at ?? r.ritorni?.at(-1)?.at ?? 0) })
			);
		} catch (e) {
			this.#fallito({ idx, motivo: String(e) });
		}
	}
	/** Un «Annulla il ritorno» sta decidendo se chiedere o agire: il secondo clic non ne fa partire un altro. */
	#annullando = false;
	/**
	 * «Annulla il ritorno», dalla riga della conversazione e dalla riga della storia (la stessa cosa): agisce subito quando il
	 * ritorno è tutto ciò che cambierebbe; se dopo è cambiato altro (risposte arrivate dopo il ritorno, un file toccato a mano)
	 * annullare butterebbe via lavoro, e prima la riga dice che cosa tornerebbe (#392; il percorso, v1.8.17). La conferma sta
	 * dentro la riga, non in una finestra al centro.
	 */
	annullaDallaRiga = async (
		idx: number,
		k: number,
		da: 'chat' | 'storia' = 'chat'
	): Promise<void> => {
		const r = ripristino.ritorniDi(this.messages[idx]?.ripristino)[k];
		const cartella = this.#currentProjectDir;
		if (!r?.annulla || r.annullato || !ripristino.siPuo(cartella) || this.#annullando) return;
		this.#annullando = true;
		try {
			this.#agganci.primaDiChiedere?.();
			const dopo = this.#risposteDopo(r.at);
			let piano: ripristino.Piano;
			try {
				piano = await ripristino.anteprima(cartella, r.annulla);
			} catch (e) {
				// il conto non riesce: la riga lo dice e non si agisce alla cieca
				this.tornaDi = {
					idx,
					annulla: { k, alle: r.at },
					piano: null,
					errore: String(e),
					dopo,
					da
				};
				this.tornaAperto = true;
				return;
			}
			// i ritorni di prima della #392 non ricordano i loro file: lì conta solo se sono arrivate risposte dopo
			const soloIlRitorno = r.file
				? ripristino.soloIlRitorno(piano, r.file)
				: dopo === 0 && ripristino.quanti(piano) > 0;
			if (soloIlRitorno) return await this.annullaIlRitorno(idx, k);
			this.tornaDi = { idx, annulla: { k, alle: r.at }, piano, errore: '', dopo, da };
			this.tornaAperto = true;
		} finally {
			this.#annullando = false;
		}
	};
	/** Le risposte arrivate dopo `at` che hanno cambiato dei file: annullare un ritorno ne toglie anche i file. */
	#risposteDopo(at: number): number {
		return this.messages.filter(
			(m) => m.role === 'assistant' && (m.at ?? 0) > at && (m.ripristino?.cambiati ?? 0) > 0
		).length;
	}
	/** Annulla il ritorno `k` della risposta: i file tornano com'erano subito prima, e la sua riga lo dice. */
	annullaIlRitorno = async (idx: number, k: number): Promise<void> => {
		const r = ripristino.ritorniDi(this.messages[idx]?.ripristino)[k];
		const cartella = this.#currentProjectDir;
		if (!r?.annulla || r.annullato || !ripristino.siPuo(cartella)) return;
		try {
			await ripristino.applica(cartella, r.annulla);
			r.annullato = Date.now();
			this.#persisti();
			const id = this.messages[idx]?.id;
			if (id) this.#agganci.fuocoDopo?.(id, 'torna-prima');
			this.annuncia(m.chat_turno_ritorno_annullato_annuncio());
		} catch (e) {
			this.#fallito({ idx, k, motivo: String(e) });
		}
	};
	// ---------- Il ritorno che non riesce: la riga d'errore con «Riprova» ----------
	ritorniFalliti = $state<RitornoFallito[]>([]);
	#nFalliti = 0;
	#fallito(f: Omit<RitornoFallito, 'id' | 'at'>): void {
		const id = ++this.#nFalliti;
		this.ritorniFalliti.push({ ...f, id, at: Date.now() });
		this.annuncia(
			f.k === undefined
				? m.chat_turno_ritorno_fallito_annuncio()
				: m.chat_turno_annullo_fallito_annuncio()
		);
		const risposta = this.messages[f.idx]?.id;
		if (risposta) this.#agganci.fuocoDopo?.(risposta, 'riprova-il-ritorno');
	}
	/** «Riprova» sulla riga d'errore: la riga se ne va, e si rifà la stessa cosa (se non riesce ancora, torna la riga). */
	riprovaIlRitorno = async (id: number): Promise<void> => {
		const f = this.ritorniFalliti.find((x) => x.id === id);
		if (!f) return;
		this.ritorniFalliti = this.ritorniFalliti.filter((x) => x.id !== id);
		this.#agganci.primaDiChiedere?.();
		if (f.k === undefined) await this.#tornaAPrima(f.idx);
		else await this.annullaIlRitorno(f.idx, f.k);
	};
	/**
	 * I ritorni della chat come righe della conversazione (percorso, `.evento-riga`, P6): ognuno all'ora in cui è successo, con
	 * «Annulla il ritorno» finché c'è il punto per farlo; annullato, la stessa riga lo dice. Non sono più dentro il turno
	 * tornato indietro: il ritorno è un fatto della chat, nell'ordine del tempo.
	 */
	righeDiRitorno = (): RigaRitorno[] => {
		const out: RigaRitorno[] = [];
		this.messages.forEach((msg, idx) => {
			ripristino.ritorniDi(msg.ripristino).forEach((r, k) => {
				const domanda = this.messages.slice(0, idx).findLast((x) => x.role === 'user');
				out.push({
					chiave: `${msg.id}-r${k}`,
					id: msg.id,
					idx,
					k,
					at: r.at,
					punto: domanda?.at,
					annullato: r.annullato,
					annullabile: !!r.annulla && !r.annullato && !this.streaming
				});
			});
		});
		return out.sort((a, b) => a.at - b.at);
	};
	/** «Torna a prima di questa risposta» si offre sulle risposte che hanno cambiato dei file, a turno fermo. */
	puoTornarePrima = (msg: UiMessage): boolean =>
		!this.streaming && !!msg.ripristino?.cambiati && !ripristino.ritornoInCorso(msg.ripristino);

	// ---------- L'invio ----------
	invia = async (
		prompt: string,
		images: ImageAttachment[] = [],
		docs: DocAttachment[] = [],
		opts?: {
			dettato?: boolean;
			/** Il turno nasce da «Ferma e manda ora» (#396): arriva sfumando al posto del messaggio che se n'è andato. */
			passaggio?: boolean;
			/** Il messaggio che sta aprendo il turno (in transito): non rende la chat occupata per sé (#396). */
			apertura?: string;
			/** L'ordine in cui la persona lo aveva scritto, se il messaggio è uno che aspettava e la chat era occupata: lo ritrova al suo posto (#396). */
			seq?: number;
			/** Le parti della pagina indicate con «Indica una parte» (D4): i nomi si vedono nella domanda; il contesto
			 *  (i selettori, il testo) e le foto delle parti vanno solo all'AI, davanti alla domanda: le foto non entrano
			 *  nel turno (sono quasi trasparenti: nel turno erano un quadrato vuoto, c P2). */
			parti?: { nomi: string[]; contesto: string; immagini?: ImageAttachment[]; ricordo?: unknown };
		}
	): Promise<void> => {
		// mentre l'AI lavora il campo resta aperto (#396): il messaggio aspetta, o entra nel lavoro, secondo la CLI. Fra il turno fermato e quello di «Ferma e manda ora» il
		// campo è ancora «al lavoro»: ciò che si scrive adesso aspetta il turno nuovo
		if (this.#occupata(opts)) return this.#mentreLavora(prompt, images, docs, opts);
		const p = this.#p;
		const messages = this.messages;
		// il passaggio a un'altra AI che sta scrivendo il file (di solito è un attimo): la richiesta parte quando la chat è pronta (#345)
		if (this.passaggio?.stato === 'prepara') {
			// una richiesta aspetta già la stessa preparazione (doppio clic su «Riprova la stessa domanda», dettatura e Invio): la seconda non fa un secondo turno. Se dice
			// un'altra cosa, torna nel campo e la persona la manda dopo
			if (this.#inAttesaDelPassaggio !== undefined) {
				if (prompt.trim() !== this.#inAttesaDelPassaggio) {
					// la richiesta diversa torna nel campo, e subito nella bozza della sua chat (come ogni testo che torna): se l'app muore adesso non si perde
					if (prompt)
						this.#p.onRestituisci?.(this.#chatId, [{ id: crypto.randomUUID(), testo: prompt }]);
					composerDraft.set(prompt, images, docs, {
						prima: true,
						n: prompt ? 1 : 0,
						gruppo: 'rinuncia'
					});
				}
				return;
			}
			this.#inAttesaDelPassaggio = prompt.trim();
			// il posto di questa richiesta fra quelle che la persona ha scritto è questo, non quello che avrà dopo l'attesa
			const seq = opts?.seq ?? this.#seq++;
			try {
				await this.#preparazione;
			} finally {
				this.#inAttesaDelPassaggio = undefined;
			}
			// «Ferma» è arrivato mentre la chat si preparava (il messaggio aspettava di partire e non era ancora un turno): non parte, torna nel campo
			const fermato = opts?.apertura
				? this.inTransito.find((x) => x.id === opts.apertura && x.fermato)
				: undefined;
			if (fermato) {
				this.#fermatoMentreAspettava(fermato);
				return;
			}
			// la persona ha lasciato la chat mentre la preparava: la richiesta non parte da una schermata che non c'è più, e il suo testo resta nella bozza della sua chat
			if (this.#smontata) {
				if (prompt)
					this.#p.onRestituisci?.(this.#chatId, [{ id: crypto.randomUUID(), testo: prompt }]);
				return;
			}
			// mentre aspettava la preparazione un'altra richiesta può aver aperto il suo turno (la persona ha scelto di nuovo l'AI di prima: il passaggio non c'è più e la richiesta dopo è
			// passata): un turno solo aperto per chat. Questa aspetta, o va in fila, come ogni invio mentre la chat lavora (#396, settimo giro)
			if (this.#occupata(opts)) return this.#mentreLavora(prompt, images, docs, { ...opts, seq });
		}
		this.#turnoDettato = opts?.dettato ?? false;
		const isFirst = messages.length === 0;
		let chosenFolderName: string | undefined;
		const chiediNome = this.#agganci.chiediNome;
		if (
			isFirst &&
			!this.#currentProjectDir &&
			!this.boundFolder &&
			p.onEnsureProject &&
			chiediNome
		) {
			const name = await chiediNome(prompt);
			if (name === null) {
				composerDraft.set(prompt, images);
				return;
			}
			chosenFolderName = name;
		}
		this.#agganci.turnoParte?.(opts?.passaggio ? { passaggio: true } : undefined);
		const blocks: UiBlock[] = [];
		if (prompt)
			blocks.push({ kind: 'text', id: this.#nid(), role: 'user', sentences: [prompt], draft: '' });
		if (images.length > 0) blocks.push({ kind: 'image', id: this.#nid(), images });
		if (docs.length > 0)
			blocks.push({
				kind: 'file',
				id: this.#nid(),
				files: docs.map((d) => ({ name: d.name, mediaType: d.mediaType, size: d.size }))
			});
		this.#sceltaTurno = this.selectedModelId || undefined;
		this.#modelloTurno = undefined;
		this.#costoTurno = undefined;
		const nota = this.#notaDiRitorno();
		// la chat passa a un'altra AI o a un altro account con questa richiesta (#345): la domanda ricorda ciò che la riga dice, così
		// riaprendo la chat la riga resta uguale; la riga in fondo (`passaggio`) lascia il posto a quella della domanda
		const selDelTurno = parseSelection(this.selectedModelId);
		const chiave = chiaveAi(selDelTurno);
		const ultima = isFirst ? undefined : this.#chiaveUltima();
		const cambia = !!selDelTurno && !!ultima && chiave !== ultima;
		const daScelta = cambia ? this.#sceltaUltima() : '';
		const prima = { id: this.#lastSessionId, chiave: this.#chiaveSessione };
		const dellaRiga = this.passaggio?.a === this.selectedModelId ? this.passaggio : null;
		const comeDice = cambia
			? this.#rigaDel({ a: this.selectedModelId, ritorno: false, file: false, at: 0 })
			: null;
		const idDomanda = this.#nid();
		messages.push({
			id: idDomanda,
			...(opts?.apertura ? { daId: opts.apertura } : {}),
			role: 'user',
			blocks,
			at: Date.now(),
			...(opts?.parti?.nomi.length ? { parti: opts.parti.nomi } : {}),
			...(this.#sceltaTurno ? { scelta: this.#sceltaTurno } : {}),
			...(cambia
				? {
						passaggio: {
							at: dellaRiga?.at ?? Date.now(),
							...(comeDice
								? {
										chi: comeDice.chi,
										...(comeDice.account ? { account: comeDice.account } : {}),
										modello: comeDice.modello
									}
								: {}),
							...(this.#sessioni[chiave] ? { ritorno: true as const } : {}),
							...((dellaRiga?.file ?? this.#puoScrivere()) ? { file: true as const } : {})
						}
					}
				: {}),
			...this.#livelloDelTurno()
		});
		// il messaggio che aspettava il movimento per aprire questo turno è nella chat: non è più «in transito» (#396, quarto giro)
		if (opts?.apertura) this.#togliTransito(opts.apertura);
		this.passaggio = null;
		this.#domandaDelTurno = idDomanda;
		const indiceDomanda = messages.length - 1;
		// il nome scelto per una cartella nuova vale per la chat e per la cartella; in una cartella che c'è già la chat si
		// chiama dal suo primo messaggio: col nome del progetto, tutte le chat del progetto si chiamavano uguali
		// (trovato dalla suite personas il 05/11/2026), e il progetto la colonna lo mostra già come intestazione
		if (isFirst) p.onFirstMessage?.(chosenFolderName ?? prompt);
		this.#persisti();
		// «Da qui risponde Sonnet»: la riga si vede sopra la domanda, e lo screen reader la sente (#379: la conversazione
		// non è più una regione viva)
		const cambio = this.cambioDiModello(messages.length - 1);
		if (cambio && !cambio.ai) this.annuncia(cambio.annuncio);
		this.#turnAssistantIdx = -1;
		this.#turnHadError = false;
		this.#erroreVisto = false;
		this.#aspettaLaRisposta = false;
		this.#interrompiPerLaDomanda = false;
		this.#haChiesto = false;
		this.#avvisatoAlSistema = false;
		this.turnStatus = '';
		this.#interrupting = false;
		this.#streamBlocks.clear();
		this.#annunciate = {};
		// gli indirizzi annunciati si contano turno per turno (#286): il server che muore a fine turno e che l'agente riavvia e
		// riannuncia al turno dopo non è «già visto»
		this.#urlVisti.clear();
		this.#buffer = [];
		this.paused = false;
		this.streaming = true;
		if (opts?.passaggio) {
			this.passaggioDomanda = idDomanda;
			this.#chiudiIlPassaggio();
			// chi aspettava il turno nuovo ora sta sotto di lui, e si vede
			this.messaggiInAttesa = this.messaggiInAttesa.map((x) => {
				if (!x.nascosto) return x;
				const { nascosto: _tolto, ...resto } = x;
				return { ...resto, turno: idDomanda };
			});
		}
		if (!this.#lastSessionId) this.#initVisto = false; // un processo nuovo: la sua riga `system/init` non è ancora arrivata
		this.#aggiornaModo(); // l'invito del campo dice che cosa farà la CLI di un messaggio scritto adesso (#396)
		turnoInizia(); // il motore audio si sveglia adesso, dentro il gesto dell'invio, per il suono di fine
		this.inizioTurno = Date.now();
		this.version++;
		this.#startPhrases();
		if (preferences.verbosity === 'interval') this.#startInterval();
		// l'invio vero e proprio è in corso: se l'AI nuova non parte, è il passaggio che non è riuscito (#345)
		let inInvio = false;
		// da qui il processo sta partendo, anche se ancora aspetta la cartella o il controllo dei profili: un messaggio scritto adesso aspetta il processo (non è «in fila» a una CLI che
		// non c'è), e «Ferma» premuto adesso ferma il turno appena c'è (#396, quinto giro)
		this.#avvioInCorso = true;
		try {
			if (!this.#currentProjectDir && p.onEnsureProject)
				this.#currentProjectDir = await p.onEnsureProject(chosenFolderName ?? prompt);
			const sel = parseSelection(this.selectedModelId);
			if (sel) {
				if (isFirst) {
					p.onModelSel?.(sel);
					this.chosenModelId = this.selectedModelId;
				}
				if (preferences.ultimaAi !== this.selectedModelId)
					preferences.setUltimaAi(this.selectedModelId);
			}
			// un account che Reasonance non usa (la CLI dice che ha l'accesso, ma è di un altro account, o non è quello di prima: F22, P20, P21;
			// vale anche per quello di sempre) non fa partire la chat: il suo login è di un altro e la chat userebbe il suo abbonamento. Si dice
			// come per l'accesso perso (C21), prima che l'AI parta. All'avvio, finché non si è guardato chi sono gli account, si aspetta (poco)
			const cliBloccata = cliDellaScelta(sel);
			const contoBloccato = accountDellaScelta(sel);
			if (cliBloccata && profili.haProfili(cliBloccata)) await profili.controlloFinito(cliBloccata);
			if (cliBloccata && profili.bloccato(cliBloccata, contoBloccato)) {
				const r = profili.rifiuto(cliBloccata, contoBloccato);
				for (const e of eventiAccessoPerso(
					'account-non-in-uso',
					r?.tipo === 'diverso'
						? m.chat_turno_account_non_in_uso_diverso({
								email: r.email,
								era: r.era ?? m.transport_profili_un_altro()
							})
						: m.chat_turno_account_non_in_uso_doppio({
								email: r?.email ?? m.transport_profili_un_altro()
							})
				))
					this.#apply(e);
				this.#avvioInCorso = false;
				this.version++;
				return;
			}
			// Ogni turno porta il suo modello (#350): se è cambiato, il trasporto lo passa alla stessa sessione. Una
			// chat vecchissima senza modello salvato riprende sull'abbonamento, come ha sempre fatto (#195): la scelta
			// di adesso potrebbe essere un'altra AI, che non conosce quella sessione.
			// ogni AI ha la sua sessione (#345): quella dell'AI scelta, mai l'ultima della chat
			const sessione = this.#sessioni[chiave];
			let sessioneDelTurno = sessione?.sessionId;
			let routing: ReturnType<typeof instradamento> =
				sessioneDelTurno && !p.modelSel && !this.chosenModelId ? {} : instradamento(sel);
			// «Automatico» con una CLI che lo dice «il primo del suo elenco» (Codex, RSNNC/reasonance#2): il modello si passa
			// e si sa già chi risponde, anche se la CLI non lo dice nei suoi eventi
			if (routing.channel === 'cli' && routing.cli && (routing.model ?? 'default') === 'default') {
				const scelto = startupState.modelloDiAutomatico(routing.cli as CliTutte, routing.profile);
				if (scelto) {
					routing = { ...routing, model: scelto.id };
					this.#modelloTurno = scelto.id;
					this.modelloInUso = scelto.nome;
					// la chiave di questa scelta, adesso che la domanda c'è (prima della domanda la scelta di una chat col modello fissato non è ancora la sua)
					this.#modelloDi = chiaveAi(sel);
					if (this.#turnAssistantIdx >= 0)
						this.messages[this.#turnAssistantIdx]!.modello = scelto.id;
				}
			}
			// il livello di ragionamento (#417) va con ogni turno di una CLI, anche Automatico: così si torna indietro
			if (routing.channel === 'subscription' || routing.channel === 'cli')
				routing = {
					...routing,
					effort: this.livello,
					// il livello di serie del modello che parte (#421): Codex col processo della chat lo manda su «Automatico»
					...(this.livelliDelModello.predefinito
						? { effortDiSerie: this.livelliDelModello.predefinito }
						: {})
				};
			const cwd = this.#currentProjectDir;
			const history = flattenHistory(messages.slice(0, -1));
			this.#avvioInCorso = true;
			// la cartella spostata o rinominata con l'app aperta (#426): niente file, fotografia né CLI, lo dice la scheda. Prima del file della chat: con la cartella
			// che non c'è la scrittura fallirebbe e la riga direbbe «Non riesco a salvare la chat…» con un «Riprova» che non può riuscire
			if (cwd && !(await cartellaCe(cwd))) throw new CartellaSparita(cwd);
			// il file della chat si riscrive con tutto ciò che c'è, prima che l'AI nuova lo rilegga: se non si scrive la richiesta non parte (#345)
			if (cambia && this.#puoScrivere()) {
				try {
					await this.#scriviIlFile();
					this.#fileEsiste = true;
				} catch (e) {
					return this.#rinuncia('file', e, {
						prompt,
						images,
						docs,
						parti: !!opts?.parti?.nomi.length,
						da: daScelta,
						prima,
						a: this.selectedModelId
					});
				}
			}
			// ciò che l'AI non ha visto (#345): la chat intera la prima volta che entra, poi solo ciò che è successo intanto. Il canale API
			// riceve già il testo come cronologia (`history`): se dalla sua ultima volta è successo altro, la sua sessione riparte da lì
			// con tutto il testo, e la nota dice solo chi ha risposto e che cosa è stato fatto
			const api = routing.channel === 'api';
			let daVedere = sessione ? sessione.visto + 1 : 0;
			// un'AI che torna e dopo la sua ultima volta trova solo messaggi suoi (una risposta lasciata a metà) non ha niente da ricevere
			if (sessione && !this.#haLavoratoAltri(daVedere, indiceDomanda, chiave))
				daVedere = indiceDomanda;
			if (api && sessione && daVedere < indiceDomanda) {
				sessioneDelTurno = undefined;
				daVedere = 0;
			}
			const notaAi =
				!isFirst && daVedere < indiceDomanda
					? notaDelPassaggio(messages.slice(0, indiceDomanda), {
							da: daVedere,
							per: identita(sel).nome,
							chi: (r) => this.#chiHaRisposto(r),
							file: this.#fileEsiste
								? percorsoDelFile(nomeDelFile(this.#p.titolo?.() ?? '', this.#p.chatKey ?? ''))
								: undefined,
							senzaTesto: api
						})
					: '';
			const conDocumenti = foldTextDocuments(
				opts?.parti?.contesto ? `${opts.parti.contesto}${prompt}` : prompt,
				docs
			);
			const transportPrompt = [notaAi, nota, conDocumenti].filter(Boolean).join('\n\n');
			const pdfs = docs
				.filter((d): d is Extract<DocAttachment, { kind: 'pdf' }> => d.kind === 'pdf')
				.map(pdfToDocumentAttachment);
			// la fotografia dei file prima che l'AI li tocchi (#353): «Ferma» premuto nel frattempo aspetta l'invio
			this.#puntoTurno = await this.#puntoPrimaDelTurno(cwd);
			this.puntoInCorso = this.#puntoTurno;
			// chi ha cambiato chat prima che l'AI partisse non la fa partire: nessuno ascolterebbe più (#382)
			if (this.#lasciata) {
				this.#avvioInCorso = false;
				// la domanda dice già l'AI nuova: la chat la ricorda, o riaprendola la testata direbbe l'AI di prima e il messaggio dopo farebbe un passaggio non scelto
				if (cambia && sel) p.onModelSel?.(sel);
				return;
			}
			// l'AI di prima non resta accesa: il suo processo si ferma (la sua sessione resta sul disco, e tornando riprende), e da qui l'id
			// è quello dell'AI nuova (o nessuno, se non ha ancora lavorato qui)
			if (this.#lastSessionId && this.#chiaveSessione !== chiave)
				await p.adapter.stop(this.#lastSessionId).catch(() => {});
			this.#lastSessionId = sessioneDelTurno;
			this.#chiaveSessione = chiave;
			this.#cliDelTurno = cliDellaScelta(sel) ?? null;
			const lastSessionId = sessioneDelTurno;
			inInvio = true;
			this.#sendInCorso = true;
			this.#lastSessionId = await p.adapter.send({
				prompt: transportPrompt,
				...(images.length || opts?.parti?.immagini?.length
					? { images: [...(opts?.parti?.immagini ?? []), ...images] }
					: {}),
				...(pdfs.length ? { documents: pdfs } : {}),
				...routing,
				...(lastSessionId ? { sessionId: lastSessionId } : {}),
				...(cwd ? { cwd } : {}),
				...(history.length ? { history } : {})
			});
			inInvio = false;
			this.#sendInCorso = false;
			this.#avvioInCorso = false;
			riOffri(); // una richiesta di chiave arrivata prima che si sapesse l'id della sessione (#398)
			// il turno è partito: ciò che la persona ha scritto intanto si dà alla CLI che lo sa prendere (#396)
			this.#consegnaLeAttese();
			// cambiata chat mentre partiva: il processo c'è adesso, e si spegne come quello di ogni chat lasciata (#382)
			if (this.#lasciata) {
				this.#registraSessione(chiave, this.#lastSessionId, indiceDomanda);
				if (cambia && sel) p.onModelSel?.(sel);
				void p.adapter.stop(this.#lastSessionId);
				return;
			}
			registra(
				this.#origine,
				cwd
					? m.chat_turno_registro_avviato_in({
							nome: this.#origine,
							cartella: cwd.split(/[\\/]/).filter(Boolean).pop() ?? ''
						})
					: m.chat_turno_registro_avviato({ nome: this.#origine }),
				[
					cwd ? m.chat_turno_registro_dettaglio_cartella({ percorso: cwd }) : null,
					this.#lastSessionId
						? m.chat_turno_registro_dettaglio_sessione({ id: this.#lastSessionId })
						: null,
					lastSessionId ? m.chat_turno_registro_dettaglio_riprende() : null
				]
					.filter(Boolean)
					.join('\n')
			);
			this.#registraSessione(chiave, this.#lastSessionId, indiceDomanda);
			// la scelta dell'AI nuova si salva con la chat solo ora che la sua richiesta è partita (#345): se non parte, la chat resta com'era
			if (cambia && sel) p.onModelSel?.(sel);
			// la domanda dell'AI è arrivata prima che l'invio avesse un id: adesso che c'è, il turno si interrompe (#356)
			if (this.#interrompiPerLaDomanda && this.#lastSessionId) {
				this.#interrompiPerLaDomanda = false;
				void this.#p.adapter.interrupt(this.#lastSessionId).catch(() => {});
			}
			// «Ferma» premuto prima che l'invio avesse un id: adesso che c'è, il turno si ferma davvero
			if (this.#fermaInAttesa) {
				this.#fermaInAttesa = false;
				// la richiesta di fermare, adesso che c'è un processo (ciò che «Ferma» fa ai messaggi lo ha già fatto quando è stato premuto)
				await this.#interrompi({ replay: true });
			}
		} catch (e) {
			this.#sendInCorso = false;
			this.#avvioInCorso = false;
			this.#fermaInAttesa = false;
			// un'altra AI che non parte (#345): la richiesta torna nel campo e la chat resta con l'AI di prima, con «Riprova» sulla riga
			if (cambia && inInvio && !(e instanceof CartellaSparita))
				return this.#rinuncia('parte', e, {
					prompt,
					images,
					docs,
					parti: !!opts?.parti?.nomi.length,
					da: daScelta,
					prima,
					a: this.selectedModelId
				});
			// l'avvio fallito sblocca l'interfaccia invece di restare «al lavoro» per sempre (#98). Il lato Rust rifiuta con
			// una stringa (`Err(String)`), non con un Error: è l'errore vero, e «Mostra l'errore» lo deve far vedere
			const sparita = e instanceof CartellaSparita;
			const vero = e instanceof Error ? e.message : typeof e === 'string' ? e.trim() : '';
			const message = sparita
				? m.chat_errore_cartella_sparita_vero({ percorso: e.cartella })
				: vero || m.chat_turno_impossibile_avviare({ nome: nomeInterlocutore(this.selezione) });
			this.#ensureAssistant().blocks.push({
				kind: 'error',
				id: this.#nid(),
				message,
				...(sparita ? { code: CARTELLA_SPARITA } : {}),
				registro: registraErrore(
					this.#origine,
					m.chat_turno_non_partito({ nome: this.ai.nome }),
					message
				)
			});
			this.#turnHadError = true;
			playEarcon('error');
			this.#alSistema(eventoDiErrore(undefined, message));
			this.turnStatus = m.chat_turno_errore_generico();
			this.#finishTurn();
			this.version++;
		}
	};

	// ---------- Scrivere mentre l'AI lavora (#396) ----------

	/** Che cosa farà la CLI di un messaggio scritto adesso, dal processo vivo se c'è; se no dalla ricetta. Da qui si decide a chi dare il messaggio. */
	#calcolaModo(): MidTurnMode {
		// scelta un'altra AI mentre una lavora (#345): ciò che si scrive adesso è per l'AI scelta, non per quella al lavoro. Lo tiene la chat («Parte quando {nome} ha finito») e parte
		// alla fine del turno col passaggio, non nella fila di una CLI che lo leggerebbe nel suo turno (#396, sesto giro)
		if (this.passaggio?.stato === 'dopo-turno') return 'after-turn';
		const vivo = this.#lastSessionId && !this.#avvioInCorso;
		if (vivo) return this.#p.adapter.midTurn?.(this.#lastSessionId) ?? 'after-turn';
		return this.#modoDellaRicetta();
	}
	#modoDellaRicetta(): MidTurnMode {
		const cli = cliDellaScelta(this.selezione);
		return cli ? (ricetta(cli).midTurn ?? 'after-turn') : 'after-turn';
	}
	/**
	 * Lo stesso, per ciò che si vede (l'invito del campo, le parole e il posto dei messaggi in attesa): finché la CLI non ha detto che cosa sa fare (`system/init`, un attimo
	 * dopo la partenza) vale ciò che dice la ricetta, così non cambia due volte nel primo secondo. Se poi dice di non saperlo, vale quello.
	 */
	#modoMostrato(): MidTurnMode {
		const vero = this.#calcolaModo();
		if (this.passaggio?.stato === 'dopo-turno') return vero;
		return vero === 'after-turn' && !this.#initVisto ? this.#modoDellaRicetta() : vero;
	}
	#aggiornaModo(): void {
		this.modoMentreLavora = this.#modoMostrato();
	}

	#aggiungiTransito(a: MessaggioInAttesa, resto: Omit<InTransito, keyof MessaggioInAttesa>): void {
		this.inTransito = [...this.inTransito.filter((x) => x.id !== a.id), { ...a, ...resto }];
		this.#salvaAttese();
	}
	#togliTransito(id: string): void {
		if (!this.inTransito.some((x) => x.id === id)) return;
		this.inTransito = this.inTransito.filter((x) => x.id !== id);
		this.#salvaAttese();
	}
	/** I messaggi salvati con la chat: quelli che aspettano, e quelli in transito che non sono ancora altrove (#396). */
	#salvaAttese(forza = false): void {
		// la chat lasciata ha già tolto la lista: i messaggi restano salvati com'erano, e tornano nel campo quando la chat si riapre
		if (!forza && (this.#smontata || this.#lasciata)) return;
		this.#ultimeAttese = [
			...this.messaggiInAttesa
				.filter((x) => x.stato !== 'presa')
				.map((x) => ({ id: x.id, testo: x.testo })),
			// per id: un messaggio con lo stesso testo di uno già nella chat è un altro messaggio
			...this.inTransito
				.filter((x) => !this.#giaNellaChat(x.id))
				.map((x) => ({ id: x.id, testo: x.testo }))
		];
		this.#p.onAttese?.(this.#chatId, this.#ultimeAttese);
	}
	/** Il messaggio che aspettava con questo id è già nella chat (come domanda o come letto)? Il testo non c'entra: due «ok» sono due messaggi. */
	#giaNellaChat(id: string): boolean {
		return this.messages.some(
			(m) => m.daId === id || m.blocks.some((b) => b.kind === 'preso' && b.daId === id)
		);
	}

	/** La schermata lo chiama quando la lista o i messaggi in transito cambiano: i messaggi che aspettano si salvano con la chat. */
	salvaLeAttese = (): void => this.#salvaAttese();

	/** Il messaggio in attesa con questo id (la lista è `$state.raw`: si cambia sostituendola, mai toccando un messaggio). */
	#trova(id: string): MessaggioInAttesa | undefined {
		return this.messaggiInAttesa.find((x) => x.id === id);
	}
	#cambia(id: string, patch: Partial<MessaggioInAttesa>): MessaggioInAttesa | undefined {
		let nuovo: MessaggioInAttesa | undefined;
		this.messaggiInAttesa = this.messaggiInAttesa.map((x) =>
			x.id === id ? (nuovo = { ...x, ...patch }) : x
		);
		return nuovo;
	}
	#togli(id: string): void {
		this.messaggiInAttesa = this.messaggiInAttesa.filter((x) => x.id !== id);
	}

	/** I blocchi che un messaggio della persona porta nella storia: il testo, le immagini e i file allegati. */
	#blocchiDelMessaggio(
		testo: string,
		immagini: readonly ImageAttachment[],
		documenti: readonly DocAttachment[]
	): UiBlock[] {
		const blocks: UiBlock[] = [];
		if (testo)
			blocks.push({ kind: 'text', id: this.#nid(), role: 'user', sentences: [testo], draft: '' });
		if (immagini.length > 0)
			blocks.push({ kind: 'image', id: this.#nid(), images: immagini.slice() });
		if (documenti.length > 0)
			blocks.push({
				kind: 'file',
				id: this.#nid(),
				files: documenti.map((d) => ({ name: d.name, mediaType: d.mediaType, size: d.size }))
			});
		return blocks;
	}

	/** Ciò che arriva all'AI di un messaggio scritto mentre lavora: il contesto delle parti indicate, il testo e i file di testo. */
	#perLAi(a: MessaggioInAttesa) {
		const prompt = foldTextDocuments(
			a.parti?.contesto ? `${a.parti.contesto}${a.testo}` : a.testo,
			a.documenti
		);
		const immagini = [...(a.parti?.immagini ?? []), ...a.immagini];
		const pdf = a.documenti
			.filter((d): d is Extract<DocAttachment, { kind: 'pdf' }> => d.kind === 'pdf')
			.map(pdfToDocumentAttachment);
		return { prompt, immagini, pdf };
	}

	/**
	 * La persona ha scritto mentre l'AI lavora (`invia` con un turno in corso, #396). Che cosa succede lo dice la CLI (`modoMentreLavora`): Claude Code
	 * lo legge appena finisce il passo in corso (nel frattempo sta in attesa e si può ritirare); Codex lo legge subito; le altre aspettano la fine del turno
	 * (la chat lo tiene). Dopo «Ferma», mentre il turno si chiude, il messaggio non è da restituire: parte appena il turno è chiuso.
	 */
	async #mentreLavora(
		prompt: string,
		immagini: ImageAttachment[],
		documenti: DocAttachment[],
		opts?: {
			dettato?: boolean;
			seq?: number;
			apertura?: string;
			parti?: { nomi: string[]; contesto: string; immagini?: ImageAttachment[]; ricordo?: unknown };
		}
	): Promise<void> {
		const a: MessaggioInAttesa = {
			id: crypto.randomUUID(),
			testo: prompt,
			immagini,
			documenti,
			...(opts?.parti ? { parti: opts.parti } : {}),
			at: Date.now(),
			dettato: opts?.dettato ?? false,
			chi: 'chat',
			stato: 'attesa',
			seq: opts?.seq ?? this.#seq++,
			turno: this.#domandaDelTurno ?? '',
			// scritto mentre il turno si chiude («Ferma»): parte appena è chiuso. Scritto nel passaggio di «Ferma e manda ora» il turno è già chiuso: aspetta quello nuovo, sotto di
			// lui, e fino a che non c'è non si vede
			...(this.inPassaggio
				? { nascosto: true as const }
				: this.#interrupting && this.streaming
					? { dopoFerma: true as const }
					: {})
		};
		// il processo non c'è ancora (il turno sta partendo), non ha ancora detto che cosa sa fare (`system/init`) o il turno si sta chiudendo: lo tiene la chat, e appena si sa
		// si dà alla CLI che lo sa prendere (`#consegnaLeAttese`). Se uno aspetta già così, anche i successivi: la fila della CLI deve avere l'ordine in cui sono stati scritti
		const inConsegna = this.messaggiInAttesa.some((x) => x.chi === 'chat' && !x.dopoFerma);
		// senza sessione (la prima domanda di una chat nuova sta ancora aspettando la cartella o il controllo dei profili: `streaming` è già vero, il processo non c'è) la CLI non ha
		// niente a cui dare il messaggio: resta della chat, e `#consegnaLeAttese` lo dà quando il processo è partito (#396, quinto giro)
		const modo =
			(this.#interrupting && this.streaming) ||
			this.inPassaggio ||
			this.#avvioInCorso ||
			!this.#lastSessionId ||
			inConsegna
				? 'after-turn'
				: this.#calcolaModo();
		if (modo === 'immediate') {
			const fatto = this.#subito(a);
			// il messaggio che aspettava di aprire un turno e ha trovato la chat occupata è tornato fra quelli in attesa: non è più «in transito»
			if (opts?.apertura) this.#togliTransito(opts.apertura);
			return fatto;
		}
		if (modo === 'next-step') a.chi = 'cli';
		// nell'ordine in cui la persona li ha scritti (uno che torna dalla chat occupata ritrova il suo posto)
		this.messaggiInAttesa = [...this.messaggiInAttesa, a].sort(
			(x, y) => (x.seq ?? 0) - (y.seq ?? 0)
		);
		if (opts?.apertura) this.#togliTransito(opts.apertura);
		this.#annunciaInAttesa();
		this.version++;
		if (a.chi === 'cli') await this.#allaCli(a);
	}

	/**
	 * La chat è occupata: un invio non apre un turno, aspetta o entra nel lavoro. Lo è mentre un turno lavora, mentre «Ferma e manda ora» aspetta il turno nuovo, mentre un messaggio sta
	 * per diventare un turno (il movimento non è finito) e finché la CLI ha dei messaggi in fila o in ritiro: un turno normale accanto ai suoi farebbe cominciare il messaggio in fila
	 * dentro il turno di quello nuovo, e la risposta di uno finirebbe sotto l'altro (#396, quarto giro). `opts.apertura` è il messaggio che sta aprendo il turno: per lui non vale.
	 */
	#occupata(opts?: { passaggio?: boolean; apertura?: string }): boolean {
		if (this.streaming || (this.inPassaggio && !opts?.passaggio)) return true;
		// chi sta aprendo il suo turno trova la chat occupata se un turno è già in corso o se la CLI ha ancora messaggi in fila (aprirebbe un turno accanto ai loro: va in fila anche lui)
		if (opts?.apertura) return this.#cliInFila();
		// chi sta aprendo il suo turno non aspetta gli altri che lo aprono: il primo a farlo lo apre, gli altri trovano il turno in corso e aspettano
		if (!opts?.apertura && this.inTransito.some((x) => x.fase === 'apertura')) return true;
		return this.#cliInFila();
	}

	/** La CLI ha messaggi in fila (o in ritiro, o in volo verso di lei) che non ha ancora letto. I messaggi di Codex in volo non sono una fila: entrano nel turno in corso, e se non c'è lo dice la risposta. */
	#cliInFila(): boolean {
		return this.messaggiInAttesa.some((x) => x.chi === 'cli' && !x.subito && x.stato !== 'presa');
	}

	/** «In attesa. Claude lo legge appena finisce il passo in corso.» (voce 11), con il numero da due in su. */
	#annunciaInAttesa(): void {
		const nome = this.ai.nome;
		const n = this.messaggiInAttesa.length;
		const base =
			this.modoMentreLavora === 'after-turn' || this.modoMentreLavora === 'immediate'
				? m.chat_attesa_annuncio_fine_lavoro({ nome })
				: m.chat_attesa_annuncio_fine_passo({ nome });
		this.annuncia(
			this.modoMentreLavora === 'next-step' && n > 1
				? `${base} ${m.chat_attesa_annuncio_conteggio({ n })}`
				: base
		);
	}

	/** Il messaggio va a Claude Code: la CLI lo tiene in fila e dirà con i suoi eventi quando lo legge. Com'è andato il passaggio torna come evento (`consegna`). */
	async #allaCli(a: MessaggioInAttesa): Promise<void> {
		const sessione = this.#lastSessionId;
		if (!sessione) {
			// niente a cui darlo: torna alla chat, che lo darà quando il processo c'è. Non resta «della CLI» senza che la CLI lo abbia (la chat sarebbe ferma: `#cliInFila` vero per sempre)
			this.#evento(a.id, { t: 'consegna', esito: 'no-turn' });
			return;
		}
		// finché la CLI non risponde il messaggio non è «in fila» (`inVolo`): ciò che la persona decide intanto lo si compie quando risponde
		this.#cambia(a.id, { inVolo: true });
		const { prompt, immagini, pdf } = this.#perLAi(a);
		try {
			const esito = await this.#p.adapter.steer?.({
				sessionId: sessione,
				messageId: a.id,
				prompt,
				...(immagini.length ? { images: immagini } : {}),
				...(pdf.length ? { documents: pdf } : {}),
				...(this.#currentProjectDir ? { cwd: this.#currentProjectDir } : {})
			});
			this.#evento(a.id, { t: 'consegna', esito: esito === 'queued' ? 'queued' : 'no-turn' });
		} catch (e) {
			// la riga non è arrivata alla CLI: il messaggio torna nel campo, come se la persona lo avesse ritirato
			registraErrore(this.#origine, m.chat_turno_non_partito({ nome: this.ai.nome }), String(e));
			this.#evento(a.id, { t: 'consegna', esito: 'errore' });
		}
	}

	/**
	 * Codex: il messaggio entra subito nel turno in corso; non c'è niente da aspettare né da ritirare (voce 13). Fino a che l'app-server non risponde sta nella lista, nascosto: la
	 * risposta (o il suo errore, o la fine del processo) decide, mai un tempo. Se la chat è stata lasciata, resta salvato con lei.
	 */
	async #subito(a: MessaggioInAttesa): Promise<void> {
		const sessione = this.#lastSessionId;
		const { prompt, immagini, pdf } = this.#perLAi(a);
		const inVolo = {
			...a,
			chi: 'cli' as const,
			stato: 'attesa' as const,
			subito: true as const,
			inVolo: true as const,
			nascosto: true as const
		};
		this.messaggiInAttesa = this.#trova(a.id)
			? this.messaggiInAttesa.map((x) => (x.id === a.id ? inVolo : x))
			: [...this.messaggiInAttesa, inVolo];
		try {
			const esito = sessione
				? await this.#p.adapter.steer?.({
						sessionId: sessione,
						messageId: a.id,
						prompt,
						...(immagini.length ? { images: immagini } : {}),
						...(pdf.length ? { documents: pdf } : {}),
						...(this.#currentProjectDir ? { cwd: this.#currentProjectDir } : {})
					})
				: undefined;
			this.#evento(a.id, { t: 'consegna', esito: esito === 'taken' ? 'taken' : 'no-turn' });
		} catch (e) {
			// l'app-server ha rifiutato, o il processo è uscito: il messaggio non è dato per letto, torna nel campo con la frase di un errore
			registraErrore(this.#origine, m.chat_turno_non_partito({ nome: this.ai.nome }), String(e));
			this.#evento(a.id, { t: 'consegna', esito: 'errore' });
		}
	}

	/**
	 * La schermata si è smontata mentre un messaggio stava per partire (#396): non parte, e resta salvato con la chat (tornerà nel campo quando la si riapre), insieme a ciò che
	 * aspettava già.
	 */
	#salvaPerDopo(parte: MessaggioInAttesa[]): void {
		// ciò che era già salvato con la chat resta; quello che stava per partire si aggiunge (per id: due messaggi con lo stesso testo sono due)
		const nuovi = parte.filter((x) => !this.#ultimeAttese.some((u) => u.id === x.id));
		if (!nuovi.length) return;
		this.#ultimeAttese = [
			...this.#ultimeAttese,
			...nuovi.map((x) => ({ id: x.id, testo: x.testo }))
		];
		this.#p.onAttese?.(this.#chatId, this.#ultimeAttese);
	}

	/**
	 * L'AI ha letto il messaggio (voce 12): sale nella risposta, nel punto in cui è entrato, e da lì è un messaggio come gli altri. Gli allegati che portava sono i
	 * blocchi che lo seguono. `subito`: Codex lo ha letto senza aspettare (la riga «letto subito» sta lì per poco).
	 */
	#preso(a: MessaggioInAttesa, subito = false, senzaAnnuncio = false): void {
		const risposta = this.#ensureAssistant();
		// un messaggio è letto una volta sola (#396): se la risposta ha già il suo blocco non se ne fa un secondo, qualunque sia l'ordine in cui arrivano `started` e l'esito di un ritiro
		if (risposta.blocks.some((b) => b.kind === 'preso' && b.daId === a.id)) return;
		const idBlocco = this.#nid();
		// Claude: il messaggio non se ne va subito, la presa è un gesto (la riga sfuma, poi sale); Codex lo legge subito e il suo messaggio nasce sopra il passo
		if (subito) this.#togli(a.id);
		else {
			this.#cambia(a.id, { stato: 'presa' });
			this.presiInAttesaDiSalire = [...this.presiInAttesaDiSalire, idBlocco];
			void this.#sali(a.id, idBlocco);
		}
		risposta.blocks.push({
			kind: 'preso',
			id: idBlocco,
			daId: a.id,
			testo: a.testo,
			at: a.at,
			...(a.parti?.nomi.length ? { parti: a.parti.nomi } : {}),
			...(subito ? { subito: true as const } : {})
		});
		for (const b of this.#blocchiDelMessaggio('', a.immagini, a.documenti)) risposta.blocks.push(b);
		this.#persisti();
		this.version++;
		if (subito) {
			this.annuncia(m.chat_attesa_annuncio_letto_subito({ nome: this.ai.nome }));
			return;
		}
		// il ritiro arrivato tardi ha il suo annuncio («{nome} ha già letto il tuo messaggio. Resta nella chat.»)
		if (senzaAnnuncio) return;
		// l'annuncio è uno solo per i messaggi letti insieme (stesso passo)
		if (!this.#presiDaDire.length) {
			queueMicrotask(() => {
				const n = this.#presiDaDire.length;
				this.#presiDaDire = [];
				const nome = this.ai.nome;
				if (n)
					this.annuncia(
						n === 1
							? m.chat_attesa_annuncio_letto({ nome })
							: m.chat_attesa_annuncio_letti({ nome, n })
					);
			});
		}
		this.#presiDaDire.push(a);
	}

	/**
	 * La presa (voce 12, `percorso-v1.8.47`): la riga di stato e il passo sfumano in `--t-rapido`; poi il messaggio in attesa se ne va e quello preso, che c'era già nascosto, si
	 * vede al suo posto sopra il passo e sale da dove stava (la sua cima di prima: `presaDa`). Mai due copie insieme.
	 */
	async #sali(idAttesa: string, idBlocco: string): Promise<void> {
		// la riga e il passo sfumano in `--t-rapido`: si aspetta che la riga abbia finito (la schermata lo sa dalla transizione, non da un conto di millisecondi)
		await this.#agganci.dopoLaRiga?.(idAttesa);
		const da = this.#agganci.postoDelMessaggio?.(idAttesa);
		if (da) this.presaDa.set(idBlocco, da);
		// in un solo aggiornamento della schermata (un solo fotogramma) la riga se ne va e il messaggio preso si vede: da lì c'è un'animazione sola, quella del messaggio, che porta con sé
		// anche il posto che la riga teneva (`saliAlSuoPosto`); due animazioni che partono da fotogrammi diversi, una per la riga e una per il messaggio, tenevano la chat fuori posto
		this.presiInAttesaDiSalire = this.presiInAttesaDiSalire.filter((x) => x !== idBlocco);
		this.#togli(idAttesa);
		this.version++;
	}

	/** Ciò che Claude Code dice di un messaggio che teneva in fila (`message`): lo ha preso, è tolto dalla fila, o lo ha cominciato da sola. Un evento della macchina (`attese.ts`). */
	#laCliDiceDelMessaggio(e: MessageEvent): void {
		this.#evento(e.messageId, {
			t: 'cli',
			stato: e.state,
			...(e.motivo === 'processo-chiuso' ? { chiuso: true } : {})
		});
	}

	// ---------- La macchina dei messaggi in attesa (`attese.ts`) ----------

	#contestoAttese(): ContestoAttese {
		return {
			streaming: this.streaming,
			interrupting: this.#interrupting,
			errore: this.#turnHadError
		};
	}

	/**
	 * Ogni gesto e ogni evento che tocca un messaggio in attesa passa da qui, uno alla volta: la persona (ritira, manda ora), la CLI (`started`, `cancelled`, la risposta a un
	 * ritiro, lo steer), la fine del turno. Un evento che ne provoca un altro (un'azione che ne chiede la risposta) lo aspetta in coda: nessuno decide su uno stato che un
	 * altro sta cambiando.
	 */
	#evento(id: string, ev: EventoAttesa): void {
		this.#codaEventi.push(() => this.#applicaEvento(id, ev));
		this.#pompa();
	}

	#pompa(): void {
		this.#inGiro(() => {});
	}

	/**
	 * Un giro di eventi: tutto ciò che `fn` chiede si accoda (`#evento` non parte da sé finché un giro è aperto), e a fine giro si fa una volta sola ciò che gli eventi hanno deciso
	 * per più messaggi insieme (`#chiudiIlGiro`). Dentro un giro già aperto `fn` gira subito e gli eventi li farà chi lo ha aperto.
	 */
	#inGiro(fn: () => void): void {
		if (this.#inPompa) return fn();
		this.#inPompa = true;
		try {
			fn();
			while (this.#codaEventi.length) this.#codaEventi.shift()!();
			this.#chiudiIlGiro();
		} finally {
			this.#inPompa = false;
		}
	}

	#applicaEvento(id: string, ev: EventoAttesa): void {
		// la schermata non c'è più: i messaggi sono salvati con la chat (`onAttese`) e tornano nel suo campo quando la si riapre. Niente scrive, niente parte, niente si dice
		if (this.#smontata) return;
		const a = this.#trova(id);
		if (!a) {
			// il messaggio non c'è più (letto e salito, tornato nel campo): l'esito di un ritiro dice ancora «già letto», e basta
			for (const az of transizioneSenzaMessaggio(ev)) this.#esegui(az, undefined, 0);
			return;
		}
		const nPrima = this.messaggiInAttesa.length;
		const t = transizione(
			{
				stato: a.stato,
				chi: a.chi,
				inVolo: a.inVolo,
				subito: a.subito,
				ritiroPerche: a.ritiroPerche,
				ora: a.ora
			},
			ev,
			this.#contestoAttese()
		);
		if (t.stato === null) this.#togli(id);
		else
			this.#cambia(id, {
				stato: t.stato,
				ritiroPerche: t.ritiroPerche,
				ora: t.ora ? true : undefined,
				...(ev.t === 'consegna' ? { inVolo: undefined } : {})
			});
		const messaggio = this.#trova(id) ?? a;
		for (const az of t.azioni) this.#esegui(az, messaggio, nPrima);
	}

	/** Ciò che una transizione chiede di fare. Le cose che coinvolgono più messaggi (chi torna nel campo, chi parte) si raccolgono e si fanno a fine giro. */
	#esegui(az: Azione, a: MessaggioInAttesa | undefined, nPrima: number): void {
		switch (az.a) {
			case 'preso':
				if (a) this.#preso(a, false, !az.annuncio);
				break;
			case 'preso-subito':
				if (a) this.#preso(a, true);
				break;
			case 'avviso-tardi': {
				const nome = this.ai.nome;
				composerDraft.avvisa(m.chat_attesa_ritira_tardi({ nome }));
				this.annuncia(m.chat_attesa_annuncio_ritira_tardi({ nome }));
				break;
			}
			case 'torna':
				if (a) this.#tornano.push({ a, perche: az.perche });
				break;
			case 'chiedi-ritiro':
				if (a) void this.#chiediIlRitiro(a);
				break;
			case 'manda-subito':
				// «Ferma e manda ora» su un messaggio che la CLI ha in fila: `interrupt` con `send_now`, e la CLI ferma il turno e comincia lei il messaggio (`started`). Nessun tempo,
				// nessun rinvio: gli altri messaggi in fila restano com'erano, dietro di lui
				if (a) {
					this.#mandaOra = a.id;
					// fino a che il turno nuovo non è cominciato il campo resta «al lavoro» (`inPassaggio`): lo chiude `started`, `cancelled` o la fine del processo
					this.inPassaggio = true;
					this.#passaggioDal = performance.now();
					this.#fermataDelPassaggio = this.#interrompi({ sendNow: a.id });
				}
				break;
			case 'ferma-e-passa':
				// il messaggio lo tiene la chat: si ferma il turno, e quando è fermato parte lui (`turno-finito`)
				if (a) {
					this.#mandaOra = a.id;
					this.inPassaggio = true;
					this.#passaggioDal = performance.now();
					// «Ferma» di questo gesto non toglie il messaggio che deve partire (`tieniParte`): lo toglierebbe invece un «Ferma» premuto dopo
					this.#tieniParte = true;
					// se la persona aveva già premuto «Ferma» (il turno si sta chiudendo), ciò che aspettava e non è stato scelto non resta in fila per il turno nuovo: torna nel campo
					this.#altriTornano = this.#interrupting;
					this.#fermataDelPassaggio = this.ferma();
					this.#tieniParte = false;
				}
				break;
			case 'parte':
				if (a && !this.#partenza)
					this.#partenza = { a, passaggio: az.passaggio, subito: az.subito === true };
				break;
			case 'adotta':
				if (a) {
					// con «Ferma e manda ora» (il messaggio era `parte`) il suo annuncio lo ha detto la fine del turno fermato; questo è un turno che parte da solo
					if (a.stato !== 'parte') this.#annunciaCheParte(nPrima);
					void this.#apriIlTurnoDi(a, a.stato === 'parte');
				}
				break;
			case 'ferma-subito':
				this.#fermaDopoAdotta = true;
				break;
			case 'alla-chat':
				if (a) {
					// la CLI non lo prende: lo tiene la chat, e adesso si vede in attesa come gli altri (Codex lo teneva nascosto finché l'app-server non rispondeva)
					this.#cambia(a.id, { chi: 'chat', subito: undefined, nascosto: undefined });
					if (a.subito) this.#annunciaInAttesa();
					if (!this.streaming && !this.inTransito.some((x) => x.fase === 'apertura'))
						this.#partiAlTurnoFinito = true;
				}
				break;
			case 'chiudi-passaggio':
				// il turno nuovo non ci sarà: ciò che si è scritto intanto parte come dopo «Ferma» (prima di `#chiudiIlPassaggio`, che li farebbe vedere come messaggi qualunque)
				this.#sbloccaINascosti();
				this.#chiudiIlPassaggio();
				break;
		}
	}

	/** Alla fine di un giro di eventi: chi torna nel campo (per motivo, insieme: una frase sola per tutti), poi chi parte. */
	#chiudiIlGiro(): void {
		const tornano = this.#tornano;
		this.#tornano = [];
		// «Ritira» è un gesto su un messaggio solo: torna subito. I messaggi tolti da una stessa interruzione («Ferma», la domanda, un errore, la fine del processo) la CLI li toglie
		// uno per uno: si raccolgono, e arrivano nel campo tutti insieme e nell'ordine in cui erano stati scritti, quando l'ultimo è stato deciso (tolto o letto). Nel frattempo sono
		// «in transito»: si salvano con la chat, e non sono da nessuna parte altrove (#396, quarto giro)
		const subito = tornano.filter((x) => x.perche === 'ritira');
		if (subito.length)
			this.#tornaNelCampo(
				subito.map((x) => x.a),
				'ritira'
			);
		for (const x of tornano.filter((y) => y.perche !== 'ritira'))
			this.#aggiungiTransito(x.a, { fase: 'ritorno', perche: x.perche });
		const pronti: InTransito[] = [];
		for (const perche of ['ferma', 'errore', 'domanda'] as const) {
			const attesi = this.inTransito.filter((x) => x.fase === 'ritorno' && x.perche === perche);
			if (!attesi.length) continue;
			// c'è ancora un messaggio che la CLI deve togliere (o leggere) per la stessa interruzione? Per la fine del processo lo sono tutti quelli che la CLI aveva in fila
			const ancora = this.messaggiInAttesa.some(
				(x) =>
					x.chi === 'cli' &&
					(x.stato === 'attesa' || x.stato === 'parte' || x.stato === 'ritiro') &&
					(perche === 'errore'
						? true
						: (x.stato === 'ritiro' || x.stato === 'parte') && x.ritiroPerche === perche)
			);
			if (!ancora) pronti.push(...attesi);
		}
		if (pronti.length) {
			// quelli di motivi diversi che sono pronti insieme tornano insieme, in un ordine solo, con la frase del motivo più grave
			const lista = pronti.slice().sort((x, y) => (x.seq ?? 0) - (y.seq ?? 0));
			this.inTransito = this.inTransito.filter((x) => !lista.some((l) => l.id === x.id));
			const perche = lista.some((x) => x.perche === 'errore')
				? 'errore'
				: lista.some((x) => x.perche === 'ferma')
					? 'ferma'
					: 'domanda';
			this.#tornaNelCampo(lista, perche);
		}
		const partenza = this.#partenza;
		this.#partenza = undefined;
		const dopo = this.#partiAlTurnoFinito;
		this.#partiAlTurnoFinito = false;
		if (partenza) {
			const { a, passaggio, subito } = partenza;
			const altri = this.messaggiInAttesa.filter((x) => x.id !== a.id && x.stato !== 'presa');
			// parte da solo (voce 15), non dopo «Ferma» né dopo «Ferma e manda ora» (che ha la sua frase)
			if (!passaggio && !a.dopoFerma) this.#annunciaCheParte(altri.length + 1);
			void this.#faiPartire(a, altri, { passaggio, subito });
		} else if (dopo && !this.streaming) this.#sistemaLeAttese();
		else if (
			!this.streaming &&
			!this.#cliInFila() &&
			!this.inTransito.some((x) => x.fase === 'apertura') &&
			(this.#mandaOra ||
				(!this.inPassaggio &&
					this.messaggiInAttesa.some((x) => x.chi === 'chat' && x.stato === 'attesa')))
		)
			// la CLI ha deciso tutto ciò che aveva in fila e qualcuno della chat aspettava: adesso può partire (fuori dal giro, che ha già consegnato i suoi eventi)
			queueMicrotask(() => {
				if (!this.#smontata && !this.streaming) this.#sistemaLeAttese();
			});
	}

	/**
	 * Chiede alla CLI di togliere il messaggio dalla fila. La risposta vera è un evento della CLI (`cancelled`, `started`): questa è la sua conferma, e se la richiesta non parte (un
	 * errore dell'IPC) non si sa niente di nuovo e il messaggio resta com'è: lo decide un evento o la fine del processo, mai un tempo.
	 */
	async #chiediIlRitiro(a: MessaggioInAttesa): Promise<void> {
		const sessione = this.#lastSessionId;
		let esito: EsitoRitiro;
		if (!sessione || !this.#p.adapter.withdraw) esito = 'tolto';
		else {
			try {
				const r = await this.#p.adapter.withdraw(sessione, a.id);
				// `removed` e `closed` sono lo stesso: la CLI non lo leggerà mai
				esito = r === 'taken' ? 'preso' : 'tolto';
			} catch {
				// la richiesta non è arrivata alla CLI (il lato Rust la rifiuta: il canale si sta chiudendo): il messaggio non è stato ritirato, è ancora nella sua fila (#396, sesto giro)
				esito = 'fallito';
			}
		}
		this.#evento(a.id, { t: 'ritiro-esito', esito });
	}

	/** «Ritira» (voce 7): il messaggio torna nel campo, con gli allegati e le parti indicate; Claude Code lo toglie dalla sua fila. Se la CLI lo aveva già letto, non si ritira. */
	ritira = (id: string): void => {
		this.#evento(id, { t: 'ritira' });
	};

	/**
	 * «Ferma e manda ora» (voce 7): ferma il passo in corso e manda questo messaggio appena il turno è fermato. Con Claude Code la fila si svuota (`ferma`) e il
	 * messaggio parte come turno nuovo; gli altri messaggi in attesa aspettano nel turno nuovo. A turno finito non c'è niente da fermare: il messaggio parte subito.
	 */
	mandaOra = async (id: string): Promise<void> => {
		this.#evento(id, { t: 'manda-ora' });
		await this.#fermataDelPassaggio;
	};

	/** La persona ha lasciato la chat mentre l'AI lavorava: la CLI si è fermata, e i messaggi in attesa restano alla chat (#396). */
	get lasciata(): boolean {
		return this.#lasciata;
	}

	/** L'esito di questa risposta lo ha scritto «Ferma e manda ora» (#396): la schermata non annuncia anche ciò che resta dei file. */
	fermatoPerMandaOra = (rispostaId: string | undefined): boolean =>
		!!rispostaId && this.#fermatePerManda.includes(rispostaId);

	/**
	 * I messaggi tornano nel campo, prima di ciò che c'è già, con gli allegati e le parti (voci 9, 10, 14). `ritira` non ha un avviso sotto il campo. Il testo va **subito** nella
	 * bozza della sua chat e nei messaggi salvati (mai in un posto solo a metà), e il campo che si vede lo prende dopo: il movimento viene dopo e non porta dati.
	 */
	#tornaNelCampo(lista: MessaggioInAttesa[], perche: PercheRitiro): void {
		if (!lista.length || this.#smontata) return;
		this.messaggiInAttesa = this.messaggiInAttesa.filter((x) => !lista.some((l) => l.id === x.id));
		const nome = this.ai.nome;
		const tornato = (n: number) =>
			n === 1 ? m.chat_attesa_tornato_nel_campo() : m.chat_attesa_tornati_nel_campo({ n });
		const frase = (n: number) =>
			perche === 'ritira'
				? ''
				: perche === 'domanda'
					? tornato(n)
					: `${perche === 'errore' ? m.chat_attesa_errore({ nome }) : m.chat_attesa_hai_fermato({ nome })} ${tornato(n)}`;
		// i testi vanno subito nella bozza della loro chat e nei messaggi salvati (mai in un posto solo a metà); il campo che si vede li prende dopo
		this.#p.onRestituisci?.(
			this.#chatId,
			lista.map((x) => ({ id: x.id, testo: x.testo }))
		);
		this.#salvaAttese();
		composerDraft.set(
			lista
				.map((x) => x.testo)
				.filter(Boolean)
				.join('\n\n'),
			lista.flatMap((x) => x.immagini),
			lista.flatMap((x) => x.documenti),
			// dopo un errore il fuoco è della scheda dell'errore («Continua con un'altra AI», «Riprova»), e il campo non lo prende
			{
				prima: true,
				avviso: frase(lista.length),
				senzaFuoco: perche === 'errore',
				n: lista.length,
				gruppo: perche,
				avvisoDi: frase
			}
		);
		const ricordi = lista.flatMap((x) => (x.parti?.ricordo !== undefined ? [x.parti.ricordo] : []));
		if (ricordi.length) this.#agganci.rimettiLeParti?.(ricordi);
		// l'annuncio: dopo «Ferma» l'esito dice già che si è fermato (voce 17), dopo un errore si dice per intero (voce 10)
		this.annuncia(
			perche === 'ritira'
				? m.chat_attesa_annuncio_ritirato()
				: perche === 'errore'
					? frase(lista.length)
					: tornato(lista.length)
		);
		this.version++;
	}

	/** «Il tuo messaggio in attesa parte ora.» / «Il primo dei 3 messaggi in attesa parte ora.» (voce 15); `n` conta anche quello che parte. */
	#annunciaCheParte(n: number): void {
		this.annuncia(
			n > 1 ? m.chat_attesa_annuncio_parte_primo({ n }) : m.chat_attesa_annuncio_parte_uno()
		);
	}

	/** Da quando il passo fermato e il messaggio scelto stanno sfumando: l'ultimo dei due a cominciare (il messaggio col clic, il passo quando la CLI ha chiuso il turno). */
	#sfumaDal(): number {
		return Math.max(this.#passaggioDal, this.#chiusoIl);
	}

	/**
	 * Il turno nasce da un messaggio che era in attesa: la domanda, e da lì tutto come per `invia` (lo stato del turno, le frasi d'attesa, il punto di ripristino).
	 * Aspetta che l'esito del turno finito sia arrivato (`dopoLEsito`): gli eventi che intanto arrivano si tengono e si applicano dopo, nell'ordine.
	 */
	async #apriIlTurnoDi(a: MessaggioInAttesa, passaggio = false): Promise<void> {
		// la CLI ha già cominciato questo messaggio: sta «in transito» finché il suo turno non è aperto (si salva con la chat, e la chat è occupata)
		this.#aggiungiTransito(a, { fase: 'apertura', adottato: true, passaggio });
		this.#trattieni = true;
		try {
			// «Ferma e manda ora»: il turno nuovo non aspetta l'esito di quello fermato (sale intanto), solo che il passo e il messaggio abbiano sfumato
			await (passaggio
				? this.#agganci.dopoIlPassaggio?.(this.#sfumaDal())
				: this.#agganci.dopoLEsito?.());
		} finally {
			this.#trattieni = false;
		}
		// la schermata si è smontata mentre aspettava: il turno non si apre da qui. La CLI aveva già cominciato il messaggio: lo smontaggio lo ha messo nella storia come mandato (non è
		// più «in attesa», e non torna nel campo)
		if (this.#smontata) return;
		this.#apriIlTurno(a, passaggio);
	}

	/** Il turno del messaggio che la CLI ha cominciato, aperto: sul movimento finito, o (chat lasciata) subito, per scriverlo nella storia con ciò che la CLI ha già detto. */
	#apriIlTurno(a: MessaggioInAttesa, passaggio: boolean, lasciando = false): void {
		this.#togliTransito(a.id);
		this.#turnoDettato = a.dettato;
		// la schermata sta per sparire: niente movimento per un turno che nessuno vedrà
		if (!lasciando) this.#agganci.turnoParte?.(passaggio ? { passaggio: true } : undefined);
		const id = this.#nid();
		this.messages.push({
			id,
			daId: a.id,
			role: 'user',
			blocks: this.#blocchiDelMessaggio(a.testo, a.immagini, a.documenti),
			at: Date.now(),
			...(a.parti?.nomi.length ? { parti: a.parti.nomi } : {}),
			...(this.#sceltaTurno ? { scelta: this.#sceltaTurno } : {}),
			...this.#livelloDelTurno()
		});
		this.#domandaDelTurno = id;
		if (passaggio) this.passaggioDomanda = id;
		this.#turnAssistantIdx = -1;
		this.#turnHadError = false;
		this.#erroreVisto = false;
		this.#aspettaLaRisposta = false;
		this.#interrompiPerLaDomanda = false;
		this.#haChiesto = false;
		this.#avvisatoAlSistema = false;
		this.turnStatus = '';
		// la persona aveva chiesto di fermare quando la CLI lo ha cominciato da sola: il turno nasce già «fermato», e ciò che la CLI dice della nostra interruzione non è un errore
		this.#interrupting = this.#fermaDopoAdotta || this.#fermaAlPassaggio;
		this.#streamBlocks.clear();
		this.#annunciate = {};
		this.#urlVisti.clear();
		this.paused = false;
		this.streaming = true;
		turnoInizia();
		this.inizioTurno = Date.now();
		this.#startPhrases();
		if (preferences.verbosity === 'interval') this.#startInterval();
		this.#persisti();
		this.#aggiornaModo();
		// gli altri messaggi in attesa aspettano questo turno: stanno sotto di lui
		this.messaggiInAttesa = this.messaggiInAttesa.map((x) => ({ ...x, turno: id }));
		// il punto di ripristino: la CLI ha già cominciato, ma i file di adesso sono i più vicini a com'erano prima del turno
		const cwd = this.#currentProjectDir;
		void this.#puntoPrimaDelTurno(cwd).then((punto) => {
			if (this.#domandaDelTurno !== id || !this.streaming) return;
			this.#puntoTurno = punto;
			this.puntoInCorso = punto;
		});
		// gli eventi tenuti, nell'ordine
		const tenuti = this.#buffer;
		this.#buffer = [];
		for (const e of tenuti) this.#apply(e);
		// il turno del messaggio scelto da «Ferma e manda ora» è cominciato: il campo non è più «al lavoro» per il passaggio
		this.#chiudiIlPassaggio();
		this.version++;
		// la persona aveva chiesto di fermare quando la CLI lo ha cominciato da sola (o ha premuto «Ferma» nel passaggio): il turno si apre, si vede, e si ferma
		if (this.#fermaDopoAdotta || this.#fermaAlPassaggio) {
			this.#fermaDopoAdotta = false;
			this.#fermaAlPassaggio = false;
			if (!lasciando) void this.ferma();
		}
	}

	/** «Ferma» è arrivato a un messaggio che aspettava di partire: non parte, torna nel campo (e il campo non resta «al lavoro»). */
	#fermatoMentreAspettava(a: MessaggioInAttesa): void {
		this.#togliTransito(a.id);
		this.#tornaNelCampo([a], 'ferma');
		// ciò che si era scritto dopo quel «Ferma», nel passaggio, non ha un turno da aspettare: parte come dopo «Ferma»
		this.#sbloccaINascosti();
		this.#chiudiIlPassaggio();
		this.#mandaOra = undefined;
		this.#sistemaLeAttese();
	}

	/**
	 * Il turno è partito, e i messaggi che aspettavano nella chat (scritti mentre partiva, o dopo «Ferma e manda ora») si danno alla CLI che li sa prendere (voce 3):
	 * gli altri restano nella chat finché il turno non finisce.
	 */
	#consegnaLeAttese(): void {
		// il processo non è ancora tornato dall'avvio: lo si richiama appena c'è (`invia`), e la riga di `system/init` non può arrivare prima
		if (this.#avvioInCorso || !this.#lastSessionId) return;
		// dopo «Ferma» (o nel passaggio di «Ferma e manda ora», o a schermata smontata) niente va più alla fila della CLI: i messaggi che la chat teneva tornano nel campo a fine turno.
		// Se «Ferma» arriva prima di `system/init` la CLI non ha ancora la sua fila, e un messaggio scritto adesso la troverebbe dopo l'interruzione e partirebbe da solo
		if (this.#interrupting || this.inPassaggio || this.#smontata) return;
		const modo = this.#calcolaModo();
		this.#aggiornaModo();
		const id = this.#domandaDelTurno ?? '';
		this.messaggiInAttesa = this.messaggiInAttesa.map((x) => ({ ...x, turno: id }));
		if (modo === 'after-turn') return;
		const daDare = this.messaggiInAttesa.filter(
			(a) => a.chi === 'chat' && !a.dopoFerma && a.stato === 'attesa'
		);
		for (const a of daDare) {
			if (modo === 'immediate') {
				void this.#subito(a);
			} else {
				// l'id resta quello che la persona ha visto nella chat: è la chiave del suo posto, e non cambia mentre passa alla CLI
				const alla = { ...a, chi: 'cli' as const };
				this.messaggiInAttesa = this.messaggiInAttesa.map((x) => (x.id === a.id ? alla : x));
				void this.#allaCli(alla);
			}
		}
	}

	/** Un messaggio che parte come turno nuovo, con gli altri che aspettano dietro di lui (voce 15: da solo; voce 16: «Ferma e manda ora»). */
	async #faiPartire(
		a: MessaggioInAttesa,
		altri: MessaggioInAttesa[],
		{ passaggio = false, subito = false }: { passaggio?: boolean; subito?: boolean } = {}
	): Promise<void> {
		// gli altri aspettano il turno nuovo come messaggi della chat (`#consegnaLeAttese` li dà alla CLI che li sa prendere, quando il turno è partito). Nessuno è stato dato alla CLI
		// (la fila di Claude Code non si svuota per questo: «Ferma e manda ora» su un messaggio della chat vuol dire che la CLI non ne ha), quindi nessuno cambia id
		this.messaggiInAttesa = this.messaggiInAttesa
			.filter((x) => x.id !== a.id)
			.map((x) => {
				if (!altri.some((o) => o.id === x.id)) return x;
				const { dopoFerma: _tolto, ...resto } = x;
				// durante il passaggio non stanno sopra l'esito del turno fermato: si vedono di nuovo, sotto il turno nuovo, quando c'è
				return passaggio ? { ...resto, nascosto: true as const } : resto;
			});
		// il messaggio che parte non sparisce mentre il movimento finisce: sta «in transito», si salva con la chat, e la chat è occupata (un invio adesso aspetta)
		this.#aggiungiTransito(a, { fase: 'apertura' });
		// «Ferma e manda ora»: il turno nuovo non aspetta l'esito di quello fermato (sale intanto), solo che il passo e il messaggio abbiano sfumato
		// (a turno finito la persona ha chiesto di mandarlo adesso: l'esito è arrivato da un pezzo, non c'è niente da aspettare)
		if (!subito)
			await (passaggio
				? this.#agganci.dopoIlPassaggio?.(this.#sfumaDal())
				: this.#agganci.dopoLEsito?.());
		const t = this.inTransito.find((x) => x.id === a.id);
		// la schermata si è smontata mentre aspettava (la chat è stata lasciata): non parte da qui, e resta salvato con la chat. Gli altri sono ancora nella lista
		if (this.#smontata) {
			this.#salvaPerDopo([a]);
			return;
		}
		if (!t) return;
		// «Ferma» è arrivato mentre aspettava: non parte, torna nel campo (e il campo non resta «al lavoro»)
		if (t.fermato) {
			this.#fermatoMentreAspettava(a);
			return;
		}
		await this.invia(a.testo, a.immagini, a.documenti, {
			dettato: a.dettato,
			apertura: a.id,
			...(a.seq !== undefined ? { seq: a.seq } : {}),
			...(passaggio ? { passaggio: true } : {}),
			...(a.parti ? { parti: a.parti } : {})
		});
		this.#togliTransito(a.id);
		if (passaggio) this.#chiudiIlPassaggio();
		// «Ferma» premuto nel passaggio, quando il turno nuovo non c'era ancora: adesso c'è, e si ferma
		if (this.#fermaAlPassaggio) {
			this.#fermaAlPassaggio = false;
			void this.ferma();
		}
	}

	/** Ciò che si è scritto nel passaggio di «Ferma e manda ora» e il turno nuovo non c'è (il messaggio scelto era già stato letto): si vede, e parte come dopo «Ferma». */
	#sbloccaINascosti(): void {
		if (!this.messaggiInAttesa.some((x) => x.nascosto && !x.subito)) return;
		this.messaggiInAttesa = this.messaggiInAttesa.map((x) => {
			if (!x.nascosto || x.subito) return x;
			const { nascosto: _tolto, ...resto } = x;
			return { ...resto, dopoFerma: true as const };
		});
	}

	/** Il turno del messaggio scelto è cominciato (o non comincerà): il campo non è più «al lavoro» per il passaggio. */
	#chiudiIlPassaggio(): void {
		this.inPassaggio = false;
		// chi aspettava il turno nuovo senza vedersi, adesso che c'è sta sotto di lui
		if (this.messaggiInAttesa.some((x) => x.nascosto && !x.subito))
			this.messaggiInAttesa = this.messaggiInAttesa.map((x) => {
				if (!x.nascosto || x.subito) return x;
				const { nascosto: _tolto, ...resto } = x;
				return resto;
			});
	}

	/** Quanto è durato il turno che è appena finito, in parole («9 secondi»); vuoto se non si sa. */
	#durataDelTurno(): string {
		const r = this.#turnAssistantIdx >= 0 ? this.messages[this.#turnAssistantIdx] : undefined;
		return r?.durata ? durataInParole(r.durata) : '';
	}

	/**
	 * Il turno è finito (o fermato, o è finito con un errore): che ne è dei messaggi in attesa (#396).
	 * - Quelli che la CLI teneva in fila li decide lei, con i suoi eventi: dopo «Ferma» (o la domanda, o un errore) li ha tolti (`cancelled`) e tornano nel campo; finito bene li
	 *   comincia da sola (`started`). Niente qui li rimanda, e nessun tempo li decide.
	 * - Quelli della chat: «Ferma» o un errore li rimettono nel campo (voci 9 e 10), salvo quello di «Ferma e manda ora» (voce 16), che parte come turno nuovo con gli altri dietro, e
	 *   quelli scritti dopo «Ferma», che partono come messaggi normali. Finito bene il primo parte da solo (voce 15) e gli altri aspettano il turno nuovo.
	 */
	#sistemaLeAttese(): void {
		const sceltoId = this.#mandaOra;
		this.#mandaOra = undefined;
		const altriTornano = this.#altriTornano;
		this.#altriTornano = false;
		const erroreVisto = this.#erroreVisto;
		this.#erroreVisto = false;
		if (this.#lasciata) {
			this.messaggiInAttesa = [];
			return;
		}
		// la schermata non c'è più: niente parte, i messaggi restano salvati con la chat
		if (this.#smontata) return;
		const inAttesa = () => this.messaggiInAttesa.filter((a) => a.stato !== 'presa');
		const scelto = sceltoId
			? inAttesa().find((a) => a.id === sceltoId && a.stato === 'parte' && !a.ritiroPerche)
			: undefined;
		// il messaggio scelto da «Ferma e manda ora» non c'è più in attesa (la CLI lo aveva già letto, o la persona lo ha ritirato): il turno nuovo non ci sarà, il campo non resta «al
		// lavoro» e ciò che si è scritto nel frattempo non si perde: parte come dopo «Ferma»
		if (sceltoId && !scelto) {
			this.#sbloccaINascosti();
			this.#chiudiIlPassaggio();
		}
		const fine: FineDelTurno = this.#interrupting
			? 'fermato'
			: this.#turnHadError
				? 'errore'
				: this.#haChiesto || this.#aspettaLaRisposta
					? 'domanda'
					: 'bene';
		// un errore (il limite d'uso) è un'interruzione dell'app come «Ferma»: passa dalla stessa strada, e la CLI toglie dalla sua fila ciò che non ha letto
		if (fine === 'errore') this.#svuotaLaFila('errore');
		// e un messaggio che aspetta solo che il movimento finisca per partire non parte dopo un turno che è finito male: torna nel campo
		if (fine === 'errore' || fine === 'domanda')
			this.inTransito = this.inTransito.map((x) =>
				x.fase === 'apertura' && !x.adottato ? { ...x, fermato: true } : x
			);
		const lista = inAttesa();
		if (!lista.length) return;
		const resto = lista.filter((a) => !a.dopoFerma);
		if (fine !== 'bene' && scelto) {
			// «Fermato dopo N secondi.» e poi che il messaggio parte (voce 16, annunci del disegno): una frase sola, e il turno nuovo comincia dopo che il passo e il messaggio hanno sfumato
			const durata = this.#durataDelTurno();
			this.annuncia(
				[
					durata
						? `${m.conversazione_turno_fermato()} ${m.conversazione_turno_dopo({ durata })}.`
						: `${m.conversazione_turno_fermato()}.`,
					m.chat_attesa_annuncio_manda_ora()
				].join(' ')
			);
		}
		const primo = fine === 'bene' ? resto.find((a) => a.chi === 'chat') : undefined;
		const inFila = this.#cliInFila();
		// un giro solo: chi torna nel campo torna insieme (una frase per tutti), e parte uno
		this.#inGiro(() => {
			for (const a of lista) {
				const ruolo: RuoloAllaFine =
					a.primaDiFerma && a.id !== scelto?.id
						? 'prima-di-ferma'
						: scelto
							? a.id === scelto.id
								? 'scelto'
								: (altriTornano || this.#turnHadError || erroreVisto) && !a.nascosto
									? 'altro'
									: 'dietro'
							: a.dopoFerma
								? 'dopo-ferma'
								: a.id === primo?.id
									? 'primo'
									: 'altro';
				// chi dovrebbe partire aspetta che la CLI abbia deciso ciò che ha in fila: partirebbe accanto ai suoi messaggi. Quando l'ultimo è deciso si riprende (`#chiudiIlGiro`)
				if (inFila && (ruolo === 'dopo-ferma' || ruolo === 'primo' || ruolo === 'scelto')) {
					if (ruolo === 'scelto') this.#mandaOra = a.id;
					continue;
				}
				this.#evento(a.id, { t: 'turno-finito', fine, ruolo });
			}
		});
	}

	/**
	 * L'app interrompe il turno, per qualunque motivo («Ferma», la domanda di Claude, un errore): una strada sola. Ciò che la CLI tiene in fila (o sta per tenere: la riga è in
	 * volo) sarà tolto dalla sua interruzione (`cancel_queued`) e tornerà nel campo quando lo dice (`cancelled`); ciò che teneva la chat torna a fine turno.
	 * Restituisce se c'era qualcosa in fila.
	 */
	#svuotaLaFila(perche: 'ferma' | 'domanda' | 'errore'): boolean {
		const inFila = this.messaggiInAttesa.filter((a) => a.chi === 'cli' && a.stato === 'attesa');
		// «Ferma» dopo «Ferma e manda ora»: nemmeno quel messaggio comincia
		const daFermare =
			perche === 'ferma' && !this.#tieniParte
				? this.messaggiInAttesa.filter((a) => a.stato === 'parte')
				: [];
		for (const a of [...inFila, ...daFermare]) this.#evento(a.id, { t: 'interruzione', perche });
		const sessione = this.#lastSessionId;
		// per «Ferma» e la domanda il `interrupt` lo dà chi chiama (insieme al fermo del turno); dopo un errore il turno è già finito e si chiede solo di svuotare la fila
		if (perche === 'errore' && inFila.length && sessione)
			void this.#p.adapter.interrupt(sessione, { dropQueued: true }).catch(() => {});
		return inFila.length > 0;
	}

	pausa = (): void => {
		this.paused = !this.paused;
		if (!this.paused) {
			const queued = this.#buffer;
			this.#buffer = [];
			for (const e of queued) this.#apply(e);
			this.version++;
		}
	};
	ferma = async (): Promise<void> => {
		// una richiesta di chiave aperta si chiude subito, senza salvare niente (#398): il lato Rust la chiude comunque con l'interruzione, ma la carta non aspetta
		this.#chiudiLeChiaviAperte('ferma', true);
		// il turno è già fermato e quello di «Ferma e manda ora» sta per cominciare: «Ferma» deve fermare davvero quello che sta per cominciare (#396, quarto giro). Lo tiene la CLI:
		// la sua interruzione lo toglie dalla fila (`cancel_queued`) e se lo ha già cominciato il turno si apre e si ferma subito; lo tiene la chat: non parte, torna nel campo
		if (this.inPassaggio && !this.streaming) {
			this.#svuotaLaFila('ferma');
			for (const x of this.inTransito.filter((y) => y.fase === 'apertura')) {
				if (x.adottato) this.#fermaAlPassaggio = true;
				else
					this.inTransito = this.inTransito.map((y) =>
						y.id === x.id ? { ...y, fermato: true } : y
					);
			}
			// nessun turno da aspettare: ciò che la chat teneva e ciò che si era scritto nel passaggio torna nel campo, insieme
			this.#inGiro(() => {
				for (const a of this.messaggiInAttesa.filter(
					(x) => x.chi === 'chat' && x.stato === 'attesa'
				))
					this.#evento(a.id, { t: 'turno-finito', fine: 'fermato', ruolo: 'altro' });
			});
			const sessione = this.#lastSessionId;
			if (sessione) await this.#p.adapter.interrupt(sessione, { dropQueued: true }).catch(() => {});
			return;
		}
		// (anche se la chat ha già la sessione di un'altra AI, o la sua di un turno di prima: finché la richiesta non è stata scritta alla CLI non c'è un turno da interrompere, e un `interrupt`
		// adesso non ferma quello che parte un attimo dopo: #396, sesto giro)
		if (this.#avvioInCorso && (!this.#sendInCorso || !this.#lastSessionId)) {
			// la chat nuova non ha ancora l'id della sua sessione (le CLI che lo assegnano lo dicono alla prima riga): il
			// processo sta partendo, e chiudere il turno solo a schermo lo lascerebbe lavorare. Si ferma appena c'è l'id.
			this.#fermaInAttesa = true;
			this.#interrupting = true;
			this.turnStatus = m.chat_turno_interrompo();
			// ciò che «Ferma» fa ai messaggi vale adesso; la richiesta alla CLI, appena c'è un processo
			this.#segnaIlFermo(false);
			return;
		}
		if (!this.#lastSessionId) {
			this.#finishTurn();
			this.version++;
			return;
		}
		await this.#interrompi();
	};

	/**
	 * Ciò che «Ferma» fa ai messaggi, subito (anche se il turno non è ancora partito e la richiesta alla CLI verrà dopo): la fila della CLI si svuota, ciò che la chat teneva non parte più da
	 * solo, un messaggio che sta per aprire un turno torna nel campo, e chi aveva scritto dopo un «Ferma» precedente non vuole che parta niente.
	 */
	#segnaIlFermo(conSendNow: boolean): void {
		if (!conSendNow) {
			this.#svuotaLaFila('ferma');
			// quello che la chat teneva e la persona aveva già scritto non parte più da solo, comunque finisca il turno
			if (!this.#tieniParte)
				this.messaggiInAttesa = this.messaggiInAttesa.map((x) =>
					x.chi === 'chat' && x.stato === 'attesa' ? { ...x, primaDiFerma: true as const } : x
				);
			// un messaggio che sta per aprire un turno (il movimento non è finito) non parte dopo «Ferma»: tornerà nel campo
			if (this.inTransito.some((x) => x.fase === 'apertura' && !x.adottato && !x.fermato))
				this.inTransito = this.inTransito.map((x) =>
					x.fase === 'apertura' && !x.adottato ? { ...x, fermato: true } : x
				);
		}
		// chi aveva scritto dopo un «Ferma» e adesso ferma di nuovo non vuole che parta niente: ciò che aspettava la fine del turno torna nel campo come il resto (dopo `#svuotaLaFila`,
		// che può far vedere ciò che era nascosto nel passaggio: anche quello è stato scritto prima di questo «Ferma»)
		if (this.messaggiInAttesa.some((x) => x.dopoFerma))
			this.messaggiInAttesa = this.messaggiInAttesa.map((x) => {
				const { dopoFerma: _tolto, ...resto } = x;
				return resto;
			});
	}

	/**
	 * Interrompe il turno e lascia viva la sessione (#78). «Ferma» ferma anche i messaggi che Claude Code tiene in fila (#396): nessuno parte da solo, tornano nel campo quando la CLI
	 * dice che li ha tolti. `sendNow`: «Ferma e manda ora» su un messaggio che la CLI ha in fila, che la CLI comincia da sola appena il turno è fermato.
	 */
	async #interrompi(opzioni?: { sendNow?: string; replay?: boolean }): Promise<void> {
		this.#interrupting = true;
		this.turnStatus = m.chat_turno_interrompo();
		this.paused = false;
		const queued = this.#buffer;
		this.#buffer = [];
		for (const e of queued) this.#apply(e);
		if (!opzioni?.replay) this.#segnaIlFermo(!!opzioni?.sendNow);
		const sessione = this.#lastSessionId;
		if (sessione)
			await this.#p.adapter
				.interrupt(sessione, opzioni?.sendNow ? { sendNow: opzioni.sendNow } : { dropQueued: true })
				.catch(() => {});
		clearTimeout(this.#interruptFallback);
		this.#interruptFallback = setTimeout(() => {
			if (this.streaming && this.#interrupting) {
				this.turnStatus = m.chat_turno_interrotto();
				this.#finishTurn();
				this.version++;
			}
		}, 5000);
		this.version++;
	}
	/** Rifai: la stessa domanda di nuovo, come turno nuovo (le immagini appena allegate ci sono ancora). */
	rifai = (): void => {
		const domanda = this.messages.findLast((m) => m.role === 'user');
		if (!domanda || this.streaming) return;
		const testo = domanda.blocks
			.filter((b) => b.kind === 'text')
			.map((b) => b.sentences.join(' '))
			.join('\n')
			.trim();
		const immagini = domanda.blocks.flatMap((b) =>
			b.kind === 'image' ? b.images.filter((i): i is ImageAttachment => !('ref' in i)) : []
		);
		if (testo || immagini.length) void this.invia(testo, immagini);
	};

	#startInterval(): void {
		this.#stopInterval();
		this.#intervalTimer = setInterval(this.#flushAll, 1500);
	}
	#stopInterval(): void {
		if (this.#intervalTimer) {
			clearInterval(this.#intervalTimer);
			this.#intervalTimer = undefined;
		}
	}
	#fraseDAttesa(): string {
		const zitta = Date.now() - this.#ultimaNotizia;
		if (zitta < SILENZIO) return pickWorkingPhrase();
		const min = Math.floor(zitta / 60_000);
		return m.chat_turno_nessuna_notizia({ nome: this.ai.nome, min });
	}
	#startPhrases(): void {
		this.#stopPhrases();
		this.#ultimaNotizia = Date.now();
		this.workingPhrase = this.#fraseDAttesa();
		this.#phraseTimer = setInterval(() => (this.workingPhrase = this.#fraseDAttesa()), 3000);
	}
	#stopPhrases(): void {
		if (this.#phraseTimer) {
			clearInterval(this.#phraseTimer);
			this.#phraseTimer = undefined;
		}
		this.workingPhrase = '';
	}
}
