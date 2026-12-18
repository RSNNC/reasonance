/**
 * «Guarda com'era» (#387, PIANO §4.1; design system «La linea del lavoro», luoghi 6, 7-10, 11 e 12): ogni punto della
 * linea mostra una figurina di com'era il lavoro in quel momento, e la persona può guardarlo prima di tornarci. Qui le
 * chiamate al lato Rust (`ripristino.rs`, `local_server.rs`), la scelta di che cosa disegnare in piccolo e lo stato di
 * «guardato». Come si disegna lo sa `interfaccia/linea/Figurina.svelte`.
 *
 * Che cosa è la figurina di un punto (deciso nel piano):
 * - un sito: la foto della pagina a fine turno (`pilot_capture`, solo su Linux: altrove niente foto, D6), che il lato Rust
 *   tiene in `ripristino/<progetto>/figurine/` e potà insieme ai punti; senza foto, il file di allora in piccolo;
 * - un documento, un'immagine, il codice: il file di allora, in piccolo, dall'archivio dei punti;
 * - una cartella di foto: il provino.
 * Mai una pagina viva in miniatura: senza scheda grafica costerebbe troppo.
 */
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../transport/cli';
import { immagine as immagineAdesso, TIPI, trova } from './apri';
import { m } from '../paraglide/messages.js';

/** Un file com'era in un punto (`ripristino.rs::FileDelPunto`). */
export interface FileDelPunto {
	percorso: string;
	byte: number;
	/** L'ultima modifica di allora, ms dal 1970 (0 se non nota). */
	modificato: number;
	/** Si sa com'era. `false`: troppo grande per il punto (oltre i 50 MB) o un collegamento: «non so com'era». */
	siLegge: boolean;
}

/** Com'era la cartella in un punto (`ripristino.rs::AlberoDelPunto`). */
export interface AlberoDelPunto {
	/** Quando è stato preso il punto, ms dal 1970. */
	creato: number;
	file: FileDelPunto[];
	cartelle: string[];
}

/** «Guarda com'era» esiste solo nell'app vera, con una cartella di progetto (come il punto di ripristino). */
export const siPuo = (cartella: string | undefined): cartella is string => !!cartella && inTauri();

// ---------- Che cosa è un file ----------

export type Genere = 'immagine' | 'markdown' | 'testo' | 'programma' | 'altro';
const IMMAGINE = /\.(png|apng|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;
const PROGRAMMA = /\.(exe|msi|appimage|desktop|bin|run|deb|rpm)$/i;
const MARKDOWN = /\.(md|markdown)$/i;
const ALTRO =
	/\.(docx?|odt|rtf|pdf|xlsx?|ods|pptx?|odp|zip|gz|tar|7z|rar|mp[34]|m4a|mov|wav|ogg|ttf|woff2?)$/i;

/** Il genere di un file dal suo nome (la natura vera la decide il lato Rust per i file di adesso, `files_trova`). */
export function genereDi(percorso: string): Genere {
	if (IMMAGINE.test(percorso)) return 'immagine';
	if (PROGRAMMA.test(percorso)) return 'programma';
	if (MARKDOWN.test(percorso)) return 'markdown';
	if (ALTRO.test(percorso)) return 'altro';
	return 'testo';
}

export const nomeDelFile = (percorso: string) => percorso.split('/').pop() ?? percorso;

// ---------- Leggere un file: com'è adesso o com'era ----------

/** Un file letto da dove sta: la cartella di adesso, o un punto dell'archivio. */
export interface Origine {
	/** Il testo del file; rifiuta con la frase per la persona se è troppo lungo, binario o non si sa com'era. */
	testo(rel: string): Promise<string>;
	/** Un'immagine come URL `blob:`; chi la chiede la libera con `URL.revokeObjectURL`. */
	immagine(rel: string): Promise<{ url: string; byte: number }>;
}

/** Come `files.rs` (`MAX_FILE_BYTES`, #199): oltre questa misura un file non si legge come testo. */
export const TESTO_MAX = 8 * 1024 * 1024;
/** Una figurina non carica immagini più grandi di così: la carta ha il nome e basta. */
const FIGURA_MAX = 4 * 1024 * 1024;

export function origineAdesso(base: string): Origine {
	return {
		testo: (rel) => invoke<string>('files_read', { base, rel }),
		immagine: (rel) => immagineAdesso(base, rel)
	};
}

export function originePunto(cartella: string, punto: string): Origine {
	const byte = (rel: string) =>
		invoke<ArrayBuffer>('ripristino_leggi', { cartella, punto, percorso: rel });
	return {
		async testo(rel) {
			const dati = await byte(rel);
			if (dati.byteLength > TESTO_MAX)
				throw m.file_com_era_troppo_grande({ mb: Math.ceil(dati.byteLength / (1024 * 1024)) });
			try {
				return new TextDecoder('utf-8', { fatal: true }).decode(dati);
			} catch {
				throw m.file_com_era_binario();
			}
		},
		async immagine(rel) {
			const dati = await byte(rel);
			const tipo = TIPI[rel.split('.').pop()?.toLowerCase() ?? ''] ?? '';
			const blob = new Blob([dati], tipo ? { type: tipo } : {});
			return { url: URL.createObjectURL(blob), byte: blob.size };
		}
	};
}

// ---------- Il lato Rust ----------

export const albero = (cartella: string, punto: string) =>
	invoke<AlberoDelPunto>('ripristino_albero', { cartella, punto });

/** La figurina salvata di un punto (`adesso`: la foto di fine turno), come indirizzo `data:`, o `null`. */
export const figurinaSalvata = (cartella: string, punto: string) =>
	invoke<string | null>('ripristino_figurina', { cartella, punto });

/** La foto della pagina com'è adesso, ridotta; senza immagine, toglie quella di prima (non vale più). */
export const salvaFotoAdesso = (cartella: string, immagine: string | null) =>
	invoke<void>('ripristino_foto_adesso', { cartella, immagine });

/** Serve com'era la pagina in un punto (sola lettura); rifiuta se il punto non ha una pagina da mostrare. */
export const servi = (cartella: string, punto: string) =>
	invoke<string>('preview_serve_punto', { cartella, punto });
export const smettiDiServire = () => invoke<void>('preview_serve_punto_stop');

// ---------- Che cosa disegnare ----------

/** Che cosa mostra una figurina. */
export type Disegno =
	| { tipo: 'foto'; url: string }
	| { tipo: 'immagine'; url: string }
	| { tipo: 'documento'; markdown: string }
	| { tipo: 'codice'; nome: string; testo: string; riga?: number }
	| { tipo: 'provino'; immagini: { nome: string; url: string }[]; altre: number }
	| { tipo: 'nome'; nome: string; frase: string }
	| { tipo: 'vuota'; frase: string };

/** La pagina di un sito statico: c'è `index.html` e non c'è `package.json` (uno che va costruito non si ridisegna). */
export function sitoStatico(a: AlberoDelPunto): boolean {
	const ha = (n: string) => a.file.some((f) => f.percorso === n && f.siLegge);
	return ha('index.html') && !a.file.some((f) => f.percorso === 'package.json');
}

/** Perché la pagina di un punto non si può mostrare, in una frase che comincia con «Alle {ora}» da completare. */
export function senzaPagina(a: AlberoDelPunto): 'vuota' | 'da-costruire' | 'nessuna' {
	if (!a.file.length) return 'vuota';
	if (
		a.file.some((f) => f.percorso === 'package.json') &&
		a.file.some((f) => f.percorso === 'index.html')
	)
		return 'da-costruire';
	return 'nessuna';
}

/**
 * Il file che dice com'era il lavoro in quel punto: la pagina di un sito, altrimenti l'ultimo che la richiesta di prima
 * ha toccato e che c'era, altrimenti il più recente. Mai un programma.
 */
export function principale(
	a: AlberoDelPunto,
	preferiti: readonly string[] = []
): FileDelPunto | undefined {
	const leggibili = a.file.filter((f) => f.siLegge && genereDi(f.percorso) !== 'programma');
	if (sitoStatico(a)) return leggibili.find((f) => f.percorso === 'index.html');
	for (const p of [...preferiti].reverse()) {
		const f = leggibili.find((x) => x.percorso === p);
		if (f) return f;
	}
	return [...leggibili].sort(
		(x, y) => y.modificato - x.modificato || x.percorso.localeCompare(y.percorso)
	)[0];
}

/** Una cartella fatta soprattutto di foto: il provino. */
export function eUnProvino(a: AlberoDelPunto): boolean {
	const leggibili = a.file.filter((f) => f.siLegge);
	const foto = leggibili.filter((f) => genereDi(f.percorso) === 'immagine');
	return foto.length >= 3 && foto.length * 2 >= leggibili.length;
}

const PROVINO_MAX = 6;

/** Disegna un file (di adesso o di allora) in piccolo. `riga`: la riga che la risposta ha citato. */
export async function disegnaFile(
	o: Origine,
	f: { percorso: string; byte?: number },
	riga?: number
): Promise<Disegno> {
	const nome = nomeDelFile(f.percorso);
	const g = genereDi(f.percorso);
	try {
		if (g === 'immagine') {
			if ((f.byte ?? 0) > FIGURA_MAX)
				return { tipo: 'nome', nome, frase: m.file_com_era_immagine_grande() };
			return { tipo: 'immagine', url: (await o.immagine(f.percorso)).url };
		}
		if (g === 'markdown') return { tipo: 'documento', markdown: await o.testo(f.percorso) };
		if (g === 'testo')
			return { tipo: 'codice', nome, testo: await o.testo(f.percorso), ...(riga ? { riga } : {}) };
		return {
			tipo: 'nome',
			nome,
			frase: g === 'programma' ? m.file_com_era_programma() : m.file_com_era_si_apre_col_programma()
		};
	} catch {
		return { tipo: 'nome', nome, frase: m.file_com_era_non_so() };
	}
}

async function disegnaProvino(o: Origine, a: AlberoDelPunto): Promise<Disegno> {
	const foto = a.file.filter((f) => f.siLegge && genereDi(f.percorso) === 'immagine');
	const mostrate = await Promise.all(
		foto.slice(0, PROVINO_MAX).map(async (f) => {
			try {
				return { nome: nomeDelFile(f.percorso), url: (await o.immagine(f.percorso)).url };
			} catch {
				return null;
			}
		})
	);
	return {
		tipo: 'provino',
		immagini: mostrate.filter((x): x is { nome: string; url: string } => x !== null),
		altre: Math.max(0, foto.length - PROVINO_MAX)
	};
}

/** Com'era il lavoro in un punto, in piccolo: la foto salvata, o il file principale, o il provino. */
export async function disegnaPunto(
	cartella: string,
	punto: string,
	preferiti: readonly string[] = []
): Promise<Disegno> {
	const foto = await figurinaSalvata(cartella, punto).catch(() => null);
	if (foto) return { tipo: 'foto', url: foto };
	const a = await albero(cartella, punto);
	if (!a.file.length) return { tipo: 'vuota', frase: m.file_com_era_cartella_vuota_allora() };
	const o = originePunto(cartella, punto);
	if (!sitoStatico(a) && eUnProvino(a)) return disegnaProvino(o, a);
	const f = principale(a, preferiti);
	return f
		? disegnaFile(o, f)
		: { tipo: 'vuota', frase: m.file_com_era_solo_file_non_mostrabili() };
}

// ---------- Le figurine ricordate (la sessione) ----------

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- contabilità interna, non stato dell'interfaccia
const ricordate = new Map<string, Promise<Disegno>>();
/** Quante se ne ricordano: una per punto della linea, con un tetto perché le immagini pesano. */
const RICORDATE_MAX = 60;

/** La figurina di un punto; la stessa domanda, lo stesso disegno (e una sola lettura). */
export function figurinaDelPunto(
	cartella: string,
	punto: string,
	preferiti: readonly string[] = []
): Promise<Disegno> {
	const chiave = `${cartella}\u0000${punto}`;
	let d = ricordate.get(chiave);
	if (!d) {
		d = disegnaPunto(cartella, punto, preferiti);
		// una figurina che non si è potuta fare non si ricorda: la prossima volta si riprova
		void d.catch(() => ricordate.delete(chiave));
		ricordate.set(chiave, d);
		if (ricordate.size > RICORDATE_MAX) ricordate.delete(ricordate.keys().next().value as string);
	}
	return d;
}

/** Il file ha cambiato sotto (un ritorno): ciò che si ricorda di com'era resta valido (i punti non cambiano). */
export function scordaLeFigurine(): void {
	ricordate.clear();
}

// ---------- Com'è adesso ----------

/** Un percorso dell'AI come lo conosce la cartella (`src/app.ts`), o `null` se sta fuori dalla cartella. */
export function relativo(base: string | undefined, percorso: string): string | null {
	if (!base || percorso.startsWith('~')) return null;
	const b = base.replace(/[\\/]+$/, '');
	// dentro la cartella: via la cartella; fuori, un percorso assoluto resta assoluto e si scarta
	const r = (
		percorso.startsWith(`${b}/`) || percorso.startsWith(`${b}\\`)
			? percorso.slice(b.length + 1)
			: percorso
	).replace(/^\.\//, '');
	return !r || r.startsWith('..') || /^([A-Za-z]:)?[\\/]/.test(r) ? null : r;
}

/**
 * Com'è il lavoro adesso, in piccolo: la foto della pagina di fine turno, se c'è (Linux); altrimenti il file che
 * l'ultima richiesta ha toccato e che c'è ancora (l'ultimo nominato), com'è sul disco.
 */
export async function disegnaAdesso(
	cartella: string,
	preferiti: readonly string[] = []
): Promise<Disegno> {
	const foto = await figurinaSalvata(cartella, 'adesso').catch(() => null);
	if (foto) return { tipo: 'foto', url: foto };
	const o = origineAdesso(cartella);
	// il file che l'ultima richiesta ha toccato; se non ne ha toccati (un turno che ha solo acceso il sito, #433), la pagina della cartella
	for (const p of [...[...preferiti].reverse(), 'index.html', 'index.htm']) {
		const t = await trova(cartella, p).catch(() => null);
		if (t?.stato === 'dentro' && t.natura !== 'programma' && t.natura !== 'cartella')
			return disegnaFile(o, { percorso: t.rel });
	}
	return {
		tipo: 'vuota',
		frase: preferiti.length
			? m.file_com_era_non_so_adesso()
			: m.file_com_era_cartella_vuota_adesso()
	};
}

/**
 * La foto della pagina di fine turno (solo Linux, `pilot_capture`): `giro` cresce quando c'è una foto nuova, `url` è
 * la foto (ridotta) che è appena nata e `da` il riquadro della pagina da cui la figurina vola nella linea.
 */
export const foto = $state<{ giro: number; url: string; da: DOMRect | null; volo: boolean }>({
	giro: 0,
	url: '',
	da: null,
	/** La foto è di fine turno («Fatto»): la figurina di adesso ci arriva volando. Dopo un ritorno la foto si rifà e basta. */
	volo: false
});

/** La foto ridotta alla misura di una figurina: JPEG (lo sanno fare tutti i motori), alto al più `lato` px. */
export async function riduciLaFoto(png: string, lato = 640): Promise<string> {
	const img = new Image();
	img.src = `data:image/png;base64,${png}`;
	await img.decode();
	const k = Math.min(1, lato / Math.max(img.naturalWidth, img.naturalHeight));
	const c = document.createElement('canvas');
	c.width = Math.max(1, Math.round(img.naturalWidth * k));
	c.height = Math.max(1, Math.round(img.naturalHeight * k));
	const x = c.getContext('2d');
	if (!x) throw new Error('niente tela per ridurre la foto');
	x.drawImage(img, 0, 0, c.width, c.height);
	return c.toDataURL('image/jpeg', 0.82);
}
