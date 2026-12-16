/**
 * I livelli di ragionamento che la persona può scegliere (#417), dal più basso al più alto. Le CLI ne dicono per ogni modello
 * quali ha: Claude `low … max`, Codex i suoi, opencode le sue varianti. Alcune CLI mettono nello stesso elenco anche cose che
 * non sono livelli di ragionamento (Codex `ultra`, `persistent`: cambiano il modo di lavorare, dividere il compito fra più
 * agenti o lavorare a lungo): non si mostrano. Il resto della logica (il turno, la ricetta) passa invece al trasporto il livello
 * com'è, qualunque parola sia.
 */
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
