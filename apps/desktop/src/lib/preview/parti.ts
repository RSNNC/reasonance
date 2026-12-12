/**
 * Il nome di una parte della pagina indicata dalla persona, in parole (D4, il disegno: «il titolo», «la foto», «gli
 * orari»): dal tipo dell'elemento e dal suo testo. Va nel campo della domanda e nella domanda mandata; il selettore resta
 * nel contesto che arriva all'AI.
 */
import type { ElementContext } from './messages';
import { m } from '../paraglide/messages.js';

const PAROLE: Record<string, () => string> = {
	h1: m.preview_parte_titolo,
	h2: m.preview_parte_titolo,
	h3: m.preview_parte_titolo,
	h4: m.preview_parte_titolo,
	h5: m.preview_parte_titolo,
	h6: m.preview_parte_titolo,
	img: m.preview_parte_immagine,
	picture: m.preview_parte_immagine,
	figure: m.preview_parte_immagine,
	svg: m.preview_parte_disegno,
	video: m.preview_parte_video,
	button: m.preview_parte_pulsante,
	a: m.preview_parte_collegamento,
	p: m.preview_parte_paragrafo,
	nav: m.preview_parte_barra,
	header: m.preview_parte_testata,
	footer: m.preview_parte_piede,
	form: m.preview_parte_modulo,
	input: m.preview_parte_campo,
	textarea: m.preview_parte_campo,
	select: m.preview_parte_scelta,
	ul: m.preview_parte_elenco,
	ol: m.preview_parte_elenco,
	li: m.preview_parte_voce,
	table: m.preview_parte_tabella,
	section: m.preview_parte_sezione,
	article: m.preview_parte_articolo,
	aside: m.preview_parte_colonna,
	main: m.preview_parte_contenuto,
	span: m.preview_parte_testo,
	div: m.preview_parte_riquadro
};

/** Il nome di ogni tipo di elemento, in parole («h1» → «il titolo»): è ciò che dice la linguetta della cornice nella pagina. */
export function paroleDelleParti(): Record<string, string> {
	return Object.fromEntries(Object.entries(PAROLE).map(([tag, parola]) => [tag, parola()]));
}

/** «il titolo «Benvenuto nel sito»», «l'immagine», «il riquadro». */
export function nomeDellaParte(c: Pick<ElementContext, 'tag' | 'text'>): string {
	const tag = c.tag.toLowerCase();
	const parola = PAROLE[tag]?.() ?? m.preview_parte_elemento({ tag });
	const t = c.text.replace(/\s+/g, ' ').trim();
	if (!t) return parola;
	const breve = t.length > 28 ? `${t.slice(0, 27).trimEnd()}…` : t;
	return m.preview_parte_con_testo({ parola, breve });
}
