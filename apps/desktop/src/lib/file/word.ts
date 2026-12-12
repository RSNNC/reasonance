/**
 * docx-preview per l'anteprima di Word (#388). Il documento è di chiunque: qui si disegna fuori dalla vista, si **ricopia**
 * solo ciò che passa l'elenco di `sanifica.ts`, e il risultato va in una cornice isolata (`<iframe sandbox="" srcdoc>` con la
 * sua CSP) che il componente mette nella pagina. Tutto in locale: nessun servizio, e `ignoreFonts` + `useBase64URL` tengono
 * il disegno fuori dalla rete e dai `blob:`.
 *
 * Il documento si mostra come testo che scorre alla larghezza della finestra dell'anteprima (non come pagine di carta A4
 * a 794 px: la finestra è stretta): stili, grassetti, elenchi, tabelle e immagini ci sono; intestazioni e piè di pagina,
 * disegni vettoriali, commenti e modifiche non si mostrano.
 */
import { paginaDellaCornice, sanifica, type StileCornice } from './sanifica';
import { m } from '../paraglide/messages.js';

export const TEMPO_MAX = 20_000;

/** Il rifiuto del lettore, in una frase per la persona. */
export function frase(e: unknown): string {
	const nome = (e as { name?: string })?.name ?? '';
	if (nome === 'TempoScaduto') return m.file_troppo_tempo();
	return m.file_word_non_si_apre();
}

export interface Parola {
	/** La pagina della cornice, pronta per `srcdoc`. */
	pagina: string;
	/** Il documento era più lungo di ciò che si mostra. */
	troncato: boolean;
}

export async function rendiWord(byte: ArrayBuffer, stile: StileCornice): Promise<Parola> {
	const { renderAsync } = await import('docx-preview');
	// fuori dalla vista ma nella pagina: docx-preview misura il testo (le tabulazioni) e vuole un albero vero
	const ospite = document.createElement('div');
	ospite.setAttribute('data-ospite-word', '');
	ospite.setAttribute('aria-hidden', 'true');
	ospite.inert = true;
	ospite.style.cssText =
		'position:fixed;left:-100000px;top:0;width:640px;visibility:hidden;pointer-events:none';
	const corpo = document.createElement('div');
	const stili = document.createElement('div');
	ospite.append(stili, corpo);
	document.body.append(ospite);
	let scaduto: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			renderAsync(byte, corpo, stili, {
				className: 'docx',
				inWrapper: false,
				ignoreWidth: true,
				ignoreHeight: true,
				ignoreFonts: true,
				ignoreLastRenderedPageBreak: true,
				breakPages: false,
				useBase64URL: true,
				renderHeaders: false,
				renderFooters: false,
				renderFootnotes: true,
				renderEndnotes: true,
				renderComments: false,
				renderChanges: false,
				renderAltChunks: false,
				experimental: false,
				debug: false,
				trimXmlDeclaration: true
			}),
			new Promise<never>((_, no) => {
				scaduto = setTimeout(
					() => no(Object.assign(new Error('tempo scaduto'), { name: 'TempoScaduto' })),
					TEMPO_MAX
				);
			})
		]);
		const { html, troncato } = sanifica(corpo);
		const fogli = Array.from(stili.querySelectorAll('style')).map((s) => s.textContent ?? '');
		return { pagina: paginaDellaCornice(html, fogli, stile), troncato };
	} finally {
		clearTimeout(scaduto);
		ospite.remove();
	}
}
