/**
 * Il registro di ciò che succede, con il dettaglio tecnico (D23, D25, issue #384; design system `percorso-v1.5.2`, #registro):
 * nell'interfaccia un errore si dice con una frase breve; qui resta ciò che serve a capirlo e a segnalarlo (le parole
 * esatte della CLI, l'errore del sistema), e in generale ciò che fa Reasonance: le AI avviate e fermate, gli accessi, gli
 * aggiornamenti, le anteprime. Lo mostra la sesta sezione delle Impostazioni («Registro»).
 *
 * **Chiavi e token non ci sono**: il disegno lo promette («Reasonance li toglie prima di scrivere ogni riga»), quindi
 * `registra()` li toglie dalla frase e dal dettaglio **prima** di tenere la riga (e prima della console): dove c'erano si
 * legge «‹tolto›». Chi conosce il segreto esatto (la chiave incollata in Collega, il codice della pagina d'accesso) lo
 * passa in `segreti`, così esce anche se non somiglia a niente di noto.
 *
 * Quanto dura (D25): **gli ultimi 7 giorni, su disco**. Ogni riga, già pulita, entra in una coda che si scrive a gruppi
 * (`registro_aggiungi`, un file JSONL al giorno nella cartella dei dati dell'app, `src-tauri/src/registro.rs`): mai una
 * scrittura per riga, e l'interfaccia non aspetta il disco. All'avvio `collegaRegistroAlDisco()` toglie i giorni oltre i
 * 7 e porta qui le righe dei giorni prima; una volta l'ora si scrive anche senza righe, così il giorno più vecchio esce
 * pure se Reasonance resta aperta per giorni. In memoria restano le ultime `REGISTRO_MAX` voci. Fuori da Tauri (il
 * browser di sviluppo, vitest) non c'è disco: il registro vive solo in memoria.
 *
 * Fuori dall'interfaccia: non importa niente del disegno.
 */
import { m } from './paraglide/messages.js';

/** Il livello: gli errori hanno l'anello rosso e il filtro «Solo gli errori»; il resto è ciò che succede. */
export type LivelloRegistro = 'errore' | 'info';

export interface VoceRegistro {
	/** Per «Vedi i dettagli»: la riga giusta, anche dopo che le più vecchie sono uscite. */
	id: number;
	quando: number;
	/** Da dove viene, in parole (la colonna del registro): «Collega», «Chiavi», «Claude Code», «Anteprima»… */
	area: string;
	livello: LivelloRegistro;
	/** La frase breve (quella che vede la persona, se l'ha vista). */
	testo: string;
	/** Il dettaglio tecnico, così com'è (senza chiavi né token). */
	dettaglio?: string | undefined;
}

/** Quante voci restano in memoria (e quante se ne leggono dal disco all'avvio): le più vecchie escono. */
export const REGISTRO_MAX = 2000;
/** Quanti giorni tiene il disco, oggi compreso (D25). */
export const REGISTRO_GIORNI = 7;
/** Ciò che si legge dove c'era una chiave o un token. */
export const TOLTO = m.registro_tolto();

export const registro = $state<VoceRegistro[]>([]);
/**
 * Gli id partono dall'ora d'avvio (in millesimi di millisecondo): restano unici anche fra le sessioni, così una riga dei
 * giorni prima, letta dal disco, tiene il suo id, e un id rimasto in una chat salvata (`ErrorUiBlock.registro`) indica
 * la sua riga finché è nel registro (7 giorni), mai quella di un'altra.
 */
let prossimo = Date.now() * 1000;

/**
 * Le forme dei segreti che si riconoscono da sole. Ognuna sostituisce solo il segreto, non ciò che lo annuncia
 * («Authorization: Bearer ‹tolto›», «api_key=‹tolto›»).
 */
const FORME: [RegExp, string][] = [
	// intestazioni HTTP e simili: «Authorization: Bearer xxx», «x-api-key: xxx»
	[/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${TOLTO}`],
	[
		/\b(authorization|x-api-key|x-goog-api-key|api[-_ ]?key|apikey|access[-_]?token|refresh[-_]?token|id[-_]?token|client[-_]?secret|secret|password|passwd|token|session[-_]?key)(["']?\s*[:=]\s*["']?)(?!Bearer\b|Basic\b|‹)[^\s"',;&)}\]]{4,}/gi,
		`$1$2${TOLTO}`
	],
	// nei link: ?code=…, &access_token=…
	[
		/([?&#](?:code|token|access_token|refresh_token|id_token|key|api_key|client_secret|password)=)[^&\s#"']+/gi,
		`$1${TOLTO}`
	],
	// chiavi dei fornitori riconoscibili dalla forma
	[/\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{12,}/g, TOLTO],
	[/\bAIza[0-9A-Za-z_-]{20,}/g, TOLTO],
	[/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, TOLTO],
	[/\bxox[abpr]-[A-Za-z0-9-]{10,}/g, TOLTO],
	[/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, TOLTO],
	// i codici OAuth di Google («4/0AeanS0b…»)
	[/\b4\/0A[A-Za-z0-9_-]{10,}/g, TOLTO]
];

/**
 * Toglie chiavi e token da un testo. `segreti`: i valori esatti da togliere comunque (la chiave incollata, il codice).
 * Esportata per la prova (`tests/registro.test.ts`).
 */
export function togliSegreti(
	testo: string,
	segreti: readonly (string | null | undefined)[] = []
): string {
	let t = testo;
	for (const s of segreti) {
		const v = s?.trim();
		if (v && v.length >= 4) t = t.split(v).join(TOLTO);
	}
	for (const [forma, con] of FORME) t = t.replace(forma, con);
	return t;
}

export interface OpzioniRiga {
	livello?: LivelloRegistro;
	/** I valori esatti da togliere (la chiave, il codice): escono anche se non hanno una forma nota. */
	segreti?: readonly (string | null | undefined)[];
	/** L'ora della riga, se non è adesso (il crash dell'ultima volta, #414). */
	quando?: number;
}

/** Scrive una riga, senza chiavi né token. Ritorna il suo `id` (per «Vedi i dettagli»). */
export function registra(
	area: string,
	testo: string,
	dettaglio?: string | null,
	{ livello = 'info', segreti = [], quando = Date.now() }: OpzioniRiga = {}
): number {
	const pulito = dettaglio?.trim() ? togliSegreti(dettaglio.trim(), segreti) : undefined;
	const voce: VoceRegistro = {
		id: prossimo++,
		quando,
		area,
		livello,
		testo: togliSegreti(testo, segreti),
		dettaglio: pulito
	};
	registro.push(voce);
	if (registro.length > REGISTRO_MAX) registro.splice(0, registro.length - REGISTRO_MAX);
	accoda(voce);
	const riga = `[${etichettaArea(area, livello)}] ${voce.testo}${pulito ? ` — ${pulito}` : ''}`;
	if (livello === 'errore') console.warn(riga);
	else console.info(riga);
	return voce.id;
}

/** L'area di una riga, con «· errore» se lo è: «Collega», «Collega · errore». */
const etichettaArea = (area: string, livello: LivelloRegistro): string =>
	livello === 'errore' ? m.registro_etichetta_errore({ area }) : area;

/** Un errore: la frase breve che vede la persona, e ciò che è successo davvero. */
export const registraErrore = (
	area: string,
	testo: string,
	dettaglio?: string | null,
	segreti?: readonly (string | null | undefined)[]
): number => registra(area, testo, dettaglio, { livello: 'errore', segreti: segreti ?? [] });

/** La voce con questo id, se c'è ancora. */
export const voce = (id: number | null | undefined): VoceRegistro | undefined =>
	id == null ? undefined : registro.find((v) => v.id === id);

const due = (n: number) => String(n).padStart(2, '0');
/** «2026-11-30» (il giorno della riga, nel fuso del computer). */
export const giorno = (t: number): string => {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- solo per leggerla, non è stato
	const d = new Date(t);
	return `${d.getFullYear()}-${due(d.getMonth() + 1)}-${due(d.getDate())}`;
};
/** «18:43:07». */
export const oraSecondi = (t: number): string => {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- solo per leggerla, non è stato
	const d = new Date(t);
	return `${due(d.getHours())}:${due(d.getMinutes())}:${due(d.getSeconds())}`;
};

/** Una riga come la copia il registro: «2026-11-30 18:43:07  [Collega · errore] frase», il dettaglio sotto, rientrato. */
export function testoRiga(v: VoceRegistro): string {
	const testa = `${giorno(v.quando)} ${oraSecondi(v.quando)}  [${etichettaArea(v.area, v.livello)}] ${v.testo}`;
	return v.dettaglio
		? `${testa}\n${v.dettaglio
				.split('\n')
				.map((x) => `    ${x}`)
				.join('\n')}`
		: testa;
}

/**
 * Il registro intero da incollare in una segnalazione (o da salvare): l'intestazione con la versione, il sistema e
 * quando, poi le righe in ordine di tempo.
 */
export function testoRegistro(
	{
		versione,
		sistema,
		adesso = Date.now()
	}: { versione: string; sistema: string; adesso?: number },
	voci: readonly VoceRegistro[] = registro
): string {
	return (
		m.registro_testata({
			versione,
			sistema,
			giorno: giorno(adesso),
			ora: oraSecondi(adesso).slice(0, 5)
		}) +
		'\n' +
		m.registro_testata_voci({
			n: voci.length,
			giorni: REGISTRO_GIORNI,
			massimo: REGISTRO_MAX,
			tolto: TOLTO
		}) +
		'\n\n' +
		voci.map(testoRiga).join('\n') +
		'\n'
	);
}

// ── Il disco (D25) ─────────────────────────────────────────────────────────────────────────────────────────────

/** Una riga come va sul disco: con il giorno nel fuso del computer, che dice il file. */
export type VoceSuDisco = VoceRegistro & { giorno: string };

/** Il disco del registro: in Tauri sono i due comandi di `registro.rs`; nelle prove, ciò che la prova vuole. */
export interface DiscoRegistro {
	/** Toglie i giorni prima di `dal` e dà le righe degli altri (le ultime `max`, in ordine di tempo). */
	carica(dal: string, max: number): Promise<{ voci?: unknown; illeggibili?: number } | null>;
	/** Aggiunge un gruppo di righe (anche vuoto: allora pota soltanto, se è cominciato un giorno nuovo). */
	aggiungi(voci: VoceSuDisco[], dal: string): Promise<void>;
}

/** Dopo quanto si scrive la coda (ms), e con quante righe si scrive subito. */
const ATTESA_SCRITTURA = 800;
const GRUPPO_PIENO = 50;
/** Ogni quanto si scrive anche senza righe, perché il giorno più vecchio esca pure se l'app resta aperta (ms). */
const OGNI_ORA = 60 * 60 * 1000;

let disco: DiscoRegistro | null = null;
/** Le righe non ancora sul disco (anche quelle scritte prima che il disco fosse collegato, come «è partita»). */
const coda: VoceRegistro[] = [];
let tempoScrittura: ReturnType<typeof setTimeout> | undefined;
let tempoOrario: ReturnType<typeof setInterval> | undefined;
let scrivendo: Promise<void> = Promise.resolve();
let discoRotto = false;

/** Il primo giorno da tenere: oggi e i 6 prima («2026-11-25» se oggi è il 1° dicembre). */
export function dalGiorno(adesso = Date.now()): string {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- solo un conto, non è stato
	const d = new Date(adesso);
	d.setDate(d.getDate() - (REGISTRO_GIORNI - 1));
	return giorno(d.getTime());
}

function accoda(v: VoceRegistro): void {
	coda.push(v);
	if (coda.length > REGISTRO_MAX) coda.splice(0, coda.length - REGISTRO_MAX);
	if (!disco) return;
	if (coda.length >= GRUPPO_PIENO) void scriviCoda();
	else if (tempoScrittura === undefined)
		tempoScrittura = setTimeout(() => void scriviCoda(), ATTESA_SCRITTURA);
}

/** Scrive la coda in un gruppo solo (una scrittura alla volta, in ordine). */
export function scriviCoda(): Promise<void> {
	clearTimeout(tempoScrittura);
	tempoScrittura = undefined;
	const d = disco;
	if (!d || !coda.length) return scrivendo;
	const gruppo = coda.splice(0).map((v) => ({ ...v, giorno: giorno(v.quando) }));
	scrivendo = scrivendo.then(() =>
		d.aggiungi(gruppo, dalGiorno()).then(
			() => {
				discoRotto = false;
			},
			(e: unknown) => {
				// la riga dice che il disco non scrive, una volta; lei stessa non va in coda (girerebbe in tondo)
				if (discoRotto) return;
				discoRotto = true;
				const testo = m.registro_non_si_salva();
				const dettaglio = togliSegreti(String(e));
				registro.push({
					id: prossimo++,
					quando: Date.now(),
					area: 'Reasonance',
					livello: 'errore',
					testo,
					dettaglio
				});
				console.warn(`[Reasonance · errore] ${testo} — ${dettaglio}`);
			}
		)
	);
	return scrivendo;
}

/** Una riga letta dal disco ha la forma giusta? Le altre si saltano (un file toccato a mano). */
function valida(x: unknown): x is VoceRegistro {
	const v = x as Partial<VoceRegistro> | null;
	return (
		!!v &&
		typeof v.id === 'number' &&
		typeof v.quando === 'number' &&
		typeof v.area === 'string' &&
		typeof v.testo === 'string' &&
		(v.livello === 'errore' || v.livello === 'info') &&
		(v.dettaglio === undefined || v.dettaglio === null || typeof v.dettaglio === 'string')
	);
}

const discoTauri: DiscoRegistro = {
	async carica(dal, max) {
		const { invoke } = await import('@tauri-apps/api/core');
		return invoke('registro_carica', { dal, max });
	},
	async aggiungi(voci, dal) {
		const { invoke } = await import('@tauri-apps/api/core');
		await invoke('registro_aggiungi', { voci, dal });
	}
};

/**
 * All'avvio (in Tauri): toglie dal disco i giorni oltre i 7, porta in memoria le righe dei giorni prima (prima di quelle
 * di adesso), poi scrive la coda e d'ora in poi a gruppi. Ritorna quando le righe di prima sono in memoria.
 */
export async function collegaRegistroAlDisco(d: DiscoRegistro = discoTauri): Promise<void> {
	if (!disco && typeof window !== 'undefined')
		window.addEventListener('pagehide', () => void scriviCoda());
	disco = d;
	clearInterval(tempoOrario);
	tempoOrario = setInterval(() => {
		if (disco === d) void d.aggiungi([], dalGiorno()).catch(() => {});
	}, OGNI_ORA);
	try {
		const voci = (await d.carica(dalGiorno(), REGISTRO_MAX))?.voci;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- solo un conto, non è stato
		const qui = new Set(registro.map((v) => v.id));
		const prima = (Array.isArray(voci) ? voci : [])
			.filter(valida)
			.filter((v) => !qui.has(v.id))
			.map((v) => ({ ...v, dettaglio: v.dettaglio ?? undefined }));
		if (prima.length) {
			const tutte = [...prima, ...registro].sort((a, b) => a.quando - b.quando || a.id - b.id);
			registro.splice(0, registro.length, ...tutte.slice(-REGISTRO_MAX));
		}
	} catch (e) {
		registraErrore('Reasonance', m.registro_righe_non_si_leggono(), String(e));
	}
	if (coda.length) void scriviCoda();
}

/** Per le prove: il registro vuoto, senza disco. */
export function svuotaRegistro(): void {
	registro.splice(0, registro.length);
	coda.splice(0, coda.length);
	clearTimeout(tempoScrittura);
	tempoScrittura = undefined;
	clearInterval(tempoOrario);
	tempoOrario = undefined;
	disco = null;
	discoRotto = false;
	scrivendo = Promise.resolve();
}
