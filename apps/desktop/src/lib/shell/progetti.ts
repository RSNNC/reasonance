import type { Chat } from '../chat/chatStore.svelte';
import { ora } from '../chat/ore';
import { m } from '../paraglide/messages.js';
import { getLocale } from '../paraglide/runtime.js';

/**
 * Le chat raggruppate per progetto (decisione del 02/11/2026 su #346:
 * si raggruppa per cartella). Ogni progetto ha una tinta sua, sempre la stessa (§4).
 */

/** Le tinte del sistema, nell'ordine in cui si assegnano. */
export const TINTE = [
	'--tinta-albicocca',
	'--tinta-cielo',
	'--tinta-lilla',
	'--tinta-menta'
] as const;

/** La tinta di un progetto: la stessa per la stessa cartella, ovunque compaia (segno, binario, tessera). */
export function tintaDi(chiave: string): (typeof TINTE)[number] {
	let h = 0;
	for (let i = 0; i < chiave.length; i++) h = (h * 31 + chiave.charCodeAt(i)) >>> 0;
	return TINTE[h % TINTE.length]!;
}

/** Il nome di una cartella dal suo percorso (l'ultima parte, su Linux, macOS e Windows). */
export function nomeCartella(percorso: string): string {
	const parti = percorso.split(/[\\/]+/).filter(Boolean);
	return parti.at(-1) ?? percorso;
}

export interface Progetto {
	/** La cartella; vuota per le chat che non ne hanno ancora una (nascono al primo messaggio). */
	cartella: string;
	nome: string;
	tinta: (typeof TINTE)[number] | null;
	chats: Chat[];
}

/** I progetti nell'ordine in cui compare la loro prima chat; dentro, le chat nell'ordine dell'archivio. */
export function raggruppa(chats: readonly Chat[]): Progetto[] {
	const perCartella = new Map<string, Chat[]>();
	for (const c of chats) {
		const k = c.projectDir ?? '';
		const lista = perCartella.get(k);
		if (lista) lista.push(c);
		else perCartella.set(k, [c]);
	}
	return [...perCartella.entries()].map(([cartella, lista]) => ({
		cartella,
		// il nome confermato al primo invio, con gli spazi; le chat di prima mostrano il nome della cartella (A1)
		nome: cartella
			? (lista.find((c) => c.progetto)?.progetto ?? nomeCartella(cartella))
			: m.progetto_senza_cartella(),
		tinta: cartella ? tintaDi(cartella) : null,
		chats: lista
	}));
}

/**
 * Quando, detto come lo direbbe una persona e come lo scrive il percorso (revisione estetica, giudizio a P11): «ora» nell'ultima
 * ora, «oggi alle 11:05», «ieri», il giorno della settimana per intero negli ultimi sei giorni («lunedì»), poi il giorno e il
 * mese per intero («22 novembre»). Niente abbreviazioni: «28 nov» e «sab» sono parole di chi scrive in fretta.
 */
export function quando(ts: number, adesso: number = Date.now()): string {
	const d = new Date(ts);
	const oggi = new Date(adesso);
	const mezzanotte = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
	const giorni = Math.round((mezzanotte(oggi) - mezzanotte(d)) / 86_400_000);
	if (adesso - ts < 3_600_000 && giorni === 0) return m.progetto_quando_ora();
	if (giorni === 0) return m.progetto_quando_oggi_alle({ ora: ora(ts) });
	if (giorni === 1) return m.progetto_quando_ieri();
	if (giorni < 7) return d.toLocaleDateString(getLocale(), { weekday: 'long' });
	return d.toLocaleDateString(getLocale(), { day: 'numeric', month: 'long' });
}
