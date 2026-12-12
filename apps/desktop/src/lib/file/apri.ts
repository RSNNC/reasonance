/**
 * Dove si apre un file nominato in una risposta (#376). Deciso col proprietario il 06/11/2026: il testo e il codice
 * nel Codice di Reasonance (alla riga, se c'è), le immagini in anteprima nel Codice, i programmi mai, tutto il resto col
 * programma del computer. Che cosa sia un file lo dice il lato Rust (`files_trova`, dal nome e dai primi byte); il
 * comando che apre col programma del computer lo ricontrolla da sé.
 */
import { invoke } from '@tauri-apps/api/core';
import { avvisa } from '../avvisi.svelte';
import type { Percorso } from './percorsi';
import { m } from '../paraglide/messages.js';

export type Natura = 'testo' | 'immagine' | 'programma' | 'cartella' | 'altro';
export type Trovato =
	{ stato: 'dentro'; rel: string; natura: Natura } | { stato: 'fuori' } | { stato: 'assente' };

/** Il file nel Codice: il percorso relativo alla cartella e la riga. */
export type NelCodice = (rel: string, riga?: number) => void;

// ---------- Trovare: una chiamata sola per tutti i percorsi chiesti nello stesso momento ----------

/** Quanto vale una risposta del lato Rust: l'agente può creare il file un momento dopo. */
const VALE_MS = 4000;
const cache = new Map<string, { quando: number; esito: Promise<Trovato> }>();
let inAttesa: { base: string; percorso: string; risolvi: (t: Trovato) => void }[] = [];

function svuota(): void {
	const giro = inAttesa;
	inAttesa = [];
	const perBase = new Map<string, typeof giro>();
	for (const r of giro) perBase.set(r.base, [...(perBase.get(r.base) ?? []), r]);
	for (const [base, richieste] of perBase) {
		invoke<Trovato[]>('files_trova', { base, percorsi: richieste.map((r) => r.percorso) })
			.then((esiti) => richieste.forEach((r, i) => r.risolvi(esiti[i] ?? { stato: 'assente' })))
			.catch(() => richieste.forEach((r) => r.risolvi({ stato: 'assente' })));
	}
}

/** Dimentica ciò che sapeva dei file: sono cambiati sotto (un ripristino, #353). */
export function dimentica(): void {
	cache.clear();
}

/** Dove sta un percorso, rispetto alla cartella del progetto. */
export function trova(base: string, percorso: string): Promise<Trovato> {
	const chiave = `${base}\u0000${percorso}`;
	const c = cache.get(chiave);
	if (c && performance.now() - c.quando < VALE_MS) return c.esito;
	const esito = new Promise<Trovato>((risolvi) => {
		if (inAttesa.length === 0) queueMicrotask(svuota);
		inAttesa.push({ base, percorso, risolvi });
	});
	cache.set(chiave, { quando: performance.now(), esito });
	return esito;
}

/** Il nome da mostrare: l'ultima parte del percorso. */
export function nomeDi(percorso: string): string {
	return percorso.split(/[\\/]/).filter(Boolean).pop() ?? percorso;
}

// ---------- Aprire ----------

/** Apre col programma del computer (solo ciò che non è codice e non è un programma: lo ricontrolla il lato Rust). */
export async function apriFuori(base: string, rel: string): Promise<void> {
	const nome = nomeDi(rel);
	try {
		await invoke('files_apri_fuori', { base, rel });
		avvisa(m.file_apro({ nome }), m.file_apro_dettaglio());
	} catch (e) {
		avvisa(m.file_non_apro({ nome }), String(e), {
			azione: {
				nome: m.file_mostra_nella_cartella(),
				fa: () => void mostraNellaCartella(base, rel)
			}
		});
	}
}

/** Mostra il file nel gestore dei file del computer, senza aprirlo. */
export async function mostraNellaCartella(base: string, rel: string): Promise<void> {
	try {
		await invoke('files_mostra_nella_cartella', { base, rel });
	} catch (e) {
		avvisa(m.file_non_mostro_la_cartella(), String(e));
	}
}

function copiaPercorso(percorso: string): void {
	void navigator.clipboard
		.writeText(percorso)
		.then(() => avvisa(m.file_percorso_copiato(), percorso, { dura: 2600 }))
		.catch(() => avvisa(m.file_non_copio_il_percorso(), percorso));
}

/**
 * Apre un file nominato in una risposta, dove va aperto. Per ciò che non si apre (fuori dal progetto, non c'è più, un
 * programma) lo dice un avviso, con che cosa si può fare.
 */
export async function apriPercorso(
	base: string,
	{ percorso, riga }: Percorso,
	nelCodice: NelCodice
): Promise<void> {
	const t = await trova(base, percorso);
	const nome = nomeDi(percorso);
	if (t.stato === 'fuori') {
		avvisa(m.file_fuori_dal_progetto({ nome }), m.file_fuori_dal_progetto_dettaglio(), {
			azione: { nome: m.file_copia_il_percorso(), fa: () => copiaPercorso(percorso) }
		});
		return;
	}
	if (t.stato === 'assente') {
		avvisa(m.file_non_ce({ nome }), m.file_non_ce_dettaglio());
		return;
	}
	switch (t.natura) {
		case 'testo':
		case 'immagine':
			nelCodice(t.rel, riga);
			return;
		case 'programma':
			avvisa(m.file_e_un_programma({ nome }), m.file_e_un_programma_dettaglio(), {
				azione: {
					nome: m.file_mostra_nella_cartella(),
					fa: () => void mostraNellaCartella(base, t.rel)
				}
			});
			return;
		case 'cartella':
		case 'altro':
			await apriFuori(base, t.rel);
	}
}

/**
 * Il testo e le immagini si aprono «qui», nella cartella del risultato (nel Codice); tutto il resto no. Chi deve decidere
 * se un file si apre qui chiede a questa funzione: non confronta mai il testo di `doveSiApre`, che è una parola della
 * lingua attiva.
 */
export function siApreQui(natura: Natura): boolean {
	return natura === 'testo' || natura === 'immagine';
}

/** Dove si apre, nelle parole del disegno: «si apre qui» per ciò che si apre nel Codice, se no dove (`doveSiApre`). */
export function doveSiApreNelDisegno(natura: Natura): string {
	return siApreQui(natura) ? m.file_si_apre_qui() : doveSiApre(natura);
}

/** Dove si apre, detto per il lettore di schermo della pillola («apri nel Codice»). */
export function doveSiApre(natura: Natura): string {
	switch (natura) {
		case 'testo':
		case 'immagine':
			return m.file_dove_nel_codice();
		case 'programma':
			return m.file_dove_nella_cartella();
		default:
			return m.file_dove_con_il_programma();
	}
}

// ---------- Le immagini: i byte dal lato Rust, un Blob nel lettore ----------

export const TIPI: Record<string, string> = {
	svg: 'image/svg+xml',
	png: 'image/png',
	apng: 'image/apng',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	avif: 'image/avif',
	bmp: 'image/bmp',
	ico: 'image/x-icon'
};

/**
 * L'immagine come URL `blob:` (la CSP ha già `img-src blob:`; l'SVG dentro `<img>` non esegue script). Chi la chiede la
 * libera con `URL.revokeObjectURL` quando non serve più. Ritorna anche quanti byte è.
 */
export async function immagine(base: string, rel: string): Promise<{ url: string; byte: number }> {
	const dati = await invoke<ArrayBuffer>('files_immagine', { base, rel });
	const tipo = TIPI[rel.split('.').pop()?.toLowerCase() ?? ''] ?? '';
	const blob = new Blob([dati], tipo ? { type: tipo } : {});
	return { url: URL.createObjectURL(blob), byte: blob.size };
}
