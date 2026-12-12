/**
 * Word nel Risultato (#388): l'uscita di docx-preview **non è sanificata** (la sua licenza e il suo README lo dicono: è un
 * disegnatore, non un filtro), e il documento è di chiunque. Tre difese, ciascuna sufficiente da sola contro uno script:
 *
 * 1. **L'elenco di ciò che passa** (qui): del disegno di docx-preview si tengono solo i tag di testo e di tabella, e di ogni
 *    tag solo pochi attributi. Un collegamento perde il suo indirizzo (il testo resta, e non è un link: per seguirlo si
 *    apre il documento con il programma del computer); un'immagine passa solo come `data:` di un formato che il browser
 *    disegna; disegni vettoriali (`<svg>`), moduli, cornici, script, `<style>` dentro il testo: via. Gli stili in riga e i
 *    fogli di stile perdono ogni `url(…)`, `@import` e `@font-face`.
 * 2. **Una cornice isolata**: il testo non entra nella pagina dell'app ma in un `<iframe sandbox="">` (senza `allow-scripts`
 *    né `allow-same-origin`: niente script, origine opaca, niente moduli, niente finestre, niente navigazione) con `srcdoc`.
 * 3. **Una CSP dentro la cornice**: `default-src 'none'`, solo immagini `data:` e stili in riga: nessuna rete, nessuno script.
 */

/** Ciò che la cornice può caricare: niente rete, niente script, immagini già dentro il testo. */
export const CSP_CORNICE = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";

/** Gli attributi della cornice: vuoto = tutto vietato. */
export const SANDBOX_CORNICE = '';

const TAG_AMMESSI = new Set([
	'a',
	'abbr',
	'article',
	'aside',
	'b',
	'bdi',
	'bdo',
	'blockquote',
	'br',
	'caption',
	'cite',
	'code',
	'col',
	'colgroup',
	'dd',
	'del',
	'div',
	'dl',
	'dt',
	'em',
	'figcaption',
	'figure',
	'footer',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'header',
	'hr',
	'i',
	'img',
	'ins',
	'li',
	'mark',
	'ol',
	'p',
	'pre',
	's',
	'section',
	'small',
	'span',
	'strong',
	'sub',
	'sup',
	'table',
	'tbody',
	'td',
	'tfoot',
	'th',
	'thead',
	'tr',
	'u',
	'ul'
]);

/** Di un tag si tiene il contenuto ma non il tag: un `<font>` o un `<center>` diventano il loro testo. */
const SOLO_CONTENUTO = new Set([
	'font',
	'center',
	'big',
	'tt',
	'nobr',
	'label',
	'summary',
	'details',
	'main',
	'nav'
]);

const ATTRIBUTI_AMMESSI = new Set([
	'class',
	'style',
	'colspan',
	'rowspan',
	'alt',
	'width',
	'height',
	'lang',
	'dir',
	'align',
	'valign'
]);

/** Le immagini che il browser sa disegnare dentro `<img>`: `data:` e niente altro (l'SVG in `<img>` non esegue script, ma non serve). */
const IMMAGINE_DATA = /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;

/** Quanti elementi al massimo si tengono: oltre, il documento si tronca (e lo si dice). */
export const ELEMENTI_MAX = 40_000;

/** Un valore di stile in riga senza ciò che esce dalla pagina: ogni dichiarazione con `url(`, `expression(`, `@import`, `behavior`. */
export function sanificaStile(stile: string): string {
	return stile
		.split(';')
		.filter(
			(d) =>
				d.trim() &&
				!/url\s*\(|expression\s*\(|@import|behavio(?:u)?r\s*:|javascript:|-moz-binding/i.test(d)
		)
		.map((d) => d.trim().replace(/</g, '\\3c '))
		.join('; ');
}

/** Un foglio di stile (i CSS che docx-preview scrive): via `@import`, `@font-face`, e ogni `url(…)`. */
export function sanificaCss(css: string): string {
	return (
		css
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/@import[^;{]*;?/gi, '')
			.replace(/@font-face\s*\{[^}]*\}/gi, '')
			.replace(/@charset[^;]*;/gi, '')
			.replace(/url\s*\([^)]*\)/gi, 'none')
			.replace(/expression\s*\(/gi, 'none(')
			.replace(/-moz-binding\s*:[^;}]*/gi, '')
			.replace(/behavio(?:u)?r\s*:[^;}]*/gi, '')
			// un `<` non esce mai dal suo `<style>` (`</style>` non può nascere): dentro una stringa CSS vale `\3c `
			.replace(/</g, '\\3c ')
	);
}

export interface Sanificato {
	/** Il testo e le tabelle, pronti per il corpo della cornice. */
	html: string;
	/** Il documento è stato troncato: aveva più di `ELEMENTI_MAX` elementi. */
	troncato: boolean;
}

/**
 * Copia in un albero nuovo solo ciò che passa. Non si ripulisce l'albero di docx-preview: se ne **costruisce** un altro,
 * così ciò che non si è previsto non c'è.
 */
export function sanifica(origine: Node, massimo = ELEMENTI_MAX): Sanificato {
	const doc = document.implementation.createHTMLDocument('');
	const radice = doc.createElement('div');
	let conta = 0;
	let troncato = false;

	function copia(da: Node, a: Node): void {
		for (const figlio of Array.from(da.childNodes)) {
			if (troncato) return;
			if (figlio.nodeType === Node.TEXT_NODE) {
				a.appendChild(doc.createTextNode(figlio.textContent ?? ''));
				continue;
			}
			if (figlio.nodeType !== Node.ELEMENT_NODE) continue;
			const el = figlio as Element;
			// solo l'HTML: un `<svg>`, un `<math>` o un elemento di un altro spazio dei nomi non passa, con tutto il suo contenuto
			if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
			const tag = el.localName;
			if (SOLO_CONTENUTO.has(tag)) {
				copia(el, a);
				continue;
			}
			if (!TAG_AMMESSI.has(tag)) continue;
			if (++conta > massimo) {
				troncato = true;
				return;
			}
			// un collegamento non è più un link: resta il testo (con il suo stile)
			const nuovo = doc.createElement(tag === 'a' ? 'span' : tag);
			for (const attr of Array.from(el.attributes)) {
				const nome = attr.name.toLowerCase();
				if (tag === 'img' && nome === 'src') {
					if (IMMAGINE_DATA.test(attr.value.trim())) nuovo.setAttribute('src', attr.value.trim());
				} else if (nome === 'style') {
					const s = sanificaStile(attr.value);
					if (s) nuovo.setAttribute('style', s);
				} else if (ATTRIBUTI_AMMESSI.has(nome) && !/^javascript:/i.test(attr.value.trim())) {
					nuovo.setAttribute(nome, attr.value);
				}
			}
			// un'immagine senza un'origine che passa non è un'immagine
			if (tag === 'img' && !nuovo.hasAttribute('src')) continue;
			if (tag === 'img') nuovo.setAttribute('alt', nuovo.getAttribute('alt') ?? '');
			a.appendChild(nuovo);
			copia(el, nuovo);
		}
	}
	copia(origine, radice);
	return { html: radice.innerHTML, troncato };
}

/** Un testo dentro un attributo o uno stile non esce dai suoi apici. */
const incolonna = (v: string) => v.replace(/[^\w\s,.'"-]/g, '');

export interface StileCornice {
	/** Il colore della pagina e del testo, e il carattere di ripiego: arrivano dai token dell'app. */
	fondo: string;
	testo: string;
	carattere: string;
	/** Lo spazio dal bordo, in pixel di schermo. */
	margine: number;
	/** Il colore della barra di scorrimento della cornice (token dell'app): sottile e discreta come quella del file, non la barra
	 *  grigia con le frecce del sistema (revisione estetica, c P13). */
	barra?: string;
}

/** La pagina della cornice: la CSP, lo stile di base, i fogli del documento (ripuliti) e il suo testo (già ripulito). */
export function paginaDellaCornice(corpo: string, fogli: string[], s: StileCornice): string {
	const carattere = incolonna(s.carattere);
	const colore = (v: string) => v.replace(/[^#\w(),.\s%-]/g, '');
	// il carattere di ripiego dopo ogni `font-family`: i caratteri di Word (Calibri…) su Linux spesso non ci sono
	const dopoCarattere = (css: string) =>
		css.replace(
			/font-family\s*:\s*([^;}]+)/gi,
			(_, f: string) => `font-family: ${f.trim()}, ${carattere}`
		);
	return (
		'<!doctype html><html lang="it"><head><meta charset="utf-8">' +
		`<meta http-equiv="Content-Security-Policy" content="${CSP_CORNICE}">` +
		`<style>html,body{margin:0;padding:0;background:${colore(s.fondo)};color:${colore(s.testo)}}` +
		(s.barra ? `html{scrollbar-width:thin;scrollbar-color:${colore(s.barra)} transparent}` : '') +
		`body{padding:${Math.max(0, Math.round(s.margine))}px;font:16px/1.5 ${carattere};overflow-wrap:anywhere}` +
		'img{max-width:100%;height:auto}table{border-collapse:collapse;max-width:100%}' +
		'section,article{display:block;width:auto!important;min-height:0!important;padding:0!important;margin:0!important;box-shadow:none!important}</style>' +
		fogli.map((f) => `<style>${dopoCarattere(sanificaCss(f))}</style>`).join('') +
		`</head><body>${corpo}</body></html>`
	);
}
