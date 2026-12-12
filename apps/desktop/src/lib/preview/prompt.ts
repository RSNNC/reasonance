/**
 * Composizione del prompt referenziato dagli elementi selezionati (#38/#93/#222). Ogni elemento
 * è un blocco `<elemento n>` con selettore + (eventuale) commento dell'utente; quando ha uno
 * screenshot, rimanda a «Immagine K» e l'immagine K-esima allegata è il suo screenshot — così il
 * legame screenshot↔elemento↔commento resta univoco anche con più elementi e catture parziali
 * (guida vision Anthropic: immagini etichettate, prima del testo). Il commento È la richiesta.
 */
import type { ElementContext } from './messages';
import type { ImageAttachment } from '@reasonance/transport-contract';
import { m } from '../paraglide/messages.js';

export interface EditRequest {
	text: string;
	/** Screenshot allegati, in ordine, etichettati «Immagine 1..K» nel testo. */
	images: ImageAttachment[];
}

export function buildEditRequest(selected: ElementContext[]): EditRequest {
	const images: ImageAttachment[] = [];
	if (selected.length === 0) return { text: '', images };
	const blocks = selected.map((c, i) => {
		const n = i + 1;
		const label = c.text ? `«${c.text}»` : m.preview_prompt_senza_testo();
		const rows = [`<elemento n="${n}">`];
		if (c.screenshot) {
			images.push({ mediaType: 'image/png', data: c.screenshot });
			rows.push(`  <riferimento>${m.preview_prompt_immagine({ n: images.length })}</riferimento>`);
		}
		rows.push(`  <tag>${c.tag}</tag> ${label}`);
		rows.push(`  <selettore>${c.selector}</selettore>`);
		const comment = c.comment?.trim();
		if (comment) rows.push(`  <commento>${comment}</commento>`);
		rows.push('</elemento>');
		return rows.join('\n');
	});
	const head =
		selected.length === 1
			? m.preview_prompt_questo_elemento()
			: m.preview_prompt_questi_elementi({ n: selected.length });
	const anyComment = selected.some((c) => c.comment?.trim());
	const tail = anyComment
		? `\n\n${m.preview_prompt_applica()}`
		: `\n\n${m.preview_prompt_modifica()} `;
	return { text: `${head}\n${blocks.join('\n')}${tail}`, images };
}

/** Solo il testo (retro-compat: `PreviewStore.buildPrompt`, test). */
export function buildEditPrompt(selected: ElementContext[]): string {
	return buildEditRequest(selected).text;
}
