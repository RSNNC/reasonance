import { invoke } from '@tauri-apps/api/core';

import type { CliId } from '@reasonance/addon-contract';
import { RICETTE } from './recipes';
import { m } from '../paraglide/messages.js';

export type { CliId };

/**
 * Le CLI agentiche che Reasonance sa pilotare, nell'ordine storico del menu e della sonda — nessuna è speciale. Le dice
 * la loro ricetta (#296 F1, `recipes/`): prima erano liste speculari in una dozzina di file, e una CLI poteva stare in
 * una e mancare in un'altra (#298, Qoder nel menu senza trasporto).
 */
export const TUTTE_LE_CLI: readonly CliId[] = RICETTE.map((r) => r.cliId as CliId);

/** Le CLI oltre a Claude: hanno un canale col loro nome; quello di Claude si chiama `subscription` (nome storico,
 *  salvato nelle preferenze e nelle chat). */
export type AltraCli = Exclude<CliId, 'claude'>;
export const ALTRE_CLI: readonly AltraCli[] = TUTTE_LE_CLI.filter(
	(c): c is AltraCli => c !== 'claude'
);

/** Un valore per ogni altra CLI, di solito preso dalla sua ricetta. */
export function perOgniAltraCli<T>(f: (cli: AltraCli) => T): Record<AltraCli, T> {
	const out = {} as Record<AltraCli, T>;
	for (const c of ALTRE_CLI) out[c] = f(c);
	return out;
}

/** La chiave dei modelli di un account aggiunto (#373): `claude@p-0123abcd`; quello di sempre è la CLI sola. */
export const chiaveModelli = (cli: CliId, account?: string | null): string =>
	account ? `${cli}@${account}` : cli;

/** Esito di `cli_detect` (lato Rust), uguale per ogni CLI. */
export interface CliDetect {
	installed: boolean;
	path: string | null;
	version: string | null;
	/** La versione minima della ricetta, se la dice (#378). */
	minVersion?: string | null;
	/** Installata, ma più vecchia della minima: non si lancia (#378; il lato Rust lo ricontrolla al lancio). */
	tooOld?: boolean;
}

/**
 * La frase di una CLI troppo vecchia (#378), la stessa che dice il lato Rust al lancio (`versione.rs`): «La versione
 * 1.0.3 di opencode è troppo vecchia per Reasonance: serve almeno la 1.17.12.»
 */
export function fraseTroppoVecchia(nome: string, d: CliDetect): string {
	return m.transport_cli_troppo_vecchia({
		versione: d.version ?? '?',
		nome,
		minima: d.minVersion ?? '?'
	});
}

/** Esito di `cli_access` (lato Rust, #351), uguale per ogni CLI: l'accesso c'è? */
export interface CliAccess {
	ready: boolean;
	/** Quando no, perché: la frase della CLI così com'è (in inglese), o «timeout». */
	detail: string | null;
}

/**
 * L'esito della sonda di UN canale CLI, uguale per tutte e sei: `detect` dice se è
 * installata, `ready` se può condurre una chat ADESSO, cioè se ha anche l'accesso (#351:
 * prima, per cinque CLI su sei, bastava essere installate).
 */
export interface CliProbe {
	cli: CliId;
	detect: CliDetect;
	ready: boolean;
	/** Perché non è pronta, se lo ha detto la CLI (vedi `CliAccess.detail`). */
	detail?: string | null;
}

/** Un modello che una CLI offre (#350), come lo dice lei (`cli_models` lato Rust). Automatico non c'è: lo aggiunge il
 *  menu. */
export interface ModelloCli {
	id: string;
	nome: string;
	descrizione: string | null;
	/** I livelli di ragionamento che la CLI dice per questo modello (#417), nel suo ordine. Assente = nessuno. */
	livelli?: string[];
	/** Il livello che la CLI usa senza flag, quando lo dice (Codex). */
	livello_predefinito?: string;
	/** La voce di «Automatico» della CLI (Claude `default`): non è un modello del menu, ne porta i livelli. */
	automatico?: boolean;
}

/** `true` se giriamo dentro Tauri. In browser-dev (`pnpm dev`, niente Rust) no. */
export function inTauri(): boolean {
	return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

// In browser-dev fingiamo "tutto pronto" così la chat col MockAdapter resta giocabile da chiunque,
// senza Rust/Tauri. La vera chat reale (F1b) richiede comunque Tauri.
const DEV_DETECT: CliDetect = { installed: true, path: '(browser-dev)', version: 'dev' };
const DEV_ACCESS: CliAccess = { ready: true, detail: null };

/** La sonda finta del browser-dev: canale presente e pronto. */
export function browserDevProbe(cli: CliId): CliProbe {
	return { cli, detect: DEV_DETECT, ready: true };
}

/** Rileva una CLI (`<cli> --version` lato Rust) — stessa chiamata per tutte e sei. */
export async function detectCli(cli: CliId): Promise<CliDetect> {
	if (!inTauri()) return DEV_DETECT;
	return invoke<CliDetect>('cli_detect', { cli });
}

/**
 * L'accesso di una CLI installata (#351): un comando per CLI lato Rust, mai un messaggio al modello. Con `profilo`
 * (#373) si chiede a quell'account aggiunto, nella sua cartella; senza, all'account che la CLI ha già sul computer.
 */
export async function accessoCli(cli: CliId, profilo?: string | null): Promise<CliAccess> {
	if (!inTauri()) return DEV_ACCESS;
	return invoke<CliAccess>('cli_access', profilo ? { cli, profile: profilo } : { cli });
}

/**
 * I modelli che una CLI pronta offre adesso (#350): chiesti a lei, mai un messaggio al modello. Vuoto = solo
 * Automatico (Antigravity per ora e Qwen non hanno un elenco; in browser-dev il menu usa i suoi modelli di sempre).
 */
export async function modelliCli(cli: CliId, profilo?: string | null): Promise<ModelloCli[]> {
	if (!inTauri()) return [];
	// i modelli dipendono dall'abbonamento: quelli di un account aggiunto si chiedono nella sua cartella (#373)
	return invoke<ModelloCli[]>('cli_models', profilo ? { cli, profile: profilo } : { cli });
}

/**
 * Sonda UN canale: rileva la CLI e, se c'è, le chiede se ha l'accesso. Tollerante ai
 * fallimenti: un canale che non risponde torna «non installato», non un'eccezione — una CLI
 * rotta non deve nascondere le altre.
 */
export async function probeChannel(cli: CliId): Promise<CliProbe> {
	try {
		const detect = await detectCli(cli);
		// troppo vecchia (#378): non si lancia nemmeno per il controllo dell'accesso
		if (!detect.installed || detect.tooOld) return { cli, detect, ready: false };
		const accesso = await accessoCli(cli);
		return { cli, detect, ready: accesso.ready === true, detail: accesso.detail ?? null };
	} catch {
		return { cli, detect: { installed: false, path: null, version: null }, ready: false };
	}
}

export type StartupStatus = 'loading' | 'not-installed' | 'not-logged-in' | 'to-update' | 'ready';

/**
 * Il verdetto del gate d'avvio, derivato dai CANALI — non da una CLI privilegiata.
 *
 * - `ready` appena UN canale è pronto (o c'è l'API-diretta): non si aspetta chi resta.
 * - `loading` finché ci sono sonde in corso e nessun canale pronto.
 * - a sonde concluse: un canale installato ma non pronto significa «manca l'accesso»
 *   → `not-logged-in`; se le sole installate sono troppo vecchie (#378) → `to-update`; altrimenti `not-installed`.
 */
export function deriveStartupStatus(
	settled: readonly CliProbe[],
	apiActive: boolean,
	pending: number
): StartupStatus {
	if (apiActive || settled.some((p) => p.ready)) return 'ready';
	if (pending > 0) return 'loading';
	if (settled.some((p) => p.detect.installed && !p.detect.tooOld && !p.ready))
		return 'not-logged-in';
	return settled.some((p) => p.detect.tooOld) ? 'to-update' : 'not-installed';
}
