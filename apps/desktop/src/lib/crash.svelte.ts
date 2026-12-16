/**
 * Il crash dell'ultima volta (#414, deciso dal proprietario il 12/12/2026). Il lato Rust (`crash.rs`) scrive
 * `ultimo-crash.json` mentre l'app muore; alla riapertura qui si legge, una volta sola, e:
 * - diventa una riga del registro, all'ora del crash (il registro conosce il fuso: il lato Rust che muore no);
 * - resta in `crash.ultimo` e diventa un avviso (`avvisaCrash`) nella pila degli avvisi che c'è già: d'errore (il filetto
 *   rosso), resta finché la persona non lo chiude, con «Segnala» e «Vedi i dettagli» (il registro, D23);
 * - «Segnala» apre nel browser una issue di GitHub già scritta (`indirizzoSegnala`): la persona la legge e la manda lei,
 *   col suo account. **Mai un invio automatico**.
 */
import { m } from './paraglide/messages.js';
import { avvisa } from './avvisi.svelte';
import { registra, registro, testoRiga } from './registro.svelte';

/** Ciò che dice il lato Rust (`crash::Crash`). */
export interface Crash {
	quando: number;
	messaggio: string;
	posto: string | null;
	thread: string;
	versione: string;
	sistema: string;
	/** Il panico era sul thread principale: l'app si è chiusa. Altrimenti l'app è andata avanti. */
	chiusa: boolean;
}

/** La repo delle segnalazioni: la pubblica (scelta del proprietario, 16/12/2026, #414): la persona legge tutto prima di mandarla. */
export const REPO_SEGNALAZIONI = 'https://github.com/RSNNC/reasonance';
/** Un indirizzo troppo lungo il browser o GitHub lo rifiutano: il corpo si ferma prima. */
const MAX_CORPO = 6000;
/** Le ultime righe del registro prima del crash, nel corpo della segnalazione. */
const RIGHE_PRIMA = 15;

export const crash = $state<{ ultimo: Crash | null; idRiga: number | null }>({
	ultimo: null,
	idRiga: null
});

const valido = (x: unknown): x is Crash => {
	const c = x as Partial<Crash> | null;
	return (
		!!c &&
		typeof c.quando === 'number' &&
		typeof c.messaggio === 'string' &&
		typeof c.versione === 'string' &&
		typeof c.sistema === 'string' &&
		typeof c.chiusa === 'boolean'
	);
};

/** I dettagli da programmatore: che cosa, dove, su quale thread, quale versione e quale sistema. */
export const dettaglioCrash = (c: Crash): string =>
	[
		c.messaggio,
		c.posto ? `at ${c.posto}` : null,
		`thread: ${c.thread}`,
		`app closed: ${c.chiusa ? 'yes' : 'no'}`,
		`reasonance ${c.versione} · ${c.sistema}`
	]
		.filter(Boolean)
		.join('\n');

/**
 * All'avvio, dopo che il registro si è collegato al disco: chiede al lato Rust il crash dell'ultima volta (che da quel
 * momento è «letto») e lo scrive nel registro. `leggi` si inietta nelle prove.
 */
export async function leggiCrashPrecedente(
	leggi: () => Promise<unknown> = async () => {
		const { invoke } = await import('@tauri-apps/api/core');
		return invoke('crash_precedente');
	}
): Promise<Crash | null> {
	let c: unknown;
	try {
		c = await leggi();
	} catch {
		return null;
	}
	if (!valido(c)) return null;
	crash.ultimo = c;
	crash.idRiga = registra(
		'Reasonance',
		c.chiusa ? m.crash_registro_chiusa() : m.crash_registro_errore(),
		dettaglioCrash(c),
		{ livello: 'errore', quando: c.quando }
	);
	return c;
}

/** Il messaggio nel titolo: la prima riga, fino a 80 lettere, tagliata a una parola intera. */
const breve = (testo: string, max = 80): string => {
	const riga = (testo.split('\n')[0] ?? '').trim();
	if (riga.length <= max) return riga;
	const taglio = riga.slice(0, max);
	const spazio = taglio.lastIndexOf(' ');
	return `${spazio > max / 2 ? taglio.slice(0, spazio) : taglio}…`;
};

/**
 * L'indirizzo di «Segnala»: `issues/new` con titolo e corpo già scritti. Il corpo ha il crash e le ultime righe del
 * registro prima di lui, già pulite dai segreti come ogni riga. La persona lo legge su GitHub prima di mandarlo.
 */
export function indirizzoSegnala(c: Crash, repo = REPO_SEGNALAZIONI): string {
	const prima = registro
		.filter((v) => v.quando <= c.quando && v.id !== crash.idRiga)
		.slice(-RIGHE_PRIMA)
		.map(testoRiga);
	let corpo: string = m.crash_segnala_corpo({
		dettaglio: dettaglioCrash(c),
		registro: prima.join('\n') || '—'
	});
	if (corpo.length > MAX_CORPO) corpo = `${corpo.slice(0, MAX_CORPO)}\n…`;
	const titolo = m.crash_segnala_titolo({ versione: c.versione, messaggio: breve(c.messaggio) });
	const q = [
		`title=${encodeURIComponent(titolo)}`,
		`body=${encodeURIComponent(corpo)}`,
		'labels=crash'
	].join('&');
	return `${repo}/issues/new?${q}`;
}

/**
 * L'avviso alla riapertura. Non è fermo: la persona lo chiude con la × o con Esc, e il crash resta nel registro.
 * `apri` e `apriRegistro` si iniettano (il browser di sistema, il pannello del registro).
 */
export function avvisaCrash(
	c: Crash,
	{
		apri,
		apriRegistro
	}: { apri: (url: string) => unknown; apriRegistro: (id: number | null) => unknown }
): void {
	avvisa(
		c.chiusa ? m.crash_avviso_chiusa_titolo() : m.crash_avviso_errore_titolo(),
		m.crash_avviso_frase(),
		{
			chiave: 'crash',
			dura: Infinity,
			errore: true,
			primaria: true,
			azione: { nome: m.crash_segnala(), fa: () => void apri(indirizzoSegnala(c)) },
			seconda: { nome: m.crash_vedi_i_dettagli(), fa: () => void apriRegistro(crash.idRiga) }
		}
	);
}
