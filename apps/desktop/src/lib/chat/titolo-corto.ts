/**
 * Il titolo corto sotto ogni punto della linea (design system `percorso-v1.8.6`, «Aggiunte P17», seconda parte).
 *
 * L'app non ha un'AI che riassume: il titolo nasce dalla richiesta con una regola, e si mostra SOLO quando la regola è sicura;
 * altrimenti la funzione dà `''` e sotto il punto resta l'ora. La regola è quella del disegno, portata tal quale dal blocco
 * `<titolo-corto>` di `percorso/app.js` (italiano e inglese, le lingue dell'app; in un'altra lingua restano le prime parole
 * intere della persona, mai un pezzo d'una parola). Se la si cambia, si cambia prima nel disegno e si riporta: la prova
 * `tests/titolo-corto.test.ts` la tiene uguale ai 62 casi di `lavoro/P17/titolo-corto-prova.txt`.
 *
 * Passi: 1) niente titolo se la richiesta comincia con un indirizzo, un percorso, un nome di file o del codice; 2) la prima
 * frase che dice qualcosa, saltando saluti e ringraziamenti; 3) fino ai due punti, alla virgola dopo due parole, o dove
 * comincia un'altra frase («che», «quando», «when»…); 4) via la cortesia e i verbi generici in testa («Puoi», «Fammi»,
 * «Please», «Can you»…) e l'articolo indeterminativo; 5) le parole che stanno in 32 caratteri, senza parole legate né
 * verbi generici in coda; 6) si rifiuta: meno di due parole, nessuna parola piena, meno di due parole piene se le parole
 * sono state tagliate, una virgoletta aperta. La parte indicata va davanti («Il titolo: più grande»). Mai tre puntini,
 * mai una parola sola, mai accorciato dopo (lo spazio decide soltanto se il titolo intero si mostra).
 *
 * Logica pura: niente DOM, niente interfaccia (`logica-senza-interfaccia.test.ts`).
 */
import { m } from '../paraglide/messages.js';

const TC_GENERICI =
	'fammi|fai|fare|rifammi|rifai|rifare|crea|creami|creare|metti|mettimi|mettere|aggiungi|aggiungimi|aggiungere|scrivi|scrivimi|scrivere|riscrivi|prepara|preparami|preparare|genera|generami|dimmi|dammi|cambia|cambiami|rendi|rendimi|sistema|sistemami|sposta|spostami|' +
	'make|create|add|build|write|generate|give|change|set|put|move|render';
const TC_CORTESIA =
	'per favore|per piacere|ti prego|ciao|ok|okay|ora|adesso|poi|allora|anche|ancora|invece|quindi|puoi|potresti|riesci a|vorrei|voglio|mi serve|serve|mi|ti chiedo di|' +
	"please|pls|now|also|then|so|just|can you|could you|would you|will you|can u|i want you to|i want|i would like|i'd like|i need|let's|me|us";
const TC_SALUTI =
	/^(grazie( mille)?|ciao|ok(ay)?|va bene|perfetto|ottimo|bene|benissimo|bravo|brava|sì|si|no|thanks?( you)?|thx|hi|hello|hey|great|perfect|nice|good|yes|no)\b[\s,.!?:;-]*/i;
const TC_LEGATE = new Set(
	(
		'il lo la i gli le l un uno una di del dello della dei degli delle d a al allo alla ai agli alle da dal dallo dalla dai dagli dalle in nel nello nella nei negli nelle con col su sul sullo sulla sui sugli sulle per tra fra e ed o od ma che non mi ti si ci vi ne se come dove quando perché più meno molto tutto tutta tutti tutte ' +
		'questo questa questi queste quello quella quelli quelle mio mia miei mie tuo tua tuoi tue suo sua suoi sue nostro nostra è sono ha ho hanno fa fanno c ' +
		'the a an of to for in on at by with from and or but that this these those it its is are was be me my you your our we i so as if when than'
	).split(' ')
);
const TC_FRASE =
	/\s(che|quando|perché|perchè|se|dove|così|ma|e poi|that|which|who|when|because|if|where|so that|but|and then)\s/i;
const tcParole = (t: string): string[] => t.split(/\s+/).filter(Boolean);
const tcNuda = (w: string): string =>
	w
		.toLowerCase()
		.replace(/^[«"'(]+|[»"'),.!?:;]+$/g, '')
		.replace(/^(l|d|un|c)'/, '');
const tcPiena = (w: string): boolean => {
	const n = tcNuda(w);
	return (
		n.length > 1 && !TC_LEGATE.has(n) && !new RegExp(`^(${TC_GENERICI}|${TC_CORTESIA})$`).test(n)
	);
};
const tcCoda = (w: string): boolean => {
	const n = tcNuda(w);
	return (
		TC_LEGATE.has(n) ||
		/'$/.test(w) ||
		new RegExp(`^(${TC_GENERICI})(la|lo|li|le|ne|it|them)?$`).test(n)
	);
};

/** Il titolo corto di una richiesta, o `''` se la regola non è sicura (sotto il punto resta l'ora). */
export function titoloCorto(testo: string, parte = '', max = 32): string {
	const tutto = String(testo || '').trim();
	if (
		/^(https?:\/\/|www\.|[/~\\`<{[$#>]|\.{1,2}\/|[a-z]:\\)/i.test(tutto) ||
		/[/\\=<>{}`_]|\w\.\w{2,4}\b/.test(tcParole(tutto)[0] || '')
	)
		return ''; // 1
	let t = '';
	for (let f of tutto.split(/[.!?;\n]+/)) {
		// 2
		for (let prima = ''; prima !== f;) {
			prima = f;
			f = f.trim().replace(TC_SALUTI, '');
		}
		if (tcParole(f).some(tcPiena)) {
			t = f;
			break;
		}
	}
	if (!t) return '';
	t = t.split(':')[0]!; // 3
	const virgola = t.indexOf(',');
	if (virgola > 0 && tcParole(t.slice(0, virgola)).length >= 2) t = t.slice(0, virgola);
	const m = t.match(TC_FRASE);
	if (m && tcParole(t.slice(0, m.index)).length >= 2) t = t.slice(0, m.index);
	const via = new RegExp(`^(${TC_CORTESIA}|${TC_GENERICI})[\\s,]+`, 'i'); // 4
	for (let prima = ''; prima !== t;) {
		prima = t;
		t = t.trim().replace(TC_SALUTI, '').replace(via, '');
	}
	t = t
		.replace(/^(un|uno|una|a|an)\s+|^un'/i, '')
		.replace(/[,\s]+$/, '')
		.trim();
	if (/^(it|them|this|that|li|ne|questo|questa|quello|quella)\b/i.test(t)) return parte; // «Make it red», «Mettilo…»: di che cosa parla non si sa
	const inizio = parte ? `${parte}: ` : '';
	const parole = tcParole(t);
	const scelte: string[] = []; // 5
	for (const w of parole) {
		if ((inizio + [...scelte, w].join(' ')).length > max && scelte.length) break;
		scelte.push(w);
	}
	const tagliato = scelte.length < parole.length;
	// tagliata davanti a un articolo, l'ultima parola è quasi sempre un verbo che regge ciò che segue («dividimi | le spese»): va via
	while (scelte.length && tcCoda(scelte[scelte.length - 1]!)) scelte.pop();
	if (
		tagliato &&
		scelte.length > 1 &&
		/^(il|lo|la|i|gli|le|l'.*|the)$/i.test(parole[scelte.length] || '') &&
		/^[a-zà-ù]+$/.test(scelte[scelte.length - 1]!)
	)
		scelte.pop();
	while (scelte.length && tcCoda(scelte[scelte.length - 1]!)) scelte.pop();
	const piene = scelte.filter(tcPiena).length; // 6
	if (!parte && (scelte.length < 2 || !piene || (tagliato && piene < 2))) return parte;
	if (parte && !piene) return parte;
	const s = scelte.join(' ').replace(/[,:;\s]+$/, '');
	if (
		(s.match(/«/g) || []).length !== (s.match(/»/g) || []).length ||
		(s.match(/"/g) || []).length % 2 ||
		(s.match(/\(/g) || []).length !== (s.match(/\)/g) || []).length
	)
		return parte; // una virgoletta aperta e non chiusa
	return parte ? `${parte}: ${s[0]!.toLowerCase()}${s.slice(1)}` : s[0]!.toUpperCase() + s.slice(1);
}

/**
 * La parte indicata nel messaggio, in due parole: «il titolo «Benvenuto»» → «Il titolo»; con più parti, «3 parti».
 * Niente parte se il messaggio non ne ha.
 */
export function parteDi(parti: readonly string[] | undefined): string {
	if (!parti?.length) return '';
	if (parti.length > 1) return m.chat_titolo_corto_parti({ n: parti.length });
	const nome = parti[0]!.replace(/\s*«[^»]*»?/g, '').trim();
	return nome ? nome[0]!.toUpperCase() + nome.slice(1) : '';
}

/**
 * Le forme in cui il titolo può stare sotto un punto, dalla più lunga alla più corta: il titolo con lo stato
 * («Il titolo: più grande · in corso»), poi lo stato da solo («in corso»); senza titolo, solo lo stato. Mai il titolo
 * accorciato a parole: o c'è intero, o non c'è (poi resta l'ora).
 */
export function formeDellEtichetta(titolo: string, stato = ''): string[] {
	if (!stato) return titolo ? [titolo] : [];
	return titolo ? [`${titolo} · ${stato}`, stato] : [stato];
}

/** La prima forma che sta nello spazio (`misura` dà la larghezza di un testo); nessuna: `''`, e resta l'ora. */
export function scegliForma(
	forme: readonly string[],
	spazio: number,
	misura: (t: string) => number
): string {
	for (const f of forme) if (f && misura(f) <= spazio) return f;
	return '';
}
