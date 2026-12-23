/**
 * Il racconto del lavoro dell'agente (prototipo `.lavoro-vivo` e
 * `.azione`): dalle azioni di un messaggio, i passi detti in prima persona («Scrivo index.html»), con il file, quanto
 * hanno messo e quante righe hanno aggiunto, e che cosa è cambiato alla fine. Solo vista: i blocchi restano quelli che
 * alimentano l'archivio e la ripresa.
 */
import type { UiBlock, UiMessage } from '../chat/types';
import { azioneDi, type UsoStrumento } from '../chat/azione';
import { ritorniDi, ritornoInCorso } from '../file/ripristino.svelte';
import { chiaveGiorno, giorno, quandoGiorno, type QuandoGiorno } from './ore';
import { alle } from './quotaInParole';
import { risultatoInParole } from './risultatoStrumento';
import type { RigaCambioAi } from './cambioAi';
import { getLocale } from '../paraglide/runtime.js';
import { m } from '../paraglide/messages.js';

/**
 * Il segno di un passo, con il nome delle icone dell'interfaccia: la logica dice che cosa è successo, l'interfaccia lo
 * disegna. Sta qui e non si importa dall'interfaccia: la logica non importa niente dell'interfaccia
 * (`tests/logica-senza-interfaccia.test.ts`); ogni nome è anche un nome dell'icona, e il typecheck lo controlla dove
 * l'icona si disegna.
 */
export type SegnoPasso =
	| 'book'
	| 'clock'
	| 'eye'
	| 'file'
	| 'file-code'
	| 'file-css'
	| 'file-html'
	| 'folder-open'
	| 'globe'
	| 'lightning'
	| 'list-checks'
	| 'mouse-pointer'
	| 'paperclip'
	| 'pencil'
	| 'puzzle'
	| 'search';

export interface Passo {
	id: string;
	cosa: string;
	/** Il file, il comando o l'indirizzo, in voce dati. */
	file: string;
	icona: SegnoPasso;
	/** La tinta del tipo di file (§4). */
	tinta?: string | undefined;
	/** Le righe aggiunte, quando le si conosce. */
	piu?: number | undefined;
	meno?: number | undefined;
	/** Quanto ci ha messo, in ms, quando si conosce (inizio e risultato con l'ora). */
	durata?: number | undefined;
	/** Quando è cominciata, con l'orologio del dispositivo (l'app la segna quando l'azione arriva), per i dettagli (#381). */
	inizio?: number | undefined;
	errore: boolean;
	/** Il percorso del file toccato (scritto o modificato), per il Codice. */
	percorso?: string | undefined;
	/** Tutti i file toccati, quando l'azione ne tocca più d'uno (un cambio di Codex). */
	percorsi?: readonly string[] | undefined;
	/** Il nome dello strumento come l'ha dato la CLI, per chi vuole i dettagli esatti (Attività, #377). */
	strumento?: string | undefined;
	/** I dati esatti dell'azione, per chi li vuole (Attività, #377). */
	ingresso: unknown;
	uscita?: unknown;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
// le righe di un testo: l'a capo finale non è una riga in più
const righe = (t: string) => (t ? t.replace(/\n$/, '').split('\n').length : 0);
const accorcia = (s: string, max = 56) => {
	const t = s.replace(/\s+/g, ' ').trim();
	return t.length > max ? t.slice(0, max - 1) + '…' : t;
};

const TINTE: Record<string, string> = {
	html: '--tinta-albicocca',
	htm: '--tinta-albicocca',
	svelte: '--tinta-albicocca',
	vue: '--tinta-albicocca',
	css: '--tinta-cielo',
	scss: '--tinta-cielo',
	js: '--tinta-lilla',
	mjs: '--tinta-lilla',
	ts: '--tinta-lilla',
	tsx: '--tinta-lilla',
	jsx: '--tinta-lilla',
	py: '--tinta-lilla',
	rs: '--tinta-lilla',
	json: '--tinta-menta',
	md: '--tinta-menta'
};
export function tintaFile(nome: string): string | undefined {
	return TINTE[nome.split('.').pop()?.toLowerCase() ?? ''];
}
export function iconaFile(nome: string): SegnoPasso {
	const e = nome.split('.').pop()?.toLowerCase() ?? '';
	if (['html', 'htm', 'svelte', 'vue'].includes(e)) return 'file-html';
	if (['css', 'scss'].includes(e)) return 'file-css';
	if (['js', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'rs', 'go', 'java', 'c', 'cpp'].includes(e))
		return 'file-code';
	return 'file';
}

/** Il primo testo non vuoto fra più campi possibili (ogni CLI chiama a modo suo il contenuto e le sostituzioni). */
const primo = (inp: Record<string, unknown>, ...campi: string[]) =>
	campi.map((c) => str(inp[c])).find((t) => t !== '') ?? '';

/**
 * Un'azione detta come la direbbe chi la fa, dall'azione nel linguaggio comune (#374): la stessa frase con ogni AI. Uno
 * strumento che la tabella della ricetta non conosce resta col suo nome. Le righe aggiunte e tolte si contano dai dati
 * della CLI, dove ci sono.
 */
function descrivi(uso: UsoStrumento, dettagli: boolean): Omit<Passo, 'id' | 'errore' | 'ingresso'> {
	const inp = (uso.input ?? {}) as Record<string, unknown>;
	const a = azioneDi(uso);
	const percorsi = a?.paths ?? [];
	const percorso = percorsi[0] ?? '';
	const file = base(percorso) + (percorsi.length > 1 ? ` +${percorsi.length - 1}` : '');
	const suFile = {
		file,
		icona: iconaFile(base(percorso)),
		tinta: tintaFile(base(percorso)),
		percorso: percorso || undefined,
		percorsi: percorsi.length > 1 ? percorsi : undefined
	};
	switch (a?.kind) {
		case 'write-file':
			return {
				cosa: m.chat_lavoro_scrivo(),
				...suFile,
				piu: righe(primo(inp, 'content', 'Content')) || undefined
			};
		case 'edit-file': {
			const modifiche = Array.isArray(inp.edits) ? (inp.edits as Record<string, unknown>[]) : [inp];
			const piu = modifiche.reduce(
				(n, m) => n + righe(primo(m, 'new_string', 'newString', 'Replacement')),
				0
			);
			const meno = modifiche.reduce(
				(n, m) => n + righe(primo(m, 'old_string', 'oldString', 'Target')),
				0
			);
			return {
				cosa: m.chat_lavoro_modifico(),
				...suFile,
				piu: piu || undefined,
				meno: meno || undefined
			};
		}
		case 'read-file':
			return { cosa: m.chat_lavoro_leggo(), file, icona: 'book' };
		case 'list-dir':
			return {
				cosa: m.chat_lavoro_guardo_la_cartella(),
				file: base(percorso),
				icona: 'folder-open'
			};
		case 'run-command': {
			const comando = str(a.command);
			return {
				cosa: m.chat_lavoro_eseguo_un_comando(),
				file: dettagli
					? accorcia(comando)
					: str(inp.description)
						? accorcia(str(inp.description))
						: '',
				icona: 'lightning'
			};
		}
		case 'find-files':
			return {
				cosa: m.chat_lavoro_esploro_i_file(),
				file: accorcia(str(a.pattern)),
				icona: 'folder-open'
			};
		case 'search-text':
			return {
				cosa: m.chat_lavoro_cerco_nel_codice(),
				file: accorcia(str(a.pattern)),
				icona: 'search'
			};
		case 'web-fetch':
			return { cosa: m.chat_lavoro_leggo_una_pagina(), file: accorcia(str(a.url)), icona: 'globe' };
		case 'web-search':
			return { cosa: m.chat_lavoro_cerco_sul_web(), file: accorcia(str(a.query)), icona: 'globe' };
		case 'plan':
			return { cosa: m.chat_lavoro_preparo_il_piano(), file: '', icona: 'list-checks' };
		case 'delegate':
			return {
				cosa: m.chat_lavoro_affido_un_pezzo(),
				file: accorcia(str(a.description)),
				icona: 'puzzle'
			};
		case 'ask':
			return {
				cosa: m.chat_lavoro_ti_chiedo_una_cosa(),
				file: accorcia(a.questions?.[0] ?? ''),
				icona: 'puzzle'
			};
		case 'preview': {
			const anteprima = ANTEPRIMA[a.tool ?? ''] ?? ANTEPRIMA.browser_snapshot!;
			// il sito aperto nel browser della persona (RSNNC/reasonance#3) dice quale, come una pagina letta
			return { cosa: anteprima.cosa(), icona: anteprima.icona, file: accorcia(str(a.url)) };
		}
		default:
			return {
				cosa: m.chat_lavoro_uso_strumento({ nome: uso.toolName }),
				file: '',
				icona: 'puzzle'
			};
	}
}

/** Gli strumenti dell'anteprima: l'AI usa la pagina che la persona ha davanti. La frase si dice quando serve, nella lingua di allora. */
const ANTEPRIMA: Record<string, { cosa: () => string; icona: SegnoPasso }> = {
	browser_snapshot: { cosa: m.chat_lavoro_guardo_anteprima, icona: 'eye' },
	browser_see: { cosa: m.chat_lavoro_guardo_anteprima, icona: 'eye' },
	browser_click: { cosa: m.chat_lavoro_clicco_anteprima, icona: 'mouse-pointer' },
	browser_type: { cosa: m.chat_lavoro_scrivo_anteprima, icona: 'pencil' },
	browser_read: { cosa: m.chat_lavoro_leggo_anteprima, icona: 'book' },
	browser_wait: { cosa: m.chat_lavoro_aspetto_anteprima, icona: 'clock' },
	browser_upload: { cosa: m.chat_lavoro_carico_file_anteprima, icona: 'paperclip' },
	open_in_system_browser: { cosa: m.chat_lavoro_apro_nel_browser, icona: 'globe' }
};

/** I passi di un messaggio: ogni azione con il suo risultato (subito dopo, o con lo stesso id). */
export function passi(blocchi: readonly UiBlock[], dettagli = false): Passo[] {
	const out: Passo[] = [];
	for (let i = 0; i < blocchi.length; i++) {
		const b = blocchi[i]!;
		if (b.kind === 'tool_use') {
			// il risultato con lo stesso id d'uso; nelle chat vecchie, quello subito dopo
			const risultato = (
				b.toolUseId
					? blocchi.find((r) => r.kind === 'tool_result' && r.toolUseId === b.toolUseId)
					: blocchi.find((r, k) => k === i + 1 && r.kind === 'tool_result')
			) as Extract<UiBlock, { kind: 'tool_result' }> | undefined;
			const inizio = (b as { at?: number }).at;
			const fine = (risultato as { at?: number } | undefined)?.at;
			out.push({
				id: b.id,
				...descrivi(b, dettagli),
				strumento: b.toolName,
				errore: risultato?.isError ?? false,
				durata: inizio && fine ? fine - inizio : undefined,
				inizio,
				ingresso: b.input,
				uscita: risultato ? risultatoInParole(risultato.output) : undefined
			});
		} else if (b.kind === 'diff') {
			const file = base(b.path);
			const linee = b.patch.split('\n');
			out.push({
				id: b.id,
				cosa: m.chat_lavoro_modifico(),
				file,
				icona: iconaFile(file),
				tinta: tintaFile(file),
				piu: linee.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length || undefined,
				meno: linee.filter((l) => l.startsWith('-') && !l.startsWith('---')).length || undefined,
				errore: false,
				percorso: b.path,
				ingresso: b.patch
			});
		}
	}
	return out;
}

/** Una voce dell'Attività (#377): un passo, o il ragionamento che l'AI ha mandato in quel momento. */
export type Voce =
	{ tipo: 'passo'; id: string; passo: Passo } | { tipo: 'ragionamento'; id: string; testo: string };

/**
 * Le voci di un messaggio per l'Attività, nell'ordine in cui sono arrivate: il ragionamento dove l'AI l'ha mandato, prima
 * delle azioni che ne vengono, e i passi con i dati esatti (il comando, non la sua descrizione). In chat il ragionamento
 * non c'è più: chi lo vuole apre l'Attività (#377). Un ragionamento vuoto (cifrato, #146) non si mostra.
 */
export function vociAttivita(blocchi: readonly UiBlock[]): Voce[] {
	const perId = new Map(passi(blocchi, true).map((p) => [p.id, p]));
	const out: Voce[] = [];
	for (const b of blocchi) {
		if (b.kind === 'thinking') {
			const testo = [...b.sentences, b.draft].join('').trim();
			if (testo) out.push({ tipo: 'ragionamento', id: b.id, testo });
			continue;
		}
		const p = perId.get(b.id);
		if (p) out.push({ tipo: 'passo', id: b.id, passo: p });
	}
	return out;
}

/**
 * Una voce della storia della chat (#381): un turno (la domanda, le azioni, la fine), un ritorno a prima di una risposta,
 * o l'annullamento di un ritorno. Le ore (`at`) sono del dispositivo della persona (vedi `ore.ts`).
 */
export type VoceStoria =
	| {
			tipo: 'turno';
			/** La domanda, o la risposta se la domanda non c'è. */
			id: string;
			/** La risposta, quando c'è. */
			msgId?: string | undefined;
			domanda: string;
			at?: number | undefined;
			voci: Voce[];
			/** La risposta è finita (c'è e ha la sua durata, o non lavora più). */
			finita: boolean;
			durata?: number | undefined;
			errore: boolean;
			/** I file cambiati dalla risposta, contati dal punto di ripristino (anche quelli di un comando). */
			cambiati: number;
			/** Il modello che ha risposto davvero, come lo dice la CLI. */
			modello?: string | undefined;
			/** Quanto è costata la risposta in dollari, con la chiave diretta, se il fornitore lo dice (#354). */
			costo?: number | undefined;
			/** Si può tornare a prima della risposta (ha cambiato dei file, e i file non sono già tornati). */
			puoTornare: boolean;
	  }
	| {
			tipo: 'ritorno';
			id: string;
			msgId: string;
			/** Quale ritorno della risposta. */
			k: number;
			at: number;
			domanda: string;
			esito?: string | undefined;
			/** C'è il punto per annullarlo, e non è già annullato. */
			annullabile: boolean;
	  }
	| {
			tipo: 'annullato';
			id: string;
			msgId: string;
			k: number;
			at: number;
			tornatoAt: number;
			domanda: string;
	  }
	| {
			/** Da qui risponde un altro modello, un'altra AI o un altro account (#345): una voce nel grigio della riga della chat. */
			tipo: 'cambio';
			id: string;
			msgId: string;
			at: number;
			cambio: CambioInStoria;
	  };

/**
 * Il cambio di chi risponde, come lo dice la storia (#345): la frase, e se è un'altra AI (o un altro account) che cosa ha ricevuto, con l'AI da
 * mettere in evidenza. Lo scrive la conversazione, che sa i nomi (`ui.cambio`); qui si legge soltanto.
 */
export interface CambioInStoria {
	/** La frase in parole semplici: «Da qui risponde Codex · GPT-5.5», «Da qui risponde» (e poi il modello, in evidenza). */
	frase: string;
	/** Il nome in evidenza: «Sonnet» dopo «Da qui risponde»; per un'altra AI la frase lo contiene già (`ai`). */
	chi: string;
	/** Per un'altra AI o un altro account: la riga com'è nella chat, per metterne in evidenza l'AI. Assente per un altro modello. */
	ai?: RigaCambioAi;
	/** Per un'altra AI o un altro account: che cosa ha ricevuto («Riceve le parti principali della chat…»). Assente per un altro modello. */
	ricevuto?: string;
	/** L'ora del cambio, se la chat la ricorda; se no quella della domanda. */
	at?: number | undefined;
}

/** Un giorno della storia: la testata («Oggi») e le sue voci. Le chat vecchie senza ore stanno in un giorno senza nome. */
export interface GiornoStoria {
	chiave: string;
	/** La testata da mostrare («Oggi»), nella lingua attiva: per confrontare c'è `quando`. */
	giorno: string;
	/** Se è oggi o ieri, come valore stabile; `altro` anche senza ora. */
	quando: QuandoGiorno;
	voci: VoceStoria[];
}

const testoDi = (m: UiMessage) =>
	m.blocks
		.filter((b) => b.kind === 'text')
		.map((b) => b.sentences.join(''))
		.join(' ')
		.trim();

/**
 * La storia della chat (#381): i turni nell'ordine in cui sono avvenuti, i ritorni e gli annullamenti all'ora in cui sono
 * successi (un ritorno fatto dopo altri turni sta dopo di loro), divisi per giorno. `lavora`: la risposta in corso non è
 * finita, e da lì non si torna.
 */
export function storia(
	messaggi: readonly UiMessage[],
	opz: {
		lavora?: boolean;
		adesso?: number;
		/** Il cambio che comincia con la domanda `i`, detto come lo dice la riga della chat (#345); senza, la storia non ne parla. */
		cambio?: ((i: number) => CambioInStoria | null) | null | undefined;
	} = {}
): GiornoStoria[] {
	const adesso = opz.adesso ?? Date.now();
	const turni: Extract<VoceStoria, { tipo: 'turno' }>[] = [];
	const eventi: Exclude<VoceStoria, { tipo: 'turno' }>[] = [];
	let aperto: (typeof turni)[number] | undefined;
	messaggi.forEach((m, i) => {
		if (m.role === 'user') {
			const c = opz.cambio?.(i);
			if (c)
				eventi.push({
					tipo: 'cambio',
					id: `${m.id}-cambio`,
					msgId: m.id,
					at: c.at ?? m.at ?? 0,
					cambio: c
				});
			aperto = {
				tipo: 'turno',
				id: m.id,
				domanda: testoDi(m),
				at: m.at,
				voci: [],
				finita: false,
				errore: false,
				cambiati: 0,
				puoTornare: false
			};
			turni.push(aperto);
			return;
		}
		const t =
			aperto ??
			turni[
				turni.push({
					tipo: 'turno',
					id: m.id,
					domanda: '',
					at: m.at,
					voci: [],
					finita: false,
					errore: false,
					cambiati: 0,
					puoTornare: false
				}) - 1
			]!;
		aperto = undefined;
		const inCorso = !!opz.lavora && i === messaggi.length - 1;
		t.msgId = m.id;
		t.voci = vociAttivita(m.blocks);
		t.finita = !inCorso;
		t.durata = m.durata;
		t.errore = m.blocks.some((b) => b.kind === 'error');
		t.cambiati = m.ripristino?.cambiati ?? 0;
		t.modello = m.modello;
		t.costo = m.costo;
		t.puoTornare = !inCorso && t.cambiati > 0 && !ritornoInCorso(m.ripristino);
		ritorniDi(m.ripristino).forEach((r, k) => {
			eventi.push({
				tipo: 'ritorno',
				id: `${m.id}-ritorno-${k}`,
				msgId: m.id,
				k,
				at: r.at,
				domanda: t.domanda,
				esito: r.esito,
				annullabile: !!r.annulla && !r.annullato
			});
			if (r.annullato)
				eventi.push({
					tipo: 'annullato',
					id: `${m.id}-annullato-${k}`,
					msgId: m.id,
					k,
					at: r.annullato,
					tornatoAt: r.at,
					domanda: t.domanda
				});
		});
	});
	// ogni voce al suo posto nel tempo: un turno senza ora (chat vecchie) resta dopo quello prima di lui
	let prima = -Infinity;
	const inFila = [
		...turni.map((t) => {
			prima = t.at ?? prima;
			return { quando: prima, voce: t as VoceStoria };
		}),
		...eventi.map((e) => ({ quando: e.at, voce: e as VoceStoria }))
	].sort((a, b) => a.quando - b.quando);
	const giorni: GiornoStoria[] = [];
	for (const { voce } of inFila) {
		const at = voce.at;
		const chiave = at ? chiaveGiorno(at) : '';
		const ultimo = giorni.at(-1);
		if (ultimo && (ultimo.chiave === chiave || !at)) ultimo.voci.push(voce);
		else
			giorni.push({
				chiave,
				giorno: at ? giorno(at, adesso) : '',
				quando: at ? quandoGiorno(at, adesso) : 'altro',
				voci: [voce]
			});
	}
	return giorni;
}

/** I file toccati (scritti o modificati), una volta sola ciascuno, con le righe sommate. */
export function fileToccati(
	lista: readonly Passo[]
): { percorso: string; nome: string; piu: number }[] {
	const per = new Map<string, { percorso: string; nome: string; piu: number }>();
	for (const p of lista) {
		if (!p.percorso || p.errore) continue;
		const tutti = p.percorsi ?? [p.percorso];
		tutti.forEach((percorso, i) => {
			const f = per.get(percorso);
			// le righe le conosce l'azione intera: si danno al primo file
			const piu = i === 0 ? (p.piu ?? 0) : 0;
			if (f) f.piu += piu;
			else per.set(percorso, { percorso, nome: base(percorso), piu });
		});
	}
	return [...per.values()];
}

/** «0,8 s», «1 min 12 s». */
/**
 * Quanto è durato un turno, nelle parole del disegno («in 43 secondi», «in 2 minuti»): l'esito del turno e la storia.
 * Le azioni dentro il dettaglio tengono la misura fine (`secondi`).
 */
export function durataInParole(ms: number): string {
	const s = Math.round(ms / 1000);
	if (s < 1) return m.chat_durata_meno_di_un_secondo();
	if (s < 60) return s === 1 ? m.chat_durata_secondo_uno() : m.chat_durata_secondi_molti({ n: s });
	const min = Math.round(s / 60);
	const minuti = (n: number) =>
		n === 1 ? m.chat_durata_minuto_uno() : m.chat_durata_minuti_molti({ n });
	if (min < 60) return minuti(min);
	const h = Math.floor(min / 60);
	const resto = min % 60;
	const ore = h === 1 ? m.chat_durata_ora_una() : m.chat_durata_ore_molte({ n: h });
	return resto ? m.chat_durata_ore_e_minuti({ ore, minuti: minuti(resto) }) : ore;
}

/** Il separatore dei decimali della lingua attiva («,» in italiano, «.» in inglese). */
const decimale = () =>
	new Intl.NumberFormat(getLocale()).formatToParts(1.1).find((p) => p.type === 'decimal')?.value ??
	'.';

export function secondi(ms: number): string {
	if (ms < 60_000)
		return m.chat_durata_secondi_brevi({ valore: (ms / 1000).toFixed(1).replace('.', decimale()) });
	const min = Math.floor(ms / 60_000);
	return m.chat_durata_minuti_e_secondi({ minuti: min, secondi: Math.round((ms % 60_000) / 1000) });
}

/**
 * Che cosa ha fatto un turno, in una riga («14 azioni, 6 file, 2 min 10 s»): chiude «Che cosa ha fatto» e le azioni di una
 * richiesta nella storia (il disegno la mette in coda alle azioni). Ciò che non c'è non si scrive: niente «0 file».
 */
export function riepilogoAzioni(azioni: number, file: number, durata?: number): string {
	return [
		azioni
			? azioni === 1
				? m.chat_riepilogo_azioni_uno({ n: azioni })
				: m.chat_riepilogo_azioni_molte({ n: azioni })
			: '',
		file
			? file === 1
				? m.chat_riepilogo_file_uno({ n: file })
				: m.chat_riepilogo_file_molti({ n: file })
			: '',
		durata ? secondi(durata) : ''
	]
		.filter(Boolean)
		.join(', ');
}

/**
 * Quanto è costata la chat finora con la chiave diretta (#354): la somma delle risposte di cui il fornitore ha detto il costo.
 * `undefined` se nessuna lo dice (un abbonamento, un fornitore che non lo dice): mai un costo per un abbonamento. Sotto mezzo
 * centesimo il totale c'è lo stesso: la frase è un'altra (`costo_chat_chiave_sotto_centesimo`, «meno di 0,01 $»), e non dice «circa
 * 0,00 $».
 */
export function costoTotale(messaggi: readonly UiMessage[]): number | undefined {
	const costi = messaggi.flatMap((x) => (x.costo !== undefined ? [x.costo] : []));
	return costi.length ? costi.reduce((a, b) => a + b, 0) : undefined;
}

/** Il momento «2:10» di una durata in millisecondi: la colonna dell'ora delle azioni, dove la riga di chiusura mette il totale. */
export function minutiESecondi(ms: number): string {
	const s = Math.max(0, Math.round(ms / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Che specie di errore è, riconosciuta con certezza dalle parole della CLI o del fornitore (le stesse due cose la dicono
 *  nella scheda dell'errore, `spiegaErrore`, e fuori dalla finestra, nelle notifiche del sistema, #355). */
export type SpecieDiErrore =
	'sovraccarico' | 'limite' | 'accesso' | 'programma-mancante' | 'connessione' | 'altro';

export function classificaErrore(grezzo: string): SpecieDiErrore {
	const e = grezzo.toLowerCase();
	// i codici HTTP solo come numeri a sé: dentro l'ora del limite («usage limit reached|1797552900») un «529» o un «401»
	// non sono un codice (il limite si leggeva «sovraccarico» a seconda dell'ora, CI della 2.2.0, 17/12/2026)
	if (/usage limit/.test(e)) return 'limite';
	if (/overloaded|\b529\b|capacity/.test(e)) return 'sovraccarico';
	if (/rate.?limit|\b429\b|too many requests/.test(e)) return 'limite';
	if (/\b401\b|unauthori[sz]ed|invalid.*(key|token)|authentication|not logged|login/.test(e))
		return 'accesso';
	if (/not found|enoent|no such file|command not found/.test(e)) return 'programma-mancante';
	if (/network|econn|timed? ?out|fetch failed|connection/.test(e)) return 'connessione';
	return 'altro';
}

/**
 * Quando il limite torna disponibile, nelle parole della misura («alle 9», «alle 5:58», «all’una», «a mezzanotte»: un formato solo
 * per il menu, l'avviso e questa frase, #354 decisione 2), quando la CLI lo dà: Claude scrive «Claude AI usage limit reached|1764320400»
 * (i secondi dal 1970). Se non c'è, si prende il rinnovo della finestra finita che la misura conosce (`rinnovoDellaMisura`, in ms).
 * Se manca anche quello, o non si capisce, niente: la frase non inventa un'ora. Un'ora sola dice il vero solo se è ancora da venire
 * oggi: se è già passata, o il limite finisce un altro giorno (un limite settimanale, uno che scade domani), «alle 19:26» inganna,
 * e la frase non la scrive (revisione estetica, secondo sguardo, b N3).
 */
export function oraDelLimite(
	grezzo: string,
	adesso: number = Date.now(),
	rinnovoDellaMisura?: number
): string | null {
	const t = /usage limit reached\|(\d{9,13})\b/i.exec(grezzo)?.[1];
	const ms = t ? (Number(t) < 1e11 ? Number(t) * 1000 : Number(t)) : rinnovoDellaMisura;
	if (
		ms === undefined ||
		!Number.isFinite(ms) ||
		ms <= adesso ||
		quandoGiorno(ms, adesso) !== 'oggi'
	)
		return null;
	return alle(ms);
}

/**
 * Un errore detto in parole (§7, «Quando qualcosa va storto»): che cosa è successo e che cosa fare. L'errore vero resta
 * a richiesta. Solo i casi che si riconoscono con certezza; gli altri si dicono in generale.
 */
export function spiegaErrore(
	grezzo: string,
	nome: string,
	account?: string,
	adesso: number = Date.now(),
	rinnovoDellaMisura?: number
): string {
	switch (classificaErrore(grezzo)) {
		case 'sovraccarico':
			return m.chat_errore_sovraccarico({ nome });
		case 'limite': {
			// con più account l'errore dice quale (C29): il limite è dell'account, e un altro può continuare; l'ora in cui
			// torna disponibile, solo se la CLI la dà (I2: «Torna disponibile alle 09:00.»)
			const quando = oraDelLimite(grezzo, adesso, rinnovoDellaMisura);
			if (account)
				return quando
					? m.chat_errore_limite_account_ora({ account, nome, alle: quando })
					: m.chat_errore_limite_account({ account, nome });
			return quando
				? m.chat_errore_limite_ora({ nome, alle: quando })
				: m.chat_errore_limite({ nome });
		}
		case 'accesso':
			return m.chat_errore_accesso({ nome });
		case 'programma-mancante':
			return m.chat_errore_programma_mancante({ nome });
		case 'connessione':
			return m.chat_errore_connessione({ nome });
		default:
			return m.chat_errore_fermato({ nome });
	}
}
