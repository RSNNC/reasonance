/**
 * La linea del lavoro (design system «La linea del lavoro», luogo 12): dai messaggi di una chat, un punto per ogni
 * richiesta, con il suo esito, il segno del cambio di modello, i ritorni a prima della risposta e il giorno. Solo dati:
 * non chiama niente, non scrive niente, non sa come la linea si disegna. L'interfaccia la compone con i nomi dei modelli
 * e le frasi del disegno.
 *
 * I dati vengono tutti dai messaggi che la chat salva già: l'ora della domanda (`at`, l'ora del dispositivo), la scelta
 * del modello su ogni domanda (`scelta`, #350), gli errori della risposta (fra cui l'accesso perso, #200), il punto di
 * ripristino e i ritorni (`ripristino`, #353 e #381). Il punto si ricorda su ogni risposta che lo ha (#387, per guardare
 * com'era): un punto senza file cambiati c'è sulla linea, si guarda, ma non offre «Torna qui».
 *
 * Un turno fermato con «Ferma» la risposta lo ricorda (`fermata`, dal passo 2 del porting): il punto è «fermato». Le
 * chat salvate prima non lo sanno, e lì il punto resta «fatto». Una risposta che ha cambiato dei file senza il suo punto
 * di ripristino (non riuscito: la cartella troppo grande, il disco) è un punto «senza punto»: da lì non si torna.
 */
import { fileToccati, passi } from './lavoro';
import { chiede } from './domanda';
import { ACCESSO_PERSO } from '../transport/accesso-perso';
import { ritorniDi, ritornoInCorso } from '../file/ripristino.svelte';
import { chiaveGiorno, giorno, quandoGiorno, type QuandoGiorno } from './ore';
import type { UiMessage } from './types';
import { m } from '../paraglide/messages.js';
import { getLocale } from '../paraglide/runtime.js';

/**
 * Com'è finita una richiesta:
 * - `in-corso`: l'AI sta lavorando (solo l'ultima richiesta, e solo se la chat lo dice);
 * - `fatto`: c'è una risposta senza errori;
 * - `aspetta`: l'AI ha fatto una domanda e aspetta la risposta (#356): solo l'ultima richiesta, finché la persona non
 *   risponde; poi quel punto è `fatto`;
 * - `fermato`: la persona ha premuto «Ferma» (dal passo 2 del porting; le chat di prima dicono `fatto`);
 * - `errore`: la risposta si è fermata con un errore;
 * - `accesso-perso`: la CLI ha perso l'accesso (si offre «Collega»);
 * - `senza-risposta`: nessuna risposta (il turno non è partito, o l'app si è chiusa prima).
 */
export type EsitoPunto =
	'in-corso' | 'aspetta' | 'fatto' | 'fermato' | 'errore' | 'accesso-perso' | 'senza-risposta';

/** Un ritorno a prima della risposta, com'è adesso. */
export interface RitornoPunto {
	/** Quando si è tornati (ora del dispositivo). */
	at: number;
	/** Quando lo si è annullato, se lo si è annullato. */
	annullato?: number;
	/** Si può ancora annullare: c'è il punto di com'era subito prima, e non è già stato annullato. */
	annullabile: boolean;
	/** Che cosa è cambiato, a parole, se lo si sa. */
	esito?: string;
}

/** Il cambio di modello che comincia con questa richiesta (la riga «Da qui risponde …», #350). */
export interface CambioDiModello {
	/** La scelta della richiesta prima (`sub:sonnet`). */
	da: string;
	/** La scelta di questa richiesta. */
	a: string;
}

export interface PuntoLinea {
	/** L'id della richiesta (il messaggio della persona). */
	id: string;
	/** L'id della risposta, se c'è. */
	risposta?: string;
	/** Il punto di ripristino di prima di questa richiesta (l'archivio dei punti): da qui si guarda com'era (#387). */
	punto?: string;
	/** La posizione della richiesta fra i messaggi. */
	indice: number;
	/** L'ora della richiesta (ms, ora del dispositivo); assente nelle chat di prima della v0.0.4. */
	at?: number;
	/** Il giorno della richiesta («2026-11-27»), per raggruppare; assente senza l'ora. */
	giorno?: string;
	esito: EsitoPunto;
	/** L'AI lavora e aspetta una chiave (#398): resta `in-corso`, e il punto aspetta come per la domanda dell'agente, con le sue parole («aspetta una chiave»). */
	aspettaChiave?: true;
	/** La scelta del modello con cui è partita la richiesta. */
	scelta?: string;
	/** Il modello che ha risposto davvero, come lo dice la CLI. */
	modello?: string;
	/** Quanto è durato il turno (ms), se lo si sa. */
	durata?: number;
	/** Il cambio di modello che comincia qui. */
	cambio?: CambioDiModello;
	/** Quanti file ha cambiato la risposta (0 se nessuno, o se non lo si sa). */
	cambiati: number;
	/** Si può tornare a prima di questa risposta: ha cambiato dei file, ha il suo punto, e non ci si è già tornati. */
	tornaQui: boolean;
	/** La risposta ha cambiato dei file ma il punto di ripristino non c'è: da qui non si torna. */
	senzaPunto: boolean;
	/** Perché il punto non c'è, se era la cartella troppo grande (come lo dice il lato Rust: «la cartella ha più di 100.000 file»). */
	perche?: string;
	/** I file che la risposta dice di aver toccato (i percorsi come li scrive l'AI), per dire che cosa ha fatto da qui. */
	file: string[];
	/** Quando è finito il turno (ms, ora del dispositivo), se lo si sa: l'ora della richiesta più la durata. */
	fine?: number;
	/** Ci si è tornati, e il ritorno vale ancora (non è stato annullato). */
	tornato: boolean;
	/** I ritorni a prima di questa risposta, in ordine. */
	ritorni: RitornoPunto[];
}

export interface GiornoLinea {
	/** «2026-11-27»; vuota per le richieste senza ora che stanno in testa alla chat. */
	chiave: string;
	/** «Oggi», «Ieri», «Giovedì 5 novembre»; vuoto senza l'ora. È da mostrare: per confrontare c'è `quando`. */
	titolo: string;
	/** Se è oggi o ieri, come valore stabile; `altro` anche per il gruppo senza ora. */
	quando: QuandoGiorno;
	punti: PuntoLinea[];
}

/**
 * Il cambio di modello che comincia con il messaggio `i`: la sua scelta è diversa da quella dell'ultima domanda prima che
 * ne aveva una. Le domande senza scelta (le chat di prima della #350) non cambiano niente.
 */
export function cambioDiModello(
	messaggi: readonly UiMessage[],
	i: number
): CambioDiModello | undefined {
	const a = messaggi[i]?.scelta;
	if (!a) return undefined;
	const da = messaggi.slice(0, i).findLast((m) => m.role === 'user' && m.scelta)?.scelta;
	if (!da || da === a) return undefined;
	return { da, a };
}

function esitoDi(risposta: UiMessage | undefined, inCorso: boolean, ultima: boolean): EsitoPunto {
	if (inCorso) return 'in-corso';
	if (!risposta) return 'senza-risposta';
	const errori = risposta.blocks.filter((b) => b.kind === 'error');
	if (errori.some((b) => b.code === ACCESSO_PERSO)) return 'accesso-perso';
	if (errori.length) return 'errore';
	if (risposta.fermata) return 'fermato';
	// la domanda aspetta finché è l'ultima cosa della chat: appena la persona risponde, quel punto è «fatto»
	return ultima && chiede(risposta) ? 'aspetta' : 'fatto';
}

/**
 * I punti della linea, uno per ogni richiesta, in ordine. `inCorso`: l'AI sta lavorando all'ultima richiesta (la chat
 * lo sa, i messaggi no).
 */
export function linea(
	messaggi: readonly UiMessage[],
	opzioni: { inCorso?: boolean; puntoInCorso?: string | undefined } = {}
): PuntoLinea[] {
	const punti: PuntoLinea[] = [];
	const ultimaDomanda = messaggi.findLastIndex((m) => m.role === 'user');
	messaggi.forEach((m, i) => {
		if (m.role !== 'user') return;
		// la risposta è il primo messaggio dell'agente prima della domanda dopo
		let risposta: UiMessage | undefined;
		for (let j = i + 1; j < messaggi.length && messaggi[j]!.role !== 'user'; j++) {
			if (messaggi[j]!.role === 'assistant') {
				risposta = messaggi[j];
				break;
			}
		}
		const r = risposta?.ripristino;
		const cambiati = r?.cambiati ?? 0;
		const inCorso = ritornoInCorso(r);
		const cambio = cambioDiModello(messaggi, i);
		const file = risposta ? fileToccati(passi(risposta.blocks)).map((f) => f.percorso) : [];
		const esito = esitoDi(risposta, !!opzioni.inCorso && i === ultimaDomanda, i === ultimaDomanda);
		const punto: PuntoLinea = {
			id: m.id,
			indice: i,
			esito,
			cambiati,
			tornaQui: !!r?.punto && cambiati > 0 && !inCorso,
			senzaPunto: esito !== 'in-corso' && !r?.punto && (cambiati > 0 || file.length > 0),
			file,
			tornato: !!inCorso,
			ritorni: ritorniDi(r).map((x) => ({
				at: x.at,
				annullabile: !!x.annulla && !x.annullato,
				...(x.annullato ? { annullato: x.annullato } : {}),
				...(x.esito ? { esito: x.esito } : {})
			}))
		};
		if (risposta) punto.risposta = risposta.id;
		if (
			esito === 'in-corso' &&
			risposta?.blocks.some((b) => b.kind === 'chiave' && b.stato === 'aperta')
		)
			punto.aspettaChiave = true;
		if (risposta?.senzaPunto) punto.perche = risposta.senzaPunto;
		// il punto della risposta, o (mentre l'AI lavora) quello preso prima del turno, che la risposta ricorda solo a fine turno
		const prima = r?.punto ?? (esito === 'in-corso' ? opzioni.puntoInCorso : undefined);
		if (prima) punto.punto = prima;
		if (m.at !== undefined) {
			punto.at = m.at;
			punto.giorno = chiaveGiorno(m.at);
		}
		if (m.scelta) punto.scelta = m.scelta;
		if (risposta?.modello) punto.modello = risposta.modello;
		if (risposta?.durata !== undefined) punto.durata = risposta.durata;
		if (m.at !== undefined && risposta?.durata !== undefined) punto.fine = m.at + risposta.durata;
		if (cambio) punto.cambio = cambio;
		punti.push(punto);
	});
	return punti;
}

/**
 * I punti divisi per giorno, nell'ordine della chat («ieri · oggi»). Una richiesta senza ora (le chat vecchissime) sta
 * nel giorno della richiesta prima; in testa alla chat, in un gruppo senza titolo.
 */
export function giorniDellaLinea(
	punti: readonly PuntoLinea[],
	adesso: number = Date.now()
): GiornoLinea[] {
	const giorni: GiornoLinea[] = [];
	for (const p of punti) {
		const ultimo = giorni.at(-1);
		if (p.giorno === undefined || p.at === undefined) {
			if (ultimo) ultimo.punti.push(p);
			else giorni.push({ chiave: '', titolo: '', quando: 'altro', punti: [p] });
			continue;
		}
		if (ultimo && ultimo.chiave === p.giorno) {
			ultimo.punti.push(p);
			continue;
		}
		giorni.push({
			chiave: p.giorno,
			titolo: giorno(p.at, adesso),
			quando: quandoGiorno(p.at, adesso),
			punti: [p]
		});
	}
	return giorni;
}

/** Dove stanno le cose sulla linea, in frazioni della sua larghezza (0 a sinistra, 1 a destra). */
export interface Disposizione {
	/** Il bordo sinistro di ogni punto, nell'ordine dei punti. */
	pos: number[];
	/** Dove finisce il tratto del tempo in cui l'AI ha lavorato, per ogni punto. */
	fine: number[];
	/** La testina: adesso. */
	testina: number;
	/** I salti fra un giorno e l'altro («ieri · oggi»). */
	salti: { pos: number; da: string; a: string; daQuando: QuandoGiorno; aQuando: QuandoGiorno }[];
	/** Il posto di un momento qualunque (un ritorno, il suo annullamento). */
	quando: (t: number) => number;
	/** Il pezzo di linea di ogni giorno: dove sta (frazioni) e quali istanti copre (ms). Vuoto se le ore non ci sono. */
	pezzi: { da: number; a: number; t0: number; t1: number }[];
}

/**
 * La disposizione dei punti sull'asse del tempo (componenti/linea.css): il tempo della chat da sinistra a destra, la
 * testina adesso. Fra un giorno e l'altro la linea salta la notte: i giorni passati prendono insieme il 30% della linea,
 * oggi il resto (il percorso, «ieri · oggi»). I punti non si toccano mai: se sono più vicini di `passo` (in frazione della
 * larghezza) si spostano (correzione I6); se non ci stanno, stanno in fila con lo stesso passo. Senza le ore (le chat
 * vecchissime) i punti stanno in fila con lo stesso passo.
 */
export function disposizione(
	punti: readonly PuntoLinea[],
	{
		adesso = Date.now(),
		passo = 0.05,
		massimo: massimoDato
	}: { adesso?: number; passo?: number; massimo?: number } = {}
): Disposizione {
	const INIZIO = 0.02;
	const TESTINA = 0.97;
	const SALTO = 0.04;
	const n = punti.length;
	const inFila = (): Disposizione => {
		const pos = punti.map((_, i) => INIZIO + ((TESTINA - INIZIO) * (i + 0.25)) / (n + 0.25));
		return {
			pos,
			fine: pos.map((p) => p),
			testina: TESTINA,
			salti: [],
			quando: () => TESTINA,
			pezzi: []
		};
	};
	if (!n || punti.some((p) => p.at === undefined)) return inFila();

	const giorni = giorniDellaLinea(punti, adesso);
	const D = giorni.length;
	const utile = TESTINA - INIZIO - SALTO * (D - 1);
	const quota = (g: number) =>
		D === 1 ? utile : g < D - 1 ? (utile * 0.3) / (D - 1) : utile * 0.7;
	// ogni giorno: il suo pezzo di linea e il suo tempo, dal primo punto all'ultima fine (oggi fino ad adesso)
	const pezzi: { da: number; a: number; t0: number; t1: number }[] = [];
	let x = INIZIO;
	giorni.forEach((g, k) => {
		const t0 = g.punti[0]!.at!;
		const ultimo = k === D - 1;
		const t1 = ultimo
			? Math.max(adesso, ...g.punti.map((p) => p.fine ?? p.at!))
			: Math.max(...g.punti.map((p) => p.fine ?? p.at!));
		pezzi.push({ da: x, a: x + quota(k), t0, t1 });
		x += quota(k) + SALTO;
	});
	const nelPezzo = (k: number, t: number) => {
		const p = pezzi[k]!;
		if (p.t1 <= p.t0) return p.da;
		return p.da + ((Math.min(Math.max(t, p.t0), p.t1) - p.t0) / (p.t1 - p.t0)) * (p.a - p.da);
	};
	const quando = (t: number) => {
		for (let k = D - 1; k >= 0; k--) if (t >= pezzi[k]!.t0 || k === 0) return nelPezzo(k, t);
		return INIZIO;
	};
	const giornoDi = new Map<string, number>();
	giorni.forEach((g, k) => g.punti.forEach((p) => giornoDi.set(p.id, k)));
	const pos = punti.map((p) => nelPezzo(giornoDi.get(p.id)!, p.at!));
	// i punti non si toccano: avanti, poi indietro dalla testina
	// l'ultimo punto non va oltre `massimo` (con le figurine: lasciando il posto a quella di adesso)
	const massimo = massimoDato ?? TESTINA - passo * 0.6;
	for (let i = 1; i < n; i++) pos[i] = Math.max(pos[i]!, pos[i - 1]! + passo);
	if (pos[n - 1]! > massimo) {
		pos[n - 1] = massimo;
		for (let i = n - 2; i >= 0; i--) pos[i] = Math.min(pos[i]!, pos[i + 1]! - passo);
	}
	if (pos[0]! < INIZIO) return inFila();
	const fine = punti.map((p, i) => {
		const k = giornoDi.get(p.id)!;
		const t = p.esito === 'in-corso' ? adesso : p.fine;
		return t === undefined
			? pos[i]!
			: Math.max(pos[i]!, Math.min(nelPezzo(k, t), pos[i + 1] ?? TESTINA));
	});
	const salti = pezzi.slice(1).map((p, k) => ({
		pos: p.da - SALTO / 2,
		da: giorni[k]!.titolo,
		a: giorni[k + 1]!.titolo,
		daQuando: giorni[k]!.quando,
		aQuando: giorni[k + 1]!.quando
	}));
	return { pos, fine, testina: TESTINA, salti, quando, pezzi };
}

/** Una tacca dell'asse: dove sta (frazione della linea), a che istante, e se è una delle più alte (ogni cinque). */
export interface Tacca {
	t: number;
	pos: number;
	cinque: boolean;
}

/** I passi possibili fra due tacche, in minuti: la linea sceglie il più piccolo che lascia le tacche distinte. */
const PASSI_TACCHE = [1, 5, 10, 15, 30, 60, 180, 360, 720, 1440];

/**
 * Le tacche delle ore sull'asse (design system `percorso-v1.8.6`, `.linea__ora-tacca`): una al minuto, e ogni cinque più
 * alta, come i minuti di un orologio. Se la linea copre ore o giorni una tacca al minuto si toccherebbe: il passo cresce
 * (5, 10, 15, 30, 60… minuti) finché due tacche distano almeno `minimo` pixel. Le tacche stanno solo dentro il pezzo di
 * linea di ogni giorno, mai nel salto della notte.
 */
export function tacche(pezzi: Disposizione['pezzi'], larghezza: number, minimo: number): Tacca[] {
	const out: Tacca[] = [];
	if (!larghezza || minimo <= 0) return out;
	for (const p of pezzi) {
		const durata = p.t1 - p.t0;
		if (durata <= 0 || p.a <= p.da) continue;
		const pxAlMinuto = ((p.a - p.da) * larghezza * 60_000) / durata;
		const passo = PASSI_TACCHE.find((m) => m * pxAlMinuto >= minimo) ?? 1440;
		const ms = passo * 60_000;
		for (let t = Math.ceil(p.t0 / ms) * ms; t <= p.t1; t += ms)
			out.push({
				t,
				pos: p.da + ((t - p.t0) / durata) * (p.a - p.da),
				cinque: Math.round(t / ms) % 5 === 0
			});
	}
	return out;
}

/**
 * La riga sopra la linea che dice di che giorno è: «Oggi, mercoledì 2 dicembre»; con più giorni «Ieri e oggi», con un
 * giorno solo non di oggi il suo nome («Ieri», «Giovedì 5 novembre»). Senza le ore, «Oggi».
 */
export function titoloDelGiorno(punti: readonly PuntoLinea[], adesso: number = Date.now()): string {
	const giorni = giorniDellaLinea(punti, adesso).filter((g) => g.chiave);
	if (!giorni.length) return m.chat_ore_oggi();
	const minuscolo = (g: GiornoLinea) =>
		g.quando === 'oggi' || g.quando === 'ieri' ? g.titolo.toLowerCase() : g.titolo;
	if (giorni.length > 1) {
		const primo = giorni[0]!.titolo;
		const ultimo = minuscolo(giorni[giorni.length - 1]!);
		return m.chat_linea_giorno_e_giorno({ primo, ultimo });
	}
	const g = giorni[0]!;
	if (g.quando !== 'oggi') return g.titolo;
	const esteso = new Date(adesso).toLocaleDateString(getLocale(), {
		weekday: 'long',
		day: 'numeric',
		month: 'long'
	});
	return m.chat_linea_oggi_con_data({ data: esteso });
}
