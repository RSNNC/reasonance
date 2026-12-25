/**
 * Store delle chat (FR1.4 — sessioni persistenti).
 *
 * Tiene la lista delle chat con metadati + messaggi + `sessionId` della CLI. Il `sessionId`
 * permette di RIPRENDERE la conversazione dopo un riavvio (la CLI ricarica il contesto con
 * `--resume`); i messaggi salvati permettono di rivedere la trascrizione.
 *
 * Dove salva (#308 P-03):
 * - nell'app vera, nell'**archivio su disco** (`archivio.ts`): una chat alla volta, solo quella
 *   cambiata, in coda per chat; le bozze a parte, 400 ms dopo l'ultima battuta;
 * - senza archivio (browser-dev, Playwright, vitest), nella voce unica di `localStorage`, in modo
 *   sincrono, come prima. Era il solo posto anche nell'app vera: ~5 MB di quota, e oltre ogni
 *   salvataggio falliva in silenzio.
 */
import { accorcia } from './nomi';
import type { AttesaSalvata, UiMessage } from './types';
export type { AttesaSalvata };
import { serializeSelection, type ModelSelection } from './modelSelection';
import { sessioniDiPrimaDelCambio, type SessioneAi, type SessioniAi } from './sessioniAi';
import { CHIAVE_LOCALSTORAGE, type ArchivioChat } from './archivio';
import { ricordaChat, ultimaChat } from '../lavoro/contesto';
import { m } from '../paraglide/messages.js';
import { locales } from '../paraglide/runtime.js';

/**
 * Il titolo di una chat appena nata. È un dato che si salva con la chat: chi cambia lingua ritrova chat nate con il titolo
 * dell'altra, perciò «ha ancora il titolo di serie» si guarda in tutte le lingue.
 */
function haIlTitoloDiSerie(titolo: string): boolean {
	return locales.some((locale) => m.chat_store_nuova_chat({}, { locale }) === titolo);
}

export interface Chat {
	id: string;
	/**
	 * id di sessione dell'AI in uso (per `--resume`); assente finché non parte il 1° turno. Dal #345 la verità sono `sessioni`
	 * (una per AI): questa ne è lo specchio per l'AI di adesso, e da sola (le chat di prima) vale per l'AI del `modelSel`.
	 */
	sessionId?: string;
	/**
	 * Una sessione per ogni AI che ha lavorato in questa chat (#345), per chiave d'AI (`sub`, `cli:codex`, `api:openrouter`,
	 * con l'account dopo una chiocciola): l'id con cui riprende e fin dove ha visto la chat. Assente nelle chat di prima, che si
	 * leggono con `sessioniDellaChat`.
	 */
	sessioni?: SessioniAi;
	/** cartella di progetto della chat (cwd della CLI + base dei tool API); creata al 1° turno */
	projectDir?: string;
	/** modello scelto per la chat, FISSO dal 1° turno (canale+provider+modello) */
	modelSel?: ModelSelection;
	/** livello di ragionamento scelto per la chat (#417), uno di quelli che la CLI dice per il modello; assente = Automatico */
	livello?: string;
	/** bozza non inviata del composer, per-chat: sopravvive al cambio chat e al riavvio (#196) */
	draft?: string;
	/**
	 * I messaggi che la persona ha scritto mentre l'AI lavorava e che l'AI non ha ancora preso (#396), nell'ordine: restano della loro chat. Si salvano con lei mentre
	 * aspettano, così lasciando la chat o chiudendo l'app non si perdono: quando la chat si riapre (la CLI si è fermata) tornano nel campo, con la loro frase.
	 */
	attese?: AttesaSalvata[];
	/** Quanti messaggi in attesa sono tornati nella bozza di questa chat (#396): la chat, riaperta, lo dice sotto il campo una volta; poi si toglie. */
	attesaTornata?: number;
	title: string;
	/** Il nome del progetto come la persona l'ha confermato al primo invio («Pagina per il ristorante»), con gli spazi:
	 *  la cartella ha il suo nome tecnico. Le chat di prima non l'hanno, e mostrano il nome della cartella, come sempre. */
	progetto?: string;
	createdAt: number;
	updatedAt: number;
	messages: UiMessage[];
}

const STORAGE_KEY = CHIAVE_LOCALSTORAGE;

/** Le bozze si salvano quando chi scrive si ferma: prima era un salvataggio a ogni tasto. */
export const RITARDO_BOZZE_MS = 400;

/** Quanto aspettare prima di riprovare un salvataggio fallito (#390): 2 secondi, poi il doppio, fino a un minuto. */
export interface AttesaTentativi {
	prima: number;
	max: number;
}
const ATTESA_DI_SERIE: AttesaTentativi = { prima: 2000, max: 60_000 };

/** L'attesa dopo il tentativo `n` (0 = il primo che è fallito): raddoppia e si ferma al massimo. */
export function attesaDelTentativo(n: number, { prima, max }: AttesaTentativi): number {
	return Math.min(max, prima * 2 ** Math.min(n, 30));
}

function loadChats(): Chat[] {
	if (typeof localStorage === 'undefined') return [];
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		const parsed: unknown = raw ? JSON.parse(raw) : [];
		return Array.isArray(parsed) ? (parsed as Chat[]) : [];
	} catch {
		return [];
	}
}

function newId(): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
	return `chat-${Math.floor(performance.now())}-${Math.floor(performance.timeOrigin)}`;
}

function nowMs(): number {
	return Date.now();
}

export class ChatStore {
	chats = $state<Chat[]>([]);
	currentId = $state<string | null>(null);
	/**
	 * Chi non si salva, per chat (#390): ogni chat toglie solo il proprio errore, quando il suo salvataggio riesce. Prima
	 * era un errore solo per tutto: un salvataggio riuscito (delle bozze, di un'altra chat) toglieva l'avviso delle chat
	 * ancora non salvate, che tornava al salvataggio dopo.
	 */
	erroriChat = $state<Record<string, string>>({});
	/** Le bozze hanno il loro stato: si salvano in un file a parte e un loro successo non dice niente delle chat. */
	erroreBozze = $state<string | null>(null);
	/** Il motivo detto alla persona: l'avviso c'è finché una chat o le bozze non sono davvero sul disco. */
	get erroreSalvataggio(): string | null {
		return Object.values(this.erroriChat)[0] ?? this.erroreBozze;
	}

	private readonly archivio: ArchivioChat | undefined;
	// Contabilità interna delle code: la UI non la legge, e renderla reattiva costerebbe e basta.
	/** Per chat: l'ultimo lavoro sul disco, a cui si accoda il prossimo (mai due insieme). */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- non letta dalla UI
	private readonly code = new Map<string, Promise<void>>();
	/** Chat con un salvataggio in coda non ancora partito: non serve accodarne un altro. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- non letta dalla UI
	private readonly inAttesa = new Set<string>();
	/**
	 * L'ultima copia semplice dei messaggi di ogni chat, quella che la conversazione ha già fatto (`setMessages`). Il
	 * salvataggio la riusa invece di copiare di nuovo tutta la chat: con 240 messaggi ogni copia costava decine di
	 * millisecondi, e all'invio i salvataggi sono quattro o cinque (messaggi, titolo, cartella, modello, sessione),
	 * proprio mentre la domanda viaggia. Il negozio i messaggi non li cambia mai: li sostituisce.
	 */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- non letta dalla UI
	private readonly copie = new Map<string, UiMessage[]>();
	private timerBozze: ReturnType<typeof setTimeout> | undefined;
	private codaBozze: Promise<void> = Promise.resolve();
	private readonly attesa: AttesaTentativi;
	/** I nuovi tentativi in attesa, per chiave (`chat:<id>`, `bozze`): quanti ne sono falliti e il timer del prossimo. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna
	private readonly tentativi = new Map<
		string,
		{ falliti: number; timer?: ReturnType<typeof setTimeout> }
	>();
	private spento = false;
	/** Per chat: ciò che i messaggi in attesa tornati nel campo hanno messo in testa alla bozza (#396), per mettere il prossimo dopo di loro. Non si salva. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna
	private readonly rimessi = new Map<string, string>();
	/**
	 * Per chat: i testi passati da «in attesa» alla bozza, finché la bozza non è sul disco (#396, quarto giro). Il file della chat continua a portarli fra le sue `attese`, e si tolgono
	 * solo quando la bozza è stata scritta: l'app che muore in mezzo non lascia il testo da nessuna parte.
	 */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna
	private readonly attesePerLaBozza = new Map<string, AttesaSalvata[]>();
	/** Per chat: la bozza (testo intero) che la scrittura delle bozze ha portato sul disco con quei testi dentro: il file della chat la ricorda accanto a loro (`AttesaSalvata.nellaBozza`). */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna
	private readonly bozzaDelleAttese = new Map<string, string>();

	/** Senza argomenti: `localStorage`. Con l'archivio: le chat già caricate da lì. */
	constructor(opzioni?: { archivio: ArchivioChat; chats: Chat[]; attesaMs?: AttesaTentativi }) {
		this.archivio = opzioni?.archivio;
		this.chats = opzioni ? opzioni.chats : loadChats();
		// la chat in cui eri (#287); se non c'è più (eliminata, o è il primo avvio) la più recente
		const ricordata = ultimaChat();
		this.currentId = this.chats.find((c) => c.id === ricordata)?.id ?? this.chats[0]?.id ?? null;
		this.attesa = opzioni?.attesaMs ?? ATTESA_DI_SERIE;
		// la finestra si apre: nessuna CLI ha più in mano i messaggi che aspettavano quando l'app si è chiusa (#396)
		for (const c of this.chats) this.restituisciLeAttese(c.id);
	}

	/** Ferma i nuovi tentativi (la finestra si chiude): niente timer che salvano dopo che nessuno guarda. */
	smetti(): void {
		this.spento = true;
		for (const t of this.tentativi.values()) clearTimeout(t.timer);
		this.tentativi.clear();
	}

	/** Un salvataggio è riuscito: la sua chiave non ha più errori né tentativi da fare. */
	private riuscito(chiave: string): void {
		const t = this.tentativi.get(chiave);
		clearTimeout(t?.timer);
		this.tentativi.delete(chiave);
	}

	/** Un salvataggio è fallito: si riprova, aspettando ogni volta di più (#390). */
	private fallito(chiave: string, riprova: () => void): void {
		if (this.spento) return;
		const t = this.tentativi.get(chiave) ?? { falliti: 0 };
		clearTimeout(t.timer);
		t.timer = setTimeout(
			() => {
				const ancora = this.tentativi.get(chiave);
				if (ancora) ancora.timer = undefined;
				if (!this.spento) riprova();
			},
			attesaDelTentativo(t.falliti, this.attesa)
		);
		t.falliti++;
		this.tentativi.set(chiave, t);
	}

	/** Persiste la chat `id` (chiamato esplicitamente dai mutatori → deterministico). */
	private save(id: string): void {
		if (!this.archivio) {
			this.saveLocale();
			return;
		}
		if (this.inAttesa.has(id)) return; // partirà comunque con lo stato più recente
		this.inAttesa.add(id);
		this.accoda(
			id,
			async () => {
				this.inAttesa.delete(id);
				// Si fotografa la chat quando il lavoro PARTE: entra tutto ciò che è cambiato nel frattempo.
				const c = this.chats.find((x) => x.id === id);
				if (c) await this.archivio?.salvaChat(this.daSalvare(c));
			},
			() => this.save(id)
		);
	}

	/** La chat da scrivere: i messaggi dalla copia già fatta, se c'è; si copia solo il resto, che è piccolo. */
	private daSalvare(c: Chat): Chat {
		const copia = this.copie.get(c.id);
		let fuori: Chat;
		if (!copia) fuori = $state.snapshot(c);
		else {
			// eslint-disable-next-line @typescript-eslint/no-unused-vars -- si toglie per non copiarlo
			const { messages, ...resto } = c;
			fuori = { ...$state.snapshot(resto), messages: copia };
		}
		const inSospeso = this.attesePerLaBozza.get(c.id);
		if (inSospeso?.length) {
			// per id: uno che c'è già non si mette due volte, e due con lo stesso testo restano due. Quelli che passano alla bozza dicono in quale bozza (se l'app muore fra le due
			// scritture, all'apertura si sa se il testo è già nella bozza o se va rimesso)
			const bozza = this.bozzaDelleAttese.get(c.id) ?? c.draft ?? '';
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna, vive il tempo della scrittura
			const passano = new Map(inSospeso.map((a) => [a.id, { ...a, nellaBozza: bozza }]));
			const nelFile = fuori.attese ?? [];
			fuori.attese = [
				...nelFile.map((a) => passano.get(a.id) ?? a),
				...inSospeso
					.filter((a) => !nelFile.some((x) => x.id === a.id))
					.map((a) => passano.get(a.id)!)
			];
		}
		return fuori;
	}

	/** Mette un lavoro sul disco in coda per la chat `id`; se fallisce, l'errore è di quella chat e si riprova con `riprova`. */
	private accoda(id: string, lavoro: () => Promise<void>, riprova: () => void): void {
		const chiave = `chat:${id}`;
		const dopo = (this.code.get(id) ?? Promise.resolve()).then(lavoro).then(
			() => {
				delete this.erroriChat[id];
				this.riuscito(chiave);
			},
			(e: unknown) => {
				this.erroriChat[id] = e instanceof Error ? e.message : String(e);
				this.fallito(chiave, riprova);
			}
		);
		this.code.set(id, dopo);
		void dopo.then(() => {
			if (this.code.get(id) === dopo) this.code.delete(id);
		});
	}

	private saveLocale(): void {
		if (typeof localStorage === 'undefined') return;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify($state.snapshot(this.chats)));
		} catch {
			/* quota/privacy: ignora, lo stato resta in memoria */
		}
	}

	private programmaBozze(): void {
		if (!this.archivio) {
			this.saveLocale();
			return;
		}
		clearTimeout(this.timerBozze);
		this.timerBozze = setTimeout(() => this.salvaBozzeOra(), RITARDO_BOZZE_MS);
	}

	/** Salva subito le bozze in sospeso (anche per i test, e alla chiusura della finestra). */
	salvaBozzeOra(): Promise<void> {
		clearTimeout(this.timerBozze);
		this.timerBozze = undefined;
		const archivio = this.archivio;
		if (!archivio) return Promise.resolve();
		const bozze: Record<string, string> = {};
		for (const c of this.chats) if (c.draft) bozze[c.id] = c.draft;
		// i testi che questa scrittura porta sul disco: solo quelli si tolgono dalle attese quando è fatta (un altro ritorno arrivato intanto aspetta la sua scrittura)
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna, vive il tempo della scrittura
		const daTogliere = new Map<string, Set<string>>();
		for (const [id, l] of this.attesePerLaBozza) {
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna, vive il tempo della scrittura
			daTogliere.set(id, new Set(l.map((a) => a.id)));
			this.bozzaDelleAttese.set(id, bozze[id] ?? '');
		}
		this.codaBozze = this.codaBozze
			// il file della chat con i testi fra le attese e la bozza in cui andranno è già sul disco: prima quello, poi la bozza
			.then(() => Promise.all([...daTogliere.keys()].map((id) => this.code.get(id))))
			.then(() => archivio.salvaBozze(bozze))
			.then(
				() => {
					this.erroreBozze = null;
					this.riuscito('bozze');
					// la bozza è sul disco: adesso i testi non servono più fra le attese del file della chat
					for (const [id, ids] of daTogliere) {
						const resto = (this.attesePerLaBozza.get(id) ?? []).filter((a) => !ids.has(a.id));
						if (resto.length) this.attesePerLaBozza.set(id, resto);
						else {
							this.attesePerLaBozza.delete(id);
							this.bozzaDelleAttese.delete(id);
						}
						this.save(id);
					}
				},
				(e: unknown) => {
					this.erroreBozze = e instanceof Error ? e.message : String(e);
					this.fallito('bozze', () => void this.salvaBozzeOra());
				}
			);
		return this.codaBozze;
	}

	/** Si risolve quando tutto ciò che è in coda è sul disco (per i test e per la chiusura). */
	async inPari(): Promise<void> {
		if (this.timerBozze !== undefined) await this.salvaBozzeOra();
		await Promise.all([...this.code.values(), this.codaBozze]);
	}

	get current(): Chat | undefined {
		return this.chats.find((c) => c.id === this.currentId);
	}

	/** Crea una nuova chat vuota e la rende corrente. */
	newChat(): Chat {
		const t = nowMs();
		const chat: Chat = {
			id: newId(),
			title: m.chat_store_nuova_chat(),
			createdAt: t,
			updatedAt: t,
			messages: []
		};
		this.chats.unshift(chat);
		this.currentId = chat.id;
		ricordaChat(chat.id);
		this.save(chat.id);
		return chat;
	}

	/** Assicura che esista una chat corrente (usato all'avvio). */
	ensureCurrent(): Chat {
		return this.current ?? this.newChat();
	}

	select(id: string): void {
		if (!this.chats.some((c) => c.id === id)) return;
		// si torna a una chat che era stata lasciata mentre l'AI lavorava: la sua CLI si è fermata, e i messaggi che aspettavano tornano nella bozza (#396)
		if (id !== this.currentId) this.restituisciLeAttese(id);
		this.currentId = id;
		ricordaChat(id);
	}

	/**
	 * I messaggi in attesa di una chat che nessun turno ha più in mano (la chat è stata lasciata, o l'app chiusa: la CLI si è fermata) tornano nella sua bozza, prima di ciò che c'è già
	 * scritto, e la chat si ricorda quanti sono per dirlo sotto il campo, una volta (#396). Restituisce quanti.
	 */
	restituisciLeAttese(id: string): number {
		const c = this.chats.find((x) => x.id === id);
		if (!c?.attese?.length) return 0;
		// i file di prima salvavano solo i testi: ognuno prende un id suo
		const attese: AttesaSalvata[] = (c.attese as unknown as Array<AttesaSalvata | string>).map(
			(a) => (typeof a === 'string' ? { id: newId(), testo: a } : a)
		);
		const n = attese.length;
		// l'app è morta dopo aver scritto la bozza e prima di togliere le attese dal file della chat: lo dice il file (`nellaBozza`, la bozza in cui il testo era stato messo). Se la
		// bozza è ancora quella il testo c'è già; mai un confronto fra testi (due messaggi uguali sono due, e uno può essere nella bozza perché la persona lo ha scritto)
		const bozza = c.draft ?? '';
		const tornati = attese.filter((a) => a.nellaBozza === undefined || a.nellaBozza !== bozza);
		c.draft = [...tornati.map((a) => a.testo), bozza].filter(Boolean).join('\n\n');
		delete c.attese;
		c.attesaTornata = n;
		this.passaAllaBozza(
			id,
			attese.map(({ id: i, testo }) => ({ id: i, testo }))
		);
		return n;
	}

	/** La chat ha detto che i messaggi in attesa sono tornati nel campo: non lo dice più (#396). */
	attesaTornataDetta(id: string): void {
		const c = this.chats.find((x) => x.id === id);
		if (!c || c.attesaTornata === undefined) return;
		delete c.attesaTornata;
		this.save(id);
	}

	/** Elimina la chat dalla lista. Se era corrente, seleziona la vicina (o nessuna). */
	deleteChat(id: string): void {
		const idx = this.chats.findIndex((c) => c.id === id);
		if (idx === -1) return;
		const [tolta] = this.chats.splice(idx, 1);
		this.copie.delete(id);
		if (this.currentId === id) {
			// La chat che ora occupa lo stesso indice (quella dopo), o la precedente se
			// era l'ultima; se non ne restano, nessuna corrente.
			this.currentId = this.chats[idx]?.id ?? this.chats[idx - 1]?.id ?? null;
			if (this.currentId) this.restituisciLeAttese(this.currentId);
			ricordaChat(this.currentId);
		}
		if (!this.archivio) {
			this.saveLocale();
			return;
		}
		// Dopo l'eventuale salvataggio in corso: altrimenti finirebbe per ricreare la cartella.
		this.inAttesa.delete(id);
		const archivio = this.archivio;
		const togli = (): void => this.accoda(id, () => archivio.eliminaChat(id), togli);
		togli();
		if (tolta?.draft) this.programmaBozze();
	}

	private touch(id: string): void {
		const c = this.chats.find((x) => x.id === id);
		if (c) {
			c.updatedAt = nowMs();
			this.save(id);
		}
	}

	/** Salva la trascrizione della chat (chiamato ai confini di turno da ChatView). */
	setMessages(id: string, messages: UiMessage[]): void {
		const c = this.chats.find((x) => x.id === id);
		if (c) {
			c.messages = messages;
			this.copie.set(id, messages);
			this.touch(id);
		}
	}

	/** Il nome del progetto confermato al primo invio (porting, passo 2, fedeltà A1). */
	setProgetto(id: string, nome: string): void {
		const c = this.chats.find((x) => x.id === id);
		const n = nome.trim().replace(/\s+/g, ' ');
		if (!c || !n || c.progetto === n) return;
		c.progetto = n;
		this.touch(id);
	}

	/** Registra la cartella di progetto della chat (creata al primo turno). */
	/** Lega la chat a una cartella; vuoto = nessuna (si crea al primo messaggio). */
	setProjectDir(id: string, projectDir: string | undefined): void {
		const c = this.chats.find((x) => x.id === id);
		const nuova = projectDir || undefined;
		if (c && c.projectDir !== nuova) {
			if (nuova) c.projectDir = nuova;
			else delete c.projectDir;
			this.touch(id);
		}
	}

	/**
	 * Il modello della chat: fissato al primo turno, poi cambia quando la persona ne sceglie un altro della stessa AI
	 * (#350), e la chat riaperta riprende con l'ultimo scelto. Che resti la stessa AI lo garantisce il menu.
	 */
	setModelSel(id: string, sel: ModelSelection): void {
		const c = this.chats.find((x) => x.id === id);
		if (!c || (c.modelSel && serializeSelection(c.modelSel) === serializeSelection(sel))) return;
		c.modelSel = sel;
		this.touch(id);
	}

	/** Il livello di ragionamento della chat (#417): vale dal messaggio dopo, e la chat riaperta riprende con lui. */
	setLivello(id: string, livello: string): void {
		const c = this.chats.find((x) => x.id === id);
		const nuovo = livello === 'default' || !livello ? undefined : livello;
		if (!c || c.livello === nuovo) return;
		if (nuovo) c.livello = nuovo;
		else delete c.livello;
		this.touch(id);
	}

	/** Salva la bozza non inviata del composer per la chat (#196). Persiste ma NON tocca
	 *  `updatedAt` (digitare non deve riordinare la sidebar). */
	setDraft(id: string, draft: string): void {
		const c = this.chats.find((x) => x.id === id);
		if (!c) return;
		const next = draft || undefined; // vuoto = nessuna bozza (non sporcare lo storage)
		if (c.draft === next) return;
		c.draft = next;
		this.programmaBozze();
	}

	/**
	 * I messaggi in attesa della chat (#396): si salvano subito con lei (il file della chat), senza toccare `updatedAt`: scrivere non riordina la barra. Vuoti, il campo sparisce
	 * dal file.
	 */
	setAttese(id: string, attese: readonly AttesaSalvata[]): void {
		const c = this.chats.find((x) => x.id === id);
		if (!c) return;
		const chiave = (l: readonly AttesaSalvata[]) =>
			l.map((a) => `${a.id}\u0001${a.testo}`).join('\u0000');
		if (chiave(c.attese ?? []) === chiave(attese)) return;
		if (attese.length) c.attese = attese.map((a) => ({ id: a.id, testo: a.testo }));
		else delete c.attese;
		this.save(id);
	}

	/**
	 * I messaggi in attesa tornano nel campo (#396): i testi entrano nella bozza della loro chat **subito**, prima di ciò che c'è già scritto, nello stesso passo in cui tornano. Il campo che
	 * si vede li prende dopo (e rimette la stessa bozza): se la persona lascia la chat un attimo dopo, il testo è già al suo posto.
	 */
	rimettiNellaBozza(id: string, tornati: readonly AttesaSalvata[]): void {
		const c = this.chats.find((x) => x.id === id);
		const nuovi = tornati.map((a) => a.testo).filter(Boolean);
		if (!c || !nuovi.length) return;
		// la CLI toglie i messaggi dalla fila uno per uno: quelli tornati un momento fa stanno in testa alla bozza, e il prossimo viene dopo di loro (nell'ordine in cui erano stati scritti), non prima
		const gia = this.rimessi.get(id) ?? '';
		const attuale = c.draft ?? '';
		const intatto = gia !== '' && attuale.startsWith(gia);
		const resto = intatto ? attuale.slice(gia.length).replace(/^\n\n/, '') : attuale;
		const blocco = [intatto ? gia : '', ...nuovi].filter(Boolean).join('\n\n');
		this.rimessi.set(id, blocco);
		c.draft = [blocco, resto].filter(Boolean).join('\n\n');
		this.passaAllaBozza(id, tornati);
	}

	/**
	 * Dei testi sono passati da «in attesa» alla bozza di `id` (#396, quarto giro): la bozza si scrive subito (non fra `RITARDO_BOZZE_MS`), e il file della chat li tiene fra le sue
	 * `attese` finché la bozza non è sul disco. Una scrittura prima dell'altra, senza un momento in mezzo in cui il testo non sia da nessuna parte.
	 */
	private passaAllaBozza(id: string, tornati: readonly AttesaSalvata[]): void {
		if (!this.archivio) {
			this.saveLocale();
			return;
		}
		const gia = this.attesePerLaBozza.get(id) ?? [];
		this.attesePerLaBozza.set(id, [
			...gia,
			...tornati.filter((a) => !gia.some((g) => g.id === a.id))
		]);
		this.save(id);
		void this.salvaBozzeOra();
	}

	/** Registra il sessionId della CLI per la chat (per il `--resume`): la chat di una AI sola, come prima del #345. */
	setSessionId(id: string, sessionId: string): void {
		const c = this.chats.find((x) => x.id === id);
		if (c && c.sessionId !== sessionId) {
			c.sessionId = sessionId;
			this.touch(id);
		}
	}

	/**
	 * La sessione di un'AI della chat e fin dove ha visto la chat (#345). Le altre AI restano com'erano: ognuna ha la sua. `sessionId`
	 * (lo specchio) segue l'AI che ha parlato adesso, così chi legge la chat come prima trova la sessione dell'AI in uso.
	 */
	setSessioneAi(id: string, chiave: string, sessione: SessioneAi): void {
		const c = this.chats.find((x) => x.id === id);
		if (!c) return;
		const prima = c.sessioni?.[chiave];
		if (prima && prima.sessionId === sessione.sessionId && prima.visto === sessione.visto) return;
		// una chat di prima del #345 non ha `sessioni`: la sessione della sua AI si salva prima di aggiungere quella dell'AI nuova, o si perderebbe
		const base = c.sessioni ?? sessioniDiPrimaDelCambio(c, chiave);
		c.sessioni = { ...base, [chiave]: { ...sessione } };
		if (sessione.sessionId) c.sessionId = sessione.sessionId;
		this.touch(id);
	}

	/** Rinomina la chat (titolo esplicito dell'utente). Vuoto → resta il titolo attuale. */
	renameChat(id: string, title: string): void {
		const c = this.chats.find((x) => x.id === id);
		if (!c) return;
		const trimmed = title.trim().replace(/\s+/g, ' ');
		if (!trimmed || trimmed === c.title) return;
		c.title = accorcia(trimmed, 48);
		this.touch(id);
	}

	/** Imposta il titolo dal primo messaggio (se ancora sul default). */
	setTitleFromFirstMessage(id: string, text: string): void {
		const c = this.chats.find((x) => x.id === id);
		if (!c) return;
		if (haIlTitoloDiSerie(c.title)) {
			const trimmed = text.trim().replace(/\s+/g, ' ');
			c.title = accorcia(trimmed, 48) || m.chat_store_nuova_chat();
			this.touch(id);
		}
	}
}
