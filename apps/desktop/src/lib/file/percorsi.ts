/**
 * I file nominati nelle risposte (#376): riconoscere un percorso dove l'AI lo scrive.
 *
 * Le AI li scrivono in tre modi: come link markdown (Antigravity: `[relazione.docx](file:///…/relazione.docx)`), in
 * codice inline (Claude: `` `src/app.ts:42` ``) o nel testo («ho scritto index.html»). Qui si riconosce soltanto la
 * forma; se il file esiste davvero, e dove, lo dice il lato Rust (`files_trova`). Così un nome che sembra un file ma non
 * c'è non diventa mai un link.
 *
 * Funzioni pure: nessun accesso al disco, nessun DOM.
 */

/** Un file nominato: il percorso come lo si passa al lato Rust (assoluto o relativo alla cartella) e la riga, se c'è. */
export interface Percorso {
	percorso: string;
	riga?: number;
}

/** Una lettera di unità di Windows in testa: `C:\…` o `C:/…`. */
const UNITA = /^[A-Za-z]:[\\/]/;
/** Uno schema d'indirizzo (`https:`, `mailto:`…): non è un file. Senza il punto: `rigenera.sh:3` è un file alla riga 3. */
const SCHEMA = /^[A-Za-z][A-Za-z0-9+-]*:/;
/** La riga in coda: `:42`, `:42:7`, `#L42`, `#L42-L50`, `#L42C3`. */
const RIGA = /(?::(\d+)(?::\d+)?|#L(\d+)(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/;
/** Un'estensione con almeno una lettera (`1.2.3` non è un file). */
const ESTENSIONE = /\.[A-Za-z][A-Za-z0-9]{0,9}$/;

function staccaRiga(s: string): Percorso {
	const m = RIGA.exec(s);
	if (!m) return { percorso: s };
	const riga = Number(m[1] ?? m[2]);
	const percorso = s.slice(0, m.index);
	return riga > 0 ? { percorso, riga } : { percorso };
}

function decodifica(s: string): string {
	try {
		return decodeURIComponent(s);
	} catch {
		return s;
	}
}

/** Da `file:///home/a/b.docx` a `/home/a/b.docx`; da `file:///C:/x` a `C:/x`. */
function daFileUrl(url: string): string {
	let resto = url.replace(/^file:\/\//i, '');
	if (/^localhost\//i.test(resto)) resto = resto.slice('localhost'.length);
	resto = decodifica(resto);
	if (/^\/[A-Za-z]:[\\/]/.test(resto)) resto = resto.slice(1);
	return resto;
}

/**
 * Il percorso di un link (l'`href` di un `<a>`, o la destinazione di un link markdown). `null` se è un indirizzo web
 * (`https:`, `mailto:`…), un'ancora della pagina o vuoto.
 */
export function percorsoDaLink(href: string): Percorso | null {
	let s = href.trim();
	if (!s || s.startsWith('#')) return null;
	if (/^file:/i.test(s)) s = daFileUrl(s);
	else if (SCHEMA.test(s) && !UNITA.test(s)) return null;
	else s = decodifica(s);
	if (/^\/[A-Za-z]:[\\/]/.test(s)) s = s.slice(1);
	const p = staccaRiga(s);
	p.percorso = p.percorso.replace(/^\.\/+/, '');
	return p.percorso ? p : null;
}

/**
 * Il percorso scritto in un testo (codice inline o parola del testo): più severo di un link, perché nessuno ha detto che
 * è un file. Serve una barra o un'estensione, niente spazi, niente caratteri che un nome di file non ha.
 */
export function percorsoDaTesto(testo: string): Percorso | null {
	const s = testo.trim().replace(/^["'(<[]+|["')>\],;]+$/g, '');
	if (!s || s.length > 260 || /\s/.test(s) || /[*?<>|"]/.test(s)) return null;
	if (s.startsWith('~') || s.startsWith('-')) return null;
	if (/^file:/i.test(s)) return percorsoDaLink(s);
	const p = staccaRiga(s);
	if (SCHEMA.test(p.percorso) && !UNITA.test(p.percorso)) return null;
	const nudo = p.percorso.replace(/^\.\/+/, '');
	const nome = nudo.split(/[\\/]/).pop() ?? '';
	if (!nome || nome === '.' || nome === '..' || /^(e\.g|i\.e)$/i.test(nudo)) return null;
	// `src/app.ts`, `index.html`, `.env`; non `1.2.3`, non `e.g`
	const sembraFile = ESTENSIONE.test(nome) || /^\.[A-Za-z]/.test(nome) || /[\\/]/.test(nudo);
	if (!sembraFile) return null;
	return p.riga ? { percorso: nudo, riga: p.riga } : { percorso: nudo };
}

/**
 * Le parole del testo che sembrano percorsi: relativi (`src/app.ts`, `./a/b.md`), assoluti (`/home/…/x.docx`), di
 * Windows (`C:\…\x.docx`), con la riga. Ritorna i pezzi con la loro posizione, per poterli trasformare in link.
 */
const IN_TESTO =
	/(?<![\w/.~:@\\-])((?:[A-Za-z]:[\\/]|\.{1,2}\/|\/)?(?:[\w@+-][\w@.+-]*[\\/])*[\w@+-][\w@.+-]*\.[A-Za-z][A-Za-z0-9]{0,9}(?::\d+(?::\d+)?|#L\d+(?:-L?\d+)?)?)(?![\w/\\])/g;

export function percorsiInUnTesto(
	testo: string
): { inizio: number; fine: number; percorso: Percorso }[] {
	const out: { inizio: number; fine: number; percorso: Percorso }[] = [];
	for (const m of testo.matchAll(IN_TESTO)) {
		const pezzo = m[1] ?? '';
		const p = percorsoDaTesto(pezzo);
		if (p) out.push({ inizio: m.index, fine: m.index + pezzo.length, percorso: p });
	}
	return out;
}

/** Le righe fuori dai recinti di codice (```), con l'indice: nel codice d'esempio i percorsi non sono link. */
function righeFuoriDalCodice(md: string): { riga: string; dentro: boolean }[] {
	let dentro = false;
	return md.split('\n').map((riga) => {
		if (/^\s*(`{3,}|~{3,})/.test(riga)) {
			dentro = !dentro;
			return { riga, dentro: true };
		}
		return { riga, dentro };
	});
}

const LINK_MD = /\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)/g;
const AUTOLINK_FILE = /<(file:\/\/[^>\s]+)>/gi;
const CODICE_INLINE = /`([^`\n]+)`/g;

/**
 * Tutti i file nominati in un testo markdown, senza doppioni, nell'ordine in cui compaiono: i link, il codice inline e le
 * parole che sembrano percorsi. Non guarda dentro i recinti di codice.
 */
export function percorsiNominati(md: string): Percorso[] {
	const visti = new Map<string, Percorso>();
	const aggiungi = (p: Percorso | null) => {
		if (!p) return;
		const chiave = `${p.percorso}\u0000${p.riga ?? ''}`;
		if (!visti.has(chiave)) visti.set(chiave, p);
	};
	for (const { riga, dentro } of righeFuoriDalCodice(md)) {
		if (dentro) continue;
		let resto = riga;
		for (const m of riga.matchAll(LINK_MD)) {
			aggiungi(percorsoDaLink((m[2] ?? '').replace(/^<|>$/g, '')));
			resto = resto.replace(m[0], ' ');
		}
		for (const m of riga.matchAll(AUTOLINK_FILE)) {
			aggiungi(percorsoDaLink(m[1] ?? ''));
			resto = resto.replace(m[0], ' ');
		}
		for (const m of resto.matchAll(CODICE_INLINE)) {
			aggiungi(percorsoDaTesto(m[1] ?? ''));
			resto = resto.replace(m[0], ' ');
		}
		for (const { percorso } of percorsiInUnTesto(resto)) aggiungi(percorso);
	}
	return [...visti.values()];
}

/**
 * Il markdown pronto per micromark. micromark lascia negli `href` solo `http(s)`, `mailto`, `irc(s)`, `xmpp`: un link
 * `file://` diventava `href=""`, visibile ma morto (#376). Qui la destinazione `file://…` diventa il percorso nudo, che
 * micromark tiene (`/home/…`, e `/C:/…` per Windows: la barra davanti fa sì che `C:` non sembri uno schema). Gli schemi
 * pericolosi (`javascript:`…) non si toccano: micromark continua a scartarli.
 */
export function preparaPercorsi(md: string): string {
	if (!/file:/i.test(md)) return md;
	return righeFuoriDalCodice(md)
		.map(({ riga, dentro }) => {
			if (dentro) return riga;
			return riga
				.replace(LINK_MD, (tutto, testo: string, dest: string) => {
					const nuda = dest.replace(/^<|>$/g, '');
					if (!/^file:/i.test(nuda)) return tutto;
					return `[${testo}](<${perHref(nuda)}>)`;
				})
				.replace(AUTOLINK_FILE, (_t, url: string) => `[${url}](<${perHref(url)}>)`);
		})
		.join('\n');
}

/** L'`href` di un file per micromark: il percorso con la riga, codificato quanto basta. */
function perHref(fileUrl: string): string {
	const [senza, ancora] = fileUrl.split('#');
	let p = daFileUrl(senza ?? '');
	if (UNITA.test(p)) p = `/${p}`;
	return encodeURI(p).replace(/[<>]/g, encodeURIComponent) + (ancora ? `#${ancora}` : '');
}

// ---------- Il nome di un file in due pezzi (testata del lettore, c P10) ----------

/** Quanti caratteri prima dell'estensione restano visibili quando il nome del file si taglia a metà. */
export const CODA_NOME = 4;

/** I caratteri come li vede chi legge (gruppi di grafemi), dove il motore sa farlo; altrimenti i punti di codice. */
function caratteri(testo: string): string[] {
	const Segmentatore = (
		Intl as unknown as {
			Segmenter?: new (
				lingue?: string,
				opzioni?: { granularity: 'grapheme' }
			) => { segment: (t: string) => Iterable<{ segment: string }> };
		}
	).Segmenter;
	if (!Segmentatore) return Array.from(testo);
	return Array.from(
		new Segmentatore(undefined, { granularity: 'grapheme' }).segment(testo),
		(x) => x.segment
	);
}

/**
 * Il nome di un file in due pezzi per la testata del lettore (design system `percorso-v1.8.11`, c P10): l'inizio, che si
 * accorcia con i puntini solo se il nome da solo non sta nello spazio, e la fine, che resta sempre intera: gli ultimi
 * {@link CODA_NOME} caratteri prima dell'estensione e l'estensione («2026-08-11 Sardegna 04.jpg» → «2026-08-11 Sardegn» e
 * «a 04.jpg»). `inizio + fine` è sempre il nome intero. Si conta per caratteri veri: un'emoji, o una lettera con
 * l'accento scritto a parte, non si spezzano a metà.
 */
export function dividiNome(nome: string): { inizio: string; fine: string } {
	const punto = nome.lastIndexOf('.');
	const radice = punto > 0 ? nome.slice(0, punto) : nome;
	const estensione = punto > 0 ? nome.slice(punto) : '';
	const fine = caratteri(radice).slice(-CODA_NOME).join('') + estensione;
	return { inizio: nome.slice(0, nome.length - fine.length), fine };
}
