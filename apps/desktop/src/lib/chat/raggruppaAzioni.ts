/**
 * Collassa le azioni consecutive dell'agente in UNA riga viva (#273).
 *
 * Il problema era che **ogni tool diventava un messaggio**: una riga «Reasonance sta usando X»
 * dopo l'altra, e la conversazione spariva sotto il registro tecnico. Qui i blocchi che in
 * modalità amichevole diventano una riga di stato vengono raggruppati: si mostra **l'ultima**
 * azione — quella in corso — con quante ne sono passate. Il dettaglio pieno, azione per azione,
 * resta nella scheda **Attività**, che è il suo posto.
 *
 * Il raggruppamento è di sola VISTA: i blocchi nel modello restano quelli, perché alimentano anche
 * il registro Attività e la ripresa della chat.
 */
import type { UiBlock } from './types';
import { toolActivityPhrase } from './toolActivity';

/** Un elemento da renderizzare: un blocco singolo, o un gruppo di azioni collassate. */
export type VistaBlocco =
	| { kind: 'blocco'; id: string; block: UiBlock }
	| { kind: 'azioni'; id: string; blocks: UiBlock[] };

/**
 * Il blocco diventa una riga di stato «Reasonance sta…» (e quindi si collassa)?
 *
 * ⚠️ Un `tool_result` **andato male** non entra mai nel gruppo: è l'unica cosa che in modalità
 * amichevole l'utente deve vedere per forza, e nasconderla dentro un contatore la seppellirebbe.
 * Un `tool_result` riuscito invece sì: non renderizza nulla, ma tenerlo dentro evita che una
 * sequenza tool→risultato→tool si spezzi in due gruppi per un blocco invisibile.
 */
function eAzione(b: UiBlock): boolean {
	if (b.kind === 'tool_use' || b.kind === 'diff') return true;
	return b.kind === 'tool_result' && !b.isError;
}

/** Le azioni vere del gruppo: i risultati non si contano, non sono cose che l'agente «fa». */
function soloAzioni(blocks: UiBlock[]): UiBlock[] {
	return blocks.filter((b) => b.kind === 'tool_use' || b.kind === 'diff');
}

/** Quante azioni contiene il gruppo. */
export function contaAzioni(blocks: UiBlock[]): number {
	return soloAzioni(blocks).length;
}

/**
 * La frase del gruppo: l'ultima azione, cioè quella in corso mentre l'agente lavora — e, a turno
 * finito, l'ultima cosa che ha fatto (al passato: vedi `fraseGruppo`).
 */
export function fraseAzione(b: UiBlock, attivo = true): string {
	const opts = { passato: !attivo };
	if (b.kind === 'tool_use') return toolActivityPhrase(b, opts);
	if (b.kind === 'diff')
		return toolActivityPhrase(
			{ toolName: 'diff', input: {}, action: { kind: 'edit-file', paths: [b.path] } },
			opts
		);
	return '';
}

/**
 * Il testo della riga collassata. Vuoto = niente da mostrare.
 *
 * `attivo` = l'agente sta lavorando **adesso** su questo gruppo. Cambia il tempo verbale, e non è
 * un dettaglio: le frasi di stato sono al presente («Reasonance sta scrivendo…»), e a turno finito
 * resterebbero lì a dire che sta ancora scrivendo — su ogni messaggio della conversazione, per
 * sempre. Finito il turno la riga non è più viva: è un riepilogo, e deve parlare come tale.
 */
export function fraseGruppo(blocks: UiBlock[], attivo = true): string {
	const ultima = soloAzioni(blocks).at(-1);
	return ultima ? fraseAzione(ultima, attivo) : '';
}

/**
 * I blocchi da renderizzare, con le azioni consecutive raccolte in un gruppo solo.
 *
 * Con `dettagliTecnici` acceso non si raggruppa niente: chi ha chiesto di vedere esattamente cosa
 * fa l'agente vuole le card una per una, non un riassunto.
 */
export function vistaBlocchi(blocks: UiBlock[], dettagliTecnici: boolean): VistaBlocco[] {
	if (dettagliTecnici) {
		return blocks.map((block) => ({ kind: 'blocco', id: block.id, block }));
	}
	const out: VistaBlocco[] = [];
	for (const block of blocks) {
		if (!eAzione(block)) {
			out.push({ kind: 'blocco', id: block.id, block });
			continue;
		}
		const ultimo = out[out.length - 1];
		if (ultimo?.kind === 'azioni') {
			ultimo.blocks.push(block);
		} else {
			// L'id del gruppo è quello del primo blocco: stabile per il keyed `{#each}` anche
			// mentre il gruppo cresce a ogni azione nuova.
			out.push({ kind: 'azioni', id: block.id, blocks: [block] });
		}
	}
	return out;
}
