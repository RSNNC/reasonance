/**
 * I colori del codice nella cartella del risultato (design system «La linea del lavoro», componenti/cartella.css): tre
 * ruoli soltanto, presi da colori che il disegno ha già. Le parole chiave e i tag nell'accento (`.cod-k`), il testo fra
 * virgolette nell'esito (`.cod-s`), i commenti nel terzo grigio (`.cod-c`); il resto nel colore del testo. Nessun colore
 * nuovo, e il tema chiaro o scuro lo fanno i token.
 *
 * Feedback del collaudo 0.0.33: «il visualizzatore del codice … non è nemmeno formattato (di un html mi aspetto di
 * vederne gli elementi colorati)». Shiki riconosce la grammatica vera di ogni lingua; invece di un tema di colori gli
 * diamo un tema di **ruoli** (tre colori finti, uno per ruolo) e `codeToTokens` ci restituisce le righe a pezzi, ognuno
 * col suo ruolo. Niente HTML da Shiki: le righe le disegna il componente, e il testo del file resta testo.
 *
 * Il costo si tiene basso con tre scelte:
 *  - **bundle fine-grained**: importiamo le grammatiche che ci servono, non le 200 del pacchetto completo;
 *  - **motore JS** (`createJavaScriptRegexEngine`) invece di Oniguruma: niente binario WASM;
 *  - **caricamento pigro**: l'evidenziatore entra in scena solo quando apri davvero un file.
 */
import type { HighlighterCore } from 'shiki/core';

/** Le lingue che carichiamo. Una lingua non in elenco non è un errore: si mostra il testo nudo. */
const LANGS: Record<string, () => Promise<unknown>> = {
	html: () => import('shiki/langs/html.mjs'),
	css: () => import('shiki/langs/css.mjs'),
	javascript: () => import('shiki/langs/javascript.mjs'),
	typescript: () => import('shiki/langs/typescript.mjs'),
	jsx: () => import('shiki/langs/jsx.mjs'),
	tsx: () => import('shiki/langs/tsx.mjs'),
	json: () => import('shiki/langs/json.mjs'),
	markdown: () => import('shiki/langs/markdown.mjs'),
	python: () => import('shiki/langs/python.mjs'),
	rust: () => import('shiki/langs/rust.mjs'),
	shellscript: () => import('shiki/langs/shellscript.mjs'),
	yaml: () => import('shiki/langs/yaml.mjs'),
	toml: () => import('shiki/langs/toml.mjs'),
	svelte: () => import('shiki/langs/svelte.mjs'),
	vue: () => import('shiki/langs/vue.mjs'),
	sql: () => import('shiki/langs/sql.mjs')
};

/** Estensione → lingua. Quello che l'utente vede è il file, non il nome della grammatica. */
const BY_EXT: Record<string, string> = {
	html: 'html',
	htm: 'html',
	css: 'css',
	js: 'javascript',
	mjs: 'javascript',
	cjs: 'javascript',
	jsx: 'jsx',
	ts: 'typescript',
	mts: 'typescript',
	tsx: 'tsx',
	json: 'json',
	md: 'markdown',
	markdown: 'markdown',
	py: 'python',
	rs: 'rust',
	sh: 'shellscript',
	bash: 'shellscript',
	zsh: 'shellscript',
	yml: 'yaml',
	yaml: 'yaml',
	toml: 'toml',
	svelte: 'svelte',
	vue: 'vue',
	sql: 'sql'
};

/** La lingua di un file, dal suo nome. `undefined` = non la conosciamo → testo nudo, senza drammi. */
export function langOf(fileName: string): string | undefined {
	const ext = fileName.split('.').pop()?.toLowerCase();
	return ext ? BY_EXT[ext] : undefined;
}

/** Il file è markdown? (allora si può anche LEGGERE, non solo guardarne il codice) */
export function isMarkdown(fileName: string): boolean {
	return langOf(fileName) === 'markdown';
}

/** Il ruolo di un pezzo di codice: parola chiave o tag, testo fra virgolette, commento. */
export type Ruolo = 'k' | 's' | 'c';
/** Un pezzo di una riga di codice, con il suo ruolo (senza ruolo: il colore del testo). */
export interface Pezzo {
	testo: string;
	ruolo?: Ruolo;
}

/** I colori finti del tema dei ruoli: servono solo a riconoscere il ruolo nei pezzi che Shiki restituisce. */
const COLORE_DEL_RUOLO: Record<string, Ruolo> = { '#000001': 'c', '#000002': 's', '#000003': 'k' };
const RUOLI = {
	name: 'reasonance-ruoli',
	type: 'light',
	colors: { 'editor.foreground': '#000000', 'editor.background': '#ffffff' },
	tokenColors: [
		{
			scope: ['keyword', 'storage', 'entity.name.tag', 'markup.heading', 'meta.selector'],
			settings: { foreground: '#000003' }
		},
		{
			scope: [
				'entity.other.attribute-name.class.css',
				'entity.other.attribute-name.id.css',
				'entity.other.attribute-name.pseudo-class.css'
			],
			settings: { foreground: '#000003' }
		},
		{
			scope: ['string', 'constant.other.color', 'markup.bold', 'markup.inline.raw'],
			settings: { foreground: '#000002' }
		},
		{ scope: ['comment', 'punctuation.definition.comment'], settings: { foreground: '#000001' } }
	]
} as const;

let booting: Promise<HighlighterCore> | null = null;
const caricate = new Set<string>();

/** Un solo evidenziatore per tutta l'app, creato alla prima richiesta e poi riusato. */
async function highlighter(): Promise<HighlighterCore> {
	if (!booting) {
		booting = (async () => {
			const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
				import('shiki/core'),
				import('shiki/engine/javascript')
			]);
			return createHighlighterCore({
				themes: [RUOLI as never],
				langs: [],
				engine: createJavaScriptRegexEngine()
			});
		})();
	}
	return booting;
}

/**
 * Oltre questa misura un file non si colora (#199): l'evidenziatore gira nella finestra, e su un file di megabyte la ferma
 * per secondi. Si mostra testo nudo, che è lo stesso file; il colore è per i file che lo reggono.
 */
export const COLORA_MAX = 262_144;

/** Le righe del file senza colori: il ripiego, e ciò che si vede mentre i colori arrivano. */
export function righeNude(code: string): Pezzo[][] {
	return code
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((t) => (t ? [{ testo: t }] : []));
}

/**
 * Le righe di `code`, ognuna a pezzi col suo ruolo. `null` = lingua sconosciuta o evidenziatore non disponibile: chi
 * chiama mostra le righe nude (`righeNude`).
 */
export async function colora(code: string, lang: string | undefined): Promise<Pezzo[][] | null> {
	if (!lang || !LANGS[lang] || code.length > COLORA_MAX) return null;
	try {
		const hl = await highlighter();
		if (!caricate.has(lang)) {
			const mod = (await LANGS[lang]!()) as { default: unknown };
			await hl.loadLanguage(mod.default as never);
			caricate.add(lang);
		}
		const { tokens } = hl.codeToTokens(code.replace(/\r\n?/g, '\n'), {
			lang,
			theme: RUOLI.name
		});
		return tokens.map((riga) => {
			const pezzi: Pezzo[] = [];
			for (const t of riga) {
				const ruolo = t.color ? COLORE_DEL_RUOLO[t.color.toLowerCase()] : undefined;
				const ultimo = pezzi.at(-1);
				// i pezzi vicini con lo stesso ruolo diventano uno: meno elementi da disegnare
				if (ultimo && ultimo.ruolo === ruolo) ultimo.testo += t.content;
				else pezzi.push(ruolo ? { testo: t.content, ruolo } : { testo: t.content });
			}
			return pezzi;
		});
	} catch {
		return null; // grammatica assente, file mostruoso, poco importa: si degrada a testo nudo
	}
}
