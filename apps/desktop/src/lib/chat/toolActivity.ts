/**
 * Traduce l'uso di uno strumento in una riga di STATO amichevole e brandizzata: parla solo di
 * "Reasonance" (mai del modello), come i messaggi di lavorazione. È il default per l'utente non
 * esperto. Il grezzo (nome vero dello strumento, dati, risultato) sta sempre e solo nell'ATTIVITÀ
 * (#377: l'interruttore «Dettagli tecnici delle azioni» non c'è più).
 *
 * ⚠️ In CHAT la frase NON deve contenere il comando grezzo: un `ls -la /home/utente/...` non deve
 * uscire. Il comando resta disponibile dove serve davvero: nel pannello ATTIVITÀ — superficie
 * tecnica, che lo passa con `withCommand` per non ritrovarsi cinque voci identiche «sta eseguendo
 * un comando».
 */
import { azioneDi, type UsoStrumento } from './azione';
import { m } from '../paraglide/messages.js';

function str(v: unknown): string {
	return typeof v === 'string' ? v : '';
}

/** Ultimo segmento di un percorso (nome file), senza le cartelle. */
function baseName(path: string): string {
	const parts = path.split(/[\\/]/).filter(Boolean);
	return parts.length ? parts[parts.length - 1]! : path;
}

/** Tronca con ellissi, per non far esplodere una riga di stato (es. un comando lungo). */
function clip(s: string, max = 48): string {
	const t = s.replace(/\s+/g, ' ').trim();
	return t.length > max ? t.slice(0, max - 1) + '…' : t;
}

/**
 * `passato`: l'azione è FINITA. Serve perché queste frasi restano a schermo per sempre — sotto un
 * messaggio concluso, «Reasonance sta scrivendo README.md» continuerebbe a dire che sta scrivendo
 * un file chiuso da un pezzo (#273). Il fatto resta, cambia il tempo: nome del file compreso, che
 * è l'informazione utile.
 *
 * La frase viene dall'azione nel linguaggio comune (#374), uguale per ogni AI; uno strumento che la tabella della ricetta
 * non conosce resta col suo nome.
 */
export function toolActivityPhrase(
	uso: UsoStrumento,
	opts?: { withCommand?: boolean; passato?: boolean }
): string {
	const a = azioneDi(uso);
	const file = baseName(a?.paths?.[0] ?? '');
	const altri = (a?.paths?.length ?? 0) - 1;
	/** Presente mentre lavora, passato a cose fatte: ogni frase è intera, nelle due forme. */
	const dici = <I extends object>(ora: (i: I) => string, fatto: (i: I) => string, i: I): string =>
		(opts?.passato ? fatto : ora)(i);
	switch (a?.kind) {
		case 'write-file':
			return altri > 0
				? dici(m.chat_azione_scrive_altri_ora, m.chat_azione_scrive_altri_fatto, { file, altri })
				: dici(m.chat_azione_scrive_ora, m.chat_azione_scrive_fatto, { file });
		case 'edit-file':
			return altri > 0
				? dici(m.chat_azione_modifica_altri_ora, m.chat_azione_modifica_altri_fatto, {
						file,
						altri
					})
				: dici(m.chat_azione_modifica_ora, m.chat_azione_modifica_fatto, { file });
		case 'read-file':
			return dici(m.chat_azione_legge_ora, m.chat_azione_legge_fatto, { file });
		case 'list-dir':
			return dici(m.chat_azione_cartella_ora, m.chat_azione_cartella_fatto, {});
		case 'run-command': {
			const cmd = str(a.command);
			// Il comando SOLO dove è esplicitamente richiesto (pannello Attività).
			return opts?.withCommand && cmd
				? dici(m.chat_azione_comando_dato_ora, m.chat_azione_comando_dato_fatto, {
						comando: clip(cmd)
					})
				: dici(m.chat_azione_comando_ora, m.chat_azione_comando_fatto, {});
		}
		case 'find-files':
			return dici(m.chat_azione_file_cercati_ora, m.chat_azione_file_cercati_fatto, {});
		case 'search-text':
			return dici(m.chat_azione_codice_ora, m.chat_azione_codice_fatto, {});
		case 'web-fetch':
		case 'web-search':
			return dici(m.chat_azione_web_ora, m.chat_azione_web_fatto, {});
		case 'plan':
			return dici(m.chat_azione_piano_ora, m.chat_azione_piano_fatto, {});
		case 'delegate':
			return dici(m.chat_azione_delega_ora, m.chat_azione_delega_fatto, {});
		case 'ask':
			return dici(m.chat_azione_domanda_ora, m.chat_azione_domanda_fatto, {});
		case 'preview':
			return frasiAnteprima(a.tool, dici);
		default:
			return dici(m.chat_azione_strumento_ora, m.chat_azione_strumento_fatto, {
				nome: uso.toolName
			});
	}
}

/** Gli strumenti dell'anteprima: la persona capisce che l'AI usa la pagina che ha davanti. */
function frasiAnteprima(
	tool: string | undefined,
	dici: <I extends object>(ora: (i: I) => string, fatto: (i: I) => string, i: I) => string
): string {
	switch (tool) {
		case 'browser_click':
			return dici(m.chat_azione_anteprima_clic_ora, m.chat_azione_anteprima_clic_fatto, {});
		case 'browser_type':
			return dici(m.chat_azione_anteprima_scrive_ora, m.chat_azione_anteprima_scrive_fatto, {});
		case 'browser_read':
			return dici(m.chat_azione_anteprima_legge_ora, m.chat_azione_anteprima_legge_fatto, {});
		case 'browser_wait':
			return dici(m.chat_azione_anteprima_aspetta_ora, m.chat_azione_anteprima_aspetta_fatto, {});
		case 'browser_upload':
			return dici(m.chat_azione_anteprima_carica_ora, m.chat_azione_anteprima_carica_fatto, {});
		case 'open_in_system_browser':
			return dici(m.chat_azione_apre_nel_browser_ora, m.chat_azione_apre_nel_browser_fatto, {});
		default:
			return dici(m.chat_azione_anteprima_guarda_ora, m.chat_azione_anteprima_guarda_fatto, {});
	}
}
