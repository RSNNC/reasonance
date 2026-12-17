/**
 * Markdown della chat → HTML SICURO.
 *
 * micromark è "safe by default": l'HTML embedded viene ESCAPATO (mai iniettato) e i protocolli
 * pericolosi (javascript:, data:, …) vengono droppati da link/immagini — niente sanitizer a valle.
 * GFM aggiunge tabelle, strikethrough, task-list e autolink.
 *
 * Nella chat il testo di una risposta è uno strato solo (#379): mentre arriva è nascosto allo screen reader
 * (`aria-hidden`), e lì i link non devono essere tabbabili (axe: aria-hidden-focus), quindi ogni `<a>` nasce con
 * tabindex="-1"; a risposta finita `Testo.svelte` lo toglie. Il click è delegato e apre nel BROWSER di sistema (mai
 * navigare il webview).
 */
import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { avvisa } from '../avvisi.svelte';
import { inTauri } from '../transport/cli';
import { preparaPercorsi } from '../file/percorsi';
import { m } from '../paraglide/messages.js';

/**
 * `linksFocusable`: nella CHAT il testo che arriva è nascosto allo screen reader → lì i link NON devono essere
 * tabbabili finché arriva (axe: aria-hidden-focus; poi li libera `Testo.svelte`). Dove il markdown è il contenuto vero
 * da subito — un README nella scheda «Codice» — nascono tabbabili.
 */
export function renderMarkdown(text: string, opts?: { linksFocusable?: boolean }): string {
	// i link `file://` arrivano vivi (#376: micromark li svuotava); le immagini del progetto non si caricano da sole
	// (un percorso relativo si cercava dentro l'app e usciva rotto): le legge il lettore sicuro, `fileNelTesto`
	const html = micromark(preparaPercorsi(text), {
		extensions: [gfm()],
		htmlExtensions: [gfmHtml()]
	}).replace(/<img src="(?!https?:)([^"]*)"/g, '<img data-file-src="$1"');
	if (opts?.linksFocusable) return html;
	// L'HTML esce da micromark (formato noto): l'attributo si aggiunge in sicurezza sul tag di apertura.
	return html.replaceAll('<a ', '<a tabindex="-1" ');
}

/**
 * I titoli di una risposta al livello giusto nella pagina (#379): la pagina ha già il suo titolo («Conversazione
 * con …»), quindi un `#` della risposta è un titolo di livello `da`, `##` il successivo, fino a 6. Si cambia il livello
 * per il lettore di schermo (`aria-level`), non il tag: l'aspetto resta quello del sistema.
 */
export function titoliDa(html: string, da: number): string {
	return html.replace(/<h([1-6])>/g, (_, n: string) => {
		const livello = Math.min(6, Number(n) + da - 1);
		return `<h${n} aria-level="${livello}">`;
	});
}

/**
 * Toglie i MARCATORI inline dal testo annunciato allo screen reader (strato sr-only a frasi):
 * senza questo lo SR leggerebbe "asterisco asterisco …". Solo marcatori privi di ambiguità;
 * il testo resta integro (i link diventano "testo (url)").
 */
export function stripInlineMarkdown(s: string): string {
	return s
		.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)') // [testo](url) → testo (url)
		.replace(/(\*\*|__)(.+?)\1/g, '$2') // grassetto
		.replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, '$1$2') // corsivo
		.replace(/`([^`]+)`/g, '$1'); // codice inline
}

/** Riconosce una riga che è SOLO un recinto di codice (```lang oppure ~~~), catturandone la lingua. */
const FENCE_RE = /^[ \t]*(?:`{3,}|~{3,})[ \t]*([\w+.#-]*)[ \t]*\n?$/;

/**
 * Toglie i MARCATORI di BLOCco dalla frase annunciata (FR7.10 · #82): su un display braille il
 * testo viene appiattito su una riga, e i marcatori grezzi (`#`, `>`, `|`, `---`, punti elenco)
 * si leggerebbero come rumore ("cancelletto cancelletto…", "barra barra…"). Opera su UNA riga
 * logica già FUORI da un recinto di codice (il contenuto del codice non passa mai di qui).
 */
export function stripBlockMarkdown(s: string): string {
	// Righe che sono SOLO struttura → spariscono del tutto.
	if (/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*\n?$/.test(s)) return ''; // separatore --- *** ___
	if (/^[ \t]*\|?(?:[ \t]*:?-{2,}:?[ \t]*\|)+[ \t]*:?-{2,}:?[ \t]*\|?[ \t]*\n?$/.test(s)) return ''; // riga --- di tabella
	return s
		.replace(/^[ \t]*#{1,6}[ \t]+/, '') // titoli:  ## Testo → Testo
		.replace(/^[ \t]*>+[ \t]?/, '') // citazioni: > Testo → Testo
		.replace(/^[ \t]*[-*+][ \t]+/, '') // punti elenco:  - voce → voce
		.replace(/^[ \t]*\d+[.)][ \t]+/, '') // elenco numerato:  1. voce → voce
		.replace(/[ \t]*\|[ \t]*/g, ' '); // celle di tabella:  | a | b | → a b
}

/**
 * Linearizza l'ARRAY di frasi dello strato sr-only per display braille (FR7.10 · #82).
 * Attraversa le frasi in ordine tenendo lo stato "dentro/fuori recinto di codice": il contenuto
 * del codice resta INTATTO (le sue parentesi/pipe/hash non sono marcatori), mentre i recinti
 * diventano un'etichetta parlata ("codice <lingua>:") o spariscono, e fuori dal codice si tolgono
 * i marcatori inline e di blocco. Mappa 1:1 (una frase → una frase ripulita): lo streaming
 * append-only della live region resta identico.
 */
export function linearizeSentences(sentences: string[]): string[] {
	let inFence = false;
	return sentences.map((s) => {
		const fence = s.match(FENCE_RE);
		if (fence) {
			const opening = !inFence;
			inFence = !inFence;
			return opening && fence[1] ? m.chat_markdown_codice({ lingua: fence[1] }) : ''; // apertura con lingua → annuncio
		}
		if (inFence) return s; // contenuto del codice: verbatim, nessuno strip
		return stripInlineMarkdown(stripBlockMarkdown(s));
	});
}

/** Apre un link della chat FUORI dall'app: browser di sistema (Tauri) o nuova scheda (harness). */
export async function openExternal(url: string): Promise<void> {
	if (!/^https?:\/\//i.test(url)) return; // solo web: tutto il resto viene ignorato
	if (inTauri()) {
		const { openUrl } = await import('@tauri-apps/plugin-opener');
		await openUrl(url);
	} else {
		window.open(url, '_blank', 'noopener,noreferrer');
	}
}

/**
 * Apre nel browser un indirizzo che la persona ha scelto (un link, «Apri nel browser»), e lo dice (#430). Il programma del computer
 * può «riuscire» senza aprire niente (lo `xdg-open` di vibedrive scrive il link su un terminale che un'app non ha): non si può
 * sapere, quindi si dice che cosa si è chiesto, con l'indirizzo da copiare; se fallisce, lo si dice. Il login delle CLI no: usa
 * `openExternal` e dice da sé quando il browser non si apre.
 */
export async function apriNelBrowser(url: string): Promise<void> {
	if (!/^https?:\/\//i.test(url)) return;
	if (!inTauri()) return openExternal(url);
	const copia = {
		nome: m.fuori_copia_indirizzo(),
		fa: () => {
			void navigator.clipboard
				.writeText(url)
				.then(() => avvisa(m.fuori_indirizzo_copiato(), url, { dura: 2600 }))
				.catch(() => avvisa(m.fuori_non_copio_indirizzo(), url));
		}
	};
	try {
		await openExternal(url);
		avvisa(m.fuori_chiesto_al_browser(), url, { azione: copia });
	} catch {
		avvisa(m.fuori_browser_non_si_apre(), url, { azione: copia, errore: true });
	}
}
