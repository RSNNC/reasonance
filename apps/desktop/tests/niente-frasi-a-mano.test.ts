import { test, expect, describe } from 'vitest';
import it from '../messages/it.json';
import { frasiAMano, testiDelleVoci, type FraseAMano } from './aiuti/frasi-a-mano';

/**
 * Niente frasi scritte a mano (#383, l'interfaccia in inglese): ogni frase che la persona legge o sente sta in
 * `messages/it.json` (Rust: `src-tauri/parole/it.json`, con `parola!`) e il codice la dice con `m.chiave()`. Se in un
 * componente o in un modulo resta un testo italiano scritto lì, in inglese la persona lo leggerà in italiano, in silenzio:
 * questa prova la ferma prima.
 *
 * Il cercatore è `tests/aiuti/frasi-a-mano.ts` (che cosa riconosce e che cosa no, scritto lì). Qui sotto: l'elenco delle
 * ECCEZIONI lasciate apposta, ciascuna con la sua ragione, la prova che il cercatore trova davvero ciò che deve (e
 * non scambia per frasi gli identificativi, i commenti e i percorsi), e la scansione di tutto `src/lib` e `src/routes`
 * (fuori da `paraglide/`, dalle prove e da `routes/dev`, che è il banco di prova per chi sviluppa).
 */

/**
 * Le frasi italiane che restano nel codice apposta. `file` è la fine del percorso dentro `src`; `testo` ciò che il
 * cercatore ha trovato (un pezzo di testo, o una regex). Un'eccezione che non trova più niente fa cadere la prova: l'elenco
 * non si riempie di ragioni vecchie.
 */
const ECCEZIONI: {
	file: string;
	testo: string | RegExp;
	/** Solo i ritrovamenti di questo genere (se manca, tutti quelli del testo). */
	dove?: FraseAMano['dove'];
	perche: string;
}[] = [
	{
		file: 'lib/chat/passaggio.ts',
		testo: /./,
		perche:
			'Il testo che l’AI nuova riceve davanti alla prima richiesta dopo il cambio (#345): è per il modello, in inglese come ogni testo verso i modelli (`tests/verso-i-modelli.test.ts` lo guarda), e la persona non lo legge mai'
	},
	{
		file: 'lib/chat/titolo-corto.ts',
		testo: /./,
		perche:
			'Le parole che il titolo corto toglie dalla richiesta della persona (articoli, preposizioni, «per favore», le congiunzioni che aprono una mezza frase), in italiano e in inglese: leggono ciò che la persona SCRIVE, non mostrano niente (la regola del disegno, provata sui suoi 62 casi in tests/titolo-corto.test.ts)'
	},
	{
		file: 'lib/chat/nomi.ts',
		testo: /./,
		dove: 'regex',
		perche:
			'Le regex che leggono ciò che la persona SCRIVE («fammi», «per favore», gli articoli) per proporre il nome del progetto: non mostrano niente, e la lingua della richiesta è quella della persona'
	},
	{
		file: 'lib/transport/recipes/index.ts',
		testo: /^\/\^\(abbonamento\|account\)/,
		dove: 'regex',
		perche:
			'Legge il JSON italiano della ricetta (i dati, come stanno nel file), mai la frase tradotta: ne esce il valore stabile `tipoDiAccesso` (abbonamento, account, altro), che è ciò che l’interfaccia confronta'
	},
	{
		file: 'lib/file/comEra.svelte.ts',
		testo: 'niente tela per ridurre la foto',
		perche:
			'Un errore lanciato per chi sviluppa (il browser non ha il canvas): chi lo prende non lo mostra, la figurina semplicemente non nasce'
	},
	{
		file: 'lib/interfaccia/risultato/AnteprimaDocumento.svelte',
		testo: '[Anteprima] la pagina {} non si disegna:',
		perche:
			'Una riga della console per chi sviluppa; la persona vede la pagina bianca, non questa frase'
	},
	{
		file: 'lib/interfaccia/App.svelte',
		testo: 'di sviluppo',
		perche:
			'La versione nella riga d’apertura del registro (un dato scritto sul disco per chi cerca un guasto, uguale in ogni lingua): «reasonance di sviluppo · sistema»'
	},
	{
		file: 'lib/interfaccia/impostazioni/ImpRegistro.svelte',
		testo: 'di sviluppo',
		perche:
			'Lo stesso testo del registro, nella riga che si copia: è lo stesso dato dell’apertura del registro'
	},
	{
		file: 'lib/interfaccia/BarraTitolo.svelte',
		testo: 'Reasonance',
		perche: 'Il nome del prodotto'
	},
	{
		file: 'lib/interfaccia/menu/MenuProgetto.svelte',
		testo: /^Ctrl [N,]$/,
		perche: 'Il nome di un tasto e la sua lettera (come sulla tastiera, uguale in ogni lingua)'
	},
	{
		file: 'lib/interfaccia/elenco/ProgettiEChat.svelte',
		testo: 'Ctrl N',
		perche: 'Il nome di un tasto e la sua lettera (come sulla tastiera, uguale in ogni lingua)'
	},
	{
		file: 'lib/interfaccia/risultato/Pagina.svelte',
		testo: 'placeholder="http://localhost:5173"',
		perche: 'Un indirizzo d’esempio: si scrive uguale in ogni lingua'
	}
];

const voci = testiDelleVoci(it as Record<string, unknown>);

const sorgenti = import.meta.glob(
	[
		'../src/lib/**/*.{svelte,ts}',
		'../src/routes/**/*.{svelte,ts}',
		'!../src/lib/paraglide/**',
		'!../src/routes/dev/**',
		'!../src/**/*.{test,spec}.ts'
	],
	{ query: '?raw', import: 'default', eager: true }
) as Record<string, string>;

const dentroSrc = (chiave: string) => chiave.slice(chiave.indexOf('src/') + 4);

const corrisponde = (e: (typeof ECCEZIONI)[number], file: string, f: FraseAMano) =>
	file.endsWith(e.file) &&
	(e.dove === undefined || e.dove === f.dove) &&
	(typeof e.testo === 'string' ? f.testo === e.testo : e.testo.test(f.testo));

describe('il cercatore trova le frasi scritte a mano', () => {
	const trova = (percorso: string, sorgente: string) => frasiAMano(percorso, sorgente, voci);
	const testi = (percorso: string, sorgente: string) =>
		trova(percorso, sorgente).map((f) => f.testo);

	test('il testo fra i tag e gli attributi che la persona legge (com’era prima, in Turno e in Conversazione)', () => {
		const t = testi(
			'x.svelte',
			`<button type="button" class="comando" onclick={annulla}>Annulla il ritorno</button>
<button aria-label="Torna a prima di questa risposta" title="Torna a prima di questa risposta"><Icona nome="indietro" /></button>
<input placeholder="Scrivi qui il tuo messaggio" />
<img alt="La foto della pagina" src={url} />
<p>Ho aperto {nome} nella cartella</p>`
		);
		expect(t).toEqual([
			'Annulla il ritorno',
			'aria-label="Torna a prima di questa risposta"',
			'title="Torna a prima di questa risposta"',
			'placeholder="Scrivi qui il tuo messaggio"',
			'alt="La foto della pagina"',
			'Ho aperto {} nella cartella'
		]);
	});

	test('una proprietà di un componente con un testo italiano; un attributo tecnico no', () => {
		const t = testi(
			'x.svelte',
			`<Campo etichetta="Cerca nei file della cartella" id="cerca-chat" class="campo campo--largo" data-testid="cerca" />
<Menu etichetta={m.menu_titolo()} ruolo="dialog" />`
		);
		expect(t).toEqual(['etichetta="Cerca nei file della cartella"']);
	});

	test('le stringhe del codice con l’aria di una frase: virgolette, accenti, parole italiane, voci già estratte', () => {
		const t = testi(
			'x.ts',
			`avvisa('Non sono riuscito a salvare il file', e.message);
const a = 'Non è stato possibile';
const b = \`Lavoriamo nella cartella \${nome} con \${chi}\`;
const c = '«ciao»';
return cond ? 'Collega Claude' : 'Nessun file qui';
fuocoDopo(id, 'Annulla il ritorno');
const d = 'Chiudi';`
		);
		expect(t).toEqual([
			'Non sono riuscito a salvare il file',
			'Non è stato possibile',
			'Lavoriamo nella cartella {} con {}',
			'«ciao»',
			'Collega Claude',
			'Nessun file qui',
			'Annulla il ritorno',
			'Chiudi'
		]);
	});

	test('le stringhe dentro i blocchi {#if}, {x ? …} e dentro <script> dei componenti', () => {
		const t = testi(
			'x.svelte',
			`<script lang="ts">
	const dove = (t) => (t ? 'nella cartella del progetto' : 'dove sei');
</script>
{#if aperto}<span class="x">{aperto ? 'Il file è aperto' : m.chiuso()}</span>{/if}`
		);
		expect(t).toEqual(['nella cartella del progetto', 'dove sei', 'Il file è aperto']);
	});

	test('un valore stabile non è una frase: identificativi, selettori, classi, percorsi, chiavi dei messaggi', () => {
		expect(
			testi(
				'x.ts',
				`import { a } from './la-cartella-del-progetto';
type Stato = 'da-collegare' | 'da-aggiornare' | 'non-installata';
const q = document.querySelector('[data-risposta="x"], #cerca-chat .file-nome');
const classi = 'file file-nome file-nome--testo';
const k = 'archivio_salva_chat';
const v = ['abbonamento', 'account', 'testo', 'immagine'];
const u = 'https://example.com/aiuto';
const e = 'file-html';`
			)
		).toEqual([]);
	});

	test('una regex con parole italiane, usata su un testo mostrato (com’era in ChiLavora), è un confronto col testo', () => {
		const f = trova(
			'x.svelte',
			`<script lang="ts">
	const come = /^(abbonamento|account)\\b/.test(f.come) ? 'a' : 'b';
</script>`
		);
		expect(f.map((x) => [x.dove, x.testo])).toEqual([['regex', '/^(abbonamento|account)\\b/']]);
		expect(trova('x.ts', `const t = /^(?:ciao|per favore|puoi|fammi)\\s+/i;`)).toHaveLength(1);
	});

	test('i commenti, le regex di segni e il testo senza lettere non si guardano', () => {
		expect(
			testi(
				'x.ts',
				`// Non è una frase da mostrare: è un commento della cartella
/* Apri la cartella e chiudi il file */
const FINE = /^[\\s,.;:!?'’»”"')\\]]+$/u;
const LETTERA = /^[a-zà-ù]+$/;
const t = base.replace(/[\\s,.;:!?'’-]+$/, '') + '…';
const n = a / 2 / 3;
const s = '·';`
			)
		).toEqual([]);
		expect(
			testi(
				'x.svelte',
				`<!-- Un commento: «Chiudi» e l'altro -->
<span>{n}</span>·<span>×</span>
<script>
	// Chiudi la cartella
</script>
<style>.x::after { content: "Chiudi la cartella"; }</style>`
			)
		).toEqual([]);
	});

	test('dice la riga e dove', () => {
		const f = trova('x.svelte', `<p>\n\t<b>Ciao a tutti</b>\n</p>`);
		expect(f).toEqual([{ riga: 2, dove: 'testo', testo: 'Ciao a tutti' }]);
	});
});

test('nessuna frase italiana scritta a mano in src/lib e src/routes (fuori dalle eccezioni)', () => {
	const trovate: { file: string; f: FraseAMano }[] = [];
	for (const [chiave, sorgente] of Object.entries(sorgenti)) {
		const file = dentroSrc(chiave);
		for (const f of frasiAMano(file, sorgente, voci)) trovate.push({ file, f });
	}
	expect(trovate.length, 'il cercatore non ha letto niente: il glob è sbagliato').toBeGreaterThan(
		0
	);
	const orfane = trovate.filter(({ file, f }) => !ECCEZIONI.some((e) => corrisponde(e, file, f)));
	expect(
		orfane.map(({ file, f }) => `${file}:${f.riga} [${f.dove}] ${f.testo.slice(0, 100)}`),
		'frasi scritte a mano: mettile in messages/it.json e usa m.<chiave>() (l’inglese lo scrive Codex); se restano ' +
			'apposta, aggiungile a ECCEZIONI con la loro ragione'
	).toEqual([]);
});

test('ogni eccezione serve ancora a qualcosa', () => {
	const trovate: { file: string; f: FraseAMano }[] = [];
	for (const [chiave, sorgente] of Object.entries(sorgenti)) {
		const file = dentroSrc(chiave);
		for (const f of frasiAMano(file, sorgente, voci)) trovate.push({ file, f });
	}
	const vecchie = ECCEZIONI.filter((e) => !trovate.some(({ file, f }) => corrisponde(e, file, f)));
	expect(
		vecchie.map((e) => `${e.file}: ${String(e.testo)}`),
		'eccezioni che il cercatore non trova più: toglile'
	).toEqual([]);
	// ogni eccezione ha la sua ragione scritta
	expect(ECCEZIONI.filter((e) => e.perche.trim().length < 20)).toEqual([]);
});
