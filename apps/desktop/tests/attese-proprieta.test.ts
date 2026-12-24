import { test, expect, afterEach, vi } from 'vitest';
import type { Adapter } from '@reasonance/transport-contract';
import type { UiMessage } from '../src/lib/chat/types';
import { Turno } from '../src/lib/chat/turno.svelte';
import { composerDraft } from '../src/lib/chat/composerDraft.svelte';
import { preferences } from '../src/lib/preferences.svelte';
import { TauriAdapter } from '../src/lib/transport/tauri-adapter';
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
//  8. l'app che muore e si riapre (a ogni scrittura sul disco e alla morte): nessun testo perso, e una volta riaperta ogni testo è in un posto solo.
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

function mulberry32(a: number) {
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

type Modo = 'claude-coda' | 'claude-chat' | 'codex';

afterEach(() => {
	composerDraft.set('');
	preferences.setUltimaAi('');
	vi.useRealTimers();
});

async function corsa(seme: number, modo: Modo, racconta: boolean): Promise<string | null> {
	const caso = mulberry32(seme * 7919 + (modo === 'codex' ? 3 : modo === 'claude-chat' ? 2 : 1));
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
	const inTransito = new Set<string>(); // testi passati da «in attesa» a «bozza»: a ogni scrittura devono stare sul disco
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
	const nasci = (): Vita => {
		const archivio = new ArchivioFinto(disco);
		const store = new ChatStore({ archivio, chats: disco.leggi() });
		const chat = store.current ?? store.newChat();
		const id = chat.id;
		for (const t of chat.draft?.split('\n\n') ?? []) if (t) inTransito.add(t);
		const claude = modo === 'codex' ? undefined : new ProcessoClaude();
		if (claude && modo === 'claude-chat') claude.capacita = [];
		const codex = modo === 'codex' ? new ProcessoCodex() : undefined;
		const adapter: Adapter = claude
			? new TauriAdapter({
					bridge: claude,
					newSessionId: () => 'sess-1',
					cli: 'claude',
					displayName: 'Claude',
					midTurn: 'next-step'
				})
			: codex!;
		const campo = montaCampo({
			valoreIniziale: chat.draft ?? '',
			onBozza: (t) => store.setDraft(id, t)
		});
		const turno = new Turno(
			{
				adapter,
				chatKey: id,
				modelSel: { channel: 'subscription', model: 'opus' },
				projectDir: '/progetti/officina',
				initialMessages: chat.messages,
				onPersist: (m: UiMessage[]) => store.setMessages(id, m),
				onAttese: (t: string[]) => store.setAttese(id, t),
				onRestituisci: (t: string[]) => {
					if (lasciata) viola(`scrive nella bozza dopo aver lasciato la chat: ${t}`);
					for (const x of t) inTransito.add(x);
					gruppi.push([...t]);
					for (const x of t) tuttiTornati.add(x);
					const lista = ritornati.get(episodio) ?? [];
					lista.push(...t);
					ritornati.set(episodio, lista);
					store.rimettiNellaBozza(id, t);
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
	// a ogni scrittura sul disco nessun testo che sta passando da «in attesa» a «bozza» può non esserci
	const sulDisco = (t: string): boolean => {
		const c = disco.chats.get(v.id);
		const nelleChat = (c?.messages ?? []).some((m) =>
			m.blocks.some(
				(b) =>
					(b.kind === 'text' && b.role === 'user' && b.sentences.join(' ') === t) ||
					(b.kind === 'preso' && b.testo === t)
			)
		);
		return (
			nelleChat ||
			(c?.attese ?? []).includes(t) ||
			(disco.bozze[v.id] ?? '').split('\n\n').includes(t)
		);
	};
	disco.dopoScrittura = () => {
		for (const t of inTransito)
			if (!sulDisco(t))
				viola(
					`«${t}» è perso: a questa scrittura non è né nella chat né nelle attese né nelle bozze`
				);
	};

	const proc = () => v.claude ?? v.codex!;
	const esecuzioni = (t: string) => (eseguitiPrima.get(t) ?? 0) + (proc().esecuzioni.get(t) ?? 0);
	const inApertura = (): { testo: string }[] =>
		((v.turno as unknown as { inTransito?: { testo: string }[] }).inTransito ?? []).filter(
			(a) => a.testo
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
		// la conversazione specchia la lista nel file della chat finché c'è
		if (!lasciata && !v.turno.lasciata)
			v.store.setAttese(v.id, [
				...v.turno.messaggiInAttesa
					.filter((a) => a.stato !== 'presa' && a.stato !== 'presa-via')
					.map((a) => a.testo),
				...inApertura()
					.map((a) => a.testo)
					.filter((t) => !nelleChat(t))
			]);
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
			: v.turno.messaggiInAttesa.filter(
					(a) => a.testo === t && a.stato !== 'presa' && a.stato !== 'presa-via'
				).length + inApertura().filter((a) => a.testo === t && !nelleChat(t)).length;
		const campo = bozzaItems().filter((x) => x === t).length;
		const salvato = lasciata
			? (v.store.chats.find((c) => c.id === v.id)?.attese ?? []).filter((x) => x === t).length
			: 0;
		return { chat, lista, campo, salvato, tot: chat + lista + campo + salvato };
	};
	const numero = (t: string) => Number(t.slice(1));
	const controlla = (dopo: string) => {
		for (const t of scritti) {
			const l = luoghi(t);
			if (l.tot !== 1)
				viola(
					`«${t}» è in ${l.tot} posti (chat ${l.chat}, attesa ${l.lista}, campo ${l.campo}, salvato ${l.salvato}) dopo ${dopo}`
				);
			if (esecuzioni(t) > 1) viola(`«${t}» è eseguito ${esecuzioni(t)} volte dopo ${dopo}`);
		}
		if (lasciata && proc().turniNuovi.length > turniAlLasciare)
			viola(`una chat lasciata ha aperto un turno dopo ${dopo}`);
		// un turno nuovo che parte da solo con un messaggio scritto prima di «Ferma» (o dell'errore): la persona non l'ha chiesto; «Ferma e manda ora» vale solo se è dopo l'ultimo «Ferma»
		const nuovi = proc().turniNuovi.slice(v.turniVisti);
		v.turniVisti = proc().turniNuovi.length;
		for (const t of nuovi)
			if (
				fermatoAl >= 0 &&
				(scrittoAl.get(t) ?? Infinity) < fermatoAl &&
				(mandatoOraAl.get(t) ?? -1) < fermatoAl
			)
				viola(`«${t}» è partito da solo come turno nuovo dopo «Ferma» o un errore (dopo ${dopo})`);
		// al più un turno aperto per chat: la CLI non riceve un turno nuovo mentre ne ha già uno, o dei messaggi in fila
		if (proc().turniInsieme.length)
			viola(
				`due turni aperti insieme: «${proc().turniInsieme[0]}» scritto mentre la CLI lavorava dopo ${dopo}`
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
		if (fermaPendente && v.turno.streaming && !v.turno.inPassaggio) {
			if (proc().chiamateInterrupt === fermaPendente.interruzioni)
				viola(
					`«Ferma» (al passo ${fermaPendente.passo}) era visibile ma non ha fermato niente: il turno è partito lo stesso, dopo ${dopo}`
				);
			else fermaPendente = undefined;
		}
		if (fermaPendente && proc().chiamateInterrupt > fermaPendente.interruzioni)
			fermaPendente = undefined;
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
	const vivo = () => proc().vivo;
	const nuovoEpisodio = (tipo: string) => {
		episodio++;
		episodioTipo.set(episodio, tipo);
	};
	const visibileFerma = () => v.turno.streaming || v.turno.inPassaggio;

	const passi: Array<[string, number, () => Promise<void> | void, () => boolean]> = [
		[
			'scrive',
			6,
			() => {
				const t = `m${++k}`;
				scritti.push(t);
				scrittoAl.set(t, passoN);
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
				const prima = proc().chiamateInterrupt;
				void v.turno.ferma();
				// il campo mostra «Ferma» (il turno lavora, o il passaggio di «Ferma e manda ora» non è finito): chiederlo deve fermare, adesso o appena il turno è aperto
				if (proc().chiamateInterrupt === prima)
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
			1,
			() => {
				mirror();
				lasciata = true;
				turniAlLasciare = proc().turniNuovi.length;
				nuovoEpisodio('lascia');
				v.campo?.ferma();
				v.stacca();
			},
			() => !lasciata
		],
		[
			'l’app muore e si riapre',
			1,
			async () => {
				// quel che c'è sul disco, adesso, basta a non perdere niente
				for (const t of scritti)
					if (!sulDisco(t))
						viola(`«${t}» è perso alla morte dell'app: sul disco non c'è da nessuna parte`);
				for (const t of scritti) eseguitiPrima.set(t, esecuzioni(t));
				v.archivio.morto = true;
				v.campo?.ferma();
				v.stacca();
				latenze.length = 0;
				fermaPendente = undefined;
				fermatoAl = -1;
				fermaAperta = false;
				composerDraft.set('');
				nuovoEpisodio('riapre');
				// ciò che era tornato nel campo è una bozza come un'altra, adesso
				tuttiTornati.clear();
				gruppi.length = 0;
				gruppiVisti = 0;
				for (const t of disco.chats.get(v.id)?.attese ?? []) inTransito.add(t);
				v = nasci();
			},
			() => !lasciata && k > 0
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
	} else {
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
				'il processo muore',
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
			const peso = possibili.reduce((s, p) => s + p[1], 0);
			let r = caso() * peso;
			const [nome, , fai] = possibili.find((p) => (r -= p[1]) < 0) ?? possibili.at(-1)!;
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
								`${x.testo}:${x.stato}/${x.chi}${x.inVolo ? '/inVolo' : ''}${x.dopoFerma ? '/dopoFerma' : ''}`
						)
						.join(' ') || '—'
				}; campo: ${v.campo?.campo.valore.replace(/\n\n/g, ' | ') || bozzaItems().join(' | ') || '—'}; turni: ${proc().turniNuovi.join(' ')}`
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
				if (latenze.length) {
					latenze.shift()!();
					fatto = true;
				} else if (v.claude) {
					if (v.claude.leggiStdin()) fatto = true;
					else if (v.claude.dici()) fatto = true;
					else if (!muore && v.claude.vivo && v.claude.turnoInCorso) {
						v.claude.passo();
						v.claude.fine();
						fatto = true;
					}
				} else if (v.codex!.rispondiSteer()) fatto = true;
				else if (v.codex!.dici()) fatto = true;
				else if (!muore && v.codex!.turnoInCorso) {
					v.codex!.fine();
					fatto = true;
				}
				await settle();
				controlla(passo);
				if (violazioni.length) break;
				if (racconta && fatto)
					traccia.push(
						`   ~ ${v.turno.streaming ? 'in corso' : 'fermo'}${v.turno.inPassaggio ? ' (passaggio)' : ''}; lista: ${
							v.turno.messaggiInAttesa.map((x) => `${x.testo}:${x.stato}/${x.chi}`).join(' ') || '—'
						}; transito: ${(v.turno.inTransito ?? []).map((x) => `${x.testo}:${x.fase}`).join(' ') || '—'}; latenze: ${latenze.length}; turni: ${proc().turniNuovi.join(' ')}`
					);
				if (!fatto) {
					if (muore && vivo()) {
						proc().muori();
						continue;
					}
					break;
				}
			}
			// il tempo passa: nessuna decisione deve dipendere da lui
			await vi.advanceTimersByTimeAsync(60_000);
			await settle();
			controlla(passo);
			if (!lasciata) {
				const fermi = v.turno.messaggiInAttesa.filter(
					(a) => a.stato !== 'presa' && a.stato !== 'presa-via'
				);
				if (fermi.length)
					viola(
						`a CLI ferma restano in attesa: ${fermi.map((a) => `«${a.testo}» ${a.stato}/${a.chi}`).join(', ')}`
					);
				if (v.turno.inPassaggio) viola('il campo resta «al lavoro» (passaggio) a CLI ferma');
				if (v.turno.streaming) viola('il turno resta in corso a CLI ferma');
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

for (const modo of ['claude-coda', 'claude-chat', 'codex'] as const) {
	test(`prova a proprietà · ${modo}: ogni messaggio finisce in un posto solo, mai perso, mai doppio, nessuno fermo per sempre (${SEMI} semi)`, async () => {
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
	}, 600_000);
}
