/**
 * I livelli di ragionamento che la persona può scegliere (#417), dal più basso al più alto. Le CLI ne dicono per ogni modello
 * quali ha: Claude `low … max`, Codex i suoi, opencode le sue varianti. Alcune CLI mettono nello stesso elenco anche cose che
 * non sono livelli di ragionamento (Codex `ultra`, `persistent`: cambiano il modo di lavorare, dividere il compito fra più
 * agenti o lavorare a lungo): non si mostrano. Il resto della logica (il turno, la ricetta) passa invece al trasporto il livello
 * com'è, qualunque parola sia.
 */
import { m } from '../paraglide/messages.js';

export const LIVELLI_DI_RAGIONAMENTO = [
	'none',
	'minimal',
	'low',
	'medium',
	'high',
	'xhigh',
	'max'
] as const;

export type LivelloDiRagionamento = (typeof LIVELLI_DI_RAGIONAMENTO)[number];

/** Quelli, fra i livelli che la CLI dice per un modello, che sono livelli di ragionamento, nell'ordine in cui crescono. */
export function livelliDiRagionamento(dettiDallaCli: readonly string[]): LivelloDiRagionamento[] {
	return LIVELLI_DI_RAGIONAMENTO.filter((l) => dettiDallaCli.includes(l));
}

const NOMI: Record<LivelloDiRagionamento, () => string> = {
	none: m.menu_chi_livello_none,
	minimal: m.menu_chi_livello_minimal,
	low: m.menu_chi_livello_low,
	medium: m.menu_chi_livello_medium,
	high: m.menu_chi_livello_high,
	xhigh: m.menu_chi_livello_xhigh,
	max: m.menu_chi_livello_max
};

/** Il nome di un livello in parole («Alto», «Molto alto»): `messages/it.json`, `menu_chi_livello_*`. Un nome che non è fra i sette non si mostra mai (`livelliDiRagionamento` lo filtra): il codice di ripiego c'è solo perché la funzione non cada. */
export function nomeLivello(livello: string): string {
	return (NOMI as Record<string, (() => string) | undefined>)[livello]?.() ?? livello;
}
