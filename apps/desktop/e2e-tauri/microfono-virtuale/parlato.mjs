// Il parlato e il rumore per il microfono virtuale (#385): ciò che il «microfono» suona dentro l'app vera.
//
// Il parlato è di FLEURS (frasi italiane lette da persone vere, CC BY 4.0; le cartelle e i testi: `frasi.json`), portato a un livello
// stabile e montato in una dettatura con le sue pause. Il rumore di fondo è una ventola sintetica (rumore rosa più il ronzio a 100 Hz,
// da un seme fisso: lo stesso a ogni giro). Il parlato e il rumore vanno su due strati, che il server audio somma come un microfono
// vero che sente una stanza: il rumore non si ferma mai (un microfono non ha il silenzio digitale), il parlato arriva a pezzi.
//
// Niente dipendenze: WAV in lettura (PCM 16 bit, float 32) e scrittura (PCM 16 bit), aritmetica sui campioni. Provato da
// `tools/microfono-virtuale.test.mjs`.
import { readFileSync, writeFileSync } from 'node:fs';

/** La frequenza di campionamento a cui si lavora: quella di FLEURS e dei modelli. Il server audio ricampiona verso il suo microfono. */
export const RATE = 16_000;

/**
 * Un WAV (PCM 16 bit o float 32, qualunque numero di canali), come campioni mono in [-1, 1].
 * @returns {{ rate: number, campioni: Float32Array }}
 */
export function leggiWav(percorso) {
	const b = readFileSync(percorso);
	if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE')
		throw new Error(`${percorso}: non è un WAV`);
	let fmt;
	let dati;
	for (let i = 12; i + 8 <= b.length;) {
		const id = b.toString('ascii', i, i + 4);
		const n = b.readUInt32LE(i + 4);
		if (id === 'fmt ') {
			let formato = b.readUInt16LE(i + 8);
			// «estensibile»: il formato vero sta nei primi due byte del sottoformato
			if (formato === 0xfffe) formato = b.readUInt16LE(i + 8 + 24);
			fmt = {
				formato,
				canali: b.readUInt16LE(i + 10),
				rate: b.readUInt32LE(i + 12),
				bit: b.readUInt16LE(i + 22)
			};
		} else if (id === 'data') dati = b.subarray(i + 8, Math.min(i + 8 + n, b.length));
		i += 8 + n + (n % 2);
	}
	if (!fmt || !dati) throw new Error(`${percorso}: manca fmt o data`);
	const { formato, canali, bit } = fmt;
	if (!((formato === 1 && bit === 16) || (formato === 3 && bit === 32)))
		throw new Error(`${percorso}: formato non gestito (${formato}, ${bit} bit)`);
	const passo = bit / 8;
	const frame = Math.floor(dati.length / (passo * canali));
	const campioni = new Float32Array(frame);
	for (let f = 0; f < frame; f++) {
		let somma = 0;
		for (let c = 0; c < canali; c++) {
			const o = (f * canali + c) * passo;
			somma += formato === 1 ? dati.readInt16LE(o) / 32768 : dati.readFloatLE(o);
		}
		campioni[f] = somma / canali;
	}
	return { rate: fmt.rate, campioni };
}

/** Scrive campioni mono in [-1, 1] come WAV PCM 16 bit (i valori fuori dai limiti si tagliano, non si avvolgono). */
export function scriviWav(percorso, campioni, rate = RATE) {
	const dati = Buffer.alloc(campioni.length * 2);
	for (let i = 0; i < campioni.length; i++)
		dati.writeInt16LE(Math.round(Math.max(-1, Math.min(1, campioni[i])) * 32767), i * 2);
	const testa = Buffer.alloc(44);
	testa.write('RIFF', 0, 'ascii');
	testa.writeUInt32LE(36 + dati.length, 4);
	testa.write('WAVEfmt ', 8, 'ascii');
	testa.writeUInt32LE(16, 16);
	testa.writeUInt16LE(1, 20); // PCM
	testa.writeUInt16LE(1, 22); // mono
	testa.writeUInt32LE(rate, 24);
	testa.writeUInt32LE(rate * 2, 28);
	testa.writeUInt16LE(2, 32);
	testa.writeUInt16LE(16, 34);
	testa.write('data', 36, 'ascii');
	testa.writeUInt32LE(dati.length, 40);
	writeFileSync(percorso, Buffer.concat([testa, dati]));
}

/** Il livello (valore efficace, RMS) di un tratto di campioni. */
export function rms(campioni, da = 0, a = campioni.length) {
	let somma = 0;
	for (let i = da; i < a; i++) somma += campioni[i] * campioni[i];
	return Math.sqrt(somma / Math.max(a - da, 1));
}

/** Gli stessi campioni, portati a un livello efficace voluto. */
export function aLivello(campioni, livello) {
	const r = rms(campioni);
	const g = r > 0 ? livello / r : 0;
	return campioni.map((x) => x * g);
}

/** Da `rate` a `RATE` per interpolazione lineare (il parlato di FLEURS è già a 16 kHz: questo serve solo a non cadere su un altro WAV). */
export function aRate(campioni, rate) {
	if (rate === RATE) return campioni;
	const n = Math.floor((campioni.length * RATE) / rate);
	const fuori = new Float32Array(n);
	for (let i = 0; i < n; i++) {
		const p = (i * rate) / RATE;
		const k = Math.floor(p);
		const f = p - k;
		fuori[i] = campioni[k] * (1 - f) + (campioni[Math.min(k + 1, campioni.length - 1)] ?? 0) * f;
	}
	return fuori;
}

/**
 * Una dettatura montata da frasi: un po' di fondo prima (il tempo che una persona impiega a cominciare), le frasi una dopo l'altra
 * con la loro pausa, e una coda. Nei vuoti i campioni sono zero: il fondo lo mette il rumore, su un altro strato.
 * @param {{ campioni: Float32Array }[]} frasi
 * @param {number[]} pauseDopo secondi di pausa dopo ogni frase (l'ultima vale come coda)
 * @param {number} testaS secondi prima della prima frase
 * @returns {{ campioni: Float32Array, rate: number, tempi: { da: number, a: number }[], durataS: number }} `tempi` in secondi
 */
export function montaDettatura(frasi, pauseDopo, testaS = 0.8) {
	if (pauseDopo.length !== frasi.length)
		throw new Error('una pausa per ogni frase (l’ultima è la coda)');
	const totale =
		Math.round(testaS * RATE) +
		frasi.reduce((s, f, i) => s + f.campioni.length + Math.round(pauseDopo[i] * RATE), 0);
	const campioni = new Float32Array(totale);
	const tempi = [];
	let p = Math.round(testaS * RATE);
	frasi.forEach((f, i) => {
		campioni.set(f.campioni, p);
		tempi.push({ da: p / RATE, a: (p + f.campioni.length) / RATE });
		p += f.campioni.length + Math.round(pauseDopo[i] * RATE);
	});
	return { campioni, rate: RATE, tempi, durataS: totale / RATE };
}

/** Un generatore di numeri a caso con il seme: lo stesso rumore a ogni giro (mulberry32). */
function seme32(seme) {
	let a = seme >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Il rumore di una ventola: rumore rosa (filtro di Paul Kellet su rumore bianco) e il ronzio a 100 Hz, a un livello efficace voluto.
 * Continuo: ogni chiamata a `riempi` prosegue da dove era arrivata l'altra, senza salti.
 */
export class RumoreDiVentola {
	#a = [0, 0, 0, 0, 0, 0, 0];
	#caso;
	#fase = 0;
	#guadagno = 1;
	#rate;
	/** @param {{ rate?: number, rms: number, seme?: number }} o */
	constructor({ rate = RATE, rms: livello, seme = 1 }) {
		this.#rate = rate;
		this.#caso = seme32(seme);
		// il guadagno si misura una volta, su due secondi di una copia con lo stesso seme: così «rms» è il livello vero, non una stima
		if (livello > 0) {
			const prova = new RumoreDiVentola({ rate, rms: 0, seme });
			prova.#guadagno = 1;
			const r = rms(prova.riempi(rate * 2));
			this.#guadagno = r > 0 ? livello / r : 0;
			this.#a = [0, 0, 0, 0, 0, 0, 0];
			this.#caso = seme32(seme);
			this.#fase = 0;
		} else this.#guadagno = 0;
	}

	/** I prossimi `n` campioni. */
	riempi(n) {
		const fuori = new Float32Array(n);
		const b = this.#a;
		for (let i = 0; i < n; i++) {
			const bianco = this.#caso() * 2 - 1;
			b[0] = 0.99886 * b[0] + bianco * 0.0555179;
			b[1] = 0.99332 * b[1] + bianco * 0.0750759;
			b[2] = 0.969 * b[2] + bianco * 0.153852;
			b[3] = 0.8665 * b[3] + bianco * 0.3104856;
			b[4] = 0.55 * b[4] + bianco * 0.5329522;
			b[5] = -0.7616 * b[5] - bianco * 0.016898;
			const rosa = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + bianco * 0.5362;
			b[6] = bianco * 0.115926;
			this.#fase += (2 * Math.PI * 100) / this.#rate;
			// il ronzio sta a circa -10 dB dal rumore: l'app lo toglie sotto i 150 Hz, il modello lo sente
			fuori[i] = (rosa * 0.95 + Math.sin(this.#fase) * 0.9) * this.#guadagno;
		}
		return fuori;
	}
}

/** `n` campioni di rumore a un livello efficace voluto (per montarli sul parlato, nelle prove). */
export function rumore(n, livello, seme = 1, rate = RATE) {
	return new RumoreDiVentola({ rate, rms: livello, seme }).riempi(n);
}

/**
 * Dove cadrebbe un taglio a pezzi fissi di `maxS` secondi, e dentro quale frase: serve a dire se una dettatura è fatta apposta per
 * mettere un taglio fisso nel mezzo di una parola.
 */
export function fraseAlSecondo(tempi, secondo) {
	return tempi.findIndex((t) => secondo >= t.da && secondo <= t.a);
}

/** Le parole di un testo, senza maiuscole né punteggiatura (l'apostrofo resta dentro la parola: «l'acqua» è una). */
export function parole(testo) {
	return testo
		.toLowerCase()
		.replace(/[^\p{L}\p{N}']+/gu, ' ')
		.split(/\s+/)
		.filter(Boolean);
}

/**
 * Le parole sbagliate di una trascrizione, frase per frase: si allinea tutto il testo detto a tutto il testo trascritto (distanza di
 * Levenshtein sulle parole, con la strada) e ogni parola detta che manca o è un'altra conta come errore della sua frase. Le parole in più
 * che il modello ha scritto non sono di nessuna frase: stanno a parte (`inserite`), e contano nel totale.
 * @param {string[]} frasi i testi detti, nell'ordine
 * @param {string} trascritto il testo che è arrivato nel campo
 * @returns {{ frasi: { testo: string, parole: number, errori: number }[], inserite: number, parole: number, errori: number, percento: number }}
 */
export function erroriPerFrase(frasi, trascritto) {
	const detto = frasi.map(parole);
	const r = detto.flat();
	const h = parole(trascritto);
	const d = Array.from({ length: r.length + 1 }, (_, i) => {
		const riga = new Array(h.length + 1).fill(0);
		riga[0] = i;
		return riga;
	});
	for (let j = 0; j <= h.length; j++) d[0][j] = j;
	for (let i = 1; i <= r.length; i++)
		for (let j = 1; j <= h.length; j++)
			d[i][j] = Math.min(
				d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1),
				d[i - 1][j] + 1,
				d[i][j - 1] + 1
			);
	// la strada, dal fondo: quali parole dette sono giuste
	const sbagliata = new Array(r.length).fill(false);
	let inserite = 0;
	for (let i = r.length, j = h.length; i > 0 || j > 0;) {
		if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1)) {
			sbagliata[i - 1] = r[i - 1] !== h[j - 1];
			i--;
			j--;
		} else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
			sbagliata[i - 1] = true;
			i--;
		} else {
			inserite++;
			j--;
		}
	}
	let k = 0;
	const perFrase = frasi.map((testo, n) => {
		const p = detto[n].length;
		const errori = sbagliata.slice(k, k + p).filter(Boolean).length;
		k += p;
		return { testo, parole: p, errori };
	});
	const errori = perFrase.reduce((s, f) => s + f.errori, 0) + inserite;
	return {
		frasi: perFrase,
		inserite,
		parole: r.length,
		errori,
		percento: (100 * errori) / Math.max(r.length, 1)
	};
}
