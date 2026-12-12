/**
 * Il cercatore delle frasi scritte a mano (#383): ogni frase che la persona legge sta in `messages/it.json` e il codice la
 * dice con `m.chiave()`. Questo modulo legge il sorgente di un componente o di un modulo e dice dove c'è, invece, un
 * testo italiano scritto dentro il codice. Non gira nell'app: lo usa `tests/niente-frasi-a-mano.test.ts`. Non ha
 * dipendenze (solo stringhe), quindi lo si può importare anche da uno script Node per provarlo su un albero vecchio.
 *
 * Che cosa trova:
 *  - nei componenti Svelte, il testo fra i tag (`<button>Chiudi</button>`), gli attributi che la persona legge o sente
 *    (`aria-label`, `title`, `placeholder`, `alt`… con un testo scritto lì), e le proprietà dei componenti che hanno un
 *    testo italiano (`<Campo etichetta="Cerca nei file" />`);
 *  - nel codice (moduli `.ts` e blocchi `<script>`), ogni stringa che ha l'aria di una frase italiana: ha le virgolette
 *    «», una vocale accentata, due o più parole con una parola italiana tipica (articoli, preposizioni, verbi di uso
 *    comune), oppure è identica a una voce di `messages/it.json` (una frase già estratta e poi riscritta a mano);
 *  - le regex con parole italiane (`/^(abbonamento|account)\b/`): sono il modo in cui il codice confronta un testo mostrato,
 *    e in un'altra lingua non trovano più niente (per decidere ci vuole un valore stabile, non una frase).
 *
 * I commenti non si guardano mai (restano come sono), né i percorsi degli `import`.
 */

export interface FraseAMano {
	/** La riga del sorgente (da 1). */
	riga: number;
	dove: 'testo' | 'attributo' | 'stringa' | 'regex';
	/** Il testo trovato; i pezzi variabili (`{x}`, `${x}`) sono resi come `{}`. */
	testo: string;
}

/**
 * Le parole che, dentro una stringa di più parole, dicono «questo è italiano». Niente parole di una lettera (`a`, `e`, `o`:
 * troppo facili da incontrare) e niente parole che sono anche inglesi o di uso tecnico (`come`, `per`…) quando da sole non
 * bastano: servono due parole in tutto.
 */
const PAROLE_ITALIANE = new Set(
	(
		'il lo la gli le un uno una di del dello della dei degli delle da dal dalla dai dalle nel nello nella nei nelle ' +
		'sul sullo sulla sui sulle col che chi cui non per con tra fra sono sei siamo siete ho hai ha abbiamo hanno ' +
		'ma se più già ancora anche come quando dove tutto tutti tutte questo questa questi queste quel quella qui qua ' +
		'poi mai sempre subito prima dopo ora adesso senza sopra sotto invece puoi può vuoi vai apri chiudi scegli ' +
		'scrivi torna tocca riprova annulla salva cerca nessun nessuna nuovo nuova nuovi nuove tuo tua tuoi tue mio ' +
		'mia nostro nostra suo sua suoi sue ci si mi ti vi lui lei noi voi loro cosa cose perché perchè però ' +
		'oppure quindi infatti allora fatto fatta fatti fatte era erano sarà stato stata essere avere fare dire ' +
		'al all alla alle allo agli nell dall dell sull com quest vedi guarda rispondi collega crea allega togli ' +
		'nascondi detta mostra aggiungi elimina rinomina copia incolla invia manda salta continua ferma cambia ' +
		'abilita attiva disattiva sposta trascina file cartella cartelle progetto progetti richiesta risposta lavoro ' +
		'impostazioni dettagli anteprima pagina pagine scheda avviso avvisi errore errori nome voce storia linea chat ' +
		'conversazione aggiornamento accesso abbonamento chiave modello modelli immagine immagini documento documenti ' +
		'pronto pronta nuova nuovo corso lettura'
	).split(' ')
);

/**
 * Le parole che l'inglese o il codice usano anche: da sole non dicono «italiano» (`file`, `chat`, `per`…); ne servono due
 * diverse nello stesso testo.
 */
const PAROLE_AMBIGUE = new Set(
	'file chat ora come per se ma tra fra era sarà stato stata fare dire corso essere avere'.split(
		' '
	)
);

/** L'apostrofo dell'elisione italiana: «l'AI», «com'era», «un'altra», «dell'accesso». */
const ELISIONE =
	/(?:^|[^\p{L}])(?:l|un|dell|dall|nell|sull|all|com|quest|quell|anch|nient|gl|c|d)['’]\p{L}/iu;

const LETTERE = /\p{L}{2,}/u;

/** Gli attributi HTML che la persona legge o sente: un testo scritto lì dentro è una frase scritta a mano. */
const ATTRIBUTI_LETTI = new Set([
	'aria-label',
	'aria-description',
	'aria-roledescription',
	'aria-placeholder',
	'aria-valuetext',
	'title',
	'placeholder',
	'alt',
	'label',
	'summary'
]);

const messaggioNormale = (t: string) => t.replace(/\{[a-zA-Z_][a-zA-Z0-9_]*\}/g, '{}').trim();

/** L'insieme dei testi di `messages/it.json` (con i parametri resi come `{}`), per riconoscere una frase già estratta. */
export function testiDelleVoci(voci: Record<string, unknown>): Set<string> {
	const out = new Set<string>();
	for (const [k, v] of Object.entries(voci))
		if (k !== '$schema' && typeof v === 'string') out.add(messaggioNormale(v));
	return out;
}

/**
 * Una regex che cerca parole italiane (`/^(abbonamento|account)\b/`, `/per favore|puoi/`): se la si usa su un testo che
 * la persona legge, in un'altra lingua non trova più niente. Quelle che leggono ciò che la persona scrive (il titolo
 * corto, il nome del progetto) restano apposta.
 */
export function eRegexItaliana(sorgente: string): boolean {
	const parole = (
		sorgente
			.replace(/\\./g, ' ')
			.toLowerCase()
			.match(/\p{L}{3,}/gu) ?? []
	).filter((p) => PAROLE_ITALIANE.has(p));
	return parole.some((p) => !PAROLE_AMBIGUE.has(p)) || new Set(parole).size >= 2;
}

/**
 * Il testo ha l'aria di una frase italiana scritta per la persona? Un identificativo (`da-collegare`, `file-nome`,
 * `archivio_salva`), un selettore o un elenco di classi non è una frase: senza spazi fra parole intere non si giudica dalle
 * parole, solo da ciò che l'italiano ha e il codice no (le virgolette «», le vocali accentate).
 */
export function eItaliano(testo: string, voci: ReadonlySet<string>): boolean {
	const t = testo.replace(/\{\}/g, ' ').replace(/\s+/g, ' ').trim();
	if (!LETTERE.test(t)) return false;
	if (/[«»]/.test(t)) return true;
	if (/[àèéìòùÀÈÉÌÒÙ]/.test(t)) return true;
	if (ELISIONE.test(t)) return true;
	// le parole intere: senza numeri, trattini, punti o segni di selettore in mezzo
	const pezzi = t.split(' ');
	const parole = pezzi
		.map((p) => p.replace(/^[«"“‘(]+|[.,:;!?…»"”’)]+$/gu, '').toLowerCase())
		.filter((p) => /^\p{L}+$/u.test(p));
	if (parole.length >= 2 && parole.length >= pezzi.length * 0.6) {
		if (parole.some((p) => PAROLE_ITALIANE.has(p) && !PAROLE_AMBIGUE.has(p))) return true;
		if (new Set(parole.filter((p) => PAROLE_AMBIGUE.has(p))).size >= 2) return true;
	}
	// identica a una voce di messages/it.json: due parole o più, o una parola con l'iniziale maiuscola
	if (voci.has(messaggioNormale(testo)) && (pezzi.length >= 2 || /^\p{Lu}\p{L}{3,}$/u.test(t)))
		return true;
	return false;
}

// ---------------------------------------------------------------------------------------------------------------------
// Il codice: le stringhe

interface Stringa {
	indice: number;
	testo: string;
	/** Dopo `from`, `import`, `require(`: un percorso, non una frase. */
	percorso: boolean;
	/** Una regex (`testo` è il suo sorgente), non una stringa. */
	regex?: true;
}

/** Dopo un commento, una stringa o un template, l'indice del carattere seguente; se in `i` non c'è niente di tutto questo, `i`. */
function salta(s: string, i: number, a: number): number {
	const c = s[i];
	if (c === '/' && s[i + 1] === '/') {
		const f = s.indexOf('\n', i);
		return f < 0 || f > a ? a : f;
	}
	if (c === '/' && s[i + 1] === '*') {
		const f = s.indexOf('*/', i + 2);
		return f < 0 || f + 2 > a ? a : f + 2;
	}
	if (c === "'" || c === '"') return leggiStringa(s, i, a).fine;
	if (c === '`') return leggiTemplate(s, i, a, []).fine;
	return i;
}

/** L'indice della `}` che chiude la `{` che sta in `i`. */
function fineGraffa(s: string, i: number, a: number): number {
	let profondita = 0;
	let ultimo = '';
	let parola = '';
	for (let j = i; j < a;) {
		const k = salta(s, j, a);
		if (k > j) {
			j = k;
			ultimo = '"';
			parola = '';
			continue;
		}
		const c = s[j]!;
		if (
			c === '/' &&
			(ultimo === '' || PRIMA_DI_UNA_REGEX.has(ultimo) || PAROLE_PRIMA_DI_UNA_REGEX.has(parola))
		) {
			j = fineRegex(s, j, a);
			ultimo = ')';
			parola = '';
			continue;
		}
		if (/[A-Za-z_$0-9]/.test(c)) {
			let f = j;
			while (f < a && /[A-Za-z_$0-9]/.test(s[f]!)) f++;
			parola = s.slice(j, f);
			ultimo = 'a';
			j = f;
			continue;
		}
		if (c === '{') profondita++;
		else if (c === '}' && --profondita === 0) return j;
		if (!/\s/.test(c)) {
			// dopo la `{` che apre (`{/if}`, `{#each…}`, `{@html…}`) un `/` non comincia una regex
			ultimo = j === i ? 'a' : c;
			parola = '';
		}
		j++;
	}
	return a;
}

const ESCAPE: Record<string, string> = { n: ' ', t: ' ', r: ' ', b: '', f: '', v: '', '0': '' };

function leggiStringa(s: string, i: number, a: number): { testo: string; fine: number } {
	const q = s[i];
	let testo = '';
	let j = i + 1;
	for (; j < a; j++) {
		const c = s[j]!;
		if (c === '\\') {
			const n = s[j + 1] ?? '';
			if (n === 'u') {
				const m = /^\\u(?:\{([0-9a-fA-F]+)\}|([0-9a-fA-F]{4}))/.exec(s.slice(j, j + 12));
				if (m) {
					testo += String.fromCodePoint(parseInt(m[1] ?? m[2]!, 16));
					j += m[0].length - 1;
					continue;
				}
			}
			testo += n in ESCAPE ? ESCAPE[n] : n;
			j++;
		} else if (c === q) return { testo, fine: j + 1 };
		else if (c === '\n') break;
		else testo += c;
	}
	return { testo, fine: j };
}

/** Un template: il testo fisso con `{}` al posto di ogni `${…}`; le stringhe dentro le espressioni vanno in `dentro`. */
function leggiTemplate(
	s: string,
	i: number,
	a: number,
	dentro: Stringa[]
): { testo: string; fine: number } {
	let testo = '';
	let j = i + 1;
	for (; j < a; j++) {
		const c = s[j]!;
		if (c === '\\') {
			const n = s[j + 1] ?? '';
			testo += n in ESCAPE ? ESCAPE[n] : n;
			j++;
		} else if (c === '`') return { testo, fine: j + 1 };
		else if (c === '$' && s[j + 1] === '{') {
			const f = fineGraffa(s, j + 1, a);
			scandisci(s, j + 2, f, dentro);
			testo += '{}';
			j = f;
		} else testo += c;
	}
	return { testo, fine: j };
}

const PRIMA_DI_UNA_REGEX = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const PAROLE_PRIMA_DI_UNA_REGEX = new Set(
	'return typeof case in of yield await void delete else do throw instanceof'.split(' ')
);

function fineRegex(s: string, i: number, a: number): number {
	let j = i + 1;
	let classe = false;
	for (; j < a; j++) {
		const c = s[j];
		if (c === '\\') j++;
		else if (c === '[') classe = true;
		else if (c === ']') classe = false;
		else if (c === '/' && !classe) {
			j++;
			while (j < a && /[a-z]/i.test(s[j]!)) j++;
			return j;
		} else if (c === '\n') return j;
	}
	return j;
}

/** Tutte le stringhe di un pezzo di codice (`s[da..a)`), commenti e regex esclusi. */
function scandisci(s: string, da: number, a: number, out: Stringa[]): void {
	let ultimo = '';
	let parola = '';
	const prima = (i: number) =>
		/(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*$/.test(s.slice(Math.max(0, i - 24), i));
	for (let i = da; i < a;) {
		const c = s[i]!;
		if (c === '/' && (s[i + 1] === '/' || s[i + 1] === '*')) {
			i = salta(s, i, a);
			continue;
		}
		if (c === "'" || c === '"') {
			const { testo, fine } = leggiStringa(s, i, a);
			out.push({ indice: i, testo, percorso: prima(i) });
			i = fine;
			ultimo = '"';
			parola = '';
			continue;
		}
		if (c === '`') {
			const { testo, fine } = leggiTemplate(s, i, a, out);
			out.push({ indice: i, testo, percorso: false });
			i = fine;
			ultimo = '"';
			parola = '';
			continue;
		}
		if (
			c === '/' &&
			(ultimo === '' || PRIMA_DI_UNA_REGEX.has(ultimo) || PAROLE_PRIMA_DI_UNA_REGEX.has(parola))
		) {
			const fine = fineRegex(s, i, a);
			out.push({ indice: i, testo: s.slice(i, fine), percorso: false, regex: true });
			i = fine;
			ultimo = ')';
			parola = '';
			continue;
		}
		if (/\s/.test(c)) {
			i++;
			continue;
		}
		if (/[A-Za-z_$0-9]/.test(c)) {
			let j = i;
			while (j < a && /[A-Za-z_$0-9]/.test(s[j]!)) j++;
			parola = s.slice(i, j);
			ultimo = 'a';
			i = j;
			continue;
		}
		ultimo = c;
		parola = '';
		i++;
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// I componenti Svelte: i tag, gli attributi, il testo

const ENTITA: Record<string, string> = {
	nbsp: ' ',
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'"
};

const senzaEntita = (t: string) =>
	t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (tutto, e: string) => {
		if (e[0] === '#') {
			const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(n) ? String.fromCodePoint(n) : ' ';
		}
		return ENTITA[e.toLowerCase()] ?? ' ';
	});

interface Contesto {
	s: string;
	voci: ReadonlySet<string>;
	trovati: FraseAMano[];
	riga: (i: number) => number;
}

function stringheInCodice(c: Contesto, da: number, a: number, soloLetti: boolean): void {
	const stringhe: Stringa[] = [];
	scandisci(c.s, da, a, stringhe);
	for (const x of stringhe) {
		if (x.percorso) continue;
		if (x.regex) {
			if (eRegexItaliana(x.testo))
				c.trovati.push({ riga: c.riga(x.indice), dove: 'regex', testo: x.testo });
			continue;
		}
		const letto = soloLetti
			? LETTERE.test(x.testo.replace(/\{\}/g, ' '))
			: eItaliano(x.testo, c.voci);
		if (letto)
			c.trovati.push({
				riga: c.riga(x.indice),
				dove: 'stringa',
				testo: x.testo.replace(/\s+/g, ' ').trim()
			});
	}
}

/** Il testo di un valore tra virgolette, con i pezzi `{…}` resi come `{}`; guarda anche le stringhe dentro i pezzi. */
function valoreTraVirgolette(
	c: Contesto,
	i: number,
	soloLetti: boolean
): { testo: string; fine: number } {
	const q = c.s[i]!;
	let testo = '';
	let j = i + 1;
	while (j < c.s.length && c.s[j] !== q) {
		if (c.s[j] === '{') {
			const f = fineGraffa(c.s, j, c.s.length);
			stringheInCodice(c, j + 1, f, soloLetti);
			testo += '{}';
			j = f + 1;
		} else testo += c.s[j++];
	}
	return { testo, fine: j + 1 };
}

/** Un tag che comincia in `i` (`<`): guarda gli attributi, e dice dove finisce. */
function tag(c: Contesto, i: number): number {
	const nome = /^<\/?([A-Za-z][\w:.-]*)/.exec(c.s.slice(i, i + 80))?.[1] ?? '';
	if (c.s[i + 1] === '/') return c.s.indexOf('>', i) + 1 || c.s.length;
	const componente = /^[A-Z]/.test(nome) || nome.includes('.');
	let j = i + 1 + nome.length;
	while (j < c.s.length) {
		while (/\s/.test(c.s[j] ?? '')) j++;
		const x = c.s[j];
		if (x === undefined) return j;
		if (x === '>') return j + 1;
		if (x === '/' && c.s[j + 1] === '>') return j + 2;
		if (x === '{') {
			// `{...resto}` o `{abbreviato}`
			const f = fineGraffa(c.s, j, c.s.length);
			stringheInCodice(c, j + 1, f, false);
			j = f + 1;
			continue;
		}
		const m = /^[^\s=>/{]+/.exec(c.s.slice(j, j + 80));
		const attributo = m?.[0] ?? '';
		j += attributo.length || 1;
		if (!attributo) continue;
		while (/\s/.test(c.s[j] ?? '')) j++;
		if (c.s[j] !== '=') continue;
		j++;
		while (/\s/.test(c.s[j] ?? '')) j++;
		const letto = ATTRIBUTI_LETTI.has(attributo.toLowerCase()) && !componente;
		const inizio = j;
		if (c.s[j] === '"' || c.s[j] === "'") {
			const { testo, fine } = valoreTraVirgolette(c, j, letto);
			const visibile = letto
				? LETTERE.test(testo.replace(/\{\}/g, ' '))
				: componente && eItaliano(testo, c.voci);
			if (visibile)
				c.trovati.push({
					riga: c.riga(inizio),
					dove: 'attributo',
					testo: `${attributo}="${testo}"`
				});
			j = fine;
		} else if (c.s[j] === '{') {
			const f = fineGraffa(c.s, j, c.s.length);
			stringheInCodice(c, j + 1, f, letto);
			j = f + 1;
		} else {
			const m2 = /^[^\s>]+/.exec(c.s.slice(j));
			const testo = m2?.[0] ?? '';
			if ((letto && LETTERE.test(testo)) || (componente && eItaliano(testo, c.voci)))
				c.trovati.push({ riga: c.riga(inizio), dove: 'attributo', testo: `${attributo}=${testo}` });
			j += testo.length;
		}
	}
	return j;
}

function analizzaSvelte(c: Contesto): void {
	const s = c.s;
	// il testo di un nodo si raccoglie a pezzi (i `{x}` dentro diventano `{}`), e si guarda quando il nodo finisce
	let testo = '';
	let riga0 = 0;
	let aperto = false;
	const aggiungi = (pezzo: string, i: number) => {
		if (!aperto) {
			riga0 = i;
			aperto = true;
		}
		testo += pezzo;
	};
	const finisci = () => {
		if (aperto && testo.trim()) {
			const t = senzaEntita(testo).replace(/\s+/g, ' ').trim();
			if (LETTERE.test(t.replace(/\{\}/g, ' ')))
				c.trovati.push({ riga: c.riga(riga0), dove: 'testo', testo: t });
		}
		testo = '';
		aperto = false;
	};
	for (let i = 0; i < s.length;) {
		if (s.startsWith('<!--', i)) {
			finisci();
			const f = s.indexOf('-->', i + 4);
			i = f < 0 ? s.length : f + 3;
			continue;
		}
		const ch = s[i]!;
		if (ch === '<' && /[A-Za-z/]/.test(s[i + 1] ?? '')) {
			const nome = /^<([A-Za-z][\w:.-]*)/.exec(s.slice(i, i + 40))?.[1]?.toLowerCase();
			if (nome === 'script' || nome === 'style') {
				finisci();
				const aperturaFine = s.indexOf('>', i) + 1;
				const chiusura = s.indexOf(`</${nome}>`, aperturaFine);
				const fine = chiusura < 0 ? s.length : chiusura;
				if (nome === 'script') stringheInCodice(c, aperturaFine, fine, false);
				i = chiusura < 0 ? s.length : chiusura + nome.length + 3;
				continue;
			}
			finisci();
			i = tag(c, i);
			continue;
		}
		if (ch === '{') {
			const f = fineGraffa(s, i, s.length);
			const dentro = s.slice(i + 1, f);
			stringheInCodice(c, /^[#:/@]/.test(dentro) ? i + 2 : i + 1, f, false);
			if (/^[#:/@]/.test(dentro)) finisci();
			else aggiungi('{}', i);
			i = f + 1;
			continue;
		}
		aggiungi(ch, i);
		i++;
	}
	finisci();
}

/**
 * Le frasi italiane scritte a mano in un sorgente. `percorso` decide come leggerlo (`.svelte`: componente; altro:
 * codice); `voci` sono i testi di `messages/it.json` (`testiDelleVoci`).
 */
export function frasiAMano(
	percorso: string,
	sorgente: string,
	voci: ReadonlySet<string>
): FraseAMano[] {
	const righe = [0];
	for (let i = 0; i < sorgente.length; i++) if (sorgente[i] === '\n') righe.push(i + 1);
	const riga = (indice: number) => {
		let lo = 0;
		let hi = righe.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (righe[mid]! <= indice) lo = mid;
			else hi = mid - 1;
		}
		return lo + 1;
	};
	const c: Contesto = { s: sorgente, voci, trovati: [], riga };
	if (percorso.endsWith('.svelte')) analizzaSvelte(c);
	else stringheInCodice(c, 0, sorgente.length, false);
	return c.trovati;
}
