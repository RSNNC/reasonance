import { expect as expectDiBase, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Gli strumenti delle prove dell'interfaccia in inglese (#383, terzo passo). La lingua si sceglie come la sceglie la
 * persona: Impostazioni → Aspetto → English, che per Paraglide (strategia `localStorage`) vuol dire la chiave
 * `PARAGLIDE_LOCALE` = `en`; le prove la mettono prima del primo disegno.
 *
 * Le parole che le prove cercano non sono scritte qui a mano: si leggono da `messages/en.json` (`k`), o, dove la prova
 * conosce la frase italiana, dall'italiano all'inglese di quella stessa voce (`E`). Così una traduzione ritoccata non
 * rompe le prove, e una voce che nell'app esce ancora in italiano non si trova: cade subito.
 *
 * In ogni luogo (`controllaLaLingua`):
 *  (a) nessuna frase rimasta in italiano: né un testo visibile o letto, né un `aria-label`, `title`, `placeholder`, `alt`
 *      è uguale a una voce di `it.json` che in `en.json` è diversa (la frase intera, o dentro un testo più lungo, con i
 *      pezzi variabili al loro posto);
 *  (b) `<html lang="en">`;
 *  (c) nessun testo esce dal suo contenitore o è tagliato: un testo più largo del suo riquadro, un testo coperto dal
 *      bordo di chi lo contiene, un riquadro con i puntini. Le eccezioni sono nell'elenco `NOTI`, ognuna con la sua
 *      ragione: sono i punti dove il taglio è voluto (un nome di file lungo) e c'era già in italiano.
 */

// la macchina delle prove è condivisa e a volte è satura: 10 s di attesa invece di 5
const expect = expectDiBase.configure({ timeout: 10_000 });

const leggi = (lingua: 'it' | 'en') =>
	JSON.parse(
		readFileSync(resolve(import.meta.dirname, `../messages/${lingua}.json`), 'utf8')
	) as Record<string, string>;

export const IT = leggi('it');
export const EN = leggi('en');

/**
 * La lingua della prova. Di serie `en`. Con `INGLESE_LINGUA=it` la stessa prova gira in italiano (le frasi che cerca sono
 * quelle italiane, la prima verifica e le foto non ci sono): serve a sapere quali tagli ci sono già in italiano, per
 * scrivere in `NOTI` solo quelli. Non fa parte del giro di prove.
 */
export const LINGUA: 'it' | 'en' = process.env.INGLESE_LINGUA === 'it' ? 'it' : 'en';

/** Mette i parametri al loro posto: `{nome}` → il valore. */
const riempi = (testo: string, parametri: Record<string, string | number> = {}) =>
	testo.replace(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g, (_, nome: string) =>
		nome in parametri ? String(parametri[nome]) : `{${nome}}`
	);

/** La frase di una voce, in inglese (come Paraglide, dove l'inglese manca dice l'italiano). */
export function k(chiave: string, parametri?: Record<string, string | number>): string {
	const t = LINGUA === 'it' ? IT[chiave] : (EN[chiave] ?? IT[chiave]);
	if (t === undefined) throw new Error(`la voce «${chiave}» non c'è in messages/it.json`);
	return riempi(t, parametri);
}

/** La frase di una voce in una lingua precisa (per le prove che cambiano lingua a metà). */
export function kIn(
	lingua: 'it' | 'en',
	chiave: string,
	parametri?: Record<string, string | number>
): string {
	const t = lingua === 'it' ? IT[chiave] : (EN[chiave] ?? IT[chiave]);
	if (t === undefined) throw new Error(`la voce «${chiave}» non c'è in messages/it.json`);
	return riempi(t, parametri);
}

/** Da una frase italiana senza parti variabili alla sua voce inglese: le prove esistenti sanno le frasi italiane. */
const PER_ITALIANO = new Map<string, Set<string>>();
for (const [chiave, testo] of Object.entries(IT)) {
	if (chiave === '$schema') continue;
	const insieme = PER_ITALIANO.get(testo) ?? new Set<string>();
	insieme.add(chiave);
	PER_ITALIANO.set(testo, insieme);
}
export function E(italiano: string, parametri?: Record<string, string | number>): string {
	const chiavi = [...(PER_ITALIANO.get(italiano) ?? [])];
	if (!chiavi.length) throw new Error(`nessuna voce di it.json dice «${italiano}»`);
	const inglesi = new Set(chiavi.map((c) => k(c, parametri)));
	if (LINGUA === 'it') return italiano;
	if (inglesi.size > 1)
		throw new Error(
			`«${italiano}» è in più voci con inglese diverso (${chiavi.join(', ')}): usa k()`
		);
	return [...inglesi][0]!;
}

/** I nomi che cominciano come una voce, fino al suo primo pezzo variabile (il nome del pulsante con il suo dopo). */
export const prefisso = (chiave: string) =>
	new RegExp(
		`^${k(chiave)
			.split('{')[0]!
			.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
	);

/** Una voce come espressione regolare, con per ogni pezzo variabile la sua forma (di serie «qualunque cosa»). */
export const frase = (chiave: string, forme: Record<string, string> = {}) =>
	new RegExp(
		`^${k(chiave)
			.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
			.replace(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g, (_, nome: string) => forme[nome] ?? '.+?')}$`
	);

/** Un'espressione regolare che trova la frase così com'è, pezzi variabili compresi. */
export const rx = (testo: string, ancorata = true) => {
	const corpo = testo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return new RegExp(ancorata ? `^${corpo}$` : corpo);
};

/**
 * Traduzioni inglesi che la prova ha trovato sbagliate (chiave, perché) e che chi traduce deve correggere: finché non
 * sono corrette, l'elemento che ne soffre è escluso da axe, con il suo selettore stretto. Quando la voce è giusta il
 * selettore non trova più niente e la riga si toglie. Oggi non ce n'è nessuna: l'ultima, `conversazione_turno_file_piu_aria`
 * («{nome}, plus {piu}, {dove}» non conteneva il «+{piu}» che si legge sul pulsante, axe `label-content-name-mismatch`, WCAG
 * 2.5.3), è corretta in «{nome} +{piu}, {dove}» e la prova la guarda per intero.
 */
export const DA_CORREGGERE_AXE: string[] = [];

// ───────────────────────────── (a) niente italiano ─────────────────────────────

/**
 * Dove le parole sono di chi scrive o dell'AI, non dell'interfaccia: la domanda della persona, le frasi e la risposta
 * dell'agente (il computer finto recita in italiano), i nomi dei file, il titolo di una chat (viene dalla prima richiesta).
 */
const CONTENUTI = [
	'.turno__domanda',
	'.passo__frase',
	'.turno__risposta',
	'.md',
	'.prosa',
	'.allegato__nome',
	'.file-nome',
	// il nome del file nella testata del lettore, in due pezzi per il disegno (c P10, `percorso-v1.8.11`): «alla.AppImage» è un
	// pezzo di «installa.AppImage», non una parola italiana
	'.lettore__nome',
	'.sorgente',
	'.registro__vero',
	// la richiesta della persona, o il suo titolo corto (sotto un punto della linea, nella scheda, nella storia, nel lavoro)
	'.segno__etichetta',
	'.scheda__titolo',
	'.esito__domanda',
	'.storia__domanda',
	'[data-contenuto]'
].join(', ');

/**
 * Ciò che il computer finto fa dire all'AI (`personas/computer.ts`): è in italiano perché le prove recitano una AI che
 * risponde nella lingua della persona, e non è frase dell'interfaccia. Il lettore di schermo le sente (la risposta finita
 * è annunciata), quindi le si trova anche fuori dalle zone dei contenuti.
 */
const COPIONE = [
	'la pagina è pronta',
	'La vedi su http://localhost',
	'Preparo la pagina',
	'Preparo la relazione',
	'Prima di cominciare ti faccio una domanda',
	'Procedo da solo',
	'Ricevuto: «',
	'Ho preparato ',
	'Faccio tutto rosso',
	'la pagina è tutta rossa',
	'Il modulo in inglese lo metto',
	'il modulo in italiano è in',
	// il rifiuto della chiave che il computer finto dà al posto del lato Rust (`provider_set_key`)
	'la chiave non è valida',
	// il rifiuto di un documento che il computer finto dà al posto del lato Rust (`anteprima_word` senza dati)
	"il file non c'è"
];

export interface Traccia {
	tipo: string;
	testo: string;
	dove: string;
	contenuto: boolean;
}

/** Tutto ciò che la persona legge o sente in questo istante: i testi, e gli attributi che il lettore di schermo dice. */
function raccogli(contenuti: string): Traccia[] {
	const fuori: Traccia[] = [];
	const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
	const descrivi = (e: Element) => {
		const pezzi: string[] = [];
		for (let x: Element | null = e, i = 0; x && i < 3; x = x.parentElement, i++) {
			const cls = [...x.classList].slice(0, 2).join('.');
			pezzi.unshift(x.tagName.toLowerCase() + (x.id ? `#${x.id}` : '') + (cls ? `.${cls}` : ''));
		}
		return pezzi.join(' > ');
	};
	const reso = (e: Element) =>
		e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
	const ATTRIBUTI = [
		'aria-label',
		'title',
		'placeholder',
		'alt',
		'aria-description',
		'aria-valuetext',
		'aria-roledescription'
	];
	const tutti = document.body.querySelectorAll('*');
	for (const e of tutti) {
		if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(e.tagName)) continue;
		if (e.closest('svg') && e.tagName !== 'svg') {
			// i titoli dentro un disegno li legge il lettore
			if (e.tagName !== 'title') continue;
		}
		if (!reso(e) && e.tagName !== 'title') continue;
		// dentro il passo di lavoro l'AI scrive la frase, ma il tempo («da 12 s») è dell'interfaccia
		const contenuto = !!e.closest(contenuti) && !e.closest('.passo__tempo');
		for (const a of ATTRIBUTI) {
			const v = e.getAttribute(a);
			if (v && norm(v)) fuori.push({ tipo: a, testo: norm(v), dove: descrivi(e), contenuto });
		}
		let misto = false;
		for (const n of e.childNodes) {
			if (n.nodeType === Node.TEXT_NODE && norm(n.textContent ?? '')) {
				fuori.push({
					tipo: 'testo',
					testo: norm(n.textContent ?? ''),
					dove: descrivi(e),
					contenuto
				});
				misto = true;
			}
		}
		// una frase con un pezzo dentro (`<b>`, `<code>`, un pulsante): si guarda anche intera
		if (misto && e.children.length)
			fuori.push({ tipo: 'frase', testo: norm(e.textContent ?? ''), dove: descrivi(e), contenuto });
	}
	return fuori;
}

interface Voce {
	chiave: string;
	italiano: string;
	/** Dove il testo deve essere tutto uguale. */
	intero: RegExp;
	/** Dove la frase sta dentro un testo più lungo (solo le frasi abbastanza lunghe da non essere un caso). */
	dentro: RegExp | null;
}

const LETTERE_FISSE_MIN = 14;

/** Le voci che in inglese sono diverse dall'italiano: se compaiono in una pagina inglese, quella frase è rimasta italiana. */
const VOCI: Voce[] = (() => {
	const inglesi = new Set(Object.values(EN).map((v) => v.toLowerCase()));
	const voci: Voce[] = [];
	for (const [chiave, italiano] of Object.entries(IT)) {
		if (chiave === '$schema') continue;
		const inglese = EN[chiave];
		if (inglese === italiano) continue;
		// un'identica parola di un'altra voce inglese (un nome, «Chat») non prova niente
		if (inglesi.has(italiano.toLowerCase())) continue;
		const pezzi = italiano.split(/\{[a-zA-Z_][a-zA-Z0-9_]*\}/);
		const nomi = [...italiano.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g)].map((x) => x[1]!);
		const fisse = pezzi.join('').length;
		// una frase fatta quasi solo di pezzi variabili («{a} e {b}») troverebbe qualunque testo: non prova niente
		if (pezzi.length > 1 && pezzi.join('').replace(/[^\p{L}]/gu, '').length < 5) continue;
		// `{n}` è sempre un numero: «{n} documenti» non è il nome di una cartella che finisce con «dei documenti» (#436)
		const corpo = pezzi
			.map((p, i) => {
				const fissa = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
				if (i === pezzi.length - 1) return fissa;
				return fissa + (nomi[i] === 'n' ? '\\d[\\d.,\\s]*' : '.+?');
			})
			.join('');
		voci.push({
			chiave,
			italiano,
			intero: new RegExp(`^${corpo}$`),
			dentro: fisse >= LETTERE_FISSE_MIN ? new RegExp(corpo) : null
		});
	}
	return voci;
})();

/**
 * Parole che in inglese non ci sono e che in italiano compaiono in ogni frase. Un secondo sguardo, fuori dalle voci di
 * `it.json`: prende la frase scritta a mano, il testo che viene da un posto che l'estrazione non ha visto.
 */
const PAROLE_ITALIANE = new Set(
	(
		'della delle dello degli nella nelle nello sono questo questa questi queste perché anche ancora tutti tutto tutte ' +
		'hai puoi vuoi alla alle allo agli dalla dalle sul sulla sulle dei gli che cui più già però così è non con una uno ' +
		'dal nel del sei siamo hanno stato stata fatto fatta nuova nuovo vedi apri chiudi prova riprova scegli'
	).split(' ')
);
// parole che sono anche inglesi o nomi (con, non, una…): fuori dal secondo sguardo se sono sole
const ANCHE_INGLESI = new Set([
	'con',
	'non',
	'una',
	'uno',
	'sei',
	'del',
	'dal',
	'nel',
	'che',
	'cui',
	'prova'
]);

export interface Italiano {
	chiave: string;
	tipo: string;
	testo: string;
	dove: string;
}

/** Fra queste tracce, ciò che è rimasto in italiano. */
function cercaInItaliano(tracce: Traccia[]): { voci: Italiano[]; sospette: Italiano[] } {
	const voci: Italiano[] = [];
	const sospette: Italiano[] = [];
	const viste = new Set<string>();
	for (const t of tracce) {
		if (t.contenuto || COPIONE.some((f) => t.testo.includes(f))) continue;
		const chiave = `${t.tipo}|${t.dove}|${t.testo}`;
		if (viste.has(chiave)) continue;
		viste.add(chiave);
		const v = VOCI.find((x) => x.intero.test(t.testo) || (x.dentro && x.dentro.test(t.testo)));
		if (v) {
			voci.push({ chiave: v.chiave, tipo: t.tipo, testo: t.testo, dove: t.dove });
			continue;
		}
		// il secondo sguardo, solo sui testi (non sulle frasi intere già viste per pezzi); non su ciò che l'AI ha detto e il
		// lettore di schermo legge (`.annunci`), né sulle parole della persona citate fra virgolette (“La pagina dei contatti”)
		if (t.tipo === 'frase' || t.dove.includes('.annunci')) continue;
		const senzaCitazioni = t.testo.replace(/“[^”]*”/g, ' ');
		const parole = senzaCitazioni.toLowerCase().match(/[a-zàèéìòù]+/g) ?? [];
		const italiane = parole.filter((p) => PAROLE_ITALIANE.has(p));
		const forti = italiane.filter((p) => !ANCHE_INGLESI.has(p));
		if (forti.length || italiane.length >= 2)
			sospette.push({ chiave: 'sospetta', tipo: t.tipo, testo: t.testo, dove: t.dove });
	}
	return { voci, sospette };
}

/** Ciò che in questa pagina è rimasto in italiano. */
export async function frasiInItaliano(
	page: Page
): Promise<{ voci: Italiano[]; sospette: Italiano[] }> {
	return cercaInItaliano(await page.evaluate(raccogli, CONTENUTI));
}

/**
 * Lo stesso sguardo su testi che non stanno nella pagina: la notifica del sistema che parte, ciò che si legge ad alta voce,
 * un testo che il lato Rust restituisce. `luogo` dice dov'erano.
 */
export async function controllaITesti(_page: Page, luogo: string, testi: string[]): Promise<void> {
	if (LINGUA === 'it') return;
	const { voci } = cercaInItaliano(
		testi.map((testo) => ({ tipo: 'testo', testo, dove: luogo, contenuto: false }))
	);
	expect(
		voci.map((v) => `${v.chiave} · «${v.testo}»`),
		`${luogo}: frasi rimaste in italiano`
	).toEqual([]);
}

// ───────────────────────────── (c) niente di tagliato ─────────────────────────────

export interface Tagliato {
	cosa: string;
	dove: string;
	testo: string;
	misura: string;
}

/** Ciò che in questo istante è più largo del suo riquadro, coperto dal suo bordo o chiuso dai puntini. */
function tagliato(): Tagliato[] {
	const fuori: Tagliato[] = [];
	const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
	const descrivi = (e: Element) => {
		const pezzi: string[] = [];
		for (let x: Element | null = e, i = 0; x && i < 3; x = x.parentElement, i++) {
			const cls = [...x.classList].slice(0, 2).join('.');
			pezzi.unshift(x.tagName.toLowerCase() + (x.id ? `#${x.id}` : '') + (cls ? `.${cls}` : ''));
		}
		return pezzi.join(' > ');
	};
	const reso = (e: Element) => {
		if (!e.getClientRects().length) return false;
		const s = getComputedStyle(e);
		if (s.visibility === 'hidden') return false;
		// uno che sta entrando o uscendo e non si vede ancora/più non conta
		return !e.closest('[inert]') || !!e.closest('dialog[open], [role=dialog]');
	};
	/** Il primo antenato che taglia in orizzontale (o la finestra). */
	const taglia = (e: Element): Element | null => {
		for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) {
			const ox = getComputedStyle(x).overflowX;
			if (ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll') return x;
		}
		return null;
	};
	const vista = { l: 0, r: innerWidth };
	const visti = new Set<Element>();
	for (const e of document.body.querySelectorAll('*')) {
		if (
			['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'PATH'].includes(e.tagName.toUpperCase())
		)
			continue;
		if (!reso(e)) continue;
		// il testo che si legge solo con il lettore di schermo (1×1 px, ritagliato) non ha una forma da guardare
		const q = e.getBoundingClientRect();
		if ((q.width <= 2 && q.height <= 2) || e.closest('.solo-lettore')) continue;
		const proprio = [...e.childNodes].some(
			(n) => n.nodeType === Node.TEXT_NODE && norm(n.textContent ?? '')
		);
		if (!proprio) continue;
		const testo = norm(e.textContent ?? '').slice(0, 80);
		const s = getComputedStyle(e);
		const aggiungi = (cosa: string, misura: string) => {
			if (visti.has(e)) return;
			visti.add(e);
			fuori.push({ cosa, dove: descrivi(e), testo, misura });
		};
		// 1) i puntini: un riquadro che ha tagliato il suo testo. Il browser disegna i puntini appena il testo supera il riquadro,
		// anche di meno di un pixel (un elemento che si restringe con `flex-shrink` ne perde una frazione: «index.html» diventava
		// «index.ht…» con scrollWidth 80 e clientWidth 79, e `+ 1` non lo vedeva): si misura il testo vero, in frazioni di pixel
		if (s.textOverflow === 'ellipsis') {
			const vero = document.createRange();
			vero.selectNodeContents(e);
			const largoTesto = vero.getBoundingClientRect().width;
			const largoRiquadro =
				e.getBoundingClientRect().width -
				(parseFloat(s.paddingLeft) || 0) -
				(parseFloat(s.paddingRight) || 0) -
				(parseFloat(s.borderLeftWidth) || 0) -
				(parseFloat(s.borderRightWidth) || 0);
			if (e.scrollWidth > e.clientWidth + 1 || largoTesto > largoRiquadro + 0.05)
				aggiungi(
					'puntini',
					`${e.scrollWidth > e.clientWidth + 1 ? `${e.scrollWidth} > ${e.clientWidth}` : `${Math.round(largoTesto * 100) / 100} > ${Math.round(largoRiquadro * 100) / 100}`}`
				);
		}
		// 2) un riquadro che taglia (hidden/clip) e ha più testo di quanto ne mostri
		const taglio =
			['hidden', 'clip'].includes(s.overflowX) || ['hidden', 'clip'].includes(s.overflowY);
		if (taglio && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
			aggiungi('tagliato-di-lato', `${e.scrollWidth} > ${e.clientWidth}`);
		if (
			['hidden', 'clip'].includes(s.overflowY) &&
			e.clientHeight > 0 &&
			e.scrollHeight > e.clientHeight + 1 &&
			s.getPropertyValue('-webkit-line-clamp') !== 'none'
		)
			aggiungi('righe-tagliate', `${e.scrollHeight} > ${e.clientHeight}`);
		// 3) il testo, dove sta davvero, oltre il bordo di chi lo contiene o della finestra
		const intervallo = document.createRange();
		for (const n of e.childNodes) {
			if (n.nodeType !== Node.TEXT_NODE || !norm(n.textContent ?? '')) continue;
			intervallo.selectNodeContents(n);
			const b = intervallo.getBoundingClientRect();
			if (!b.width) continue;
			const t = taglia(e);
			const box = t ? t.getBoundingClientRect() : null;
			const l = Math.max(vista.l, box ? box.left : vista.l);
			const r = Math.min(vista.r, box ? box.right : vista.r);
			if (b.right > r + 1 || b.left < l - 1) {
				// un elenco che scorre di lato non taglia: la persona lo scorre
				if (t && ['auto', 'scroll'].includes(getComputedStyle(t).overflowX)) continue;
				aggiungi(
					'oltre-il-bordo',
					`testo ${Math.round(b.left)}–${Math.round(b.right)}, bordo ${Math.round(l)}–${Math.round(r)}`
				);
			}
		}
		// 3b) un'ora («12:27 PM») che va a capo in mezzo: le colonne delle ore sono larghe per «10:42», e in inglese l'ora è più lunga.
		// Lo spazio fra l'ora e «PM» può essere comune o non separabile (U+00A0, `chat/ore.ts`): la prova li guarda tutti e due, così
		// se qualcuno torna allo spazio comune, o la colonna si restringe, cade (anche l'ora che esce dalla sua colonna cade: 3)
		for (const n of e.childNodes) {
			if (n.nodeType !== Node.TEXT_NODE) continue;
			const ore = (n.textContent ?? '').matchAll(/\d{1,2}:\d{2}(?::\d{2})?[ \u00a0\u202f]?[AP]M/g);
			for (const o of ore) {
				const r = document.createRange();
				r.setStart(n, o.index);
				r.setEnd(n, o.index + o[0].length);
				const righe = new Set([...r.getClientRects()].map((x) => Math.round(x.top / 4)));
				if (righe.size > 1) aggiungi('ora-spezzata', `«${o[0]}» su ${righe.size} righe`);
			}
		}
		// 4) un pulsante, un'etichetta, una voce di menu: il testo più largo del riquadro anche se non taglia.
		// L'ora in fondo alla frase di una scheda (v1.8.41, #354) sporge di proposito di `--s-2` (margine negativo): è il disegno, perché
		// le ore di tutte le schede stiano sullo stesso bordo; ciò che sporge è dentro il riempimento della scheda, non è tagliato.
		const sporgenza = (() => {
			const ora = e.querySelector(':scope > time.ora');
			return ora ? -Math.min(0, parseFloat(getComputedStyle(ora).marginInlineEnd) || 0) : 0;
		})();
		if (
			s.display !== 'inline' &&
			s.overflowX === 'visible' &&
			e.clientWidth > 0 &&
			e.scrollWidth - sporgenza > e.clientWidth + 1 &&
			s.whiteSpace !== 'pre' &&
			!e.closest('pre, code')
		)
			aggiungi('esce-dal-riquadro', `${e.scrollWidth} > ${e.clientWidth}`);
	}
	// 5) un gruppo di scelte (le opzioni di un controllo a segmenti, le schede) che va a capo su più righe: in inglese le
	// etichette sono più lunghe, e un controllo disegnato in fila si spezza
	for (const g of document.body.querySelectorAll('[role=radiogroup], [role=tablist]')) {
		if (!reso(g)) continue;
		const figli = [...g.querySelectorAll('[role=radio], [role=tab]')].filter(reso);
		if (figli.length < 2) continue;
		const righe = new Set(figli.map((f) => Math.round(f.getBoundingClientRect().top / 6)));
		// una colonna di scelte (una sotto l'altra, ciascuna sulla sua riga) è il disegno; si spezza una fila: due scelte
		// o più sulla stessa riga e altre su una riga sotto
		const perRiga = new Map<number, number>();
		for (const f of figli) {
			const r = Math.round(f.getBoundingClientRect().top / 6);
			perRiga.set(r, (perRiga.get(r) ?? 0) + 1);
		}
		if (righe.size > 1 && Math.max(...perRiga.values()) > 1)
			fuori.push({
				cosa: 'gruppo-su-più-righe',
				dove: descrivi(g),
				testo: figli
					.map((f) => norm(f.textContent ?? ''))
					.join(' | ')
					.slice(0, 80),
				misura: `${figli.length} scelte su ${righe.size} righe`
			});
	}
	return fuori;
}

/**
 * I tagli che la prova conosce, ciascuno con la sua ragione. `dove` è un frammento dell'indirizzo che `tagliato()` dà,
 * `cosa` il genere, `testo` (se c'è) il testo tagliato. Solo un taglio NUOVO fa cadere la prova.
 *  - `voluto`: c'è anche in italiano e il disegno lo vuole (un nome lungo di cartella o di file si chiude coi puntini);
 *  - `da-correggere`: è un difetto di spazio dell'inglese, trovato dalla prova e riferito con la sua foto (resoconto del
 *    terzo passo di #383); finché non si decide che farne l'elenco lo tiene fuori dal rosso, e `controllaLaLingua` lo
 *    ricorda a fine giro (`noteUsate`). Quando il difetto è corretto la riga si toglie.
 * Per trovarli si lancia la prova anche in italiano (`INGLESE_LINGUA=it INGLESE_RAPPORTO=1`) e si confrontano gli elenchi.
 */
export const NOTI: {
	dove: RegExp;
	cosa?: string;
	testo?: RegExp;
	tipo: 'voluto' | 'da-correggere';
	ragione: string;
}[] = [
	{
		dove: /lettore__dove/,
		cosa: 'puntini',
		tipo: 'voluto',
		ragione:
			'La cartella del progetto nell’intestazione del lettore: il suo nome è di chi lo ha scelto e, se è lungo, si chiude coi puntini (anche in italiano)'
	},
	{
		dove: /lettore__nome-inizio/,
		cosa: 'puntini',
		tipo: 'voluto',
		ragione:
			'Il nome di un file lungo nell’intestazione del lettore si chiude coi puntini, a metà: l’inizio si accorcia e la fine (gli ultimi quattro caratteri e l’estensione) resta intera, in ogni lingua (il file è di chi lo ha scritto). Un nome breve non si accorcia mai: prima si accorcia la cartella (c P10, `percorso-v1.8.11`, provato da `e2e/aspetto/nome-file-testata.spec.ts`)'
	},
	{
		dove: /\.fornitori\b/,
		cosa: 'gruppo-su-più-righe',
		tipo: 'voluto',
		ragione:
			'I fornitori delle chiavi (Anthropic, OpenAI, Google…) sono una griglia che va a capo per disegno, in ogni lingua (sono nomi propri)'
	}
];

/** Le righe di `NOTI` da correggere che la prova ha incontrato in questo giro (si dicono a fine prova). */
export const noteUsate = new Set<string>();

/** Tutto ciò che è tagliato adesso, anche ciò che `NOTI` conosce. */
export const trovaITagli = (page: Page): Promise<Tagliato[]> => page.evaluate(tagliato);

/** Ciò che è tagliato e `NOTI` non conosce: è questo che fa cadere la prova. */
export async function tagliCheCadono(page: Page): Promise<Tagliato[]> {
	const t = await trovaITagli(page);
	return t.filter((x) => {
		const nota = NOTI.find(
			(n) =>
				n.dove.test(x.dove) && (!n.cosa || n.cosa === x.cosa) && (!n.testo || n.testo.test(x.testo))
		);
		if (nota?.tipo === 'da-correggere') noteUsate.add(`${x.cosa} · ${nota.ragione}`);
		return !nota;
	});
}

// ───────────────────────────── tutto insieme ─────────────────────────────

/** Le foto: dove le chiede chi lancia la prova (`INGLESE_FOTO`), altrimenti in `screenshot-app-test/inglese/`. */
export const CARTELLA_FOTO =
	process.env.INGLESE_FOTO || resolve(import.meta.dirname, '../../../screenshot-app-test/inglese');

export async function foto(page: Page, nome: string): Promise<void> {
	if (LINGUA === 'it') return;
	mkdirSync(CARTELLA_FOTO, { recursive: true });
	await page.screenshot({ path: resolve(CARTELLA_FOTO, `${nome}.png`) });
}

/** Aspetta che entrate e uscite siano finite: il testo di un menu che sfuma a metà non è quello che si legge. */
export async function aPassaggiFiniti(page: Page): Promise<void> {
	await page.evaluate(async () => {
		for (let i = 0; i < 20; i++) {
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
			const inCorsa = document
				.getAnimations()
				.filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
			if (!inCorsa.length) return;
			await Promise.race([
				Promise.all(inCorsa.map((a) => a.finished.catch(() => undefined))),
				new Promise((r) => setTimeout(r, 1000))
			]);
		}
	});
}

/** Il rapporto di questa prova: i luoghi guardati, e ciò che è stato trovato (lo legge chi riferisce). */
export const rapporto: { luogo: string; sospette: Italiano[] }[] = [];

/**
 * Le tre cose in un luogo: la lingua della pagina, nessuna frase italiana, niente di tagliato. `luogo` dice dove siamo, per il
 * messaggio. Le frasi «sospette» (il secondo sguardo) non fanno cadere la prova: si riferiscono.
 */
export async function controllaLaLingua(page: Page, luogo: string): Promise<void> {
	await aPassaggiFiniti(page);
	await expect(page.locator('html'), `${luogo}: <html lang>`).toHaveAttribute('lang', LINGUA);
	const { voci, sospette } =
		LINGUA === 'it' ? { voci: [], sospette: [] } : await frasiInItaliano(page);
	if (sospette.length) rapporto.push({ luogo, sospette });
	const italiane = voci.map((v) => `${v.chiave} · ${v.tipo} · «${v.testo}» · ${v.dove}`);
	const diLato = await page.evaluate(
		() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
	);
	const t = await tagliCheCadono(page);
	const tagli = t.map((x) => `${x.cosa} · «${x.testo}» · ${x.misura} · ${x.dove}`);
	// `INGLESE_RAPPORTO=1`: non cade al primo difetto, li raccoglie tutti (per giudicare ciò che si trova)
	if (process.env.INGLESE_RAPPORTO) {
		for (const x of italiane) trovati.push(`${luogo}: IN ITALIANO ${x}`);
		// in rapporto anche ciò che NOTI conosce, con la sua marca: serve a confrontare l'inglese con l'italiano
		for (const x of await trovaITagli(page))
			trovati.push(
				`${luogo}: TAGLIATO ${x.cosa} · «${x.testo}» · ${x.misura} · ${x.dove}${tagli.some((y) => y.includes(x.dove) && y.startsWith(x.cosa)) ? '' : ' [NOTO]'}`
			);
		if (diLato) trovati.push(`${luogo}: PAGINA DI LATO`);
		return;
	}
	expect(italiane, `${luogo}: frasi rimaste in italiano`).toEqual([]);
	expect(diLato, `${luogo}: la pagina scorre di lato`).toBe(false);
	expect(tagli, `${luogo}: testo tagliato o fuori dal suo riquadro`).toEqual([]);
}

/** Ciò che `INGLESE_RAPPORTO=1` ha trovato, un difetto per riga. */
export const trovati: string[] = [];
