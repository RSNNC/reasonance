import { test, expect, afterEach, vi } from 'vitest';
import type { Adapter } from '@reasonance/transport-contract';
import type { AttesaSalvata, UiMessage } from '../src/lib/chat/types';
import type { ArchivioChat } from '../src/lib/chat/archivio';
import { Turno } from '../src/lib/chat/turno.svelte';
import { composerDraft } from '../src/lib/chat/composerDraft.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { TauriAdapter } from '../src/lib/transport/tauri-adapter';
import { SwitchingAdapter } from '../src/lib/transport/switching-adapter';
import { ChatStore } from '../src/lib/chat/chatStore.svelte';
import { ProcessoClaude, ProcessoCodex } from './aiuti/processi-finti';
import { ArchivioFinto, Disco } from './aiuti/archivio-finto';
import { montaCampo } from './aiuti/campo-montato.svelte';

// #396, terzo giro: la prova di forza dei messaggi in attesa. Non è un copione: per ogni seme una sequenza a caso di gesti della persona (scrivere, «Ritira», «Ferma», «Ferma e
// manda ora», cambiare chat) e di cose della CLI (leggere lo stdin, finire un passo o il turno, dire una riga, morire), nell'ordine in cui capita, contro il `Turno` vero e, per Claude,
// il vero `TauriAdapter` con un processo finto. Dopo ogni passo, a riposo, valgono queste cose:
//  1. un messaggio sta in un posto solo: o nella chat (letto, una volta), o nella lista dell'attesa, o nella bozza della sua chat (tornato nel campo), o salvato con la chat lasciata;
//     mai perso, mai in due posti;
//  2. la CLI lo esegue al più una volta (un messaggio consegnato alla CLI non si rimanda);
//  3. una chat lasciata non apre turni, e non scrive nel campo di un'altra;
//  4. finito il processo, e a CLI ferma, nessun messaggio resta in attesa e il campo non resta «al lavoro»;
//  5. (quarto giro) i messaggi tornati nel campo tornano nell'ordine in cui erano stati scritti, e la frase sotto il campo li conta tutti (il campo è quello vero, montato);
//  6. al più un turno aperto per chat: la CLI non riceve mai un turno nuovo mentre ne ha uno o ha messaggi in fila, e ogni risposta è del messaggio con cui la CLI ha cominciato il turno;
//  7. «Ferma» visibile vuol dire «Ferma» efficace: dopo «Ferma» nessun messaggio comincia, nemmeno quelli di «Ferma e manda ora» chiesti prima;
//  8. l'app che muore e si riapre (a ogni scrittura sul disco e alla morte): nessun testo perso, e una volta riaperta ogni testo è in un posto solo;
//  9. (quinto giro) i testi si ripetono apposta («ok», un testo già scritto prima, già nella chat): due messaggi con lo stesso testo sono due, in ogni posto e a ogni scrittura, e ciascuno
//     è eseguito al più una volta. Si riconoscono dal loro id, e la prova conta le copie;
// 10. (quinto giro) chi salva è il turno, con la chat con cui è nato: la chiave che gli arriva dopo (la persona è già in un'altra chat) non conta;
// 11. (quinto giro) ciò che la CLI ha detto di aver cominciato (`started`) prima che la chat fosse lasciata sta nella storia della chat, mai fra i messaggi in attesa che tornano nel campo;
//     la chat lasciata si riapre (nello stesso store), e il primo turno di una chat nuova può aspettare la cartella con dei messaggi scritti intanto.
// 12. (sesto giro) il cambio d'AI: un messaggio scritto dopo aver scelto un'altra AI, mentre una lavora, non va alla CLI che lavora: lo tiene la chat e parte con l'AI scelta (modo `cambio-ai`,
//     con il vero `SwitchingAdapter` fra le due CLI finte); la scrittura del file della chat che fallisce (o che aspetta), un `cancel` che il lato Rust rifiuta, e `started` del messaggio
//     di «Ferma e manda ora» detto prima o dopo il `result` del turno fermato (la CLI di serie non lo promette).
// Il seme si stampa a ogni rosso: `VITE_PROPRIETA_SEME=<n> VITE_PROPRIETA_MODO=<modo>` rifà quella corsa sola, con il racconto dei passi.

const SEMI = Number(import.meta.env.VITE_PROPRIETA_SEMI ?? 600);
const SEME_SOLO = import.meta.env.VITE_PROPRIETA_SEME
	? Number(import.meta.env.VITE_PROPRIETA_SEME)
	: undefined;
const MODO_SOLO = import.meta.env.VITE_PROPRIETA_MODO;
// per cercare un solo genere di difetto (un'espressione regolare sul testo della violazione): serve a trovare i semi di un rilievo preciso
const FILTRO = import.meta.env.VITE_PROPRIETA_FILTRO
	? new RegExp(import.meta.env.VITE_PROPRIETA_FILTRO)
	: undefined;

// il tempo che serve a ogni modo cresce con i semi (una corsa profonda da 3000 non può cadere per il tempo: lo scadere lascerebbe la corsa a metà a sporcare quella dopo)
const LIMITE = Math.max(600_000, SEMI * 1500);

function mulberry32(a: number) {
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

type Modo = 'claude-coda' | 'claude-chat' | 'codex' | 'cambio-ai';

afterEach(() => {
	composerDraft.set('');
	preferences.setUltimaAi('');
	vi.useRealTimers();
});

async function corsa(seme: number, modo: Modo, racconta: boolean): Promise<string | null> {
	const caso = mulberry32(
		seme * 7919 + (modo === 'cambio-ai' ? 4 : modo === 'codex' ? 3 : modo === 'claude-chat' ? 2 : 1)
	);
	const scegli = <T>(l: T[]): T => l[Math.floor(caso() * l.length)]!;
	const traccia: string[] = [];
	vi.useFakeTimers();
	localStorage.clear();
	composerDraft.set('');
	const violazioni: string[] = [];
	const viola = (v: string) => {
		if (!FILTRO || FILTRO.test(v)) violazioni.push(v);
	};

	// ── una «vita» dell'app: lo store con il suo archivio, il campo vero, la CLI finta, il turno. L'app che muore e si riapre ne comincia un'altra sullo stesso disco ──
	const disco = new Disco();
	const latenze: Array<() => void> = [];
	const scritti: string[] = [];
	const ritornati = new Map<number, string[]>(); // per episodio: i testi che il turno ha rimesso nel campo
	const gruppi: string[][] = []; // ogni chiamata di `onRestituisci`: i testi che tornano insieme
	let gruppiVisti = 0;
	const tuttiTornati = new Set<string>();
	// copie dei testi passate da «in attesa» a «bozza» (o già nella bozza alla nascita): a ogni scrittura, riaprendo l'app da quel che c'è sul disco, devono esserci tutte
	const inTransito = new Map<string, number>();
	const fluisce = (t: string) => inTransito.set(t, (inTransito.get(t) ?? 0) + 1);
	const invii = new Map<string, number>(); // quante volte la persona ha scritto ciascun testo
	const cartelle: Array<() => void> = []; // le cartelle dei primi turni che non sono ancora pronte
	let inAvvio: string | undefined; // il messaggio che apre il primo turno e aspetta la cartella
	let startedAlLascia = new Map<string, number>(); // ciò che la CLI aveva detto di aver cominciato quando la chat è stata lasciata
	const cartellaLenta = caso() < 0.35; // il primo turno della chat aspetta la cartella (e i messaggi scritti intanto)
	// la CLI dice `started` del messaggio di «Ferma e manda ora» prima del `result` del turno fermato, in una corsa su tre
	const sendNowInvertito = caso() < 0.35;
	// la scrittura del file della chat nel progetto (cambio d'AI): ogni scrittura aspetta che il seme la lasci passare, e riesce o fallisce secondo il disco di quel momento
	const scritture: Array<() => void> = [];
	let discoRotto = false;
	// i testi scritti dopo aver scelto un'altra AI mentre una lavorava: la CLI che lavorava non deve eseguirli
	const dopoLaScelta = new Set<string>();
	// i testi la cui richiesta aspetta che la chat sia preparata per l'AI nuova («Preparo la chat…»): finché dura non sono ancora in nessun posto, la richiesta li ha in mano
	const inPreparazione = new Set<string>();
	// ... e quelli che lo sono stati almeno una volta: se il testo si ripete, la copia «inviata» e quella «in attesa» non si distinguono per testo
	const staviInPreparazione = new Set<string>();
	let episodio = 0;
	const episodioTipo = new Map<number, string>();
	let lasciata = false;
	let turniAlLasciare = 0;
	let fermatoAl = -1;
	let fermaAperta = false;
	let fermaPendente: { passo: number; interruzioni: number } | undefined;
	let passoN = 0;
	let k = 0;
	const scrittoAl = new Map<string, number>();
	const mandatoOraAl = new Map<string, number>();
	const eseguitiPrima = new Map<string, number>();

	const dopoRiapertura = (): ChatStore =>
		// lo store che si aprirebbe adesso sul disco com'è: senza archivio, per non scriverci
		new ChatStore({ archivio: undefined as unknown as ArchivioChat, chats: disco.leggi() });
	const nellaBozzaDopo = (t: string, id: string): number =>
		(dopoRiapertura().chats.find((c) => c.id === id)?.draft ?? '')
			.split('\n\n')
			.filter((x) => x === t).length;
	const nelFile = (t: string, id: string): number =>
		(disco.chats.get(id)?.messages ?? []).reduce(
			(n, m) =>
				n +
				m.blocks.filter(
					(b) =>
						(b.kind === 'text' && b.role === 'user' && b.sentences.join(' ') === t) ||
						(b.kind === 'preso' && b.testo === t)
				).length,
			0
		);

	interface Vita {
		turno: Turno;
		store: ChatStore;
		archivio: ArchivioFinto;
		id: string;
		campo: ReturnType<typeof montaCampo> | undefined;
		claude: ProcessoClaude | undefined;
		codex: ProcessoCodex | undefined;
		stacca: () => void;
		turniVisti: number;
	}
	const nasci = (riuso?: { store: ChatStore; archivio: ArchivioFinto; id: string }): Vita => {
		const archivio = riuso?.archivio ?? new ArchivioFinto(disco);
		const store = riuso?.store ?? new ChatStore({ archivio, chats: disco.leggi() });
		const chat =
			(riuso && store.chats.find((c) => c.id === riuso.id)) ?? store.current ?? store.newChat();
		const id = chat.id;
		for (const t of chat.draft?.split('\n\n') ?? []) if (t) fluisce(t);
		const claude = modo === 'codex' ? undefined : new ProcessoClaude();
		if (claude && modo === 'claude-chat') claude.capacita = [];
		if (claude) claude.invertiSendNow = sendNowInvertito;
		const codex = modo === 'codex' || modo === 'cambio-ai' ? new ProcessoCodex() : undefined;
		const tauri = claude
			? new TauriAdapter({
					bridge: claude,
					newSessionId: () => 'sess-1',
					cli: 'claude',
					displayName: 'Claude',
					midTurn: 'next-step'
				})
			: undefined;
		// nel modo `cambio-ai` le due CLI stanno dietro lo smistatore vero, come nell'app: la chat comincia con Claude e può passare a Codex
		const adapter: Adapter =
			modo === 'cambio-ai'
				? new SwitchingAdapter({ subscription: tauri!, api: tauri!, clis: { codex: codex! } })
				: (tauri ?? codex!);
		const campo = montaCampo({
			valoreIniziale: chat.draft ?? '',
			onBozza: (t) => store.setDraft(id, t)
		});
		const turno = new Turno(
			{
				adapter,
				// la chiave che il turno riceve come proprietà è quella della chat «corrente» dello store: dopo che la persona è andata in un'altra chat è un'altra
				get chatKey() {
					return store.currentId ?? id;
				},
				modelSel: { channel: 'subscription', model: 'opus' },
				...(modo === 'cambio-ai'
					? {
							scriviFile: () =>
								new Promise<string>((ok, no) =>
									scritture.push(() =>
										discoRotto ? no(new Error('il disco non scrive')) : ok('chat.md')
									)
								)
						}
					: {}),
				projectDir:
					cartellaLenta && !chat.messages.length && !chat.sessionId
						? undefined
						: '/progetti/officina',
				onEnsureProject: () =>
					new Promise<string | undefined>((ok) => cartelle.push(() => ok('/progetti/officina'))),
				initialMessages: chat.messages,
				onPersist: (m: UiMessage[]) => store.setMessages(id, m),
				onAttese: (chatId: string, t: AttesaSalvata[]) => {
					if (chatId !== id)
						viola(`le attese vanno alla chat «${chatId}», non a quella del turno «${id}»`);
					store.setAttese(chatId, t);
				},
				onRestituisci: (chatId: string, t: AttesaSalvata[]) => {
					if (chatId !== id)
						viola(`il ritorno va alla chat «${chatId}», non a quella del turno «${id}»`);
					// (la chat lasciata può rimettere nella bozza della SUA chat la richiesta che non è partita: il controllo di sopra dice che è quella)
					const testi = t.map((x) => x.testo);
					for (const x of testi) fluisce(x);
					gruppi.push([...testi]);
					for (const x of testi) tuttiTornati.add(x);
					const lista = ritornati.get(episodio) ?? [];
					lista.push(...testi);
					ritornati.set(episodio, lista);
					store.rimettiNellaBozza(chatId, t);
				}
			} as ConstructorParameters<typeof Turno>[0],
			{
				dopoLEsito: () => new Promise<void>((ok) => latenze.push(ok)),
				dopoIlPassaggio: () => new Promise<void>((ok) => latenze.push(ok))
			}
		);
		const stacca = turno.ascolta();
		return { turno, store, archivio, id, campo, claude, codex, stacca, turniVisti: 0 };
	};
	let v = nasci();
	// a ogni scrittura sul disco, riaprendo l'app da ciò che c'è, ogni copia che sta passando da «in attesa» a «bozza» è nella bozza
	const sulDisco = (t: string): boolean =>
		nellaBozzaDopo(t, v.id) + nelFile(t, v.id) >= (invii.get(t) ?? 0);
	disco.dopoScrittura = () => {
		if (!v) return;
		const dopo = dopoRiapertura();
		const bozza = (dopo.chats.find((c) => c.id === v.id)?.draft ?? '').split('\n\n');
		for (const [t, n] of inTransito) {
			const k = bozza.filter((x) => x === t).length;
			if (k < n)
				viola(
					`«${t}» è perso: a questa scrittura le copie in viaggio sono ${n}, riaprendo l'app nella bozza ne restano ${k}`
				);
		}
	};

	const procs = () => [v.claude, v.codex].filter((x): x is ProcessoClaude | ProcessoCodex => !!x);
	const somma = (f: (p: ProcessoClaude | ProcessoCodex) => number) =>
		procs().reduce((n, p) => n + f(p), 0);
	const turniNuoviTutti = () => procs().flatMap((p) => p.turniNuovi);
	const esecuzioni = (t: string) =>
		(eseguitiPrima.get(t) ?? 0) + somma((p) => p.esecuzioni.get(t) ?? 0);
	const inApertura = (): { id: string; testo: string }[] =>
		(
			(v.turno as unknown as { inTransito?: { id: string; testo: string }[] }).inTransito ?? []
		).filter((a) => a.testo);
	// il messaggio con questo id è già nella chat (come domanda o come letto): per id, mai per testo
	const nellaChatPerId = (id: string): boolean =>
		v.turno.messages.some(
			(m) => m.daId === id || m.blocks.some((b) => b.kind === 'preso' && b.daId === id)
		);
	const nelleChat = (t: string) =>
		v.turno.messages
			.flatMap((m) => m.blocks)
			.filter(
				(b) =>
					(b.kind === 'text' && b.role === 'user' && b.sentences.join(' ') === t) ||
					(b.kind === 'preso' && b.testo === t)
			).length;
	const mirror = () => {
		// la conversazione chiama `salvaLeAttese` a ogni cambio della lista (il turno lasciato non salva più)
		if (!lasciata && !v.turno.lasciata) v.turno.salvaLeAttese();
	};
	const bozzaItems = () =>
		(v.store.chats.find((c) => c.id === v.id)?.draft ?? '').split('\n\n').filter(Boolean);
	const settle = async () => {
		await vi.advanceTimersByTimeAsync(0);
		mirror();
		await vi.advanceTimersByTimeAsync(0);
		if (lasciata && composerDraft.text) {
			viola(`il campo di un'altra chat riceve «${composerDraft.text}»`);
			composerDraft.set('');
		}
	};
	const luoghi = (t: string) => {
		const chat = nelleChat(t);
		const lista = lasciata
			? 0
			: v.turno.messaggiInAttesa.filter((a) => a.testo === t && a.stato !== 'presa').length +
				inApertura().filter((a) => a.testo === t && !nellaChatPerId(a.id)).length;
		const campo = bozzaItems().filter((x) => x === t).length;
		const salvato = lasciata
			? (v.store.chats.find((c) => c.id === v.id)?.attese ?? []).filter((x) => x.testo === t).length
			: 0;
		return { chat, lista, campo, salvato, tot: chat + lista + campo + salvato };
	};
	const numero = (t: string) => Number(t.slice(1));
	const controlla = (dopo: string) => {
		if (v.turno.passaggio?.stato !== 'prepara' && !scritture.length) inPreparazione.clear();
		for (const t of scritti) {
			if (inPreparazione.has(t)) continue;
			const l = luoghi(t);
			const n = invii.get(t) ?? 0;
			if (l.tot !== n)
				viola(
					`«${t}» è in ${l.tot} posti (chat ${l.chat}, attesa ${l.lista}, campo ${l.campo}, salvato ${l.salvato}) e la persona l'ha scritto ${n} volte, dopo ${dopo}`
				);
			if (esecuzioni(t) > n)
				viola(`«${t}» è eseguito ${esecuzioni(t)} volte su ${n} scritte, dopo ${dopo}`);
		}
		// ciò che la CLI aveva detto di aver cominciato prima che la chat fosse lasciata è nella storia: non può essere tornato nel campo come «in attesa»
		if (lasciata)
			for (const [t, n] of startedAlLascia)
				if (nelleChat(t) < n)
					viola(
						`«${t}»: la CLI lo aveva cominciato ${n} volte prima che la chat fosse lasciata, nella storia c'è ${nelleChat(t)} volte (dopo ${dopo})`
					);
		if (lasciata && turniNuoviTutti().length > turniAlLasciare)
			viola(`una chat lasciata ha aperto un turno dopo ${dopo}`);
		// un messaggio che la CLI ha cominciato come turno nuovo per «Ferma e manda ora» non è «già letto» nel turno fermato, in nessuno dei due ordini di `started` e `result`
		for (const t of v.claude?.sendNowRiusciti ?? [])
			if (
				(invii.get(t) ?? 0) === 1 && // (un testo scritto più volte non dice quale copia è quale)
				v.turno.messages.some((m) => m.blocks.some((b) => b.kind === 'preso' && b.testo === t))
			)
				viola(
					`«${t}» è il messaggio di «Ferma e manda ora» (la CLI lo ha cominciato come turno nuovo) ed è stato messo come letto nel turno fermato (dopo ${dopo})`
				);
		// un ritiro che il lato Rust rifiuta vale «non ritirato»: il messaggio torna in attesa, con «Ritira» di nuovo usabile (non resta in «Ritira…»)
		for (const [id, esito] of v.claude?.cancelUltimo ?? [])
			if (esito === 'rifiutato') {
				const x = v.turno.messaggiInAttesa.find((y) => y.id === id);
				if (x && x.stato === 'ritiro' && x.ritiroPerche === 'ritira')
					viola(
						`«${x.testo}»: la richiesta di ritiro è stata rifiutata e il messaggio resta in «Ritira…» (dopo ${dopo})`
					);
			}
		// un messaggio scritto dopo aver scelto un'altra AI, mentre una lavorava, non va alla CLI che lavora
		// (se alla fine il passaggio non riesce la chat resta con l'AI di prima e le dà un turno: va bene; non va bene che il messaggio entri nella fila della CLI che lavora)
		for (const t of dopoLaScelta)
			if (
				(v.claude?.messaggiInFila.includes(t) ?? false) ||
				(v.codex?.messaggiSteer.includes(t) ?? false)
			)
				viola(
					`«${t}» è stato scritto dopo aver scelto un'altra AI mentre una lavorava, e la CLI che lavorava lo ha avuto nella sua fila (dopo ${dopo})`
				);
		// la scelta di un'altra AI vale finché il turno che lavora non è finito: dopo, o se non riesce, la chat dà un turno a chi ha scritto, con l'AI che ha
		if (v.turno.passaggio?.stato !== 'dopo-turno') dopoLaScelta.clear();
		// un turno nuovo che parte da solo con un messaggio scritto prima di «Ferma» (o dell'errore): la persona non l'ha chiesto; «Ferma e manda ora» vale solo se è dopo l'ultimo «Ferma»
		const tutti = turniNuoviTutti();
		const nuovi = tutti.slice(v.turniVisti);
		v.turniVisti = tutti.length;
		for (const t of nuovi)
			if (
				!staviInPreparazione.has(t) &&
				fermatoAl >= 0 &&
				(scrittoAl.get(t) ?? Infinity) < fermatoAl &&
				(mandatoOraAl.get(t) ?? -1) < fermatoAl
			)
				viola(`«${t}» è partito da solo come turno nuovo dopo «Ferma» o un errore (dopo ${dopo})`);
		// al più un turno aperto per chat: la CLI non riceve un turno nuovo mentre ne ha già uno, o dei messaggi in fila
		const insieme = procs().flatMap((p) => p.turniInsieme);
		if (insieme.length)
			viola(
				`due turni aperti insieme: «${insieme[0]}» scritto mentre la CLI lavorava dopo ${dopo}`
			);
		// ogni risposta è del messaggio con cui la CLI ha cominciato il turno
		if (v.claude)
			v.turno.messages.forEach((m, i) => {
				if (m.role !== 'assistant') return;
				for (const b of m.blocks) {
					if (b.kind !== 'text') continue;
					const r = /risposta a (m\d+)/.exec(b.sentences.join(' '));
					if (!r) continue;
					const domanda = v.turno.messages[i - 1];
					const testi = (domanda?.blocks ?? []).flatMap((x) =>
						x.kind === 'text' ? x.sentences : []
					);
					if (!testi.some((x) => x === r[1]))
						viola(`la risposta a «${r[1]}» è stata messa sotto «${testi.join(' ')}» dopo ${dopo}`);
				}
			});
		// «Ferma» visibile ma senza effetto: il turno che si apre dopo non è stato fermato
		// (il primo turno che aspetta ancora la cartella non ha un processo da fermare: «Ferma» lo ferma appena parte)
		if (
			fermaPendente &&
			v.turno.streaming &&
			!v.turno.inPassaggio &&
			!cartelle.length &&
			// (nemmeno la richiesta che aspetta la scrittura del file della chat per l'AI nuova ha un turno da fermare: «Ferma» lo ferma appena parte)
			!scritture.length
		) {
			if (somma((p) => p.chiamateInterrupt) === fermaPendente.interruzioni)
				viola(
					`«Ferma» (al passo ${fermaPendente.passo}) era visibile ma non ha fermato niente: il turno è partito lo stesso, dopo ${dopo}`
				);
			else fermaPendente = undefined;
		}
		if (fermaPendente && somma((p) => p.chiamateInterrupt) > fermaPendente.interruzioni)
			fermaPendente = undefined;
		// il turno su cui «Ferma» era stato premuto è finito (senza essere mai partito, per esempio: il file della chat non si scrive): la richiesta di fermare non vale per quello di dopo
		if (fermaPendente && !v.turno.streaming) fermaPendente = undefined;
		// i messaggi tornati nel campo: nell'ordine in cui erano stati scritti, e la frase li conta tutti; il campo e la bozza della chat dicono la stessa cosa
		if (!lasciata && v.campo) {
			const bozza = bozzaItems();
			if (v.campo.campo.valore !== (v.store.chats.find((c) => c.id === v.id)?.draft ?? ''))
				viola(
					`il campo e la bozza della chat non dicono la stessa cosa dopo ${dopo}: «${v.campo.campo.valore.replace(/\n\n/g, ' | ')}» contro «${bozza.join(' | ')}»`
				);
			// i messaggi che tornano insieme tornano nell'ordine in cui erano stati scritti, uno dopo l'altro
			for (const g of gruppi) {
				if (g.length < 2) continue;
				// i testi ripetuti non hanno un ordine che si legga dal testo
				if (
					g.some((t) => (invii.get(t) ?? 0) > 1 || !/^m\d+$/.test(t)) ||
					new Set(g).size !== g.length
				)
					continue;
				if (g.some((t) => !bozza.includes(t))) continue;
				const attesi = [...g].sort((x, y) => numero(x) - numero(y));
				if (g.join() !== attesi.join())
					viola(
						`i messaggi tornati insieme non sono nell'ordine in cui erano stati scritti: ${g.join(' ')} (dopo ${dopo})`
					);
			}
			// la frase sotto il campo li conta tutti: se in questo passo è tornato un gruppo di più messaggi insieme, la frase ne dice almeno quanti sono
			const avviso = v.campo.campo.avvisoRitorno;
			const nuovi = gruppi.slice(gruppiVisti);
			gruppiVisti = gruppi.length;
			const grande = nuovi.filter((g) => g.length >= 2 && g.every((t) => bozza.includes(t))).at(-1);
			if (grande && /tornat/.test(avviso)) {
				const n = /I (\d+) messaggi/.exec(avviso)?.[1]
					? Number(/I (\d+) messaggi/.exec(avviso)![1])
					: 1;
				if (n < grande.length)
					viola(
						`la frase sotto il campo conta ${n} messaggi, ne sono tornati ${grande.length} insieme (dopo ${dopo})`
					);
			}
		}
	};
	const vivo = () => procs().some((p) => p.vivo);
	const nuovoEpisodio = (tipo: string) => {
		episodio++;
		episodioTipo.set(episodio, tipo);
	};
	const visibileFerma = () => v.turno.streaming || v.turno.inPassaggio;

	// la chat lasciata si riapre nello stesso store: la sua CLI si era fermata, e i messaggi che aspettavano tornano nella sua bozza
	const riapriLaChat = () => {
		for (const t of scritti) eseguitiPrima.set(t, esecuzioni(t));
		const { store, archivio, id } = v;
		latenze.length = 0;
		cartelle.length = 0;
		// (le scritture del file della chat in corso finiscono lo stesso: la richiesta di una chat lasciata, quando il file è scritto, rimette il suo testo nella bozza della sua chat)
		dopoLaScelta.clear();
		fermaPendente = undefined;
		fermatoAl = -1;
		fermaAperta = false;
		lasciata = false;
		startedAlLascia = new Map();
		composerDraft.set('');
		nuovoEpisodio('riapre-chat');
		tuttiTornati.clear();
		gruppi.length = 0;
		gruppiVisti = 0;
		inTransito.clear();
		store.select(id);
		v = nasci({ store, archivio, id });
	};

	// il movimento di un messaggio che la CLI ha già cominciato non è finito: la persona lascia la chat (o l'app muore) proprio adesso
	// nel cambio d'AI la persona non lascia la chat e l'app non muore mentre il file della chat si scrive o il passaggio aspetta: lì la finestra è di millisecondi, e la prova non la allarga
	const quieta = () =>
		modo !== 'cambio-ai' ||
		(!scritture.length &&
			v.turno.passaggio?.stato !== 'prepara' &&
			v.turno.passaggio?.stato !== 'dopo-turno');
	const adottatoInAttesa = () =>
		!lasciata && (v.turno.inTransito ?? []).some((x) => x.fase === 'apertura' && x.adottato);
	type Passo = [string, number | (() => number), () => Promise<void> | void, () => boolean];
	const passi: Passo[] = [
		[
			'scrive',
			// mentre la chat si prepara per l'AI nuova (il file della chat sta per essere scritto) la persona scrive di più: è il tratto in cui un messaggio può restare senza turno
			() => (scritture.length && v.turno.streaming ? 16 : 6),
			() => {
				// dei testi si ripetono apposta: «ok», e uno già scritto prima (che può essere già nella chat, in attesa, nel campo o salvato)
				// (mentre la chat si prepara per l'AI nuova un testo non si ripete: la stessa richiesta due volte è un doppio clic, e si lascia cadere)
				const preparando = v.turno.passaggio?.stato === 'prepara';
				const ripete = !preparando && scritti.length > 0 && caso() < 0.3;
				const t = ripete ? (caso() < 0.5 ? 'ok' : scegli(scritti)) : `m${++k}`;
				if (!scritti.includes(t)) scritti.push(t);
				if (cartellaLenta && !v.turno.streaming && !turniNuoviTutti().length) inAvvio = t;
				invii.set(t, (invii.get(t) ?? 0) + 1);
				scrittoAl.set(t, passoN);
				if (preparando) {
					inPreparazione.add(t);
					staviInPreparazione.add(t);
					// la richiesta che aspetta la preparazione è «inviata», non «in attesa»: parte quando la chat è pronta, anche se intanto un altro turno è finito con un errore o con «Ferma»
					scrittoAl.set(t, Infinity);
				}
				// la scelta di un'altra AI aspetta la fine del turno che lavora: ciò che si scrive adesso è per quella, non per la CLI al lavoro
				if (v.turno.passaggio?.stato === 'dopo-turno' && invii.get(t) === 1) dopoLaScelta.add(t);
				else dopoLaScelta.delete(t);
				void v.turno.invia(t);
			},
			() => !lasciata
		],
		[
			'ritira',
			3,
			() => {
				const a = scegli(
					v.turno.messaggiInAttesa.filter((x) => x.stato === 'attesa' && !x.nascosto)
				);
				traccia.push(`   (ritira «${a.testo}» ${a.chi}${a.inVolo ? ' inVolo' : ''})`);
				nuovoEpisodio('ritira');
				v.turno.ritira(a.id);
			},
			() => !lasciata && v.turno.messaggiInAttesa.some((x) => x.stato === 'attesa' && !x.nascosto)
		],
		[
			'ferma',
			3,
			() => {
				fermatoAl = passoN;
				fermaAperta = true;
				nuovoEpisodio('ferma');
				// il messaggio che sta aprendo il primo turno (aspetta la cartella) parte lo stesso, e «Ferma» lo ferma appena c'è un processo: come ogni «Ferma» premuto mentre il processo parte
				if (cartelle.length && inAvvio) scrittoAl.set(inAvvio, Infinity);
				// la richiesta che sta partendo (la sua domanda è già nella chat, la CLI non l'ha ancora avuta) parte lo stesso, e «Ferma» la ferma appena c'è un processo
				const ultima = v.turno.messages.at(-1);
				if (v.turno.streaming && ultima?.role === 'user') {
					const t = ultima.blocks.find((b) => b.kind === 'text');
					const frase = t && t.kind === 'text' ? t.sentences.join(' ') : '';
					if (frase && !turniNuoviTutti().includes(frase)) scrittoAl.set(frase, Infinity);
				}
				const prima = somma((p) => p.chiamateInterrupt);
				void v.turno.ferma();
				// il campo mostra «Ferma» (il turno lavora, o il passaggio di «Ferma e manda ora» non è finito): chiederlo deve fermare, adesso o appena il turno è aperto
				if (somma((p) => p.chiamateInterrupt) === prima)
					fermaPendente = { passo: passoN, interruzioni: prima };
			},
			() => !lasciata && visibileFerma()
		],
		[
			'manda ora',
			3,
			() => {
				const a = scegli(
					v.turno.messaggiInAttesa.filter((x) => x.stato === 'attesa' && !x.nascosto)
				);
				traccia.push(`   (manda ora «${a.testo}» ${a.chi}${a.inVolo ? ' inVolo' : ''})`);
				mandatoOraAl.set(a.testo, passoN);
				void v.turno.mandaOra(a.id);
			},
			() => !lasciata && v.turno.messaggiInAttesa.some((x) => x.stato === 'attesa' && !x.nascosto)
		],
		['il movimento finisce', 4, () => void latenze.shift()?.(), () => latenze.length > 0],
		[
			'lascia la chat',
			() => (adottatoInAttesa() ? 10 : cartelle.length ? 3 : 1),
			() => {
				mirror();
				// ciò che la CLI aveva detto di aver cominciato, quando la persona cambia chat
				startedAlLascia = new Map(v.claude?.startedVisti ?? []);
				lasciata = true;
				turniAlLasciare = turniNuoviTutti().length;
				nuovoEpisodio('lascia');
				v.campo?.ferma();
				// la persona è già in un'altra chat quando la schermata si smonta
				v.store.newChat();
				v.stacca();
			},
			() => !lasciata && quieta()
		],
		['riapre la chat', 2, () => riapriLaChat(), () => lasciata],
		...(modo === 'cambio-ai'
			? ([
					[
						'sceglie un’altra AI',
						4,
						() => {
							// una scelta nuova (anche tornare all'AI che lavora) ricomincia: contano i testi scritti dopo di lei
							dopoLaScelta.clear();
							const adesso = v.turno.sceltoNelMenu;
							v.turno.scegliModello(
								adesso.startsWith('cli:codex') ? 'sub:opus' : 'cli:codex:gpt-5.5'
							);
						},
						// si sceglie in qualunque momento: anche più volte di seguito, mentre la chat si prepara per l'AI nuova, e con ciò che la CLI al lavoro ha già in fila
						() => !lasciata && v.turno.aiFissa
					],
					['il disco risponde', 3, () => void scritture.shift()?.(), () => scritture.length > 0],
					[
						'il disco si rompe o si aggiusta',
						() => (scritture.length ? 10 : 2),
						() => {
							discoRotto = !discoRotto;
						},
						() => !lasciata
					]
				] as unknown as Passo[])
			: []),
		['la cartella è pronta', 4, () => void cartelle.shift()?.(), () => cartelle.length > 0],
		[
			'l’app muore e si riapre',
			() => (adottatoInAttesa() ? 4 : 1),
			async () => {
				// quel che c'è sul disco, adesso, basta a non perdere niente: ogni messaggio scritto c'è (nel file della chat, o nella bozza dopo la riapertura)
				for (const t of scritti)
					// (la richiesta che aspetta che la chat si prepari per l'AI nuova è ancora in mano alla richiesta: il suo messaggio non è nel file della chat finché non parte)
					if (!inPreparazione.has(t) && !sulDisco(t))
						viola(`«${t}» è perso alla morte dell'app: sul disco non c'è da nessuna parte`);
				// la richiesta che aspettava la chat preparata muore con l'app: non è mai partita, e non c'è un messaggio da ritrovare
				for (const t of inPreparazione) invii.set(t, Math.max(0, (invii.get(t) ?? 0) - 1));
				inPreparazione.clear();
				for (const t of scritti) eseguitiPrima.set(t, esecuzioni(t));
				const id = v.id;
				v.archivio.morto = true;
				v.campo?.ferma();
				v.stacca();
				latenze.length = 0;
				cartelle.length = 0;
				scritture.length = 0;
				dopoLaScelta.clear();
				inPreparazione.clear();
				fermaPendente = undefined;
				fermatoAl = -1;
				fermaAperta = false;
				lasciata = false;
				startedAlLascia = new Map();
				composerDraft.set('');
				nuovoEpisodio('riapre');
				// ciò che era tornato nel campo è una bozza come un'altra, adesso; e ciò che aspettava nel file ci torna riaprendo: sono le copie da non perdere
				tuttiTornati.clear();
				gruppi.length = 0;
				gruppiVisti = 0;
				// le copie da non perdere mentre l'app si riapre: quelle che la riapertura mette nella bozza, da ciò che c'è sul disco adesso
				inTransito.clear();
				for (const t of (dopoRiapertura().chats.find((c) => c.id === id)?.draft ?? '').split(
					'\n\n'
				))
					if (t) fluisce(t);
				const arc = new ArchivioFinto(disco);
				const store = new ChatStore({ archivio: arc, chats: disco.leggi() });
				store.select(id); // la persona riapre la chat
				inTransito.clear();
				v = nasci({ store, archivio: arc, id });
			},
			() => k > 0 && quieta()
		]
	];
	if (modo !== 'codex') {
		passi.push(
			['la CLI dichiara', 2, () => v.claude!.init(), () => v.claude!.vivo],
			[
				'la CLI legge lo stdin',
				6,
				() => void v.claude!.leggiStdin(),
				() => v.claude!.stdin.length > 0
			],
			[
				'la CLI fa un passo',
				3,
				() => void v.claude!.passo(),
				() => v.claude!.vivo && v.claude!.turnoInCorso
			],
			[
				'la CLI finisce il turno',
				3,
				() => void v.claude!.fine(),
				() => v.claude!.vivo && v.claude!.turnoInCorso
			],
			[
				'la CLI finisce con un errore',
				2,
				() => {
					if (!fermaAperta && !v.turno.messaggiInAttesa.some((x) => x.stato === 'parte')) {
						fermatoAl = passoN;
						nuovoEpisodio('errore');
					}
					v.claude!.fineConErrore();
				},
				() => v.claude!.vivo && v.claude!.turnoInCorso
			],
			['la CLI dice una riga', 7, () => void v.claude!.dici(), () => v.claude!.uscita.length > 0],
			// il lato Rust rifiuta la prossima richiesta di togliere un messaggio dalla fila (il canale si sta chiudendo)
			[
				'il cancel fallisce',
				2,
				() => {
					v.claude!.rifiutaCancel++;
				},
				() => v.claude!.vivo
			],
			[
				'il processo muore',
				1,
				() => {
					nuovoEpisodio('muore');
					v.claude!.muori();
				},
				() => v.claude!.vivo
			]
		);
	}
	if (modo === 'codex' || modo === 'cambio-ai') {
		passi.push(
			[
				'l’app-server risponde allo steer',
				4,
				() => void v.codex!.rispondiSteer(),
				() => v.codex!.steerInVolo.length > 0
			],
			[
				'l’app-server rifiuta lo steer',
				1,
				() => void v.codex!.rifiutaSteer(),
				() => v.codex!.steerInVolo.length > 0
			],
			['Codex finisce il turno', 3, () => void v.codex!.fine(), () => v.codex!.turnoInCorso],
			[
				'Codex finisce con un errore',
				2,
				() => {
					if (!fermaAperta && !v.turno.messaggiInAttesa.some((x) => x.stato === 'parte')) {
						fermatoAl = passoN;
						nuovoEpisodio('errore');
					}
					v.codex!.fineConErrore();
				},
				() => v.codex!.turnoInCorso
			],
			['Codex dice una riga', 6, () => void v.codex!.dici(), () => v.codex!.uscita.length > 0],
			[
				'il processo di Codex muore',
				1,
				() => {
					nuovoEpisodio('muore');
					v.codex!.muori();
				},
				() => v.codex!.vivo
			]
		);
	}

	const lunghezza = 8 + Math.floor(caso() * 22);
	let passo = '';
	try {
		for (let i = 0; i < lunghezza; i++) {
			const possibili = passi.filter(([, , , ok]) => ok());
			if (!possibili.length) break;
			const pesoDi = (p: (typeof passi)[number]) => (typeof p[1] === 'function' ? p[1]() : p[1]);
			const peso = possibili.reduce((s, p) => s + pesoDi(p), 0);
			let r = caso() * peso;
			const [nome, , fai] = possibili.find((p) => (r -= pesoDi(p)) < 0) ?? possibili.at(-1)!;
			passo = nome;
			traccia.push(`${i + 1}. ${nome}`);
			passoN = i + 1;
			await fai();
			await settle();
			if (!v.turno.streaming) fermaAperta = false;
			traccia.push(
				`   → ${v.turno.streaming ? 'in corso' : 'fermo'}${v.turno.inPassaggio ? ' (passaggio)' : ''}; lista: ${
					v.turno.messaggiInAttesa
						.map(
							(x) =>
								`${x.testo}:${x.stato}/${x.chi}${x.inVolo ? '/inVolo' : ''}${x.dopoFerma ? '/dopoFerma' : ''}${(x as { primaDiFerma?: boolean }).primaDiFerma ? '/primaDiFerma' : ''}`
						)
						.join(' ') || '—'
				}; campo: ${v.campo?.campo.valore.replace(/\n\n/g, ' | ') || bozzaItems().join(' | ') || '—'}; turni: ${v.claude ? 'C[' + v.claude.turniNuovi.join(' ') + ']' : ''} ${v.codex ? 'X[' + v.codex.turniNuovi.map((x) => x.replace(/\n[\s\S]*/, '…')).join(' ') + ']' : ''}; passaggio ${v.turno.passaggio?.stato ?? '-'}`
			);
			controlla(nome);
			if (violazioni.length) break;
		}
		if (!violazioni.length) {
			// la fine: o il processo muore, o la CLI finisce da sola ciò che ha (a seconda del seme)
			const muore = caso() < 0.5;
			passo = muore ? 'fine: il processo muore' : 'fine: la CLI finisce da sola';
			traccia.push(passo);
			for (let giro = 0; giro < 800; giro++) {
				let fatto = false;
				if (cartelle.length) {
					cartelle.shift()!();
					fatto = true;
				} else if (scritture.length) {
					scritture.shift()!();
					fatto = true;
				} else if (latenze.length) {
					latenze.shift()!();
					fatto = true;
				} else {
					for (const p of procs()) {
						if (p instanceof ProcessoClaude) {
							if (p.leggiStdin() || p.dici()) fatto = true;
							else if (!muore && p.vivo && p.turnoInCorso) {
								p.passo();
								p.fine();
								fatto = true;
							}
						} else if (p.rispondiSteer() || p.dici()) fatto = true;
						else if (!muore && p.turnoInCorso) {
							p.fine();
							fatto = true;
						}
						if (fatto) break;
					}
				}
				await settle();
				controlla(passo);
				if (violazioni.length) break;
				if (racconta && fatto)
					traccia.push(
						`   ~ ${v.turno.streaming ? 'in corso' : 'fermo'}${v.turno.inPassaggio ? ' (passaggio)' : ''}; lista: ${
							v.turno.messaggiInAttesa.map((x) => `${x.testo}:${x.stato}/${x.chi}`).join(' ') || '—'
						}; transito: ${(v.turno.inTransito ?? []).map((x) => `${x.testo}:${x.fase}`).join(' ') || '—'}; latenze: ${latenze.length}; turni: ${turniNuoviTutti().join(' ')}`
					);
				if (!fatto) {
					if (muore && vivo()) {
						for (const p of procs()) p.muori();
						continue;
					}
					break;
				}
			}
			// il tempo passa: nessuna decisione deve dipendere da lui
			await vi.advanceTimersByTimeAsync(60_000);
			await settle();
			controlla(passo);
			// la chat lasciata si riapre alla fine: i messaggi che aspettavano sono nel campo, uno per volta, e nessuno è già nella storia
			if (lasciata && !violazioni.length) {
				passo = 'fine: la chat si riapre';
				traccia.push(passo);
				riapriLaChat();
				await settle();
				controlla(passo);
				await vi.advanceTimersByTimeAsync(60_000);
				await settle();
				controlla(passo);
			}
			if (!lasciata) {
				const fermi = v.turno.messaggiInAttesa.filter((a) => a.stato !== 'presa');
				if (fermi.length)
					viola(
						`a CLI ferma restano in attesa: ${fermi.map((a) => `«${a.testo}» ${a.stato}/${a.chi}`).join(', ')}`
					);
				if (v.turno.inPassaggio) viola('il campo resta «al lavoro» (passaggio) a CLI ferma');
				if (v.turno.streaming)
					viola(
						`il turno resta in corso a CLI ferma (claude: vivo ${v.claude?.vivo} turno ${v.claude?.turnoInCorso} uscita ${v.claude?.uscita.length} stdin ${v.claude?.stdin.length} coda ${v.claude?.coda.length}; codex: vivo ${v.codex?.vivo} turno ${v.codex?.turnoInCorso}; passaggio ${v.turno.passaggio?.stato})`
					);
			}
		}
	} finally {
		v.campo?.ferma();
		v.stacca();
		vi.useRealTimers();
	}
	if (!violazioni.length) return null;
	return `${violazioni[0]}${racconta ? `\n${traccia.join('\n')}` : ''}\n   [ultimo passo: ${passo}]`;
}

for (const modo of ['claude-coda', 'claude-chat', 'codex', 'cambio-ai'] as const) {
	test(
		`prova a proprietà · ${modo}: ogni messaggio finisce in un posto solo, mai perso, mai doppio, nessuno fermo per sempre (${SEMI} semi)`,
		async () => {
			if (MODO_SOLO && MODO_SOLO !== modo) return;
			const da = Number(import.meta.env.VITE_PROPRIETA_DA ?? 1);
			const semi =
				SEME_SOLO !== undefined ? [SEME_SOLO] : Array.from({ length: SEMI }, (_, i) => i + da);
			const rossi: string[] = [];
			for (const seme of semi) {
				const esito = await corsa(seme, modo, SEME_SOLO !== undefined);
				if (esito) rossi.push(`seme ${seme} (${modo}): ${esito}`);
				if (rossi.length >= 12) break;
			}
			if (rossi.length) console.log(rossi.join('\n\n'));
			expect(rossi.map((r) => r.split('\n')[0])).toEqual([]);
		},
		LIMITE
	);
}
