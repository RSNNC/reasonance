/**
 * I nomi dei livelli di ragionamento (#417): le parole di `messages/it.json` (`menu_chi_livello_*`), una per livello che
 * l'interfaccia mostra (`chat/livelli.ts`). Un nome che non è fra quelli non si mostra mai (il filtro sta nella logica): il
 * codice di ripiego c'è solo perché la funzione non cada.
 */
import type { LivelloDiRagionamento } from '../../chat/livelli';
import { m } from '../../paraglide/messages.js';

const NOMI: Record<LivelloDiRagionamento, () => string> = {
	none: m.menu_chi_livello_none,
	minimal: m.menu_chi_livello_minimal,
	low: m.menu_chi_livello_low,
	medium: m.menu_chi_livello_medium,
	high: m.menu_chi_livello_high,
	xhigh: m.menu_chi_livello_xhigh,
	max: m.menu_chi_livello_max
};

/** Il nome di un livello in parole («Alto», «Molto alto»). */
export function nomeLivello(livello: string): string {
	return (NOMI as Record<string, (() => string) | undefined>)[livello]?.() ?? livello;
}
