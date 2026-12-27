/**
 * Le chiavi che l'AI chiede (#398): la logica, senza interfaccia. L'AI chiede con lo strumento `ask_secret` di Reasonance (il lato Rust lo offre su un indirizzo
 * MCP per ogni chat con una cartella: `chiavi.rs`), il lato Rust manda l'evento `chiave-richiesta` e **aspetta** la persona (fino a 25 minuti); la chat mostra una
 * carta con un campo privato nel turno (un blocco `chiave`), e la risposta torna con `chiave_rispondi`. Il valore va solo nel `.env` della cartella, scritto dal lato
 * Rust: qui non si tiene mai, né in un blocco, né nel file della chat, né nel registro, né negli annunci. Sta nel campo della carta finché si salva.
 *
 * Questo file è solo dati: riconosce lo strumento nel flusso di ogni CLI, fa i blocchi e dice come finisce una richiesta.
 */
import type { ChiaveUiBlock, StatoChiave, UiBlock } from './types';

/** L'errore di `chiave_rispondi` per una richiesta che non c'è più (`chiavi::RICHIESTA_CHIUSA`). */
export const RICHIESTA_CHIUSA = 'request-closed';

/** Il valore non si può scrivere in un `.env` senza cambiarlo (`chiavi::VALORE_NON_SCRIVIBILE`): la carta ha la sua frase. */
export const VALORE_NON_SCRIVIBILE = 'value-not-writable';
/** Il `.env` ha un valore fra apici che non si chiude (`chiavi::APICE_APERTO`): il file non si è toccato, e la carta ha la sua frase. */
export const APICE_APERTO = 'env-unclosed-quote';

/** Quale frase dice un errore di `chiave_rispondi`: i due casi che hanno la loro, e la scrittura che non riesce per qualunque altra ragione. */
export function tipoDiErrore(e: unknown): 'valore' | 'apice' | 'scrittura' {
	const t = String(e);
	return t.includes(VALORE_NON_SCRIVIBILE)
		? 'valore'
		: t.includes(APICE_APERTO)
			? 'apice'
			: 'scrittura';
}

/** Il nome dello strumento, com'è nel lato Rust (`chiavi::STRUMENTO`). */
export const STRUMENTO_CHIAVI = 'ask_secret';

/** Che cosa manda il lato Rust con `chiave-richiesta` (`chiavi.rs`, `Richiesta`): tutto tranne il valore. */
export interface RichiestaChiave {
	id: string;
	/** La sessione della chat (`session_id` di `agent_start`). */
	sessione: string;
	nome: string;
	scopo: string;
	dove?: string | null;
	esiste: boolean;
	tracciato: boolean;
	minuti: number;
}

/** Che cosa manda il lato Rust con `chiave-chiusa`: la richiesta si è chiusa senza la persona. */
export interface ChiusuraChiave {
	id: string;
	motivo?: 'scaduta' | 'chiusa';
}

/** Che cosa torna da `chiave_rispondi` (`chiavi.rs`, `RispostaChiave`). Mai il valore. */
export interface RispostaChiave {
	ignorato_ora: boolean;
	/** Il `.gitignore` non si è potuto aggiornare, a `.env` scritto. */
	non_ignorato: boolean;
}

const eOggetto = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Il server di Reasonance come lo chiamano le CLI (le forme vere, viste nei loro flussi): `reasonance-browser` (Claude Code, opencode, Qwen: il nome nella config),
 * `reasonance_browser` (Codex: la chiave di `mcp_servers.reasonance_browser`; nel suo flusso `"server":"reasonance_browser"`), `reasonance_reasonance-browser`
 * (Antigravity: il nome della cartella-plugin davanti, `ServerName` di `call_mcp_tool`).
 */
const SERVER = /^(?:reasonance_)?reasonance[-_]browser$/;
/** Il nome intero dello strumento: `mcp__reasonance-browser__ask_secret` (Claude), `mcp__reasonance_browser__ask_secret` (come lo vede il modello di Codex), `reasonance-browser_ask_secret` (opencode). */
const NOME_INTERO = /^(?:mcp__)?(?:reasonance_)?reasonance[-_]browser(?:__|_|\.)ask_secret$/;

/**
 * Il passo di un uso di strumento è la richiesta di una chiave? Lo strumento è di Reasonance e le CLI lo nominano così: o col nome intero (`mcp__…__ask_secret`,
 * `reasonance-browser_ask_secret`), o dentro un passo che chiama uno strumento MCP: Codex `mcp_tool_call` con `server` e `tool` nell'input, Antigravity `call_mcp_tool` con
 * `ServerName` e `ToolName`. Un `ask_secret` di un altro server MCP (un gestore di password) non è questo: ha un altro server.
 */
export function eLaRichiestaDiUnaChiave(toolName: string, input?: unknown): boolean {
	if (NOME_INTERO.test(toolName)) return true;
	if (toolName !== 'mcp_tool_call' && toolName !== 'call_mcp_tool') return false;
	const dentro = eOggetto(input) ? input : {};
	const nome = dentro.tool ?? dentro.ToolName;
	const server = dentro.server ?? dentro.ServerName;
	if (typeof nome !== 'string') return false;
	if (nome === STRUMENTO_CHIAVI)
		return server === undefined || (typeof server === 'string' && SERVER.test(server));
	// il dialetto che unisce il server al nome
	return NOME_INTERO.test(nome);
}

/**
 * Le CLI che assegnano da sole l'id della sessione (`CapturedIdCliAdapter`): il lato Rust manda la richiesta con la **chiave di processo provvisoria** che la chat non
 * conosce (conosce l'id vero, che arriva dopo). Solo per loro una richiesta con un'altra sessione può essere della chat che sta lavorando.
 */
const CLI_CON_CHIAVE_PROVVISORIA = new Set(['codex', 'opencode', 'antigravity']);
export const haLaChiaveProvvisoria = (cli: string | null | undefined): boolean =>
	!!cli && CLI_CON_CHIAVE_PROVVISORIA.has(cli);

/** Il blocco di una richiesta appena arrivata: aperta, senza valore. */
export function bloccoDellaRichiesta(r: RichiestaChiave, id: string, at: number): ChiaveUiBlock {
	return {
		kind: 'chiave',
		id,
		richiesta: r.id,
		nome: r.nome,
		scopo: r.scopo,
		...(r.dove ? { dove: r.dove } : {}),
		esiste: r.esiste,
		tracciato: r.tracciato,
		minuti: r.minuti > 0 ? r.minuti : 25,
		stato: 'aperta',
		at
	};
}

/** Il blocco è una richiesta ancora aperta (aspetta la persona)? */
export const eAperta = (b: UiBlock): b is ChiaveUiBlock & { stato: 'aperta' } =>
	b.kind === 'chiave' && b.stato === 'aperta';

/** Come finisce un salvataggio: «sostituita» se nel `.env` c'era già la variabile, «salvata» se no. */
export function statoDopoIlSalvataggio(b: ChiaveUiBlock): StatoChiave {
	return b.esiste ? 'sostituita' : 'salvata';
}

/**
 * Una richiesta che si è chiusa senza la persona, perché: i minuti sono passati (`scaduta`), o la CLI se n'è andata («Ferma», la chat che finisce: `ferma`). Il lato
 * Rust lo dice nel motivo; senza (un evento di una versione di prima) si guarda il tempo.
 */
export function statoDellaChiusura(
	b: ChiaveUiBlock,
	c: ChiusuraChiave,
	adesso: number
): StatoChiave {
	if (c.motivo === 'scaduta') return 'scaduta';
	if (c.motivo === 'chiusa') return 'ferma';
	return adesso - b.at >= (b.minuti * 60 - 10) * 1000 ? 'scaduta' : 'ferma';
}

/**
 * Una chat salvata si riapre: una richiesta che era aperta non c'è più (la CLI e il lato Rust che la tenevano sono finiti con l'app). La riga dice che la
 * chiave non è stata salvata. Il blocco non porta mai un valore, e l'id della richiesta non serve più.
 */
export function chiaveRiaperta(b: ChiaveUiBlock): ChiaveUiBlock {
	const resto: ChiaveUiBlock = { ...b };
	delete resto.richiesta;
	return b.stato === 'aperta' ? { ...resto, stato: 'ferma' } : resto;
}

/** Le richieste aperte di un messaggio (di solito una sola: una carta alla volta). */
export const chiaviAperte = (blocchi: readonly UiBlock[]): ChiaveUiBlock[] =>
	blocchi.filter(eAperta);

/** L'indirizzo che l'AI ha detto, nel modo in cui lo mostra la carta: senza `https://`, senza la barra finale. */
export function indirizzoInParole(link: string): string {
	return link.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}
